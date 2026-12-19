/*
 * MK 大腦（gooaye.html）：MK 講過的規則，哪些經得起台股資料的回測，今天照那些規則挑出來的是誰。
 *
 *   今天   只列回測成立的規則挑出來的股票（營收創高後的漂移、突破＋營收加速、整理後突破），
 *          營收創高那一份可以再加 RSI 濾網（要不要加由使用者選，記在 localStorage），
 *          以及回測說要避開的（強勢股剛破季線、創一年新低、大盤創新高時的落後股、低基期的高 YoY）
 *   大盤   加權指數相對季線、年線的位置，照他的原話跑出來的「持有／空手」；融資水位與維持率；
 *          VIX、油價、初領失業金
 *   規則   他講過的每一條規則與回測結論：成立、只在多頭、只能控風險、證據不足、推翻
 *
 * 清單與判斷全在 scripts/build_gooaye.py 算好（算式跟回測共用 scripts/gooaye.py），這裡只畫。
 * 每一份清單的標題下面都寫回測數字——頁面上不能長得比回測更有把握。
 */

const DATA = 'data';

const TABS = [
  { value: 'today', label: '今天' },
  { value: 'market', label: '大盤' },
  { value: 'rules', label: '規則' },
];

const VERDICT = {
  ok: { label: '成立', cls: 'ok' },
  bull: { label: '只在多頭', cls: 'bull' },
  risk: { label: '只能控風險', cls: 'risk' },
  weak: { label: '證據不足', cls: 'weak' },
  no: { label: '不成立', cls: 'no' },
};

const PAGE = 20;
const DRIFT_FIRST = 8;     // 營收創高那張表第一屏列幾檔
const DRIFT_DAYS = 20;     // 營收創高後的漂移，回測持有 20 個交易日（build_gooaye.py 的 DRIFT_DAYS）
const KEY_TAB = 'stocktracker.gooayetab';
const KEY_RSI = 'stocktracker.gooayersi';
const RSI_OPTS = [
  { value: 'all', label: '不限 RSI' },
  { value: 'hot', label: 'RSI ≥ 70' },
];

const state = { data: null, tab: 'today', rsi: 'all', more: {}, q: '', stocks: undefined, open: new Set() };   // open：展開的清單   // stocks：undefined 還沒載、null 載不到

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, digits = 2) => (v === null || v === undefined ? '—'
  : Number(v).toLocaleString('zh-TW', { maximumFractionDigits: digits }));
const pct = (v, digits = 0) => {
  if (v === null || v === undefined) return '—';
  const t = Number(v).toFixed(digits);
  return Number(t) === 0 ? `${(0).toFixed(digits)}%` : `${v > 0 ? '+' : ''}${t}%`;
};
const dir = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

function pills(name, options, current) {
  return `<div class="pills">${options
    .map((o) => `<button class="pill ${o.value === current ? 'active' : ''}" data-${name}="${o.value}">${esc(o.label)}</button>`)
    .join('')}</div>`;
}

const rule = (k) => state.data.rules.find((r) => r.k === k);

function verdictTag(v) {
  const x = VERDICT[v] || VERDICT.weak;
  return `<span class="gy-verdict gy-verdict--${x.cls}">${x.label}</span>`;
}

// --------------------------------------------------------------------------
// 折線圖：每一條線各自的刻度不一樣時（指數與均線同刻度、融資與維持率不同刻度），各畫各的。
// lwc.js（TradingView Lightweight Charts）畫：可拖曳縮放，十字線移到哪天，左上角列出那天的數字（兼圖例）
// --------------------------------------------------------------------------
const LINE_STYLE = {
  'cyc-line--mkt': { color: '--text' },
  'gy-line--ma60': { color: '--accent', thin: true },
  'gy-line--ma240': { color: '--star1', thin: true, dash: true },
};

function lineChart(dates, series, { height = 0, digits = 0, suffix = '' } = {}) {
  if (!series.some((s) => s.v.some((x) => x !== null && x !== undefined))) return '';
  return LWChart.slot({
    dates, digits, suffix, ...(height ? { height } : {}),
    series: series.map((s) => ({ ...LINE_STYLE[s.cls], label: s.label, data: s.v })),
  });
}

// --------------------------------------------------------------------------
// 今天
// --------------------------------------------------------------------------
function stockLink(r, extra) {
  return `<a class="row gy-row" href="index.html#/stock/${esc(r.c)}">
    <span class="ident">
      <span class="name">${esc(r.n || r.c)}</span>
      <span class="code">${esc(r.c)}${r.ind ? ` · ${esc(r.ind)}` : ''}${extra.sub ? ` · ${extra.sub}` : ''}</span>
    </span>
    <span class="figures"><span class="value ${extra.cls || ''}">${extra.main}</span><span class="price">${extra.foot}</span></span>
  </a>`;
}

// keep：只留符合的列（篩選是在前端做的，後端這一份沒有截）；extra：規則說明底下再放的東西
// 「今天」分頁的主清單之外都畫成一小塊：標題、回測一句話、前三檔，整份清單收在摺疊裡（點開跟原本一樣一列一檔）
function listCard(key, { title, small, ruleKey, avoid = false, row, empty, keep, extra = '' }) {
  const L0 = state.data.lists[key];
  const L = keep ? { n: L0.rows.filter(keep).length, rows: L0.rows.filter(keep) } : L0;
  const R = rule(ruleKey);
  const shown = L.rows.slice(0, PAGE * (state.more[key] || 1));
  const rest = L.rows.length - shown.length;
  const peek = L.rows.slice(0, 3).map((r) => {
    const x = row(r);
    return `<a class="gy2-chip" href="index.html#/stock/${esc(r.c)}"><b>${esc(r.n || r.c)}</b><span class="${x.cls || ''}">${x.main}</span></a>`;
  }).join('');
  return `<div class="gy2-mini ${avoid ? 'is-avoid' : ''}" id="list-${key}">
    <div class="gy2-mini__head"><h3>${title} <span class="num">${L.n}</span> <small>檔${keep ? `（共 ${L0.n}）` : ''}${L.n > L.rows.length ? `，列前 ${L.rows.length}` : ''}${small ? ` · ${small}` : ''}</small></h3>
      ${R ? verdictTag(R.verdict) : ''}</div>
    ${R ? `<p class="gy2-mini__why">他說「<b>${esc(R.rule)}</b>」${R.verdict === 'no' ? '，資料說不是' : ''}：${esc(R.stat)}</p>` : ''}
    ${extra}
    ${L.rows.length ? `<div class="gy2-chips">${peek}</div>
    <details class="gy2-fold" data-open="${key}" ${state.open.has(key) ? 'open' : ''}>
      <summary>整份清單（${L.rows.length} 檔）</summary>
      ${shown.map((r) => stockLink(r, row(r))).join('')}
      ${rest > 0 ? `<button class="cyc-morebtn" data-more="${key}">再列 ${Math.min(PAGE, rest)} 檔（還有 ${rest}）</button>` : ''}
    </details>` : `<p class="hint gy2-empty">${empty}</p>`}
  </div>`;
}

/** 營收創新高之後：最強的一份，畫成表（營收年增、連續創高、RSI、公布後） */
function driftCard({ pending, hot, cut, keep }) {
  const L0 = state.data.lists.drift;
  const rows = keep ? L0.rows.filter(keep) : L0.rows;
  const R = rule('drift');
  // 第一屏只列 8 檔（跟左邊的大盤卡一樣高），「再列」一次加 20 檔
  const shown = rows.slice(0, DRIFT_FIRST + PAGE * ((state.more.drift || 1) - 1));
  const rest = rows.length - shown.length;
  const rsiBar = (v) => (v === null || v === undefined ? '<span class="gy2-na">—</span>'
    : `<span class="gy2-rsi"><span class="gy2-rsi__bar"><i style="width:${Math.min(100, Math.max(0, v))}%" class="${v >= cut ? 'is-hot' : ''}"></i><em style="left:${cut}%"></em></span><b class="num">${v}</b></span>`);
  const body = shown.map((r) => `<tr>
      <th><a href="index.html#/stock/${esc(r.c)}"><span class="gy2-code num">${esc(r.c)}</span> <b>${esc(r.n || r.c)}</b></a><small>${esc(r.m)} 營收${r.ind ? ` · ${esc(r.ind)}` : ''}</small></th>
      <td class="num up">${pct(r.yoy)}</td>
      <td class="num">${r.streak} <i class="gy2-unit">個月</i></td>
      <td>${rsiBar(r.rsi)}</td>
      <td class="num ${r.day === null ? '' : dir(r.r)}">${r.day === null ? '公布中' : pct(r.r, 1)}<small>${r.day === null ? '' : `第 ${r.day} 天`}</small></td>
    </tr>`).join('');
  return `<section class="card gy2-drift" id="list-drift">
    <div class="gy2-cardhead"><h2>營收創新高之後 <small>${rows.length} 檔${keep ? `（共 ${L0.n}）` : ''} · ${pending ? '公布期間，回測從 11 日開盤才算' : `公布後 ${DRIFT_DAYS} 個交易日內`} · 依連續創高月數</small></h2>
      ${R ? verdictTag(R.verdict) : ''}</div>
    ${R ? `<p class="gy2-lede">他說「<b>${esc(R.rule)}</b>」${R.verdict === 'no' ? '，資料說不是' : ''}：${esc(R.stat)}</p>` : ''}
    ${rsiControls(pending)}
    ${shown.length ? `<div class="tbl-wrap"><table class="tbl gy2-tbl">
      <thead><tr><th>股票</th><th>營收年增</th><th>連續創高</th><th>RSI（線在 ${cut}）</th><th>公布後</th></tr></thead>
      <tbody>${body}</tbody></table></div>`
    : `<p class="hint">${hot ? `營收創新高的公司裡，沒有 RSI ≥ ${cut} 的。` : '這個月的營收還沒有創新高又年增 20% 以上的公司，或 20 天已經走完。'}</p>`}
    ${rest > 0 ? `<button class="cyc-morebtn" data-more="drift">再列 ${Math.min(PAGE, rest)} 檔（還有 ${rest}）</button>` : ''}
  </section>`;
}

/** 「今天」最上面左邊：照他的季線規則，大盤現在能不能做多，加小圖與三格 */
function heroCard(t) {
  if (!t) return '<section class="card gy2-hero"><p class="hint">加權指數的資料不足（taiex.json 至少要 70 天）。</p></section>';
  const s = t.series;
  const d60 = (t.c / t.ma60 - 1) * 100;
  const d240 = t.ma240 ? (t.c / t.ma240 - 1) * 100 : null;
  return `<section class="card gy2-hero ${t.hold ? 'is-hold' : 'is-out'}">
    <span class="gy2-hero__lab">大盤 · 照他的季線規則 · ${esc(t.d)}</span>
    <b class="gy2-hero__big">${t.hold ? '可以做多' : '不做多'}</b>
    <p class="gy2-hero__say">收盤跌破季線就出場，季線上揚而且站回才進場。${t.since ? `${esc(t.since)} 起${t.hold ? '站回' : '跌破'}。` : ''}</p>
    <div class="gy2-hero__chart">${lineChart(s.d, [{ v: s.c, cls: 'cyc-line--mkt', label: '加權指數' }, { v: s.ma60, cls: 'gy-line--ma60', label: '季線' },
      { v: s.ma240, cls: 'gy-line--ma240', label: '年線' }], { height: 250 })}</div>
    <div class="gy2-cells">
      <div><span>距季線</span><b class="num ${dir(d60)}">${pct(d60, 1)}</b></div>
      <div><span>季線方向</span><b class="${t.ma60_up ? 'up' : 'down'}">${t.ma60_up ? '往上' : '往下'}</b></div>
      <div><span>距年線</span><b class="num ${dir(d240)}">${pct(d240, 1)}</b></div>
    </div>
  </section>`;
}

/** 「今天」右下：大盤那幾條規則各一句，加融資、維持率、VIX 三格；細節在「大盤」分頁 */
function marketRulesCard() {
  const M = state.data.market;
  const t = M.taiex;
  const vix = M.macro?.vix;
  const m = M.margin;
  const d240 = t && t.ma240 ? (t.c / t.ma240 - 1) * 100 : null;
  const now = {
    ma60: t ? (t.hold ? '現在在季線上。' : '現在在季線下。') : '',
    ma240: d240 === null ? '' : d240 < 0 ? '現在就在年線下。' : '現在在年線上。',
    vix: vix ? (vix.v >= 30 ? '現在就在 30 以上。' : `現在 ${fmt(vix.v, 1)}，沒有觸發。`) : '',
    black: '',
  };
  const items = ['ma60', 'ma240', 'black', 'vix'].map(rule).filter(Boolean).map((r) => `<li>
      <div class="gy2-rule__head"><b>${esc(r.rule)}</b>${verdictTag(r.verdict)}</div>
      <span>${esc(r.stat)}${now[r.k] ? `。<em>${now[r.k]}</em>` : ''}</span></li>`).join('');
  const cells = [
    m ? `<div><span>融資餘額</span><b class="num">${fmt(m.amt, 0)} <small>億</small></b><small class="${dir(m.chg20)}">20 日 ${pct(m.chg20, 1)}</small></div>` : '',
    m ? `<div><span>維持率</span><b class="num ${m.mt < 150 ? 'down' : ''}">${fmt(m.mt, 1)}%</b><small>130% 附近開始追繳</small></div>` : '',
    vix ? `<div><span>VIX（${esc(vix.d.slice(5))}）</span><b class="num ${vix.v >= 30 ? 'up' : ''}">${fmt(vix.v, 1)}</b><small>觸發線 30</small></div>` : '',
  ].join('');
  return `<section class="card gy2-mkt">
    <h2>大盤的幾條 <small>加權指數 2000 年起 · 細節在「大盤」分頁</small></h2>
    <ul class="gy2-rules">${items}</ul>
    ${cells ? `<div class="gy2-cells gy2-cells--foot">${cells}</div>` : ''}
  </section>`;
}

// --------------------------------------------------------------------------
// 用他的七步看一檔：能用資料回答的打勾打叉，不能的列成問題
// --------------------------------------------------------------------------
const LIST_LABEL = StockJudge.mk.LIST_LABEL;   // 清單名稱與七步判斷都在 lib/judge.js，個股頁也用同一份

function findStock(q) {
  const z = state.stocks;
  if (!z || !q) return null;
  const t = q.trim();
  if (z.s[t]) return [t, z.s[t]];
  const hit = Object.entries(z.s).find(([, v]) => v[0] && v[0].includes(t));
  return hit || null;
}

function mark(ok) {
  if (ok === null || ok === undefined) return '<i class="gy-mark gy-mark--q">？</i>';
  return ok ? '<i class="gy-mark gy-mark--ok">✓</i>' : '<i class="gy-mark gy-mark--no">✗</i>';
}

function askForm() {
  return `<div class="gy-ask gy2-ask">
      <input id="gy-q" type="search" inputmode="search" placeholder="用他的流程看一檔：代號或名稱，例如 2330" value="${esc(state.q)}">
      <button class="pill active" data-ask="1">看這檔</button>
    </div>`;
}

/** 七步判斷的結果：有查才畫（查詢框在最上面一列） */
function checkCard() {
  if (!state.q) return '';
  let body;
  if (state.stocks === undefined) body = '<p class="hint">載入中…</p>';
  else if (state.stocks === null) body = '<p class="hint">個股檢核資料載不到（gooaye_stocks.json）。</p>';
  else {
    const f = findStock(state.q);
    body = f ? checkList(f[0], f[1]) : `<p class="hint">找不到「${esc(state.q)}」：只收上市櫃普通股。</p>`;
  }
  return `<section class="card gy2-ask-card" id="ask">
    <h2>用他的流程看一檔 <small>七步判斷，資料能回答的直接打勾</small></h2>
    ${body}
  </section>`;
}

function checkList(code, v) {
  const { name, lists, steps } = StockJudge.mk.judge(v, state.data.market);
  return `<div class="gy-check">
    <p class="gy-check__head"><a href="index.html#/stock/${esc(code)}"><b>${esc(name || code)}</b> ${esc(code)}</a>
      ${lists.map((k) => `<span class="gy-chip">${esc(LIST_LABEL[k] || k)}</span>`).join('')}</p>
    <ol class="gy-steps">${steps.map((x) => `<li>${mark(x.ok)}<div><b>${x.q}</b><span>${x.a}</span></div></li>`).join('')}</ol>
    <p class="note">打勾打叉只用網站的資料判斷；「？」是資料回答不了、要你自己想的。七步出自他的節目整理，回測結論見「規則」分頁。</p>
  </div>`;
}

async function loadStocks() {
  try {
    const res = await fetch(`${DATA}/gooaye_stocks.json`);
    if (!res.ok) throw new Error(`gooaye_stocks.json ${res.status}`);
    state.stocks = await res.json();
  } catch (err) {
    console.error(err);
    state.stocks = null;
  }
  render();
}

// 營收創高那一份的 RSI 濾網：選不選由使用者決定，回測數字擺在選項旁邊
function rsiControls(pending) {
  const F = state.data.rsiFilter;
  if (!F) return '';
  return `<div class="controls">${pills('rsi', RSI_OPTS, state.rsi)}</div>
    <p class="note gy-rsi-note">${esc(F.stat)}。${pending ? '現在還在公布期間，RSI 是今天的，要到 10 日收盤才定案。' : ''}</p>`;
}

function todayView() {
  const drift = state.data.lists.drift.rows;
  const pending = drift.length && drift.every((r) => r.day === null);
  const cut = state.data.rsiFilter?.cut ?? 70;
  const hot = state.rsi === 'hot' && state.data.rsiFilter;
  const keep = hot ? (r) => r.rsi !== null && r.rsi !== undefined && r.rsi >= cut : null;
  const others = [
    listCard('accel', {
      title: '股價創 12 個月新高＋營收加速',
      ruleKey: 'accel',
      row: (r) => ({
        main: pct(r.yoy[0]),
        cls: 'up',
        foot: `YoY ${pct(r.yoy[2])} → ${pct(r.yoy[1])} → ${pct(r.yoy[0])}`,
        sub: r.ath ? `營收創新高 · 過前高 ${pct(r.hi, 1)}` : `營收沒創新高（可能是低基期） · 過前高 ${pct(r.hi, 1)}`,
      }),
      empty: '今天沒有股價創 12 個月新高、營收 YoY 又連兩個月加速的股票。',
    }),
    listCard('base', {
      title: '整理後突破',
      small: '最近 5 個交易日',
      ruleKey: 'base',
      row: (r) => ({
        main: r.r === null ? '今天' : pct(r.r, 1),
        cls: r.r === null ? '' : dir(r.r),
        foot: r.r === null ? '明天開盤才算進場' : '突破後',
        sub: `${esc(r.d)} 創 250 日新高，舊高在 ${r.ago} 天前`,
      }),
      empty: '最近 5 天沒有整理多季後的突破。',
    }),
    `<h3 class="gy-sec gy2-sec">要避開的</h3>`,
    listCard('hotbreak', {
      title: '強勢股剛跌破季線',
      small: '最近 5 個交易日',
      ruleKey: 'hotbreak',
      avoid: true,
      row: (r) => ({
        main: pct(r.r60), cls: 'up', foot: '跌破前 60 日漲幅',
        sub: `${esc(r.d)} 第一次收在季線下${r.r === null ? '' : `，之後 ${pct(r.r, 1)}`}`,
      }),
      empty: '最近 5 天沒有強勢股跌破季線。',
    }),
    listCard('newlow', {
      title: '創一年新低',
      small: '最近 5 個交易日',
      ruleKey: 'newlow',
      avoid: true,
      row: (r) => ({
        main: r.r === null ? '今天' : pct(r.r, 1), cls: r.r === null ? '' : dir(r.r),
        foot: r.r === null ? '剛創新低' : '之後', sub: `${esc(r.d)} 創 250 日新低`,
      }),
      empty: '最近 5 天沒有股票創一年新低。',
    }),
    laggardCard(),
    listCard('lowbase', {
      title: 'YoY 好看但只是低基期',
      ruleKey: 'lowbase',
      avoid: true,
      row: (r) => ({
        main: pct(r.yoy), cls: 'up', foot: `離近兩年高點 ${pct(r.vs_hi)}`, sub: `${esc(r.m)} 營收`,
      }),
      empty: '最新一個月沒有 YoY >30% 但營收離高點還遠的公司。',
    }),
  ].join('');
  return `${checkCard()}<div class="gy2-grid">
    ${heroCard(state.data.market.taiex)}
    ${driftCard({ pending, hot, cut, keep })}
    <section class="card gy2-others">
      <h2>其他清單 <small>每一條都先講他說了什麼、資料怎麼說 · 點股票到個股頁</small></h2>
      ${others}
    </section>
    ${marketRulesCard()}
  </div>`;
}


// 大盤創新高那天沒跟上的：清單很長，破底的排前面；手上的股票可以在上面的「看一檔」查
function laggardCard() {
  const L = state.data.lists.laggard;
  if (!L) return '';
  const brk = L.nbrk ?? 0;
  return listCard('laggard', {
    title: '大盤創新高時沒跟上的',
    small: L.mkt ? `${L.mkt} 大盤創新高後第 ${L.rows[0]?.day ?? '—'} 天${brk ? ` · 當天破底 ${brk} 檔排前面` : ''}` : '',
    ruleKey: 'laggard',
    avoid: true,
    row: (r) => ({
      main: r.r === null ? '今天' : pct(r.r, 1), cls: r.r === null ? '' : dir(r.r),
      foot: r.r === null ? '明天開盤才算' : `第 ${r.day} 天`,
      sub: `近 20 天沒創新高，離 20 日高 ${pct(r.hi, 1)}${r.brk ? ' · 當天創 20 日新低' : ''}`,
    }),
    empty: L.mkt ? '大盤創新高那天，所有股票近 20 天都創過新高。' : '最近 20 個交易日大盤（0050）沒有創一年新高，這份清單只在那之後出現。',
  });
}


// --------------------------------------------------------------------------
// 大盤
// --------------------------------------------------------------------------
function taiexCard(t) {
  if (!t) return '<section class="card"><p class="hint">加權指數的資料不足（taiex.json 至少要 70 天）。</p></section>';
  const s = t.series;
  const d60 = (t.c / t.ma60 - 1) * 100;
  const d240 = t.ma240 ? (t.c / t.ma240 - 1) * 100 : null;
  const R60 = rule('ma60');
  const R240 = rule('ma240');
  const RB = rule('black');
  return `<section class="card">
    <h2>加權指數 <small>${esc(t.d)} 收盤 ${fmt(t.c, 0)}</small></h2>
    <p class="rule-level rule-level--${t.hold ? 'ok' : 'warn'}">
      <b>${t.hold ? '照他的季線規則：可以做多' : '照他的季線規則：不做多'}</b>
      <span>收盤跌破季線就出場，季線上揚而且站回才進場。${t.since ? `${esc(t.since)} 起${t.hold ? '站回' : '跌破'}。` : ''}</span>
    </p>
    <div class="stat-grid">
      <div class="stat"><b class="${dir(d60)}">${pct(d60, 1)}</b><span>距季線（${fmt(t.ma60, 0)}）</span></div>
      <div class="stat"><b class="sm">${t.ma60_up ? '往上' : '往下'}</b><span>季線方向（比 5 天前）</span></div>
      <div class="stat"><b class="${dir(d240)}">${pct(d240, 1)}</b><span>距年線${t.ma240 ? `（${fmt(t.ma240, 0)}）` : ''}</span></div>
    </div>
    ${lineChart(s.d, [{ v: s.c, cls: 'cyc-line--mkt', label: '加權指數' }, { v: s.ma60, cls: 'gy-line--ma60', label: '季線' },
      { v: s.ma240, cls: 'gy-line--ma240', label: '年線' }])}
    <ul class="rule-rules">
      <li>${verdictTag(R60.verdict)} <b>${esc(R60.rule)}</b><span>${esc(R60.stat)}。${esc(R60.note)}</span></li>
      <li>${verdictTag(R240.verdict)} <b>${esc(R240.rule)}</b><span>${esc(R240.stat)}。${d240 !== null && d240 < 0
        ? '<b class="rule-good">現在就在年線下。</b>' : '現在在年線上。'}</span></li>
      <li>${verdictTag(RB.verdict)} <b>${esc(RB.rule)}</b><span>${esc(RB.stat)}</span></li>
    </ul>
  </section>`;
}

function marginCard(m) {
  if (!m) return '<section class="card"><p class="hint">融資資料還沒有（scripts/fetch_margin.py、build_margin.py）。</p></section>';
  const s = m.series;
  const R = rule('margin');
  return `<section class="card">
    <h2>融資 <small>${esc(m.d)} · 上市＋上櫃</small></h2>
    <div class="stat-grid">
      <div class="stat"><b>${fmt(m.amt, 0)} 億</b><span>融資餘額（20 日 ${pct(m.chg20, 1)}）</span></div>
      <div class="stat"><b class="${m.mt < 150 ? 'down' : ''}">${fmt(m.mt, 1)}%</b><span>大盤融資維持率</span></div>
      <div class="stat"><b>${fmt(m.sr, 2)}%</b><span>券資比</span></div>
      <div class="stat"><b>${m.pct}</b><span>融資餘額在 ${esc(m.since.slice(0, 7))} 以來的百分位</span></div>
    </div>
    ${lineChart(s.d, [{ v: s.amt, cls: 'cyc-line--mkt', label: '融資餘額' }], { height: 180, suffix: ' 億' })}
    ${lineChart(s.d, [{ v: s.mt, cls: 'gy-line--ma60', label: '大盤融資維持率' }], { height: 180, digits: 1, suffix: '%' })}
    ${R ? `<ul class="rule-rules"><li>${verdictTag(R.verdict)} <b>${esc(R.rule)}</b><span>${esc(R.stat)}${R.note ? `。${esc(R.note)}` : ''}</span></li></ul>` : ''}
    <p class="note">維持率官方沒有公布，這裡是 Σ（各檔融資餘額 × 當日收盤）÷ 融資金額，市場上流傳的數字也是這樣估的。
      上市融資成數六成，剛買進時約 166%，跌到 130% 附近開始有追繳、斷頭賣壓。資料期間最低是 ${esc(m.mt_min_d)} 的 ${fmt(m.mt_min, 1)}%。</p>
  </section>`;
}

function macroCard(x) {
  if (!x) return '';
  const vix = x.vix;
  const oil = x.brent;
  const ic = x.icsa;
  const RV = rule('vix');
  const RO = rule('oil');
  const RI = rule('icsa');
  return `<section class="card">
    <h2>總經 <small>FRED · 美國資料，台股隔天才用得到</small></h2>
    <div class="stat-grid">
      ${vix ? `<div class="stat"><b class="${vix.v >= 30 ? 'up' : ''}">${fmt(vix.v, 1)}</b><span>VIX（${esc(vix.d.slice(5))}）</span></div>` : ''}
      ${oil ? `<div class="stat"><b class="${oil.v >= 120 ? 'down' : ''}">${fmt(oil.v, 1)}</b><span>布蘭特（美元，${esc(oil.d.slice(5))}）</span></div>` : ''}
      ${x.us10y ? `<div class="stat"><b>${fmt(x.us10y.v, 2)}%</b><span>美債 10 年</span></div>` : ''}
      ${ic ? `<div class="stat"><b>${pct(ic.yoy, 0)}</b><span>初領失業金年增（四週平均）</span></div>` : ''}
      ${x.cpi ? `<div class="stat"><b>${fmt(x.cpi.v, 1)}%</b><span>CPI 年增（${esc(x.cpi.d.slice(0, 7))}）</span></div>` : ''}
    </div>
    ${vix?.series ? lineChart(vix.series.d, [{ v: vix.series.v, cls: 'cyc-line--mkt', label: 'VIX' }], { height: 180, digits: 1 }) : ''}
    ${oil?.series ? lineChart(oil.series.d, [{ v: oil.series.v, cls: 'gy-line--ma240', label: '布蘭特（美元／桶）' }], { height: 180, digits: 1 }) : ''}
    <ul class="rule-rules">
      <li>${verdictTag(RV.verdict)} <b>${esc(RV.rule)}</b><span>${esc(RV.stat)}。${vix && vix.v >= 30
        ? '<b class="rule-good">現在就在 30 以上。</b>' : `現在 ${fmt(vix?.v, 1)}，沒有觸發。`}</span></li>
      <li>${verdictTag(RO.verdict)} <b>${esc(RO.rule)}</b><span>${esc(RO.stat)}。${esc(RO.note)}。${oil && oil.v >= 120
        ? '<b class="rule-bad">現在就在 120 以上。</b>' : ''}</span></li>
      <li>${verdictTag(RI.verdict)} <b>${esc(RI.rule)}</b><span>${esc(RI.stat)}。${esc(RI.note)}</span></li>
    </ul>
  </section>`;
}

// --------------------------------------------------------------------------
// 規則
// --------------------------------------------------------------------------
function rulesView() {
  const order = ['ok', 'risk', 'bull', 'weak', 'no'];
  const rules = [...state.data.rules].sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict));
  const count = (v) => rules.filter((r) => r.verdict === v).length;
  return `<section class="card">
    <h2>他講過的規則，資料怎麼說 <small>${rules.length} 條</small></h2>
    <div class="stat-grid">
      <div class="stat"><b class="gy-tone--ok">${count('ok')}</b><span>成立</span></div>
      <div class="stat"><b class="gy-tone--risk">${count('risk') + count('bull')}</b><span>有條件</span></div>
      <div class="stat"><b class="gy-tone--no">${count('no')}</b><span>不成立</span></div>
      <div class="stat"><b>${count('weak')}</b><span>證據不足</span></div>
    </div>
    <ul class="rule-rules gy-rules">
      ${rules.map((r) => `<li>
        <div class="gy-rules__head">${verdictTag(r.verdict)}<small>${esc(r.era)}</small></div>
        <b>${esc(r.rule)}</b>
        <span>${esc(r.stat)}${r.note ? `。${esc(r.note)}` : ''}</span>
        ${r.win ? `<em class="gy-win">${esc(r.win)}</em>` : ''}
      </li>`).join('')}
    </ul>
    <details class="explain" data-fold="gooaye-rules"><summary>時期、成立與數字怎麼讀</summary>
      <p class="note">「時期」是他在節目裡講這條的年份。成立的條件：同一套算式在 2022 空頭也站得住，或至少分年度都是同一個方向。
      數字是 1 個月左右的超額報酬（減掉同期全體普通股），股價都還原了除權息。
      勝率是持有期間賺錢的比例，贏大盤是超額大於 0 的比例；大盤規則是加權指數上漲的比例。
      對照：隨便挑一檔普通股，下個月勝率約 48%、贏大盤約 40%（少數大漲股把平均拉高，所以贏平均的不到一半）。
      個股規則的勝率幾乎都在 45～55%：成立的規則靠的是挑到大漲股的機會比較高，不是多數會贏。完整的表與算法在 BACKTEST.md。</p></details>
  </section>`;
}

// --------------------------------------------------------------------------
function render() {
  const d = state.data;
  $('#meta').textContent = `資料 ${d.d} · ${d.rules.length} 條規則回測過`;
  const head = `<div class="gy2-bar"><div class="controls cyc-tabs">${pills('tab', TABS, state.tab)}</div>${state.tab === 'today' ? askForm() : ''}</div>`;
  let body;
  if (state.tab === 'market') body = taiexCard(d.market.taiex) + marginCard(d.market.margin) + macroCard(d.market.macro);
  else if (state.tab === 'rules') body = rulesView();
  else body = todayView();
  $('#view').innerHTML = head + body;
  LWChart.mount($('#view'));
}

function bind() {
  $('#view').addEventListener('click', (ev) => {
    const el = ev.target.closest('button');
    if (!el) return;
    const ds = el.dataset;
    if (ds.ask) {
      state.q = $('#gy-q').value.trim();
      if (state.q && state.stocks === undefined) loadStocks();
    } else if (ds.tab) {
      state.tab = ds.tab;
      try { localStorage.setItem(KEY_TAB, ds.tab); } catch (err) { /* 記不住就算了 */ }
    } else if (ds.rsi) {
      state.rsi = ds.rsi;
      state.more.drift = 1;
      try { localStorage.setItem(KEY_RSI, ds.rsi); } catch (err) { /* 記不住就算了 */ }
    } else if (ds.more) {
      state.more[ds.more] = (state.more[ds.more] || 1) + 1;
    } else {
      return;
    }
    render();
  });
  // 展開的清單記住，按「再列」重畫時不會收起來
  $('#view').addEventListener('toggle', (ev) => {
    const k = ev.target.dataset?.open;
    if (!k) return;
    if (ev.target.open) state.open.add(k); else state.open.delete(k);
  }, true);
  $('#view').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.target.id !== 'gy-q') return;
    state.q = ev.target.value.trim();
    if (state.q && state.stocks === undefined) loadStocks();
    render();
  });
}

async function main() {
  try {
    const v = localStorage.getItem(KEY_TAB);
    if (TABS.some((t) => t.value === v)) state.tab = v;
    const r = localStorage.getItem(KEY_RSI);
    if (RSI_OPTS.some((o) => o.value === r)) state.rsi = r;
  } catch (err) { /* 讀不到就用預設 */ }
  try {
    const res = await fetch(`${DATA}/gooaye.json`);
    if (!res.ok) throw new Error(`gooaye.json ${res.status}`);
    state.data = await res.json();
  } catch (err) {
    console.error(err);
    $('#meta').textContent = '載入失敗';
    $('#view').innerHTML = '<p class="hint">資料載不到。這一頁要等 <code>scripts/build_gooaye.py</code> 跑過一次才有東西。</p>';
    return;
  }
  bind();
  // 個股頁的「MK 七步」連結帶 ?q=代號 過來：直接在「今天」分頁的七步卡上看這一檔（不記成預設分頁）
  const q = new URLSearchParams(location.search).get('q');
  if (q) {
    state.tab = 'today';
    state.q = q.trim();
    loadStocks().then(() => $('#ask')?.scrollIntoView());
  }
  render();
}

main();
