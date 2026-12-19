/*
 * 兩層導覽（群組 → 分頁）、全站的個股搜尋框，以及底部 tab bar 的收合行為。15 頁共用。
 *
 * ## 為什麼獨立成一支
 *
 * us.html 不是排行榜那支 SPA 的分頁——它只讀 data/us/index.json，不吃交易日與範圍
 * 那一整套狀態。以前它的導覽是照著 app.js 的 NAV **手抄一份寫死在 HTML 裡**，檔案
 * 裡還留著一句「分法改了的話這裡要跟著 app.js 一起改」。那種靠記性的約定遲早會漏，
 * 而且已經漏過一次：us.html 的前端版號卡在 25，index.html 都到 35 了。
 *
 * 現在兩頁的導覽都從這裡的同一份 NAV 畫出來，HTML 只留兩個空的 <nav>。
 *
 * ## 為什麼整支包在 IIFE 裡
 *
 * app.js 與 us.js 都是傳統 script，跟這支共用同一個全域語彙環境。兩邊都有
 * `const esc = …`，再宣告一次是 SyntaxError（不是覆寫，是整支掛掉）。所以只往外
 * 露一個 window.StockNav。
 */
window.StockNav = (function () {
  const esc = (s) => String(s).replace(/[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /**
   * 導覽的兩層：群組 → 分頁。
   *
   * 分組的軸是「使用者這一步要做什麼」，照一個波段交易者每天的流程排：先看今天、看盤勢、
   * 找標的、看單檔、照規則做，國際放最後。以前是依「資料種類」分（排行／技術／籌碼／資金…），
   * 結果處置放在技術、營收放在環境，不點進去猜不到在哪。
   *
   * 每組最多 6 項，手機 390 寬一排放得下。選股是例外（9 項），所以再切成三小段：
   * 電腦側欄用小標題隔開，手機分頁列換成「價量／籌碼／事件」三顆鈕、點了只展開那一段。
   *
   * 帶 href 的那一項是獨立的 html 頁（不吃日期與範圍那組狀態，所以不在 SPA 裡）；
   * 其餘都是 hash 路由。sec 是選股那三小段的歸屬。
   */
  const NAV = [
    { key: 'today', label: '今天', views: [
      { v: 'today', label: '今天' }] },
    { key: 'market', label: '盤勢', views: [
      { v: 'market', label: '大盤' },
      { v: 'futures', label: '期貨籌碼', href: 'futures.html' },
      { v: 'sector', label: '族群資金' },
      { v: 'instiflow', label: '法人族群' },
      { v: 'cycle', label: '景氣循環', href: 'cycle.html' }] },
    { key: 'pick', label: '選股', views: [
      { v: 'rank', label: '成交值排行', sec: '價量' },
      { v: 'combo', label: '技術選股', sec: '價量' },
      { v: 'structure', label: '突破回踩', sec: '價量' },
      { v: 'drawdown', label: '跌深', href: 'drawdown.html', sec: '價量' },
      { v: 'radar', label: '籌碼選股', sec: '籌碼' },
      { v: 'instirank', label: '法人買賣超', sec: '籌碼' },
      { v: 'holders', label: '集保大戶', sec: '籌碼' },
      { v: 'rev', label: '營收與財報', href: 'rev.html', sec: '事件' },
      { v: 'disposal', label: '處置股', href: 'disposal.html', sec: '事件' }] },
    { key: 'stock', label: '個股', views: [
      { v: 'stock', label: '查個股' }, { v: 'grid', label: '我的自選' }] },
    // 策略不回答「市場上發生了什麼」，回答「照規則我今天該做什麼」。底下有相反的派別：
    // 趨勢紀律（跌破均線就走）與價值紀律（跌下來、本益比回到自己的低檔就撿），擺在同一組，
    // 是要人先決定一筆錢屬於哪一派再照那一派做。
    //
    // 「研究」是索引頁（#/research）：進榜後表現、RSI 回測、期貨七指標、價值與策略的回測、
    // BACKTEST.md 各輪的結論，一列一個去處。進榜後表現（#/entry）併在它底下，見 ALIAS。
    { key: 'strategy', label: '策略', views: [
      { v: 'strategy', label: '三套策略', href: 'strategy.html' },
      { v: 'rule', label: '趨勢紀律', href: 'rule.html' },
      { v: 'value', label: '價值紀律', href: 'value.html' },
      { v: 'gooaye', label: 'MK 規則', href: 'gooaye.html' },
      { v: 'research', label: '研究' }] },
    { key: 'world', label: '國際', views: [
      { v: 'cross', label: '四市題材', href: 'cross.html' },
      { v: 'us', label: '美股', href: 'us.html' },
      { v: 'jp', label: '日股', href: 'jp.html' },
      { v: 'kr', label: '韓股', href: 'kr.html' },
      { v: 'quote', label: '上游報價' },
      { v: 'x', label: '供應鏈觀點', href: 'x.html' }] },
  ];

  /*
   * 併進別頁的路由：它們的網址照舊打得開（書籤、分享連結都不壞），只是不在導覽上，
   * 改由那一頁頂上的藥丸切過去。開著它們的時候，導覽要亮在合併後的那一項——
   * 開 #/moves 卻什麼都沒亮，看起來像走丟了。
   */
  const ALIAS = {
    moves: 'rank', streak: 'rank', period: 'rank', compare: 'rank',
    insti: 'instirank', instirun: 'instirank',
    flow: 'sector',
    burst: 'combo', ma: 'combo', macd: 'combo', rsi: 'combo',
    entry: 'research',
  };
  const navItemOf = (view) => ALIAS[view] || view;

  /*
   * 獨立頁面用 <body data-view="us"> 宣告「我不是 SPA，而且我停在這一頁」。
   * 沒有這個屬性的就是 index.html：連結維持純 hash，換頁才不會整支程式重載。
   */
  const standalone = document.body.dataset.view || null;
  const base = standalone ? 'index.html' : '';

  // 群組改了分法，舊的 stocktracker.nav 裡的群組鍵對不上新的群組，直接換一個鍵最乾淨。
  // 舊鍵不讀也不刪：留著無害，刪了反而萬一要退版就回不去。
  const NAV_KEY = 'stocktracker.nav2';

  /**
   * 每個群組上次停在哪一個網址。SPA 存整串 hash（回到「個股」時才會回到原本那一檔），
   * 獨立頁存檔名（策略、國際兩組大多是獨立頁，不記的話每次都從第一項開始）。
   */
  function loadNavLast() {
    try {
      const raw = JSON.parse(localStorage.getItem(NAV_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (err) {
      return {};
    }
  }

  const navLast = loadNavLast();

  const groupOf = (view) => {
    const item = navItemOf(view);
    // 認不得的路由 app.js 會畫成交值排行，所以退回排行所在的那一組（不是第一組「今天」）
    return NAV.find((g) => g.views.some((t) => t.v === item))
      || NAV.find((g) => g.views.some((t) => t.v === 'rank'));
  };

  /** 記下來的值轉成這一頁可以用的網址：hash 要看自己在不在 SPA 裡決定要不要補 index.html */
  const urlOf = (saved) => (saved.startsWith('#') ? base + saved : saved);

  /** 選股的三小段，依 NAV 裡出現的順序 */
  const secsOf = (group) => [...new Set(group.views.map((t) => t.sec).filter(Boolean))];

  /** 手機上點了哪一段。沒點過、或換了一頁，就跟著目前所在的那一頁。 */
  let openSec = null;
  let paintedItem = null;

  /** 畫兩層導覽。在 render() 的最前面呼叫：載入中也要看得到自己在哪一頁。 */
  function paintNav(view) {
    const group = groupOf(view);
    const item = navItemOf(view);
    const here = group.views.find((t) => t.v === item);
    paintGroupName(group);

    const remembered = standalone ? (here && here.href) : (location.hash || `#/${here ? here.v : group.views[0].v}`);
    if (remembered) {
      navLast[group.key] = remembered;
      try {
        localStorage.setItem(NAV_KEY, JSON.stringify(navLast));
      } catch (err) {
        /* 記不住就算了，下次從該群組的第一頁開始 */
      }
    }

    const tabs = document.querySelector('.tabs');
    if (tabs) {
      tabs.innerHTML = NAV.map((g) => {
        const first = g.views[0];
        const url = navLast[g.key] ? urlOf(navLast[g.key]) : first.href || `${base}#/${first.v}`;
        return `<a class="${g.key === group.key ? 'active' : ''}" href="${esc(url)}"`
          + `>${esc(g.label)}</a>`;
      }).join('');
    }

    const subtabs = document.querySelector('.subtabs');
    if (!subtabs) return;

    // 只有一頁的群組（今天）不畫分頁列：一條只有一項、而且永遠是選中的分頁列沒有資訊量
    if (group.views.length < 2) {
      subtabs.innerHTML = '';
      subtabs.removeAttribute('data-sec');
      paintFade();
      return;
    }

    /*
     * 以前獨立頁的分頁列會把 SPA 那幾項標成 ↗、SPA 則把獨立頁標成 ↗，同一個符號在兩邊
     * 意思剛好相反。使用者在意的是內容，不是那一頁是不是 SPA，所以 ↗ 全拿掉。
     */
    // is-off：手機上收起來的那兩段（電腦側欄全部攤開，CSS 不理這個 class）
    const link = (t) => `<a class="${t.v === item ? 'active' : ''}${t.sec && t.sec !== openSec ? ' is-off' : ''}"`
      + ` href="${esc(t.href || `${base}#/${t.v}`)}"${t.sec ? ` data-sec="${esc(t.sec)}"` : ''}>${esc(t.label)}</a>`;

    const secs = secsOf(group);
    const cur = (here && here.sec) || secs[0];
    if (secs.length && (item !== paintedItem || !secs.includes(openSec))) openSec = cur;
    paintedItem = item;
    if (!secs.length) {
      subtabs.innerHTML = group.views.map(link).join('');
      subtabs.removeAttribute('data-sec');
      paintFade();
      return;
    }

    // 有小段的群組：每段前面一個小標題（電腦側欄用），外加一排段落鈕（手機用），
    // 兩種都畫進去、由 CSS 依寬度決定露哪一種——同一份 DOM，不必聽 resize 重畫。
    subtabs.innerHTML = `<span class="subtabs__secs" role="group" aria-label="${esc(group.label)}分段">${secs
      .map((s) => `<button type="button" class="subtabs__sec${s === openSec ? ' is-open' : ''}${s === cur ? ' has-here' : ''}"`
        + ` data-open-sec="${esc(s)}">${esc(s)}</button>`).join('')}</span>`
      + secs.map((s) => `<span class="subtabs__head" data-sec="${esc(s)}">${esc(s)}</span>`
        + group.views.filter((t) => t.sec === s).map(link).join('')).join('');
    subtabs.dataset.sec = openSec;
    paintFade();
  }

  /*
   * ## 手機頁首：群組名稱取代站名
   *
   * 390 寬的頁首以前擠了站名、範圍、日期、主題切換，站名被截成「台股…」——截掉的字沒有
   * 資訊，留下的兩個字也沒有。手機上改成只寫所在的群組（「選股」「策略」），h1 由 CSS
   * 藏起來；電腦與平板照舊是 h1。群組名跟著 paintNav 換，SPA 換頁時也會更新。
   */
  function paintGroupName(group) {
    const top = document.querySelector('.app-bar__top');
    if (!top) return;
    let el = top.querySelector('.app-bar__group');
    if (!el) {
      el = document.createElement('span');
      el.className = 'app-bar__group';
      top.insertBefore(el, top.firstChild);
    }
    el.textContent = group.label;
  }

  /*
   * ## 手機分頁列的「右邊還有」提示
   *
   * 分頁列放不下時是整排橫捲，但捲軸是藏起來的，擠出畫面的那幾項等於不存在（以前「環境」
   * 群組的「觀點」就是這樣消失的）。放得下就什麼都不加；放不下且還沒捲到底，右緣淡出。
   */
  function paintFade(reveal = true) {
    const el = document.querySelector('.subtabs');
    if (!el) return;
    // 只在畫導覽、換段、改視窗大小時把選中的那一項捲進來；使用者自己捲的時候不拉回去——
    // 以前捲動也會叫這裡，矮視窗的側欄一捲離「成交值排行」就被彈回頂端，底下的處置股永遠點不到
    if (reveal) revealActive(el);
    const more = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    el.classList.toggle('has-more', more);
    // 電腦側欄是直的：矮視窗（1280×700）放不下選股九項加三個小標題，最後一項被切在底下。
    // 還沒捲到底就讓底緣淡出（CSS 只在桌面版吃這個 class）
    const below = el.scrollHeight - el.clientHeight - el.scrollTop > 2;
    el.classList.toggle('has-more-y', below);
  }

  /*
   * 選中的那一項要看得到：手機上它可能在右邊被擠出去（國際的「供應鏈觀點」），電腦側欄
   * 在矮螢幕上可能在底下（選股九項加三個小標題）。只捲分頁列自己，不用 scrollIntoView——
   * 那會連外層一起捲，桌面版的外殼是不准捲的。
   */
  function revealActive(el) {
    const a = el.querySelector('a.active:not(.is-off)');
    if (!a) return;
    const r = a.getBoundingClientRect();
    const c = el.getBoundingClientRect();
    if (!r.width || !c.width) return;
    if (r.right > c.right) el.scrollLeft += r.right - c.right + 24;
    else if (r.left < c.left) el.scrollLeft -= c.left - r.left + 24;
    // 往下多捲 48px：底緣有淡出提示（has-more-y），選中的那一項不能剛好停在淡出的那一段裡
    if (r.bottom > c.bottom - 44) el.scrollTop += r.bottom - c.bottom + 48;
    else if (r.top < c.top) el.scrollTop -= c.top - r.top + 12;
  }

  {
    const el = document.querySelector('.subtabs');
    if (el) {
      el.addEventListener('scroll', () => paintFade(false), { passive: true });
      window.addEventListener('resize', () => paintFade());
      // 側欄的高度不只跟著視窗變：頁首的資料日那一行、頁尾載入後換行，分頁列都會被擠矮，
      // 選中的那一項就掉到底下看不到。量分頁列自己的大小，變了就再捲一次、重算提示
      if (window.ResizeObserver) new ResizeObserver(() => paintFade()).observe(el);
      // 段落鈕：只換展開哪一段，不換頁
      el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-open-sec]');
        if (!btn) return;
        openSec = btn.dataset.openSec;
        el.dataset.sec = openSec;
        el.querySelectorAll('[data-open-sec]').forEach((b) => b.classList.toggle('is-open', b === btn));
        el.querySelectorAll('a[data-sec]').forEach((a) => a.classList.toggle('is-off', a.dataset.sec !== openSec));
        el.scrollLeft = 0;
        paintFade();
      });
    }
  }

  // 沒帶 hash 時跟 app.js 的 parseHash 一樣，到「今天」
  const homeView = () => 'today';
  const viewFromHash = () => location.hash.replace(/^#\/?/, '').split('?')[0].split('/')[0] || homeView();

  paintNav(standalone || viewFromHash());

  /*
   * ## 全站的個股搜尋
   *
   * 個股頁是全站的匯流點，但以前要先切到「查詢 → 個股」才搜得到。這裡在每一頁（含 14 支
   * 獨立頁）都放一個框：電腦在側欄最上面，手機在頁首放一顆放大鏡，點了才展開。
   *
   * 名單是 data/industry.json 的 names（代號 → 簡稱，約 80 KB），**第一次聚焦才載入**——
   * 多數人開頁不是為了搜尋，不該每一頁都先多抓這一份。
   *
   * 選中之後一律到 index.html#/stock/<代號>：在 SPA 裡只換 hash，在獨立頁就整頁跳過去。
   */
  const SEARCH_MAX = 8;
  let names = null;       // [[代號, 名稱], ...]
  let loading = null;
  // 名單讀不到（離線、industry.json 壞了）。不標的話清單會一直寫「載入中…」，看起來像當掉；
  // 標了就改說讀不到、照樣讓人輸入代號按 Enter 前往。
  // 失敗後只在下一次聚焦（retry）時重試：打字、按 Enter 不再重抓，不然離線時每打一個字
  // 就多一筆失敗的請求。
  let failed = false;

  function loadNames(retry) {
    if (names) return Promise.resolve(names);
    if (loading) return loading;
    if (failed && !retry) return Promise.resolve([]);
    loading = fetch('data/industry.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => { names = Object.entries((d && d.names) || {}); failed = false; return names; })
      .catch(() => { loading = null; names = null; failed = true; return []; });
    return loading;
  }

  /** 代號完全相符 > 代號開頭 > 名稱開頭 > 名稱包含 > 代號包含 */
  function match(q) {
    const s = q.trim().toUpperCase();
    if (!s || !names) return [];
    const scored = [];
    for (const [code, name] of names) {
      const c = code.toUpperCase();
      const n = String(name).toUpperCase();
      let score = -1;
      if (c === s) score = 0;
      else if (c.startsWith(s)) score = 1;
      else if (n.startsWith(s)) score = 2;
      else if (n.includes(s)) score = 3;
      else if (c.includes(s)) score = 4;
      if (score >= 0) scored.push([score, code, name]);
    }
    scored.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
    return scored.slice(0, SEARCH_MAX).map(([, code, name]) => ({ code, name }));
  }

  function goStock(code) {
    const hash = `#/stock/${encodeURIComponent(code)}`;
    if (standalone) location.href = `index.html${hash}`;
    else location.hash = hash;
  }

  const SEARCH_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" '
    + 'stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>';

  const search = document.createElement('div');
  search.className = 'nav-search';
  search.setAttribute('role', 'search');
  search.innerHTML = `<input type="search" class="nav-search__input" placeholder="搜個股：代號或名稱"
      aria-label="搜尋個股" autocomplete="off" spellcheck="false" enterkeyhint="go"
      role="combobox" aria-expanded="false" aria-controls="nav-search-list" aria-autocomplete="list">
    <kbd class="nav-search__key" aria-hidden="true">/</kbd>
    <button type="button" class="nav-search__close" aria-label="關閉搜尋">✕</button>
    <ul class="nav-search__list" id="nav-search-list" role="listbox" hidden></ul>`;

  const tabsEl = document.querySelector('.tabs');
  if (tabsEl) tabsEl.parentNode.insertBefore(search, tabsEl);

  /*
   * ## 桌面：群組與搜尋搬進頁首那一列
   *
   * 電腦版是「交易終端」的頂列：站名｜六個群組｜搜尋｜範圍、日期、主題，一列排完。
   * 這幾樣在 DOM 裡是 header 外面的兄弟（手機上群組是底部的分頁列、搜尋是展開的一條），
   * CSS 沒辦法把兄弟塞進另一個元素的 flex 列裡，所以寬螢幕時把兩個節點搬進
   * .app-bar__top（站名後面），變窄就搬回原位。搬的是同一個節點，事件與狀態都跟著走。
   */
  const DESK_MQ = window.matchMedia('(min-width: 1024px)');
  const homeTop = document.querySelector('.app-bar__top');
  const homeMark = document.createComment('nav-home');
  if (tabsEl && homeTop) {
    tabsEl.parentNode.insertBefore(homeMark, search);
    const placeNav = () => {
      if (DESK_MQ.matches) {
        const h1 = homeTop.querySelector('h1');
        const after = h1 ? h1.nextSibling : homeTop.firstChild;
        homeTop.insertBefore(tabsEl, after);
        homeTop.insertBefore(search, tabsEl.nextSibling);
      } else if (tabsEl.parentNode === homeTop) {
        homeMark.parentNode.insertBefore(search, homeMark.nextSibling);
        search.parentNode.insertBefore(tabsEl, search.nextSibling);
      }
    };
    placeNav();
    DESK_MQ.addEventListener('change', placeNav);
  }

  const input = search.querySelector('input');
  const list = search.querySelector('ul');
  let hits = [];
  let pick = -1;

  function paintList() {
    const q = input.value.trim();
    if (!q) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    const code = /^[0-9A-Za-z]{4,6}$/.test(q);
    list.innerHTML = !names
      ? `<li class="nav-search__note">${failed
        ? `名單載入失敗，${code ? '按 Enter 直接開這個代號' : '可以直接輸入代號（例如 2330）按 Enter 前往'}`
        : '名單載入中…'}</li>`
      : hits.length
        ? hits.map((h, i) => `<li role="option" id="nav-search-${i}" aria-selected="${i === pick}"`
          + ` class="${i === pick ? 'is-pick' : ''}" data-code="${esc(h.code)}">`
          + `<b>${esc(h.code)}</b> ${esc(h.name)}</li>`).join('')
        : `<li class="nav-search__note">找不到「${esc(q)}」${code ? '，按 Enter 直接開這個代號' : ''}</li>`;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (pick >= 0) input.setAttribute('aria-activedescendant', `nav-search-${pick}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function refresh() {
    hits = match(input.value);
    pick = hits.length ? 0 : -1;
    paintList();
  }

  function openSearch() {
    search.classList.add('is-open');
    input.focus();
  }

  function closeSearch() {
    search.classList.remove('is-open');
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
  }

  function choose(code) {
    input.value = '';
    hits = [];
    closeSearch();
    input.blur();
    goStock(code);
  }

  input.addEventListener('focus', () => {
    loadNames(true).then(() => { if (input.value.trim()) refresh(); });
  });
  input.addEventListener('input', () => {
    if (names) refresh();
    else { paintList(); loadNames().then(refresh); }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return;
      e.preventDefault();
      pick = (pick + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
      paintList();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const q = input.value.trim();
      if (!q) return;
      const go = () => {
        hits = match(q);
        if (hits.length) choose(hits[Math.max(0, pick)].code);
        // 名單外的代號（新上市、ETF）照樣讓它去，個股頁自己會說查不到
        else if (/^[0-9A-Za-z]{4,6}$/.test(q)) choose(q.toUpperCase());
      };
      if (names) go();
      else loadNames().then(go);
    } else if (e.key === 'Escape') {
      input.value = '';
      closeSearch();
      input.blur();
    }
  });
  // mousedown 而不是 click：click 之前輸入框會先 blur，清單就先關掉了
  list.addEventListener('mousedown', (e) => {
    const li = e.target.closest('[data-code]');
    if (!li) return;
    e.preventDefault();
    choose(li.dataset.code);
  });
  input.addEventListener('blur', () => {
    // 延一拍：讓上面那個 mousedown 先處理完
    setTimeout(() => {
      if (document.activeElement === input) return;
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      if (!input.value.trim()) search.classList.remove('is-open');
    }, 150);
  });
  search.querySelector('.nav-search__close').addEventListener('click', () => {
    input.value = '';
    closeSearch();
  });

  // 手機與平板：頁首一顆放大鏡，點了才展開搜尋列（電腦版這顆由 CSS 藏起來）
  const barTop = document.querySelector('.app-bar__top');
  if (barTop) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-search-btn';
    btn.setAttribute('aria-label', '搜尋個股');
    btn.title = '搜尋個股（/）';
    btn.innerHTML = SEARCH_ICON;
    btn.addEventListener('click', openSearch);
    barTop.appendChild(btn);
    mountMore(barTop);
  }

  /*
   * ## 手機頁首的「⋯」選單：主題切換與範圍
   *
   * 手機頁首只留群組名、日期與搜尋，主題撥桿與範圍選單（index.html 才有）由 CSS 在窄螢幕藏起來，
   * 改從這顆「⋯」打開。選單裡**不搬原本的元件**：
   *
   * - 範圍：#scope-select 的 change 事件是 app.js 綁的（存 localStorage、重畫），選項也是它填的。
   *   這裡放一個代理選單，打開時照抄選項與目前值；選了就把值寫回 #scope-select、
   *   對它發一個 change——走的是原本那一條路，app.js 一行不用改。
   * - 主題：theme.js 的撥桿在 DOMContentLoaded 才掛到 .app-bar__top（比這支晚），
   *   這裡直接叫 StockTheme.toggle()，同一個 set() 路徑，撥桿的外觀它自己會跟著更新。
   *
   * 電腦與平板（≥768px）這顆按鈕與選單都藏起來，頁首長得跟以前一樣。
   */
  function mountMore(top) {
    const bar = top.parentNode;
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'app-more-btn';
    more.setAttribute('aria-label', '更多設定');
    more.setAttribute('aria-haspopup', 'true');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-controls', 'app-more');
    more.title = '主題與範圍';
    more.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor">'
      + '<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';
    top.appendChild(more);

    const scope = document.getElementById('scope-select');
    const menu = document.createElement('div');
    menu.className = 'app-more';
    menu.id = 'app-more';
    menu.hidden = true;
    menu.innerHTML = `<p class="app-more__site">台股儀表板</p>
      <button type="button" class="app-more__row" data-more="theme" role="switch" aria-checked="false">
        <span>暗色模式</span><b class="app-more__val"></b></button>
      ${scope ? `<label class="app-more__row app-more__row--scope"><span>${esc(scope.getAttribute('aria-label') || '範圍')}</span>
        <select class="app-more__scope"></select></label>` : ''}`;
    bar.appendChild(menu);

    const themeRow = menu.querySelector('[data-more="theme"]');
    const proxy = menu.querySelector('.app-more__scope');

    const paintMenu = () => {
      const dark = window.StockTheme ? window.StockTheme.get() === 'dark' : false;
      themeRow.setAttribute('aria-checked', String(dark));
      themeRow.querySelector('.app-more__val').textContent = dark ? '開' : '關';
      if (proxy && scope) {
        proxy.innerHTML = scope.innerHTML;
        proxy.value = scope.value;
      }
    };

    const close = () => {
      menu.hidden = true;
      more.setAttribute('aria-expanded', 'false');
    };
    const open = () => {
      paintMenu();
      menu.hidden = false;
      more.setAttribute('aria-expanded', 'true');
    };

    more.addEventListener('click', (e) => {
      e.stopPropagation();
      if (menu.hidden) open();
      else close();
    });
    themeRow.addEventListener('click', () => {
      if (window.StockTheme) window.StockTheme.toggle();
      paintMenu();
    });
    if (proxy && scope) {
      proxy.addEventListener('change', () => {
        scope.value = proxy.value;
        scope.dispatchEvent(new Event('change', { bubbles: true }));
        close();
      });
    }
    // 點選單外面、按 Esc、換頁都收起來
    document.addEventListener('click', (e) => {
      if (!menu.hidden && !menu.contains(e.target) && e.target !== more) close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) { close(); more.focus(); }
    });
    window.addEventListener('hashchange', close);
  }

  // 鍵盤「/」聚焦搜尋；正在打字的時候（輸入框、選單、可編輯區）不搶
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    openSearch();
  });

  /*
   * ## 底部 tab bar 的自動收合：往下滑收起、往上滑出現
   *
   * 用**方向**而不是「停止捲動」當觸發。讀清單時停頓一直在發生——滑一段、看幾列、
   * 再滑一段——用停止當條件的話，bar 會在每個停頓彈出來又在下一個手勢消失，動畫的
   * 頻率跟使用者的意圖完全無關。iOS 的慣性捲動還會讓它更糟：手指早就離開螢幕了，
   * scroll 事件還在噴，得靠 debounce 猜「這次是真的停了嗎」，猜早了就在慣性中途彈出。
   *
   * 往上滑本身就是「我要回去／我要換頁」的手勢，拿它當條件，想用導覽的那一刻它就在了。
   *
   * 只在直立手機掛監聽——桌面版的導覽在側邊欄，根本不會動。
   */
  const bar = document.querySelector('.tabs');
  if (bar) {
    const phone = window.matchMedia('(max-width: 767px)');
    let last = 0;
    let ticking = false;

    const show = () => bar.classList.remove('is-away');

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const y = Math.max(0, window.scrollY);
        // 手指微抖、或橡皮筋回彈那幾 px，不該讓 bar 抽動
        if (Math.abs(y - last) < 6) return;
        // 頂端那 80px 一律顯示：剛進頁面就先把導覽藏起來是最沒道理的一種
        bar.classList.toggle('is-away', y > last && y > 80);
        last = y;
      });
    }

    function apply() {
      window.removeEventListener('scroll', onScroll);
      show();
      if (!phone.matches) return;
      last = Math.max(0, window.scrollY);
      window.addEventListener('scroll', onScroll, { passive: true });
    }

    apply();
    phone.addEventListener('change', apply);
    // 換頁之後導覽一定要在：使用者剛用完它，下一步很可能還要再用一次
    window.addEventListener('hashchange', show);
  }

  return { NAV, ALIAS, groupOf, navItemOf, paintNav };
})();
