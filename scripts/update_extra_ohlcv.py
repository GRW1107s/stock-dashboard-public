"""Store daily OHLCV for US tickers that are NOT in the screener universe.

The screener universe (update_sector_leaders.py) is limited to S&P500 plus
the largest US-listed equities (market cap >= $1B, capped at 1,800 names).
Smaller names that other tools need (e.g. the option-watch watchlist, or
small-cap research) therefore had no daily file at all.

This step writes ohlcv/us/<ticker>.json for:
  1. every ticker in extra-tickers.json ("tickers": [...]) - a hand list; and
  2. the next-largest US-listed equities by Nasdaq-screener market cap that
     are not yet stored, from $300M up (EXTRA_OHLCV_AUTO=100 new names per run).
It does NOT touch sector-leaders.json, so these names never appear in the
screener table or the backtest universe unless someone adds them there.

Files are written through history_store.update_ohlcv (same merge, ten-year
retention and decimal-glitch repair as the regular pipeline). Existing
extra tickers are refreshed on every run. Best-effort: any failure is logged
and skipped, never blocking the rest of the pipeline.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

ROOT = Path(__file__).resolve().parent.parent
AUTO_PER_RUN = int(os.environ.get("EXTRA_OHLCV_AUTO", "100"))
MIN_CAP = int(os.environ.get("EXTRA_OHLCV_MIN_CAP", "300000000"))
REFRESH_MAX = int(os.environ.get("EXTRA_OHLCV_REFRESH_MAX", "1500"))
STATE = ROOT / "ohlcv" / "extra-state.json"
LIST = ROOT / "extra-tickers.json"


def load_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return default


def universe_tickers():
    data = load_json(ROOT / "sector-leaders.json", {})
    return {str(r.get("ticker")) for r in data.get("us") or [] if isinstance(r, dict)}


def auto_candidates(skip):
    """Next-largest listed equities (by snapshot cap) that are not stored."""
    import update_sector_leaders as usl

    rows = usl.csv_table(usl.US_LISTED_MASTER_URL, 3000)
    found = []
    for row in rows:
        ticker = usl.normalize_us_symbol(row.get("symbol"))
        cap = usl.safe_num(row.get("market_cap"))
        if not ticker or cap is None or cap < MIN_CAP or ticker in skip:
            continue
        name = str(row.get("name") or "")
        if usl.US_NON_EQUITY.search(name):
            continue
        found.append((cap, ticker))
    found.sort(key=lambda item: (-item[0], item[1]))
    return [ticker for _cap, ticker in found]


def main():
    from backfill_ohlcv10y import fetch_long
    from history_store import _safe_name, update_ohlcv

    folder = ROOT / "ohlcv" / "us"
    folder.mkdir(parents=True, exist_ok=True)
    skip = universe_tickers()
    hand = [str(t).strip().upper() for t in (load_json(LIST, {}).get("tickers") or []) if str(t).strip()]
    state = load_json(STATE, {"tickers": [], "tried": []})
    extras = [t for t in state.get("tickers") or [] if t not in skip]
    tried = set(state.get("tried") or [])

    stored = {p.stem for p in folder.glob("*.json")}
    todo = []                       # new fetches: hand list first
    for t in hand:
        if t not in skip and t not in extras and t not in todo:
            todo.append(t)
    try:
        autos = [t for t in auto_candidates(skip | stored | tried) if t not in todo]
        todo += autos[:AUTO_PER_RUN]
    except Exception as err:  # noqa: BLE001 - listing feed down: hand list only
        print("EXTRA_OHLCV_AUTO_ERROR", str(err)[:150], flush=True)

    refresh = [t for t in extras if t in stored][:REFRESH_MAX]
    jobs = list(dict.fromkeys(todo + refresh))
    print("EXTRA_OHLCV jobs", len(jobs), "new", len(todo), "refresh", len(refresh), flush=True)

    fetched, failed = {}, []
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(fetch_long, t, "us"): t for t in jobs}
        for future in as_completed(futures):
            t = futures[future]
            try:
                fetched[t] = future.result()
            except Exception as err:  # noqa: BLE001
                failed.append(t)
                print("EXTRA_OHLCV_FETCH_ERROR", t, str(err)[:100], flush=True)

    written = update_ohlcv(ROOT, "us", fetched)
    kept = [t for t in dict.fromkeys(extras + list(fetched)) if (folder / (_safe_name(t) + ".json")).exists()]
    # A ticker that failed to fetch is not retried automatically forever:
    # new names that failed go to "tried"; hand-listed ones are always retried.
    tried |= {t for t in failed if t not in hand and t not in extras}
    STATE.write_text(json.dumps({"tickers": sorted(kept), "tried": sorted(tried)},
                                ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("EXTRA_OHLCV done: fetched", len(fetched), "failed", len(failed),
          "files written", written, "tracked", len(kept), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
