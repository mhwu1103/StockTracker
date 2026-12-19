/*
 * 說明卡收合與手機條件抽屜（docs/lib/fold.js）。15 支 html 都載這一支，排在各頁自己的 js 前面。
 *
 * ── 一、說明卡 ──────────────────────────────────────────────────────────────
 *
 * 「這一頁在講什麼」「怎麼讀」這類說明，每次都攤開會把結果推到很下面（手機上尤其嚴重）。
 * 寫法就是原生的 <details>，這一支只負責「記住」與「第一次展開」：
 *
 *   <details class="explain" data-fold="radar">
 *     <summary>…</summary>
 *     …說明…
 *   </details>
 *
 *   - 預設收合。使用者展開或收起，記在 localStorage 'stocktracker.fold'：{鍵: true/false}，
 *     重新整理、下次再來都照記住的樣子。
 *   - 第一次造訪（這個鍵從沒記過）：這一次展開，同時記成 false——下次回來就收著，
 *     除非這一次使用者自己動過它。同一次造訪裡頁面重畫（換日期、按藥丸），照樣展開。
 *   - data-fold="鍵"：建議寫。沒寫的話鍵是「頁面:summary 的字」，頁面是獨立頁的
 *     body[data-view]，或 index.html 的路由（#/radar → radar）。改了 summary 的字就等於換鍵。
 *   - data-fold-first="0"：第一次也不展開。給放在結果上面的小提示用，第一屏要留給結果。
 *   - data-fold="off"：這一張不歸 fold.js 管（頁面自己控制 open）。
 *   - 不想要 .explain 外觀的 details（例如紀律頁的 .rule-more），只寫 data-fold="鍵" 也歸 fold.js 管。
 *   - 寫 open 屬性沒有用：fold.js 會照記住的狀態蓋掉。
 *   - 頁面用 innerHTML 重畫隨時都行：MutationObserver 看到新的 details.explain（或 details[data-fold]）就套上狀態
 *     （在下一次畫面更新之前，不會閃一下）。要同步套用可以呼叫 Fold.apply(root)。
 *
 * 外觀在 style.css 的「說明卡收合」：一般的 details.explain 是卡片裡一行小字的「▸ 怎麼讀」，
 * 整張卡收合用 <details class="card explain"><summary><h2>…</h2></summary>…</details>，
 * 標題列跟 .card > h2 長得一樣。
 *
 * ── 二、手機條件抽屜 ────────────────────────────────────────────────────────
 *
 * 篩選條件四排以上的頁（技術選股、籌碼選股、景氣），手機上條件收成一顆鈕，點開是底部抽屜：
 *
 *   view.innerHTML = Fold.drawer('combo', { label: '條件', count: 2, sub: '近 3 日 · 站上 20 日',
 *     done: '看結果（12 檔）' }, conds);
 *
 *   - 電腦版（≥768px）鈕與抽屜頭都藏起來，條件原樣排在原處，外觀不變。
 *   - 條件還是頁面原本的 DOM、原本的事件委派；抽屜只是 CSS 把它挪到畫面底部。
 *   - 頁面按了條件會整頁重畫：抽屜開著的話重畫後照樣開著、捲動位置也留著，
 *     可以一次挑好幾排；按「看結果」、點陰影、按 Esc 收起來。換頁（hashchange）一律收起。
 *   - label／sub／done 是 HTML，呼叫端自己跳脫。
 */
(function () {
  'use strict';

  const KEY = 'stocktracker.fold';
  const SEL = 'details.explain, details[data-fold]';

  let store = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) store = raw;
  } catch (err) {
    /* 讀不到就當全部沒看過 */
  }
  // 這一次載入頁面裡各鍵的狀態。第一次造訪展開的那幾張，重畫時要照樣展開，
  // 而 store 裡已經記成 false 了，所以另外記一份
  const live = new Map();

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(store));
    } catch (err) {
      /* 記不住就算了，下次回來照預設 */
    }
  }

  function pageId() {
    const standalone = document.body && document.body.dataset.view;
    if (standalone) return standalone;
    const m = location.hash.match(/^#\/([\w-]+)/);
    return m ? m[1] : 'home';
  }

  function keyOf(el) {
    if (el.dataset.fold) return el.dataset.fold;
    const sum = el.querySelector(':scope > summary');
    const text = (sum ? sum.textContent : '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return `${pageId()}:${text}`;
  }

  function applyOne(el) {
    if (el.dataset.fold === 'off' || el.dataset.foldKey) return;
    const key = keyOf(el);
    el.dataset.foldKey = key;
    let open;
    if (live.has(key)) {
      open = live.get(key);
    } else if (Object.prototype.hasOwnProperty.call(store, key)) {
      open = store[key] === true;
    } else {
      open = el.dataset.foldFirst !== '0';
      store[key] = false;
      save();
    }
    live.set(key, open);
    if (el.open !== open) el.open = open;
  }

  // toggle 不冒泡，捕獲階段在 document 上接得到。fold.js 自己設 open 也會觸發一次，
  // 那時 el.open 跟 live 一樣，略過
  document.addEventListener('toggle', (ev) => {
    const el = ev.target;
    if (!(el instanceof HTMLDetailsElement) || !el.dataset.foldKey) return;
    const key = el.dataset.foldKey;
    if (live.get(key) === el.open) return;
    live.set(key, el.open);
    store[key] = el.open;
    save();
  }, true);

  // ── 抽屜 ──────────────────────────────────────────────────────────────

  // 鍵 → { open, top }。只存在記憶體：抽屜開著是「這一次正在挑條件」，不該留到下次
  const drawers = new Map();

  function drawer(key, opts, inner) {
    const o = opts || {};
    const label = o.label || '條件';
    const count = o.count === undefined || o.count === null ? '' : `（已選 ${o.count}）`;
    return `<div class="cdrawer" data-drawer="${key}">
      <button type="button" class="cdrawer__btn" data-drawer-toggle aria-expanded="false">
        <span class="cdrawer__label"><b>${label}${count}</b>${o.sub ? `<small>${o.sub}</small>` : ''}</span>
        <i aria-hidden="true">▴</i>
      </button>
      <div class="cdrawer__shade" data-drawer-close></div>
      <div class="cdrawer__panel" tabindex="-1">
        <div class="cdrawer__head"><b>${o.title || label}</b>
          <button type="button" class="cdrawer__done" data-drawer-close>${o.done || '看結果'}</button></div>
        ${inner}
      </div>
    </div>`;
  }

  function paintDrawer(el) {
    const st = drawers.get(el.dataset.drawer);
    const open = !!(st && st.open);
    el.classList.toggle('is-open', open);
    const btn = el.querySelector('.cdrawer__btn');
    if (btn) btn.setAttribute('aria-expanded', String(open));
    if (open && st.top) {
      const panel = el.querySelector('.cdrawer__panel');
      if (panel) panel.scrollTop = st.top;
    }
  }

  function lock() {
    document.documentElement.classList.toggle('cdrawer-on', !!document.querySelector('.cdrawer.is-open'));
  }

  function setDrawer(el, open) {
    const key = el.dataset.drawer;
    drawers.set(key, { open, top: open ? (drawers.get(key) || {}).top || 0 : 0 });
    paintDrawer(el);
    el.classList.toggle('is-opening', open);
    lock();
    if (open) {
      const panel = el.querySelector('.cdrawer__panel');
      if (panel) panel.focus({ preventScroll: true });
    } else {
      const btn = el.querySelector('.cdrawer__btn');
      if (btn && btn.offsetParent) btn.focus({ preventScroll: true });
    }
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-drawer-toggle], [data-drawer-close]');
    if (!t) return;
    const el = t.closest('.cdrawer');
    if (!el) return;
    setDrawer(el, t.hasAttribute('data-drawer-toggle') ? !el.classList.contains('is-open') : false);
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    document.querySelectorAll('.cdrawer.is-open').forEach((el) => setDrawer(el, false));
  });

  // 抽屜裡捲到哪，重畫之後捲回去（scroll 不冒泡，用捕獲）
  document.addEventListener('scroll', (ev) => {
    const p = ev.target;
    if (!(p instanceof Element) || !p.classList.contains('cdrawer__panel')) return;
    const el = p.closest('.cdrawer');
    const st = el && drawers.get(el.dataset.drawer);
    if (st && st.open) st.top = p.scrollTop;
  }, true);

  window.addEventListener('hashchange', () => {
    drawers.clear();
    document.querySelectorAll('.cdrawer.is-open').forEach(paintDrawer);
    lock();
  });

  // ── 掃描 ──────────────────────────────────────────────────────────────

  function apply(root) {
    const r = root || document;
    if (r.matches) {
      if (r.matches(SEL)) applyOne(r);
      if (r.matches('.cdrawer')) paintDrawer(r);
    }
    if (!r.querySelectorAll) return;
    r.querySelectorAll(SEL).forEach(applyOne);
    r.querySelectorAll('.cdrawer').forEach(paintDrawer);
  }

  const mo = new MutationObserver((list) => {
    let drawerTouched = false;
    for (const m of list) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        apply(n);
        if (!drawerTouched && (n.matches('.cdrawer') || n.querySelector('.cdrawer'))) drawerTouched = true;
      }
      if (!drawerTouched) {
        for (const n of m.removedNodes) {
          if (n.nodeType === 1 && (n.matches('.cdrawer') || n.querySelector('.cdrawer'))) drawerTouched = true;
        }
      }
    }
    if (drawerTouched) lock();
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
  apply(document);

  window.Fold = { apply, drawer };
}());
