/*
 * 個股頁（#/stock/代號）：從 app.js 拆出來的（2026-12），第一次進個股頁或首頁閒下來時才載（app.js 的 loadLazy）。
 *
 * 跟 app.js、today.js 一樣是傳統 script，最外層的宣告共用同一個全域：這裡直接用 app.js 的 state、esc、num、
 * getJSON、loadKlineAuto、drawCandles……；app.js 那邊只有路由那一行會呼叫這裡的 renderStock，而且呼叫前
 * 一定先等這支載好。持股清單 loadRulePos 自選網格也要用，所以留在 app.js。
 */
// --------------------------------------------------------------------------
// 分頁：個股（一檔股票的所有資訊）
//
// 全站的個股名稱都連到這裡，所以這一頁要看得到這一檔在全站每個面向的狀態，不必再去各頁找。
// 順序照做波段的使用頻率：頭部（價、狀態徽章）→ 走勢（K 線）→ 規則判定 → 籌碼 → 基本面 →
// 結構 → 事件 → 成交值排行紀錄。頁頂一排錨點，點了捲到那一段（不是新路由，網址不變）。
//
// 載入的取捨：K 線、法人、營收、集保、事件這幾份是一檔一個小檔，一開始就一起抓；
// 規則判定要的四份是全市場的大檔（value.json 一份就 580 KB），捲到那一段附近才載，
// 只想看 K 線的人不必付這個錢。結構那張第二張 K 線同理，捲到才畫。
// --------------------------------------------------------------------------
const STOCK_SECTIONS = [
  { id: 'kline', label: '走勢' },
  { id: 'judge', label: '規則判定' },
  { id: 'sigs', label: '過去訊號' },
  { id: 'chips', label: '籌碼' },
  { id: 'fund', label: '基本面' },
  { id: 'struct', label: '結構' },
  { id: 'events', label: '事件' },
  { id: 'rank', label: '排行紀錄' },
];


// 規則判定那一段要的全市場檔：名稱 -> Promise（載不到是 null，那一行就說判不了）
const JUDGE_FILES = new Map();
function loadJudgeFile(name) {
  if (!JUDGE_FILES.has(name)) JUDGE_FILES.set(name, getJSON(`${DATA}/${name}`).catch(() => null));
  return JUDGE_FILES.get(name);
}

/*
 * 個股頁的非同步收尾（捲到才載的判定、捲到才畫的結構圖）要認得「畫面已經換了」：
 * 換日期、換代號都會重畫一次，舊的那一輪回來時不能把東西塞進新的畫面。
 */
let stockPaint = 0;
let stockObservers = [];
// 規則判定那幾份全市場檔載過一次之後，之後每次重畫（換門檻、換 k、換日期）都先算好再整頁換上去，
// 不再先放「載入中…」：那一段一縮，手機上整頁的高度跟著縮，捲動位置會被夾掉、正在看的那段往上跳
let stockJudgeLoaded = false;

// --------------------------------------------------------------------------
// 個股頁「過去訊號」：這一檔過去出過哪些訊號、每次之後 20 個交易日漲跌多少
//
// 定義跟 scripts/backtest_signals.py 一樣（選股頁頂上「歷史回測」的數字就是它算的），
// 只是那邊是全市場平均、減掉同群；這裡是單一檔、沒減任何東西，所以旁邊放「這檔隨便哪天買」當對照。
// 進出場也一樣：訊號隔天開盤進、第 20 個交易日收盤出，中間除權息的部分加回來（還原）。
// --------------------------------------------------------------------------
const SIG_H = 20;
const SIG_DEFS = [
  ['vol20', '爆量收紅（≥5千張、20 日量新高）', '爆量收紅'],
  ['vol20dn', '爆量收黑（≥5千張、20 日量新高）', '爆量收黑'],
  ['ma20up', '站上 MA20', '站上 MA20'],
  ['ma20dn', '跌破 MA20', '跌破 MA20'],
  ['ma4up', '剛變四線全上', '剛變四線全上'],
  ['ma4dn', '剛變四線全下', '剛變四線全下'],
  ['macdup', 'MACD 黃金交叉', 'MACD 黃金交叉'],
  ['macddn', 'MACD 死亡交叉', 'MACD 死亡交叉'],
  ['tuy', '土洋同買（各 ≥0.3 億）', '土洋同買'],
  ['tus', '土洋同賣（各 ≥0.3 億）', '土洋同賣'],
];

/** rows：[{date,o,h,l,c,v}]（未還原）、factors：{除權息日: 參考價÷前收}、insti：instiStockRows 的結果 */
function stockSignalEvents(rows, factors, insti) {
  const n = rows.length;
  const c = rows.map((r) => r.c);
  const ma = {};
  [5, 10, 20, 60].forEach((k) => {
    ma[k] = new Array(n).fill(null);
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      sum += c[i];
      if (i >= k) sum -= c[i - k];
      if (i >= k - 1) ma[k][i] = sum / k;
    }
  });
  const macd = klineIndicator('macd', rows);
  const ev = Object.fromEntries(SIG_DEFS.map(([k]) => [k, []]));
  const all4 = (i, cmp) => [5, 10, 20, 60].every((k) => ma[k][i] !== null && cmp(c[i], ma[k][i]));
  for (let i = 1; i < n; i += 1) {
    const m = ma[20][i]; const pm = ma[20][i - 1];
    if (m !== null && pm !== null) {
      if (c[i - 1] <= pm && c[i] > m) ev.ma20up.push(i);
      if (c[i - 1] >= pm && c[i] < m) ev.ma20dn.push(i);
    }
    if (ma[60][i - 1] !== null) {
      if (all4(i, (a, b) => a > b) && !all4(i - 1, (a, b) => a > b)) ev.ma4up.push(i);
      if (all4(i, (a, b) => a < b) && !all4(i - 1, (a, b) => a < b)) ev.ma4dn.push(i);
    }
    const [d0, e0, d1, e1] = [macd.a[i - 1], macd.b[i - 1], macd.a[i], macd.b[i]];
    if (d0 !== null && d1 !== null) {
      if (d0 <= e0 && d1 > e1) ev.macdup.push(i);
      if (d0 >= e0 && d1 < e1) ev.macddn.push(i);
    }
    // 20 日量新高：比前 19 天都大（含當天的 20 天裡最大），而且 ≥5,000 張
    if (i >= 19 && rows[i].v !== null && rows[i].v >= 5000) {
      let hi = true;
      for (let j = i - 19; j < i; j += 1) if (rows[j].v !== null && rows[j].v >= rows[i].v) { hi = false; break; }
      if (hi && rows[i].c > rows[i].o) ev.vol20.push(i);
      if (hi && rows[i].c < rows[i].o) ev.vol20dn.push(i);
    }
  }
  const at = new Map(rows.map((r, i) => [r.date, i]));
  insti.forEach((r) => {
    const i = at.get(r.date);
    if (i === undefined) return;
    if (r.fo >= 0.3 && r.tr >= 0.3) ev.tuy.push(i);
    if (r.fo <= -0.3 && r.tr <= -0.3) ev.tus.push(i);
  });
  // 第 i 天出訊號 → 第 i+1 天開盤進、第 i+H 天收盤出；(進場日, 出場日] 之間的除權息因子都除掉
  const fwd = (i) => {
    const e = i + 1;
    if (e >= n || !rows[e].o) return null;
    const x = Math.min(i + SIG_H, n - 1);
    let adj = 1;
    for (let j = e + 1; j <= x; j += 1) adj *= factors[rows[j].date] || 1;
    return { r: (rows[x].c / rows[e].o / adj - 1) * 100, done: i + SIG_H < n };
  };
  return { ev, fwd };
}

const sigAvg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function stockSignalsHtml(rows, factors, insti, stats) {
  if (rows.length < 80) return '<p class="hint">K 線不到 80 天，均線與 MACD 還沒暖身完，先不算。</p>';
  const { ev, fwd } = stockSignalEvents(rows, factors, insti);
  // 對照組：這一檔「隨便哪一天」買進、同樣抱 20 天（每一天都算一次）
  const base = [];
  for (let i = 0; i < rows.length; i += 1) { const f = fwd(i); if (f && f.done) base.push(f.r); }
  const baseAvg = sigAvg(base);
  const baseUp = base.length ? (base.filter((x) => x > 0).length / base.length) * 100 : null;
  const pct = (v) => (v === null ? '—' : `${v > 0 ? '+' : ''}${num(v, 1)}%`);
  const recent = [];
  const body = SIG_DEFS.map(([k, full, short]) => {
    const done = []; let live = 0;
    ev[k].forEach((i) => {
      const f = fwd(i);
      if (!f) return;
      if (f.done) done.push(f.r); else live += 1;
      recent.push({ date: rows[i].date, short, f });
    });
    const avg = sigAvg(done);
    const up = done.length ? (done.filter((x) => x > 0).length / done.length) * 100 : null;
    const mk = stats && stats.rows[full];
    const few = done.length < 5;
    return `<tr class="${few ? 'is-few' : ''}"><th>${esc(short)}</th><td>${done.length}${live ? `<small>＋${live} 未滿 20 天</small>` : ''}</td>
      <td class="${avg === null ? '' : trend(avg)}">${pct(avg)}</td><td>${up === null ? '—' : `${num(up, 0)}%`}</td>
      <td class="${mk ? trend(mk.m) : ''}">${mk ? pct(mk.m) : '—'}</td></tr>`;
  }).join('');
  recent.sort((a, b) => (a.date < b.date ? 1 : -1));
  const last = recent.slice(0, 10).map((x) => `<li><span class="sig-date">${esc(x.date)}</span> ${esc(x.short)}
    <b class="${trend(x.f.r)}">${pct(x.f.r)}</b>${x.f.done ? '' : '<small>（還沒滿 20 天，到今天為止）</small>'}</li>`).join('');
  return `<p class="note">${esc(rows[0].date)} 起 ${rows.length} 個交易日。訊號隔天開盤買、第 20 個交易日收盤賣，除權息還原。
    對照：這檔<b>隨便哪一天</b>買、一樣抱 20 天，平均 <b class="${trend(baseAvg)}">${pct(baseAvg)}</b>、上漲 ${baseUp === null ? '—' : `${num(baseUp, 0)}%`}——
    訊號那一列要比這個好，才算這檔吃這個訊號。</p>
    <div class="table-wrap"><table class="bt-table sig-table"><thead><tr><th>訊號</th><th>次數</th><th>之後 20 日</th><th>上漲</th>
      <th>全市場超額</th></tr></thead><tbody>${body}</tbody></table></div>
    ${last ? `<h3 class="sig-h">最近 10 次</h3><ul class="sig-list">${last}</ul>` : ''}
    <p class="note">次數不到 5 次的列是灰的：一兩次的結果大多是運氣。「全市場超額」是同一個訊號在所有股票上平均跑贏同群多少
      （選股頁頂上的「歷史回測」），跟這一檔的漲跌不是同一把尺，只用來看方向。這不是勝率保證，個股的樣本很小。</p>`;
}

/**
 * 桌面版 K 線右邊那一欄的精簡版過去訊號：只有「訊號｜次｜平均｜上漲」四欄，
 * 第一列是對照組（這檔隨便哪天買、一樣抱 20 天），比對照組好的那幾列標紅。
 * 完整的表（全市場超額、未滿 20 天、最近 10 次）在下面那段「過去訊號」。
 */
function stockSignalsCompact(rows, factors, insti) {
  if (rows.length < 80) return '<p class="hint">K 線不到 80 天，均線與 MACD 還沒暖身完，先不算。</p>';
  const { ev, fwd } = stockSignalEvents(rows, factors, insti);
  const base = [];
  for (let i = 0; i < rows.length; i += 1) { const f = fwd(i); if (f && f.done) base.push(f.r); }
  const baseAvg = sigAvg(base);
  const upOf = (list) => (list.length ? (list.filter((x) => x > 0).length / list.length) * 100 : null);
  const pct = (v) => (v === null ? '—' : `${v > 0 ? '+' : ''}${num(v, 1)}%`);
  let best = null;
  const body = SIG_DEFS.map(([k, , short]) => {
    const done = ev[k].map((i) => fwd(i)).filter((f) => f && f.done).map((f) => f.r);
    const avg = sigAvg(done);
    const few = done.length < 5;
    const beat = !few && avg !== null && baseAvg !== null && avg > baseAvg;
    if (beat && (!best || avg > best.avg)) best = { short, avg };
    const up = upOf(done);
    return `<tr class="${few ? 'is-few' : ''}"><th>${esc(short)}</th><td>${done.length}</td>
      <td class="${beat ? 'up' : ''}">${pct(avg)}</td><td>${up === null ? '—' : `${num(up, 0)}%`}</td></tr>`;
  }).join('');
  const baseUp = upOf(base);
  return `<p class="sig-base"><span>隨便哪天買（對照）</span><b>${pct(baseAvg)} · ${baseUp === null ? '—' : `${num(baseUp, 0)}%`}</b></p>
    <table class="sig-mini"><thead><tr><th>訊號</th><th>次</th><th>平均</th><th>上漲</th></tr></thead><tbody>${body}</tbody></table>
    <p class="note">比對照組好、而且至少 5 次的才標紅${best ? `：${esc(best.short)}（${pct(best.avg)}）最明顯` : '，這一檔目前沒有'}。
      完整的表在下面「過去訊號」。</p>`;
}

/** 外資近 10 個有資料的交易日：上紅下綠的長條，金額是估算（股數 × 收盤） */
function stockFo10Html(instiAll) {
  const last = instiAll.slice(-10);
  if (!last.length) return '<p class="hint">這一檔沒有法人資料。</p>';
  const max = Math.max(...last.map((r) => Math.abs(r.fo)), 1e-9);
  const sum = last.reduce((n, r) => n + r.fo, 0);
  const lab = (v) => (Math.abs(v) >= 10 ? num(v, 0) : num(v, 1));
  const cols = last.map((r) => {
    const h = `${Math.round((Math.abs(r.fo) / max) * 100)}%`;
    return `<div class="fo10__col" title="${esc(r.date)} 外資 ${num(r.fo, 1)} 億">
      <div class="fo10__up">${r.fo > 0 ? `<span>+${lab(r.fo)}</span><i style="height:${h}"></i>` : ''}</div>
      <div class="fo10__dn">${r.fo < 0 ? `<i style="height:${h}"></i><span>${lab(r.fo)}</span>` : ''}</div>
      <small>${esc(r.date.slice(5).replace('-', '/'))}</small></div>`;
  }).join('');
  return `<p class="fo10__sum">合計 <b class="${trend(sum)}">${sum > 0 ? '+' : ''}${num(sum, 0)} 億</b></p>
    <div class="fo10">${cols}</div>`;
}

/** 今天的重點：三大法人當天、收盤對 20 日線、成交量 */
function stockKeyHtml(instiToday, series, date) {
  const i = series.length - 1;
  const bar = i >= 0 && series[i].date === date ? series[i] : null;
  const ma20 = series.length >= 20 ? series.slice(-20).reduce((n, r) => n + r.c, 0) / 20 : null;
  const oku = (v) => (v === undefined || v === null ? '—' : `<b class="${trend(v)}">${v > 0 ? '+' : ''}${num(v, 1)} 億</b>`);
  const line = (k, v) => `<p class="key-line"><span>${k}</span>${v}</p>`;
  return [
    line('外資', oku(instiToday && instiToday.fo)),
    line('投信', oku(instiToday && instiToday.tr)),
    line('自營商', oku(instiToday && instiToday.de)),
    line('收盤／20 日線', bar && ma20 ? `<b class="${trend(bar.c - ma20)}">${num(bar.c, bar.c < 100 ? 2 : 0)} / ${num(ma20, ma20 < 100 ? 2 : 0)}</b>` : '<b>—</b>'),
    line('成交量', bar && bar.v ? `<b>${num(bar.v, 0)} 張</b>` : '<b>—</b>'),
  ].join('');
}

/** el 捲到可視範圍附近（上下各多 400px）才跑 fn，只跑一次 */
function stockWhenNear(el, fn) {
  if (!el) return;
  if (!('IntersectionObserver' in window)) {
    fn();
    return;
  }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    if (el.isConnected) fn();
  }, { rootMargin: '400px 0px' });
  io.observe(el);
  stockObservers.push(io);
}

/**
 * 'YYYY-MM-DD' 往後 n 天，可以跨年。事件檔一年一份，明年那份要等到明年才會有，
 * loadStockEvents 只讀到最新資料日那一年；12 月底公告、1 月才開始的處置收在今年的檔裡，照樣列得到。
 * 明年 1 月的除權息則要等明年的檔出來（官方的除權息計算表也是按年查）。
 */
function daysAhead(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 兩個 'YYYY-MM' 差幾個月 */
const monthsApart = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12
  + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * 頭部的狀態徽章：資料讀得到、而且今天成立的才列。每一個都是 { label, tone, title }，
 * tone 對到 .stock-badge--* 的顏色（warn 處置、accent 策略與持股、up 籌碼與營收、down 跌破、muted 除權息）。
 * 策略與「明天處置」只在選定日期就是那份檔的資料日時才算——回頭看舊日期時，那兩份講的是今天的事。
 */
function stockBadges({ code, date, events, disposal, strat, instiTag, revenue, bars, held }) {
  const out = [];
  held.forEach((p) => {
    const school = StockJudge.trend.SCHOOLS[p.school];
    out.push({ label: `我的持股・${school ? school.label : p.school}`, tone: 'accent', title: '趨勢紀律頁「我的持股」裡有這一檔' });
  });
  const inDisp = events.periods.find((p) => p.from <= date && date <= p.to);
  if (inDisp) out.push({ label: `處置中（到 ${inDisp.to.slice(5)}）`, tone: 'warn', title: inDisp.label });
  if (disposal && disposal.asof === date) {
    const next = (disposal.today || []).find((r) => r.c === code);
    if (next) out.push({ label: `明天起處置（${next.from.slice(5)}～${next.to.slice(5)}）`, tone: 'warn', title: '處置股頁「今天公告」的名單' });
  }
  if (strat && strat.d === date) {
    [['a', strat], ['b', strat.b], ['c', strat.c]].forEach(([key, st]) => {
      if (!st) return;
      if (((st.live && st.live.holdings) || []).some((h) => h.c === code)) {
        out.push({ label: `策略持股中・${STRATEGY_NAMES[key]}`, tone: 'accent', title: '三套策略頁實際的持股' });
      } else if ((st.signals || []).some((r) => r.c === code && r.buy)) {
        out.push({ label: `策略明天買進・${STRATEGY_NAMES[key]}`, tone: 'accent', title: '三套策略頁明天的買進名單' });
      }
    });
  }
  if (instiTag === 'both') out.push({ label: '今日土洋同買', tone: 'up', title: `外資與投信都買超，各自達 ${state.instiMin} 億` });
  const lastRev = revenue[revenue.length - 1];
  if (lastRev && lastRev.hi && monthsApart(lastRev.m, date.slice(0, 7)) <= 2) {
    out.push({ label: `營收創新高（${lastRev.m}）`, tone: 'up', title: `比前 ${REV_HI} 個月都高` });
  }
  const exNext = events.items.find((e) => e.kind === 'ex' && e.date >= date);
  if (exNext) {
    out.push({ label: exNext.date === date ? '今天除權息' : `${exNext.date.slice(5)} 除權息`, tone: 'muted', title: exNext.label });
  }
  // 季線用 K 線自己的收盤現算（跟 K 線上那條 60 日線同一個算法），而且最後一根要就是選定的那一天
  const last = bars[bars.length - 1];
  if (last && last.date === date && bars.length >= 60) {
    const ma60 = bars.slice(-60).reduce((sum, r) => sum + r.c, 0) / 60;
    if (last.c < ma60) out.push({ label: '跌破季線', tone: 'down', title: `收 ${num(last.c, 2)}，60 日線 ${num(ma60, 2)}` });
  }
  return out;
}

const stockBadge = (b) => `<span class="stock-badge stock-badge--${b.tone}" title="${esc(b.title || '')}">${esc(b.label)}</span>`;

/** 錨點列：點了捲到那一段。用按鈕不用 <a href="#…">——hash 是路由，碰了就換頁 */
const stockAnchors = (sections) => `<nav class="stock-anchors" aria-label="個股頁分段">${sections
  .map((s) => `<button type="button" class="stock-anchor" data-jump="${s.id}">${esc(s.label)}</button>`).join('')}</nav>`;

/**
 * 錨點列黏住的位置。手機上捲的是整頁，頁首（以及導覽列）本身也是 sticky，錨點列要黏在它們下面；
 * 那幾條有多高、有幾條，交給畫面量——頁首的排法改了這裡不必跟著改。
 * 桌面捲的是 .view 窗格，頁首不在窗格裡，貼齊窗格上緣就好（跟表頭同一個做法，見 .thead）。
 */
let stickyWatch = null;
function placeStockAnchors() {
  const bar = $('.stock-anchors');
  if (!bar) return;
  if (wide.matches) {
    bar.style.top = '';
    return;
  }
  let top = 0;
  const seen = [];
  document.querySelectorAll('body *').forEach((el) => {
    if (el === bar || bar.contains(el) || el.closest('#view')) return;
    const cs = getComputedStyle(el);
    if (cs.position !== 'sticky' && cs.position !== 'fixed') return;
    seen.push(el);
    if (cs.display === 'none') return;
    // 黏在底部的（手機的分頁列）不算：固定定位的元素 top 會被算成像素值，所以看它實際在不在上半部
    const at = parseFloat(cs.top);
    const rect = el.getBoundingClientRect();
    if (Number.isNaN(at) || at > window.innerHeight / 3 || rect.top > window.innerHeight / 2) return;
    if (!rect.height || rect.height > window.innerHeight / 3) return;
    top = Math.max(top, at + rect.height);
  });
  bar.style.top = `${Math.round(top)}px`;
  // 頁首的高度會在畫完之後才變（資料日那一行晚一步填進去、折成兩行），長高了要跟著往下挪
  if (!stickyWatch && 'ResizeObserver' in window) {
    stickyWatch = new ResizeObserver(() => placeStockAnchors());
    seen.forEach((el) => stickyWatch.observe(el));
  }
}

/** 捲到某一段：扣掉錨點列（和手機上的頁首）的高度，段落的標題才不會被蓋住 */
function jumpToStockSection(id) {
  const target = document.getElementById(`sec-${id}`);
  const bar = $('.stock-anchors');
  if (!target) return;
  if (target.tagName === 'DETAILS') target.open = true;     // 收合的段（過去訊號）跳過去就打開
  const cover = bar ? (parseFloat(bar.style.top) || 0) + bar.offsetHeight + 8 : 0;
  if (wide.matches) {
    const pane = $('#view');
    pane.scrollTo({ top: pane.scrollTop + target.getBoundingClientRect().top - pane.getBoundingClientRect().top - cover });
  } else {
    window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top - cover });
  }
}

let stockPageBound = false;
function bindStockPage() {
  if (stockPageBound) return;
  stockPageBound = true;
  $('#view').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump]');
    if (btn) jumpToStockSection(btn.dataset.jump);
  });
  window.addEventListener('resize', placeStockAnchors);
}

const lvChipOf = (lv) => (lv ? `<span class="val-lv val-lv--${lv}">${esc(StockJudge.value.LEVEL[lv])}</span>` : '');
const gyMark = (ok) => {
  if (ok === null || ok === undefined) return '<i class="gy-mark gy-mark--q">？</i>';
  return ok ? '<i class="gy-mark gy-mark--ok">✓</i>' : '<i class="gy-mark gy-mark--no">✗</i>';
};

/**
 * 規則判定三行：趨勢紀律、價值紀律、MK 七步。算法全在 lib/judge.js（三頁共用的那一份），
 * 這裡只負責把那三份全市場檔找到這一檔、排成三行。
 * bars 是日 K（含暖身段），拿來量「離 60 日高點」。
 */
async function stockJudgeHtml(code, bars, held) {
  const [rule, value, gy, gys] = await Promise.all(
    ['rule.json', 'value.json', 'gooaye.json', 'gooaye_stocks.json'].map(loadJudgeFile));
  const J = StockJudge;
  const signedPct2 = (v, d = 1) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${num(v, d)}%`);

  // ---- 趨勢紀律 ----
  let trendBody;
  if (!rule) {
    trendBody = '<p class="hint">趨勢紀律頁的資料（rule.json）載不到。</p>';
  } else {
    const row = rule.stocks[code] || null;
    const lv = J.trend.taiexLevel(rule.taiex && rule.taiex.c);
    // 加權指數湊不滿 60 天就判不了溫控：門派照判，但下面明講沒算溫控，不能當成「全數站上」
    const level = lv ? lv.level : 0;
    const say = (j) => `<b class="judge-tone judge-tone--${j.tone}">${esc(j.say)}</b>`;
    const verdicts = held.length
      ? held.map((p) => {
        const j = J.trend.judge(p, row, level);
        const school = J.trend.SCHOOLS[p.school];
        return `<li><span class="judge-who">${esc(school ? school.label : p.school)}（持股）</span>${say(j)}
          <span class="judge-detail">${esc(j.detail)}</span></li>`;
      }).join('')
      : ['short', 'mid'].map((school) => {
        const j = J.trend.judge({ code, school }, row, level);
        return `<li><span class="judge-who">若當${esc(J.trend.SCHOOLS[school].label)}</span>${say(j)}
          <span class="judge-detail">${esc(j.detail)}</span></li>`;
      }).join('');
    const lines = J.trend.lines(row).map((l) => (l.line === null
      ? `<span class="chip">${esc(l.label)} —</span>`
      // 接在中文字後面，數字前要空一格：「站上 10 日線」「跌破月線」
      : `<span class="chip"><em class="${trend(l.gap)}">${l.gap >= 0 ? '站上' : '跌破'}</em>${/^\d/.test(l.label) ? ' ' : ''}${esc(l.label)} ${signedPct2(l.gap, 1)}</span>`)).join('');
    trendBody = `<ul class="judge-list">${verdicts}</ul>
      ${lines ? `<p class="judge-chips">${lines}</p>` : ''}
      <p class="note">${lv ? `大盤溫控：<b>${esc(J.trend.LEVELS[level].title)}</b>（${esc(J.trend.LEVELS[level].act)}）。`
        : '大盤溫控：<b>判不了</b>（加權指數不滿 60 天），上面的判定<b>沒有算進溫控</b>——大盤若已跌破季線，短中線一律清空。'}
        ${held.length ? '' : '這一檔不在「我的持股」裡，上面是照短線、中線兩派各判一次；加進持股就照你選的門派判。'}
        資料日 ${esc(rule.date || '—')}。</p>`;
  }

  // ---- 價值紀律 ----
  const daily = bars.filter((r) => r.date <= state.date);
  const fh = J.value.fromHigh(daily, 60);
  // 這個數字跟著上面選的日期（K 線只到那一天），本益比卻是最新一天的，日期不同就把日期寫出來
  const fhDay = daily.length ? daily[daily.length - 1].date : null;
  const fhAt = fhDay && value && value.peAsof && fhDay !== value.peAsof ? `${fhDay} ` : '';
  const fhText = fh === null ? '' : `${fhAt}離 60 日高點 <b class="${trend(fh)}">${signedPct2(fh, 1)}</b>。`;
  let valueBody;
  if (!value) {
    valueBody = `<p class="hint">價值紀律的資料（value.json）載不到。</p>${fhText ? `<p class="note">${fhText}</p>` : ''}`;
  } else if (value.stocks[code]) {
    const s = value.stocks[code];
    const j = J.value.judge(s, value.rules);
    const b = s.peBand;
    let pe;
    if (j.pe === 'none') pe = '虧損或沒有本益比，不評價';
    else if (j.pe === 'over') pe = `本益比 ${num(s.pe, 1)} 倍，超過 ${value.rules.peMax} 倍：獲利接近零，不評價`;
    else if (j.pe === 'noband') pe = `本益比 ${num(s.pe, 1)} 倍，歷史不滿三年，不評價`;
    else {
      const at = J.value.bandPos(s);
      pe = `本益比 ${num(s.pe, 1)} 倍 ${lvChipOf(s.peLv)}，落在近 ${b.years} 年區間的
        ${at === null ? '—' : `${num(at, 0)}%`} 處（平均最低 ${num(b.lo, 1)}／平均 ${num(b.avg, 1)}／平均最高 ${num(b.hi, 1)}）`;
    }
    const note = j.note === 'digest' ? `<b class="val-digest">成長消化得掉：粗估明年 ${num(s.fwd, 1)} 倍</b>`
      : j.note === 'trap' ? '<b class="val-trap">營收衰退，便宜可能是陷阱</b>'
        : j.note === 'fwd' ? `粗估明年 ${num(s.fwd, 1)} 倍` : '';
    valueBody = `<p class="judge-line">${pe}</p>
      <p class="note">${note ? `${note}。` : ''}${fhText}${j.under ? '股價在 5% 殖利率價下面。' : ''}
        本益比 ${esc(value.peAsof || '—')}。</p>`;
  } else if (value.etfs && value.etfs[code]) {
    valueBody = `<p class="judge-line">ETF 不看本益比位階，價值紀律只看 KD 價差。</p>
      ${fhText ? `<p class="note">${fhText}</p>` : ''}`;
  } else {
    valueBody = `<p class="judge-line judge-muted">價值紀律不收這一檔（只收題材族群的成分股、金融股與原型 ETF）。</p>
      ${fhText ? `<p class="note">${fhText}</p>` : ''}`;
  }

  // ---- MK 七步 ----
  let mkBody;
  const v = gys && gys.s ? gys.s[code] : null;
  if (!gy || !gys) {
    mkBody = '<p class="hint">MK 頁的資料（gooaye.json、gooaye_stocks.json）載不到。</p>';
  } else if (!v) {
    mkBody = '<p class="judge-line judge-muted">MK 七步只收上市櫃普通股，這一檔沒有。</p>';
  } else {
    const res = J.mk.judge(v, gy.market);
    const t = J.mk.tally(res.steps);
    mkBody = `<details class="judge-mk">
      <summary><span class="judge-tally"><i class="gy-mark gy-mark--ok">✓</i>${t.ok}
        <i class="gy-mark gy-mark--no">✗</i>${t.no} <i class="gy-mark gy-mark--q">？</i>${t.q}</span>
        ${res.lists.map((k) => `<span class="gy-chip">${esc(J.mk.LIST_LABEL[k] || k)}</span>`).join('')}
        <span class="judge-more">展開七步</span></summary>
      <ol class="gy-steps">${res.steps.map((x) => `<li>${gyMark(x.ok)}<div><b>${x.q}</b><span>${x.a}</span></div></li>`).join('')}</ol>
    </details>
    <p class="note">「？」是資料回答不了、要自己想的。資料日 ${esc(gy.d || '—')}。</p>`;
  }

  const latest = [rule && rule.date, value && value.asof, gy && gy.d].filter(Boolean).sort().pop();
  return `<div class="judge-row"><h3>趨勢紀律 <a class="linky" href="rule.html">趨勢紀律頁 ↗</a></h3>${trendBody}</div>
    <div class="judge-row"><h3>價值紀律 <a class="linky" href="value.html?q=${esc(code)}">估值卡 ↗</a></h3>${valueBody}</div>
    <div class="judge-row"><h3>MK 七步 <a class="linky" href="gooaye.html?q=${esc(code)}">MK 頁 ↗</a></h3>${mkBody}</div>
    ${latest && latest !== state.date ? `<p class="note">判定一律用各頁最新一天（${esc(latest)}）的資料，
      不跟著上面選的日期回到 ${esc(state.date)}；只有「離 60 日高點」是用 K 線算到 ${esc(state.date)}。</p>` : ''}`;
}

/** 事件段：最近一年的除權息、處置、策略進出，新的在上面；還沒到的（除權息、明天處置）排最上面 */
function stockEventsCard(events, code, disposal) {
  const rows = events.items.slice();
  if (disposal && disposal.asof === state.date) {
    const next = (disposal.today || []).find((r) => r.c === code);
    // 年檔本來就收已公告、還沒開始的處置（loadStockEvents 往後多看一個月），那份有了就不再列一次
    const listed = next && events.items.some((e) => e.kind === 'disp' && e.date === next.from);
    if (next && !listed) {
      rows.push({ date: next.from, kind: 'disp', label: `第 ${next.k} 次處置 ${next.from}～${next.to}（約每 ${next.mins} 分鐘撮合，${state.date} 公告）` });
    }
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const LIMIT = 30;
  const KIND = { ex: '息', disp: '處', buy: '買', sell: '賣' };
  return `<section class="card" id="sec-events">
    <h2>事件 <small>近一年 · 新的在上面</small></h2>
    ${rows.length ? `<ol class="stock-events">${rows.slice(0, LIMIT).map((e) => `<li class="${e.date > state.date ? 'is-ahead' : ''}">
        <span class="stock-events__date">${esc(e.date)}</span>
        <span class="stock-events__kind stock-events__kind--${e.kind}">${KIND[e.kind] || '・'}</span>
        <span>${esc(e.label)}${e.date > state.date ? '（還沒到）' : ''}</span></li>`).join('')}</ol>
      ${rows.length > LIMIT ? `<p class="note">只列最近 ${LIMIT} 筆，更早的在 K 線上的記號。</p>` : ''}`
    : '<p class="hint">近一年沒有除權息、處置或策略進出的紀錄。</p>'}
    <p class="note">這幾件事也標在走勢的 K 線上（<b>息</b>、<b>處</b>、<b>買／賣</b>）。
      營收公布與財報、法說在<a class="linky" href="rev.html">營收與財報</a>頁。</p>
  </section>`;
}

async function renderStock(view, code) {
  if (!code) return renderStockPicker(view);
  bindStockPage();
  const paint = ++stockPaint;
  stockObservers.forEach((io) => io.disconnect());
  stockObservers = [];

  const [{ name, byDate }, todayPayload, instiSeries, revRaw, holderSeries, structCodes] = await Promise.all([
    seriesFor(code), loadDaily(state.date), loadInstiStock(code), loadRevStock(code),
    loadHolderStockIfListed(code), loadStructCodes().catch(() => null)]);
  const revenue = revRows(revRaw);
  // 沒進過成交值前 300 名的也照畫：K 線（全市場都有）、法人、營收；只有名次與成交值那幾塊沒有
  const ranked = byDate.size > 0;
  const displayName = ranked ? name : (state.names[code] || code);
  const structMeta = structCodes && structCodes.codes ? structCodes.codes[code] || null : null;

  const upTo = state.index.dates.indexOf(state.date) + 1;
  const labels = state.index.dates.slice(Math.max(0, upTo - state.span), upTo);
  const ranks = labels.map((d) => (byDate.has(d) ? byDate.get(d).rank : null));
  const values = labels.map((d) => (byDate.has(d) ? byDate.get(d).value : null));

  const appeared = ranks.filter((r) => r !== null);
  const inTop = appeared.filter((r) => r <= TOP).length;
  const best = appeared.length ? Math.min(...appeared) : null;
  const latest = byDate.get(state.date);
  const todayEntry = todayPayload.stocks.find((s) => s.code === code);
  const streak = streakLabel(todayEntry);
  const lt = ranked ? lifetimeStats(byDate) : null;
  const allDays = state.index.dates.length;

  // K 線：多抓幾個月當均線暖身，畫的時候再切回 labels 這一段
  const market = state.scope === 'all' ? todayEntry?.m ?? structMeta?.[1] ?? null : state.scope;
  // 事件抓近一年（頭部的徽章與事件段用），往後多看一個月是為了「還沒到的除權息」；
  // 檔案一年一份而且有快取，K 線上的記號之後再抓同一批不會重抓
  const eventsFrom = dateBack(250) || state.index.dates[0];
  const [series, events, disposal, strat] = await Promise.all([
    loadKlineAuto(code, market, monthBack(labels[0].slice(0, 7), KLINE_LEAD_MONTHS), state.date.slice(0, 7))
      .then((rows) => fillCandles(rows).filter((r) => r.date <= state.date)),
    loadStockEvents(code, eventsFrom, daysAhead(state.date, 30)),
    loadJudgeFile('disposal.json'),
    yearFile(`${DATA}/strategy.json`),
  ]);
  if (paint !== stockPaint) return;      // 載入期間又換了一檔或一天，交給後面那次畫
  const klineFrom = series.findIndex((r) => r.date >= labels[0]);
  const drawn = klineFrom < 0 ? 0 : series.length - klineFrom;
  const klineStart = Object.values(state.index.kline || {}).map((r) => r.from).sort()[0];

  // 法人：只留這一段期間、而且不晚於選定日期的那幾天
  const instiAll = instiStockRows(instiSeries, state.date);
  const insti = instiAll.filter((r) => r.date >= labels[0]);
  const legSum = (key) => insti.reduce((sum, r) => sum + r[key], 0);
  const instiTotals = { fo: legSum('fo'), tr: legSum('tr'), de: legSum('de') };
  const instiNet = instiTotals.fo + instiTotals.tr + instiTotals.de;
  // 買均用「最後 20 個有資料的交易日」，與買超頁的近 20 日那一欄同一個定義。
  // 它不受上面的期間 pill 影響 —— 20 日就是 20 日，跟著畫面縮放會變成另一個數字。
  const avgWin = 20;
  const avgPrice = instiAvgPrice(instiAll, 'fo', avgWin);
  const avgTail = instiAll.slice(-avgWin);
  const avgNet = avgTail.reduce((sum, r) => sum + r.lots.fo, 0);
  // 湊不滿 20 天的要標出來。少算幾天的均價看起來跟滿 20 天的一模一樣，
  // 而資料起點附近（本站法人資料才開始沒多久）大部分個股都湊不滿。
  const avgShort = avgTail.length < avgWin;
  const avgLabel = `外資 ${avgWin}${avgShort ? '−' : ''} 日${avgNet > 0 ? '買均' : '賣均'}`;
  // 選定那一天的土洋標記（門檻沿用法人頁那一組 pill，選過的會記住）
  const instiToday = instiAll.find((r) => r.date === state.date);
  const instiTag = instiToday ? instiTagOf(instiToday.fo, instiToday.tr, state.instiMin) : null;
  const avgDaysText = avgShort
    ? `這一檔只有 ${avgTail.length} 天有法人資料，所以是那 ${avgTail.length} 天的`
    : `最近 ${avgWin} 個有法人資料的交易日裡，`;

  // 頭部：收盤與漲跌取 K 線最後一根（全市場都有），名次與成交值取排行（只有進過榜的有）
  const bar = series.length && series[series.length - 1].date === state.date ? series[series.length - 1] : null;
  const prevBar = bar && series.length > 1 ? series[series.length - 2] : null;
  const close = todayEntry ? todayEntry.close : bar ? bar.c : null;
  const chgPct = todayEntry && todayEntry.changePct !== undefined ? todayEntry.changePct
    : bar && prevBar && prevBar.c ? (bar.c / prevBar.c - 1) * 100 : null;
  const chgAbs = bar && prevBar ? bar.c - prevBar.c : null;
  const held = loadRulePos().filter((p) => p.code === code);
  const badges = stockBadges({ code, date: state.date, events, disposal, strat, instiTag, revenue, bars: series, held });
  const marketTag = market ? MARKET_TAGS[market] || market : '';
  const industry = hasIndustry() ? industryOf(code) : structMeta ? structMeta[2] : '';
  const hasHolder = hasHolderSeries(holderSeries);
  const holder = hasHolder ? holderStockView(holderSeries) : null;
  const sections = STOCK_SECTIONS.filter((s) => s.id !== 'struct' || structMeta);
  const structDay = structMeta ? await loadStructDay(state.date) : null;
  if (paint !== stockPaint) return;
  const structRow = structDay && structDay.s[code];
  const structK = state.structK;
  const structNow = structRow ? structAt(structRow, structK) : null;

  // 同一檔重畫（按集保門檻、結構 k、換日期）時，判定段先算好直接放進去，高度才不會先塌再長回來
  let judgeHtml = null;
  if (stockJudgeLoaded) {
    judgeHtml = await stockJudgeHtml(code, series, held).catch(() => null);
    if (paint !== stockPaint) return;
  }
  // 展開過的「K 線怎麼讀」「各門檻一次看」「MK 七步」，重畫完照樣展開（同一檔才算，換檔就收起來）
  const reopen = $('#sec-head') && view.dataset.stock === code
    ? new Set([...view.querySelectorAll('details[open] > summary')].map((el) => el.textContent.trim())) : new Set();

  const watched = state.watch.has(code);
  view.dataset.stock = code;
  // 外面包一層 .stock-page：桌面版的兩欄格線（K 線｜判定與過去訊號）掛在它上面（style.css）
  view.innerHTML = `<div class="stock-page">
    ${stockAnchors(sections)}
    <section class="card stock-head" id="sec-head">
      <div class="stock-head__top">
        <h2>${esc(displayName)} <small>${esc(code)}${marketTag ? ` · ${esc(marketTag)}` : ''}${industry ? ` · ${esc(industry)}` : ''}</small></h2>
        <button class="pill ${watched ? 'active' : ''}" data-watch="${code}">${watched ? '★ 自選' : '☆ 自選'}</button>
      </div>
      <p class="stock-head__quote">
        <b class="stock-head__close">${close === null ? '—' : num(close, 2)}</b>
        ${chgPct === null ? '' : `<em class="${trend(chgPct)}">${chgAbs === null ? '' : `${chgAbs > 0 ? '+' : ''}${num(chgAbs, 2)} `}(${chgPct > 0 ? '+' : ''}${num(chgPct, 2)}%)</em>`}
        <span class="stock-head__meta">${latest ? `成交值 ${fmtOku(latest.value)} · 第 ${latest.rank} 名` : ranked ? '今天沒進前 300 名' : '沒進過成交值排行'} · ${esc(state.date)}</span>
      </p>
      ${badges.length ? `<p class="stock-badges">${badges.map(stockBadge).join('')}</p>` : ''}
      <p class="stock-links"><span>這檔在其他頁</span>
        <a class="linky" href="#/holders/${esc(code)}">集保大戶</a>
        ${structMeta ? `<a class="linky" href="#/structure/${esc(code)}">突破回踩</a>` : ''}
        <a class="linky" href="value.html?q=${esc(code)}">本益比估值</a>
        <a class="linky" href="gooaye.html?q=${esc(code)}">MK 七步</a>
        <a class="linky" href="rev.html">營收公布</a>
      </p>
    </section>
    <section class="card" id="sec-kline">
      <h2>走勢 <small id="kline-sub">${drawn ? `近 ${drawn} 個交易日` : '無資料'}</small></h2>
      ${drawn
        ? `<div class="kline-pills">${pills('span', SPANS, state.span)}${pills('klineperiod', KLINE_PERIODS, state.klinePeriod)}
           ${pills('klineind', KLINE_INDS, state.klineInd)}</div>
           <div class="chart-box tall kline kline--panes" id="c-kline"></div>
           <details class="stock-more"><summary>K 線怎麼讀</summary>
           <p class="note">紅漲綠跌，實體是開盤到收盤、影線是當日最高最低。
           三條均線由這張圖自己的收盤價現算，湊不滿天數的那幾天就不畫。
           可以拖曳、滾輪或兩指縮放，滑過去左上角會換成那一天的開高低收。
           K 線底部淡色的柱子是成交量（張）。
           K 線上的記號：<b>息</b> 除權息、<b>處</b> 處置開始（處置期間滑過去會標「處置中」）、
           <b>買／賣</b> 本站策略實際的進出場。下面那一格是三大法人買賣超合計（億，估算），
           三邊都不到 0.05 億的日子沒有柱子。
           上面的按鈕可以在最下面再加一格技術指標：MACD（12／26／9）與 RSI（14 日、扣掉除權息的跳空）
           跟「MACD」「RSI」兩個選股分頁同一套算法；KD 是 9／3／3。都要累積夠天數才開始畫。
           融資券那一格：融資餘額看右邊的刻度，融券與借券賣出差了一兩個量級，只畫形狀，數字看左上角；
           資料只有最近兩年，借券賣出 2024-10 起才有。
           週K／月K：一週（週一到週五）或一個月併成一根，開＝第一天開盤、收＝最後一天收盤、高低取期間極值、
           量與法人都是期間加總，融資券是期末餘額。週／月 K 不受上面的期間選單影響，一律載入能載的全部
           （K 線資料${klineStart ? `自 ${klineStart} 起` : '約兩年'}），先顯示最近 ${KLINE_PERIOD_VIEW.week} 週或
           ${KLINE_PERIOD_VIEW.month} 個月，往左拖可以看更早的。均線變成 5／20／60 週或 5／20／60 個月，
           指標的暖身也是以「根」計——月 K 只有二十幾根，MACD 與 RSI 湊不滿 60 根就不畫。
           價格沒有還原權值，除權息當天的跳空是真的跳空，不是資料錯。</p>
           ${avgPrice === null ? '' : `<p class="note">那條虛線是<b>${esc(avgLabel)}</b>
           ${num(avgPrice, 2)}：${avgDaysText}外資
           ${avgNet > 0 ? '買進' : '賣出'}的那幾天的股數加權收盤均價。
           <b>它不是外資的成本</b> —— 官方的個股資料只有股數，這裡的價一律是收盤價，
           真正的成交均價在盤中。它也不隨上面的期間選單改變，20 日就是 20 日。</p>`}</details>`
        : `<div class="controls">${pills('span', SPANS, state.span)}</div>
           <p class="hint">這一段期間沒有四價資料。K 線的資料${klineStart ? `自 ${klineStart} 起` : '尚未產生'}，
           較早的日子只有成交值排行。</p>`}
    </section>
    <section class="card stock-mini" id="sec-sigmini">
      <h2>過去訊號 <small>之後 20 日</small></h2>
      <div id="sigmini-body"><p class="hint">載入中…</p></div>
    </section>
    <section class="card stock-mini" id="sec-fo10">
      <h2>外資買賣超 <small>近 10 個交易日 · 億（估算）</small></h2>
      ${stockFo10Html(instiAll)}
    </section>
    <section class="card stock-mini" id="sec-key">
      <h2>今天的重點 <small>${esc(state.date)}</small></h2>
      ${stockKeyHtml(instiToday, series, state.date)}
    </section>
    <section class="card" id="sec-judge">
      <h2>規則判定 <small>三派各自怎麼看這一檔</small></h2>
      <div id="judge-body">${judgeHtml || '<p class="hint">載入中…</p>'}</div>
    </section>
    <details class="card stock-sigs" id="sec-sigs">
      <summary><h2>過去訊號 <small>這一檔出過哪些訊號、之後 20 日漲跌</small></h2></summary>
      <div id="sigs-body"><p class="hint">載入中…</p></div>
    </details>
    <div id="sec-chips" class="stock-sec">
    <section class="card">
      <h2>三大法人買賣超 <small>${insti.length
        ? `近 ${labels.length} 個交易日裡有 ${insti.length} 天` : '無資料'}</small>
        ${instiTagChip(instiTag)}</h2>
      ${instiTag ? `<p class="note">${esc(state.date)} 這一天是
        <b>${esc(INSTI_TAGS[instiTag].label)}</b>：${esc(INSTI_TAGS[instiTag].say)}，
        兩邊各自都達 ${state.instiMin} 億（門檻在法人買賣超的「土洋同買／對作」可以改）。</p>` : ''}
      ${insti.length ? `
      <div class="stat-grid">
        <div class="stat"><b class="${trend(instiTotals.fo)}">${signedOku(instiTotals.fo)}</b><span>外資區間累計</span></div>
        <div class="stat"><b class="${trend(instiTotals.tr)}">${signedOku(instiTotals.tr)}</b><span>投信區間累計</span></div>
        <div class="stat"><b class="${trend(instiTotals.de)}">${signedOku(instiTotals.de)}</b><span>自營區間累計</span></div>
        <div class="stat"><b class="${trend(instiNet)}">${signedOku(instiNet)}</b><span>三大法人合計</span></div>
        <div class="stat"><b>${avgPrice === null ? '—' : num(avgPrice, 2)}</b><span>${esc(avgLabel)}</span></div>
        <div class="stat"><b>${pair(insti.filter((r) => r.fo > 0).length, insti.filter((r) => r.fo < 0).length)}</b><span>外資買 / 賣 天數</span></div>
      </div>
      <div class="chart-box lwc" id="c-insti"></div>
      <p class="note">紅綠是買賣方向、三種顏色是三邊法人，零軸上下分開堆疊。
        金額是<b>估算</b>的：官方的個股資料只有股數，這裡一律是「買賣超股數 ×
        當日收盤價」。圖上只有三邊估算金額至少一邊達 0.05 億的那幾天，缺的日子是法人動的是零頭。
        融資券在上面走勢的指標格選「融資券」。</p>`
      : `<p class="hint">這一檔在本站的法人資料期間內沒有明顯的三大法人買賣
        （三邊的估算金額都不到 0.05 億的日子不會收）。<br>
        法人資料涵蓋 ${esc((state.index.instiFirst) || '較短的一段期間')}，比成交值排行短。</p>`}
    </section>
    ${holder ? `<section class="card">
      <h2>集保大戶 <small>集保資料日 ${esc(holder.last.d)}</small></h2>
      <div class="controls">${pills('holderlots', HOLDER_LOTS, state.holderLots)}</div>
      ${holder.statGrid}
      <p class="note">${holder.summary}</p>
      <div class="chart-box lwc" id="c-holder"></div>
      <details class="stock-more"><summary>各門檻一次看・股東人數・逐週明細</summary>
        ${holder.ladder}
        <div class="chart-box lwc" id="c-holder-people"></div>
        ${holder.weekly}
      </details>
      <p class="note">集保分的是帳戶不是實質股東，外資掛在保管銀行底下也算大戶；一週一次的存量快照，看不出誰買的。
        <a class="linky" href="#/holders/${esc(code)}">完整的集保頁（含說明）→</a></p>
    </section>` : `<section class="card"><h2>集保大戶</h2>
      <p class="hint">這一檔沒有集保資料（ETF 以外，下市或合併的代號也查不到）。</p></section>`}
    </div>
    <div id="sec-fund" class="stock-sec">
    ${revenueCard(revenue)}
    </div>
    ${structMeta ? `<section class="card" id="sec-struct">
      <h2>結構 <small>突破回踩 · 電子股</small></h2>
      <div class="stat-grid">${structBothStats(structRow)}
        <div class="stat"><b>${structNow ? STRUCT_TRENDS[structNow.trend] : '—'}</b><span>k=${structK} 樞紐趨勢</span></div>
      </div>
      <div class="controls">${pills('structk', STRUCT_KS, structK)}</div>
      ${drawn ? `<div class="chart-box tall kline" id="c-struct"></div>
        <p class="note">▲ 是樞紐高點、▼ 是樞紐低點，兩者都要等 ${structK} 個交易日後才確認得了，
          所以最右邊那 ${structK} 根一定還沒有標記。橘色虛線是目前這次${structNow && structNow.dir < 0 ? '破位' : '突破'}
          被${structNow && structNow.dir < 0 ? '跌破' : '踩過去'}的那個價位。
          <a class="linky" href="#/structure/${esc(code)}">突破回踩頁 →</a></p>`
        : '<p class="hint">這一段期間沒有四價資料，畫不出 K 線。</p>'}
    </section>` : ''}
    ${stockEventsCard(events, code, disposal)}
    <div id="sec-rank" class="stock-sec">
    <section class="card">
      <h2>成交值排行紀錄 <small>近 ${labels.length} 個交易日</small></h2>
      ${ranked ? `<div class="stat-grid">
        <div class="stat"><b>${latest ? latest.rank : '—'}</b><span>${state.date} 名次</span></div>
        <div class="stat"><b>${latest ? fmtOku(latest.value) : '—'}</b><span>成交值</span></div>
        <div class="stat"><b>${best ?? '—'}</b><span>區間最佳名次</span></div>
        <div class="stat"><b>${inTop}/${labels.length}</b><span>區間進榜天數</span></div>
        <div class="stat"><b>${streak ?? '—'}</b><span>連續進前 ${TOP}</span></div>
        <div class="stat"><b class="sm">${todayEntry?.since ?? '—'}</b><span>連續起算日</span></div>
      </div>
      ${todayEntry && todayEntry.since && todayEntry.since <= streakFloor()
        ? `<p class="note">這段連續進榜從本站算得到的第一天（${streakFloor()}）就開始了，實際天數可能更長。</p>`
        : ''}` : `<p class="note">這一檔在本站資料期間（${state.index.dates[0]} 起）沒有進過成交值前 ${TOP} 名，
        所以沒有名次與成交值的紀錄；K 線、法人、營收照常。</p>`}
    </section>
    ${ranked ? `<section class="card">
      <h2>全期間紀錄 <small>${state.index.dates[0]} 起 ${allDays} 個交易日</small></h2>
      <div class="stat-grid">
        <div class="stat"><b>${lt.totalDays}</b><span>進前 ${TOP} 天數</span></div>
        <div class="stat"><b>${num((lt.totalDays / allDays) * 100, 0)}%</b><span>佔全部交易日</span></div>
        <div class="stat"><b>${lt.spells || '—'}</b><span>進榜波段</span></div>
        <div class="stat"><b>${lt.best ? lt.best.rank : '—'}</b><span>歷史最佳名次</span></div>
        <div class="stat"><b>${lt.longest ? `${lt.longest.days}${lt.truncated ? '+' : ''}` : '—'}</b><span>最長連續天數</span></div>
        <div class="stat"><b class="sm">${lt.lastExit ?? '—'}</b><span>上次掉出榜</span></div>
      </div>
      <p class="note">
        ${lt.best ? `最佳名次出現在 ${lt.best.date}。` : ''}
        ${lt.longest ? `最長連續進榜 ${lt.longest.from} ~ ${lt.longest.to}。` : '本站資料期間內沒有進過前 200 名。'}
        ${lt.truncated ? '這段一路連到本站最早一天，實際天數可能更長。' : ''}
        ${lt.lastExit ? '' : lt.spells ? '從未掉出過前 200 名。' : ''}
      </p>
    </section>
    <section class="card">
      <h2>成交值排名走勢 <small>斷線＝當日未進前 300</small></h2>
      <div class="chart-box lwc" id="c-rank"></div>
    </section>
    <section class="card">
      <h2>成交值走勢 <small>億元</small></h2>
      <div class="chart-box lwc" id="c-value"></div>
    </section>` : ''}
    </div></div>`;
  if (reopen.size) {
    view.querySelectorAll('details > summary').forEach((el) => {
      if (reopen.has(el.textContent.trim())) el.parentElement.open = true;
    });
  }
  placeStockAnchors();

  // 過去訊號：點開才載全部 K 線（月檔有快取，畫週／月 K 時載過就不用再抓）
  const sigBox = $('#sec-sigs');
  // 過去訊號要全部 K 線：完整那段點開才載；桌面版右欄的精簡版一進來就載（同一份、只抓一次）
  let sigData = null;
  const loadSigData = () => {
    if (!sigData) {
      sigData = (async () => {
        const rows = fillCandles(await loadKlineAuto(code, market, '0000-01', state.date.slice(0, 7)))
          .filter((r) => r.date <= state.date && r.o);
        const [ex, stats] = await Promise.all([
          rows.length ? loadStockEvents(code, rows[0].date, rows[rows.length - 1].date) : { factors: {} },
          loadSignalStats()]);
        return { rows, factors: ex.factors || {}, stats };
      })();
    }
    return sigData;
  };
  const mini = $('#sigmini-body');
  if (mini && wide.matches) {
    loadSigData().then(({ rows, factors }) => {
      if (paint === stockPaint && mini.isConnected) mini.innerHTML = stockSignalsCompact(rows, factors, instiAll);
    }).catch((err) => { if (mini.isConnected) mini.innerHTML = `<p class="hint">${esc(err.message)}</p>`; });
  }
  if (sigBox) {
    const paintSigs = async () => {
      if (!sigBox.open || sigBox.dataset.done) return;
      sigBox.dataset.done = '1';
      const body = $('#sigs-body');
      try {
        const { rows, factors, stats } = await loadSigData();
        if (paint === stockPaint && body.isConnected) body.innerHTML = stockSignalsHtml(rows, factors, instiAll, stats);
      } catch (err) {
        if (body.isConnected) body.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
      }
    };
    sigBox.addEventListener('toggle', paintSigs);
    paintSigs();       // 重畫前是打開的（reopen 已經把它打開）就直接算
  }

  // 規則判定：捲到附近才載那幾份全市場檔（載過了上面已經放好，不用再等）
  if (!judgeHtml) {
    stockWhenNear($('#sec-judge'), async () => {
      const box = $('#judge-body');
      try {
        const html = await stockJudgeHtml(code, series, held);
        stockJudgeLoaded = true;
        if (paint === stockPaint && box.isConnected) box.innerHTML = html;
      } catch (err) {
        if (box.isConnected) box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
      }
    });
  }

  try {
    if (drawn) {
      const [LWC, klineEvents] = await Promise.all([loadKlineLib(),
        loadStockEvents(code, series[klineFrom].date, series[series.length - 1].date, series[0].date)]);
      const box = $('#c-kline');
      let handle = null;
      let drawnPeriod = null;
      // 週／月 K 要的是能載的全部（月檔有快取，切回來不會重抓），第一次切過去才載
      let whole = null;
      const loadWhole = async () => {
        if (!whole) {
          const rows = fillCandles(await loadKlineAuto(code, market, '0000-01', state.date.slice(0, 7)))
            .filter((r) => r.date <= state.date);
          const ev = rows.length
            ? await loadStockEvents(code, rows[0].date, rows[rows.length - 1].date) : klineEvents;
          whole = { rows, events: ev };
        }
        return whole;
      };
      // 換指標、換週期都只重畫這一張；換指標時拖曳縮放到哪裡就留在哪裡，換週期就回到預設的最近一段
      state.klineRedraw = async () => {
        const period = state.klinePeriod;
        const agg = period !== 'day';
        const src = agg ? await loadWhole() : { rows: series, events: klineEvents };
        const bars = agg ? aggregateKline(src.rows, period) : series;
        const margin = state.klineInd === 'margin' ? await loadMarginStock(code) : null;
        if (state.klinePeriod !== period) return;      // 載入期間又被切走了，交給後面那次畫
        const range = handle && drawnPeriod === period && handle.chart.timeScale().getVisibleLogicalRange();
        if (handle) {
          handle.destroy();
          state.charts = state.charts.filter((c) => c !== handle);
        }
        box.classList.toggle('kline--ind', state.klineInd !== 'none');
        handle = drawCandles(LWC, box, bars, agg ? 0 : klineFrom, [
          ...(avgPrice === null ? [] : [{ kind: 'level', price: avgPrice, label: avgLabel, color: INSTI_COLORS.fo }]),
          { kind: 'events', ...src.events },
          // 週／月 K 畫全部，法人也給全部（日 K 只給期間選單那一段）
          ...(insti.length || (agg && instiAll.length) ? [{ kind: 'insti', rows: agg ? instiAll : insti }] : []),
          { kind: 'ind', type: state.klineInd, factors: margin || src.events.factors },
        ], period);
        drawnPeriod = period;
        const sub = $('#kline-sub');
        if (sub) {
          sub.textContent = agg
            ? `${KLINE_PERIOD_UNIT[period]} K · 共 ${bars.length} 根（${bars[0].date} 起）`
            : `日 K · 近 ${drawn} 個交易日`;
        }
        const shown = KLINE_PERIOD_VIEW[period];
        if (range) handle.chart.timeScale().setVisibleLogicalRange(range);
        else if (shown && bars.length > shown) {
          handle.chart.timeScale().setVisibleLogicalRange({ from: bars.length - shown - 0.5, to: bars.length + 2.5 });
        }
      };
      await state.klineRedraw();
      // 結構那張是第二張 K 線，捲到才畫；它跟上面那張一樣進 state.charts，換頁時 destroyCharts() 一起收掉
      if (structMeta && $('#c-struct')) {
        stockWhenNear($('#c-struct'), () => {
          if (paint !== stockPaint) return;
          drawCandles(LWC, $('#c-struct'), series, klineFrom, structExtras(series, klineFrom, structK, structNow));
        });
      }
    }
    if (paint !== stockPaint) return;
    const LWC = await LWChart.load();
    if (insti.length) {
      drawStack(LWC, $('#c-insti'), insti.map((r) => r.date), [
        { label: '外資', data: insti.map((r) => Number(r.fo.toFixed(2))), color: INSTI_COLORS.fo },
        { label: '投信', data: insti.map((r) => Number(r.tr.toFixed(2))), color: INSTI_COLORS.tr },
        { label: '自營', data: insti.map((r) => Number(r.de.toFixed(2))), color: INSTI_COLORS.de },
      ], ' 億');
    }
    if (holder) holder.draw(LWC);
    if (revenue.length) drawRevenue(LWC, revenue);
    if (ranked) {
      drawLine(LWC, $('#c-rank'), labels, [{ data: ranks, color: LINE.rank, label: '名次' }], { reverse: true, digits: 0 });
      drawLine(LWC, $('#c-value'), labels, [{ data: values, color: LINE.top10, label: '成交值(億)' }]);
    }
  } catch (err) {
    document.querySelectorAll('.chart-box').forEach((box) => {
      box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
    });
  }
}
