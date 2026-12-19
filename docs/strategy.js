/*
 * 三套策略（strategy.html）：三套各一個帳——
 *   A  動能 ＋ 營收創新高、抱 20 天、最多 10 檔（strategy.json 最上層的欄位）
 *   B  好財報 ＋ 開高、抱 20 天、最多 20 檔（strategy.json 的 b，欄位相同；另有 mix＝A、B 兩個帳各放一半）
 *   C  處置期間：公布隔天開盤買、處置最後一天收盤賣、最多 10 檔、不看多空（strategy.json 的 c；mix＝三個帳各放三分之一）
 * 多空開關（0050 對 120 日線）A、B 共用。最上面一排是三個分頁：
 *
 *   今天   三套上下並排、各一張卡：多空狀態、明天買賣的名單、持股數與空位——不必切三次。
 *          每張卡底下收著那一套的訊號明細與實盤持股（原本「今天」分頁的內容）
 *   績效   實盤追蹤（2026-10-19 起）與近一年照同一套規則跑的淨值，都跟 0050 並排；
 *          空頭時閒錢是現金，淨值在空頭期間不跟著 0050 動。第二排切三套
 *   規則   規則本身、5 年回測的範圍，與它在哪些地方會輸。第二排切三套
 *
 * 訊號、持股與淨值全在 scripts/build_strategy.py 算好（算式跟回測共用 scripts/strategy.py），這裡只畫。
 * 回測的數字一律報範圍與輸的年份——頁面上不能長得比回測更有把握。
 */

const DATA = 'data';
const TABS = [
  { value: 'today', label: '今天' },
  { value: 'perf', label: '績效' },
  { value: 'rules', label: '規則' },
];
const STRATS = [
  { value: 'a', label: '動能＋營收創高' },
  { value: 'b', label: '好財報＋開高' },
  { value: 'c', label: '處置期間' },
];
const PAGE = 20;
// 兩個設定鍵的選項都沒改名（today／perf／rules、a／b／c），舊值照讀。
// 「今天」不再分三套，strategywhich 只管績效與規則那兩個分頁停在哪一套
const KEY_TAB = 'stocktracker.strategytab';
const KEY_STRAT = 'stocktracker.strategywhich';
// 下單試算：每一套的資金（萬元），只存在這台瀏覽器
const KEY_CAP = 'stocktracker.stgcap';
// 一筆單佔近 20 日均量超過這個比例就標紅：處置股分盤撮合、量小，紙上帳的開盤價不一定買得到
const CAP_VOL_WARN = 1;

// more：「再列 20 檔」按了幾次；open：「今天」每張卡底下的明細有沒有打開（重畫時照原樣）
const state = { data: null, disp: null, strat: 'a', tab: 'today', more: {}, open: new Set(), cap: null };
const isB = () => state.strat === 'b';
const isC = () => state.strat === 'c';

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
const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');

function pills(name, options, current) {
  return `<div class="pills">${options
    .map((o) => `<button class="pill ${o.value === current ? 'active' : ''}" data-${name}="${o.value}">${esc(o.label)}</button>`)
    .join('')}</div>`;
}

// 淨值圖：策略與 0050 同一個刻度（起點都是 1，畫成累積報酬 %）。lwc.js 畫，十字線移到哪天左上角列哪天
function equityChart(c) {
  if (!c || c.dates.length < 2) return '';
  const ret = (v) => v.map((p) => (p === null || p === undefined ? null : (p - 1) * 100));
  return LWChart.slot({
    dates: c.dates, zero: true, suffix: '%', digits: 1,
    series: [
      { label: '策略', data: ret(c.eq), color: '--accent', signed: true },
      { label: '0050', data: ret(c.bench), color: '--muted', signed: true, thin: true },
    ],
  });
}

function statGrid(s) {
  return `<div class="stat-grid">
    <div class="stat"><b class="${dir(s.ret)}">${pct(s.ret, 1)}</b><span>策略</span></div>
    <div class="stat"><b class="${dir(s.bret)}">${pct(s.bret, 1)}</b><span>0050</span></div>
    <div class="stat"><b class="down">${pct(s.mdd, 0)}</b><span>最大回落（0050 ${pct(s.bmdd, 0)}）</span></div>
    <div class="stat"><b>${s.n ? pct(s.win, 0).replace('+', '') : '—'}</b><span>每筆勝率（${s.n} 筆已出場）</span></div>
  </div>`;
}

// 策略 vs 0050：近期表現與風險。夏普不扣無風險利率，只拿來兩邊對照
function riskTable(st) {
  if (!st || !st.s) return '';
  const S = st.s;
  const B = st.b;
  const cell = (v, digits = 1, color = true) => `<td><b class="${color ? dir(v) : ''}">${pct(v, digits)}</b></td>`;
  const rows = [
    ['總報酬', cell(st.ret), cell(st.bret)],
    ['近 1 個月（20 個交易日）', cell(S.r20), cell(B.r20)],
    ['近 3 個月（60 個交易日）', cell(S.r60), cell(B.r60)],
    ['距最高點', `<td><b class="${dir(S.dd)}">${pct(S.dd, 1)}</b><span>${md(S.peak)} 高點</span></td>`,
      `<td><b class="${dir(B.dd)}">${pct(B.dd, 1)}</b><span>${md(B.peak)} 高點</span></td>`],
    ['最大回落', cell(st.mdd), cell(st.bmdd)],
    ['年化波動', cell(S.vol, 0, false).replace('+', ''), cell(B.vol, 0, false).replace('+', '')],
    ['夏普值', `<td><b>${S.sharpe ?? '—'}</b></td>`, `<td><b>${B.sharpe ?? '—'}</b></td>`],
  ];
  let read = '';
  if (S.sharpe !== null && B.sharpe !== null) {
    const gap = S.sharpe - B.sharpe;
    read = Math.abs(gap) < 0.3
      ? '風險算進去之後跟 0050 差不多：漲得多，也跌得多，像是加了槓桿的 0050。'
      : gap > 0 ? '風險算進去之後也比 0050 好。' : '風險算進去之後比 0050 差。';
  }
  const beat = st.months.filter((m) => m.s > m.b).length;
  return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th></th><th>策略</th><th>0050</th></tr></thead>
      <tbody>${rows.map(([k, a, b]) => `<tr><th>${k}</th>${a}${b}</tr>`).join('')}</tbody>
    </table></div>
    <p class="note">${read}${st.months.length > 1 ? ` ${st.months.length} 個月裡有 ${beat} 個月贏 0050。` : ''}
      夏普值＝平均日報酬 ÷ 日報酬標準差 × √245，沒扣無風險利率，只拿來兩邊比。</p>`;
}

function monthTable(st) {
  if (!st || !st.months || st.months.length < 2) return '';
  return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>月份</th><th>策略</th><th>0050</th><th>差</th></tr></thead>
      <tbody>${[...st.months].reverse().map((m) => {
        const g = m.s === null || m.b === null ? null : m.s - m.b;
        return `<tr><th>${esc(m.m)}</th><td><b class="${dir(m.s)}">${pct(m.s, 1)}</b></td>
          <td><b class="${dir(m.b)}">${pct(m.b, 1)}</b></td><td><b class="${dir(g)}">${pct(g, 1)}</b></td></tr>`;
      }).join('')}</tbody>
    </table></div>`;
}

function stockRow(r, main, cls, foot, sub) {
  return `<a class="row gy-row" href="index.html#/stock/${esc(r.c)}">
    <span class="ident">
      <span class="name">${esc(r.n || r.c)}</span>
      <span class="code">${esc(r.c)}${r.ind ? ` · ${esc(r.ind)}` : ''}${sub ? ` · ${sub}` : ''}</span>
    </span>
    <span class="figures"><span class="value ${cls}">${main}</span><span class="price">${foot}</span></span>
  </a>`;
}

function listMore(name, rows, render, empty, strat = state.strat) {
  const key = `${strat}-${name}`;
  const shown = rows.slice(0, PAGE * (state.more[key] || 1));
  const rest = rows.length - shown.length;
  return `${shown.length ? shown.map(render).join('') : `<p class="hint">${empty}</p>`}
    ${rest > 0 ? `<button class="cyc-morebtn" data-more="${key}">再列 ${Math.min(PAGE, rest)} 檔（還有 ${rest}）</button>` : ''}`;
}

const holdingRow = (r) => (r.to
  ? stockRow(r, pct(r.r, 1), dir(r.r),                       // 策略 C：抱到處置最後一天收盤
    r.sell === 'open' ? '明天開盤賣' : `${md(r.to)} 收盤賣`,
    `${md(r.ed)} 開盤 ${fmt(r.px)} 買 · 第${r.k === 2 ? '二' : '一'}次處置${r.sell === 'open' ? ' · 收盤跌停沒賣掉' : ''}`)
  : stockRow(r, pct(r.r, 1), dir(r.r),
    r.left <= 1 ? '明天開盤賣' : `第 ${r.day}/20 天`,
    `${md(r.ed)} 開盤 ${fmt(r.px)} 買`));
const tradeRow = (r) => stockRow(r, pct(r.r, 1), dir(r.r), `${md(r.ed)} → ${md(r.xd)}`, '已扣來回成本');

// 外資台指期：不在規則裡，只當參考（回測在 BACKTEST.md「台指期法人未平倉」）
function futLine(f) {
  if (!f) return '';
  const lots = (v) => `${v < 0 ? '淨空' : '淨多'} ${Math.abs(v).toLocaleString('zh-TW')} 口`;
  const move = f.chg === 0 ? '沒變' : `${f.chg < 0 ? '空單多了' : '空單少了'} ${Math.abs(f.chg).toLocaleString('zh-TW')} 口`;
  return `<p class="note">外資台指期（約當大台）${lots(f.net)}，近 ${f.days} 個交易日${move}——在近一年裡排第 ${f.rank}%
    （越低＝空單加得越快）。${f.fast
      ? `<b>落在最快的 ${f.pct}%</b>：回測（${esc(f.research.since)} 起）這種日子之後 5 天，大盤平均 ${pct(f.research.fast5, 1)}，
        其他日子 ${pct(f.research.other5, 1)}——短線別追高。`
      : ''}這一條不在規則裡：拿它當多空開關放進策略，結果比 120 日線差。</p>`;
}

// --------------------------------------------------------------------------
/** 多空開關：一行摘要；完整的說明與外資台指期收在底下（三套要擠進一屏） */
function regimeCard(R, hold) {
  if (!R) return '';
  return `<section class="card stg-regime ${R.bull ? 'is-bull' : 'is-bear'}">
    <details class="stg-more">
      <summary><b class="stg-regime__big">${R.bull ? '多頭' : '空頭'}</b>
        <span class="stg-regime__num">0050 距 ${R.ma} 日線 ${pct(R.gap, 1)} · ${md(R.since)} 起${R.bull ? '站上' : '跌破'}</span>
        <span class="stg-regime__say">${R.bull ? '前兩套照常買進' : '前兩套不買新股、閒錢放現金'}；處置期間不看多空</span></summary>
    <p class="rule-level rule-level--${R.bull ? 'ok' : 'warn'}">
      <b>${R.bull ? '多頭：照常買進' : '空頭：明天不買新股，閒錢放現金'}</b>
      <span>0050 收盤 ${fmt(R.close)}，距 ${R.ma} 日線 ${pct(R.gap, 1)}。${esc(R.since)} 起${R.bull ? '站在線上' : '跌破'}。
        ${R.bull ? `跌破 ${R.ma} 日線就停止買新股、閒錢轉現金。` : `手上的股票照原規則抱滿 ${hold} 天；站回 ${R.ma} 日線才恢復買進。`}
        這個開關管動能＋營收創高、好財報＋開高兩套；處置期間不看多空。</span>
    </p>${futLine(R.fut)}</details></section>`;
}

/** 卡片上的小淨值圖：策略（琥珀）與 0050（灰）同一個刻度，不互動，要細看去「績效」 */
function miniEquity(c) {
  if (!c || !c.dates || c.dates.length < 2) return '';
  const vals = [...c.eq, ...c.bench].filter((v) => v !== null && v !== undefined);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const W = 300;
  const H = 80;
  const line = (arr) => arr.map((v, i) => (v === null || v === undefined ? null
    : `${((i / (arr.length - 1)) * W).toFixed(1)},${(3 + (1 - (v - lo) / (hi - lo || 1)) * (H - 6)).toFixed(1)}`))
    .filter(Boolean).join(' ');
  const y1 = (3 + (1 - (1 - lo) / (hi - lo || 1)) * (H - 6)).toFixed(1);
  return `<svg class="stg-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img"
      aria-label="實盤淨值：策略 ${pct((c.eq[c.eq.length - 1] - 1) * 100, 1)}，0050 ${pct((c.bench[c.bench.length - 1] - 1) * 100, 1)}">
    <line x1="0" x2="${W}" y1="${y1}" y2="${y1}" class="stg-spark__zero"/>
    <polyline points="${line(c.bench)}" class="stg-spark__bench"/>
    <polyline points="${line(c.eq)}" class="stg-spark__eq"/></svg>
    <p class="stg-spark__key"><span class="is-eq">━ 策略</span><span>━ 0050</span><span>${md(c.dates[0])} 起 ${c.dates.length} 個交易日</span></p>`;
}

/** 一套策略的訊號明細與實盤持股（原本「今天」分頁的內容），收在那一套卡片底下的 <details> 裡 */
function todayDetail(d, key) {
  const B = key === 'b';
  const C = key === 'c';
  const u = d.rule;
  const L = d.live;
  const buys = d.signals.filter((s) => s.buy);
  const rest = d.signals.filter((s) => !s.buy);
  const sigRow = C
    ? (s) => stockRow(s, pct(s.r10, 1), dir(s.r10), '近 10 日',
      `第${s.k === 2 ? '二' : '一'}次處置 ${md(s.fr)}～${md(s.to)} · ${md(s.to)} 收盤賣${s.held ? ' · 已持有' : ''}`)
    : B
    ? (s) => stockRow(s, pct(s.react, 1), dir(s.react), '公布後開盤',
      `${esc(s.q)} 單季淨利${s.gt ? esc(s.gt) : `年增 ${pct(s.g)}`} · 20 日 ${pct(s.r20)}${s.held ? ' · 已持有' : ''}`)
    : (s) => stockRow(s, pct(s.r20, 1), dir(s.r20), '20 日漲幅',
      `${s.m ? `${esc(s.m)} 營收 YoY ${pct(s.yoy)}` : '營收創新高'}${s.held ? ' · 已持有' : ''}`);
  const none = C
    ? '今天沒有新公布的處置股。'
    : B
    ? '今天沒有符合的季報。季報集中在 3 月底、5 月中、8 月中、11 月中公布，其他時候這裡多半是空的。'
    : '今天沒有同時符合兩個條件的股票。';
  const what = C
    ? `今天收盤後公布、明天開始處置的普通股。明天開盤買，開盤就漲停的跳過、換下一檔；已經在手上的不重複買。
      每檔投入淨值的 1/${u.slots}，抱到處置最後一天<b>收盤賣</b>（不等出關：回測裡出關後頭兩天各跌約 0.5%）；
      那天收盤跌停賣不掉，就隔天開盤賣。訊號多於空位時先買 20 日漲幅大的。
      處置期間是分盤撮合、可能要預收款券，戶頭要先有錢。`
    : B
    ? `季報第一次公布、單季淨利年增 ≥ ${u.grow * 100}% 或轉盈，而且公布後第一個開盤開高 ≥ ${u.react * 100}%（今天就是開高的那一天）、
      近 ${u.liq_window} 日進過成交值前 ${u.liq_top}。照 20 日漲幅排，有空位就依序買；開盤就漲停的跳過、換下一檔。
      每檔投入淨值的 1/${u.slots}，抱 ${u.hold} 個交易日。<b>錯過就不追</b>：回測裡晚 1 天還行，晚 5 天以上超額剩不到一成。`
    : `收盤創 60 日新高、最新月營收創 12 個月新高、在成交值前 300 的常客。照 20 日漲幅排，有空位就依序買；
      開盤就漲停的跳過、換下一檔（得等開盤才知道）。每檔投入淨值的 1/${u.slots}，抱 ${u.hold} 個交易日。`;
  const bear = !C && d.regime && !d.regime.bull;
  return `<p class="note">${what}</p>
    <h3 class="gy-sec">${bear ? '今天的訊號（空頭，不買）' : '明天開盤要買'}</h3>
    ${bear
      ? listMore('buy', d.signals, sigRow, none, key)
      : listMore('buy', buys, sigRow, d.signals.length ? '今天有訊號，但空位都滿了。' : none, key)}
    ${rest.length && !bear ? `<h3 class="gy-sec">其他訊號 <small>${rest.length} 檔 · 沒有空位或已持有</small></h3>
      ${listMore('rest', rest, sigRow, '', key)}` : ''}
    <h3 class="gy-sec">實盤持股 <small>${L.started ? `${esc(L.from)} 起` : `${esc(L.from)} 開盤開始`}</small></h3>
    ${L.started
      ? `${listMore('hold', L.holdings, holdingRow, '目前沒有持股，資金都在 0050。', key)}
         <p class="note">沒用到的錢放 0050，目前約佔 ${fmt(L.cash, 0)}%。報酬是還原除權息、還沒扣賣出成本的帳面數字。</p>`
      : `<p class="hint">實盤追蹤從 ${esc(L.from)} 開盤開始：照上面這份清單買進，之後每一天都是回測沒看過的資料。
         開始之前先看「績效」的近一年。</p>`}`;
}

const addDays = (d, n) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

/**
 * 下一個交易日：跟今天首頁（today.js 的 nextTradeDay）同一個估法——
 * 今天公告的處置起始日（disposal.json 的 today）、C 訊號的處置起始日都是交易所排好的，最準；
 * 前者比後者廣（被處置的不是普通股時 C 沒有訊號，公告照樣有）。
 * 兩個都沒有才估「下一個平日」（遇到休市會估錯，所以 sure=false）。
 */
function nextTradeDay(data, disp) {
  const latest = data.d;
  const fromDisp = disp && disp.asof === latest && disp.today && disp.today[0];
  if (fromDisp && fromDisp.from && fromDisp.from > latest) return { d: fromDisp.from, sure: true };
  const sig = data.c && data.c.signals && data.c.signals[0];
  if (sig && sig.fr && sig.fr > latest) return { d: sig.fr, sure: true };
  let d = addDays(latest, 1);
  for (let k = 0; k < 7; k += 1) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) break;
    d = addDays(d, 1);
  }
  return { d, sure: false };
}

// 卡片上的持股最多列幾檔：三套要擠進一屏，其餘在明細裡
const HOLD_SHOWN = 5;

const nameLink = (r) => `<a class="today-stock" href="index.html#/stock/${esc(r.c)}">${esc(r.n || r.c)}</a>`;

/**
 * 下單試算：每檔買「資金 ÷ 空位數」，用今天收盤估幾張幾股（零股另計），以及佔近 20 日均量多少。
 * 明天開盤價不一樣，股數會差一點；均量是 build_strategy.py 從 close/ 的量算的（v20，張）。
 */
function calcLine(s, slots) {
  if (!state.cap || !s.close || !slots) return '';
  const amt = (state.cap * 1e4) / slots;
  const shares = Math.floor(amt / s.close);
  if (!shares) return '<small class="today-sub stg-calc">（資金不夠買一股）</small>';
  const lots = Math.floor(shares / 1000);
  const odd = shares % 1000;
  const size = `${lots ? `${lots} 張` : ''}${lots && odd ? ' ' : ''}${odd ? `${odd} 股` : ''}`;
  const share = s.v20 ? (shares / 1000 / s.v20) * 100 : null;
  const vol = share === null ? ''
    : share > CAP_VOL_WARN ? ` · <b class="rule-bad">佔均量 ${fmt(share, 1)}%</b>`
      : ` · 佔均量 ${fmt(share, share < 0.1 ? 2 : 1)}%`;
  return `<small class="today-sub stg-calc">（約 ${size}、${fmt(amt / 1e4, 1)} 萬${vol}）</small>`;
}

/** 下單試算的資金欄：放在三張卡下面，三套共用同一個數字（每一套各自是一筆這麼多的錢） */
function capCard() {
  return `<section class="card stg-cap">
    <label>下單試算：每一套的資金
      <input type="number" inputmode="decimal" min="0" step="1" data-cap placeholder="例如 100" value="${state.cap ?? ''}"> 萬元</label>
    <small class="today-sub">只存在這台瀏覽器。明天要買的每一檔列出幾張幾股（資金 ÷ 空位數、以今天收盤估）
      與佔近 20 日均量的比例，超過 ${CAP_VOL_WARN}% 標紅。</small>
  </section>`;
}

/** 「今天」分頁裡一套策略的卡：狀態、明天買、明天賣、持股，底下收著明細 */
function stratCard(key, label, d, next) {
  const C = key === 'c';
  const u = d.rule;
  const L = d.live;
  const held = L.started ? L.holdings || [] : [];
  const sigs = d.signals || [];
  const R = d.regime;
  const stopped = !C && R && !R.bull;

  const status = C
    ? '<span class="today-tag is-accent">不看多空</span>'
    : stopped
      ? '<span class="today-tag is-warn">空頭停手</span>'
      : R ? '<span class="today-tag is-ok">多頭照買</span>' : '';

  let buy;
  if (stopped) {
    buy = sigs.length ? `不買<small class="today-sub">（今天 ${sigs.length} 檔訊號都不買，名單在明細）</small>` : '不買';
  } else {
    const list = sigs.filter((s) => s.buy);
    buy = list.length ? list.map((x) => nameLink(x) + calcLine(x, u.slots)).join('、')
      : sigs.length ? `<span class="today-sub">有 ${sigs.length} 檔訊號，但空位都滿了或已持有</span>` : '<span class="today-sub">沒有訊號</span>';
    if (C) buy += ' <a class="stg-src" href="disposal.html">處置股頁 →</a>';
  }

  // 賣出：A、B 抱滿 20 天的明天開盤賣；C 處置最後一天收盤賣（收盤跌停沒賣掉的隔天開盤賣）。
  // 下一個交易日是估的時候，最近一批處置結束日若在 10 天內，帶日期列出來（中間若休市那天其實就是明天）
  const soonest = C && !next.sure
    ? held.map((h) => h.to).filter((t) => t && t > next.d && t <= addDays(d.d, 10)).sort()[0]
    : null;
  const why = (h) => {
    if (C) {
      if (h.sell === 'open') return '開盤賣：前一天跌停沒賣掉';
      if (h.to && h.to <= next.d) return '處置結束，收盤賣';
      if (soonest && h.to === soonest) return `${md(h.to)} 處置結束，那天收盤賣`;
      return '';
    }
    return h.left !== undefined && h.left <= 1 ? `抱滿 ${u.hold} 天，開盤賣` : '';
  };
  const byWhy = new Map();
  held.forEach((h) => {
    const w = why(h);
    if (w) byWhy.set(w, [...(byWhy.get(w) || []), nameLink(h)]);
  });
  const sells = [...byWhy].map(([w, list]) => `${list.join('、')}<small class="today-sub">（${w}）</small>`);

  const hold = !L.started
    ? `<span class="today-sub">實盤從 ${esc(L.from)} 開盤開始</span>`
    : held.length
      ? held.slice(0, HOLD_SHOWN).map((h) => `${nameLink(h)} <em class="${dir(h.r)}">${pct(h.r, 1)}</em>`).join('、')
        + (held.length > HOLD_SHOWN ? `<small class="today-sub">…等 ${held.length} 檔，全部在明細</small>` : '')
      : `<span class="today-sub">沒有持股，${stopped ? '空頭期間放現金' : '資金都在 0050'}</span>`;

  const free = d.free ?? Math.max(0, u.slots - held.length);
  const S = L.started && L.stats ? L.stats : null;
  const open = state.open.has(key);
  return `<section class="card stg-card" id="stg-${key}">
    <h2>${esc(label)} ${status}
      <span class="stg-links"><button type="button" class="stg-go" data-go="${key}:perf">績效</button><button type="button" class="stg-go" data-go="${key}:rules">規則</button></span></h2>
    ${S ? `<div class="stg-hero"><b class="num ${dir(S.ret)}">${pct(S.ret, 1)}</b><span>實盤 · 0050 同期 <em class="num ${dir(S.bret)}">${pct(S.bret, 1)}</em></span></div>
      ${miniEquity(L.curve)}
      <div class="stg-stats">
        <div><span>持股</span><b class="num">${held.length} / ${u.slots}</b></div>
        <div><span>最大回落</span><b class="num">${pct(S.mdd, 1)}</b></div>
        <div><span>勝率</span><b class="num">${S.n ? `${fmt(S.win, 0)}%` : '—'}<small> · ${S.n} 筆</small></b></div>
      </div>` : `<p class="stg-hero__wait">實盤從 ${esc(L.from)} 開盤開始 · 持股 ${held.length} · 空位 ${free}/${u.slots}</p>`}
    <div class="today-act">
      <p><span class="today-k">明天買</span>${buy}</p>
      <p><span class="today-k">明天賣</span>${sells.length ? sells.join('、') : '<span class="today-sub">沒有</span>'}</p>
      <p class="stg-hold"><span class="today-k">持股</span>${hold}</p>
    </div>
    <details class="stg-more" data-stg="${key}"${open ? ' open' : ''}>
      <summary>訊號明細與實盤持股</summary>
      <div class="stg-more__body">${open ? todayDetail(d, key) : ''}</div>
    </details>
  </section>`;
}

/** 「今天」：三套上下並排，一屏看完明天要做什麼 */
function todayAll(next) {
  const data = state.data;
  const cards = STRATS.map(({ value, label }) => {
    const d = merged(value);
    return d ? stratCard(value, label, d, next) : '';
  }).join('');
  // 試算的資金欄放在三張卡後面：手機第一屏要看得到三套（試算的結果照樣寫在各卡的「明天買」）
  return `${regimeCard(data.regime, data.rule.hold)}
    <div class="stg-cards">${cards}</div>
    ${capCard()}`;
}

/** 「今天」的說明：收合的 <details>，放在分頁列那張卡的右邊 */
function todayExplain() {
  return `<details class="explain">
        <summary>這一頁在講什麼</summary>
        <p class="lede">三套照做就好的規則，各自是一個帳：<b>動能＋營收創高</b>、<b>好財報＋開高</b>、<b>處置期間</b>。
          每天收盤後算好訊號，<b>明天開盤</b>照空位依序買；賣出的時間也是規則定好的（抱滿 20 天，或處置最後一天收盤）。
          前兩套共用一個多空開關（0050 對 120 日線），空頭時不買新股；處置期間不看多空。</p>
        <p class="note">底下每一張卡是一套：狀態、明天買、明天賣、現在的實盤持股。點「訊號明細與實盤持股」看每一檔的數字；
          「績效」是實盤追蹤與近一年照規則跑的淨值，「規則」是規則本身與 5 年回測，兩個分頁都在第二排切三套。
          三套策略管的是策略帳的錢；自己的持股聽「趨勢紀律」，逢低撿的部位聽「價值紀律」。</p>
      </details>`;
}

// B、C 的欄位蓋在最上層（A）的上面：日期、多空共用（多空只有 A、B 看），其餘各自一份
function merged(key) {
  const D = state.data;
  if (key === 'a') return D;
  return D[key] ? { ...D, ...D[key] } : null;
}

// 幾個帳各放一樣多的資金（B 那邊是 A、B 各一半，C 那邊是三套各三分之一）：淨值相加，不是共用空位
function mixCard(M, three, R) {
  if (!M) return '';
  const name = three ? '三套各三分之一' : '兩套各半';
  const part = (x, title) => (x && x.curve.dates.length > 1
    ? `<h3 class="gy-sec">${title} <small>${esc(x.from)} 起</small></h3>
       ${equityChart(x.curve, `${title}：${name}的淨值與 0050`)}${riskTable(x.stats)}` : '');
  const body = part(M.live, '實盤追蹤') + part(M.year, '近一年');
  if (!body) return '';
  const m = R && R.mix;
  return three ? `<section class="card">
    <h2>三套各放三分之一 <small>三個帳各跑各的</small></h2>
    <p class="note">表裡的「策略」是三個帳各放三分之一資金的合計。${m ? `回測（${esc(m.from)} 起）減掉 0050 之後，這一套跟動能＋營收創高的相關是
      ${m.ca}、跟好財報＋開高是 ${m.cb}。三套各三分之一 ${pct(m.s)}、回落 ${m.mdd}%、夏普 ${m.sharpe.toFixed(2)}；
      只做前兩套各一半 ${pct(m.ab)}、回落 ${m.abmdd}%、夏普 ${m.absharpe}；只做這一套 ${pct(m.c)}、回落 ${m.cmdd}%。
      前兩套都輸的 2024 年，三套合起來每一條路徑都贏。` : ''}</p>
    ${body}</section>`
    : `<section class="card">
    <h2>兩套各放一半 <small>動能＋營收創高、好財報＋開高各一個帳</small></h2>
    <p class="note">表裡的「策略」是兩個帳各放一半資金的合計。回測（2023-03 起）兩套減掉 0050 之後的相關是 0.36：
      各放一半，報酬跟單做一套差不多，回落與「挑到哪幾檔」的運氣成分都比只做動能那一套小。</p>
    ${body}</section>`;
}

function perfView(d) {
  const B = isB();
  const L = d.live;
  const Y = d.year;
  const live = L.started
    ? `<section class="card">
        <h2>實盤追蹤 <small>${esc(L.from)} 起 · 回測沒看過的資料</small></h2>
        ${statGrid(L.stats)}
        ${equityChart(L.curve, '實盤追蹤淨值與 0050')}
        ${riskTable(L.stats)}
        ${L.stats.months && L.stats.months.length > 1 ? `<h3 class="gy-sec">每個月</h3>${monthTable(L.stats)}` : ''}
        ${L.trades.length ? `<h3 class="gy-sec">已出場</h3>${listMore('ltr', L.trades, tradeRow, '')}` : ''}
      </section>`
    : `<section class="card"><h2>實盤追蹤 <small>${esc(L.from)} 開盤開始</small></h2>
        <p class="hint">還沒開始。從那天起的每一筆都會記在這裡，跟 0050 並排。</p></section>`;
  return `${live}${B || isC() ? mixCard(d.mix, isC(), d.research) : ''}
  <section class="card">
    <h2>近一年照規則跑 <small>${esc(Y.from)} 起 · 每天往前滾</small></h2>
    ${statGrid(Y.stats)}
    ${equityChart(Y.curve, '近一年淨值與 0050')}
    ${riskTable(Y.stats)}
    <p class="note">同一套規則從一年前開始跑。這一年的資料，在決定用這套規則的時候已經看過（${B || isC() ? '就在回測那一段裡' : '是回測的後段'}），
      所以只是讓你看規則長什麼樣子，不算考試；考試是上面的實盤追蹤。</p>
    <h3 class="gy-sec">每個月</h3>
    ${monthTable(Y.stats)}
    <h3 class="gy-sec">目前持股</h3>
    ${listMore('yhold', Y.holdings, holdingRow, '沒有持股。')}
    <h3 class="gy-sec">最近出場</h3>
    ${listMore('ytr', Y.trades, tradeRow, '還沒有出場的交易。')}
  </section>`;
}

function rulesViewC(d) {
  const R = d.research;
  const u = d.rule;
  const T = R.trade;
  const N = R.new;
  return `<section class="card">
    <h2>規則 <small>收盤後看公告，隔天開盤執行</small></h2>
    <ul class="rule-rules">
      <li><b>範圍</b><span>被證交所、櫃買公布處置（分盤撮合）的普通股，第一次、第二次處置都算。不設流動性門檻。</span></li>
      <li><b>進場</b><span>處置公布那天收盤後確認，隔天（處置第一天）開盤買；開盤就漲停的跳過。已經在手上的不重複買。</span></li>
      <li><b>出場</b><span>處置最後一個交易日收盤賣（現在的處置是 5 個交易日）。那天收盤跌停
        （≤ 前一天收盤 × ${u.limit_down}）賣不掉，就隔天開盤賣。中間不停損、不停利。</span></li>
      <li><b>多空</b><span>不看。另外兩套在 0050 跌破 120 日線時停手，這一套照做。</span></li>
      <li><b>資金</b><span>最多同時 ${u.slots} 檔，每檔投入當下淨值的 1/${u.slots}；訊號多於空位時先買 20 日漲幅大的。
        沒用到的錢放 0050。個股來回扣 ${(u.cost * 100).toFixed(3)}%。</span></li>
    </ul>
  </section>
  <section class="card">
    <h2>5 年回測 <small>${esc(R.period)} · 30 種挑股順序的中位數與 10～90% 範圍</small></h2>
    <p class="rule-level rule-level--warn"><b>先看這兩件事</b>
      <span>${esc(N.from)} 起處置從 10 個交易日改成 5 個，下面的數字幾乎都是舊制；新制只有 ${N.n} 筆。
        而且每筆賺得薄，來回多扣 ${R.slip[2].p}% 滑價就跟 0050 打平。真正的考試是實盤追蹤。</span></p>
    <ul class="rule-rules">
      ${R.rows.map((r) => `<li><b>${esc(r.k)}</b><span>策略 ${pct(r.s)}（${pct(r.lo)} ～ ${pct(r.hi)}），0050 ${pct(r.b)}；
        ${r.win}% 的路徑贏 0050。</span></li>`).join('')}
      <li><b>最大回落</b><span>中位數 ${R.mdd}%，0050 ${R.bmdd}%；夏普值 ${R.sharpe}，0050 ${R.bsharpe}。</span></li>
      <li><b>對照：同樣大漲、沒被處置的</b><span>前段 ${pct(R.ctrl.a)}、後段 ${pct(R.ctrl.b)}，沒有一條路徑贏 0050——
        賺的不是「大漲之後還會漲」，是處置這件事。</span></li>
      <li><b>新制單獨看</b><span>${esc(N.from)} 起 ${pct(N.s)}（${pct(N.lo)} ～ ${pct(N.hi)}），0050 ${pct(N.b)}，${N.win}% 的路徑贏；
        每筆減同期 0050 平均 ${pct(N.x, 1)}、中位數 ${pct(N.xmed, 1)}。</span></li>
      <li><b>多扣滑價</b><span>${R.slip.map((x) => `${x.p}%：${pct(x.a)}／${pct(x.b)}（後段 ${x.wb}% 贏）`).join('、')}。</span></li>
      <li><b>只抱最後 5 天</b><span>前段 ${pct(R.last5.a)}、後段 ${pct(R.last5.b)}，回落 ${R.last5.mdd}%。舊制 10 天裡，報酬集中在後半。</span></li>
      <li><b>不管處置到哪天、固定抱</b><span>${R.fixed.map((x) => `${x.d} 天 ${pct(x.a)}／${pct(x.b)}`).join('、')}，都輸 0050——
        要賣在處置結束的那一天，不是抱幾天。</span></li>
      <li><b>加上空頭停手</b><span>前段 ${pct(R.bear.a)}、後段 ${pct(R.bear.b)}，回落 ${R.bear.mdd}%。</span></li>
    </ul>
    <div class="stat-grid">
      ${R.years.map((y) => `<div class="stat"><b class="${dir(y.pt)}">${y.pt > 0 ? '+' : ''}${y.pt} 點</b>
        <span>${esc(y.y)}（${y.win}% 的路徑贏）</span></div>`).join('')}
    </div>
    <p class="note">每格是那一年策略減 0050 的中位數（百分點），30 種挑股順序。組合裡每筆勝率約 ${T.pwin}%。
      每個訊號都買的話是 ${T.n} 筆：${T.win}% 賺錢，賺的平均 ${pct(T.gain, 1)}、賠的平均 ${pct(T.loss, 1)}，
      每筆平均 ${pct(T.avg, 1)}、中位數 ${pct(T.med, 1)}；減同期 0050 平均 ${pct(T.x, 1)}、中位數 ${pct(T.xmed, 1)}。
      拿掉最賺的 5%，平均只剩 ${pct(T.cut5, 1)}；${T.big}% 的交易單筆賠超過 20%。</p>
    <h3 class="gy-sec">要知道的事</h3>
    <ul class="rule-rules">${R.notes.map((x) => `<li><span>${esc(x)}</span></li>`).join('')}</ul>
  </section>`;
}

function rulesViewB(d) {
  const R = d.research;
  const u = d.rule;
  const T = R.trade;
  return `<section class="card">
    <h2>規則 <small>每天收盤後判斷，隔天開盤執行</small></h2>
    <ul class="rule-rules">
      <li><b>範圍</b><span>普通股，近 ${u.liq_window} 個交易日至少 ${u.liq_days} 天在上市＋上櫃成交值前 ${u.liq_top} 名。</span></li>
      <li><b>進場</b><span>季報第一次公布（更正、重發的不算），單季歸屬母公司淨利比去年同季多 ${u.grow * 100}% 以上或由虧轉盈，
        而且公布後的第一個開盤比公布前最後一個收盤高 ${u.react * 100}% 以上。開高那天收盤後確認，隔天開盤買；開盤就漲停的跳過。</span></li>
      <li><b>出場</b><span>抱 ${u.hold} 個交易日，第 ${u.hold + 1} 天開盤賣。中間不停損、不停利。</span></li>
      <li><b>多空</b><span>跟另一套同一個開關：0050（還原）收盤在 ${u.regime_ma} 日線之下不買新股（手上的照抱滿 ${u.hold} 天），
        閒錢放現金。</span></li>
      <li><b>資金</b><span>最多同時 ${u.slots} 檔，每檔投入當下淨值的 1/${u.slots}；訊號多於空位時先買 20 日漲幅大的。
        多頭時沒用到的錢放 0050。個股來回扣 ${(u.cost * 100).toFixed(3)}%。</span></li>
    </ul>
  </section>
  <section class="card">
    <h2>回測 <small>${esc(R.period)} · 30 種挑股順序的中位數與 10～90% 範圍</small></h2>
    <ul class="rule-rules">
      <li><b>全期</b><span>策略 ${pct(R.s)}（${pct(R.lo)} ～ ${pct(R.hi)}），0050 ${pct(R.b)}；${R.win}% 的路徑贏 0050。
        只有這一段：季報要有去年同季可比，資料 2023 才夠。</span></li>
      <li><b>最大回落</b><span>中位數 ${R.mdd}%，0050 ${R.bmdd}%；夏普值 ${R.sharpe}，0050 ${R.bsharpe}。</span></li>
      <li><b>不分多空</b><span>${pct(R.nobear.s)}，回落 ${R.nobear.mdd}%——停手少賺一點，換回落小 ${R.nobear.mdd - R.mdd < 0 ? R.mdd - R.nobear.mdd : 0} 個百分點。</span></li>
      <li><b>最多 10 檔</b><span>${pct(R.k10.s)}，回落 ${R.k10.mdd}%。季報擠在截止日前後公布，10 檔常常沒有空位。</span></li>
      <li><b>改成隨機挑有季報的股票</b><span>${pct(R.rand.s)}（${R.rand.win}% 贏）。同樣的進出規則、同樣的日子，不看好壞隨便挑也贏 0050——
        選股條件的功勞是 ${pct(R.rand.s)} 到 ${pct(R.s)} 這一段。</span></li>
      <li><b>晚進場</b><span>${R.late.map((x) => `晚 ${x.d} 天 ${pct(x.s)}`).join('、')}。效果集中在公布後前 15 個交易日，頭兩天最多。</span></li>
      <li><b>兩套各放一半</b><span>${pct(R.mix.s)}（${pct(R.mix.lo)} ～ ${pct(R.mix.hi)}），回落 ${R.mix.mdd}%、夏普 ${R.mix.sharpe}；
        同一段只做動能＋營收創高是 ${pct(R.mix.a)}（${pct(R.mix.alo)} ～ ${pct(R.mix.ahi)}），回落 ${R.mix.amdd}%、夏普 ${R.mix.asharpe}。</span></li>
    </ul>
    <div class="stat-grid">
      ${R.years.map((y) => `<div class="stat"><b class="${dir(y.pt)}">${y.pt > 0 ? '+' : ''}${y.pt} 點</b>
        <span>${esc(y.y)}（${y.win}% 的路徑贏）</span></div>`).join('')}
    </div>
    <p class="note">每格是那一年策略減 0050 的中位數（百分點），30 種挑股順序。組合裡每筆勝率約 ${T.pwin}%。
      每個訊號都買的話是 ${T.n} 筆、${T.stocks} 檔：${T.win}% 賺錢，賺的平均 ${pct(T.gain, 1)}、賠的平均 ${pct(T.loss, 1)}，
      每筆平均 ${pct(T.avg, 1)}、中位數 ${pct(T.med, 1)}。</p>
    <h3 class="gy-sec">要知道的事</h3>
    <ul class="rule-rules">${R.notes.map((x) => `<li><span>${esc(x)}</span></li>`).join('')}</ul>
  </section>`;
}

function rulesView(d) {
  const R = d.research;
  const u = d.rule;
  return `<section class="card">
    <h2>規則 <small>每天收盤後判斷，隔天開盤執行</small></h2>
    <ul class="rule-rules">
      <li><b>範圍</b><span>普通股，近 ${u.liq_window} 個交易日至少 ${u.liq_days} 天在上市＋上櫃成交值前 ${u.liq_top} 名。</span></li>
      <li><b>進場</b><span>收盤（還原除權息）創 ${u.high} 個交易日新高，而且最新已公布的月營收創 ${u.rev} 個月新高
        （m 月營收從 m+1 月 ${u.rev_day} 日起才算）。隔天開盤買；開盤就漲停的跳過。</span></li>
      <li><b>出場</b><span>抱 ${u.hold} 個交易日，第 ${u.hold + 1} 天開盤賣。中間不停損、不停利。</span></li>
      <li><b>多空</b><span>0050（還原）收盤在 ${u.regime_ma} 日線之下是空頭：不買新股（手上的照抱滿 ${u.hold} 天），
        閒錢放現金；站回 ${u.regime_ma} 日線恢復。收盤判斷，隔天開盤照做。</span></li>
      <li><b>資金</b><span>最多同時 ${u.slots} 檔，每檔投入當下淨值的 1/${u.slots}；訊號多於空位時先買 20 日漲幅大的。
        多頭時沒用到的錢放 0050。個股來回扣 ${(u.cost * 100).toFixed(3)}%。</span></li>
    </ul>
  </section>
  <section class="card">
    <h2>5 年回測 <small>${esc(R.period)} · 30 種挑股順序的中位數與 10～90% 範圍</small></h2>
    <ul class="rule-rules">
      ${R.rows.map((r) => `<li><b>${esc(r.k)}</b><span>策略 ${pct(r.s)}（${pct(r.lo)} ～ ${pct(r.hi)}），0050 ${pct(r.b)}；
        ${r.win}% 的路徑贏 0050。</span></li>`).join('')}
      <li><b>最大回落</b><span>中位數 ${R.mdd}%，0050 ${R.bmdd}%。</span></li>
      <li><b>舊版：不分多空</b><span>前段 ${pct(R.old.a)}（${R.old.wa}% 贏）、後段 ${pct(R.old.b)}（${R.old.wb}% 贏），回落 ${R.old.mdd}%。</span></li>
      <li><b>同一套規則改成隨機選股</b><span>前段 ${pct(R.rand.a)}（${R.rand.wa}% 贏）、後段 ${pct(R.rand.b)}（${R.rand.wb}% 贏）。</span></li>
    </ul>
    <div class="stat-grid">
      ${R.years.map((y) => `<div class="stat"><b class="${dir(y.pt)}">${y.pt > 0 ? '+' : ''}${y.pt} 點</b>
        <span>${esc(y.y)}（${y.win}% 的路徑贏）</span></div>`).join('')}
    </div>
    <p class="note">每格是那一年策略減 0050 的中位數（百分點），30 種挑股順序。每筆勝率約 ${R.trade.win}%。</p>
    <h3 class="gy-sec">要知道的事</h3>
    <ul class="rule-rules">${R.notes.map((x) => `<li><span>${esc(x)}</span></li>`).join('')}</ul>
  </section>`;
}

// --------------------------------------------------------------------------
function render() {
  if (state.tab === 'today') {
    const D = state.data;
    const next = nextTradeDay(D, state.disp);
    // 頁首只留日期：各套的訊號數在卡上的「明天買」，實盤報酬在卡片標題（手機第一屏要擠下三套）
    $('#meta').textContent = `${D.d} 收盤後的訊號 · 明天是 ${next.d}${next.sure ? '' : '（估的，遇到休市順延）'}`;
    // 說明跟分頁列同一張卡（收起來時在分頁列右邊）
    $('#view').innerHTML = `<section class="card stg-head"><div class="controls cyc-tabs">${pills('tab', TABS, state.tab)}</div>
      ${todayExplain()}</section>
      ${todayAll(next)}`;
    return;
  }
  const d = merged(state.strat) || state.data;
  $('#meta').textContent = `資料 ${d.d} · 訊號 ${d.signals.length} 檔${d.live.started ? ` · 實盤 ${pct(d.live.stats.ret, 1)}（0050 ${pct(d.live.stats.bret, 1)}）` : ''}`;
  // 績效與規則還是一套一套看：分頁在上、三套在第二排
  const head = `<section class="card"><div class="controls cyc-tabs">${pills('tab', TABS, state.tab)}</div>
    <div class="controls cyc-tabs">${pills('strat', STRATS, state.strat)}</div></section>`;
  const body = state.tab === 'perf' ? perfView(d)
    : isC() ? rulesViewC(d) : isB() ? rulesViewB(d) : rulesView(d);
  $('#view').innerHTML = head + body;
  LWChart.mount($('#view'));
}

function setStrat(v) {
  state.strat = v;
  try { localStorage.setItem(KEY_STRAT, v); } catch (err) { /* 記不住就算了 */ }
}

function setTab(v) {
  state.tab = v;
  try { localStorage.setItem(KEY_TAB, v); } catch (err) { /* 記不住就算了 */ }
}

function bind() {
  $('#view').addEventListener('click', (ev) => {
    const el = ev.target.closest('button');
    if (!el) return;
    const ds = el.dataset;
    if (ds.strat) {
      setStrat(ds.strat);
    } else if (ds.tab) {
      setTab(ds.tab);
    } else if (ds.go) {
      // 「今天」卡片上的「績效 →」「規則 →」：切到那一套的那個分頁
      const [k, t] = ds.go.split(':');
      setStrat(k);
      setTab(t);
      render();
      window.scrollTo(0, 0);
      return;
    } else if (ds.more) {
      state.more[ds.more] = (state.more[ds.more] || 1) + 1;
    } else {
      return;
    }
    render();
  });
  // 下單試算的資金：打完（change）才存、重畫，打字中途不重畫（重畫會把游標弄丟）
  $('#view').addEventListener('change', (ev) => {
    const el = ev.target;
    if (!el.matches || !el.matches('input[data-cap]')) return;
    const v = parseFloat(el.value);
    state.cap = Number.isFinite(v) && v > 0 ? v : null;
    try {
      if (state.cap) localStorage.setItem(KEY_CAP, String(state.cap));
      else localStorage.removeItem(KEY_CAP);
    } catch (err) { /* 記不住就算了 */ }
    render();
  });
  // 明細第一次打開才畫（三套全畫出來很長）；記住開著的，按「再列」重畫時不會收起來
  $('#view').addEventListener('toggle', (ev) => {
    const el = ev.target;
    if (!el.matches || !el.matches('details[data-stg]')) return;
    const key = el.dataset.stg;
    if (el.open) {
      state.open.add(key);
      const body = el.querySelector('.stg-more__body');
      if (body && !body.innerHTML.trim()) body.innerHTML = todayDetail(merged(key), key);
    } else {
      state.open.delete(key);
    }
  }, true);
}

async function main() {
  try {
    const v = localStorage.getItem(KEY_TAB);
    if (TABS.some((t) => t.value === v)) state.tab = v;
    const w = localStorage.getItem(KEY_STRAT);
    if (STRATS.some((t) => t.value === w)) state.strat = w;
    const cap = parseFloat(localStorage.getItem(KEY_CAP));
    if (Number.isFinite(cap) && cap > 0) state.cap = cap;
  } catch (err) { /* 讀不到就用預設 */ }
  // 處置公告只拿來定「下一個交易日」：載不到就退回 C 的訊號或估平日，不擋這一頁
  const disp = fetch(`${DATA}/disposal.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  try {
    const res = await fetch(`${DATA}/strategy.json`);
    if (!res.ok) throw new Error(`strategy.json ${res.status}`);
    state.data = await res.json();
    state.disp = await disp;
    if (!state.data[state.strat] && state.strat !== 'a') state.strat = 'a';   // 舊的 strategy.json 還沒有那一套
  } catch (err) {
    console.error(err);
    $('#meta').textContent = '載入失敗';
    $('#view').innerHTML = '<p class="hint">資料載不到。這一頁要等 <code>scripts/build_strategy.py</code> 跑過一次才有東西。</p>';
    return;
  }
  bind();
  render();
}

main();
