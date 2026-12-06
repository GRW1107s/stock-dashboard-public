(function () {
  "use strict";

  var TYPES = {
    start: { cls: "bt-flow-start", label: "開始" },
    screen1: { cls: "bt-flow-screen1", label: "スクリーニング<br>条件①" },
    screen2: { cls: "bt-flow-screen2", label: "スクリーニング<br>条件②" },
    buycond: { cls: "bt-flow-buycond", label: "買い条件" },
    buyexec: { cls: "bt-flow-buyexec", label: "買い執行" },
    sellcond: { cls: "bt-flow-sellcond", label: "売り条件" },
    sellexec: { cls: "bt-flow-sellexec", label: "売り執行" }
  };
  var CELL_ORDER = [
    "A1", "B1", "C1", "D1", "E1", "F1", "G1", "H1", "I1", "J1",
    "A2", "B2", "C2", "D2", "E2", "F2", "G2", "H2", "I2", "J2"
  ];
  var HISTORY_LIMIT = 20;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function conditionDetailFor(type) {
    if (type === "screen1" || type === "screen2") {
      var block = document.querySelector(".bt-block.screen");
      if (!block) return "";
      var checked = Array.prototype.slice.call(block.querySelectorAll("input.bt-check:checked"));
      var mainTexts = [], capTexts = [];
      checked.forEach(function (cb) {
        var item = cb.closest(".bt-item");
        var textEl = item && item.querySelector(".bt-item-text");
        var txt = textEl ? textEl.textContent.replace(/\s+/g, " ").trim() : "";
        if (!txt) return;
        if (/^cap[1-6]$/.test(cb.value)) capTexts.push(txt);
        else mainTexts.push(txt);
      });
      var parts = [];
      if (mainTexts.length) parts.push(mainTexts.join(" and "));
      if (capTexts.length) parts.push(capTexts.join(" or "));
      return parts.join(" and ");
    }
    if (type === "buycond" || type === "sellcond") {
      var group = type === "buycond" ? "buy" : "sell";
      var frame = document.querySelector('.bt-formula[data-formula="' + group + '"] .bt-formula-chips');
      if (!frame) return "";
      var chipEls = Array.prototype.slice.call(frame.querySelectorAll(".bt-fchip"));
      if (!chipEls.length) return "";
      return chipEls.map(function (el) { return el.textContent.trim(); }).join(" ");
    }
    return "";
  }

  // A cell's arrow direction is a user choice (toggled with the small
  // →／↓ button on each block), not something inferred from placement
  // order, so this just finds the one neighboring cell key the arrow
  // should point to, or null if there is none in that direction
  // (GRW 2026-12-06).
  function neighborCellKey(key, dir) {
    var col = key.charCodeAt(0) - 65, row = +key.slice(1);
    if (dir === "right") col += 1; else if (dir === "down") row += 1; else return null;
    if (col < 0 || col > 9 || row < 1 || row > 2) return null;
    return String.fromCharCode(65 + col) + row;
  }

  function jumpTargetSelector(type) {
    if (type === "screen1" || type === "screen2") return ".bt-block.screen";
    if (type === "buycond" || type === "buyexec") return '[data-signal-block^="buy"]';
    if (type === "sellcond") return '[data-signal-block^="sell"]:not([data-signal-block="sell-exec"])';
    if (type === "sellexec") return '[data-signal-block="sell-exec"]';
    return null;
  }

  function initFlowEditor(root) {
    var grid = root.querySelector(".bt-flow-grid");
    if (!grid) return;
    var cells = Array.prototype.slice.call(grid.querySelectorAll(".bt-flow-cell"));
    var listBody = root.querySelector(".bt-flow-list-body");
    var undoBtn = root.querySelector(".bt-flow-undo");
    var resetBtn = root.querySelector(".bt-flow-reset");
    var tiles = Array.prototype.slice.call(root.querySelectorAll(".bt-flow-tile"));
    var LS_KEY = "btFlowLayout:" + location.pathname;
    var COND_KEY = "btFlowConditions:" + location.pathname;
    var GROUP_OF = { screen1: "screen", screen2: "screen", buycond: "buy", sellcond: "sell" };
    var history = [];
    var selectedTile = null;
    var arrowsSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    arrowsSvg.setAttribute("class", "bt-flow-arrows");
    grid.appendChild(arrowsSvg);
    var arrowRaf = null;
    function scheduleArrows() {
      if (arrowRaf) cancelAnimationFrame(arrowRaf);
      arrowRaf = requestAnimationFrame(drawArrows);
    }
    window.addEventListener("resize", scheduleArrows);

    function cellAt(key) {
      return cells.filter(function (c) { return c.getAttribute("data-cell") === key; })[0];
    }

    // Draws a short arrow for each placed block, in the direction the user
    // chose with its →／↓ toggle, reaching just across the gap to the
    // neighboring cell (not a computed connection between distant blocks)
    // (GRW 2026-12-06).
    function drawArrows() {
      var w = grid.scrollWidth, h = grid.scrollHeight;
      arrowsSvg.setAttribute("width", w);
      arrowsSvg.setAttribute("height", h);
      var parts = ['<defs><marker id="btFlowArrowHead" markerWidth="14" markerHeight="14" refX="10" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L10,5 L0,10 Z" fill="#64748b"></path></marker></defs>'];
      cells.forEach(function (c) {
        if (!c.getAttribute("data-filled")) return;
        var dir = c.getAttribute("data-arrow-dir") || "right";
        var key = c.getAttribute("data-cell");
        var nKey = neighborCellKey(key, dir);
        var nCell = nKey && cellAt(nKey);
        if (!nCell) return;
        var ax = c.offsetLeft, ay = c.offsetTop, aw = c.offsetWidth, ah = c.offsetHeight;
        var bx = nCell.offsetLeft, by = nCell.offsetTop, bw = nCell.offsetWidth, bh = nCell.offsetHeight;
        var x1, y1, x2, y2;
        if (dir === "right") { y1 = ay + ah / 2; y2 = by + bh / 2; x1 = ax + aw; x2 = bx; }
        else { x1 = ax + aw / 2; x2 = bx + bw / 2; y1 = ay + ah; y2 = by; }
        parts.push('<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="#64748b" stroke-width="3.5" marker-end="url(#btFlowArrowHead)"></line>');
      });
      arrowsSvg.innerHTML = parts.join("");
    }

    function readState() {
      var s = {};
      cells.forEach(function (c) {
        var t = c.getAttribute("data-filled");
        if (t) s[c.getAttribute("data-cell")] = { type: t, dir: c.getAttribute("data-arrow-dir") || "right" };
      });
      return s;
    }

    function pushHistory() {
      history.push(JSON.stringify(readState()));
      if (history.length > HISTORY_LIMIT) history.shift();
    }

    function save() {
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(readState()));
      } catch (e) {}
    }

    // A cell's saved value is either the current {type, dir} object, or a
    // bare type string from a layout saved before arrow directions existed
    // (GRW 2026-12-06) — normalize both into {type, dir} on the way in.
    function normalizeEntry(v) {
      if (!v) return null;
      if (typeof v === "string") return { type: v, dir: "right" };
      return { type: v.type, dir: v.dir || "right" };
    }

    function load() {
      try {
        var raw = localStorage.getItem(LS_KEY);
        var parsed = raw ? JSON.parse(raw) : {};
        var out = {};
        Object.keys(parsed).forEach(function (k) { out[k] = normalizeEntry(parsed[k]); });
        return out;
      } catch (e) {
        return {};
      }
    }

    function clearSelection() {
      tiles.forEach(function (t) { t.classList.remove("bt-flow-tile-selected"); });
      selectedTile = null;
    }

    function jumpTo(type) {
      var sel = jumpTargetSelector(type);
      if (!sel) {
        root.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      var els = Array.prototype.slice.call(document.querySelectorAll(sel));
      if (!els.length) return;
      els[0].scrollIntoView({ behavior: "smooth", block: "center" });
      els.forEach(function (el) {
        el.classList.add("bt-flow-target-highlight");
        setTimeout(function () { el.classList.remove("bt-flow-target-highlight"); }, 1400);
      });
    }

    // Per-cell saved condition sets (GRW 2026-12-06): each placed
    // screen1／screen2／buycond／sellcond block can hold its own
    // snapshot of the checked条件・数値・論理式 in the one shared panel
    // below, keyed by the cell it sits in (so two "買い条件" blocks in
    // different cells can hold different selections). Clicking a
    // block's label applies its saved snapshot to the shared panel
    // (if it has one) before scrolling to it; the 保存 button captures
    // whatever the panel currently shows into that cell's snapshot.
    function loadCondMap() {
      try { return JSON.parse(localStorage.getItem(COND_KEY) || "{}") || {}; } catch (e) { return {}; }
    }
    function saveCondMap(map) {
      try { localStorage.setItem(COND_KEY, JSON.stringify(map)); } catch (e) {}
    }
    function captureSnapshot(type) {
      var group = GROUP_OF[type];
      if (!group) return null;
      var panels = Array.prototype.slice.call(document.querySelectorAll(jumpTargetSelector(type) || ""));
      if (!panels.length) return null;
      var ids = [], nums = {};
      panels.forEach(function (p) {
        Array.prototype.slice.call(p.querySelectorAll('input.bt-check[data-bt="' + group + '"]:checked')).forEach(function (cb) {
          if (ids.indexOf(cb.value) < 0) ids.push(cb.value);
        });
        Array.prototype.slice.call(p.querySelectorAll("[data-bt-num]")).forEach(function (n) {
          nums[n.getAttribute("data-bt-num")] = n.value;
        });
      });
      var formula = (group !== "screen" && window.__btFormulas) ? window.__btFormulas.get()[group].slice() : null;
      return { group: group, ids: ids, nums: nums, formula: formula };
    }
    function applySnapshot(type, snap) {
      var group = GROUP_OF[type];
      if (!group || !snap || snap.group !== group) return;
      var panels = Array.prototype.slice.call(document.querySelectorAll(jumpTargetSelector(type) || ""));
      if (!panels.length) return;
      panels.forEach(function (p) {
        Array.prototype.slice.call(p.querySelectorAll('input.bt-check[data-bt="' + group + '"]')).forEach(function (cb) {
          var want = snap.ids.indexOf(cb.value) >= 0;
          if (cb.checked !== want) { cb.checked = want; cb.dispatchEvent(new Event("change", { bubbles: true })); }
        });
        Array.prototype.slice.call(p.querySelectorAll("[data-bt-num]")).forEach(function (n) {
          var key = n.getAttribute("data-bt-num");
          if (snap.nums && snap.nums[key] !== undefined && n.value !== snap.nums[key]) {
            n.value = snap.nums[key];
            n.dispatchEvent(new Event("change", { bubbles: true }));
          }
        });
      });
      if (group !== "screen" && snap.formula && window.__btFormulas) {
        var cur = window.__btFormulas.get();
        window.__btFormulas.set(group === "buy" ? snap.formula : cur.buy, group === "sell" ? snap.formula : cur.sell);
      }
      if (window.__btSaveState) window.__btSaveState();
    }

    function renderCell(cell, entry) {
      cell.innerHTML = "";
      cell.removeAttribute("data-filled");
      cell.removeAttribute("data-arrow-dir");
      if (!entry || !TYPES[entry.type]) return;
      var type = entry.type, dir = entry.dir || "right";
      var def = TYPES[type];
      cell.setAttribute("data-filled", type);
      cell.setAttribute("data-arrow-dir", dir);
      var block = document.createElement("div");
      block.className = "bt-flow-block " + def.cls;
      block.setAttribute("draggable", "true");
      var isCond = !!GROUP_OF[type];
      block.innerHTML =
        '<span class="bt-flow-block-label">' + def.label + "</span>" +
        '<button type="button" class="bt-flow-block-remove" aria-label="削除">×</button>' +
        '<button type="button" class="bt-flow-block-dir" aria-label="矢印の向きを切り替え">' + (dir === "down" ? "↓" : "→") + "</button>" +
        (isCond ? '<button type="button" class="bt-flow-block-save" aria-label="このブロックに保存">保存</button>' : "");
      block.addEventListener("dragstart", function (e) {
        e.dataTransfer.setData("text/plain", JSON.stringify({ type: type, dir: cell.getAttribute("data-arrow-dir") || "right", from: cell.getAttribute("data-cell") }));
        e.dataTransfer.effectAllowed = "move";
      });
      block.querySelector(".bt-flow-block-label").addEventListener("click", function (e) {
        e.stopPropagation();
        if (isCond) {
          var condMap = loadCondMap();
          var saved = condMap[cell.getAttribute("data-cell")];
          if (saved) applySnapshot(type, saved);
        }
        jumpTo(type);
      });
      if (isCond) {
        block.querySelector(".bt-flow-block-save").addEventListener("click", function (e) {
          e.stopPropagation();
          var snap = captureSnapshot(type);
          if (!snap) return;
          var condMap = loadCondMap();
          condMap[cell.getAttribute("data-cell")] = snap;
          saveCondMap(condMap);
          var btn = e.target;
          var prev = btn.textContent;
          btn.textContent = "✓";
          setTimeout(function () { btn.textContent = prev; }, 900);
        });
      }
      block.querySelector(".bt-flow-block-dir").addEventListener("click", function (e) {
        e.stopPropagation();
        pushHistory();
        var next = cell.getAttribute("data-arrow-dir") === "down" ? "right" : "down";
        cell.setAttribute("data-arrow-dir", next);
        e.target.textContent = next === "down" ? "↓" : "→";
        save();
        scheduleArrows();
      });
      block.querySelector(".bt-flow-block-remove").addEventListener("click", function (e) {
        e.stopPropagation();
        pushHistory();
        renderCell(cell, null);
        save();
        renderList();
      });
      cell.appendChild(block);
    }

    function renderList() {
      if (listBody) {
        var state = readState();
        var rows = CELL_ORDER.filter(function (k) { return state[k]; }).map(function (k) {
          var type = state[k].type;
          var def = TYPES[type];
          var label = def ? def.label.replace(/<br\s*\/?>/g, "") : "";
          var detail = conditionDetailFor(type);
          var content = detail ? label + "：" + detail : label;
          return "<tr><td>" + k + "</td><td>" + esc(content) + "</td></tr>";
        });
        listBody.innerHTML = rows.join("") || '<tr><td colspan="2" class="bt-flow-list-empty">（ブロックをグリッドに配置してください）</td></tr>';
      }
      scheduleArrows();
    }

    // Keep the 内容 column's condition details in sync with the real
    // スクリーニング checkboxes and 論理式（買い／売り） formulas, whichever
    // element placed in the grid is currently showing them (GRW 2026-12-06).
    document.addEventListener("change", function (e) {
      if (e.target && e.target.closest && e.target.closest(".bt-block.screen")) renderList();
    });
    ["buy", "sell"].forEach(function (g) {
      var chipsEl = document.querySelector('.bt-formula[data-formula="' + g + '"] .bt-formula-chips');
      if (chipsEl && window.MutationObserver) {
        new MutationObserver(function () { renderList(); }).observe(chipsEl, { childList: true, subtree: true, characterData: true });
      }
    });

    function restoreFrom(state) {
      cells.forEach(function (c) { renderCell(c, state[c.getAttribute("data-cell")] || null); });
      save();
      renderList();
    }

    // initial load
    var saved = load();
    cells.forEach(function (c) { renderCell(c, saved[c.getAttribute("data-cell")] || null); });
    renderList();

    // drop targets
    cells.forEach(function (c) {
      c.addEventListener("dragover", function (e) {
        e.preventDefault();
        c.classList.add("bt-flow-cell-over");
      });
      c.addEventListener("dragleave", function () { c.classList.remove("bt-flow-cell-over"); });
      c.addEventListener("drop", function (e) {
        e.preventDefault();
        c.classList.remove("bt-flow-cell-over");
        var raw = e.dataTransfer.getData("text/plain");
        if (!raw) return;
        var data;
        try { data = JSON.parse(raw); } catch (err) { return; }
        if (!TYPES[data.type]) return;
        pushHistory();
        if (data.from && data.from !== c.getAttribute("data-cell")) {
          var fromCell = cells.filter(function (x) { return x.getAttribute("data-cell") === data.from; })[0];
          if (fromCell) renderCell(fromCell, null);
        }
        renderCell(c, { type: data.type, dir: data.dir || "right" });
        save();
        renderList();
      });
      // click-to-place fallback for touch devices (only when clicking bare cell background)
      c.addEventListener("click", function (e) {
        if (e.target !== c) return;
        if (!selectedTile) return;
        pushHistory();
        renderCell(c, { type: selectedTile.getAttribute("data-type"), dir: "right" });
        save();
        renderList();
        clearSelection();
      });
    });

    // palette tiles: drag source + tap-to-select fallback
    tiles.forEach(function (t) {
      t.addEventListener("dragstart", function (e) {
        e.dataTransfer.setData("text/plain", JSON.stringify({ type: t.getAttribute("data-type") }));
        e.dataTransfer.effectAllowed = "copy";
      });
      t.addEventListener("click", function () {
        if (selectedTile === t) { clearSelection(); return; }
        clearSelection();
        t.classList.add("bt-flow-tile-selected");
        selectedTile = t;
      });
    });

    if (undoBtn) {
      undoBtn.addEventListener("click", function () {
        if (!history.length) return;
        var prev = JSON.parse(history.pop());
        restoreFrom(prev);
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        pushHistory();
        restoreFrom({});
      });
    }
  }

  function init() {
    Array.prototype.slice.call(document.querySelectorAll(".bt-flow-editor")).forEach(initFlowEditor);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
