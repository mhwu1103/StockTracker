'use strict';

const DATA = 'data';
const TOP = 200;                       // 排行榜與進出榜的門檻
const KEPT = 300;                      // daily/*.json 每天留幾名（twse.py 的 TOP_N）
// 圖表一律用 TradingView 的 Lightweight Charts：K 線見 drawCandles，其他日期軸的圖見 lwc.js（CDN 網址也在那裡）

// 圖表線色。圖表元件吃不到 CSS 變數，只能寫死；深淺色模式都看得清楚的中間色調。
const LINE = { rank: '#2f6fed', market: '#2f6fed', top200: '#7b61ff', top10: '#d92d20' };

// K 線：台股習慣紅漲綠跌，與 style.css 的 --up／--down 同一個調子。
const CANDLE = { up: '#d92d20', down: '#0d9145' };

// 疊在 K 線上的均線。日數與「均線」分頁的 MA_WINDOWS 是同一套定義，
// 但這裡是拿 K 線檔自己的收盤價現算的，不是讀 daily 裡那份（那份只有前 200 名有）。
const KLINE_MAS = [
  { win: 5, color: '#f79009' },
  { win: 20, color: '#2f6fed' },
  { win: 60, color: '#7b61ff' },
];

// 個股 K 線上的事件記號（loadStockEvents）。顏色避開紅綠，免得跟漲跌搞混
const KLINE_EVENTS = {
  ex: { position: 'aboveBar', shape: 'circle', color: '#6b7480', text: '息', size: 0.8 },
  disp: { position: 'aboveBar', shape: 'square', color: '#f79009', text: '處', size: 0.8 },
  buy: { position: 'belowBar', shape: 'arrowUp', color: '#2f6fed', text: '買', size: 0.8 },
  sell: { position: 'aboveBar', shape: 'arrowDown', color: '#2f6fed', text: '賣', size: 0.8 },
};

// 個股 K 線底下可選的技術指標。MACD 與 RSI 的參數、暖身天數跟 build_history.py 一致，
// 數字才會跟「MACD」「RSI」兩個選股分頁對得起來；KD 用台股慣用的 9／3／3。
const KLINE_INDS = [
  { value: 'none', label: '不加指標' },
  { value: 'macd', label: 'MACD' },
  { value: 'kd', label: 'KD' },
  { value: 'rsi', label: 'RSI' },
  { value: 'margin', label: '融資券' },
];
const KLINE_IND_KEY = 'stocktracker.klineind';
const IND_WARMUP = { macd: 60, kd: 20, rsi: 60, margin: 1 };
const IND_COLORS = { a: '#f79009', b: '#2f6fed', c: '#7b61ff' };

// 個股 K 線的週期。週 K 用 ISO 週（週一起算），月 K 用日曆月；一根的時間是那一段的第一個交易日。
// 週／月 K 一律載入能載的全部（K 線檔約兩年），預設只顯示最近 KLINE_PERIOD_VIEW 根，往左拖可以看更早的
const KLINE_PERIODS = [
  { value: 'day', label: '日K' },
  { value: 'week', label: '週K' },
  { value: 'month', label: '月K' },
];
const KLINE_PERIOD_KEY = 'stocktracker.klineperiod';
const KLINE_PERIOD_UNIT = { day: '日', week: '週', month: '月' };
const KLINE_PERIOD_VIEW = { week: 52, month: 36 };

// K 線要往前多抓幾個月當均線的暖身。60 日線約需三個月，湊不齊的那幾天就空著。
const KLINE_LEAD_MONTHS = 3;

// 這份 app.js 自己的版號，取自 index.html 的 <script src="app.js?v=N">。
// 「新資料配舊前端」的災情全靠這個數字才認得出來，所以錯誤訊息一定要帶上它。
const APP_VERSION = (() => {
  try {
    return new URL(document.currentScript.src).searchParams.get('v') || 'dev';
  } catch (err) {
    return 'dev';
  }
})();

const TAIPEI_OFFSET_MIN = 8 * 60;
// 最新資料距今超過這麼多個日曆日就提示。週五收盤後到週一盤中最多差 3 天，
// 取 4 是為了讓正常的週末不會誤報 —— 寧可晚一天提醒，也不要天天狼來了。
const STALE_DAYS = 4;

const SCOPES = [
  { value: 'all', label: '全部' },
  { value: 'twse', label: '上市' },
  { value: 'tpex', label: '上櫃' },
];
const SCOPE_KEY = 'stocktracker.scope';

const state = {
  index: null,
  scope: 'all',        // 排行範圍：all 全部／twse 上市／tpex 上櫃
  date: null,          // 目前選定的交易日
  baseline: 1,         // 比較基準：往前 N 個交易日
  span: 120,           // 個股走勢顯示的交易日數
  query: '',           // 排行榜搜尋字串
  industry: {},        // code -> 產業中文名（industry.json，抓不到時為空）
  names: {},           // code -> 名稱（industry.json 的 names，全市場；沒進過榜的個股頁靠它拿名稱）
  themes: [],          // 題材族群（themes.json，抓不到時為空陣列）
  themesUpdated: '',   // themes.json 的維護日期，族群頁要標出來
  usLink: [],          // 題材族群 -> 連動美股（us_link.json，抓不到時為空陣列）
  usUpdated: '',       // us_link.json 的維護日期
  usBench: [],         // 大盤層級的美股參考（TSM ADR、費半…），不屬於任何一族
  grouping: 'industry',// 族群頁的分類軸：industry 官方產業／theme 題材族群
  sectorSort: 'flow',  // 族群頁排序：flow 資金增減／shift 佔比位移／value 成交值
  sector: '',          // 排行榜的分類篩選；'' 代表全部
  sort: 'rank',        // 排行榜排序欄位
  floor: 0,            // 排行榜成交值門檻（億）
  watch: new Set(),    // 自選股代號
  gridSpan: 60,        // 「多圖」分頁每張小圖畫幾個交易日
  streakDays: 3,       // 「站穩」分頁要看的連續進榜天數
  burstLots: 20000,    // 「爆量」分頁的成交量門檻（張）
  burstHigh: 60,       // 「爆量」分頁要求量創幾日新高
  burstRed: 'red',     // 「爆量」分頁要不要只看收紅：red 只看收紅／any 不限漲跌
  maWindow: 5,         // 「均線」分頁看哪一條線：5／10／20／60 日
  maDays: 3,           // 「均線」分頁的「近 N 個交易日內穿越」
  maSide: 'up',        // 「均線」分頁：up 剛站上／down 剛跌破
  maStack: 'any',      // 「均線」分頁的四線篩選：any 不限／up 四線全上／down 四線全下
  maZone: 'any',       // 「均線」分頁的 MACD 篩選：any 不限／up 柱在零軸上／down 柱在零軸下
  macdSide: 'up',      // 「MACD」分頁：up 黃金交叉／down 死亡交叉
  macdWhen: '3',       // 「MACD」分頁的時點：近 N 日已交叉，或 d1 明天／d2 後天
  macdStack: 'any',    // 「MACD」分頁的四線篩選：沿用均線頁的 any／up／down
  rsiLine: '30',       // 「RSI」分頁看哪一條線：70／50／30
  rsiSide: 'down',     // 「RSI」分頁：up 往上穿／down 往下穿（說法跟著線走，見 rsiSides）
  rsiWhen: '3',        // 「RSI」分頁的時點：近 N 日已穿過，或 d1 明天
  rsiStack: 'any',     // 「RSI」分頁的四線篩選：沿用均線頁的 any／up／down
  // 「組合」分頁的條件。空字串＝不限；days 是穿越／交叉類條件共用的天數
  combo: { days: '3', vh: '', lots: '', bar: '', ma: '', stack: '', macd: '', zone: '', rsi: '', rsiv: '' },
  structK: 3,          // 「結構」分頁的樞紐敏感度：3 短波段、5 大波段
  klineInd: 'none',    // 個股 K 線底下的技術指標（KLINE_INDS），記在 localStorage
  klinePeriod: 'day',  // 個股 K 線的週期（KLINE_PERIODS：日／週／月），記在 localStorage
  klineRedraw: null,   // 個股頁換指標時只重畫 K 線那一張
  structDir: 'any',    // 「結構」分頁的方向篩選：any 不限、up 向上、down 向下
  structPhase: 1,      // 「結構」分頁選中的階段（STRUCT_PHASES 的索引）
  structDays: 5,       // 「結構」分頁的「近 N 個交易日內走進這個階段」，0 是不限
  structInd: '',       // 「結構」分頁的電子子產業篩選；'' 代表全部
  structure: null,     // Promise<structure/index.json>，進到結構頁才載
  structCodes: null,   // Promise<structure/codes.json>
  structDay: new Map(),// 交易日 -> Promise<structure/{日期}.json|null>
  holderLots: 400,     // 「大戶」分頁的大戶門檻（張），HOLDER_LOTS 的 value
  holderSpan: 'q1',    // 「大戶」分頁拿哪一段當基準（HOLDER_SPANS 的 value）
  instiMin: 0.5,       // 「法人」分頁的同買／同賣門檻（億），INSTI_MINS 的 value
  instiLeg: 'fo',      // 「買超」分頁看哪一邊法人（INSTI_LEGS 的 value），sum 是三邊相加
  instiWin: 'd',       // 「買超」分頁看哪一個期間（INSTI_WINS 的 value），d 是當日
  instiSort: 'oku',    // 「買超」分頁排序：oku 依金額／force 依力道（只有當日有力道）
  // 「雷達」分頁的八組條件。空字串＝不限；min 是 fo/tr/de 三條共用的金額門檻
  radar: { fo: '', tr: '', de: '', against: '', force: '', run: '', sum20: '', min: '0.5' },
  runDays: 3,          // 「連買」分頁的連續天數門檻，RUN_DAYS 的 value
  runOku: 0,           // 「連買」分頁的累計金額門檻（億），0 是不限
  insti: null,         // Promise<insti/index.json>，進到法人頁才載
  instiDay: new Map(), // 交易日 -> Promise<insti/daily/{日期}.json>
  instiChg: new Map(), // 交易日 -> Promise<insti/chg/{日期}.json>
  instiSum: new Map(), // 交易日 -> Promise<insti/sum/{日期}.json>
  instiBase: new Map(),// 交易日 -> Promise<insti/base/{日期}.json|null>
  instiStock: new Map(),// 代號 -> Promise<insti/stock/{代號}.json|null>
  instiRun: new Map(), // 交易日 -> Promise<insti/streak/{日期}.json>
  holders: null,       // Promise<holders/index.json>，進到大戶頁才載
  holderWeek: new Map(),// 集保資料日 -> Promise<holders/weekly/{日期}.json>
  holderStock: new Map(),// 代號 -> Promise<holders/stock/{代號}.json|null>
  quoteCat: 'all',     // 「報價」分頁的品類篩選；'all' 代表全部
  quoteSpan: 'm1',     // 「報價」分頁看哪一個期間的變化（QUOTE_SPANS 的 value）
  quoteChart: 365,     // 「報價」個別品項的圖表要顯示幾天；0 代表全部
  quotes: null,        // Promise<quotes/index.json>，進到報價頁才載
  quoteSeries: new Map(),// 品類 -> Promise<quotes/series/{cat}.json|null>
  entry: null,         // Promise<entry.json>，進到「後續」頁才載
  sectorFlow: null,    // Promise<sector_flow.json>，進到「動向」頁才載
  margin: null,        // Promise<[margin.json, taiex.json|null]>，進到「大盤」頁才載
  flowWho: '三大',     // 「動向」分頁看哪一方法人：三大／外資／投信
  flowGroup: 'industry', // 「動向」分頁的分類：industry 官方產業／theme 題材大類／sub 題材細項
  flowSpan: 20,        // 「動向」分頁回放幾個交易日
  flowPin: new Set(),  // 「動向」分頁釘選的族群（其他族會淡掉）；不記，換頁就清空
  flowHide: { industry: new Set(), theme: new Set(), sub: new Set() }, // 「動向」分頁藏起來的族群，三種分類各記各的
  period: 'w',         // 「週月」分頁看週還是月（PERIODS 的 value）
  daily: new Map(),    // date -> Promise<payload>
  history: new Map(),  // year -> Promise<payload>
  kline: new Map(),    // market/code/month -> Promise<payload|null>
  charts: [],
  csv: null,           // 目前畫面上那一份帶得走的資料（匯出鈕用）
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v, digits = 1) =>
  v === null || v === undefined ? '—' : v.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const fmtValue = (yuan) => `${num(yuan / 1e8)} 億`;   // 資料庫存的是元
const fmtOku = (oku) => `${num(oku)} 億`;             // history 存的已是億元
const trend = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

// --------------------------------------------------------------------------
// 快取救援
//
// data/index.json 一律 cache: 'reload' 抓最新的，外殼（app.js）卻可能被瀏覽器或
// Service Worker 留在舊版——舊 app.js 讀不懂新的 index.json，整頁就掛在「載入失敗」。
// index.html 的 ?v= 版號與 sw.js 的 no-cache 是預防；這裡是萬一還是撞上時的解法。
// --------------------------------------------------------------------------
const HEAL_KEY = 'stocktracker.healed';

/** 丟掉 Service Worker 與它的所有快取再重載。自選股在 localStorage，不動。 */
async function resetCaches() {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if (window.caches) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (err) {
    /* 清不乾淨也還是要重載，至少會再跟伺服器要一次 */
  }
  location.reload();
}

/**
 * 自動修一次就好。修完還是壞的話一定是別的原因，再重載下去就是無限迴圈。
 * 無痕模式讀不到 sessionStorage，那就不自動重載，讓使用者自己按按鈕。
 */
function autoHealOnce() {
  try {
    if (sessionStorage.getItem(HEAL_KEY)) return false;
    sessionStorage.setItem(HEAL_KEY, APP_VERSION);
  } catch (err) {
    return false;
  }
  resetCaches();
  return true;
}

/** 壞掉時的畫面：講清楚發生什麼事，並給一個真的能自救的按鈕。 */
function failBox(message, detail = '') {
  return `<p class="hint">${esc(message)}</p>
    ${detail ? `<p class="hint">${esc(detail)}</p>` : ''}
    <p class="hint"><button class="pill" id="reset-cache">清除快取並重新載入</button></p>`;
}

// 委派在 document 上：連 index.json 都還沒讀到時也要能按
document.addEventListener('click', (e) => {
  if (e.target.closest('#reset-cache')) resetCaches();
});

// --------------------------------------------------------------------------
// 資料存取
// --------------------------------------------------------------------------
function getJSON(path, opts) {
  return fetch(path, opts).then((res) => {
    if (!res.ok) throw new Error(`${path} (${res.status})`);
    return res.json();
  });
}

function loadDaily(date, scope = state.scope) {
  if (!date) return Promise.resolve(null);
  const key = `${scope}/${date}`;
  if (!state.daily.has(key)) state.daily.set(key, getJSON(`${DATA}/daily/${scope}/${date}.json`));
  return state.daily.get(key);
}

function loadHistory(year, scope = state.scope) {
  const key = `${scope}/${year}`;
  if (!state.history.has(key)) {
    // 某個範圍不一定每一年都有資料（例如上櫃是後來才開始收的），當成空的即可，
    // 個股頁那幾年就只是沒有點而已，不該整頁掛掉。
    state.history.set(key, getJSON(`${DATA}/history/${scope}/${year}.json`)
      .catch(() => ({ dates: [], stocks: {} })));
  }
  return state.history.get(key);
}

/**
 * 個股 K 線：一檔一個月一個檔（見 twse.py 的 kline_path）。
 * 那個月沒有檔（個股還沒上市、停牌整個月、回補還沒補到）就當成 null，
 * 不是錯誤——K 線本來就只畫得出有資料的那幾天。
 */
function loadKlineMonth(market, code, month) {
  const key = `${market}/${code}/${month}`;
  if (!state.kline.has(key)) {
    state.kline.set(key, getJSON(`${DATA}/kline/${market}/${code}/${month}.json`).catch(() => null));
  }
  return state.kline.get(key);
}

/** '2026-03' ~ '2026-08' -> ['2026-03', …, '2026-08']；起點晚於終點時回空陣列。 */
function monthsInRange(from, to) {
  const out = [];
  let [year, month] = from.split('-').map(Number);
  const [endYear, endMonth] = to.split('-').map(Number);
  while (year < endYear || (year === endYear && month <= endMonth)) {
    out.push(`${year}-${String(month).padStart(2, '0')}`);
    if ((month += 1) > 12) { month = 1; year += 1; }
  }
  return out;
}

/** '2026-03' 往前 2 個月 -> '2026-01' */
function monthBack(month, back) {
  const [year, index] = month.split('-').map(Number);
  const total = year * 12 + (index - 1) - back;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** 這個市場的 K 線涵蓋範圍（index.json 由 build_history.py 寫入）。 */
const klineRange = (market) => (state.index.kline || {})[market] || null;

/** 把數個月檔攤平成一條依日期排序的 [{ date, o, h, l, c }]。 */
async function loadKline(market, code, fromMonth, toMonth) {
  const range = klineRange(market);
  if (!range) return [];
  const from = fromMonth < range.from.slice(0, 7) ? range.from.slice(0, 7) : fromMonth;
  const to = toMonth > range.to.slice(0, 7) ? range.to.slice(0, 7) : toMonth;
  const files = await Promise.all(monthsInRange(from, to).map((m) => loadKlineMonth(market, code, m)));

  const rows = [];
  for (const file of files) {
    if (!file) continue;
    for (let i = 0; i < file.d.length; i += 1) {
      // 第五格是成交量（張），2026-12 才加，舊檔沒有
      const [o, h, l, c, v = null] = file.q[i];
      rows.push({ date: `${file.month}-${String(file.d[i]).padStart(2, '0')}`, o, h, l, c, v });
    }
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * K 線檔是依市場分的，但排行範圍可以是「全部」——那時只有當日在榜的個股帶得出
 * m 欄位。查不到就兩個市場都試一次，反正猜錯的那次就是一批 404，讀不到當沒有。
 */
async function loadKlineAuto(code, market, fromMonth, toMonth) {
  for (const m of market ? [market] : ['twse', 'tpex']) {
    const rows = await loadKline(m, code, fromMonth, toMonth);
    if (rows.length) return rows;
  }
  return [];
}

/**
 * 疊在個股 K 線上的事件：除權息、處置、策略的實際買賣。日期是事件本身的日期（處置是日曆日的
 * 起日），對到哪一根 K 由 drawCandles 處理。年檔各讀一次就記著，換股票不用重抓。
 *
 *   exright/<年>.json   {代號: [[除權息日, 參考價 ÷ 前收盤], ...]}
 *   disposal/<年>.json  [[公布日, 代號, 名稱, 處置起日, 處置迄日, 第幾次, 撮合間隔分鐘, 市場], ...]
 *   strategy.json       三套策略 live 的 trades（已出場）與 holdings（持有中）
 *
 * 處置的年檔以公布日分，年初那幾筆可能是前一年底公布的，所以往前多讀一年。
 */
const yearFile = (path) => {
  if (!yearFile.cache.has(path)) yearFile.cache.set(path, getJSON(path).catch(() => null));
  return yearFile.cache.get(path);
};
yearFile.cache = new Map();

const STRATEGY_NAMES = { a: '動能＋營收創高', b: '好財報＋開高', c: '處置期間' };

async function loadStockEvents(code, from, to, warmFrom = from) {
  const y0 = Number(warmFrom.slice(0, 4));
  // 年檔只讀到最新資料日那一年：往後看跨了年，明年那份還不存在，抓了只會 404
  const dates = state.index && state.index.dates;
  const lastYear = dates && dates.length ? Number(dates[dates.length - 1].slice(0, 4)) : Infinity;
  const y1 = Math.max(y0, Math.min(Number(to.slice(0, 4)), lastYear));
  const years = [];
  for (let y = y0; y <= y1; y += 1) years.push(y);
  const [ex, disp, strat] = await Promise.all([
    Promise.all(years.map((y) => yearFile(`${DATA}/exright/${y}.json`))),
    Promise.all([y0 - 1, ...years].map((y) => yearFile(`${DATA}/disposal/${y}.json`))),
    yearFile(`${DATA}/strategy.json`),
  ]);
  const items = [];
  const periods = [];
  const factors = {};          // 給 RSI 還原除權息用，含暖身那一段
  ex.forEach((file) => ((file && file[code]) || []).forEach(([date, f]) => {
    factors[date] = f;
    items.push({ date, kind: 'ex', label: `除權息：參考價比前收盤低 ${num((1 - f) * 100, 2)}%` });
  }));
  disp.forEach((file) => (file || []).forEach((r) => {
    if (r[1] !== code || r[4] < from || r[3] > to) return;
    const label = `第 ${r[5]} 次處置 ${r[3]}～${r[4]}（約每 ${r[6]} 分鐘撮合）`;
    items.push({ date: r[3], kind: 'disp', label });
    periods.push({ from: r[3], to: r[4], label: `處置中：${label}` });
  }));
  if (strat) {
    [['a', strat], ['b', strat.b], ['c', strat.c]].forEach(([key, st]) => {
      const live = st && st.live;
      if (!live) return;
      [...(live.trades || []), ...(live.holdings || [])].filter((t) => t.c === code).forEach((t) => {
        items.push({ date: t.ed, kind: 'buy', label: `策略「${STRATEGY_NAMES[key]}」買進` });
        if (t.xd) {
          items.push({ date: t.xd, kind: 'sell',
            label: `策略「${STRATEGY_NAMES[key]}」賣出${t.r === undefined ? '' : `，這筆 ${signedPct(t.r)}`}` });
        }
      });
    });
  }
  return { items: items.filter((e) => e.date >= from && e.date <= to), periods, factors };
}

/** 目前範圍的每日成交值序列（index.json 裡三種範圍各存一份）*/
function scopeSeries() {
  const scopes = state.index.scopes || {};
  return scopes[state.scope] || null;
}

/** 該範圍在這一天有沒有資料。缺資料時序列裡是 null。 */
function hasScopeData(date) {
  const ser = scopeSeries();
  if (!ser) return false;
  const i = state.index.dates.indexOf(date);
  return i >= 0 && ser.marketValues[i] !== null;
}

const scopeLabel = () => (SCOPES.find((s) => s.value === state.scope) || SCOPES[0]).label;

/**
 * 以台北時區計算某個交易日距今幾個日曆日。
 * 資料是收盤資料，比到「日」就夠，不必管時分秒。
 */
function daysSinceTaipei(dateIso) {
  const now = new Date();
  const taipei = new Date(now.getTime() + (now.getTimezoneOffset() + TAIPEI_OFFSET_MIN) * 60000);
  const today = Date.UTC(taipei.getFullYear(), taipei.getMonth(), taipei.getDate());
  const [y, m, d] = dateIso.split('-').map(Number);
  return Math.round((today - Date.UTC(y, m - 1, d)) / 86400000);
}

/** 由目前日期往前推 n 個交易日，超出範圍回傳 null */
function dateBack(n, from = state.date) {
  const i = state.index.dates.indexOf(from);
  return i - n >= 0 ? state.index.dates[i - n] : null;
}

// --------------------------------------------------------------------------
// 自選股（只存在這台裝置的瀏覽器裡，不會上傳，也不會跟 Telegram 推播同步）
// --------------------------------------------------------------------------
const WATCH_KEY = 'stocktracker.watch';

function loadWatch() {
  try {
    const raw = JSON.parse(localStorage.getItem(WATCH_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw : []);
  } catch (err) {
    return new Set();   // 無痕模式或被擋掉時就當作沒有自選
  }
}

function toggleWatch(code) {
  if (state.watch.has(code)) state.watch.delete(code);
  else state.watch.add(code);
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify([...state.watch]));
  } catch (err) {
    /* 存不進去也不影響這次瀏覽 */
  }
}

/**
 * 代號 -> 產業。industry.json 只涵蓋上市「公司」，所以要補三條規則。
 * 這幾條規則與 scripts/fetch_industry.py 的說明一致，改動時兩邊要一起看。
 */
const ETF_LABEL = 'ETF';
const OTHER_LABEL = '其他';

function industryOf(code) {
  const map = state.industry;
  if (map[code]) return map[code];
  if (code.startsWith('00')) return ETF_LABEL;             // ETF／ETN 不在公司清單裡
  const parent = code.replace(/[A-Z]+$/, '');              // 特別股沿用母公司的分類
  if (map[parent]) return map[parent];
  return OTHER_LABEL;
}

/** 把一份股票清單依官方產業彙總成 [{ name, count, value, codes }]，成交值由大到小。 */
function bySector(stocks) {
  const acc = new Map();
  for (const s of stocks) {
    const name = industryOf(s.code);
    const cur = acc.get(name) || { name, count: 0, value: 0, codes: [] };
    cur.count += 1;
    cur.value += s.value;
    cur.codes.push(s.code);
    acc.set(name, cur);
  }
  return [...acc.values()].sort((a, b) => b.value - a.value);
}

/**
 * 題材族群（themes.json）。與官方產業別並存而不是取代它：官方分類一檔只有一類、
 * 跟著證交所自動更新、永遠不會漏掉任何一檔；題材族群是人工維護的供應鏈視角，
 * 貼近盤面語言，但一檔可以同時屬於多個族群，也會有名單還沒補到的股票。
 */
const UNGROUPED_LABEL = '未分類';
const ETF_GROUP_LABEL = 'ETF · 指數商品';

const hasThemes = () => state.themes.length > 0;

/** 某個題材族群（或其中一個子族群）的成分代號。 */
function themeCodes(groupName, subName) {
  const group = state.themes.find((g) => g.name === groupName);
  if (!group) return new Set();
  const subs = subName ? group.subs.filter((s) => s.name === subName) : group.subs;
  return new Set(subs.flatMap((s) => s.codes));
}

/**
 * 依題材族群彙總成 [{ name, count, value, subs?, codes? }]，成交值由大到小。
 * 名單外的個股歸「未分類」並固定排在最後；ETF 依 industryOf() 自動成一族，
 * 這樣新掛牌的 ETF 不必手動補進 themes.json。
 */
function byTheme(stocks) {
  const pool = new Map(stocks.map((s) => [s.code, s]));
  const sum = (codes) => codes.reduce((n, c) => n + pool.get(c).value, 0);
  const taken = new Set();
  const groups = [];

  for (const group of state.themes) {
    const members = new Set();   // 同一檔同時列在兩個子族群時只算一次
    const subs = [];
    for (const sub of group.subs) {
      const codes = sub.codes.filter((c) => pool.has(c));
      if (!codes.length) continue;
      subs.push({ name: sub.name, codes, value: sum(codes) });
      codes.forEach((c) => { members.add(c); taken.add(c); });
    }
    if (!members.size) continue;
    groups.push({
      name: group.name,
      count: members.size,
      codes: [...members],      // 加權漲跌幅要用；同一檔列在兩個子族群時只算一次
      value: sum([...members]),
      subs: subs.sort((a, b) => b.value - a.value),
    });
  }

  const bucket = (name, list) => {
    if (!list.length) return;
    const codes = list.map((s) => s.code);
    groups.push({ name, count: codes.length, value: sum(codes), codes });
  };
  const left = stocks.filter((s) => !taken.has(s.code));
  bucket(ETF_GROUP_LABEL, left.filter((s) => industryOf(s.code) === ETF_LABEL));
  bucket(UNGROUPED_LABEL, left.filter((s) => industryOf(s.code) !== ETF_LABEL));

  return groups.sort((a, b) => {
    if (a.name === UNGROUPED_LABEL) return 1;      // 未分類是名單的缺口，不是族群
    if (b.name === UNGROUPED_LABEL) return -1;
    return b.value - a.value;
  });
}

/**
 * 連動美股（us_link.json）。與 themes.json 是兩份各自維護的檔案，靠**族群名稱**接起來：
 * 名字對不上就當作沒有對照，寧可少一行也不要在族群頁上掛掉。
 *
 * 強度只有三級，寫成星號是為了讓一眼掃得過去；意思寫在 title 裡，滑過去才看得到：
 *   ★★★ 同一條供應鏈——客戶的財報或資本支出直接決定訂單
 *   ★★☆ 景氣或報價同步——同一個循環，中間隔著報價與匯率
 *   ★☆☆ 題材情緒連動——跳空之後常收斂，不宜追價
 */
const US_STARS = { 3: '★★★', 2: '★★☆', 1: '★☆☆' };
const US_MEANS = {
  3: '同一條供應鏈：客戶的財報或資本支出直接決定訂單',
  2: '景氣或報價同步：同一個循環，中間隔著報價與匯率',
  1: '題材情緒連動：跳空之後常收斂，不宜追價',
};

const hasUsLink = () => state.usLink.length > 0;

/** 某個族群（或其中一個子族群）的連動美股；查不到回空陣列。 */
function usLinkOf(groupName, subName) {
  const group = state.usLink.find((g) => g.name === groupName);
  if (!group) return [];
  if (!subName) return group.us || [];
  return (group.subs || []).find((s) => s.name === subName)?.us || [];
}

/** 該族群為什麼跟著美股動——一句話，只有大族群有。 */
const usWhyOf = (groupName) => state.usLink.find((g) => g.name === groupName)?.why || '';

/** 子族群列到與大族群一模一樣的美股時，那一行是多餘的（記憶體整族就是同一批）。 */
const sameUs = (a, b) => a.length === b.length && a.every((u, i) => u.t === b[i].t);

/** 一行連動美股。list 空的就回空字串，讓呼叫端不必先判斷。 */
function usLine(list, why = '') {
  if (!list.length) return '';
  // 標籤裡不能有換行縮排：那會在代號前面留一個空白，靠左的邊距就對不齊
  const tags = list.map((u) => `<span class="ustag" title="${esc(US_MEANS[u.s] || '')}"`
    + `><b>${esc(u.t)}</b>${esc(u.n)}<em>${US_STARS[u.s] || ''}</em></span>`).join('');
  return `<p class="uslink">${tags}${why ? `<span class="uslink__why">${esc(why)}</span>` : ''}</p>`;
}

function rankMap(payload) {
  const map = new Map();
  if (payload) for (const s of payload.stocks) map.set(s.code, s);
  return map;
}

// --------------------------------------------------------------------------
// 共用畫面元件
// --------------------------------------------------------------------------
function deltaBadge(cur, prev) {
  if (prev === undefined || prev === null) return '<span class="delta badge-new">NEW</span>';
  const d = prev - cur;
  if (d === 0) return '<span class="delta flat">—</span>';
  return `<span class="delta ${trend(d)}">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>`;
}

/**
 * 連續進前 200 名的天數；若連到資料起點則以 + 表示實際可能更長。
 * withDate 為真時一併標出這段連續進榜是從哪一天開始的。
 */
/**
 * 連續進榜天數從哪一天算得到。build_history.py 不再重寫舊日子、天數從定案的檔接著算，
 * 所以這一天可能早於現存的第一天（index.json 的 streakFrom）；舊的 index.json 沒有就退回第一天。
 */
function streakFloor() {
  return state.index.streakFrom || state.index.dates[0];
}

function streakLabel(stock, withDate = false) {
  if (!stock || !stock.streak) return null;
  const truncated = stock.since <= streakFloor();
  const days = `連 ${stock.streak}${truncated ? '+' : ''} 天`;
  return withDate ? `${stock.since} 起 · ${days}` : days;
}

// 只有「全部」範圍的資料才帶 m 欄位，因為只有那時候才需要分辨是哪個市場
const MARKET_TAGS = { twse: '上市', tpex: '上櫃' };

const hasIndustry = () => Object.keys(state.industry).length > 0;

function stockRow(stock, base, tag) {
  const prev = base ? base.rank : null;
  const pct = stock.changePct;
  const pctText = pct === null || pct === undefined ? '' : `<em class="${trend(pct)}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</em>`;
  const streak = streakLabel(stock, true);
  return `<a class="row" href="#/stock/${stock.code}">
    <div class="rank"><span class="no">${stock.rank}</span>${deltaBadge(stock.rank, prev)}</div>
    <div class="ident"><span class="name">${state.watch.has(stock.code) ? '<span class="star">★</span>' : ''}${esc(stock.name)}</span>
      <span class="code">${stock.code}${stock.m ? ` · ${esc(MARKET_TAGS[stock.m])}` : ''}${hasIndustry() ? ` · ${esc(industryOf(stock.code))}` : ''}</span>
      ${streak ? `<span class="streak">${streak}</span>` : ''}${instiTagChip(tag)}</div>
    <div class="figures"><span class="value">${fmtValue(stock.value)}</span>
      <span class="price">${stock.close === null ? '' : num(stock.close, 2)} ${pctText}</span></div>
  </a>`;
}

/* --------------------------------------------------------------------------
 * 桌面版的清單：同一批資料攤成多欄
 *
 * 手機一列是「名次｜名稱｜數字」三格，代號、產業、連續天數靠換行擠進第二格。寬螢幕
 * 照搬這個形狀，只是把同樣三格扯開到 1160px，中間一大片空白——而清單在寬螢幕上真正
 * 該換的東西是**欄**：每一段自己一欄，兩百列才能上下對齊比較。
 *
 * 外資與投信那兩欄不需要多抓任何資料：排行頁本來就載了法人的每日檔（43 KB，與法人頁
 * 共用快取），只是以前把它縮成一個「土洋同買」的徽章。桌面有欄位可以放數字，就別只
 * 給形容詞。
 *
 * **不用 <table>**：一列必須是 <a>。ctrl／中鍵開新分頁在桌面上比手機重要得多，而
 * <table> 裡放連結就得整列委派 JS 導覽，那會把「在新分頁開啟」一起弄丟。CSS grid
 * 給得起欄位對齊，不需要 table。
 *
 * 欄寬只寫在 --cols 一處，表頭與每一列共用同一個值，不可能對不起來。
 * -------------------------------------------------------------------------- */

/**
 * 斷點與 style.css 的桌面層是同一個 1024px。
 * 兩邊一錯開就是「版面已經換了、內容還是手機版」，所以 .github/workflows/check.yml
 * 有一步在對這個字串。
 */
const WIDE_MQ = '(min-width: 1024px)';
const wide = window.matchMedia(WIDE_MQ);

/** 一格數字：沒有值時給破折號，不要留白（留白看起來像壞掉）。 */
const cellNum = (v, digits = 2) => (v === null || v === undefined ? '—' : num(v, digits));

/** 一欄：表頭的字、欄寬（進 grid-template-columns）、對齊用的 class、一格的內容。 */
const col = (label, w, cls, cell) => ({ label, w, cls, cell });

/**
 * 欄寬表。
 *
 * 一律寫成 `minmax(讀得懂的最小值, 好看的寬度)` 而不是一個定值：視窗剛好 1024px 時，
 * 扣掉 216px 的側欄與左右留白，內容窗格只剩 760px 左右，欄寬全寫死的話欄數多的那幾頁
 * 會被 .card 的 overflow 裁掉右邊——**最後一欄整欄不見，而畫面看起來沒有壞**。
 *
 * 下限集中在這裡而不是散在各頁，是因為下限要按**內容的實際寬度**定，而同一種內容
 * （一個億元金額、一個日期）在哪一頁都一樣寬。文字欄的下限可以很小（省略號會接手），
 * 數字欄不行 —— 數字截一半會被讀成另一個數字，下限就是那個數字本身的寬度。
 */
const W = {
  seq: '3rem',                      // 「#」：這一張榜裡的第幾名
  rank: '4.4rem',                   // 名次 ＋ 升降徽章
  back: 'minmax(3rem, 4.6rem)',     // 接在最後當參考的成交值名次
  name: 'minmax(6rem, 1.4fr)',
  title: 'minmax(7rem, 1.6fr)',     // 報價的品項名，比股票名長得多
  ind: 'minmax(3.5rem, 0.8fr)',
  text: 'minmax(4rem, 0.9fr)',      // 來源表、單位這種截得掉的字
  kind: 'minmax(3.6rem, 5rem)',
  oku: 'minmax(3.6rem, 6rem)',      // 「+169 億」
  lots: 'minmax(4.8rem, 6.6rem)',   // 「+32,233 張」
  val: 'minmax(4.4rem, 6.6rem)',    // 「1,140 億」
  price: 'minmax(3.9rem, 5.2rem)',  // 「4,710.00」
  pct: 'minmax(3.6rem, 5rem)',      // 「+10.00%」
  pp: 'minmax(4.2rem, 5.8rem)',     // 「-22.90pp」
  share: 'minmax(3.8rem, 5.6rem)',  // 「47.4%」：表頭「佔成交值」比內容還長
  force: 'minmax(2.8rem, 4.8rem)',  // 「5.3 倍」
  days: 'minmax(3.8rem, 5.4rem)',   // 「18/22 天」
  date: 'minmax(5rem, 6.4rem)',     // 「2026-09-18」
  note: 'minmax(4.4rem, 6.8rem)',   // 「今天剛站上」這種一句話的狀態
  heads: 'minmax(4.6rem, 6.4rem)',  // 「1,042 戶」「100.3 萬人」
  chips: 'minmax(7rem, 9rem)',      // 四條均線的標記
  chipsMacd: 'minmax(8.4rem, 10.5rem)',
  spark: '68px',
};

/**
 * 第二層斷點。只在 JS 裡，CSS 沒有對應的一層，所以不像 1024 那樣有兩邊同步的問題。
 *
 * 1024–1280 這一段的內容窗格只有 700–950px，欄數最多的那幾頁（雷達十二欄、大戶與
 * 連買十一欄）塞不下。塞不下的後果不是擠成一團，是 .card 的 overflow 把最右邊那幾欄
 * **整欄裁掉**，而畫面看起來還是好好的 —— 跟斷點對不上那個坑是同一種：看不出來。
 *
 * 所以標了 optional() 的欄在這一段不出。標的是**上下文欄**（產業、佔成交值這種幫忙
 * 理解的），不是這一頁篩選與排序看的那幾欄 —— 後者砍掉，讀者就沒辦法核對「這幾檔
 * 憑什麼在這裡」，那才是清單真正在回答的問題。
 */
const ROOMY_MQ = '(min-width: 1280px)';
const roomy = window.matchMedia(ROOMY_MQ);

/** 標一欄「窄桌面時可以不出」。 */
const optional = (c) => ({ ...c, opt: true });

/** 名稱格：★、名稱，代號與市場接在後面用小字。全站的清單共用同一個形狀。 */
const wideName = (code, name, market) =>
  `${state.watch.has(code) ? '<span class="star">★</span>' : ''}${esc(name)}`
  + `<i>${code}${market ? ` · ${esc(MARKET_TAGS[market] || market)}` : ''}</i>`;

/** 漲跌% 格。 */
const widePct = (pct) => (pct === null || pct === undefined ? '—'
  : `<em class="${trend(pct)}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</em>`);

/** 帶紅綠的億元格。 */
const wideOku = (v) => (v === null || v === undefined ? '—'
  : `<em class="${trend(v)}">${signedOku(v)}</em>`);

/** 力道格。法人的三張榜共用。 */
const wideForce = (force) => (force === null || force === undefined ? '—'
  : `${num(force, force < 10 ? 1 : 0)} 倍`);

/** 這一批在當日成交值裡佔多少。買賣超的金額不套一個分母就沒有大小可言。 */
const wideShare = (oku, stock) => (stock && stock.value
  ? `${num((Math.abs(oku) * 1e8 / stock.value) * 100, 1)}%` : '—');

/**
 * 產業欄。沒有產業對照就整欄不要出，所以呼叫端都包在 hasIndustry() 裡。
 * drop 為真時窄桌面也不出 —— 欄數已經爆掉的那幾頁才這樣標，見 optional()。
 */
const colIndustry = (codeOf, drop = false) => {
  const c = col('產業', W.ind, 'w-ind', (it) => esc(industryOf(codeOf(it))));
  return drop ? optional(c) : c;
};

/** 序號欄：這一張榜裡的第幾名，跟成交值名次是兩件事。 */
const colSeq = col('#', W.seq, 'w-rank', (it, i) => i + 1);

const WIDE_COLS = {
  rank: { label: '名次', w: W.rank, cls: 'w-rank',
    cell: (it) => `<b>${it.s.rank}</b>${deltaBadge(it.s.rank, it.base ? it.base.rank : null)}` },

  name: { label: '名稱', w: W.name, cls: 'w-name',
    cell: (it) => `${state.watch.has(it.s.code) ? '<span class="star">★</span>' : ''}`
      + `${esc(it.s.name)}<i>${it.s.code}${it.s.m ? ` · ${esc(MARKET_TAGS[it.s.m])}` : ''}</i>` },

  industry: { label: '產業', w: W.ind, cls: 'w-ind',
    cell: (it) => esc(industryOf(it.s.code)) },

  value: { label: '成交值', w: W.val, cls: 'w-num w-val',
    cell: (it) => fmtValue(it.s.value) },

  close: { label: '收盤', w: W.price, cls: 'w-num',
    cell: (it) => cellNum(it.s.close) },

  chg: { label: '漲跌%', w: W.pct, cls: 'w-num',
    cell: (it) => (it.s.changePct === null || it.s.changePct === undefined ? '—'
      : `<em class="${trend(it.s.changePct)}">${it.s.changePct > 0 ? '+' : ''}${it.s.changePct.toFixed(2)}%</em>`) },

  fo: { label: '外資', w: W.oku, cls: 'w-num',
    cell: (it) => (it.insti ? `<em class="${trend(it.insti.fo)}">${signedOku(it.insti.fo)}</em>` : '—') },

  tr: { label: '投信', w: W.oku, cls: 'w-num',
    cell: (it) => (it.insti ? `<em class="${trend(it.insti.tr)}">${signedOku(it.insti.tr)}</em>` : '—') },

  streak: { label: '連續進榜', w: W.note, cls: 'w-num w-streak',
    cell: (it) => (streakLabel(it.s) || '—') },
};

/**
 * 哪幾欄要出現，由這批資料自己決定：沒有產業對照就不要空一欄，沒帶法人資料的頁面
 * （站穩、異動、族群）也不該畫兩欄破折號。
 */
function wideColumns(items) {
  const cols = [WIDE_COLS.rank, WIDE_COLS.name];
  if (hasIndustry()) cols.push(WIDE_COLS.industry);
  cols.push(WIDE_COLS.value, WIDE_COLS.close, WIDE_COLS.chg);
  if (items.some((it) => it.insti)) cols.push(WIDE_COLS.fo, WIDE_COLS.tr);
  if (items.some((it) => it.s && it.s.streak)) cols.push(WIDE_COLS.streak);
  return cols;
}

/**
 * 表頭 + 每一列。欄寬只寫在 --cols 一處，表頭與列吃同一個值，不可能對不起來。
 * href 決定一列連到哪裡——一列必須是 <a>，理由見上面那段。
 */
function wideTable(items, cols, href) {
  const tpl = cols.map((c) => c.w).join(' ');
  const head = `<div class="thead">${cols
    .map((c) => `<span class="${c.cls}">${esc(c.label)}</span>`).join('')}</div>`;
  const rows = items.map((it, i) => `<a class="row row--wide" href="${href(it, i)}">${cols
    .map((c) => `<span class="${c.cls}">${c.cell(it, i)}</span>`).join('')}</a>`).join('');
  return `<div class="wide-table" style="--cols:${tpl}">${head}${rows}</div>`;
}

/**
 * 一份清單的 HTML。桌面給多欄表格、手機給原本那種列——手機那條路徑一個位元組都沒
 * 動，寬螢幕的新版面不該有機會影響每天在用的那一個。
 *
 * mobile(it, i) 畫手機的一列；desktop(items) 回 { cols, href }，只有寬螢幕才會被
 * 呼叫。它拿得到**整批**而不是一個一個問，因為「要不要出這一欄」是整批的問題：
 * 沒有產業對照就不該空一欄，這一批都沒有力道就不該畫一整欄破折號。
 *
 * 全站的清單都從這裡出去。頁面自己寫的那些列樣板留著當手機版，桌面的欄位另外宣告
 * ——同一份資料換一個形狀，不是兩份資料。
 */
function listOf(items, mobile, desktop) {
  if (!wide.matches) return items.map(mobile).join('');
  const { cols, href } = desktop(items);
  return wideTable(items, cols.filter((c) => roomy.matches || !c.opt), href);
}

/**
 * 一份股票清單的 HTML。items 是 [{ s, base, tag, insti }]：s 必要，其餘看該頁有沒有
 * 那份資料。
 */
function stockList(items) {
  const rows = items.filter((it) => it.s);
  return listOf(rows,
    (it) => stockRow(it.s, it.base, it.tag),
    (list) => ({ cols: wideColumns(list), href: (it) => `#/stock/${it.s.code}` }));
}

function listCard(title, subtitle, rows, emptyText = '無') {
  // rows 可以是畫好的 HTML（stockList 給的）或一陣列的列。桌面版的表格是一整塊
  // （表頭 + 兩百列），拆不回陣列，所以這裡兩種都收。
  const body = typeof rows === 'string' ? rows : (rows.length ? rows.join('') : '');
  return `<section class="card">
    <h2>${esc(title)} ${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</h2>
    ${body || `<p class="hint">${esc(emptyText)}</p>`}
  </section>`;
}

// --------------------------------------------------------------------------
// 一句話
//
// 這一頁只帶一句話走的話，該是哪一句。句子裡的每個數字都取自這一頁當下真正
// 算出來的東西，篩選條件換了句子就跟著換——寫死的結論換一天就會說謊。
//
// 卡片放在內容的最上面，當導讀用：先講結論，再讓圖表與清單去印證它。
// 四個分頁共用同一個外形：標題、一句話、四格重點數字、一段註解。只有一句話而沒有
// 數字的版本看起來就是一段孤零零的字；數字沒有句子又回到「自己去讀」——兩個要一起給。
//
// 只有這幾個分頁有：排行（合計與集中度不在畫面上）、大盤（今天對比期間平均）、
// 族群（改用佔比位移挑，跟預設排序看到的不同）、流向（把兩張抽象的圖翻成人話）、
// 報價（把上游報價翻成「哪一族的成本在漲」）、後續（數字本身看不出「這等於沒有
// 預測力」，而那正是那一頁最該先講的一句）。
// 其他分頁上面本來就有統計格、下面的清單也已經排好序，再寫一句只是把畫面唸一遍——
// 一半的一句話在複述，讀者就會學會跳過這張卡，連真的有話說的那幾張一起跳過。
// --------------------------------------------------------------------------
function takeaway(sentence, sub, stats = [], note = '') {
  const cells = stats
    .map((s) => `<div class="stat"><b class="${s.cls || ''}">${s.b}</b><span>${s.span}</span></div>`)
    .join('');
  return `<section class="card takeaway">
    <h2>一句話 ${sub ? `<small>${esc(sub)}</small>` : ''}</h2>
    <p class="lede">${sentence}</p>
    ${cells ? `<div class="stat-grid">${cells}</div>` : ''}
    ${note ? `<p class="note">${note}</p>` : ''}
  </section>`;
}

/** 統計格裡的「幾漲幾跌」這種一格塞兩個方向的數字 */
const pair = (a, b) => `<span class="up">${a}</span> / <span class="down">${b}</span>`;

/** 句子裡帶紅綠的數字：v 只決定顏色，text 才是要顯示的字 */
const tint = (v, text) => `<em class="${trend(v)}">${text}</em>`;

function pills(name, options, current) {
  return `<div class="pills">${options
    .map((o) => `<button class="pill ${o.value === current ? 'active' : ''}" data-${name}="${o.value}">${esc(o.label)}</button>`)
    .join('')}</div>`;
}

const SORTS = [
  { value: 'rank', label: '依名次' },
  { value: 'change', label: '依漲跌幅' },
  { value: 'delta', label: '依名次變化' },
];

const FLOORS = [
  { value: 0, label: '不限成交值' },
  { value: 50, label: '50 億以上' },
  { value: 100, label: '100 億以上' },
  { value: 200, label: '200 億以上' },
];

const BASELINES = [
  { value: 1, label: '對比前一日' },
  { value: 5, label: '對比 5 日前' },
  { value: 20, label: '對比 20 日前' },
];

const GROUPINGS = [
  { value: 'industry', label: '官方產業' },
  { value: 'theme', label: '題材族群' },
];
const GROUPING_KEY = 'stocktracker.grouping';

// --------------------------------------------------------------------------
// 分頁一：排行榜
// --------------------------------------------------------------------------
/**
 * 排行頁的一句話。跟著篩選條件走：沒篩就講整個榜的集中度，篩過就講這一批的合計
 * 與它在榜上的份量——「佔榜上幾 %」是篩完之後唯一還對照得回大盤的數字。
 */
function rankSay(picked, top, baseMap, baseDate) {
  if (!picked.length) {
    return takeaway('目前的條件在這一天沒有命中任何一檔，把成交值門檻、分類或關鍵字放寬看看。',
      '依目前的篩選條件');
  }
  const sum = (list) => list.reduce((n, s) => n + s.value, 0);
  const boardValue = sum(top);
  const pickValue = sum(picked);
  const biggest = picked.reduce((a, b) => (b.value > a.value ? b : a));
  const up = picked.filter((s) => s.changePct > 0).length;
  const down = picked.filter((s) => s.changePct < 0).length;
  const fresh = picked.filter((s) => !baseMap.has(s.code)).length;
  const whole = picked.length === top.length;
  const top10 = num((sum(top.filter((s) => s.rank <= 10)) / boardValue) * 100);
  const share = num((pickValue / boardValue) * 100);

  // 沒篩就講整個榜的集中度，篩過的第一件事是「這批有幾檔、佔榜上多少」
  const stats = whole
    ? [
      { b: okuText(pickValue), span: `前 ${TOP} 大成交值`, cls: 'sm' },
      { b: `${top10}%`, span: '前 10 大佔比', cls: 'sm' },
      { b: pair(up, down), span: '漲 / 跌', cls: 'sm' },
      { b: esc(biggest.name), span: `最大一檔 ${okuText(biggest.value)}`, cls: 'sm accent' },
    ]
    : [
      { b: `${picked.length} 檔`, span: '符合條件', cls: 'sm' },
      { b: okuText(pickValue), span: '合計成交值', cls: 'sm' },
      { b: `${share}%`, span: `佔前 ${TOP} 大`, cls: 'sm' },
      { b: pair(up, down), span: '漲 / 跌', cls: 'sm' },
    ];

  return takeaway(
    `${whole ? `${state.date} 榜上前 ${TOP} 大` : `這批 ${picked.length} 檔`}成交值合計
     <b>${okuText(pickValue)}</b>，${whole ? `其中前 10 大就吃掉 ${top10}%`
      : `佔榜上前 ${TOP} 大的 ${share}%`}，最大的一檔是
     <a class="accent" href="#/stock/${biggest.code}"><b>${esc(biggest.name)}</b>
      ${biggest.code}（${okuText(biggest.value)}）</a>；
     這批裡 ${tint(1, `${up} 檔收漲`)}、${tint(-1, `${down} 檔收跌`)}${baseDate && fresh
      ? `，其中 ${fresh} 檔是對比 ${baseDate} 的新進榜` : ''}。`,
    whole ? `${state.date} 全榜` : '依目前的篩選條件',
    stats,
    `合計與佔比算的都是畫面上這一批，改篩選條件會跟著重算。
     成交值是買賣雙邊的總量、本身沒有方向，紅綠講的是收盤漲跌。`);
}

async function renderRank(view) {
  const baseDate = dateBack(state.baseline);
  // 法人資料是順便載的：它涵蓋的交易日比排行短，抓不到就是沒有徽章，整頁照常。
  // 43 KB 換榜上直接看得到「土洋同買／對作」，而且它與法人頁共用同一份快取。
  const [today, base, instiDay] = await Promise.all([
    loadDaily(state.date), loadDaily(baseDate),
    loadInstiDay(state.date).catch(() => null)]);
  const baseMap = rankMap(base);
  const tags = instiTagMap(instiDay, state.instiMin);
  const amounts = instiAmountMap(instiDay);
  const top = today.stocks.filter((s) => s.rank <= TOP);

  // 產業選單只列當日榜上有的產業，選了不存在的產業會看到空清單沒有意義
  const sectors = hasIndustry() ? bySector(top).map((g) => g.name) : [];
  const opt = (value, label, current) =>
    `<option value="${esc(value)}" ${String(value) === String(current) ? 'selected' : ''}>${esc(label)}</option>`;

  // 題材族群同樣只列當日榜上有成分股的，大族群與子族群都能選
  const themePicks = hasThemes()
    ? byTheme(top).filter((g) => g.subs).flatMap((g) => [
      { value: `T:${g.name}`, label: g.name },
      ...(g.subs.length > 1
        ? g.subs.map((sub) => ({ value: `T:${g.name}/${sub.name}`, label: `　${sub.name}` }))
        : []),
    ])
    : [];

  const pickSelect = `<select id="sector-pick" aria-label="篩選">
      ${opt('', '全部', state.sector)}
      ${state.watch.size ? opt('!WATCH', `★ 只看自選（${state.watch.size}）`, state.sector) : ''}
      ${hasIndustry() ? opt('!ETF', '排除 ETF', state.sector) : ''}
      ${sectors.length ? `<optgroup label="官方產業">${sectors.map((n) => opt(n, n, state.sector)).join('')}</optgroup>` : ''}
      ${themePicks.length ? `<optgroup label="題材族群">${themePicks.map((o) => opt(o.value, o.label, state.sector)).join('')}</optgroup>` : ''}
    </select>`;

  const tools = exportBar();
  const sortSelect = `<select id="sort-pick" aria-label="排序">
      ${SORTS.map((o) => opt(o.value, o.label, state.sort)).join('')}
    </select>`;

  const floorSelect = `<select id="floor-pick" aria-label="成交值門檻">
      ${FLOORS.map((o) => opt(o.value, o.label, state.floor)).join('')}
    </select>`;

  view.innerHTML = `
    <div class="controls">
      <input type="search" id="q" placeholder="搜尋代號或名稱" value="${esc(state.query)}">
      ${pickSelect}${sortSelect}${floorSelect}
      ${pills('baseline', BASELINES, state.baseline)}
    </div>
    ${tools}
    <div id="rank-say"></div>
    <section class="card">
      <h2>成交值前 ${TOP} 大 <small>${baseDate ? `名次變化 vs ${baseDate}` : '無比較基準'}</small></h2>
      <div id="rank-list"></div>
    </section>`;

  const pickFilter = () => {
    const sel = state.sector;
    if (!sel) return () => true;
    if (sel === '!WATCH') return (s) => state.watch.has(s.code);
    if (sel === '!ETF') return (s) => industryOf(s.code) !== ETF_LABEL;
    if (sel.startsWith('T:')) {
      const [name, sub] = sel.slice(2).split('/');
      const codes = themeCodes(name, sub);
      return (s) => codes.has(s.code);
    }
    return (s) => industryOf(s.code) === sel;
  };

  // 排序用的鍵值一律「越大越前面」，沒有值的排到最後
  const sortKey = (s) => {
    if (state.sort === 'change') return s.changePct ?? -Infinity;
    if (state.sort === 'delta') {
      const base = baseMap.get(s.code);
      return base ? base.rank - s.rank : -Infinity;   // 新進榜沒有前次名次可比
    }
    return -s.rank;
  };

  const paint = () => {
    const q = state.query.trim().toLowerCase();
    const match = pickFilter();
    // 一句話講的是「畫面上這一批」，所以要留下篩過的股票本身，不能只留下畫好的列
    const picked = top
      .filter(match)
      .filter((s) => s.value >= state.floor * 1e8)
      .filter((s) => !q || s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      .sort((a, b) => sortKey(b) - sortKey(a));
    const rows = stockList(picked.map((s) => ({
      s, base: baseMap.get(s.code), tag: tags.get(s.code), insti: amounts.get(s.code),
    })));

    const watchNote = state.sector === '!WATCH'
      ? `<p class="note">自選清單：<code id="watch-codes">${[...state.watch].sort().join(',')}</code>
          <button class="linky" id="copy-watch">複製</button><br>
          自選股只存在這台裝置的瀏覽器。要讓 Telegram 也只推這幾檔，把上面這串設成 <code>WATCHLIST</code> secret
          —— 推播會帶上每一檔的<b>籌碼動靜</b>（土洋同買／對作、外資連買天數、力道、逆勢），
          而且<b>檔數沒有上限</b>。</p>`
      : '';
    setExport(`排行_${state.scope}_${state.date}.csv`,
      ['名次', '代號', '名稱', '市場', '產業', '成交值(億)', '收盤', '漲跌%', '連續進榜天數'],
      picked.map((s) => [s.rank, s.code, s.name, MARKET_TAGS[s.m] || '',
        hasIndustry() ? industryOf(s.code) : '',
        (s.value / 1e8).toFixed(2), s.close, s.changePct, s.streak || '']));
    $('#rank-list').innerHTML =
      (picked.length ? rows : '<p class="hint">找不到符合的股票</p>') + watchNote;
    $('#rank-say').innerHTML = rankSay(picked, top, baseMap, baseDate);

    const copy = $('#copy-watch');
    if (copy) {
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText($('#watch-codes').textContent);
          copy.textContent = '已複製';
        } catch (err) {
          copy.textContent = '請手動選取複製';
        }
      });
    }
  };
  paint();

  $('#q').addEventListener('input', (e) => {
    state.query = e.target.value;
    paint();
  });

  $('#sector-pick').addEventListener('change', (e) => {
    state.sector = e.target.value;
    paint();
  });
  $('#sort-pick').addEventListener('change', (e) => {
    state.sort = e.target.value;
    paint();
  });
  $('#floor-pick').addEventListener('change', (e) => {
    state.floor = Number(e.target.value);
    paint();
  });
}

// --------------------------------------------------------------------------
// 分頁二：站穩（新進榜之後連續留在榜上的股票）
// --------------------------------------------------------------------------
const STREAK_TARGETS = [
  { value: 2, label: '2 天' },
  { value: 3, label: '3 天' },
  { value: 5, label: '5 天' },
  { value: 10, label: '10 天' },
];

async function renderStreak(view) {
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(dateBack(1))]);
  const baseMap = rankMap(base);
  const n = state.streakDays;

  const onBoard = today.stocks.filter((s) => s.streak);
  const rookies = onBoard.filter((s) => s.streak === 1);
  // 剛滿 N 天：N 個交易日前新進榜，之後每個交易日都還在榜上
  const justHit = onBoard.filter((s) => s.streak === n).sort((a, b) => a.rank - b.rank);
  // 連續 N 天以上，天數短的排前面 —— 越前面代表越新的面孔
  const sustained = onBoard
    .filter((s) => s.streak >= n)
    .sort((a, b) => a.streak - b.streak || a.rank - b.rank);

  const rows = (list) => stockList(list.map((s) => ({ s, base: baseMap.get(s.code) })));

  view.innerHTML = `
    <div class="controls">${pills('streak', STREAK_TARGETS, n)}</div>
    <div class="card"><div class="stat-grid">
      <div class="stat"><b class="up">${justHit.length}</b><span>剛滿 ${n} 天</span></div>
      <div class="stat"><b>${rookies.length}</b><span>今日新進榜</span></div>
      <div class="stat"><b>${sustained.length}</b><span>連 ${n} 天以上</span></div>
    </div></div>
    ${listCard(`剛滿 ${n} 天`, `${n} 個交易日前進榜，之後每天都站穩`, rows(justHit),
      `${state.date} 沒有剛好連續進榜 ${n} 天的股票`)}
    ${listCard(`連續 ${n} 天以上`, '天數由短到長，越前面是越新的面孔', rows(sustained))}`;
}

// --------------------------------------------------------------------------
// 分頁三：異動（進榜／掉榜／名次升降）
// --------------------------------------------------------------------------
function diffDays(current, base, topN = TOP) {
  const cur = current.stocks.filter((s) => s.rank <= topN);
  const bas = base.stocks.filter((s) => s.rank <= topN);
  const curMap = new Map(cur.map((s) => [s.code, s]));
  const basMap = new Map(bas.map((s) => [s.code, s]));

  const moved = cur
    .filter((s) => basMap.has(s.code))
    .map((s) => ({ ...s, prev: basMap.get(s.code).rank, delta: basMap.get(s.code).rank - s.rank }));

  return {
    entered: cur.filter((s) => !basMap.has(s.code)),
    left: bas.filter((s) => !curMap.has(s.code)),
    up: moved.filter((s) => s.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 20),
    down: moved.filter((s) => s.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 20),
    basMap,
  };
}

function diffSections(current, base, labelA, labelB) {
  const d = diffDays(current, base);
  const rows = (list) => stockList(list.map((s) => ({ s, base: d.basMap.get(s.code) })));
  // 掉出榜這一張的名次是**基準日**的名次（今天已經不在榜上了）。手機版把這件事寫在
  // 右下角那行小字上，桌面版寫在卡片標題與副標上，欄名就不必再說一次。
  const leftRows = listOf(d.left,
    (s) => `<a class="row" href="#/stock/${s.code}">
      <div class="rank"><span class="no">${s.rank}</span><span class="delta down">OUT</span></div>
      <div class="ident"><span class="name">${esc(s.name)}</span><span class="code">${s.code}</span></div>
      <div class="figures"><span class="value">${fmtValue(s.value)}</span><span class="price">${esc(labelA)} 名次</span></div>
    </a>`,
    () => ({
      href: (s) => `#/stock/${s.code}`,
      cols: [
        col('名次', W.rank, 'w-rank', (s) => `<b>${s.rank}</b>`),
        col('名稱', W.name, 'w-name', (s) => wideName(s.code, s.name, s.m)),
        ...(hasIndustry() ? [colIndustry((s) => s.code)] : []),
        col('成交值', W.val, 'w-num w-val', (s) => fmtValue(s.value)),
      ],
    }));

  return `
    <div class="card"><div class="stat-grid">
      <div class="stat"><b class="up">${d.entered.length}</b><span>新進榜</span></div>
      <div class="stat"><b class="down">${d.left.length}</b><span>掉出榜</span></div>
      <div class="stat"><b>${TOP - d.entered.length}</b><span>續留</span></div>
    </div></div>
    ${listCard(`新進榜（${labelB}）`, `${labelA} 未在前 ${TOP}`, rows(d.entered))}
    ${listCard(`掉出榜（${labelA}）`, `${labelB} 已不在前 ${TOP}`, leftRows)}
    ${listCard('名次進步最多', 'Top 20', rows(d.up))}
    ${listCard('名次退步最多', 'Top 20', rows(d.down))}`;
}

async function renderMoves(view) {
  const baseDate = dateBack(state.baseline);
  if (!baseDate) {
    view.innerHTML = '<p class="hint">資料不足，無法比較。請選較晚的日期或先回補歷史。</p>';
    return;
  }
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(baseDate)]);
  view.innerHTML = `<div class="controls">${pills('baseline', BASELINES, state.baseline)}</div>
    ${diffSections(today, base, baseDate, state.date)}`;
}

// --------------------------------------------------------------------------
// 分頁：後續（新進榜之後通常怎麼走）
//
// 全站其他頁都在講「今天發生了什麼」，這一頁講的是「歷史上這件事之後通常怎麼樣」。
// 資料是 scripts/build_entry.py 算好的分布，前端只負責排版。
//
// ## 這一頁最重要的一句話是「沒有預測力」
//
// 全部新進榜的 +1 日中位數是 0.00%、上漲比例 49% —— 擲硬幣。把這個結論擺在最上面，
// 是因為「成交值衝進前 200」在坊間很容易被讀成利多，而資料不支持那個讀法。
//
// 一頁統計如果只列數字不講結論，讀者會自己挑一個想看的數字當結論；
// 而這一頁最容易被挑走的就是「站穩 5 天以上那一組後來漲很多」。
//
// ## 「站穩幾天」那一組有兩個坑，都要講死
//
// 1. **事後才知道。** 進榜當天你不知道它會不會站穩五天，所以這個分組不能拿來決策。
// 2. **+1 日那一格還有循環性。** 「站穩五天」有一部分就是因為它這五天一直漲、
//    成交值一直大 —— 用被測期間內發生的事去分組，再去測那一段的報酬，會自己證明自己。
//
// 這兩件事不寫出來的話，那一格 +4.33% 會被當成一個可以照做的發現。
//
// ## 中位數，不是平均
//
// +20 日的平均是 +4.90%、中位數只有 +0.91% —— 右偏，少數大漲的把平均整個拉高。
// 所以表格一律給中位數與四分位，平均只在說明裡當對照出現一次。
// --------------------------------------------------------------------------
function loadEntry() {
  if (!state.entry) state.entry = getJSON(`${DATA}/entry.json`, { cache: 'reload' });
  return state.entry;
}

/** 一格：中位數、四分位、上漲比例與樣本數。樣本不足的那一格留白而不是給數字。 */
const entryCell = (cell) => (cell
  ? `<td><b class="${trend(cell.med)}">${cell.med > 0 ? '+' : ''}${cell.med.toFixed(2)}%</b>
      <span>${cell.p25 > 0 ? '+' : ''}${cell.p25.toFixed(1)} ~ ${cell.p75 > 0 ? '+' : ''}${cell.p75.toFixed(1)}</span>
      <span>漲 ${cell.pos.toFixed(0)}% · ${cell.n} 筆</span></td>`
  : '<td><b class="flat">—</b><span>樣本不足</span></td>');

const entryTable = (group, horizons) => `<div class="tbl-wrap"><table class="tbl">
  <thead><tr><th>${esc(group.label)}</th>${horizons
    .map((h) => `<th>+${h} 日</th>`).join('')}</tr></thead>
  <tbody>${group.rows.map((row) => `<tr><th>${esc(row.label)}</th>${horizons
    .map((h) => entryCell(row.h[String(h)])).join('')}</tr>`).join('')}</tbody>
</table></div>`;

async function renderEntry(view) {
  let data;
  try {
    data = await loadEntry();
  } catch (err) {
    view.innerHTML = `<p class="hint">還沒有進榜後表現的統計（${esc(err.message)}）。<br>
      請執行 <code>scripts/build_entry.py</code>（它由 <code>docs/data/history/</code>
      與 <code>docs/data/close/</code> 算出來，不用重抓）。</p>`;
    return;
  }

  const hs = data.horizons;
  const all = data.groups[0].rows[0].h;
  const stat = (h) => {
    const cell = all[String(h)];
    return cell
      ? { b: `${cell.med > 0 ? '+' : ''}${cell.med.toFixed(2)}%`, cls: trend(cell.med),
        span: `+${h} 日中位數 · 漲 ${cell.pos.toFixed(0)}%` }
      : { b: '—', cls: 'flat', span: `+${h} 日` };
  };

  view.innerHTML = `
    <section class="card takeaway">
      <h2>一句話 <small>${esc(data.first)} ~ ${esc(data.last)}．${data.n} 次進榜</small></h2>
      <p class="lede">進榜<b>本身</b>看不出後續 —— 全部新進榜的隔日中位數是
        ${all['1'] ? `${all['1'].med > 0 ? '+' : ''}${all['1'].med.toFixed(2)}%、上漲比例 ${all['1'].pos.toFixed(0)}%` : '—'}，
        和擲硬幣沒有分別。</p>
      <div class="stat-grid">${hs.map((h) => {
    const s = stat(h);
    return `<div class="stat"><b class="${s.cls}">${s.b}</b><span>${s.span}</span></div>`;
  }).join('')}</div>
      <p class="note">「新進榜」＝成交值名次進入前 ${data.top}，而<b>前一個交易日不在前 ${data.top}</b>。
        成交值衝上來是一件關於<b>量</b>的事，這一頁問的是它之後跟<b>價</b>有沒有關係。</p>
    </section>
    ${data.groups.slice(1).map((g) => `<section class="card">
      <h2>${esc(g.label)} <small>中位數 · 四分位 · 上漲比例</small></h2>
      ${entryTable(g, hs)}
      ${g.key === 'stay' ? `<p class="note"><b>⚠️ 這一組不能拿來做決策。</b>「站穩幾天」是
        <b>事後</b>才知道的 —— 進榜當天你不知道它會不會站穩五天。而且「+1 日」那一格還有
        循環性：一檔能站穩五天，有一部分原因就是它這五天一直漲、成交值一直大；
        用被測期間內發生的事去分組，再去測那一段的報酬，等於自己證明自己。
        這一組講的是「事後回頭看，那一群長什麼樣」，不是「看到什麼就該做什麼」。</p>` : ''}
      ${g.key === 'rank' ? `<p class="note">進榜名次越前面樣本越少 —— 能一進榜就直接衝到前 50 名的
        本來就罕見（${g.rows[0].n} 筆）。少於 ${data.min} 筆的那一格留白，不給數字：
        十幾筆的中位數只是噪音。</p>` : ''}
    </section>`).join('')}
    <details class="card explain" data-fold="entry">
      <summary><h2>這一頁在講什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note"><b>這是歷史統計描述，不是訊號，也不是投資建議。</b>它回答的是
        「過去這一群後來怎麼走」，沒有回答「為什麼」，更沒有回答「下一次會怎樣」。</p>
      <p class="note">表格給的是<b>中位數與四分位</b>，不是平均。+20 日的平均是 +4.9%、
        中位數只有 ${all['20'] ? `${all['20'].med.toFixed(2)}%` : '—'} —— 分布右偏，
        少數大漲的把平均整個拉高。中位數才是「典型的那一檔」，而四分位那一行才看得出
        <b>範圍有多寬</b>：+20 日的四分位是
        ${all['20'] ? `${all['20'].p25.toFixed(1)}% ~ +${all['20'].p75.toFixed(1)}%` : '—'}，
        中間那一半就橫跨了二十幾個百分點。</p>
      <p class="note"><b>價格沒有還原權值。</b>收盤價就是收盤價，除權息當天的跳空算進報酬裡。
        台股的除權息集中在 7~8 月，而這份統計的價格區間（${esc(data.first)} ~ ${esc(data.last)}）
        正好涵蓋那一段 —— 所以這個偏差是<b>系統性偏負</b>的。中位數比平均耐得住一些，
        但擋不住整群同時除息。</p>
      <p class="note">名次序列從 ${esc(state.index.dates[0])} 就有（${state.index.dates.length} 個交易日、
        全期間 16,647 次進榜），但<b>全市場收盤價是後來才開始存的</b>，只有
        ${esc(data.first)} 起的 ${data.days} 天。一檔「一日行情」的股票隔天就掉出前 ${KEPT} 名，
        每日檔從此沒有它的價，所以價格一定要讀 <code>docs/data/close/</code> ——
        那份的起點就是這份統計的起點，${data.n} 筆是這樣來的。</p>
      <p class="note">這一頁<b>不吃頂部的日期與範圍選單</b>：它是整段歷史的彙總，不是某一天的
        快照。市場的差別在上面「依市場」那張表裡。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：研究（#/research，策略 → 研究）
//
// 全站散著好幾份「歷史上這件事之後怎麼樣」的研究：進榜後表現是一整頁、RSI 的回測掛在
// RSI 頁的選項旁、期貨每張卡下面有判讀、價值與三套策略的回測各在自己頁的某個分頁裡，
// 而最完整的那份帳本 BACKTEST.md 在 repo 根目錄，網站上根本看不到。這一頁只做一件事：
// 把它們排成一張索引，每一列點了就到那一頁（有分頁的直接切到那個分頁）。
//
// 內容是手寫的靜態表，不讀任何資料檔，也不吃頂部的日期與範圍——所以 render() 讓它
// 跳過「這個範圍這一天有沒有資料」那道檢查。
//
// ## BACKTEST.md 那張表要跟著帳本改
//
// 每一輪新的回測寫進 BACKTEST.md 時，這裡的 RESEARCH_LOG 要補一列（一句話＋最關鍵的
// 那個數字）。數字一律照抄帳本，不在這裡重算、不四捨五入成更好看的樣子。
//
// ## 為什麼點連結會先寫 localStorage
//
// 獨立頁的頁內分頁（策略的「規則」、價值的「回測」）沒有網址，只記在各自的設定鍵裡。
// 帶 tab 的那幾列點下去時先把那一頁的分頁鍵設好，開過去就直接是那個分頁。寫的都是
// 設定型的鍵（跟使用者自己點那顆分頁鈕寫的是同一個值），不碰任何資料型的鍵。
// --------------------------------------------------------------------------

/** 獨立頁的分頁鍵（各頁 js 裡的 KEY_TAB／KEYS.view，值要是那一頁認得的選項） */
const RESEARCH_TABS = {
  strategyA: { 'stocktracker.strategytab': 'rules', 'stocktracker.strategywhich': 'a' },
  strategyB: { 'stocktracker.strategytab': 'rules', 'stocktracker.strategywhich': 'b' },
  strategyC: { 'stocktracker.strategytab': 'rules', 'stocktracker.strategywhich': 'c' },
  strategyToday: { 'stocktracker.strategytab': 'today' },
  valueBt: { 'stocktracker.valueview': 'backtest' },
  valuePe: { 'stocktracker.valueview': 'pe' },
  gooayeRules: { 'stocktracker.gooayetab': 'rules' },
  gooayeMarket: { 'stocktracker.gooayetab': 'market' },
  disposalRules: { 'stocktracker.disposaltab': 'rules' },
  cycleSeason: { 'stocktracker.cycletab': 'season' },
};

/** 網站上看得到的研究：每一列一個去處 */
const RESEARCH_PAGES = [
  { label: '進榜後表現', href: '#/entry', where: '研究 → 進榜後表現',
    say: '成交值新進前 200 之後怎麼走：隔日中位數約 0%、上漲約一半，進榜本身沒有預測力。' },
  { label: 'RSI 回測', href: '#/rsi', where: '技術選股 → RSI（每個選項旁）',
    say: '教科書的超買超賣在台股是反的：RSI 從 30 下回升，之後 20 日反而落後 0.96%（t −3.8）。' },
  { label: '期貨籌碼 7 指標', href: 'futures.html', where: '盤勢 → 期貨籌碼（每張卡底下）',
    say: '14 個候選裡 3 個兩段同向：外資期貨 20 日變化、外資選擇權多空、散戶多空比（反向）；都只管之後 1～5 天。' },
  { label: '法人族群四象限', href: '#/instiflow', where: '盤勢 → 法人族群（最下面）',
    say: '加碼 − 減碼 20 日只多 +0.26%，比來回成本 0.585% 還小：是描述圖，不是挑族群的訊號。' },
  { label: '價值紀律回測', href: 'value.html', tab: 'valueBt', where: '價值紀律 → 回測',
    say: '「成長消化得掉」6 個月贏市場中位 +2.89%（57% 的月份），2022 空頭也是正的。' },
  { label: '三套策略回測', href: 'strategy.html', tab: 'strategyA', where: '三套策略 → 規則（三套各一份）',
    say: '5 年回測、30 種挑股順序的範圍與輸的年份；實盤追蹤在「績效」。' },
  { label: 'MK 規則判讀', href: 'gooaye.html', tab: 'gooayeRules', where: 'MK 規則 → 規則',
    say: '他講過的每一條規則：成立、只在多頭、只能控風險、推翻。最強的是營收創高後的漂移（20 日 +2.98%、t 8.9）。' },
  { label: '處置股回測', href: 'disposal.html', tab: 'disposalRules', where: '處置股 → 規則',
    say: '抱滿處置期間，比近 10 日漲幅相近、沒被處置的股票多 +2.47%。' },
  { label: '景氣月曆 walk-forward', href: 'cycle.html', tab: 'cycleSeason', where: '景氣循環 → 月曆（最上面）',
    say: '固定的 1～12 月清單沒通過 walk-forward（買進 − 賣出每月 +0.73%、t 0.92），頁面照數字寫。' },
];

/*
 * BACKTEST.md 各輪的一句話。v：ok 採用（規則或頁面在用）／ref 只當參考、部分成立／no 不成立。
 * 依「採用 → 參考 → 不成立」分三段，段內新的在前。
 */
const RESEARCH_LOG = [
  { d: '2026-11-14', v: 'ok', t: '處置期間（第三套）', href: 'strategy.html', tab: 'strategyC',
    say: '前段 +192%、後段 +357%（0050 +52%／+128%），30 種挑股順序全部贏 0050；回落 −41%，對成本極敏感。' },
  { d: '2026-11-14', v: 'ok', t: '好財報＋開高（第二套）', href: 'strategy.html', tab: 'strategyB',
    say: '2023-03 起 +447%（0050 +270%），回落 −21%；只有一段可驗，2024 輸 0050 10 點。' },
  { d: '2026-10-20', v: 'ok', t: '財報、自結與法說會', href: 'rev.html',
    say: '全部公告減對照都歸零；只有「好財報＋開高」20 日 +3.09%，後來成了第二套。' },
  { d: '2026-10-19', v: 'ok', t: '期貨籌碼的七個指標', href: 'futures.html',
    say: '外資期貨 20 日變化（5 日 Q5−Q1 +0.86／+0.96 點）、外資選擇權、散戶多空比三個兩段同向；只管 1～5 天。' },
  { d: '2026-10-19', v: 'ok', t: '處置股（事件研究）', href: 'disposal.html', tab: 'disposalRules',
    say: '抱滿處置期間，減近 10 日漲幅相近的對照組 +2.47%；開盤就漲停的不算。' },
  { d: '2026-10-18', v: 'ok', t: '動能＋營收創新高（第一套）', href: 'strategy.html', tab: 'strategyA',
    say: '前段 +109%、後段 +232%（0050 +52%／+143%）；0050 跌破 120 日線停手。2024 輸 8 點。' },
  { d: '2026-10-14', v: 'ok', t: 'RSI 是反轉還是動能', href: '#/rsi',
    say: '教科書推翻：跌破 30、從 30 下回升都是弱勢延續（20 日 −0.84%～−0.96%）。頁面不寫超買超賣。' },
  { d: '2026-10-11', v: 'ok', t: 'MK 的價格類假說（日頻）', href: 'gooaye.html', tab: 'gooayeRules',
    say: '營收創新高＋年增 >20%，次月 11 日才進場，20 日仍 +2.98%（t 8.9）；整理後突破、不抄底創新低、強勢股破季線先閃都成立，投信方向沒有預測力。' },
  { d: '2026-10-11', v: 'ok', t: 'MK 的營收×股價假說（月頻）', href: 'gooaye.html', tab: 'gooayeRules',
    say: '創 12 個月新高＋年增連 2 月加速，下個月 +2.37%（t 3.0），每年都正；「營收創高是尾聲」「利多不漲是警訊」都推翻。' },
  { d: '2026-10-05', v: 'ok', t: '5 年訊號總表', href: '#/sector',
    say: '四段都站得住的只有官方產業動能（5 日最強 3 產業 − 最弱 3 產業 20 日 +0.66%、t 2.2）；投信方向、MACD、爆量、站上 MA20 從來沒效。' },
  { d: '2026-10-05', v: 'ok', t: '價值頁（月頻）', href: 'value.html', tab: 'valueBt',
    say: '「成長消化得掉」6 個月 +2.89%、12 個月 +4.24%（贏市場 57%），2022 空頭 +2.63%。' },

  { d: '2026-12-19', v: 'ref', t: '價值「便宜」剔掉獲利高峰股', href: 'value.html', tab: 'valuePe',
    say: '便宜裡的高峰股 6 個月驗證期 −2.0、贏 45%；「相對便宜」比「便宜」可靠（+2.2／55%）。規則不改，只在本益比分頁標示。' },
  { d: '2026-12-19', v: 'ref', t: '正常化本益比', href: 'value.html', tab: 'valuePe',
    say: '表面本益比低但獲利在高峰的，12 個月 −5.7 → −11.7 點（贏 40% → 32%）；「兩把尺都便宜」不穩定，1 個月內看不出。' },
  { d: '2026-11-17', v: 'ref', t: 'VIX 當大盤進場依據',
    say: '恐慌時買只在 VIX ≥40 或台股已跌兩成時成立（一年後 10 次全漲、平均 +31.6%）；對波段沒用，當開關也沒比較好。' },
  { d: '2026-11-14', v: 'ref', t: '純動能拉到 17 年',
    say: '用漲幅排名的都弱；「離一年高點近」17 年三段都成立，但單獨做只跟 0050 差不多。' },
  { d: '2026-11-14', v: 'ref', t: '隔夜效應',
    say: '漲幅幾乎全在隔夜，現象很穩；但收盤買、期貨抱隔夜、隔天開盤賣，每一種用法都卡在成本或買不到。' },
  { d: '2026-11-14', v: 'ref', t: '模型自己找（90 個特徵）',
    say: '排序在樣本外兩段都成立，但做成組合只跟 0050 打平、回落更大；它學到的就是前三套。' },
  { d: '2026-10-21', v: 'ref', t: '內部人申報轉讓',
    say: '申報後 20 日少 0.73%（t −2.9），主要是董事、大股東本人；當「手上有就多留意」可以，不夠拿來放空。' },
  { d: '2026-10-19', v: 'ref', t: '台指期法人未平倉當開關', href: 'strategy.html', tab: 'strategyToday',
    say: '比「0050 跌破 120 日線」差，開關不換；三套策略「今天」的多空卡下面列作短線參考。' },
  { d: '2026-10-19', v: 'ref', t: '大盤兩條均線當多空開關',
    say: '20 日線、100 日線、兩條都破都沒比 120 日線好（後段：120 日線 +231%、20 日線 +146%），不換。' },
  { d: '2026-10-15', v: 'ref', t: '族群法人資金四象限', href: '#/instiflow',
    say: '加碼 − 減碼 20 日 +0.26%（t 2.4），比來回成本小；「剛進加碼」反而較差。描述圖，不是訊號。' },
  { d: '2026-10-11', v: 'ref', t: 'MK 的大盤規則（2000 起）', href: 'gooaye.html', tab: 'gooayeMarket',
    say: '跌破季線出場：最大回落 −58% 降到 −26.5%，但年化 +8.98% → +7.72%。管風險，不是賺更多。' },
  { d: '2026-10-05', v: 'ref', t: '景氣頁：月曆與循環位置', href: 'cycle.html', tab: 'cycleSeason',
    say: '固定月曆不成立（+0.73%／月、t 0.92）；依營收循環位置換（轉正 − 退潮）3 個月 +4.01%（t 6.1）成立，還沒做成頁面。' },

  { d: '2026-11-17', v: 'no', t: '收縮後帶量突破',
    say: '有效的只是「強勢股創高」那一層；三段收縮、量縮、帶量突破在 17 年裡沒有多篩出東西。' },
  { d: '2026-11-14', v: 'no', t: '找第四套（四個方向）',
    say: '全部重大訊息 44 類、新掛牌、日曆效應、正 2 均線開關，沒有一個能當買進策略。' },
  { d: '2026-10-19', v: 'no', t: '低位階放量',
    say: '常見的「抓起漲點」：隔日超額 −0.22%、只有 38% 贏，抱 5～20 日也沒有。' },
];

const RESEARCH_VERDICT = {
  ok: { label: '採用', head: '採用：規則或頁面在用' },
  ref: { label: '參考', head: '只當參考，或部分成立' },
  no: { label: '不成立', head: '不成立' },
};

/** 一列的連結：帶 tab 的寫進 data-tab，點的時候先設好那一頁的分頁鍵 */
const researchLink = (r, text) => `<a class="accent research-go" href="${esc(r.href)}"${r.tab ? ` data-tab="${esc(r.tab)}"` : ''}>${esc(text)}</a>`;

function renderResearch(view) {
  const pages = RESEARCH_PAGES.map((r) => `<li class="research-item">
      <div class="research-item__head">${researchLink(r, `${r.label} →`)}<small>${esc(r.where)}</small></div>
      <p>${esc(r.say)}</p></li>`).join('');

  const log = ['ok', 'ref', 'no'].map((v) => {
    const rows = RESEARCH_LOG.filter((r) => r.v === v);
    return `<h3 class="research-sub">${esc(RESEARCH_VERDICT[v].head)} <small>${rows.length} 輪</small></h3>
      <ul class="research-list">${rows.map((r) => `<li class="research-item">
        <div class="research-item__head"><span class="research-tag is-${v}">${esc(RESEARCH_VERDICT[v].label)}</span>
          <b>${esc(r.t)}</b><small>${esc(r.d)}</small></div>
        <p>${esc(r.say)}</p>
        <p class="research-item__go">${r.href ? researchLink(r, '網站上看 →') : '<span>只在 BACKTEST.md</span>'}</p></li>`).join('')}</ul>`;
  }).join('');

  view.innerHTML = `
    <section class="card takeaway">
      <h2>研究 <small>歷史上這件事之後怎麼樣</small></h2>
      <p class="lede">這一組都是<b>回測過的結論</b>，不是今天的名單。照每一頁挑出來的股票，之後真的比較會漲嗎？
        多數答案是「沒有」或「只在多頭」，站得住的那幾條才變成三套策略與各頁的規則。</p>
      <p class="note">這裡講的是整段歷史，不是某一天，所以這一頁沒有日期與範圍選單。
        點帶分頁的連結（策略、價值、MK 規則…）會把那一頁切到對應的分頁，下次打開也停在那裡。</p>
    </section>
    <section class="card">
      <h2>網站上的研究 <small>點了到那一頁</small></h2>
      <ul class="research-list">${pages}</ul>
    </section>
    <section class="card">
      <h2>回測帳本 <small>BACKTEST.md 各輪的一句話</small></h2>
      <p class="note">數字照抄帳本：報酬多半是減同群對照之後的超額、隔天開盤進場；策略那幾列是整個組合、扣過成本。
        完整的做法、對照組、分段與限制在 repo 根目錄的 <code>BACKTEST.md</code>（不在網站上）。</p>
      ${log}
    </section>`;

  // 點連結前把那一頁的分頁鍵設好；綁在這次畫出來的節點上，重畫時跟著換掉，不會疊。
  // 寫進去的就是那一頁上次停的分頁——等於使用者到那頁自己按了那顆分頁鈕，之後照樣記著，
  // 這是刻意的（那些頁沒有網址參數可帶分頁，又不能改它們的 js）。
  // 中鍵開新分頁走的是 auxclick 不是 click，也要設，不然新分頁停在原本的分頁。
  const setTab = (a) => {
    const keys = RESEARCH_TABS[a.dataset.tab] || {};
    try {
      Object.entries(keys).forEach(([k, v]) => localStorage.setItem(k, v));
    } catch (err) {
      /* 記不住就停在那一頁上次的分頁，連結照樣能去 */
    }
  };
  view.querySelectorAll('a[data-tab]').forEach((a) => {
    a.addEventListener('click', () => setTab(a));
    a.addEventListener('auxclick', (e) => { if (e.button === 1) setTab(a); });
  });
}

// --------------------------------------------------------------------------
// 分頁：週月（週與月的累計維度）
//
// 全站其他頁的維度都是「日」：今天誰在榜上、今天誰買最多。但「這一週誰最熱」
// 與「這個月誰天天在榜上」是另一種問題 —— 一檔爆量一天就掉下去的，跟一檔連著
// 二十天都排在中段的，在日維度上看起來沒差多少，累計起來差很多。
//
// 三張榜各自回答一個問題：
//   累計成交值   這一段期間，錢最集中在哪幾檔
//   進榜天數     誰是常客（而不是只來了一天）
//   期間新進榜   這一段期間才第一次擠進前 TOP 的是誰
//
// ## 資料是 history/，不是 daily/
//
// 週與月要把一整段期間的每一天加起來，而 daily/ 是一天一個檔（一天 66 KB，
// 一個月要抓二十幾個）。history/{範圍}/{年}.json 是現成的轉置表（個股 -> 每一天的
// 名次與成交值），一整年一個檔，個股頁本來就在用它、也已經有快取。
//
// ## 一個一定要講的邊界：history 只留前 300 名
//
// `p` 裡只有「那一天排進前 KEPT 名」的日子。所以這裡的「累計成交值」嚴格說是
// **「排進前 300 名的那幾天的成交值總和」**，不是這一檔那一段期間的全部成交值。
// 對榜上那幾檔來說差別很小（排不進前 300 的日子本來就沒多少量），但它是個真的
// 邊界，畫面上要寫出來 —— 不然「累計成交值」四個字會被讀成一個它不是的東西。
// --------------------------------------------------------------------------
const PERIODS = [
  { value: 'w', label: '本週' },
  { value: 'm', label: '本月' },
];
const PERIOD_KEY = 'stocktracker.period';
const PERIOD_TOP = 50;       // 累計成交值榜取前幾名
const PERIOD_SIDE = 20;      // 另外兩張榜取前幾名

/** 選定日期所屬的那一週（週一到週日）或那一個月，回傳 [起, 迄] 兩個日期字串。 */
function periodRange(date, mode) {
  if (mode === 'm') return [`${date.slice(0, 7)}-01`, `${date.slice(0, 7)}-31`];
  // 週一為起點。getUTCDay() 的週日是 0，換算成「距離上一個週一幾天」
  const day = new Date(`${date}T00:00:00Z`);
  const back = (day.getUTCDay() + 6) % 7;
  const monday = new Date(day.getTime() - back * 86400000);
  const sunday = new Date(monday.getTime() + 6 * 86400000);
  return [monday.toISOString().slice(0, 10), sunday.toISOString().slice(0, 10)];
}

/**
 * 把一段期間的每一天加起來 -> [{code, name, value, days, top, first}]。
 *
 * value 是累計成交值（億）、days 是這段期間有進前 KEPT 名的天數、
 * top 是進前 TOP 名的天數、first 是這段期間第一次進前 TOP 的日期（沒有就 null）。
 */
function periodRows(years, dates, before) {
  const acc = new Map();
  for (const payload of years) {
    const offsets = payload.dates;
    for (const [code, record] of Object.entries(payload.stocks)) {
      for (const [offset, rank, value] of record.p) {
        const date = offsets[offset];
        if (!dates.has(date)) continue;
        let row = acc.get(code);
        if (!row) {
          row = { code, name: record.name, value: 0, days: 0, top: 0, first: null };
          acc.set(code, row);
        }
        row.name = record.name;
        row.value += value;
        row.days += 1;
        if (rank <= TOP) {
          row.top += 1;
          // 期間新進榜：這一天在前 TOP、而前一個交易日不在
          if (!row.first && !before.has(`${code}@${date}`)) row.first = date;
        }
      }
    }
  }
  return [...acc.values()];
}

function periodRow(entry, seq, extra) {
  return `<a class="row" href="#/stock/${entry.code}">
    <div class="rank"><span class="no">${seq}</span></div>
    <div class="ident">
      <span class="name">${state.watch.has(entry.code) ? '<span class="star">★</span>' : ''}${esc(entry.name)}</span>
      <span class="code">${entry.code}${hasIndustry() ? ` · ${esc(industryOf(entry.code))}` : ''}</span>
    </div>
    <div class="figures">
      <span class="value">${fmtOku(entry.value)}</span>
      <span class="price">${extra}</span>
    </div>
  </a>`;
}

/**
 * 三張榜共用的清單。手機沿用 periodRow 那一行 extra（每張榜各自關心的數字），桌面
 * 把它拆成欄——三張榜的欄位一樣，因為 extra 講的那幾個數字每一列本來就都帶著。
 * days 是這段期間的交易日數，只有「進前 TOP 幾天」那一欄的分母要用到。
 */
const periodList = (entries, days, extra) => listOf(entries,
  (r, i) => periodRow(r, i + 1, extra(r)),
  () => ({
    href: (r) => `#/stock/${r.code}`,
    cols: [
      colSeq,
      col('名稱', W.name, 'w-name', (r) => wideName(r.code, r.name)),
      ...(hasIndustry() ? [colIndustry((r) => r.code)] : []),
      col('累計成交值', W.val, 'w-num w-val', (r) => fmtOku(r.value)),
      col('平均一天', W.val, 'w-num', (r) => fmtOku(r.value / r.days)),
      col(`進前 ${KEPT}`, W.days, 'w-num', (r) => `${r.days} 天`),
      col(`進前 ${TOP}`, W.days, 'w-num', (r) => `${r.top}/${days} 天`),
      col('期間首次進榜', W.date, 'w-num w-streak', (r) => r.first || '—'),
    ],
  }));

async function renderPeriod(view) {
  const mode = state.period;
  const [from, to] = periodRange(state.date, mode);
  const inRange = state.index.dates.filter((d) => d >= from && d <= to);
  const label = mode === 'm' ? `${state.date.slice(0, 7)} 整月` : `${from} ~ ${to} 這一週`;

  const controls = `<div class="controls">${pills('period', PERIODS, mode)}</div>`;
  if (!inRange.length) {
    view.innerHTML = `${controls}<p class="hint">${esc(label)}沒有任何交易日。</p>`;
    return;
  }

  // 一段期間可能跨年（跨年的那一週），所以把涉及的年份都載進來
  const years = [...new Set(inRange.map((d) => d.slice(0, 4)))];
  const loaded = await Promise.all(years.map((y) => loadHistory(y, state.scope)));

  // 判斷「期間新進榜」要知道前一個交易日在不在榜上，而那一天可能在期間之外
  const at = state.index.dates.indexOf(inRange[0]);
  const prevDate = at > 0 ? state.index.dates[at - 1] : null;
  const before = new Set();
  for (const payload of loaded) {
    for (const [code, record] of Object.entries(payload.stocks)) {
      for (const [offset, rank] of record.p) {
        const date = payload.dates[offset];
        if (rank > TOP) continue;
        // key 是「這一檔在 date 的下一個交易日算不算已經在榜上」
        const next = state.index.dates[state.index.dates.indexOf(date) + 1];
        if (next) before.add(`${code}@${next}`);
      }
    }
  }

  const dateSet = new Set(inRange);
  const rows = periodRows(loaded, dateSet, before);
  const byValue = [...rows].sort((a, b) => b.value - a.value);
  const byDays = [...rows].filter((r) => r.top)
    .sort((a, b) => b.top - a.top || b.value - a.value);
  const rookies = rows.filter((r) => r.first).sort((a, b) => a.first.localeCompare(b.first)
    || b.value - a.value);

  const total = byValue.reduce((sum, r) => sum + r.value, 0);
  setExport(`週月_${mode}_${state.scope}_${from}_${to}.csv`,
    ['代號', '名稱', '產業', '累計成交值(億)', '進前300天數', `進前${TOP}天數`, '期間首次進榜'],
    byValue.map((r) => [r.code, r.name, hasIndustry() ? industryOf(r.code) : '',
      r.value.toFixed(2), r.days, r.top, r.first || '']));

  view.innerHTML = `
    ${controls}
    ${exportBar()}
    <section class="card">
      <h2>${mode === 'm' ? '本月' : '本週'}累計 <small>${esc(label)} · ${inRange.length} 個交易日 · ${esc(scopeLabel())}</small></h2>
      <div class="stat-grid">
        <div class="stat"><b>${inRange.length}</b><span>交易日</span></div>
        <div class="stat"><b>${fmtOku(total)}</b><span>榜上累計成交值</span></div>
        <div class="stat"><b>${rows.length}</b><span>期間出現過的股票</span></div>
        <div class="stat"><b>${byDays.filter((r) => r.top === inRange.length).length}</b><span>天天在前 ${TOP}</span></div>
        <div class="stat"><b>${rookies.length}</b><span>期間新進榜</span></div>
        <div class="stat"><b class="sm">${esc(from)} ~ ${esc(to)}</b><span>期間</span></div>
      </div>
      <p class="note">期間由頂部的<b>日期選單</b>決定：選哪一天，就看那一天所屬的
        ${mode === 'm' ? '整個月' : '那一週（週一到週日）'}。最後一段期間通常還沒走完
        —— 上面的交易日數就是實際算進去的天數。</p>
      <p class="note"><b>「累計成交值」是「排進前 ${KEPT} 名的那幾天的成交值總和」</b>，不是這一檔
        期間內的全部成交值。本站的歷史序列只留每天前 ${KEPT} 名，排不進去的日子沒有紀錄。
        對榜上這幾檔來說差別很小（排不進前 ${KEPT} 名的日子本來就沒多少量），
        但它是個真的邊界。</p>
    </section>
    ${listCard(`${mode === 'm' ? '本月' : '本週'}累計成交值`, `取前 ${PERIOD_TOP} · 括號是進前 ${KEPT} 名的天數`,
      periodList(byValue.slice(0, PERIOD_TOP), inRange.length,
        (r) => `${r.days} 天 · 平均 ${fmtOku(r.value / r.days)}`),
      '這段期間沒有任何資料')}
    ${listCard(`進前 ${TOP} 名天數最多`, `取前 ${PERIOD_SIDE} · 同天數比累計成交值`,
      periodList(byDays.slice(0, PERIOD_SIDE), inRange.length,
        (r) => `${r.top}/${inRange.length} 天在前 ${TOP}`),
      `這段期間沒有任何一檔進過前 ${TOP}`)}
    ${listCard('期間新進榜', `第一次擠進前 ${TOP} 的那一天 · 取前 ${PERIOD_SIDE}`,
      periodList(rookies.slice(0, PERIOD_SIDE), inRange.length,
        (r) => `${r.first} 首次 · 之後 ${r.top} 天在榜`),
      `這段期間沒有任何一檔是新進榜（都是原本就在榜上的）`)}
    <details class="card explain" data-fold="period">
      <summary><h2>這一頁在講什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note">全站其他頁的維度都是「日」。一檔爆量一天就掉下去的，跟一檔連著二十天
        都排在中段的，在日維度上看起來沒差多少，<b>累計起來差很多</b> —— 這一頁就是為了
        把那個差別顯出來。「累計成交值」看錢集中在哪，「進榜天數」看誰是常客。</p>
      <p class="note">資料是 <code>docs/data/history/</code> 的轉置表（個股 → 每一天的名次與
        成交值），一整年一個檔，個股頁本來就在用、已經有快取。不用每日檔是因為一個月要
        抓二十幾個。</p>
      <p class="note">成交值大不等於漲。這三張榜講的都是<b>量</b>，不是價 ——
        量能集中的那幾檔裡，漲的跌的都有。要看價，去個股頁，或「策略 → 研究」裡的<a class="linky" href="#/entry">進榜後表現</a>。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：爆量（量放大、量創新高、而且收紅的股票）
//
// 三個條件是「同時成立」：成交量夠大（絕對量）、量創 N 日新高（相對自己的過去）、
// 收盤價高於開盤價（當天這根 K 是紅的）。前兩個講的是量，第三個講的是那些量
// 有沒有把價格推上去——只看量會把爆量下殺的出貨也算進來。
// --------------------------------------------------------------------------
const BURST_LOTS = [
  { value: 5000, label: '5 千張' },
  { value: 10000, label: '1 萬張' },
  { value: 20000, label: '2 萬張' },
  { value: 50000, label: '5 萬張' },
];

const BURST_HIGHS = [
  { value: 20, label: '20 日新高' },
  { value: 60, label: '60 日新高' },
  { value: 120, label: '120 日新高' },
];

const BURST_REDS = [
  { value: 'red', label: '只看收紅' },
  { value: 'any', label: '不限漲跌' },
];

// build_history.py 的 VOL_HIGH_MAX：再往前算對「爆量」已經沒有分辨力
const VOL_HIGH_MAX = 250;

/** 成交量新高天數。build_history.py 省略了 1（連昨天都沒超過），讀不到就是 1。 */
const volHigh = (stock) => stock.vh || 1;

const volHighLabel = (n) => `創 ${n >= VOL_HIGH_MAX ? `${VOL_HIGH_MAX}+` : n} 日新高`;

/** 成交量從股數換成張，取整數——零股湊出來的個位數在這裡沒有意義 */
const lots = (volume) => Math.round(volume / 1000);

function burstRow(stock, base) {
  const pct = stock.changePct;
  const pctText = pct === null || pct === undefined ? '' : `<em class="${trend(pct)}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</em>`;
  const price = stock.open === null || stock.open === undefined
    ? `${stock.close === null ? '' : num(stock.close, 2)} ${pctText}`
    : `開 ${num(stock.open, 2)} → 收 ${num(stock.close, 2)} ${pctText}`;
  return `<a class="row" href="#/stock/${stock.code}">
    <div class="rank"><span class="no">${stock.rank}</span>${deltaBadge(stock.rank, base ? base.rank : null)}</div>
    <div class="ident"><span class="name">${state.watch.has(stock.code) ? '<span class="star">★</span>' : ''}${esc(stock.name)}</span>
      <span class="code">${stock.code}${stock.m ? ` · ${esc(MARKET_TAGS[stock.m])}` : ''}${hasIndustry() ? ` · ${esc(industryOf(stock.code))}` : ''}</span>
      <span class="streak">${volHighLabel(volHigh(stock))}</span></div>
    <div class="figures"><span class="value">${num(lots(stock.volume), 0)} 張</span>
      <span class="price">${price}</span></div>
  </a>`;
}

/**
 * 爆量清單。開盤價是後來才加的欄位，加欄位之前抓的日子沒有——整批都沒有的時候
 * 就不要出那一欄（一整欄破折號只是佔位置）。
 */
const burstList = (stocks, baseMap) => listOf(stocks,
  (s) => burstRow(s, baseMap.get(s.code)),
  (list) => ({
    href: (s) => `#/stock/${s.code}`,
    cols: [
      col('名次', W.rank, 'w-rank',
        (s) => `<b>${s.rank}</b>${deltaBadge(s.rank, (baseMap.get(s.code) || {}).rank)}`),
      col('名稱', W.name, 'w-name', (s) => wideName(s.code, s.name, s.m)),
      ...(hasIndustry() ? [colIndustry((s) => s.code)] : []),
      col('成交量', W.lots, 'w-num w-val', (s) => `${num(lots(s.volume), 0)} 張`),
      col('量能', W.note, 'w-num w-streak', (s) => volHighLabel(volHigh(s))),
      ...(list.some((s) => s.open !== null && s.open !== undefined)
        ? [col('開盤', W.price, 'w-num', (s) => cellNum(s.open))] : []),
      col('收盤', W.price, 'w-num', (s) => cellNum(s.close)),
      col('漲跌%', W.pct, 'w-num', (s) => widePct(s.changePct)),
    ],
  }));

async function renderBurst(view) {
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(dateBack(1))]);
  const baseMap = rankMap(base);
  const minLots = state.burstLots;
  const minHigh = state.burstHigh;

  // 開盤價是後來才加的欄位，加欄位之前抓的日子沒有——那些日子分不出紅黑，
  // 收紅這個選項就不該出現在畫面上，免得看起來有篩其實沒篩。
  const hasOpen = today.stocks.some((s) => s.open !== null && s.open !== undefined);
  const onlyRed = hasOpen && state.burstRed === 'red';
  const isRed = (s) => s.open !== null && s.open !== undefined && s.close !== null && s.close > s.open;

  const big = today.stocks.filter((s) => lots(s.volume) > minLots);
  const fresh = big.filter((s) => volHigh(s) >= minHigh);
  const red = hasOpen ? fresh.filter(isRed) : [];
  const hits = (onlyRed ? red : fresh).slice().sort((a, b) => b.volume - a.volume);

  const conditions = `成交量 > ${num(minLots, 0)} 張 · 量創 ${minHigh} 日新高${onlyRed ? ' · 收盤價 > 開盤價' : ''}`;

  view.innerHTML = `
    <div class="controls">${pills('burstlots', BURST_LOTS, minLots)}${pills('bursthigh', BURST_HIGHS, minHigh)}
      ${hasOpen ? pills('burstred', BURST_REDS, state.burstRed) : ''}</div>
    ${hasOpen ? '' : `<p class="hint">${state.date} 的資料沒有開盤價（這個欄位是後來才加的），
      分不出收紅收黑，所以這一天只能篩「量夠大」與「量創新高」兩個條件。
      要補齊請執行 <code>python scripts/backfill.py --from ${state.date} --to ${state.date} --force</code>，
      再跑一次 <code>python scripts/build_history.py</code>。</p>`}
    <div class="card"><div class="stat-grid">
      <div class="stat"><b class="up">${hits.length}</b><span>符合條件</span></div>
      <div class="stat"><b>${big.length}</b><span>量 &gt; ${num(minLots, 0)} 張</span></div>
      <div class="stat"><b>${fresh.length}</b><span>其中創 ${minHigh} 日新高</span></div>
      <div class="stat"><b class="${onlyRed ? 'up' : ''}">${hasOpen ? red.length : '—'}</b>
        <span>其中收紅${hasOpen && !onlyRed ? '（未篩）' : ''}</span></div>
    </div></div>
    ${listCard(`${state.date} ${onlyRed ? '爆量收紅' : '爆量'}`, `${conditions}　依成交量排序`,
      burstList(hits, baseMap),
      `${state.date} 沒有符合這${onlyRed ? '三' : '兩'}個條件的股票，把門檻放寬看看`)}
    <details class="card explain" data-fold="burst">
      <summary><h2>這些條件在看什麼</h2></summary>
      <p class="note">「量 &gt; ${num(minLots, 0)} 張」是絕對量的門檻，濾掉小型股平常的碎量；
        「創 ${minHigh} 日新高」是拿它跟自己的過去比，同一檔股票天天都有量不算，要比前 ${minHigh} 個交易日都大才算。
        這兩個講的都是量。</p>
      <p class="note">「收盤價 &gt; 開盤價」則是另一件事：要求這些量有把價格推上去。
        量價四象限那張圖裡的右下角（爆量下殺）量也很大，但那是出貨不是進場。
        ${onlyRed
          ? `現在是<b>只看收紅</b>，這 ${fresh.length - red.length} 檔收黑的爆量股沒有列出來——
             切到「不限漲跌」就看得到，量一樣大、方向相反。`
          : `現在是<b>不限漲跌</b>，收紅與收黑的爆量股都在名單上${hasOpen ? `（其中 ${red.length} 檔收紅）` : ''}。
             切到「只看收紅」可以把爆量下殺的那一群濾掉。`}</p>
      <p class="note">⚠ 量的歷史只看得到「當天成交值前 ${KEPT} 名」的資料，沒進榜的日子一律當成量比今天小。
        對突然爆量的股票這個假設是對的（它先前連成交值前 ${KEPT} 名都排不上），
        但低價高量股平常就算量大也排不進成交值前 ${KEPT} 名，新高天數會被高估。
        新高天數最多算到 ${VOL_HIGH_MAX} 天，顯示成 ${VOL_HIGH_MAX}+ 的實際可能更長。</p>
      <p class="note">名次與 NEW／▲▼ 是成交值在${esc(scopeLabel())}裡的排名與對比前一交易日的變化，
        跟這些條件無關，只是拿來對照這檔在榜上的位置。這是條件篩選的結果，不是買賣訊號。</p>
    </details>`;
}
// --------------------------------------------------------------------------
// 分頁：均線（剛站上／剛跌破 5／10／20／60 日線）
// --------------------------------------------------------------------------
// daily 檔裡 ma／mav 兩個陣列的順序，與 build_history.py 的 MA_WINDOWS 一致
const MA_WINDOWS = [5, 10, 20, 60];
const MA_STREAK_MAX = 60;              // build_history.py 的同名常數：天數最多算到這裡
// 「近 N 個交易日內剛穿越」；0 是特例，代表不看天數、現在在那一側就算
const MA_LOOKBACKS = [1, 3, 5, 10, 0];

const MA_SIDES = [
  { value: 'up', label: '剛站上' },
  { value: 'down', label: '剛跌破' },
];

// 四條線的位置：不限／四條都收在線上／四條都收在線下
const MA_STACKS = [
  { value: 'any', label: '不限' },
  { value: 'up', label: '四線全上' },
  { value: 'down', label: '四線全下' },
];

function maAt(stock, key, win) {
  const arr = stock[key];
  const i = MA_WINDOWS.indexOf(win);
  if (!arr || i < 0 || arr[i] === undefined || arr[i] === null) return null;
  return arr[i];
}

/** 已連續站上（正）或跌破（負）幾個交易日；null 代表收盤價不連續、算不出來 */
const maRun = (stock, win) => maAt(stock, 'ma', win);
const maPrice = (stock, win) => maAt(stock, 'mav', win);

/**
 * 收在這條線之上（true）／之下（false）；null 代表這條線算不出來。
 *
 * 位置只要有均線價就判斷得出來，比「連續幾天」寬鬆——天數在資料剛好夠算均線、
 * 卻不夠往回數的日子會是 null，位置那時候仍然是確定的。
 */
function maAbove(stock, win) {
  const line = maPrice(stock, win);
  if (line === null || stock.close === null || stock.close === undefined) return null;
  return stock.close > line;
}

/** 四條線是不是全都收在同一側（dir：up 全上／down 全下）；有一條算不出來就不算 */
const maStacked = (stock, dir) => MA_WINDOWS.every((w) => maAbove(stock, w) === (dir === 'up'));

/** 這一檔是不是在近 days 個交易日內剛穿越；days 為 0 代表不限天數，只看現在在哪一側 */
function maHit(stock, win, side, days) {
  if (!days) {
    const above = maAbove(stock, win);
    return above === null ? false : above === (side === 'up');
  }
  const run = maRun(stock, win);
  if (run === null) return false;
  return side === 'up' ? run >= 1 && run <= days : run <= -1 && run >= -days;
}

// 線別已經寫在卡片標題與右側，這裡只講「第幾天」，長度才塞得進一行
function maRunLabel(run) {
  if (run === null) return '資料不足';
  const days = Math.abs(run);
  const verb = run > 0 ? '站上' : '跌破';
  if (days === 1) return `今天剛${verb}`;
  return `${verb}第 ${days >= MA_STREAK_MAX ? `${MA_STREAK_MAX}+` : days} 天`;
}

/** 四條線的一覽：▲ 收在線上、▼ 收在線下、· 資料不足 */
const maChips = (stock) =>
  MA_WINDOWS.map((w) => {
    const above = maAbove(stock, w);
    const mark = above === null ? '·' : above ? '▲' : '▼';
    return `<span class="ma-chip ${above === null ? 'flat' : above ? 'up' : 'down'}">${w}${mark}</span>`;
  }).join('');

function maRow(stock, base, win) {
  const pct = stock.changePct;
  const pctText = pct === null || pct === undefined ? '' : `<em class="${trend(pct)}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</em>`;
  const line = maPrice(stock, win);
  const bias = line ? (stock.close / line - 1) * 100 : null;
  return `<a class="row" href="#/stock/${stock.code}">
    <div class="rank"><span class="no">${stock.rank}</span>${deltaBadge(stock.rank, base ? base.rank : null)}</div>
    <div class="ident"><span class="name">${state.watch.has(stock.code) ? '<span class="star">★</span>' : ''}${esc(stock.name)}</span>
      <span class="code">${stock.code}${stock.m ? ` · ${esc(MARKET_TAGS[stock.m])}` : ''}${hasIndustry() ? ` · ${esc(industryOf(stock.code))}` : ''}</span>
      <span class="streak">${maRunLabel(maRun(stock, win))}</span>
      <span class="ma-chips">${maChips(stock)}${macdChip(stock)}</span></div>
    <div class="figures"><span class="value">${num(stock.close, 2)} ${pctText}</span>
      <span class="price">${win} 日線 ${num(line, 2)}${bias === null ? '' : ` · 乖離 <em class="${trend(bias)}">${signed(bias)}</em>`}</span></div>
  </a>`;
}

/**
 * 均線清單。手機把「狀態、四線標記」疊在名稱底下，桌面各給一欄——四線標記本來就是
 * 一排並列的記號，擠在名稱下面那行反而看不出它是一個獨立的維度。
 */
const maList = (stocks, baseMap, win) => listOf(stocks,
  (s) => maRow(s, baseMap.get(s.code), win),
  () => ({
    href: (s) => `#/stock/${s.code}`,
    cols: [
      col('名次', W.rank, 'w-rank',
        (s) => `<b>${s.rank}</b>${deltaBadge(s.rank, (baseMap.get(s.code) || {}).rank)}`),
      col('名稱', W.name, 'w-name', (s) => wideName(s.code, s.name, s.m)),
      ...(hasIndustry() ? [colIndustry((s) => s.code, true)] : []),
      col('收盤', W.price, 'w-num', (s) => cellNum(s.close)),
      col('漲跌%', W.pct, 'w-num', (s) => widePct(s.changePct)),
      col(`${win} 日線`, W.price, 'w-num', (s) => cellNum(maPrice(s, win))),
      col('乖離', W.pct, 'w-num', (s) => {
        const line = maPrice(s, win);
        const bias = line ? (s.close / line - 1) * 100 : null;
        return bias === null ? '—' : `<em class="${trend(bias)}">${signed(bias)}</em>`;
      }),
      col('狀態', W.note, 'w-num w-streak', (s) => maRunLabel(maRun(s, win))),
      col('均線與 MACD', W.chipsMacd, 'w-chips',
        (s) => `${maChips(s)}${macdChip(s)}`),
    ],
  }));

/**
 * 四條線 ×「近 1／3／5／10 日」的檔數矩陣，每一格都是可以按的選擇鈕。
 * 一眼看得出「今天是誰在穿越」——某一格特別多，那條線就是今天的分水嶺。
 */
function maMatrix(pool, side) {
  const verb = side === 'up' ? '站上' : '跌破';
  const head = MA_LOOKBACKS.map((d) => `<div class="head">${maSpanLabel(d)}</div>`).join('');
  const body = MA_WINDOWS.map((w) => {
    const cells = MA_LOOKBACKS.map((d) => {
      const on = w === state.maWindow && d === state.maDays;
      const count = pool.filter((s) => maHit(s, w, side, d)).length;
      return `<button class="pill cell ${on ? 'active' : ''}" data-maline="${w}" data-madays="${d}"
        aria-label="${maSpanLabel(d)}${verb} ${w} 日線">${count}</button>`;
    }).join('');
    return `<div class="rowlab">${w} 日線</div>${cells}`;
  }).join('');
  return `<div class="matrix"><div class="rowlab"></div>${head}${body}</div>`;
}

/** 矩陣欄名：0 是「不限天數、現在就在那一側」 */
const maSpanLabel = (days) => (days ? `近 ${days} 日` : '不限');

/** 同一件事寫成句子時的說法：「近 3 日站上」／「目前站上」 */
const maSpanText = (days) => (days ? `近 ${days} 日` : '目前');

async function renderMa(view) {
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(dateBack(1))]);
  const baseMap = rankMap(base);
  const win = state.maWindow;
  const days = state.maDays;
  const side = state.maSide;
  const stack = state.maStack;
  const zone = state.maZone;
  const verb = side === 'up' ? '站上' : '跌破';
  const span = maSpanText(days);

  const board = today.stocks.filter((s) => s.rank <= TOP);
  const above = board.filter((s) => maAbove(s, win) === true).length;
  const below = board.filter((s) => maAbove(s, win) === false).length;
  const unknown = board.length - above - below;
  const allUp = board.filter((s) => maStacked(s, 'up')).length;
  const zoneUp = board.filter((s) => macdZoned(s, 'up')).length;
  // 柱正、DIF 卻還是負的——用來說明「柱的零軸」與「DIF 的零軸」是兩回事
  const zoneSplit = board.filter((s) => {
    const m = macdOf(s);
    return m ? macdAbove(m) && macdDif(m) < 0 : false;
  }).length;

  // 這一天完全沒有均線資料：多半是收盤價還沒回補到這麼早，講清楚怎麼補
  if (above + below === 0) {
    view.innerHTML = `<p class="hint">${state.date} 沒有均線資料。</p>
      <section class="card"><h2>要怎麼補</h2>
        <p class="note">均線要連續的收盤價才算得準，用的是 <code>docs/data/close/</code> 底下的全市場收盤價
          （排行用的 <code>daily/</code> 只留前 ${KEPT} 名，中間掉出榜的日子是空的，湊不出連續的價）。
          這份檔案是後來才加的，先前回補過的日子只有排行、沒有收盤價。</p>
        <p class="note">補這一天要連同它之前的 ${Math.max(...MA_WINDOWS) + Math.max(...MA_LOOKBACKS)} 個交易日一起補，
          60 日線才算得出來：<code>python scripts/backfill.py --to ${state.date} --days 170</code>，
          再跑一次 <code>python scripts/build_history.py</code>。</p>
      </section>`;
    return;
  }

  // 四線與 MACD 兩個篩選先套在池子上，矩陣的每一格與下面的清單都只算這個池子裡的
  const pool = board
    .filter((s) => stack === 'any' || maStacked(s, stack))
    .filter((s) => zone === 'any' || macdZoned(s, zone));
  const picked = [
    stack === 'any' ? '' : stack === 'up' ? '四線全上' : '四線全下',
    zone === 'any' ? '' : zone === 'up' ? '已黃金交叉' : '已死亡交叉',
  ].filter(Boolean);
  const pickedText = picked.length ? `　${picked.join('、')}` : '';
  const hits = pool
    .filter((s) => maHit(s, win, side, days))
    .sort((a, b) => Math.abs(maRun(a, win) || MA_STREAK_MAX + 1) - Math.abs(maRun(b, win) || MA_STREAK_MAX + 1)
      || a.rank - b.rank);

  view.innerHTML = `
    <div class="controls">${pills('maside', MA_SIDES, side)}${pills('mastack', MA_STACKS, stack)}</div>
    <div class="controls">${pills('mazone', MACD_ZONES, zone)}</div>
    <section class="card">
      <h2>${side === 'up' ? '剛站上' : '剛跌破'}${pickedText}
        <small>幾檔在近 N 個交易日內穿越，按數字換清單</small></h2>
      <div class="matrix-box">${maMatrix(pool, side)}</div>
    </section>
    <div class="card"><div class="stat-grid">
      <div class="stat"><b class="${side === 'up' ? 'up' : 'down'}">${hits.length}</b>
        <span>${span}${verb} ${win} 日線</span></div>
      <div class="stat"><b class="up">${above}</b><span>收在 ${win} 日線上</span></div>
      <div class="stat"><b class="down">${below}</b><span>收在 ${win} 日線下</span></div>
      <div class="stat"><b class="up">${allUp}</b><span>四線全上</span></div>
      <div class="stat"><b class="up">${zoneUp}</b><span>已黃金交叉</span></div>
      <div class="stat"><b>${unknown}</b><span>${win} 日線資料不足</span></div>
    </div></div>
    ${listCard(`${state.date} ${span}${verb} ${win} 日線${pickedText}`,
      `榜上前 ${TOP} 名　${days ? '穿越越新的排越前面' : '天數短的排前面'}`,
      maList(hits, baseMap, win),
      `${state.date} 榜上沒有${picked.length ? `${picked.join('、')}、而且` : ''}${span}${verb} ${win} 日線的股票，把天數或線別換一個看看`)}
    <details class="card explain" data-fold="ma">
      <summary><h2>這一頁在看什麼</h2></summary>
      <p class="note">均線是收盤價的算術平均：${win} 日線就是含今天在內最近 ${win} 個交易日的收盤均價。
        「站上」是收盤價高於均線，「跌破」是收盤價不高於均線（剛好相等算在跌破那一側）。
        「近 N 日」數的是連續站上／跌破的天數：1 是今天剛穿越，3 是今天為穿越後的第 3 天——
        中間只要收回線的另一側，天數就重新起算。最後一欄的「不限」不看天數，是現在就收在那一側的全部。</p>
      <p class="note">每一列的 ${MA_WINDOWS.join('／')} 標記是這四條線各自的位置（▲ 收在線上、▼ 收在線下、· 資料不足），
        上面那排「四線全上／全下」就是拿這四個標記在篩：四個都 ▲ 代表短中長期的均線全在腳下，今天有 ${allUp} 檔。
        四條線裡只要有一條算不出來就不算數。乖離是收盤價離這條均線幾 %。</p>
      <p class="note">列尾的 MACD 標記與上面那排「已黃金交叉／已死亡交叉」，是把 MACD 頁的判斷借過來當第二個篩子。
        看的是柱（DIF − DEA）在零軸的哪一側：柱是正的代表 DIF 還在 DEA 之上，也就是<b>還停在黃金交叉後的那一側</b>，
        今天榜上有 ${zoneUp} 檔。「已」字是在說這是狀態不是事件——交叉可能是今天，也可能是二十天前；
        要找剛發生的那幾檔請到 MACD 頁按「近 N 日」。</p>
      <p class="note">⚠ 這裡的零軸是<b>柱</b>的零軸，不是 DIF 的零軸。兩者常被混為一談：
        柱翻正只代表短期動能追過了自己的均值，DIF 仍可能是負的（12 日 EMA 還壓在 26 日 EMA 底下、中期還沒翻多）。
        這兩件事在同一天各走各的很常見——今天榜上就有 ${zoneSplit} 檔是柱正、DIF 負。</p>
      <p class="note">兩個篩子是<b>疊加</b>的，矩陣裡的每一格也跟著只算篩過的池子——
        「近 3 日剛站上 20 日線」再加「已黃金交叉」，就是價格剛翻上均線、動能也還在交叉後那一側的那一群。
        條件疊起來命中數掉得很快，列出 0 檔多半是篩太緊，不是今天沒有訊號。</p>
      <p class="note">MACD 要 60 個連續交易日才算得出來，比 60 日線還嚴一點；算不出來的標成 · ，
        一旦選了「已黃金交叉／已死亡交叉」就會被篩掉——這一頁本來看得到的檔，套上 MACD 篩選後會少一批。</p>
      <p class="note">均線要連續的收盤價才算得準，所以這一頁吃的是 <code>docs/data/close/</code> 的全市場收盤價，
        不是排行的前 ${KEPT} 名。中間停牌、剛上市、或收盤價還沒回補到那麼早的，一律標成「資料不足」而不硬算——
        今天榜上的 ${win} 日線有 ${unknown} 檔是這種情況。</p>
      <p class="note">⚠ 收盤價沒有還原權值。除權息當天價格會跳空往下、均線卻還帶著除息前的價位，
        那一天的「跌破」可能只是除息造成的。</p>
      <p class="note">名次與 NEW／▲▼ 是成交值在${esc(scopeLabel())}裡的排名與對比前一交易日的變化，跟均線無關。
        這是條件篩選的結果，不是買賣訊號。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：MACD（黃金交叉／死亡交叉，以及明後天要收在多少才會交叉）
// --------------------------------------------------------------------------
// 平滑係數，與 build_history.py 的 MACD_FAST／MACD_SLOW／MACD_SIGNAL 一致
const MACD_A_FAST = 2 / (12 + 1);
const MACD_A_SLOW = 2 / (26 + 1);
const MACD_A_SIGNAL = 2 / (9 + 1);

// 台股單日漲跌幅上限。明天再怎麼走也只能走這麼多，要價超過這個幅度才交叉的就不必列
const PRICE_LIMIT = 10;

const MACD_SIDES = [
  { value: 'up', label: '黃金交叉' },
  { value: 'down', label: '死亡交叉' },
];

// 時點：數字是「已經交叉，且在近 N 個交易日內」，d1／d2 是還沒交叉的明天與後天
const MACD_WHENS = [
  { value: '1', label: '近 1 日' },
  { value: '3', label: '近 3 日' },
  { value: '5', label: '近 5 日' },
  { value: '10', label: '近 10 日' },
  { value: 'd1', label: '明天' },
  { value: 'd2', label: '後天' },
];

/** 柱狀值不是百分比，signed() 會多一個 % —— 這裡自己帶正負號 */
const macdNum = (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`;

function macdOf(stock) {
  const m = stock.macd;
  if (!m) return null;
  return { fast: m[0], slow: m[1], dea: m[2], run: m[3] === undefined ? null : m[3] };
}

const macdDif = (m) => m.fast - m.slow;
const macdHist = (m) => macdDif(m) - m.dea;
/** 柱在零軸上＝DIF 在 DEA 之上；等於零算在下面那一側，與均線的處理一致 */
const macdAbove = (m) => macdHist(m) > 0;

// 柱在零軸的哪一側——給均線頁當交叉篩選用的，和均線頁的 MA_STACKS 是對稱的一對：
// 兩邊都是拿對方的「現在站在哪一側」當篩子，不再多帶一套天數進來。
//
// 標籤寫「已黃金交叉」而不是「柱在零軸上」：MACD 圖上有兩條線都能叫零軸，
// 柱的零軸（DIF 在不在 DEA 之上）和 DIF 自己的零軸（12 日 EMA 在不在 26 日 EMA 之上）
// 是兩回事，榜上經常有幾十檔柱是正的、DIF 卻還是負的。這裡篩的一直是前者，
// 也就是「還在交叉後的那一側」——「已」字是在說這是狀態，不是今天剛發生的事件。
const MACD_ZONES = [
  { value: 'any', label: '不限' },
  { value: 'up', label: '已黃金交叉' },
  { value: 'down', label: '已死亡交叉' },
];

/** 柱在指定那一側（dir：up 零軸上／down 零軸下）；沒有 MACD 就不算數 */
function macdZoned(stock, dir) {
  const m = macdOf(stock);
  return m ? macdAbove(m) === (dir === 'up') : false;
}

/** 給均線頁的一枚 chip，語彙跟四線標記一致：▲ 柱在零軸上、▼ 在零軸下、· 資料不足 */
function macdChip(stock) {
  const m = macdOf(stock);
  const cls = !m ? 'flat' : macdAbove(m) ? 'up' : 'down';
  const mark = !m ? '·' : macdAbove(m) ? '▲' : '▼';
  return `<span class="ma-chip ${cls}">MACD${mark}</span>`;
}

/** 把 MACD 往後推一天，假設那天收在 price */
function macdAdvance(m, price) {
  const fast = m.fast + MACD_A_FAST * (price - m.fast);
  const slow = m.slow + MACD_A_SLOW * (price - m.slow);
  return { fast, slow, dea: m.dea + MACD_A_SIGNAL * (fast - slow - m.dea) };
}

/**
 * 下一個交易日收在多少，DIF 會剛好等於 DEA——也就是交叉的臨界價。
 *
 * 這不是預測，是解一條一元一次方程式：三條 EMA 都是「舊值 × 常數 ＋ 新收盤價 × 常數」，
 * 所以 DIF − DEA 對明天的收盤價是線性的，臨界價直接寫得出來。
 */
function macdCrossPrice(m) {
  const carried = (1 - MACD_A_FAST) * m.fast - (1 - MACD_A_SLOW) * m.slow;
  return (m.dea - carried) / (MACD_A_FAST - MACD_A_SLOW);
}

/**
 * 還沒交叉的股票，第 step 個交易日（1 明天、2 後天）要收在多少才會交叉。
 * 後天那一版把明天當成平盤，不然兩個未知數解不出一個答案。
 * 回傳 null 代表：沒有 MACD、今天已經在那一側了，或要價超過漲跌停。
 */
function macdOutlook(stock, side, step) {
  const m = macdOf(stock);
  if (!m || stock.close === null || stock.close === undefined) return null;
  const want = side === 'up';
  if (macdAbove(m) === want) return null;              // 今天就已經在那一側

  let cur = m;
  if (step === 2) {
    cur = macdAdvance(m, stock.close);
    if (macdAbove(cur) === want) return null;          // 明天平盤就會交叉，那是「明天」的事
  }
  const target = macdCrossPrice(cur);
  const need = (target / stock.close - 1) * 100;
  if (want ? need > PRICE_LIMIT : need < -PRICE_LIMIT) return null;
  return { target, need };
}

/** 已經交叉，而且是在近 days 個交易日內 */
function macdCrossed(stock, side, days) {
  const m = macdOf(stock);
  if (!m || m.run === null) return false;
  return side === 'up' ? m.run >= 1 && m.run <= days : m.run <= -1 && m.run >= -days;
}

/** 某個時點的選股結果，清單與 pill 上的檔數都用它 */
function macdPick(pool, side, when) {
  if (when === 'd1' || when === 'd2') {
    const step = when === 'd1' ? 1 : 2;
    return pool
      .map((s) => ({ stock: s, outlook: macdOutlook(s, side, step) }))
      .filter((x) => x.outlook)
      // 要走的幅度越小越前面：黃金交叉是越小越容易，死亡交叉則是越接近 0 越容易
      .sort((a, b) => (side === 'up' ? a.outlook.need - b.outlook.need : b.outlook.need - a.outlook.need))
      .map((x) => ({ ...x.stock, outlook: x.outlook }));
  }
  const days = Number(when);
  return pool
    .filter((s) => macdCrossed(s, side, days))
    .sort((a, b) => Math.abs(macdOf(a).run) - Math.abs(macdOf(b).run) || a.rank - b.rank);
}

function macdStateLabel(stock, side) {
  const m = macdOf(stock);
  if (!m) return '資料不足';
  if (stock.outlook) return `尚未交叉 · 柱 ${macdNum(macdHist(m))}`;
  if (m.run === null) return `柱 ${macdNum(macdHist(m))} · 天數不足`;
  const days = Math.abs(m.run);
  const name = m.run > 0 ? '黃金交叉' : '死亡交叉';
  if (days === 1) return `今天剛${name}`;
  return `${name}第 ${days >= MA_STREAK_MAX ? `${MA_STREAK_MAX}+` : days} 天`;
}

function macdRow(stock, base, side, when) {
  const m = macdOf(stock);
  const pct = stock.changePct;
  const pctText = pct === null || pct === undefined ? '' : `<em class="${trend(pct)}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</em>`;
  const detail = stock.outlook
    ? `${when === 'd1' ? '明天' : '後天'}收${side === 'up' ? ' ≥ ' : ' ≤ '}${num(stock.outlook.target, 2)}
       · <em class="${trend(stock.outlook.need)}">${signed(stock.outlook.need)}</em>`
    : `DIF ${num(macdDif(m), 2)} · DEA ${num(m.dea, 2)}`;
  return `<a class="row" href="#/stock/${stock.code}">
    <div class="rank"><span class="no">${stock.rank}</span>${deltaBadge(stock.rank, base ? base.rank : null)}</div>
    <div class="ident"><span class="name">${state.watch.has(stock.code) ? '<span class="star">★</span>' : ''}${esc(stock.name)}</span>
      <span class="code">${stock.code}${stock.m ? ` · ${esc(MARKET_TAGS[stock.m])}` : ''}${hasIndustry() ? ` · ${esc(industryOf(stock.code))}` : ''}</span>
      <span class="streak">${macdStateLabel(stock, side)}</span>
      <span class="ma-chips">${maChips(stock)}</span></div>
    <div class="figures"><span class="value">${num(stock.close, 2)} ${pctText}</span>
      <span class="price">${detail}</span></div>
  </a>`;
}

/**
 * MACD 清單。「近 N 日」看的是已經交叉的那幾檔，右邊該給 DIF／DEA；「明天／後天」
 * 看的是還沒交叉的，右邊該給臨界價與還要走幾 %。手機版把兩者塞進同一行小字，桌面
 * 直接換欄——同一批資料裡不會兩種混在一起，所以看整批的第一筆就決定得了。
 */
const macdList = (stocks, baseMap, side, when) => listOf(stocks,
  (s) => macdRow(s, baseMap.get(s.code), side, when),
  (list) => ({
    href: (s) => `#/stock/${s.code}`,
    cols: [
      col('名次', W.rank, 'w-rank',
        (s) => `<b>${s.rank}</b>${deltaBadge(s.rank, (baseMap.get(s.code) || {}).rank)}`),
      col('名稱', W.name, 'w-name', (s) => wideName(s.code, s.name, s.m)),
      ...(hasIndustry() ? [colIndustry((s) => s.code)] : []),
      col('收盤', W.price, 'w-num', (s) => cellNum(s.close)),
      col('漲跌%', W.pct, 'w-num', (s) => widePct(s.changePct)),
      col('狀態', W.note, 'w-num w-streak', (s) => macdStateLabel(s, side)),
      ...(list.some((s) => s.outlook) ? [
        col(`${when === 'd1' ? '明天' : '後天'}臨界`, W.price, 'w-num',
          (s) => (s.outlook ? cellNum(s.outlook.target) : '—')),
        col('還要走', W.pct, 'w-num',
          (s) => (s.outlook ? `<em class="${trend(s.outlook.need)}">${signed(s.outlook.need)}</em>` : '—')),
      ] : [
        col('DIF', W.pct, 'w-num',
          (s) => { const m = macdOf(s); return m ? cellNum(macdDif(m)) : '—'; }),
        col('DEA', W.pct, 'w-num',
          (s) => { const m = macdOf(s); return m ? cellNum(m.dea) : '—'; }),
      ]),
      col('均線', W.chips, 'w-chips', (s) => maChips(s)),
    ],
  }));

async function renderMacd(view) {
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(dateBack(1))]);
  const baseMap = rankMap(base);
  const side = state.macdSide;
  const when = state.macdWhen;
  const stack = state.macdStack;
  const name = side === 'up' ? '黃金交叉' : '死亡交叉';

  const board = today.stocks.filter((s) => s.rank <= TOP);
  const withMacd = board.filter((s) => macdOf(s));
  const above = withMacd.filter((s) => macdAbove(macdOf(s))).length;
  const allUp = withMacd.filter((s) => maStacked(s, 'up')).length;

  if (!withMacd.length) {
    view.innerHTML = `<p class="hint">${state.date} 沒有 MACD 資料。</p>
      <section class="card"><h2>要怎麼補</h2>
        <p class="note">MACD 是三條 EMA 疊出來的，EMA 沒有真正的起點，得從連續的收盤價一路遞推。
          連續資料少於 60 個交易日就不出數字，寧可空著也不給一個還帶著起點味道的值。</p>
        <p class="note">補收盤價：<code>python scripts/backfill.py --to ${state.date} --days 170</code>，
          再跑一次 <code>python scripts/build_history.py</code>。要看更早的日期就把天數再加大。</p>
      </section>`;
    return;
  }

  const pool = stack === 'any' ? withMacd : withMacd.filter((s) => maStacked(s, stack));
  const stackText = stack === 'any' ? '' : `　${stack === 'up' ? '四線全上' : '四線全下'}`;
  const whens = MACD_WHENS.map((w) => ({
    ...w,
    label: `${w.label} ${macdPick(pool, side, w.value).length}`,
  }));
  const hits = macdPick(pool, side, when);
  const forecast = when === 'd1' || when === 'd2';
  const title = forecast
    ? `${when === 'd1' ? '明天' : '後天'}可能${name}`
    : `近 ${when} 日${name}`;

  view.innerHTML = `
    <div class="controls">${pills('macdside', MACD_SIDES, side)}${pills('macdstack', MA_STACKS, stack)}</div>
    <div class="controls">${pills('macdwhen', whens, when)}</div>
    <div class="card"><div class="stat-grid">
      <div class="stat"><b class="${side === 'up' ? 'up' : 'down'}">${hits.length}</b><span>${title}</span></div>
      <div class="stat"><b class="up">${above}</b><span>柱在零軸上</span></div>
      <div class="stat"><b class="down">${withMacd.length - above}</b><span>柱在零軸下</span></div>
      <div class="stat"><b class="up">${allUp}</b><span>四線全上</span></div>
      <div class="stat"><b>${board.length - withMacd.length}</b><span>資料不足</span></div>
    </div></div>
    ${listCard(`${state.date} ${title}${stackText}`,
      forecast
        ? `榜上前 ${TOP} 名　${when === 'd2' ? '明天以平盤計　' : ''}要走的幅度小的排前面`
        : `榜上前 ${TOP} 名　交叉越新的排越前面`,
      macdList(hits, baseMap, side, when),
      forecast
        ? `${state.date} 榜上沒有一檔${stackText ? `${stackText.trim()}、` : ''}在漲跌停範圍內${when === 'd1' ? '明天' : '後天'}就會${name}的`
        : `${state.date} 榜上沒有${stackText ? `${stackText.trim()}、而且` : ''}近 ${when} 日${name}的股票，把天數放寬看看`)}
    <details class="card explain" data-fold="macd">
      <summary><h2>這一頁在看什麼</h2></summary>
      <p class="note">DIF 是 12 日與 26 日 EMA 的差，DEA 是 DIF 的 9 日 EMA，柱狀圖是 DIF − DEA。
        柱由負轉正就是黃金交叉、由正轉負就是死亡交叉；柱剛好為 0 算在死亡交叉那一側。
        「近 N 日」與均線頁同一套算法：1 是今天剛交叉，3 是交叉後的第 3 天。</p>
      <p class="note"><b>「明天」「後天」不是預測，是解方程式。</b>三條 EMA 都是「舊值 × 常數 ＋ 新收盤價 × 常數」，
        所以「明天的柱要等於 0」是一條一元一次方程式，臨界價直接算得出來——清單上的
        「明天收 ≥ 某價」就是那個解，右邊的百分比是它離今天收盤價多遠。
        負的代表<b>連平盤或下跌都會交叉</b>，那是最接近成真的一群。</p>
      <p class="note">後天那一版多了一個假設：<b>明天以平盤計</b>。兩天有兩個未知數，不假設一個就解不出來。
        兩邊都只列漲跌停 ±${PRICE_LIMIT}% 走得到的，走不到的當作明天不可能發生。
        ETF 與部分商品沒有 ${PRICE_LIMIT}% 的限制，這個門檻對它們是保守了一點。</p>
      <p class="note">MACD 是三條 EMA 疊出來的，EMA 沒有真正的起點，要連續的收盤價跑夠久才穩，
        所以連續資料少於 60 個交易日的不出數字——今天榜上有 ${board.length - withMacd.length} 檔是這種情況。
        ⚠ 收盤價沒有還原權值，除權息當天的跳空會直接反映在 EMA 上。</p>
      <p class="note">每一列的 ${MA_WINDOWS.join('／')} 標記是四條均線的位置（▲ 收在線上、▼ 收在線下、· 資料不足），
        上面那排「四線全上／全下」就是拿這四個標記在篩，篩完連時點那排的計數也一起跟著縮：
        「近 3 日黃金交叉」再加「四線全上」，就是動能剛翻正、價格也已經站上短中長期均線的那一群，
        今天榜上四線全上的有 ${allUp} 檔。四條線裡只要有一條算不出來就不算數，條件疊起來命中數會掉得很快。</p>
        名次與 NEW／▲▼ 是成交值在${esc(scopeLabel())}裡的排名與對比前一交易日的變化。
        這是條件篩選與算術的結果，不是買賣訊號。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：RSI（剛穿過 70／50／30 的，以及明天要收在多少才會穿過去）
//
// 跟 MACD 頁同一個骨架，差在說明：這一頁的每個選項旁邊都擺回測結果（BACKTEST.md 2026-10-14）。
// 教科書的 RSI 在台股是反的——跌破 30 不是買點、上穿 70 不是賣點——所以這裡不寫「超買」「超賣」，
// 只寫穿過了哪條線，以及歷史上之後通常怎麼走。
// --------------------------------------------------------------------------
const RSI_N = 14;                        // 與 build_history.py 的 RSI_N 一致
const RSI_LEVELS = [70, 50, 30];         // 與 build_history.py 的 RSI_LEVELS 同順序

const RSI_LINES = RSI_LEVELS.map((v) => ({ value: String(v), label: `${v} 線` }));

/** 方向的說法跟著線走：70 是「上穿／跌回」，30 是「回升／跌破」 */
function rsiSides(line) {
  const name = {
    70: ['上穿 70', '從 70 上跌回'],
    50: ['上穿 50', '跌破 50'],
    30: ['從 30 下回升', '跌破 30'],
  }[line];
  return [{ value: 'up', label: name[0] }, { value: 'down', label: name[1] }];
}

const RSI_WHENS = [
  { value: '1', label: '近 1 日' },
  { value: '3', label: '近 3 日' },
  { value: '5', label: '近 5 日' },
  { value: '10', label: '近 10 日' },
  { value: 'd1', label: '明天' },
];

// 回測（5 年、訊號日隔天開盤進場、減全體普通股等權平均）：之後 20 個交易日的超額。
// tone：up 之後較強／down 之後較弱／flat 沒有差別
const RSI_BACKTEST = {
  '70up': { tone: 'flat', text: '之後 20 日超額 +0.51%（t 1.9），不顯著——上穿 70 不是賣點。衝上 80 的是 +1.88%（t 4.1），但贏過中位數的只有 48%，靠少數大漲股撐起來' },
  '70down': { tone: 'flat', text: '之後 20 日超額 +0.20%（t 0.9）——從 70 上回落之後沒有變弱，不是賣點' },
  '50up': { tone: 'down', text: '之後 20 日超額 −0.44%（t −3.0）——中線上穿沒有用，短線反而落後' },
  '50down': { tone: 'flat', text: '之後 20 日超額 −0.21%（t −1.9），不顯著' },
  '30up': { tone: 'down', text: '之後 20 日超額 −0.96%（t −3.8）——教科書的買點，在台股之後反而繼續落後' },
  '30down': { tone: 'down', text: '之後 20 日超額 −0.84%（t −3.2）——是弱勢延續，不是反彈；跌破 20 的也沒有反彈' },
};

function rsiOf(stock) {
  const r = stock.rsi;
  if (!r) return null;
  const [u, d] = r;
  return {
    u, d,
    runs: r.slice(2).map((v) => (v === undefined ? null : v)),
    value: d === 0 ? 100 : 100 - 100 / (1 + u / d),
  };
}

/** 已經穿過，而且是在近 days 個交易日內 */
function rsiCrossed(stock, line, side, days) {
  const r = rsiOf(stock);
  const run = r ? r.runs[RSI_LEVELS.indexOf(Number(line))] : null;
  if (run === null || run === undefined) return false;
  return side === 'up' ? run >= 1 && run <= days : run <= -1 && run >= -days;
}

/**
 * 還沒穿過的股票，明天要收在多少才會穿過 line。
 *
 * 跟 MACD 一樣是解方程式：Wilder 平滑是「舊平均 × 13/14 ＋ 今天的漲（或跌）幅 × 1/14」，
 * 明天只會動到漲、跌其中一邊，所以 RSI = line 解得出明天的漲跌幅。
 * 平盤的話兩邊一起 × 13/14，RSI 不變——所以沒有「後天」：明天平盤，後天要走的跟明天幾乎一樣。
 * 回傳 null：沒有 RSI、已經在那一側，或要走的超過漲跌停。
 */
function rsiOutlook(stock, line, side) {
  const r = rsiOf(stock);
  if (!r || stock.close === null || stock.close === undefined) return null;
  const want = side === 'up';
  const level = Number(line);
  if ((r.value > level) === want) return null;
  const k = level / (100 - level);                       // 平均漲幅 ÷ 平均跌幅 要等於這個數
  const n1 = RSI_N - 1;
  const need = want ? k * n1 * r.d - n1 * r.u : -(n1 * r.u / k - n1 * r.d);
  if (want ? need > PRICE_LIMIT : need < -PRICE_LIMIT) return null;
  return { target: stock.close * (1 + need / 100), need };
}

function rsiPick(pool, line, side, when) {
  if (when === 'd1') {
    return pool
      .map((s) => ({ stock: s, outlook: rsiOutlook(s, line, side) }))
      .filter((x) => x.outlook)
      .sort((a, b) => Math.abs(a.outlook.need) - Math.abs(b.outlook.need))
      .map((x) => ({ ...x.stock, outlook: x.outlook }));
  }
  const i = RSI_LEVELS.indexOf(Number(line));
  return pool
    .filter((s) => rsiCrossed(s, line, side, Number(when)))
    .sort((a, b) => Math.abs(rsiOf(a).runs[i]) - Math.abs(rsiOf(b).runs[i]) || a.rank - b.rank);
}

/** 狀態（不含 RSI 數值）：今天剛穿過、在線上第幾天、尚未穿過 */
function rsiRunLabel(stock, line) {
  const r = rsiOf(stock);
  if (!r) return '資料不足';
  if (stock.outlook) return `尚未穿過 ${line}`;
  const run = r.runs[RSI_LEVELS.indexOf(Number(line))];
  if (run === null) return '天數不足';
  const days = Math.abs(run);
  if (days === 1) return `今天剛${run > 0 ? '上穿' : '跌破'} ${line}`;
  return `${line} ${run > 0 ? '以上' : '以下'}第 ${days >= MA_STREAK_MAX ? `${MA_STREAK_MAX}+` : days} 天`;
}

function rsiRow(stock, base, line, side) {
  const r = rsiOf(stock);
  const pct = stock.changePct;
  const pctText = pct === null || pct === undefined ? '' : `<em class="${trend(pct)}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</em>`;
  const detail = stock.outlook
    ? `明天收${side === 'up' ? ' ≥ ' : ' ≤ '}${num(stock.outlook.target, 2)}
       · <em class="${trend(stock.outlook.need)}">${signed(stock.outlook.need)}</em>`
    : `RSI ${num(r.value, 1)}`;
  return `<a class="row" href="#/stock/${stock.code}">
    <div class="rank"><span class="no">${stock.rank}</span>${deltaBadge(stock.rank, base ? base.rank : null)}</div>
    <div class="ident"><span class="name">${state.watch.has(stock.code) ? '<span class="star">★</span>' : ''}${esc(stock.name)}</span>
      <span class="code">${stock.code}${stock.m ? ` · ${esc(MARKET_TAGS[stock.m])}` : ''}${hasIndustry() ? ` · ${esc(industryOf(stock.code))}` : ''}</span>
      <span class="streak">RSI ${num(r.value, 1)} · ${rsiRunLabel(stock, line)}</span>
      <span class="ma-chips">${maChips(stock)}</span></div>
    <div class="figures"><span class="value">${num(stock.close, 2)} ${pctText}</span>
      <span class="price">${detail}</span></div>
  </a>`;
}

const rsiList = (stocks, baseMap, line, side) => listOf(stocks,
  (s) => rsiRow(s, baseMap.get(s.code), line, side),
  (list) => ({
    href: (s) => `#/stock/${s.code}`,
    cols: [
      col('名次', W.rank, 'w-rank',
        (s) => `<b>${s.rank}</b>${deltaBadge(s.rank, (baseMap.get(s.code) || {}).rank)}`),
      col('名稱', W.name, 'w-name', (s) => wideName(s.code, s.name, s.m)),
      ...(hasIndustry() ? [colIndustry((s) => s.code)] : []),
      col('收盤', W.price, 'w-num', (s) => cellNum(s.close)),
      col('漲跌%', W.pct, 'w-num', (s) => widePct(s.changePct)),
      col('RSI', W.pct, 'w-num', (s) => num(rsiOf(s).value, 1)),
      col('狀態', W.note, 'w-num w-streak', (s) => rsiRunLabel(s, line)),
      ...(list.some((s) => s.outlook) ? [
        col('明天臨界', W.price, 'w-num', (s) => (s.outlook ? cellNum(s.outlook.target) : '—')),
        col('還要走', W.pct, 'w-num',
          (s) => (s.outlook ? `<em class="${trend(s.outlook.need)}">${signed(s.outlook.need)}</em>` : '—')),
      ] : []),
      col('均線', W.chips, 'w-chips', (s) => maChips(s)),
    ],
  }));

async function renderRsi(view) {
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(dateBack(1))]);
  const baseMap = rankMap(base);
  const line = state.rsiLine;
  const side = state.rsiSide;
  const when = state.rsiWhen;
  const stack = state.rsiStack;
  const sides = rsiSides(line);
  const name = sides.find((s) => s.value === side).label;

  const board = today.stocks.filter((s) => s.rank <= TOP);
  const withRsi = board.filter((s) => rsiOf(s));
  const hot = withRsi.filter((s) => rsiOf(s).value >= 70).length;
  const cold = withRsi.filter((s) => rsiOf(s).value <= 30).length;

  if (!withRsi.length) {
    view.innerHTML = `<p class="hint">${state.date} 沒有 RSI 資料。</p>
      <section class="card"><h2>要怎麼補</h2>
        <p class="note">RSI 用 Wilder 平滑，跟 EMA 一樣沒有真正的起點，連續資料少於 60 個交易日就不出數字。</p>
        <p class="note">補收盤價：<code>python scripts/backfill.py --to ${state.date} --days 170</code>，
          再跑一次 <code>python scripts/build_history.py</code>。</p>
      </section>`;
    return;
  }

  const pool = stack === 'any' ? withRsi : withRsi.filter((s) => maStacked(s, stack));
  const stackText = stack === 'any' ? '' : `　${stack === 'up' ? '四線全上' : '四線全下'}`;
  const whens = RSI_WHENS.map((w) => ({ ...w, label: `${w.label} ${rsiPick(pool, line, side, w.value).length}` }));
  const hits = rsiPick(pool, line, side, when);
  const forecast = when === 'd1';
  const title = forecast ? `明天可能${name}` : `近 ${when} 日${name}`;
  const bt = RSI_BACKTEST[`${line}${side}`];

  view.innerHTML = `
    <div class="controls">${pills('rsiline', RSI_LINES, line)}${pills('rsiside', sides, side)}</div>
    <div class="controls">${pills('rsiwhen', whens, when)}${pills('rsistack', MA_STACKS, stack)}</div>
    <div class="card"><div class="stat-grid">
      <div class="stat"><b class="${side === 'up' ? 'up' : 'down'}">${hits.length}</b><span>${title}</span></div>
      <div class="stat"><b class="up">${hot}</b><span>RSI ≥ 70</span></div>
      <div class="stat"><b class="down">${cold}</b><span>RSI ≤ 30</span></div>
      <div class="stat"><b>${board.length - withRsi.length}</b><span>資料不足</span></div>
    </div>
    <p class="note rsi-bt rsi-bt--${bt.tone}"><b>回測：${esc(name)}</b>　${esc(bt.text)}</p></div>
    ${listCard(`${state.date} ${title}${stackText}`,
      forecast ? `榜上前 ${TOP} 名　要走的幅度小的排前面` : `榜上前 ${TOP} 名　穿越越新的排越前面`,
      rsiList(hits, baseMap, line, side),
      forecast
        ? `${state.date} 榜上沒有一檔${stackText ? `${stackText.trim()}、` : ''}在漲跌停範圍內明天就會${name}的`
        : `${state.date} 榜上沒有${stackText ? `${stackText.trim()}、而且` : ''}近 ${when} 日${name}的股票，把天數放寬看看`)}
    <details class="card explain" data-fold="rsi">
      <summary><h2>這一頁在看什麼</h2></summary>
      <p class="note">RSI 是近 14 日的平均漲幅 ÷（平均漲幅＋平均跌幅），用 Wilder 平滑，0～100。
        漲跌用<b>還原除權息</b>的百分比，除息當天的跳空不會被當成一根大跌；也因為用百分比，
        跟看盤軟體的數字會差一兩點。「近 N 日」與均線、MACD 頁同一套算法：1 是今天剛穿過。</p>
      <p class="note"><b>這裡不寫「超買」「超賣」。</b>5 年回測（BACKTEST.md 2026-10-14）的結論是教科書用法在台股是反的：
        跌破 30、從 30 下回升，之後 20 日都落後大盤 0.8～1.0%；上穿 70、從 70 回落，之後都沒有變弱。
        台股個股比較偏「強者恆強」——跟「創新低不抄底」「創新高不賣」是同一件事。
        RSI 真正有用的地方在 MK 頁：營收創新高之後再挑 RSI ≥ 70 的，20 日超額 +5.05%，RSI &lt; 50 的只有 +0.81%。</p>
      <p class="note"><b>「明天」不是預測，是解方程式。</b>明天只會動到平均漲幅或平均跌幅其中一邊，
        所以「RSI 剛好等於 ${line}」解得出明天的漲跌幅，清單上的「明天收 ≥ 某價」就是那個解。
        沒有「後天」：平盤的話兩邊一起縮，RSI 不變，後天要走的跟明天幾乎一樣。
        只列漲跌停 ±${PRICE_LIMIT}% 走得到的；明天要是除權息，臨界價會不準。</p>
      <p class="note">連續資料少於 60 個交易日的不出數字——今天榜上有 ${board.length - withRsi.length} 檔是這種情況。
        名次與 NEW／▲▼ 是成交值在${esc(scopeLabel())}裡的排名與對比前一交易日的變化。
        這是條件篩選與算術的結果，不是買賣訊號。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：組合（爆量、均線、MACD、RSI 的條件自己勾、取交集）
//
// 前面四頁各自只看一種指標，頂多再疊一層四線或 MACD。這一頁把它們的判斷函式
// 全部借過來排成條件列，跟籌碼雷達同一個骨架：每排預設「不限」，選了才算，
// 逐條套用畫成漏斗；每顆 pill 旁邊的數字是「這一排改選它，其他排不動，會剩幾檔」，
// 不用一路勾到 0 檔才發現是哪一條太緊。
//
// 「近 N 日」那一排是均線穿越、MACD 交叉、RSI 穿越三條共用的天數（跟雷達的金額門檻
// 一樣是參數，不是一條條件）——三條各給一排天數會多出三排 pill。
//
// ⚠ 單一條件各有回測（BACKTEST.md），組起來的沒有。這一頁不顯示組合的報酬：
// 勾得越多樣本越少，越容易撈到「歷史上剛好很漂亮」的組合。真要用哪一組，
// 拿去 walk-forward 驗過才算數。
// --------------------------------------------------------------------------
const COMBO_CONDS = [
  { key: 'days', label: '近 N 日', opts: [['1', '近 1 日'], ['3', '近 3 日'], ['5', '近 5 日'], ['10', '近 10 日']] },
  { key: 'vh', label: '量能', opts: [['', '不限'], ...BURST_HIGHS.map((o) => [String(o.value), `創 ${o.label}`])] },
  { key: 'lots', label: '張數', opts: [['', '不限'], ...BURST_LOTS.map((o) => [String(o.value), `> ${o.label}`])] },
  { key: 'bar', label: 'K 棒', opts: [['', '不限'], ['red', '收紅'], ['black', '收黑']] },
  { key: 'ma', label: '穿均線', opts: [['', '不限'],
    ...MA_WINDOWS.map((w) => [`u${w}`, `站上 ${w} 日`]), ...MA_WINDOWS.map((w) => [`d${w}`, `跌破 ${w} 日`])] },
  { key: 'stack', label: '四線', opts: [['', '不限'], ['up', '四線全上'], ['down', '四線全下']] },
  { key: 'macd', label: 'MACD', opts: [['', '不限'], ['up', '黃金交叉'], ['down', '死亡交叉']] },
  { key: 'zone', label: '零軸', opts: [['', '不限'], ['up', '已黃金交叉'], ['down', '已死亡交叉']] },
  { key: 'rsi', label: '穿 RSI', opts: [['', '不限'],
    ...RSI_LEVELS.flatMap((v) => rsiSides(v).map((s) => [`${v}${s.value}`, s.label]))] },
  { key: 'rsiv', label: 'RSI 值', opts: [['', '不限'], ['70', '≥ 70'], ['50', '50～70'], ['30', '30～50'], ['0', '≤ 30']] },
];
const COMBO_KEY = 'stocktracker.combo';

/**
 * 手機上把四排以上的條件收成一顆「條件（已選 N）」鈕，點開是底部抽屜（lib/fold.js），
 * 結果直接排在第一屏；電腦版原樣攤開。條件的 DOM、事件委派、存檔格式都不變。
 * fold.js 沒載到（舊的快取外殼）就照舊攤開。
 */
function condDrawer(key, steps, hitCount, inner) {
  if (!window.Fold) return inner;
  return window.Fold.drawer(key, {
    label: '條件',
    count: steps.length,
    sub: steps.length ? steps.map((s) => esc(s.label)).join(' · ') : '都不限',
    done: `看結果（${hitCount} 檔）`,
  }, inner);
}

/** 一條條件的判斷。回 true 代表這一檔通過；指標算不出來的一律不通過。 */
function comboPass(stock, key, value, days) {
  if (!value) return true;
  if (key === 'vh') return volHigh(stock) >= Number(value);
  if (key === 'lots') return lots(stock.volume) > Number(value);
  if (key === 'bar') {
    if (stock.open === null || stock.open === undefined || stock.close === null) return false;
    return value === 'red' ? stock.close > stock.open : stock.close < stock.open;
  }
  if (key === 'ma') return maHit(stock, Number(value.slice(1)), value[0] === 'u' ? 'up' : 'down', days);
  if (key === 'stack') return maStacked(stock, value);
  if (key === 'macd') return macdCrossed(stock, value, days);
  if (key === 'zone') return macdZoned(stock, value);
  if (key === 'rsi') return rsiCrossed(stock, value.slice(0, 2), value.slice(2), days);
  if (key === 'rsiv') {
    const r = rsiOf(stock);
    if (!r) return false;
    if (value === '70') return r.value >= 70;
    if (value === '0') return r.value <= 30;
    const lo = Number(value);
    return r.value >= lo && r.value < lo + 20;
  }
  return true;
}

/** 逐條套用，記下每一步剩幾檔。最後一格就是命中的集合。 */
function comboFunnel(pool, picks) {
  const days = Number(picks.days);
  const steps = [];
  let left = pool;
  for (const cond of COMBO_CONDS) {
    if (cond.key === 'days') continue;          // 天數是參數，不是獨立的一條
    const value = picks[cond.key];
    if (!value) continue;
    left = left.filter((s) => comboPass(s, cond.key, value, days));
    const label = (cond.opts.find(([v]) => v === value) || [])[1] || value;
    steps.push({ label: `${cond.label} ${label}`, n: left.length });
  }
  return { steps, hit: left };
}

/** 條件列，每顆 pill 帶「這一排改選它會剩幾檔」 */
function comboCond(cond, picks, pool) {
  return `<div class="cond"><b>${esc(cond.label)}</b><div class="pills">${cond.opts
    .map(([value, label]) => {
      const n = comboFunnel(pool, { ...picks, [cond.key]: value }).hit.length;
      return `<button class="pill ${value === picks[cond.key] ? 'active' : ''}"
        data-combo="${cond.key}:${value}">${esc(label)} <small>${n}</small></button>`;
    })
    .join('')}</div></div>`;
}

function comboRow(stock, base) {
  const r = rsiOf(stock);
  const pct = stock.changePct;
  const pctText = pct === null || pct === undefined ? '' : `<em class="${trend(pct)}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</em>`;
  return `<a class="row" href="#/stock/${stock.code}">
    <div class="rank"><span class="no">${stock.rank}</span>${deltaBadge(stock.rank, base ? base.rank : null)}</div>
    <div class="ident"><span class="name">${state.watch.has(stock.code) ? '<span class="star">★</span>' : ''}${esc(stock.name)}</span>
      <span class="code">${stock.code}${stock.m ? ` · ${esc(MARKET_TAGS[stock.m])}` : ''}${hasIndustry() ? ` · ${esc(industryOf(stock.code))}` : ''}</span>
      <span class="streak">RSI ${r ? num(r.value, 1) : '—'} · 量${volHighLabel(volHigh(stock))}</span>
      <span class="ma-chips">${maChips(stock)}${macdChip(stock)}</span></div>
    <div class="figures"><span class="value">${num(stock.close, 2)} ${pctText}</span>
      <span class="price">${num(lots(stock.volume), 0)} 張</span></div>
  </a>`;
}

const comboList = (stocks, baseMap) => listOf(stocks,
  (s) => comboRow(s, baseMap.get(s.code)),
  () => ({
    href: (s) => `#/stock/${s.code}`,
    cols: [
      col('名次', W.rank, 'w-rank',
        (s) => `<b>${s.rank}</b>${deltaBadge(s.rank, (baseMap.get(s.code) || {}).rank)}`),
      col('名稱', W.name, 'w-name', (s) => wideName(s.code, s.name, s.m)),
      ...(hasIndustry() ? [colIndustry((s) => s.code, true)] : []),
      col('收盤', W.price, 'w-num', (s) => cellNum(s.close)),
      col('漲跌%', W.pct, 'w-num', (s) => widePct(s.changePct)),
      col('成交量', W.lots, 'w-num w-val', (s) => `${num(lots(s.volume), 0)} 張`),
      col('量能', W.note, 'w-num w-streak', (s) => volHighLabel(volHigh(s))),
      col('RSI', W.pct, 'w-num', (s) => { const r = rsiOf(s); return r ? num(r.value, 1) : '—'; }),
      col('均線與 MACD', W.chipsMacd, 'w-chips', (s) => `${maChips(s)}${macdChip(s)}`),
    ],
  }));

async function renderCombo(view) {
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(dateBack(1))]);
  const baseMap = rankMap(base);
  const picks = state.combo;
  // 均線、MACD、RSI 只有前 200 名有，所以爆量的條件也只在這個池子裡算（爆量頁看的是前 300 名）
  const pool = today.stocks.filter((s) => s.rank <= TOP);
  const hasOpen = pool.some((s) => s.open !== null && s.open !== undefined);
  const { steps, hit } = comboFunnel(pool, picks);
  const sorted = hit.slice().sort((a, b) => a.rank - b.rank);

  setExport(`技術組合_${state.scope}_${state.date}.csv`,
    ['代號', '名稱', '名次', '收盤', '漲跌%', '成交量(張)', '量創N日新高', 'RSI',
      ...MA_WINDOWS.map((w) => `站上${w}日線`), 'MACD柱在零軸上'],
    sorted.map((s) => {
      const r = rsiOf(s);
      const m = macdOf(s);
      return [s.code, s.name, s.rank, s.close, s.changePct, lots(s.volume), volHigh(s),
        r ? r.value.toFixed(1) : '',
        ...MA_WINDOWS.map((w) => { const a = maAbove(s, w); return a === null ? '' : a ? 'Y' : 'N'; }),
        m ? (macdAbove(m) ? 'Y' : 'N') : ''];
    }));

  view.innerHTML = `
    ${condDrawer('combo', steps, hit.length,
    `<div class="conds">${COMBO_CONDS.map((c) => comboCond(c, picks, pool)).join('')}</div>`)}
    ${hasOpen ? '' : `<p class="hint">${state.date} 的資料沒有開盤價，「K 棒」那一排篩不到東西。</p>`}
    <section class="card funnel-card">
      <h2>技術組合 <small>${esc(state.date)} 榜上前 ${TOP} 名 · 命中 ${hit.length} 檔</small></h2>
      ${steps.length ? `<ol class="funnel">
        <li><span>全部</span><b>${pool.length}</b></li>
        ${steps.map((s) => `<li><span>${esc(s.label)}</span><b>${s.n}</b></li>`).join('')}
      </ol>` : `<p class="note funnel-empty">目前<b>一條條件都沒下</b>，所以這裡是榜上全部的 ${pool.length} 檔。
        每排預設「不限」，選幾排就是取它們的<b>交集</b>。</p>`}
      <details class="explain" data-fold="combo-tip" data-fold-first="0">
        <summary>條件旁的小數字與「近 N 日」怎麼讀</summary>
        <p class="note">pill 旁邊的小數字是「這一排改選它、其他排不動」會剩幾檔。
        「近 N 日」是穿均線、MACD 交叉、穿 RSI 三排共用的天數：1 是今天剛發生。
        「四線」「零軸」「RSI 值」看的是<b>現在</b>的位置，不看天數。</p>
      </details>
    </section>
    ${exportBar()}
    ${listCard('命中的股票', `依名次排序 · 共 ${hit.length} 檔`,
      comboList(sorted, baseMap),
      `${state.date} 榜上沒有一檔同時符合這幾條。看上面的漏斗，掉到 0 的那一條就是最緊的。`)}
    <details class="card explain" data-fold="combo">
      <summary><h2>這一頁在看什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note">每一排都是把爆量、均線、MACD、RSI 頁的同一個判斷借過來，算法與那幾頁一模一樣，
        細節請看各頁底下的說明。指標算不出來的（連續資料不夠）一律不通過，所以勾了 MACD 或 RSI 的條件會少掉一批新股。
        均線、MACD、RSI 只有成交值前 ${TOP} 名有資料，這一頁的池子也就是這 ${TOP} 檔——爆量頁看的是前 ${KEPT} 名，檔數會對不上。</p>
      <p class="note"><b>單一條件各有回測，組起來的沒有。</b>BACKTEST.md 裡驗過的是一條一條的：
        RSI 跌破或回升 30 之後 20 日落後大盤、上穿 70 之後沒有變弱；營收創新高再挑 RSI ≥ 70 的才是驗過的組合，在 MK 頁。
        這裡隨手勾出來的組合沒有驗過，勾得越多樣本越少，越容易撈到「歷史上剛好很漂亮」的那一組，
        所以這一頁不顯示組合的報酬。真想用哪一組，先拿去 walk-forward 驗一次。</p>
      <p class="note">條件記在瀏覽器裡，換日期不會被重設——把頂部的日期往回挪，就是對那一天跑同一組條件。
        名次與 NEW／▲▼ 是成交值在${esc(scopeLabel())}裡的排名與對比前一交易日的變化。
        這是條件篩選的結果，不是買賣訊號。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：結構（電子股的突破、回踩與趨勢）
//
// 這一頁與排行完全脫鉤：不看成交值前 200 名，八個官方電子子產業底下的每一檔都算，
// 包含從來沒進過榜的那些。資料在 data/structure/，由 scripts/build_structure.py 產生。
//
// 它只陳述「現在處在哪個結構狀態」，不寫「該買」「該賣」——與均線、MACD 兩頁同一個
// 分寸。回踩守住是一個看得到的事實，接下來會怎樣不是這一頁能說的。
// --------------------------------------------------------------------------
const STRUCT_KS = [
  { value: 3, label: 'k=3 短波段' },
  { value: 5, label: 'k=5 大波段' },
];

const STRUCT_DIRS = [
  { value: 'any', label: '不限方向' },
  { value: 'up', label: '向上' },
  { value: 'down', label: '向下' },
];

// 四個階段，向上與向下各一套說法。順序與 scripts/structure.py 的 PHASE_* 一致。
const STRUCT_PHASES = [
  { up: '突破後未回踩', down: '破位後未反彈', short: '未回測' },
  { up: '回踩中', down: '反彈中', short: '回測中' },
  { up: '回踩守住', down: '反彈受阻', short: '守住／受阻' },
  { up: '突破失敗', down: '破位失敗', short: '失敗' },
];

// 「近 N 個交易日內走進這個階段」，0 是不限。與均線頁的 MA_LOOKBACKS 同一套用法。
const STRUCT_LOOKBACKS = [1, 3, 5, 10, 0];

const STRUCT_TRENDS = { 1: '上升', 0: '震盪', '-1': '下降' };

// 每日檔裡一檔的 14 個數字：k=3 的六個、k=5 的六個、收盤、漲跌幅
const STRUCT_SLOT = { 3: 0, 5: 6 };

const STRUCT_K_KEY = 'stocktracker.structk';

function loadStructIndex() {
  if (!state.structure) state.structure = getJSON(`${DATA}/structure/index.json`);
  return state.structure;
}

function loadStructCodes() {
  if (!state.structCodes) state.structCodes = getJSON(`${DATA}/structure/codes.json`);
  return state.structCodes;
}

/** 某一天的結構。結構只涵蓋 close/ 有四價的那些日子，更早的日子讀不到就回 null。 */
function loadStructDay(date) {
  if (!state.structDay.has(date)) {
    state.structDay.set(date, getJSON(`${DATA}/structure/${date}.json`).catch(() => null));
  }
  return state.structDay.get(date);
}

/** 把每日檔那 14 個數字攤成看得懂的欄位 */
function structAt(row, k) {
  const o = STRUCT_SLOT[k];
  return {
    dir: row[o], phase: row[o + 1], age: row[o + 2], pdays: row[o + 3],
    ref: row[o + 4], trend: row[o + 5], close: row[12], chg: row[13],
  };
}

const structLabel = (s) =>
  (s.dir === 0 ? '無結構' : STRUCT_PHASES[s.phase][s.dir > 0 ? 'up' : 'down']);

/**
 * 把狀態寫成一句話。
 *
 * 「突破失敗」本身是一天的事，之後那段才是它真正的意思：前高被踩回去、
 * 到現在也還沒有任何前高前低被突破——也就是趨勢結束之後的震盪消化。
 * 寫成「失敗第 24 天」會讓人以為今天還在失敗，所以這裡分開講。
 */
function structPhaseText(s) {
  const label = structLabel(s);
  if (s.phase === 3) {
    return s.pdays === 0 ? `今天${label}` : `${label}，之後 ${s.pdays} 天沒有新結構`;
  }
  return s.pdays === 0 ? `今天走進${label}` : `${label}第 ${s.pdays + 1} 天`;
}

/** 矩陣的列名：篩了方向就講那個方向的說法，沒篩就用兩邊共用的短標 */
function structPhaseLabel(phase) {
  const p = STRUCT_PHASES[phase];
  if (state.structDir === 'up') return p.up;
  if (state.structDir === 'down') return p.down;
  return p.short;
}

const structSpanLabel = (days) => (days ? `近 ${days} 日` : '不限');

/** 命中：有結構、階段對得上，而且是在近 N 個交易日內走進這個階段的 */
const structHit = (s, phase, days) =>
  s.dir !== 0 && s.phase === phase && (!days || s.pdays < days);

/**
 * 樞紐高低點。與 scripts/structure.py 的 _confirm_pivots() 是同一套規則，
 * 改動時兩邊要一起看：某一根的最高價比前後各 k 根都高就是樞紐高，
 * 兩側都要嚴格大於，平手不算。
 *
 * 這裡是拿 K 線檔自己的四價現算的（與 movingAverage() 同一個做法），不另外存檔——
 * 樞紐是四價的純函式，存成一檔一份只會多出一堆每天都要重寫的轉置檔。
 */
function structPivots(candles, k) {
  const out = [];
  for (let i = k; i < candles.length - k; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - k; j <= i + k; j += 1) {
      if (j === i) continue;
      if (candles[j].h >= candles[i].h) isHigh = false;
      if (candles[j].l <= candles[i].l) isLow = false;
    }
    if (isHigh) out.push({ i, type: 'h', price: candles[i].h });
    if (isLow) out.push({ i, type: 'l', price: candles[i].l });
  }
  return out;
}

/**
 * 疊在 K 線上的結構圖層：樞紐高低點各一組標記，加上目前被突破的那條水平線。
 * 樞紐要用完整序列（含暖身段）才算得準，算完再切回看得到的那一段。
 */
function structExtras(series, offset, k, s) {
  const out = [{
    kind: 'marks',
    items: structPivots(series, k)
      .filter((p) => p.i >= offset)
      .map((p) => ({ date: series[p.i].date, high: p.type === 'h' })),
  }];
  if (s && s.dir !== 0 && s.ref !== null && s.ref !== undefined) {
    out.push({ kind: 'level', price: s.ref, label: s.dir > 0 ? '被突破的前高' : '被跌破的前低', color: '#f79009' });
  }
  return out;
}

/** 四個階段 ×「近 1／3／5／10 日」的檔數矩陣，每一格都是可以按的選擇鈕 */
function structMatrix(pool) {
  const head = STRUCT_LOOKBACKS.map((d) => `<div class="head">${structSpanLabel(d)}</div>`).join('');
  const body = STRUCT_PHASES.map((p, phase) => {
    const cells = STRUCT_LOOKBACKS.map((d) => {
      const on = phase === state.structPhase && d === state.structDays;
      const count = pool.filter((s) => structHit(s, phase, d)).length;
      return `<button class="pill cell ${on ? 'active' : ''}" data-structphase="${phase}" data-structdays="${d}"
        aria-label="${structSpanLabel(d)}${esc(p.up)}">${count}</button>`;
    }).join('');
    return `<div class="rowlab">${esc(structPhaseLabel(phase))}</div>${cells}`;
  }).join('');
  return `<div class="matrix matrix--wide"><div class="rowlab"></div>${head}${body}</div>`;
}

function structRow(code, meta, s) {
  const [name, market, industry] = meta;
  const gap = s.ref ? (s.close / s.ref - 1) * 100 : null;
  const chg = s.chg === null || s.chg === undefined
    ? '' : `<em class="${trend(s.chg)}">${signed(s.chg)}</em>`;
  return `<a class="row row--struct" href="#/structure/${code}">
    <div class="tag ${s.dir > 0 ? 'up' : 'down'}">
      <span class="mark">${s.dir > 0 ? '▲' : '▼'}</span>
      <span class="phase">${esc(STRUCT_PHASES[s.phase].short)}</span>
    </div>
    <div class="ident">
      <span class="name">${state.watch.has(code) ? '<span class="star">★</span>' : ''}${esc(name)}</span>
      <span class="code">${code} · ${esc(MARKET_TAGS[market] || market)} · ${esc(industry || '—')}</span>
      <span class="streak">${esc(structPhaseText(s))}${s.phase === 3
    ? '' : ` · 突破後第 ${s.age + 1} 天`} · 趨勢${STRUCT_TRENDS[s.trend]}</span>
    </div>
    <div class="figures">
      <span class="value">${num(s.close, 2)} ${chg}</span>
      <span class="price">${s.dir > 0 ? '前高' : '前低'} ${num(s.ref, 2)}${gap === null
    ? '' : ` · 離 <em class="${trend(gap)}">${signed(gap)}</em>`}</span>
    </div>
  </a>`;
}

/** 這一天沒有結構資料時，講清楚為什麼、以及要怎麼補 */
/**
 * 結構清單。手機那一列（structRow）把方向、階段、天數、趨勢四件事擠成兩行小字，
 * 桌面有欄位可以放，就一件一欄——兩百列上下對齊，才看得出「哪一群在同一步」。
 *
 * 產業是可丟的那一欄（窄一點的桌面會先捨它），其餘都是這一頁的主詞。
 */
const structList = (hits) => listOf(hits,
  (s) => structRow(s.code, s.meta, s),
  () => ({
    href: (s) => `#/structure/${s.code}`,
    cols: [
      colSeq,
      col('方向', W.seq, 'w-num',
        (s) => `<em class="${s.dir > 0 ? 'up' : 'down'}">${s.dir > 0 ? '▲' : '▼'}</em>`),
      col('名稱', W.name, 'w-name', (s) => wideName(s.code, s.meta[0], s.meta[1])),
      optional(col('產業', W.ind, 'w-ind', (s) => esc(s.meta[2] || '—'))),
      col('收盤', W.price, 'w-num', (s) => cellNum(s.close)),
      col('漲跌%', W.pct, 'w-num', (s) => widePct(s.chg)),
      col('前高／前低', W.price, 'w-num', (s) => cellNum(s.ref)),
      col('離', W.pct, 'w-num',
        (s) => widePct(s.ref ? (s.close / s.ref - 1) * 100 : null)),
      col('狀態', W.note, 'w-num w-streak', (s) => esc(structPhaseText(s))),
      col('突破後', W.days, 'w-num',
        (s) => (s.phase === 3 ? '—' : `第 ${s.age + 1} 天`)),
      col('趨勢', W.kind, 'w-num', (s) => STRUCT_TRENDS[s.trend]),
    ],
  }));

function structGapBox(index) {
  const span = index && index.dates.length
    ? `${index.dates[0]} ~ ${index.dates[index.dates.length - 1]}` : '尚未產生';
  return `<p class="hint">${state.date} 沒有結構資料。</p>
    <section class="card"><h2>要怎麼補</h2>
      <p class="note">樞紐要連續的四價才數得準，用的是 <code>docs/data/close/</code> 底下的全市場收盤價
        （排行用的 <code>daily/</code> 只留前 ${KEPT} 名，中間掉出榜的日子是空的，湊不出連續的 K 棒）。
        目前涵蓋 ${span}。</p>
      <p class="note">補這一天要連同它之前的日子一起補，樞紐才確認得了：
        <code>python scripts/backfill.py --to ${state.date} --days 40</code>，
        再跑一次 <code>python scripts/build_structure.py</code>。</p>
    </section>`;
}

async function renderStructure(view, code) {
  const [index, codesPayload] = await Promise.all([loadStructIndex(), loadStructCodes()]);
  const codes = codesPayload.codes;
  if (code) return renderStructureStock(view, code, index, codes);

  const day = await loadStructDay(state.date);
  if (!day) {
    view.innerHTML = structGapBox(index);
    return;
  }

  const k = state.structK;
  // 兩個篩選先套在池子上，矩陣的每一格與下面的清單都只算這個池子裡的
  const pool = [];
  for (const [c, row] of Object.entries(day.s)) {
    const meta = codes[c];
    if (!meta) continue;
    if (state.structInd && meta[2] !== state.structInd) continue;
    const s = structAt(row, k);
    if (state.structDir === 'up' && s.dir !== 1) continue;
    if (state.structDir === 'down' && s.dir !== -1) continue;
    pool.push({ code: c, meta, ...s });
  }

  const hits = pool
    .filter((s) => structHit(s, state.structPhase, state.structDays))
    .sort((a, b) => a.pdays - b.pdays
      || Math.abs(a.close / a.ref - 1) - Math.abs(b.close / b.ref - 1)
      || a.code.localeCompare(b.code));

  const live = pool.filter((s) => s.dir !== 0).length;
  const days = state.structDays;
  const counts = STRUCT_PHASES.map((_, phase) => pool.filter((s) => structHit(s, phase, days)).length);
  const trends = [1, 0, -1].map((t) => pool.filter((s) => s.trend === t).length);
  const inds = [{ value: '', label: '全部電子' }]
    .concat(index.industries.map((name) => ({ value: name, label: name })));
  const picked = [
    state.structInd || '全部電子股',
    state.structDir === 'up' ? '向上' : state.structDir === 'down' ? '向下' : '',
  ].filter(Boolean).join('、');

  view.innerHTML = `
    <div class="controls">${pills('structk', STRUCT_KS, k)}${pills('structdir', STRUCT_DIRS, state.structDir)}</div>
    <div class="controls">${pills('structind', inds, state.structInd)}</div>
    <section class="card">
      <h2>走到哪一步了 <small>${esc(picked)}　${pool.length} 檔裡 ${live} 檔有結構</small></h2>
      <div class="matrix-box">${structMatrix(pool)}</div>
      ${live ? '' : `<p class="note">這一天還在暖身：樞紐要連續 ${2 * k + 1} 根 K 棒才確認得了，
        四價從 ${index.dates[0]} 起才有，所以前 ${2 * k} 個交易日一定是空的。</p>`}
    </section>
    <div class="card"><div class="stat-grid">
      <div class="stat"><b>${counts[0]}</b><span>${esc(structSpanLabel(days))}${esc(structPhaseLabel(0))}</span></div>
      <div class="stat"><b>${counts[1]}</b><span>${esc(structSpanLabel(days))}${esc(structPhaseLabel(1))}</span></div>
      <div class="stat"><b class="up">${counts[2]}</b><span>${esc(structSpanLabel(days))}${esc(structPhaseLabel(2))}</span></div>
      <div class="stat"><b class="down">${counts[3]}</b><span>${esc(structSpanLabel(days))}${esc(structPhaseLabel(3))}</span></div>
      <div class="stat stat--wide"><b>${trends[0]} / ${trends[1]} / ${trends[2]}</b><span>趨勢 上升／震盪／下降</span></div>
    </div></div>
    <section class="card">
      <h2>${esc(structSpanLabel(state.structDays))}${esc(structPhaseLabel(state.structPhase))}
        <small>${hits.length} 檔，剛走進這個階段的排前面</small></h2>
      ${hits.length
    ? structList(hits)
    : '<p class="hint">這個條件在這一天沒有命中任何一檔。</p>'}
    </section>
    <details class="card explain" data-fold="structure">
      <summary><h2>這一頁在算什麼</h2></summary>
      <p class="note">前期高點＝<b>樞紐高點</b>：某一根的最高價比前後各 ${k} 根都高。
        <b>樞紐要等 ${k} 個交易日後才確認得了</b>——第 i 根是不是高點，要看完第 i+${k} 根才知道。
        這是這套算法的本質，不是延遲；今天畫得出來的最新樞紐，最近也是 ${k} 天前那一根。</p>
      <p class="note">「破不破」一律看<b>收盤價</b>：盤中最低跌破前高不算破，收盤跌破才算突破失敗。
        向下是完全鏡像的一套：跌破前期低點是破位，彈回前低附近是反彈，
        反彈衝不過前低又跌破反彈前的低點就是「反彈受阻」。</p>
      <p class="note">趨勢看的是樞紐序列本身：高點更高且低點更高＝上升，兩個都更低＝下降，其餘＝震盪。
        它與上面的突破狀態是兩件事，可以同時出現「趨勢下降」與「向上突破」。</p>
      <p class="note">「失敗，之後 N 天沒有新結構」講的是：那次突破被收盤踩回去之後，
        到今天為止沒有任何前高被站上、也沒有任何前低被跌破。N 拉得愈長，代表這一檔
        在這個 k 的尺度上愈是在原地消化。矩陣的「近 N 日」欄就是用來把剛發生的
        與陳年的分開。</p>
      <p class="note">涵蓋 ${index.counts ? Object.values(index.counts).reduce((a, b) => a + b, 0) : '—'} 檔電子股
        （八個官方電子子產業，不看成交值排名）。這一頁只講狀態，不給買賣建議。</p>
    </details>`;
}

/** 兩個 k 的結構狀態各一格（結構頁的個股畫面與個股頁的「結構」段共用） */
function structBothStats(row) {
  return STRUCT_KS.map((opt) => {
    const cur = row ? structAt(row, opt.value) : null;
    if (!cur || cur.dir === 0) {
      return `<div class="stat"><b>—</b><span>k=${opt.value} 無結構</span></div>`;
    }
    return `<div class="stat"><b class="${cur.dir > 0 ? 'up' : 'down'}">${esc(STRUCT_PHASES[cur.phase].short)}</b>
      <span>k=${opt.value}　${cur.dir > 0 ? '前高' : '前低'} ${num(cur.ref, 2)}<br>${esc(structPhaseText(cur))}</span></div>`;
  }).join('');
}

async function renderStructureStock(view, code, index, codes) {
  const meta = codes[code];
  if (!meta) {
    view.innerHTML = `<p class="hint">${esc(code)} 不在電子類股名單裡。<br>
      <a class="linky" href="#/structure">回結構總覽</a></p>`;
    return;
  }
  const [name, market, industry] = meta;
  const day = await loadStructDay(state.date);
  const row = day && day.s[code];
  const k = state.structK;
  const s = row ? structAt(row, k) : null;

  // K 線：多抓幾個月當均線與樞紐的暖身，畫的時候再切回看得到的那一段
  const upTo = state.index.dates.indexOf(state.date) + 1;
  const labels = state.index.dates.slice(Math.max(0, upTo - state.span), upTo);
  const series = fillCandles(await loadKlineAuto(
    code, market, monthBack(labels[0].slice(0, 7), KLINE_LEAD_MONTHS), state.date.slice(0, 7),
  )).filter((r) => r.date <= state.date);
  const from = series.findIndex((r) => r.date >= labels[0]);
  const drawn = from < 0 ? 0 : series.length - from;

  const both = structBothStats(row);

  view.innerHTML = `
    <p class="hint"><a class="linky" href="#/structure">← 回結構總覽</a></p>
    <section class="card">
      <h2>${esc(name)} <small>${code} · ${esc(MARKET_TAGS[market] || market)} · ${esc(industry || '—')}</small></h2>
      <div class="stat-grid">${both}
        <div class="stat"><b>${s ? num(s.close, 2) : '—'}</b><span>${state.date} 收盤</span></div>
        <div class="stat"><b>${s ? STRUCT_TRENDS[s.trend] : '—'}</b><span>k=${k} 樞紐趨勢</span></div>
      </div>
    </section>
    <div class="controls">${pills('structk', STRUCT_KS, k)}</div>
    <section class="card">
      <h2>日 K 線與結構 <small>近 ${drawn} 個交易日</small></h2>
      ${drawn
    ? `<div class="chart-box tall kline" id="c-struct"></div>
       <p class="note">▲ 是樞紐高點、▼ 是樞紐低點，兩者都要等 ${k} 個交易日後才確認得了，
         所以最右邊那 ${k} 根一定還沒有標記。橘色虛線是目前這次${s && s.dir < 0 ? '破位' : '突破'}
         被${s && s.dir < 0 ? '跌破' : '踩過去'}的那個價位。
         價格沒有還原權值，除權息當天的跳空是真的跳空。</p>`
    : `<p class="hint">這一段期間沒有四價資料，畫不出 K 線。</p>`}
    </section>
    <p class="hint"><a class="linky" href="#/stock/${code}">看這一檔的排名與成交值走勢 →</a></p>`;

  if (!drawn) return;
  try {
    const LWC = await loadKlineLib();
    drawCandles(LWC, $('#c-struct'), series, from, structExtras(series, from, k, s));
  } catch (err) {
    document.querySelectorAll('.chart-box').forEach((box) => {
      box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
    });
  }
}

// --------------------------------------------------------------------------
// 分頁三：個股排名走勢
// --------------------------------------------------------------------------
async function seriesFor(code) {
  const years = [...state.index.years].sort();
  const byDate = new Map();
  let name = code;
  for (const year of years) {
    const hist = await loadHistory(year);
    const entry = hist.stocks[code];
    if (!entry) continue;
    name = entry.name;
    for (const [i, rank, value] of entry.p) byDate.set(hist.dates[i], { rank, value });
  }
  return { name, byDate };
}

/**
 * 全期間進榜紀錄。兩個容易踩到的地方：
 *   1. byDate 含 rank 201–300 的日子（daily 存 300 名是為了判斷進出榜），
 *      所以「有沒有進榜」要看 rank <= TOP，不能只看那天有沒有值。
 *   2. 連續性要用 index.dates 的索引判斷，不能拿日曆日相減（週末與休市日會斷）。
 */
function lifetimeStats(byDate) {
  const dates = state.index.dates;
  const runs = [];               // 每一段連續進榜：{ from, to, days }
  let open = null;               // 尚未結束的那一段
  let totalDays = 0;
  let best = null;               // { rank, date }，含 201–300 名的日子

  for (const date of dates) {
    const hit = byDate.get(date);
    if (hit && (best === null || hit.rank < best.rank)) best = { rank: hit.rank, date };

    if (hit && hit.rank <= TOP) {
      totalDays += 1;
      if (open) {
        open.days += 1;
        open.to = date;
      } else {
        open = { from: date, to: date, days: 1 };
        runs.push(open);
      }
    } else {
      open = null;
    }
  }

  const closed = runs.filter((r) => r !== open);
  const longest = runs.reduce((a, b) => (b.days > (a ? a.days : 0) ? b : a), null);
  const lastExit = closed.length
    ? dates[dates.indexOf(closed[closed.length - 1].to) + 1] ?? null
    : null;

  return {
    totalDays,
    spells: runs.length,
    best,
    longest,
    lastExit,
    // 第一段若一路連到資料起點，真正的天數可能更長
    truncated: longest !== null && longest.from === dates[0],
  };
}

function destroyCharts() {
  state.charts.forEach((c) => c.destroy());
  state.charts = [];
}

/**
 * 日期軸的折線圖（Lightweight Charts，畫法在 lwc.js）。
 * series：[{ data, color, label, dash, thin }]，單線就給一個元素（單線才填色，多線只畫線）。
 * suffix 會接在左上角說明列的數值後面（例如 ' %'）；資料為 null 代表當日沒有值，線在那裡斷開。
 * reverse：y 軸反過來（名次 1 在上）。
 */
function drawLine(LWC, box, labels, series, { reverse = false, suffix = '', emptyText = '未進榜', digits = 2 } = {}) {
  const handle = LWChart.draw(LWC, box, { dates: labels, series, invert: reverse, suffix, emptyText, digits });
  state.charts.push(handle);
  return handle;
}

/** 簡單移動平均；湊不滿 win 天的位置留 null，不用手上有幾天就除幾天。 */
function movingAverage(closes, win) {
  const out = new Array(closes.length).fill(null);
  let sum = 0;
  for (let i = 0; i < closes.length; i += 1) {
    sum += closes[i];
    if (i >= win) sum -= closes[i - win];
    if (i >= win - 1) out[i] = sum / win;
  }
  return out;
}

/**
 * 把 K 線檔補成一定畫得出來的四價。
 *
 * 開高低是後來才收的（見 twse.py 的 write_closes），在那之前抓的日子只有收盤價。
 * 缺開盤就沿用前一天的收盤（等於當成平盤開出），缺高低就取開收的極值——
 * 畫出來是一根沒有影線的實體，不會假造出當天其實沒有的振幅。
 */
function fillCandles(rows) {
  let prevClose = null;
  return rows.map((r) => {
    const open = r.o ?? prevClose ?? r.c;
    const high = r.h ?? Math.max(open, r.c);
    const low = r.l ?? Math.min(open, r.c);
    prevClose = r.c;
    return { date: r.date, o: open, h: high, l: low, c: r.c, v: r.v ?? null, bare: r.h === null || r.l === null };
  });
}

/** 某一天屬於哪一段：週是那一週週一的日期（ISO 週，週一起算），月是 '2026-12'，日就是自己 */
function klinePeriodKey(date, period) {
  if (period === 'month') return date.slice(0, 7);
  if (period !== 'week') return date;
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

/**
 * 日 K（fillCandles 之後的）併成週 K／月 K：開＝第一天開、高＝最高、低＝最低、收＝最後一天收、
 * 量＝有量的那幾天加總（全部沒有量才是 null）。date 是那一段的第一個交易日（圖上的時間），
 * end 是最後一個交易日、days 是那一段的每一天（說明列、融資券期末值要用）。
 * 日 K 原樣回傳，只補上 end 與 days，後面的程式就不必分兩套。
 */
function aggregateKline(series, period) {
  if (period === 'day') return series.map((r) => ({ ...r, end: r.date, days: [r.date] }));
  const out = [];
  let cur = null;
  let key = null;
  series.forEach((r) => {
    const k = klinePeriodKey(r.date, period);
    if (k !== key) {
      key = k;
      cur = { date: r.date, end: r.date, days: [r.date], o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, bare: r.bare, key: k };
      out.push(cur);
      return;
    }
    cur.end = r.date;
    cur.days.push(r.date);
    cur.h = Math.max(cur.h, r.h);
    cur.l = Math.min(cur.l, r.l);
    cur.c = r.c;
    if (r.v !== null) cur.v = (cur.v ?? 0) + r.v;
    cur.bare = cur.bare && r.bare;    // 有一天有高低價，這一根的高低就有意義
  });
  return out;
}

/**
 * 日 K 線用 TradingView 的 Lightweight Charts（Apache 2.0）畫：真的 K 線、可以拖曳與滾輪縮放、
 * 十字線。其他日期軸的圖（成交值、法人、營收、融資……）也是同一套，載入統一交給 lwc.js，只抓一次。
 *
 * 授權要求標示 TradingView：圖角落的 logo（attributionLogo）預設開著，別關掉。
 */
function loadKlineLib() {
  return LWChart.load();
}

/**
 * 技術指標，跟 series 等長（暖身不足的是 null）。
 *   macd  DIF＝EMA12 − EMA26、DEA＝DIF 的 EMA9、柱＝DIF − DEA（起點是第一天收盤，同 build_history.py）
 *   kd    RSV9、K＝⅔ 前K＋⅓ RSV、D＝⅔ 前D＋⅓ K，起點 50
 *   rsi   Wilder 14 日，漲跌用還原除權息的百分比；前 14 天簡單平均起頭。超過 ±20% 的當成沒漲跌
 *         （分割、減資這類 exright 沒寫到的事件），同 build_history.py
 * factors 是 { 除權息日: 參考價 ÷ 前收盤 }。
 */
function klineIndicator(type, series, factors = {}) {
  const n = series.length;
  const out = { a: new Array(n).fill(null), b: new Array(n).fill(null), c: new Array(n).fill(null) };
  const warm = IND_WARMUP[type];
  if (type === 'macd') {
    const [f, sl, sg] = [12, 26, 9].map((x) => 2 / (x + 1));
    let ef = null; let es = null; let dea = 0;
    series.forEach((r, i) => {
      if (ef === null) { ef = r.c; es = r.c; } else {
        ef += f * (r.c - ef); es += sl * (r.c - es); dea += sg * ((ef - es) - dea);
      }
      if (i + 1 >= warm) { out.a[i] = ef - es; out.b[i] = dea; out.c[i] = ef - es - dea; }
    });
  } else if (type === 'kd') {
    let k = 50; let d = 50;
    series.forEach((r, i) => {
      const win = series.slice(Math.max(0, i - 8), i + 1);
      const hi = Math.max(...win.map((x) => x.h));
      const lo = Math.min(...win.map((x) => x.l));
      const rsv = hi === lo ? 50 : ((r.c - lo) / (hi - lo)) * 100;
      k = (2 * k + rsv) / 3; d = (2 * d + k) / 3;
      if (i + 1 >= warm) { out.a[i] = k; out.b[i] = d; }
    });
  } else if (type === 'margin') {
    // factors 這時候是 { 日期: [融資, 融券, 借券] }（loadMarginStock），沒有那天就是空著
    series.forEach((r, i) => {
      const m = factors[r.date];
      if (!m) return;
      [out.a[i], out.b[i], out.c[i]] = [m[0], m[1], m[2] ?? null];
    });
  } else if (type === 'rsi') {
    const N = 14;
    let u = 0; let dn = 0; let cnt = 0;
    for (let i = 1; i < n; i += 1) {
      const ratio = series[i].c / (series[i - 1].c * (factors[series[i].date] || 1));
      const ch = ratio > 0.8 && ratio < 1.25 ? (ratio - 1) * 100 : 0;
      const up = Math.max(ch, 0); const down = Math.max(-ch, 0);
      cnt += 1;
      if (cnt <= N) { u += up / N; dn += down / N; } else { u = (u * (N - 1) + up) / N; dn = (dn * (N - 1) + down) / N; }
      if (cnt >= warm) out.a[i] = dn === 0 ? 100 : 100 - 100 / (1 + u / dn);
    }
  }
  return out;
}

/**
 * 週／月 K 的指標輸入：klineIndicator 用 factors[那一根的日期] 查，這裡把逐日的換成逐根的。
 *   rsi     除權息因子：落在（上一根最後一天, 這一根最後一天］的都相乘，收盤對收盤的漲跌才扣得乾淨
 *   margin  融資券：這一根裡最後一個有資料的那天（期末餘額）
 */
function aggFactors(type, bars, factors = {}) {
  const out = {};
  if (type === 'margin') {
    bars.forEach((b) => {
      for (let i = b.days.length - 1; i >= 0; i -= 1) {
        if (factors[b.days[i]]) { out[b.date] = factors[b.days[i]]; break; }
      }
    });
    return out;
  }
  const ends = bars.map((b) => b.end);
  Object.entries(factors).forEach(([date, f]) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ends[mid] < date) lo = mid + 1; else hi = mid; }
    if (lo < bars.length) out[bars[lo].date] = (out[bars[lo].date] || 1) * f;
  });
  return out;
}

/** 套件回傳的時間可能是 '2026-10-22'、{ year, month, day } 或 UNIX 秒，一律轉回 '2026-10-22' */
function klineDate(t) {
  if (typeof t === 'string') return t;
  if (typeof t === 'number') return new Date(t * 1000).toISOString().slice(0, 10);
  return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;
}

/** K 線跟著深淺色走的那幾個顏色，直接讀 style.css 的變數 */
function klineTheme() {
  const css = getComputedStyle(document.documentElement);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  return { text: v('--muted', '#6b7480'), line: v('--line', '#e3e6ea'),
    up: v('--up', CANDLE.up), down: v('--down', CANDLE.down) };
}

/**
 * K 線（日／週／月）。`box` 是放圖的 div；`extras` 是疊在圖上的東西：
 *   { kind: 'level', price, label, color }   一條水平虛線（法人均價、被突破的前高）
 *   { kind: 'marks', items: [{ date, high }] }  結構頁的樞紐高／低點
 *   { kind: 'events', items, periods }         個股頁的除權息／處置／策略買賣（loadStockEvents）
 *   { kind: 'insti', rows }                    個股頁：下面多一格三大法人買賣超合計（億）
 *   { kind: 'ind', type, factors }             個股頁：再下面一格技術指標（KLINE_INDS；none 就不加）
 * 均線用完整序列（含 offset 之前那段暖身）算，畫的時候切掉暖身段。
 *
 * period 是 'week'／'month' 時 series 是 aggregateKline 併好的週／月 K：均線變成 N 週／N 月、
 * 事件對到所屬的那一根、法人逐日加總成一根、指標用併好的 K 算（暖身以「根」計，湊不滿就不畫）。
 */
function drawCandles(LWC, box, series, offset = 0, extras = [], period = 'day') {
  const agg = period !== 'day';
  const unit = KLINE_PERIOD_UNIT[period];
  const warmed = series.map((r) => r.c);
  const mas = KLINE_MAS.map((ma) => movingAverage(warmed, ma.win).slice(offset));
  const candles = series.slice(offset);
  const endOf = (r) => r.end ?? r.date;
  const theme = klineTheme();
  const hasVol = candles.some((r) => r.v !== null);   // 底部要讓給成交量

  const chart = LWC.createChart(box, {
    autoSize: true,
    layout: { background: { type: LWC.ColorType.Solid, color: 'transparent' },
      textColor: theme.text, fontSize: 11, attributionLogo: true,
      panes: { separatorColor: theme.line } },
    grid: { vertLines: { visible: false }, horzLines: { color: theme.line } },
    // 上緣留給左上角的說明列；手機上那兩行比較佔高度
    rightPriceScale: { borderVisible: false,
      scaleMargins: { top: box.clientWidth < 520 ? 0.24 : 0.16, bottom: hasVol ? 0.24 : 0.06 } },
    timeScale: { borderVisible: false, rightOffset: 3, minBarSpacing: 2 },
    crosshair: { mode: LWC.CrosshairMode.Normal },
    // 手機上直的滑動要留給整頁捲動，不然手指一碰到圖就卡住
    handleScroll: { vertTouchDrag: false },
    // 十字線底下的日期：預設是「22 10月 '26」，改成跟全站一樣的 2026-10-22
    // 價格最多兩位小數、尾巴的 0 不寫：2,125、186.5、32.45；法人那格的 50.00 也就成了 50
    // 週／月 K 在十字線底下標出是哪一週、哪個月：2026-12-15 週、2026-12 月
    localization: { locale: 'zh-TW',
      timeFormatter: (t) => (period === 'week' ? `${klineDate(t)} 週`
        : period === 'month' ? `${klineDate(t).slice(0, 7)} 月` : klineDate(t)),
      priceFormatter: (p) => p.toLocaleString('en-US', { maximumFractionDigits: 2 }) },
  });

  const candle = chart.addSeries(LWC.CandlestickSeries, {
    upColor: theme.up, downColor: theme.down, borderVisible: false,
    wickUpColor: theme.up, wickDownColor: theme.down,
    priceLineVisible: false,
  });
  candle.setData(candles.map((r) => ({ time: r.date, open: r.o, high: r.h, low: r.l, close: r.c })));

  // 成交量疊在 K 線那一格的底部（自己一把看不見的刻度，佔下面兩成），不另外開一格。
  // 顏色跟 K 棒同一套（收≥開 紅），淡一點才不會搶走 K 線
  let paintVol = null;
  if (hasVol) {
    const vol = chart.addSeries(LWC.HistogramSeries, {
      priceScaleId: 'vol', priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'volume' },
    });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 }, visible: false });
    paintVol = (t) => vol.setData(candles.flatMap((r) => (r.v === null ? []
      : [{ time: r.date, value: r.v, color: `${r.c >= r.o ? t.up : t.down}55` }])));
    paintVol(theme);
  }

  const lines = KLINE_MAS.map((ma, i) => {
    const line = chart.addSeries(LWC.LineSeries, {
      color: ma.color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    line.setData(candles.flatMap((r, j) => (mas[i][j] === null ? [] : [{ time: r.date, value: mas[i][j] }])));
    return line;
  });

  // 事件的日期不一定是交易日（處置起日是日曆日、除權息那天可能停牌）。
  // 日 K 對到當天或之後的第一根；週／月 K 對到「所屬的那一根」：先找同一週／同一月，
  // 那一段剛好沒有那天（例如週一放假、事件日是週一）就退回「time ≤ 事件日的最後一根」。
  // 比第一根還早的事件不畫（暖身那段載進來的）。
  const dates = candles.map((r) => r.date);
  const firstAtLeast = (arr, date) => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < date) lo = mid + 1; else hi = mid; }
    return lo;
  };
  const byKey = agg ? new Map(candles.map((r) => [klinePeriodKey(r.date, period), r.date])) : null;
  const snap = (date) => {
    if (!candles.length || date < dates[0]) return undefined;
    if (!agg) return dates[firstAtLeast(dates, date)];
    const hit = byKey.get(klinePeriodKey(date, period));
    if (hit) return hit;
    const j = firstAtLeast(dates, date);
    return dates[j < dates.length && dates[j] === date ? j : j - 1];
  };
  const markers = [];
  const notes = new Map();        // K 線日期 → 說明列要多列的事件
  const periods = [];
  let instiByDate = null;
  let repaint = null;
  extras.forEach((x) => {
    if (x.kind === 'level') {
      candle.createPriceLine({ price: x.price, color: x.color, lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true, title: x.label });
    } else if (x.kind === 'marks') {
      x.items.forEach((m) => markers.push({
        time: m.date,
        position: m.high ? 'aboveBar' : 'belowBar',
        shape: m.high ? 'arrowUp' : 'arrowDown',
        color: m.high ? theme.up : theme.down,
        size: 0.7,
      }));
    } else if (x.kind === 'events') {
      x.items.forEach((e) => {
        const time = snap(e.date);
        if (!time) return;
        markers.push({ time, ...KLINE_EVENTS[e.kind] });
        notes.set(time, [...(notes.get(time) || []), e]);
      });
      periods.push(...x.periods);
    } else if (x.kind === 'insti') {
      // 週／月 K：同一根裡的每一天加總（三邊分開加，說明列還要拆）
      instiByDate = new Map();
      x.rows.forEach((r) => {
        const time = agg ? snap(r.date) : r.date;
        if (!time) return;
        const had = instiByDate.get(time);
        instiByDate.set(time, had ? { ...had, fo: had.fo + r.fo, tr: had.tr + r.tr, de: had.de + r.de } : r);
      });
      const bars = chart.addSeries(LWC.HistogramSeries, {
        priceLineVisible: false, lastValueVisible: false, priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      }, 1);
      repaint = (t) => bars.setData(candles.flatMap((r) => {
        const v = instiByDate.get(r.date);
        if (!v) return [];
        const sum = v.fo + v.tr + v.de;
        return [{ time: r.date, value: sum, color: sum >= 0 ? t.up : t.down }];
      }));
      repaint(theme);
      const panes = chart.panes();
      panes[0].setStretchFactor(3);
      panes[1].setStretchFactor(1);
    }
  });
  let ind = null;               // { type, v: { a, b, c } }，說明列要用
  const indX = extras.find((x) => x.kind === 'ind' && x.type !== 'none');
  if (indX) {
    const full = klineIndicator(indX.type, series, agg ? aggFactors(indX.type, series, indX.factors) : indX.factors);
    const v = { a: full.a.slice(offset), b: full.b.slice(offset), c: full.c.slice(offset) };
    ind = { type: indX.type, v, empty: indX.type !== 'margin' && v.a.every((x) => x === null) };
    const pane = chart.panes().length;
    const pts = (arr) => candles.flatMap((r, j) => (arr[j] === null ? [] : [{ time: r.date, value: arr[j] }]));
    const line = (arr, color, scale) => chart.addSeries(LWC.LineSeries, {
      color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      ...(scale ? { priceScaleId: scale } : {}),
    }, pane).setData(pts(arr));
    if (ind.type === 'macd') {
      const osc = chart.addSeries(LWC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
      const paintOsc = (t) => osc.setData(candles.flatMap((r, j) => (v.c[j] === null ? []
        : [{ time: r.date, value: v.c[j], color: v.c[j] >= 0 ? t.up : t.down }])));
      paintOsc(theme);
      const prevPaint = repaint;
      repaint = (t) => { if (prevPaint) prevPaint(t); paintOsc(t); };
    }
    if (ind.type === 'margin') {
      // 融資在右邊的刻度；融券、借券通常小一兩個量級，各自一把看不見的刻度，只看形狀，數字看說明列
      line(v.a, IND_COLORS.a);
      line(v.b, IND_COLORS.b, 'short');
      if (v.c.some((x) => x !== null)) line(v.c, IND_COLORS.c, 'borrow');
      ['short', 'borrow'].forEach((id) => {
        try { chart.panes()[pane].priceScale(id).applyOptions({ visible: false }); } catch (err) { /* 沒有那一條 */ }
      });
    } else {
      line(v.a, IND_COLORS.a);
      if (ind.type !== 'rsi') line(v.b, IND_COLORS.b);
    }
    // 參考線：KD 的 80／20、RSI 的 70／50／30（RSI 分頁看的就是這三條）
    const guides = { kd: [80, 20], rsi: [70, 50, 30], macd: [], margin: [] }[ind.type];
    if (guides.length) {
      const host = chart.panes()[pane].getSeries()[0];
      guides.forEach((g) => host.createPriceLine({ price: g, color: theme.text, lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted, axisLabelVisible: false }));
    }
    chart.panes()[0].setStretchFactor(3);
    chart.panes()[pane].setStretchFactor(1);
  }
  if (markers.length) {
    markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    LWC.createSeriesMarkers(candle, markers);
  }
  chart.timeScale().fitContent();

  // 左上角的說明列：平常顯示最後一天，十字線移到哪一天就換成那一天
  const legend = document.createElement('div');
  legend.className = 'kline-legend';
  box.appendChild(legend);
  const byDate = new Map(candles.map((r, j) => [r.date, j]));
  const paintLegend = (j) => {
    const r = candles[j];
    if (!r) { legend.innerHTML = ''; return; }
    const prev = j > 0 ? candles[j - 1].c : null;
    const chg = prev ? ((r.c - prev) / prev) * 100 : null;
    const cls = chg === null ? '' : trend(chg);
    const mav = KLINE_MAS.map((ma, i) => (mas[i][j] === null ? ''
      : `<span style="color:${ma.color}">${agg ? `${ma.win}${period === 'month' ? '個月' : '週'}` : `MA${ma.win}`} ${num(mas[i][j], 2)}</span>`)).join('');
    let insti = '';
    if (instiByDate) {
      const v = instiByDate.get(r.date);
      const sum = v ? v.fo + v.tr + v.de : null;
      insti = `<div>法人合計 ${v ? `<b class="${trend(sum)}">${signedOku(sum)}</b>
        <span class="kline-legend__sub">外 ${signedOku(v.fo)}　投 ${signedOku(v.tr)}　自 ${signedOku(v.de)}</span>`
        : '<span class="kline-legend__sub">三邊都不到 0.05 億</span>'}</div>`;
    }
    const indLegend = (k) => {
      if (!ind) return '';
      const { a, b, c } = ind.v;
      const f = (x) => (x === null ? '—' : num(x, 2));
      const span = (color, text) => `<span style="color:${color}">${text}</span>`;
      const body = {
        macd: () => `${span(IND_COLORS.a, `DIF ${f(a[k])}`)}${span(IND_COLORS.b, `DEA ${f(b[k])}`)}柱 ${f(c[k])}`,
        kd: () => `${span(IND_COLORS.a, `K ${f(a[k])}`)}${span(IND_COLORS.b, `D ${f(b[k])}`)}`,
        rsi: () => span(IND_COLORS.a, `RSI14 ${f(a[k])}`),
        margin: () => {
          const lots = (x) => (x === null ? '—' : `${num(x, 0)} 張`);
          const prev = k > 0 ? a[k - 1] : null;
          const chg = a[k] === null || prev === null ? '' : `（${a[k] - prev > 0 ? '+' : ''}${num(a[k] - prev, 0)}）`;
          return `${span(IND_COLORS.a, `融資 ${lots(a[k])}${chg}`)}${span(IND_COLORS.b, `融券 ${lots(b[k])}`)}`
            + (c[k] === null ? '' : span(IND_COLORS.c, `借券賣出 ${lots(c[k])}`));
        },
      }[ind.type]();
      // 週／月 K 根數少，MACD、RSI 要 60 根才開始畫，月 K 兩年根本湊不滿——講出來，免得以為壞了
      const empty = ind.empty ? `<span>${unit} K 只有 ${series.length} 根，要 ${IND_WARMUP[ind.type]} 根才開始畫</span>` : '';
      return `<div class="kline-legend__ma">${empty || body}</div>`;
    };
    // 處置期間跟這一根有重疊就標（週／月 K 一根涵蓋好幾天）；這一根已經列了處置開始的就不重複
    const events = [
      ...periods.filter((p) => p.from <= endOf(r) && r.date <= p.to && !(notes.get(r.date) || []).some((e) => e.kind === 'disp'))
        .map((p) => p.label),
      ...(notes.get(r.date) || []).map((e) => e.label),
    ];
    const when = period === 'week' ? `${r.date} 週` : period === 'month' ? `${r.date.slice(0, 7)} 月` : r.date;
    const spanText = agg ? `<span class="kline-legend__sub">${r.date.slice(5)}～${endOf(r).slice(5)}，${r.days.length} 天</span>` : '';
    legend.innerHTML = `<div><b>${esc(when)}</b>${spanText}
        開 ${num(r.o, 2)}　${r.bare ? '' : `高 ${num(r.h, 2)}　低 ${num(r.l, 2)}　`}收 <b class="${cls}">${num(r.c, 2)}</b>
        ${chg === null ? '' : `<em class="${cls}">${chg > 0 ? '+' : ''}${chg.toFixed(2)}%</em>`}
        ${r.v === null ? '' : `<span class="kline-legend__sub">量 ${num(r.v, 0)} 張</span>`}</div>
      <div class="kline-legend__ma">${mav}</div>${insti}${indLegend(j)}
      ${events.map((t) => `<div class="kline-legend__event">${esc(t)}</div>`).join('')}`;
  };
  paintLegend(candles.length - 1);
  chart.subscribeCrosshairMove((p) => {
    const j = p && p.time ? byDate.get(klineDate(p.time)) : undefined;
    paintLegend(j === undefined ? candles.length - 1 : j);
  });

  // 切換深淺色時跟著換色
  const watch = new MutationObserver(() => {
    const t = klineTheme();
    chart.applyOptions({ layout: { textColor: t.text, panes: { separatorColor: t.line } },
      grid: { horzLines: { color: t.line } } });
    candle.applyOptions({ upColor: t.up, downColor: t.down, wickUpColor: t.up, wickDownColor: t.down });
    if (paintVol) paintVol(t);
    if (repaint) repaint(t);
  });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  const handle = { chart, lines, destroy() { watch.disconnect(); chart.remove(); legend.remove(); } };
  state.charts.push(handle);
  return handle;
}

async function renderStockPicker(view) {
  const today = await loadDaily(state.date);
  view.innerHTML = `<div class="controls"><input type="search" id="q2" placeholder="輸入代號或名稱，例如 2330 / 台積電"></div>
    <section class="card"><h2>選擇個股 <small>${state.date} 前 ${TOP} 名</small></h2><div id="pick"></div></section>`;
  const top = today.stocks.filter((s) => s.rank <= TOP);
  const paint = (q = '') => {
    const key = q.trim().toLowerCase();
    const hits = top
      .filter((s) => !key || s.code.toLowerCase().includes(key) || s.name.toLowerCase().includes(key))
      .slice(0, 60);
    // 打了字才連沒進榜的一起找（industry.json 的全市場名稱），列在榜內的後面
    const inTop = new Set(top.map((s) => s.code));
    const rest = key ? Object.entries(state.names)
      .filter(([c, n]) => !inTop.has(c) && (c.toLowerCase().includes(key) || String(n).toLowerCase().includes(key)))
      .slice(0, 30) : [];
    const restHtml = rest.length ? `<p class="note">沒在今天前 ${TOP} 名裡的：</p>
      ${rest.map(([c, n]) => `<a class="row" href="#/stock/${esc(c)}"><span class="ident"><span class="name">${esc(n)}</span>
        <span class="code">${esc(c)}</span></span></a>`).join('')}` : '';
    $('#pick').innerHTML = (stockList(hits.map((s) => ({ s }))) + restHtml)
      || '<p class="hint">找不到符合的股票</p>';
  };
  paint();
  $('#q2').addEventListener('input', (e) => paint(e.target.value));
}

// --------------------------------------------------------------------------
// 個股的法人歷史
//
// 買超頁看的是「這一天全市場誰買最多」，個股頁要的是反過來的「這一檔過去幾週
// 法人怎麼進出」。資料是後端轉置好的 insti/stock/{代號}.json（一檔一個檔）——
// 前端自己抓幾十天的每日檔來轉的話，一天 43 KB、抓 60 天是 2.6 MB，
// 而使用者要的只有其中一檔。
//
// 日期是**稀疏**的：三邊的估算金額都不到 0.05 億的那幾天不進每日檔，這裡也就沒有。
// 缺的那幾天代表「那天法人動的是零頭」，不是「沒有資料」，所以畫成 0 是對的
// —— 但要在說明裡講出來，不然看起來像斷訊。
// --------------------------------------------------------------------------
// 每一天存的四個值，順序即 scripts/institutions.py 的 STOCK_FIELDS。
const S_FO = 0;
const S_TR = 1;
const S_DE = 2;
const S_CLOSE = 3;

// 三邊在圖上的顏色。與買超頁的 chip 沒有共用色票（那裡靠紅綠表示買賣方向），
// 這裡三條並排，要的是彼此分得開。
const INSTI_COLORS = { fo: '#2f6fed', tr: '#7b61ff', de: '#e8912d' };

/**
 * 個股融資券：margin/stock/<代號>.json 只存起始日與每天的數字，日期對 margin.json 的 d。
 * 回傳 { 日期: [融資, 融券, 借券?] }；這一檔兩年內沒有任何餘額就是 404，當成空的。
 */
const marginStockCache = new Map();
function loadMarginStock(code) {
  if (!marginStockCache.has(code)) {
    marginStockCache.set(code, Promise.all([
      yearFile(`${DATA}/margin.json`),
      getJSON(`${DATA}/margin/stock/${code}.json`).catch(() => null),
    ]).then(([all, one]) => {
      const out = {};
      if (!all || !one) return out;
      const at = all.d.indexOf(one.from);
      if (at < 0) return out;
      one.v.forEach((row, i) => { if (row && all.d[at + i]) out[all.d[at + i]] = row; });
      return out;
    }));
  }
  return marginStockCache.get(code);
}

function loadInstiStock(code) {
  if (!state.instiStock.has(code)) {
    // 這一檔從來沒沾到過法人的買賣（或整份資料還沒轉置）就是 404，不是錯誤
    state.instiStock.set(code, getJSON(`${DATA}/insti/stock/${code}.json`).catch(() => null));
  }
  return state.instiStock.get(code);
}

/**
 * 序列檔 -> [{date, fo, tr, de, close}]（金額已換成億），只留 state.date 當天以前的。
 * 個股頁的日期選單可以往回翻，翻到哪一天就只該看到那一天為止的資料。
 */
function instiStockRows(payload, upTo) {
  if (!payload || !payload.d) return [];
  const out = [];
  payload.d.forEach((date, i) => {
    if (date > upTo) return;
    const row = payload.v[i];
    const close = row[S_CLOSE];
    out.push({
      date,
      close,
      fo: (row[S_FO] * close) / 1e8,
      tr: (row[S_TR] * close) / 1e8,
      de: (row[S_DE] * close) / 1e8,
      lots: { fo: row[S_FO], tr: row[S_TR], de: row[S_DE] },
    });
  });
  return out;
}

/**
 * 最後 win 個有資料的交易日裡，「與淨額同方向那幾天」的股數加權收盤均價。
 *
 * 與後端 avg_prices() 必須是同一個定義，不然個股頁與買超頁會給出兩個不一樣的
 * 數字。**不能**用「累計金額 ÷ 累計股數」——淨額是相減的結果，拿它當分母會算出
 * 負的價格（見 institutions.py 的說明）。
 */
function instiAvgPrice(rows, key, win) {
  const tail = rows.slice(-win);
  const net = tail.reduce((sum, r) => sum + r.lots[key], 0);
  if (!net) return null;
  const want = net > 0 ? 1 : -1;
  let amount = 0;
  let shares = 0;
  for (const r of tail) {
    const lots = r.lots[key];
    if (lots && Math.sign(lots) === want) {
      amount += lots * r.close;
      shares += lots;
    }
  }
  return shares ? amount / shares : null;
}

/** 堆疊長條圖。三邊疊在一起，零軸上下各自是買超與賣超。 */
function drawStack(LWC, box, labels, series, suffix = '') {
  const handle = LWChart.draw(LWC, box, { dates: labels, stack: true, suffix, emptyText: '0',
    series: series.map((s) => ({ ...s, kind: 'bar', signed: true })) });
  state.charts.push(handle);
  return handle;
}

// 個股的月營收走勢：revenue/stock/<代號前兩碼>.json（build_revenue.py），同一份檔裡約百來檔，
// 抓一次整份留著。{代號: [第一個月, [營收（億）…], [年增 %…]]}，沒報的月份是 null。
const REV_STOCK = new Map();
const REV_MONTHS = 36;          // 圖上畫幾個月
const REV_HI = 12;              // 比前幾個月都高算新高，跟營收頁、策略頁同一個定義

function loadRevStock(code) {
  // ETF（00 開頭）不申報營收，也就沒有 revenue/stock/00.json——不抓，免得每開一檔 ETF 就一則 404
  if (code.startsWith('00')) return Promise.resolve(null);
  const k = code.slice(0, 2);
  if (!REV_STOCK.has(k)) REV_STOCK.set(k, getJSON(`${DATA}/revenue/stock/${k}.json`).catch(() => null));
  return REV_STOCK.get(k).then((all) => (all && all[code]) || null);
}

/** [第一個月, 營收, 年增] → 每個月一列，另外算「12 個月新高」與連續年增。 */
function revRows(raw) {
  if (!raw) return [];
  const [m0, rv, yy] = raw;
  let y = Number(m0.slice(0, 4));
  let m = Number(m0.slice(5));
  return rv.map((v, i) => {
    const prev = rv.slice(Math.max(0, i - REV_HI), i).filter((x) => x !== null);
    const row = { m: `${y}-${String(m).padStart(2, '0')}`, rev: v, yoy: yy[i],
      hi: v !== null && prev.length >= REV_HI - 2 && v > Math.max(...prev) };
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    return row;
  });
}

function revenueCard(rows) {
  if (!rows.length) {
    return `<section class="card"><h2>月營收</h2><p class="hint">這一檔沒有月營收資料（ETF 或不用申報的公司）。</p></section>`;
  }
  const last = rows[rows.length - 1];
  let run = 0;
  for (let i = rows.length - 1; i >= 0 && rows[i].yoy > 0; i -= 1) run += 1;
  const shown = rows.slice(-REV_MONTHS);
  const highs = shown.filter((r) => r.hi).length;
  return `<section class="card">
    <h2>月營收 <small>近 ${shown.length} 個月 · 億元</small></h2>
    <div class="stat-grid">
      <div class="stat"><b>${last.rev === null ? '—' : num(last.rev, 2)}</b><span>${esc(last.m)} 營收（億）</span></div>
      <div class="stat"><b class="${trend(last.yoy)}">${last.yoy === null ? '—' : `${last.yoy > 0 ? '+' : ''}${num(last.yoy, 1)}%`}</b><span>年增</span></div>
      <div class="stat"><b>${last.hi ? '是' : '否'}</b><span>創 ${REV_HI} 個月新高</span></div>
      <div class="stat"><b>${run}</b><span>連續年增（月）</span></div>
    </div>
    <div class="chart-box lwc" id="c-rev"></div>
    <p class="note">藍色的那幾根是創 ${REV_HI} 個月新高的月份（比前 ${REV_HI} 個月都高），這一段有 ${highs} 個月；灰色是其他月份。
      營收是公司自己申報的當月數字，沒有季節調整——要看成長看下面的年增率。</p>
    <div class="chart-box lwc" id="c-revyoy"></div>
    <p class="note">年增率＝跟去年同月比。建設公司交屋才認列營收，年增率常會跳到幾千 %，那不是生意變好。
      <a class="linky" href="rev.html">看這個月誰剛公布營收 →</a></p>
  </section>`;
}

function drawRevenue(LWC, rows) {
  const shown = rows.slice(-REV_MONTHS);
  const labels = shown.map((r) => r.m);
  state.charts.push(LWChart.draw(LWC, $('#c-rev'), {
    dates: labels, month: true, emptyText: '沒有',
    series: [{ kind: 'bar', label: '營收（億）', data: shown.map((r) => r.rev), color: 'rgba(128,128,128,.45)',
      colors: shown.map((r) => (r.hi ? LINE.rank : null)) }],
    extra: (i) => (shown[i] && shown[i].hi ? `創 ${REV_HI} 個月新高` : ''),
  }));
  state.charts.push(LWChart.draw(LWC, $('#c-revyoy'), {
    dates: labels, month: true, suffix: '%', digits: 1, emptyText: '沒有', zero: true,
    series: [{ kind: 'baseline', label: '年增率', data: shown.map((r) => r.yoy), signed: true }],
  }));
}

// --------------------------------------------------------------------------
// 分頁：多圖（自選股一頁排滿小走勢圖）
//
// 自選股十幾檔，一檔一檔點進個股頁太慢。這一頁每檔一張小卡：收盤走勢、期間漲跌、最新收盤，
// 依期間漲跌排，點了進個股頁。K 線檔沒有還原除權息——除息那天的跳空是真的，跟個股頁的 K 線一樣。
// 沒進過成交值排行的股票沒有 K 線檔，那幾檔列在最下面。
// --------------------------------------------------------------------------
const GRID_SPANS = [
  { value: 20, label: '近 20 日' },
  { value: 60, label: '近 60 日' },
  { value: 120, label: '近 120 日' },
];

/**
 * 單日漲跌超過 ±11%（漲跌停是 10%，交易上做不到）的跳空是分割、減資這類事件，把那一天之前的價格
 * 按比例接起來；不然一次 1 拆 4 會畫成崩盤 75%。除息（一般不到 10%）不處理，跟個股頁的 K 線一致。
 */
function joinGaps(closes) {
  const out = closes.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const r = closes[i] / closes[i - 1];
    if (r > 1.11 || r < 0.89) for (let k = 0; k < i; k += 1) out[k] *= r;
  }
  return out;
}

function miniLine(closes, up) {
  const W = 160;
  const H = 48;
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const x = (k) => (k / Math.max(1, closes.length - 1)) * W;
  const y = (v) => 2 + (1 - (v - lo) / (hi - lo || 1)) * (H - 4);
  const pts = closes.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return `<svg class="wgrid__spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <line class="wgrid__base" x1="0" x2="${W}" y1="${y(closes[0]).toFixed(1)}" y2="${y(closes[0]).toFixed(1)}"/>
    <polyline class="${up ? 'up' : 'down'}" points="${pts}"/></svg>`;
}

async function renderWatchGrid(view) {
  // 自選（stocktracker.watch）與紀律頁的持股（stocktracker.rule.pos）一起列：兩份各存各的、
  // 這裡只讀不寫，持股的那幾張卡標出門派。同一檔兩邊都有就只出一張。
  const pos = loadRulePos();
  const heldBy = new Map();
  pos.forEach((p) => {
    if (!heldBy.has(p.code)) heldBy.set(p.code, []);
    heldBy.get(p.code).push(p.school);
  });
  const codes = [...new Set([...state.watch, ...heldBy.keys()])];
  if (!codes.length) {
    view.innerHTML = `<p class="hint">還沒有自選股或持股。在排行榜或個股頁點「☆ 自選」，或在<a class="linky" href="rule.html">趨勢紀律</a>頁加入持股，
      這裡就會一頁排滿它們的走勢。</p>`;
    return;
  }
  const today = await loadDaily(state.date);
  const names = new Map(today.stocks.map((s) => [s.code, s]));
  const month = state.date.slice(0, 7);
  const back = Math.ceil(state.gridSpan / 18) + 1;           // 一個月約 20 個交易日，多抓一個月
  const all = await Promise.all(codes.map(async (code) => {
    const rows = (await loadKlineAuto(code, names.get(code)?.m ?? null, monthBack(month, back), month))
      .filter((r) => r.date <= state.date && r.c);
    return { code, rows: rows.slice(-state.gridSpan) };
  }));
  const cards = all.filter((x) => x.rows.length >= 2).map((x) => {
    const c = joinGaps(x.rows.map((r) => r.c));
    const chg = (c[c.length - 1] / c[0] - 1) * 100;
    return { ...x, closes: c, chg, last: c[c.length - 1] };
  }).sort((a, b) => b.chg - a.chg);
  const none = all.filter((x) => x.rows.length < 2).map((x) => x.code);
  const label = (code) => names.get(code)?.name || state.names[code] || code;
  const schoolLabel = (k) => (StockJudge.trend.SCHOOLS[k] || { label: k }).label;
  const tag = (code) => {
    const held = heldBy.get(code);
    if (!held) return '';
    return `<span class="wgrid__tag">持股・${[...new Set(held)].map((k) => esc(schoolLabel(k))).join('／')}${
      state.watch.has(code) ? '' : '（不在自選）'}</span>`;
  };
  const nWatch = state.watch.size;
  const nHeld = heldBy.size;
  view.innerHTML = `
    <div class="controls">${pills('gridspan', GRID_SPANS, state.gridSpan)}</div>
    <section class="card">
      <h2>自選與持股走勢 <small>${cards.length} 檔（自選 ${nWatch}、持股 ${nHeld}）· 依期間漲跌排 · 到 ${state.date}</small></h2>
      <div class="wgrid">${cards.map((x) => `<a class="wgrid__card${heldBy.has(x.code) ? ' is-held' : ''}" href="#/stock/${esc(x.code)}">
          <span class="wgrid__head"><b>${esc(label(x.code))}</b><small>${esc(x.code)}</small></span>
          ${tag(x.code)}
          ${miniLine(x.closes, x.chg >= 0)}
          <span class="wgrid__foot"><span>${num(x.last, 2)}</span><b class="${trend(x.chg)}">${x.chg > 0 ? '+' : ''}${num(x.chg, 1)}%</b></span>
        </a>`).join('')}</div>
      <p class="note">漲跌是期間第一天收盤到 ${state.date} 收盤。單日跳空超過漲跌停的（分割、減資）接起來算，除息沒有還原。
        虛線是期間第一天的收盤。</p>
      <p class="note">左邊有一條藍線、標著「持股」的是<a class="linky" href="rule.html">趨勢紀律</a>頁「我的持股」裡的股票，
        出場線的判定在趨勢紀律頁與各檔的個股頁。自選與持股是兩份清單，這裡只是一起顯示——在這裡看不會搬動或刪掉任何一份。</p>
      ${none.length ? `<p class="note">沒有 K 線資料：${none.map(esc).join('、')}</p>` : ''}
    </section>`;
}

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

// 紀律頁的持股（rule.js 的 KEYS.pos）。這裡只讀、不寫，格式由紀律頁決定：[{ code, school, … }]
const RULE_POS_KEY = 'stocktracker.rule.pos';

function loadRulePos() {
  try {
    const raw = JSON.parse(localStorage.getItem(RULE_POS_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((p) => p && typeof p.code === 'string') : [];
  } catch (err) {
    return [];   // 無痕模式或格式壞了就當作沒有持股
  }
}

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
  view.innerHTML = `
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
    </div>`;
  if (reopen.size) {
    view.querySelectorAll('details > summary').forEach((el) => {
      if (reopen.has(el.textContent.trim())) el.parentElement.open = true;
    });
  }
  placeStockAnchors();

  // 過去訊號：點開才載全部 K 線（月檔有快取，畫週／月 K 時載過就不用再抓）
  const sigBox = $('#sec-sigs');
  if (sigBox) {
    const paintSigs = async () => {
      if (!sigBox.open || sigBox.dataset.done) return;
      sigBox.dataset.done = '1';
      const body = $('#sigs-body');
      try {
        const rows = fillCandles(await loadKlineAuto(code, market, '0000-01', state.date.slice(0, 7)))
          .filter((r) => r.date <= state.date && r.o);
        const [ex, stats] = await Promise.all([
          rows.length ? loadStockEvents(code, rows[0].date, rows[rows.length - 1].date) : { factors: {} },
          loadSignalStats()]);
        if (paint === stockPaint && body.isConnected) body.innerHTML = stockSignalsHtml(rows, ex.factors || {}, instiAll, stats);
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

// --------------------------------------------------------------------------
// 分頁：大戶（集保股權分散）
//
// 集保結算所每週五結算一次，把每一檔的股東依持股張數分級。這一頁只問一件事：
// 這一段時間，籌碼是往大戶那邊集中，還是散到散戶手上。
//
// 「大戶」從幾張算起是可以選的。市場上 400 張與 1,000 張兩種說法都有人用，
// 而且看的東西不一樣：400 張以上含了不少中實戶，1,000 張以上幾乎只剩法人與公司派。
// 官方那張表的級距就是 100／200／400／600／800／1,000 張，門檻只能從這裡挑 ——
// 中間的數字（比如 500 張）官方沒有分，硬給只會是假的精確。
//
// 兩件事一定要先講清楚，不然這一頁很容易被讀成「主力在買」：
//   1. 集保分的是「帳戶」不是實質股東。外資的持股掛在保管銀行底下，一家保管銀行
//      就是一個千張大戶；公司派、董監與庫藏股同樣落在大戶級距。台積電的千張大戶
//      常年在八成以上，那是外資與國發基金，不是有人在偷偷吃貨。
//   2. 這是一週一次的存量快照，不是買賣紀錄。看得出集中度往哪邊移動，
//      看不出是誰買的、什麼價位買的。
// --------------------------------------------------------------------------
const HOLDER_SPANS = [
  { value: 'w1', label: '較前一週', days: 7, min: 4, max: 21 },
  { value: 'm1', label: '近一月', days: 30, min: 15, max: 60 },
  { value: 'q1', label: '近一季', days: 90, min: 45, max: 200 },
  { value: 'y1', label: '近一年', days: 365, min: 200, max: 600 },
];

// 快照裡每一檔的 17 個數字，順序即 scripts/holders.py 的 FIELDS，兩邊必須一致：
// cum1..cum15 是「第 N 級（含）以上佔集保庫存數的比例」，再加股東人數與庫存張數。
const H_CUM = 0;         // cum1 的位置；第 N 級以上就在 H_CUM + N - 1
const H_HEADS = 15;      // p10 的位置；第 N 級以上的戶數就在 H_HEADS + N - HEADS_BASE
const HEADS_BASE = 10;   // 只有大戶那六層（第 10~15 級）留了戶數
const H_PEOPLE = 21;     // 股東人數（集保帳戶數，十五級合計）
const H_LOTS = 22;       // 集保庫存張數

// 大戶門檻。官方的級距就這個解析度，選單只能從這些張數裡挑。
const HOLDER_LOTS = [
  { value: 100, label: '100 張' },
  { value: 200, label: '200 張' },
  { value: 400, label: '400 張' },
  { value: 600, label: '600 張' },
  { value: 800, label: '800 張' },
  { value: 1000, label: '1000 張' },
];
// 張數 -> 級距編號，與 scripts/holders.py 的 LEVEL_OF_LOTS 是同一套定義
const LOT_LEVEL = { 100: 10, 200: 11, 400: 12, 600: 13, 800: 14, 1000: 15 };
const SMALL_LEVEL = 10;        // 散戶＝不到 100 張，也就是 cum1 減 cum10
const TOP_LEVEL = 15;          // 千張大戶
const HOLDER_LOTS_KEY = 'stocktracker.holderlots';

const HOLDER_TOP = 20;         // 每張榜取前幾名
const HOLDER_ROWS = 26;        // 個股頁的逐週明細最多列幾個資料日（約半年的週資料）
const HOLDER_MOVE_MIN = 0.01;  // 小於這個 pp 的變化只是四捨五入的雜訊，不算加碼或減碼

// 三條比例線與一條人數線。與 K 線那組均線的顏色分開，免得看起來像同一種東西。
const HLINE = { big: '#d92d20', top: '#7b61ff', small: '#0d9145', people: '#2f6fed' };

function loadHolderIndex() {
  // 集保一週才動一次，與交易日無關，所以目錄一律抓最新的；
  // 每週快照與個股序列都是「同一個網址內容不再變」的檔案，照常吃快取。
  if (!state.holders) state.holders = getJSON(`${DATA}/holders/index.json`, { cache: 'reload' });
  return state.holders;
}

function loadHolderWeek(date) {
  if (!state.holderWeek.has(date)) {
    state.holderWeek.set(date, getJSON(`${DATA}/holders/weekly/${date}.json`));
  }
  return state.holderWeek.get(date);
}

function loadHolderStock(code) {
  if (!state.holderStock.has(code)) {
    state.holderStock.set(code, getJSON(`${DATA}/holders/stock/${code}.json`).catch(() => null));
  }
  return state.holderStock.get(code);
}

/**
 * 個股頁用：目錄有列出代號清單（index.json 的 codes）就先對一下，沒有序列的不去抓，免得每開一檔就多一則 404。
 * 舊版的目錄沒有 codes，照舊直接抓。
 */
async function loadHolderStockIfListed(code) {
  const index = await loadHolderIndex().catch(() => null);
  if (index && Array.isArray(index.codes) && !index.codes.includes(code)) return null;
  return loadHolderStock(code);
}

const daysBetween = (from, to) => Math.round((new Date(to) - new Date(from)) / 86400000);

const holderSpanSpec = () => HOLDER_SPANS.find((s) => s.value === state.holderSpan) || HOLDER_SPANS[2];

/** 第 N 級（含）以上的持股比例。索引就是級距編號減一。 */
const cumAt = (row, level) => row[H_CUM + level - 1];

/** 目前選定的門檻以上的比例，例如「400 張以上」。 */
const bigAt = (row) => cumAt(row, LOT_LEVEL[state.holderLots]);

/**
 * 散戶（100 張以下）。cum1 是十五個級距的合計、cum10 是 100 張以上，兩者相減
 * 就是不到 100 張的那一段 —— 不用 100 減，因為 cum1 已經把「差異數調整」那一列
 * 排除在外了，拿 100 去減會把它算進散戶頭上。
 */
const smallAt = (row) => cumAt(row, 1) - cumAt(row, SMALL_LEVEL);

/**
 * 第 N 級（含）以上有幾個集保帳戶。
 *
 * 這個數字是用來拆穿比例的：級距是門檻不是連續的尺，一個原本持有 900 張的帳戶
 * 買到 1,100 張，他整個部位會一次跳到千張那一層 —— 比例搬動一大塊、戶數只多一個。
 * 小型股上這是常態（一檔七萬張的股票，一個千張帳戶就佔 1.3 個百分點），
 * 只看比例會把「原本就在的人跨過了那條線」讀成「有人從市場上大買」。
 */
const headsAt = (row, level) => row[H_HEADS + level - HEADS_BASE];

/** 目前選定門檻以上有幾戶。 */
const bigHeads = (row) => headsAt(row, LOT_LEVEL[state.holderLots]);

const headsText = (n) => (n === null || n === undefined ? '—' : `${n.toLocaleString('zh-TW')} 戶`);

/**
 * 這一層握有幾張。比例乘上集保庫存換算而來 —— 比例只留兩位小數，所以尾數有幾張的
 * 誤差，看的是量級不是精確值。
 *
 * 之所以要把它換算出來：比例的分母（集保庫存）自己會變，減資或增資之後「比例上升」
 * 與「張數增加」可以是相反的兩件事。張數是那一層真正握著的東西，沒有分母問題。
 */
const lotsHeld = (row, pick) => Math.round((pick(row) / 100) * row[H_LOTS]);

/**
 * 戶數的變化是整數，寫成 +4 就好，不要跟比例的 pp 混在一起。
 * 沒變的寫 ±0 而不是 0 —— 一排 +2、+3 之間夾一個光禿禿的 0，會被讀成「只有 0 戶」。
 */
const headsDelta = (v) => (v === null || v === undefined ? '' : v === 0 ? '±0' : `${v > 0 ? '+' : ''}${v}`);

const lotsText = () => `${state.holderLots} 張以上`;

const pctText = (v) => (v === null || v === undefined ? '—' : `${v.toFixed(2)}%`);

/** 比例的變化用「百分點」不是「百分比」：87.5% 變 88.0% 是 +0.5pp，不是 +0.5%。 */
const ppText = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}pp`);

const peopleText = (n) =>
  (n === null || n === undefined ? '—'
    : n >= 10000 ? `${(n / 10000).toFixed(1)} 萬人` : `${n.toLocaleString('zh-TW')} 人`);

function mid(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** 目前選定的交易日往回找，最近一份集保資料是哪一週。都比它晚就回 null。 */
function holderWeekAt(weeks, date) {
  let found = null;
  for (const w of weeks) {
    if (w.d > date) break;
    found = w;
  }
  return found;
}

/**
 * 拿來比的那一份。集保是週資料，往前回補的那一段又稀疏到半年才一份，所以只接受
 * 落在 [min, max] 天之內的快照，並取最接近目標天數的那一份；湊不出來就回 null。
 *
 * 少了這個下限，「較前一週」會拿半年前那一筆去比 —— 算出來的數字是真的，
 * 標籤卻是假的。寧可顯示「—」，也不要給一個看起來很像上週的數字。
 */
function holderBaseWeek(weeks, cur, spec) {
  let best = null;
  let bestGap = Infinity;
  for (const w of weeks) {
    if (w.d >= cur.d) break;
    const gap = daysBetween(w.d, cur.d);
    if (gap < spec.min || gap > spec.max) continue;
    if (Math.abs(gap - spec.days) < bestGap) {
      best = w;
      bestGap = Math.abs(gap - spec.days);
    }
  }
  return best;
}

/** 一檔的某個數字變化；沒有基準就回 null（不是 0 —— 那是「沒得比」不是「沒有變」）。 */
const holderDelta = (entry, pick) => (entry.prev ? pick(entry.cur) - pick(entry.prev) : null);

/** 股東人數的變化用百分比：一檔 3 萬人、一檔 300 萬人，差幾個人不能放在一起比。 */
const peopleChange = (entry) =>
  (entry.prev && entry.prev[H_PEOPLE] ? (entry.cur[H_PEOPLE] / entry.prev[H_PEOPLE] - 1) * 100 : null);

function holderRow(entry) {
  const { stock, cur, prev } = entry;
  const chip = (label, text, delta, fmt) =>
    `<span class="chip">${label} ${text}${
      delta === null ? '' : ` <em class="${trend(delta)}">${fmt(delta)}</em>`}</span>`;
  const chips = [
    // 門檻已經選在千張時，再放一個千張的小字就是把同一個數字寫兩次
    ...(state.holderLots === 1000 ? [] : [
      chip('千張', pctText(cumAt(cur, TOP_LEVEL)),
        holderDelta(entry, (r) => cumAt(r, TOP_LEVEL)), ppText),
    ]),
    chip('散戶', pctText(smallAt(cur)), holderDelta(entry, smallAt), ppText),
    chip('股東', peopleText(cur[H_PEOPLE]), peopleChange(entry), (v) => signedPct(v, 1)),
  ].join('');
  const dBig = holderDelta(entry, bigAt);
  const dHeads = holderDelta(entry, bigHeads);
  return `<a class="row" href="#/holders/${stock.code}">
    <div class="rank"><span class="no">${stock.rank}</span><span class="delta flat">名次</span></div>
    <div class="ident">
      <span class="name">${state.watch.has(stock.code) ? '<span class="star">★</span>' : ''}${esc(stock.name)}</span>
      <span class="code">${stock.code}${stock.m ? ` · ${esc(MARKET_TAGS[stock.m])}` : ''}${
        hasIndustry() ? ` · ${esc(industryOf(stock.code))}` : ''}</span>
      <span class="chips">${chips}</span>
    </div>
    <div class="figures">
      <span class="value">${pctText(bigAt(cur))}</span>
      <span class="price">${esc(lotsText())}${prev ? ` <em class="${trend(dBig)}">${ppText(dBig)}</em>` : ''}</span>
      <span class="price">${headsText(bigHeads(cur))}${
        prev ? ` <em class="${trend(dHeads)}">${headsDelta(dHeads)}</em>` : ''}</span>
    </div>
  </a>`;
}

/**
 * 大戶清單。手機一列擠著三段 chip（千張／散戶／股東）加右邊三行數字，桌面一段一欄
 * ——這一頁的四張榜排序依據各不相同（大戶比例、戶數、股東人數），欄位攤開才看得出
 * 「這一張是依哪一個數字排的」。
 */
const holderList = (entries) => listOf(entries, holderRow, () => ({
  href: (e) => `#/holders/${e.stock.code}`,
  cols: [
    col('名次', W.rank, 'w-rank', (e) => `<b>${e.stock.rank}</b>`),
    col('名稱', W.name, 'w-name',
      (e) => wideName(e.stock.code, e.stock.name, e.stock.m)),
    ...(hasIndustry() ? [colIndustry((e) => e.stock.code, true)] : []),
    col(`${state.holderLots} 張以上`, W.pp, 'w-num w-val',
      (e) => pctText(bigAt(e.cur))),
    col('變化', W.pp, 'w-num', (e) => {
      const d = holderDelta(e, bigAt);
      return d === null ? '—' : `<em class="${trend(d)}">${ppText(d)}</em>`;
    }),
    col('大戶戶數', W.heads, 'w-num', (e) => headsText(bigHeads(e.cur))),
    col('戶數變化', W.pp, 'w-num', (e) => {
      const d = holderDelta(e, bigHeads);
      return d === null ? '—' : `<em class="${trend(d)}">${headsDelta(d)}</em>`;
    }),
    col('散戶', W.pct, 'w-num', (e) => pctText(smallAt(e.cur))),
    col('股東人數', W.heads, 'w-num', (e) => peopleText(e.cur[H_PEOPLE])),
    col('人數變化', W.pp, 'w-num', (e) => {
      const d = peopleChange(e);
      return d === null ? '—' : `<em class="${trend(d)}">${signedPct(d, 1)}</em>`;
    }),
  ],
}));

/** 這一頁共用的一段話：這些數字能講什麼、不能講什麼。 */
const HOLDER_CAVEAT = `集保分的是<b>帳戶</b>不是實質股東：外資持股掛在保管銀行底下，
  一家保管銀行就是一個千張大戶，公司派、董監與庫藏股同樣落在大戶級距 ——
  台積電的千張大戶常年在八成以上，那是外資與國發基金，不是有人在偷偷吃貨。
  比例的分母是集保庫存數，未集保的實體股票不在裡面。
  這是一週一次的<b>存量</b>快照，看得出集中度往哪邊移動，看不出是誰買的、什麼價位買的。`;

/** 門檻選單。散戶那一段固定在 100 張以下，只有大戶這一頭跟著選。 */
const holderLotsControls = () => `
  <div class="controls">${pills('holderlots', HOLDER_LOTS, state.holderLots)}</div>
  <div class="controls">${pills('holderspan', HOLDER_SPANS, state.holderSpan)}</div>`;

async function renderHolderList(view, index) {
  const weeks = index.weeks || [];
  const cur = holderWeekAt(weeks, state.date);
  if (!cur) {
    view.innerHTML = `${holderLotsControls()}
      <p class="hint">${state.date} 之前還沒有集保資料，最早一份是 ${esc(weeks[0].d)}。<br>
      請把日期往後挪，或執行 <code>scripts/backfill_holders.py</code> 往前回補。</p>`;
    return;
  }

  const spec = holderSpanSpec();
  const base = holderBaseWeek(weeks, cur, spec);
  const [today, curSnap, baseSnap] = await Promise.all([
    loadDaily(state.date),
    loadHolderWeek(cur.d),
    base ? loadHolderWeek(base.d) : Promise.resolve(null),
  ]);

  // 出發點與其他分頁一樣是「當日成交值前 200 名」，不是集保那三千多檔 ——
  // 沒進榜的股票在本站沒有成交值、產業與名次可以擺在旁邊對照。
  const top = today.stocks.filter((s) => s.rank <= TOP);
  const rows = [];
  const missing = [];
  for (const stock of top) {
    const now = curSnap.stocks[stock.code];
    if (!now) {
      missing.push(stock);
      continue;
    }
    rows.push({ stock, cur: now, prev: (baseSnap && baseSnap.stocks[stock.code]) || null });
  }

  if (!rows.length) {
    view.innerHTML = `<p class="hint">${esc(cur.d)} 那一份集保資料裡，${state.date}
      榜上這 ${top.length} 檔一檔都沒有。</p>`;
    return;
  }

  const graded = rows.filter((r) => r.prev);
  const moved = (r) => holderDelta(r, bigAt);
  const up = graded.filter((r) => moved(r) > HOLDER_MOVE_MIN).sort((a, b) => moved(b) - moved(a));
  const down = graded.filter((r) => moved(r) < -HOLDER_MOVE_MIN).sort((a, b) => moved(a) - moved(b));
  const concentrated = rows.slice().sort((a, b) => bigAt(b.cur) - bigAt(a.cur));
  const shrinking = graded
    .filter((r) => peopleChange(r) < 0)
    .sort((a, b) => peopleChange(a) - peopleChange(b));

  const peopleNow = graded.reduce((sum, r) => sum + r.cur[H_PEOPLE], 0);
  const peopleThen = graded.reduce((sum, r) => sum + r.prev[H_PEOPLE], 0);
  const peopleAll = peopleThen ? (peopleNow / peopleThen - 1) * 100 : null;

  // 第二格擺的是「另一個參照點」：平常是千張大戶，門檻已經選在千張時改看 400 張，
  // 否則兩格會是同一個數字，等於白白浪費一格
  const alt = state.holderLots === 1000
    ? { level: LOT_LEVEL[400], label: '400 張以上' }
    : { level: TOP_LEVEL, label: '千張大戶' };

  // 統計格一排三個，所以要嘛三個、要嘛六個 —— 湊四個的話尾巴會露出兩塊灰色空位
  const stats = [
    { b: pctText(mid(rows.map((r) => bigAt(r.cur)))), span: `${lotsText()}中位數` },
    { b: pctText(mid(rows.map((r) => cumAt(r.cur, alt.level)))), span: `${alt.label}中位數` },
    { b: pctText(mid(rows.map((r) => smallAt(r.cur)))), span: '散戶比例中位數' },
    { b: graded.length ? pair(up.length, down.length) : '—', span: '加碼／減碼（檔）' },
    { b: peopleAll === null ? '—' : signedPct(peopleAll, 2), span: '股東人數合計', cls: trend(peopleAll) },
    { b: `${rows.length}/${top.length}`, span: '榜上查得到集保' },
  ];

  const baseText = base
    ? `對比 ${base.d}（${daysBetween(base.d, cur.d)} 天前）`
    : `${spec.label}湊不出基準`;

  const gapNote = base
    ? ''
    : `<p class="note">目前這 ${weeks.length} 份集保資料裡，找不到落在${esc(spec.label)}那個區間
       （${spec.min}～${spec.max} 天前）的一份，所以這一頁的變化欄全部留白。
       換一個期間，或等每週的快照累積起來 —— 往前回補的那一段是稀疏的，
       短期比較本來就湊不出基準。</p>`;

  // 「這一份不是全市場」要講得出理由：是典藏檔案被切斷，還是我們只逐檔補了一批。
  // 少了這句，那一週查不到的股票看起來就像退出了集保。
  const partialNote = (week, when) =>
    (week && week.p
      ? `<br>⚠ ${when}的 ${week.d} 只涵蓋 ${week.n} 檔${week.w ? `：${esc(week.w)}` : ''}。`
      : '');

  view.innerHTML = `
    ${holderLotsControls()}
    <section class="card">
      <h2>集保股權分散 <small>資料日 ${esc(cur.d)} · ${esc(baseText)}</small></h2>
      <div class="stat-grid">${stats
        .map((s) => `<div class="stat"><b class="${s.cls || ''}">${s.b}</b><span>${s.span}</span></div>`)
        .join('')}</div>
      <p class="note">大戶的門檻是選出來的：這一頁現在算的是<b>持股 ${state.holderLots} 張以上</b>
        （官方的第 ${LOT_LEVEL[state.holderLots]} 級以上）佔集保庫存數的比例。
        散戶那一頭固定是 100 張以下，不跟著門檻走 —— 兩邊都會動的話，
        比較的基準就變成兩件事在動，看不出到底是誰交給了誰。</p>
      <p class="note">${state.date} ${scopeLabel()}前 ${TOP} 名裡有 ${rows.length} 檔查得到集保資料${
        missing.length ? `，${missing.length} 檔查不到（${missing.slice(0, 5).map((s) => esc(s.code)).join('、')}${
          missing.length > 5 ? ' 等' : ''}）` : ''}${
        base ? `，其中 ${graded.length} 檔在 ${base.d} 那一份裡也查得到、算得出變化` : ''}。
        集保每週五結算一次，所以同一週的每個交易日看到的是同一份資料。
        ${partialNote(cur, '本期')}${partialNote(base, '基準')}</p>
      ${gapNote}
    </section>
    ${listCard('大戶加碼', `${spec.label}${lotsText()}的比例增加最多 · 取前 ${HOLDER_TOP}`,
      holderList(up.slice(0, HOLDER_TOP)),
      base ? `這個期間榜上沒有任何一檔的${lotsText()}比例上升` : '沒有基準可比')}
    ${listCard('大戶減碼', `${spec.label}${lotsText()}的比例減少最多 · 取前 ${HOLDER_TOP}`,
      holderList(down.slice(0, HOLDER_TOP)),
      base ? `這個期間榜上沒有任何一檔的${lotsText()}比例下降` : '沒有基準可比')}
    ${listCard('籌碼最集中', `${lotsText()}的比例最高 · 取前 ${HOLDER_TOP}`,
      holderList(concentrated.slice(0, HOLDER_TOP)))}
    ${listCard('股東人數減少最多', `${spec.label} · 取前 ${HOLDER_TOP}`,
      holderList(shrinking.slice(0, HOLDER_TOP)),
      base ? '這個期間榜上沒有任何一檔的股東人數減少' : '沒有基準可比')}
    <details class="card explain" data-fold="holders">
      <summary><h2>這一頁在講什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note">${HOLDER_CAVEAT}</p>
      <p class="note">「大戶加碼」與「股東人數減少」講的是同一件事的兩面：股數沒有變，
        持有的人變少，就是有人把零股賣給了大戶。兩張榜重疊的那幾檔，是這個期間籌碼收得
        最乾淨的。反過來，股東人數暴增配上大戶比例下降，是散戶在接手 ——
        台積電從 2024 年初的 106 萬股東變成現在的 300 萬，就是這樣一路稀釋掉的。</p>
      <p class="note">換門檻看到的會是不同的故事：400 張以上還含著不少中實戶，
        1,000 張以上幾乎只剩法人、公司派與保管銀行。同一檔在 400 張那一層加碼、
        在 1,000 張那一層卻在減碼，代表籌碼是從最大的手上流到次大的手上。
        中間的數字（例如 500 張）官方沒有分，所以選單只給得出這六個。</p>
      <p class="note">資料來自集保結算所的
        <a class="linky" href="https://opendata.tdcc.com.tw/getOD.ashx?id=1-5" target="_blank" rel="noopener">股權分散表</a>
        （目前累積 ${weeks.length} 份，${esc(index.first)} 起）。那個網址只給最新一週、
        下一週就被蓋掉，所以歷史是本站自己累積與回補的：近一年逐週的那一段是從集保官網
        的個股查詢頁一檔一檔補來的（因此只涵蓋補抓當時榜上那一批），再往前的那幾份來自
        網頁典藏館、一年只有兩三份。資料日之間的間隔不等寬就是這麼來的。</p>
    </details>`;
}

/**
 * 單一個股的持股趨勢。三條比例線疊在一起才看得出「誰把股票交給了誰」——
 * 大戶比例往上、散戶比例往下，兩條線是同一件事的兩端。
 */
/** 集保序列能不能畫：沒有檔、或檔裡一個資料日都沒有就是 false */
const hasHolderSeries = (series) => Boolean(series && Array.isArray(series.d) && series.d.length);

/**
 * 一檔的集保大戶：統計格、各門檻一次看、逐週明細與兩張圖。
 * 集保頁（#/holders/<代號>）與個股頁的「籌碼」段共用這一份，兩邊才不會一邊改了另一邊沒改。
 * 回傳的是 HTML 片段與畫圖函式，怎麼排由呼叫的那一頁決定；圖要畫進 #c-holder 與 #c-holder-people。
 */
function holderStockView(series) {
  const points = series.d.map((d, i) => ({ d, v: series.v[i] }));
  const last = points[points.length - 1];
  const baseAt = (spec) => {
    let best = null;
    let bestGap = Infinity;
    for (const p of points) {
      if (p.d >= last.d) break;
      const gap = daysBetween(p.d, last.d);
      if (gap < spec.min || gap > spec.max) continue;
      if (Math.abs(gap - spec.days) < bestGap) {
        best = p;
        bestGap = Math.abs(gap - spec.days);
      }
    }
    return best;
  };
  // 六個門檻共用同兩份基準，算一次就好
  const bases = HOLDER_SPANS.map((spec) => ({ spec, at: baseAt(spec) }));
  const baseFor = (value) => (bases.find((b) => b.spec.value === value) || {}).at || null;
  const deltaOver = (value, pick) => {
    const b = baseFor(value);
    return b ? pick(last.v) - pick(b.v) : null;
  };
  const dWeek = deltaOver('w1', bigAt);
  const dQuarter = deltaOver('q1', bigAt);

  const first = points[0];
  const spanPp = bigAt(last.v) - bigAt(first.v);
  const peoplePct = first.v[H_PEOPLE] ? (last.v[H_PEOPLE] / first.v[H_PEOPLE] - 1) * 100 : null;

  // 與清單頁同一個道理：門檻選在千張時，第二格改看 400 張，不要寫兩次同一個數字
  const alt = state.holderLots === 1000
    ? { level: LOT_LEVEL[400], label: '400 張以上' }
    : { level: TOP_LEVEL, label: '千張大戶' };

  const stats = [
    { b: pctText(bigAt(last.v)), span: lotsText() },
    { b: headsText(bigHeads(last.v)), span: `${lotsText()} 有幾戶`, cls: 'sm' },
    { b: pctText(cumAt(last.v, alt.level)), span: alt.label },
    { b: pctText(smallAt(last.v)), span: '散戶（100 張以下）' },
    { b: ppText(dWeek), span: `${lotsText()} 較前一週`, cls: trend(dWeek) },
    { b: peopleText(last.v[H_PEOPLE]), span: '股東人數', cls: 'sm' },
  ];

  // 整條梯子攤開來。門檻選單一次只看得到一層，但「哪一層在加、哪一層在減」
  // 要並排才看得出來 —— 最大的手在減碼、次大的在接，是換手不是出貨。
  const ladder = HOLDER_LOTS.map((opt) => {
    const pick = (row) => cumAt(row, LOT_LEVEL[opt.value]);
    const w1 = deltaOver('w1', pick);
    const q1 = deltaOver('q1', pick);
    const on = opt.value === state.holderLots;
    return `<div class="row row--ladder${on ? ' is-on' : ''}">
      <div class="ident">
        <span class="name">${esc(opt.label)}以上${on ? ' <em class="accent">目前</em>' : ''}</span>
        <span class="code">第 ${LOT_LEVEL[opt.value]} 級以上</span>
      </div>
      <div class="figures"><span class="value">${pctText(pick(last.v))}</span>
        <span class="price">${headsText(headsAt(last.v, LOT_LEVEL[opt.value]))}</span></div>
      <div class="figures"><span class="value"><em class="${trend(w1)}">${ppText(w1)}</em></span>
        <span class="price">較前一週</span></div>
      <div class="figures"><span class="value"><em class="${trend(q1)}">${ppText(q1)}</em></span>
        <span class="price">近一季</span></div>
    </div>`;
  }).join('');

  // 逐週明細：一列一個資料日，跟上一列比。日期軸本來就不等寬，所以每一列都標出
  // 距離上一列幾天 —— 隔了半年的那一列若不標，讀起來會像是「一週就變這麼多」。
  const weekly = points.slice().reverse().slice(0, HOLDER_ROWS).map((p, i, arr) => {
    const older = arr[i + 1] || null;
    const pp = older ? bigAt(p.v) - bigAt(older.v) : null;
    // 右邊那個 % 講的是「張數」的變化，不是「比例的相對變化」。兩個理由：
    // 一、比例的百分比放在比例旁邊，兩個 % 意思不同卻長得一樣，一定會被讀錯；
    // 二、比例的分母自己會變，減資之後「比例上升、張數下降」是常態，
    //     拿比例去算相對變化會說出跟事實相反的話。
    const held = lotsHeld(p.v, bigAt);
    const heldWas = older ? lotsHeld(older.v, bigAt) : null;
    const rel = heldWas ? (held / heldWas - 1) * 100 : null;
    const heads = bigHeads(p.v);
    const dh = older ? heads - bigHeads(older.v) : null;
    const gap = older ? daysBetween(older.d, p.d) : null;
    return `<div class="row row--ladder">
      <div class="ident">
        <span class="name">${esc(p.d)}</span>
        <span class="code">${gap === null ? '最早一筆' : `距上一列 ${gap} 天${gap > 14 ? ' ⚠' : ''}`}</span>
      </div>
      <div class="figures"><span class="value">${pctText(bigAt(p.v))}</span>
        <span class="price">${num(held, 0)} 張</span></div>
      <div class="figures"><span class="value"><em class="${trend(pp)}">${ppText(pp)}</em></span>
        <span class="price">張數 ${rel === null ? '—' : `<em class="${trend(rel)}">${signedPct(rel, 1)}</em>`}</span></div>
      <div class="figures"><span class="value">${headsText(heads)}</span>
        <span class="price">${dh === null ? '—' : `<em class="${trend(dh)}">${headsDelta(dh)} 戶</em>`}</span></div>
    </div>`;
  }).join('');

  const statGrid = `<div class="stat-grid">${stats
        .map((s) => `<div class="stat"><b class="${s.cls || ''}">${s.b}</b><span>${s.span}</span></div>`)
        .join('')}</div>`;
  const summary = `集保庫存 ${num(last.v[H_LOTS], 0)} 張 · 共 ${points.length} 個資料日（${esc(first.d)} 起）。
        整段期間，${esc(lotsText())}的比例${spanPp === 0 ? '沒有變化'
          : tint(spanPp, `${spanPp > 0 ? '增加' : '減少'} ${Math.abs(spanPp).toFixed(2)}pp`)}、
        股東人數${peoplePct === null ? '無從比較'
          : tint(peoplePct, `${peoplePct > 0 ? '增加' : '減少'} ${Math.abs(peoplePct).toFixed(1)}%`)}。`;

  const draw = (LWC) => {
    const labels = points.map((p) => p.d);
    drawLine(LWC, $('#c-holder'), labels, [
      { data: points.map((p) => bigAt(p.v)), color: HLINE.big, label: lotsText() },
      // 門檻已經選在千張時，第二條線會與第一條完全重疊，畫了只是把圖例佔掉
      ...(state.holderLots === 1000 ? [] : [
        { data: points.map((p) => cumAt(p.v, TOP_LEVEL)), color: HLINE.top, label: '千張大戶' },
      ]),
      { data: points.map((p) => smallAt(p.v)), color: HLINE.small, label: '散戶 100 張以下' },
    ], { suffix: ' %', emptyText: '無資料' });
    drawLine(LWC, $('#c-holder-people'), labels, [
      { data: points.map((p) => p.v[H_PEOPLE]), color: HLINE.people, label: '股東人數' },
    ], { suffix: ' 人', emptyText: '無資料' });
  };

  return { points, first, last, statGrid, summary, ladder, weekly, draw };
}

async function renderHolderStock(view, index, code) {
  const [series, meta] = await Promise.all([loadHolderStock(code), seriesFor(code)]);
  if (!hasHolderSeries(series)) {
    view.innerHTML = `<p class="hint">${esc(code)} 沒有集保資料。<br>
      只有進過本站排行的個股才有序列，下市或合併的代號在集保那份 CSV 裡也查不到。<br>
      <a class="linky" href="#/holders">← 回大戶清單</a></p>`;
    return;
  }
  const { points, first, last, statGrid, summary, ladder, weekly, draw } = holderStockView(series);

  view.innerHTML = `
    <div class="controls">${pills('holderlots', HOLDER_LOTS, state.holderLots)}</div>
    <section class="card">
      <h2>${esc(meta.name || code)} <small>${esc(code)} · 集保資料日 ${esc(last.d)}</small></h2>
      ${statGrid}
      <p class="note">${summary}</p>
    </section>
    <section class="card">
      <h2>各門檻一次看 <small>佔集保庫存數 %</small></h2>
      ${ladder}
      <p class="note">每一列都是「這個張數以上」的累積比例與戶數，所以由上往下一定愈來愈小。
        看的是哪一層在動：最大的那一層在減、次大的那一層在增，是籌碼在大戶之間換手；
        六層一起往下掉才是真的往散戶流出去。湊不出基準的期間顯示「—」。</p>
    </section>
    <section class="card">
      <h2>逐週明細 <small>${esc(lotsText())} · 新的在上面</small></h2>
      ${weekly}
      ${points.length > HOLDER_ROWS
        ? `<p class="note">只列最近 ${HOLDER_ROWS} 個資料日，更早的 ${points.length - HOLDER_ROWS}
           個在上面的圖裡。</p>` : ''}
      <p class="note">變動一律跟<b>上一列</b>比，不是跟今天比。中間那一欄的兩個數字
        <b>單位不同、問題也不同</b>：<b>pp</b> 是「佔集保庫存的比例」差了幾個百分點，
        <b>張數 %</b> 是這一層手上的股票多了或少了幾成。</p>
      <p class="note">兩者常常一致，但<b>分母會變</b>：集保庫存因為減資、增資而改變時，
        比例上升與張數下降可以同時發生 —— 那時候只看 pp 會說出跟事實相反的話。
        張數是比例乘上集保庫存換算的，比例只留兩位小數，所以尾數有幾張的誤差，
        看的是量級不是精確值。</p>
      <p class="note">戶數那一欄是用來拆穿比例的：級距是門檻不是連續的尺，一個持有
        900 張的帳戶買到 1,100 張，整個部位會一次跳進千張那一層 —— 比例搬一大塊、
        戶數只多一個。比例大動而戶數沒動，多半就是跨門檻，不是有人從市場上大買。</p>
      <p class="note">資料日之間的間隔不等寬，隔超過 14 天的那幾列標了 ⚠ ——
        那是回補歷史留下的斷層，不能當成「一週的變化」讀。</p>
    </section>
    <section class="card">
      <h2>持股比例 <small>佔集保庫存數 %</small></h2>
      <div class="chart-box lwc" id="c-holder"></div>
      <p class="note">${esc(lotsText())}已經把千張大戶算在裡面，所以那兩條線永遠上下夾著；
        中間 100 張到門檻之間的那一段不畫，它是三條線之外的餘數。
        ${points.length < 8 ? '目前的資料日還很少，看得出高低但看不出節奏。' : ''}</p>
    </section>
    <section class="card">
      <h2>股東人數 <small>集保帳戶數</small></h2>
      <div class="chart-box lwc" id="c-holder-people"></div>
      <p class="note">股數不變的前提下，人數變少就是籌碼在集中、人數變多就是在分散。
        除權息、增資與股票分割會讓人數階梯式跳動，那不是籌碼流動。</p>
    </section>
    <details class="card explain" data-fold="holders-stock">
      <summary><h2>要注意的地方</h2></summary>
      <p class="note">${HOLDER_CAVEAT}</p>
      <p class="note">橫軸是集保的資料日、不是交易日，而且<b>點距不等寬</b> ——
        近一年逐週的那一段是一週一點，再往前只剩網頁典藏館那幾份、一年兩三點。
        中間那幾條很長很直的線是因為那段期間沒有資料，不是那段期間沒有變化。</p>
    </details>
    <p class="hint"><a class="linky" href="#/holders">← 回大戶清單</a>
      <a class="linky" href="#/stock/${esc(code)}">看這一檔的排名與 K 線</a></p>`;

  try {
    draw(await LWChart.load());
  } catch (err) {
    view.querySelectorAll('.chart-box').forEach((box) => {
      box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
    });
  }
}

async function renderHolders(view, code) {
  let index;
  try {
    index = await loadHolderIndex();
  } catch (err) {
    view.innerHTML = `<p class="hint">還沒有集保資料（${esc(err.message)}）。<br>
      請先執行 <code>scripts/fetch_holders.py</code> 與 <code>scripts/build_holders.py</code>；
      要一次補上一段歷史再加跑 <code>scripts/backfill_holders.py</code>。</p>`;
    return;
  }
  if (!index.weeks || !index.weeks.length) {
    view.innerHTML = '<p class="hint">集保目錄裡沒有任何資料日，請重跑 scripts/build_holders.py。</p>';
    return;
  }
  if (code) await renderHolderStock(view, index, code);
  else await renderHolderList(view, index);
}

// --------------------------------------------------------------------------
// 分頁：法人（三大法人買賣超）
//
// 這一頁只問一件事：**外資與投信有沒有站在同一邊**。
//
// 兩者的錢性質不同，所以「同買」才有意思。外資動的是全球資金的配置，一天幾百億、
// 常常是被動的（ETF 調整成分、指數換股、避險部位），對個別公司的看法不見得在裡面。
// 投信動的是國內主動型基金，一檔幾千萬到幾億，經理人得對每一筆負責，通常也真的
// 跑過公司。兩邊的理由本來各自獨立，同一天在同一檔上同向，才代表兩種完全不同的
// 決策流程指到了同一個地方。
//
// 反過來，只有一邊在動的很常見也很難解讀：外資買超十億可能只是某檔 ETF 在建倉，
// 投信賣超三億可能只是基金在應付贖回。所以單邊的買超排行不在這一頁，而在隔壁的
// 「買超」頁 —— 那張榜前幾名幾乎天天是同一批權值股，要讓它有資訊，得配上
// 「逆勢」那一刀（買超而收黑），所以它自成一頁，見 renderInstiRank()。
//
// 三件事一定要先講清楚，不然這一頁很容易被讀成「跟著買就對了」：
//   1. **金額是估算的。** 官方的個股資料從頭到尾只有股數，金額＝股數 × 收盤價。
//      門檻邊緣的個股會因為這幾個百分點進出榜。表頭的全市場合計才是官方金額。
//   2. **買超不等於看多。** 外資的買超裡混著避險、借券還券與指數調整；投信在季底
//      與年底有作帳的動機。淨額只說了「這些帳戶今天淨買進」，沒說為什麼。
//   3. **淨額看不出成本。** 同樣買超一億，開盤搶進與收盤前掛低接的處境完全不同，
//      日報表只有一個淨數字，分不出來。
// --------------------------------------------------------------------------
// 「同買／同賣」的門檻：兩邊各自都要達到這個金額。0.5 億是市場上最常用的說法，
// 也差不多是「投信一檔基金認真布局」的量級；小型股上 3 億幾乎不會出現。
const INSTI_MINS = [
  { value: 0.3, label: '0.3 億' },
  { value: 0.5, label: '0.5 億' },
  { value: 1, label: '1 億' },
  { value: 3, label: '3 億' },
];
const INSTI_MIN_KEY = 'stocktracker.instimin';

// 每一檔存的五個值，順序即 scripts/institutions.py 的 FIELDS，兩邊必須一致。
const I_NAME = 0;      // 簡稱
const I_FO = 1;        // 外資買賣超股數（外陸資 + 外資自營商）
const I_TR = 2;        // 投信買賣超股數
const I_DE = 3;        // 自營商買賣超股數（自行買賣 + 避險）
const I_CLOSE = 4;     // 當日收盤價，金額由這裡乘出來

const INSTI_TOP = 30;  // 每張榜最多列幾檔

function loadInstiIndex() {
  // 目錄決定「哪幾天有法人資料」，讀到舊的就永遠看不到今天的，一律抓最新的；
  // 每日檔是「同一個網址內容不再變」的檔案，照常吃快取。
  if (!state.insti) state.insti = getJSON(`${DATA}/insti/index.json`, { cache: 'reload' });
  return state.insti;
}

function loadInstiDay(date) {
  if (!state.instiDay.has(date)) {
    state.instiDay.set(date, getJSON(`${DATA}/insti/daily/${date}.json`));
  }
  return state.instiDay.get(date);
}

/**
 * 億元。個股的估算金額從 0.3 億到幾百億都有，位數固定會讓一頭看不出差別、
 * 另一頭塞滿沒有意義的小數，所以按量級給位數。
 */
const signedOku = (oku) => {
  if (oku === null || oku === undefined) return '—';
  const size = Math.abs(oku);
  return `${oku > 0 ? '+' : ''}${num(oku, size < 10 ? 2 : size < 100 ? 1 : 0)} 億`;
};

/** 買賣超張數。零股在法人的日報表裡是常態，但幾百股在畫面上沒有意義，取整到張。 */
const signedLots = (shares) =>
  `${shares > 0 ? '+' : ''}${num(shares / 1000, 0)} 張`;

/** 每日檔攤平成一排：{代號, 市場, 簡稱, 收盤, 三邊的股數與估算金額}。 */
function instiRows(payload) {
  const out = [];
  for (const market of Object.keys(payload.stocks || {})) {
    for (const [code, row] of Object.entries(payload.stocks[market] || {})) {
      const close = row[I_CLOSE];
      out.push({
        code,
        market,
        name: row[I_NAME],
        close,
        lots: { fo: row[I_FO], tr: row[I_TR], de: row[I_DE] },
        fo: (row[I_FO] * close) / 1e8,
        tr: (row[I_TR] * close) / 1e8,
        de: (row[I_DE] * close) / 1e8,
      });
    }
  }
  return out;
}

// --------------------------------------------------------------------------
// 具名籌碼異動：土洋同買與土洋對作
//
// 「土」是投信（國內主動型基金）、「洋」是外資，市場上的說法。法人頁原本只挑
// **同買／同賣**，這裡補上另一半：**對作** —— 一邊買、另一邊賣。
//
// 同買有意思的理由是「兩種完全不同的決策流程指到了同一個地方」。對作有意思的理由
// 是同一句話的反面：**兩種流程這次指到了相反的方向**。誰對誰錯事後才知道，
// 但它標示的是「這一檔現在有分歧」，那本身就是資訊 —— 而且它是同買的補集裡
// 唯一講得出內容的那一塊（只有一邊在動的那些，看不出任何東西）。
//
// 門檻與同買共用一個規則：**兩邊各自**都要達到，不是合計。對作這邊尤其必要 ——
// 外資買超十億配上投信賣超三百萬，那不是對作，那是外資在買而投信沒動。
//
// ⚠️ 徽章離「訊號」只有一步。全站不提供買賣訊號，所以這裡的文案一律是**描述**
// （「外資買、投信賣」）而不是**判斷**（「注意進場」「留意賣壓」）。這條線在徽章上
// 特別容易越過，因為徽章天生看起來就像提醒。
// --------------------------------------------------------------------------
const INSTI_TAGS = {
  both: { label: '土洋同買', cls: 'up', say: '外資與投信都買超' },
  bothSell: { label: '土洋同賣', cls: 'down', say: '外資與投信都賣超' },
  foBuy: { label: '對作·外資買', cls: 'up', say: '外資買超、投信賣超' },
  foSell: { label: '對作·外資賣', cls: 'down', say: '外資賣超、投信買超' },
};

/**
 * 一檔在某個門檻下的籌碼異動標記。兩邊各自都要達到門檻，沒有就回 null。
 * fo 與 tr 是估算金額（億），正買超負賣超。
 */
function instiTagOf(fo, tr, min) {
  if (fo >= min && tr >= min) return 'both';
  if (fo <= -min && tr <= -min) return 'bothSell';
  if (fo >= min && tr <= -min) return 'foBuy';
  if (fo <= -min && tr >= min) return 'foSell';
  return null;
}

/**
 * 一天的法人檔 -> {代號: 標記}。排行榜的徽章用這一份。
 * payload 是 null（那一天還沒有法人資料）就回空的 Map，整頁照常、只是沒有徽章。
 */
function instiTagMap(payload, min) {
  const out = new Map();
  if (!payload) return out;
  for (const row of instiRows(payload)) {
    const tag = instiTagOf(row.fo, row.tr, min);
    if (tag) out.set(row.code, tag);
  }
  return out;
}

/**
 * 代號 -> { fo, tr }（億元，正買超負賣超）。徽章只講得出「同買／對作」，桌面版的
 * 表格有欄位可以放數字，就把原始金額也帶出來——同一份已經載好的資料，不多抓東西。
 */
function instiAmountMap(payload) {
  const out = new Map();
  if (!payload) return out;
  for (const row of instiRows(payload)) out.set(row.code, { fo: row.fo, tr: row.tr });
  return out;
}

/** 徽章。放在列上的那一個小標，沿用 .streak 的視覺語言。 */
const instiTagChip = (tag) =>
  (tag ? `<span class="streak ${INSTI_TAGS[tag].cls}">${INSTI_TAGS[tag].label}</span>` : '');

/**
 * 對作的排序：依**較小的那一邊**。
 *
 * 同買榜依合計排序，但對作的合計接近零（兩邊互相抵消），拿它排序等於隨機。
 * 真正決定「這場對作有多實在」的是較小的那一邊 —— 外資買 50 億配投信賣 0.5 億，
 * 與外資買 5 億配投信賣 5 億，後者才是真的兩邊都下了重手。
 */
const instiAgainst = (rows, side, min) =>
  rows
    .filter((r) => (side === 'foBuy'
      ? r.fo >= min && r.tr <= -min
      : r.fo <= -min && r.tr >= min))
    .sort((a, b) => Math.min(Math.abs(b.fo), Math.abs(b.tr))
      - Math.min(Math.abs(a.fo), Math.abs(a.tr)));

/** 外資與投信同向、而且兩邊各自都達到門檻。'buy' 是同買、'sell' 是同賣。 */
const instiTogether = (rows, side, min) =>
  rows
    .filter((r) => (side === 'buy'
      ? r.fo >= min && r.tr >= min
      : r.fo <= -min && r.tr <= -min))
    .sort((a, b) => (side === 'buy' ? (b.fo + b.tr) - (a.fo + a.tr) : (a.fo + a.tr) - (b.fo + b.tr)));

function instiRow(entry, seq, ranked) {
  const stock = ranked.get(entry.code);
  const sum = entry.fo + entry.tr;
  const pct = stock && stock.changePct !== null && stock.changePct !== undefined
    ? ` <em class="${trend(stock.changePct)}">${stock.changePct > 0 ? '+' : ''}${stock.changePct.toFixed(2)}%</em>`
    : '';
  // 同一個門檻套在大小型股上意義完全不同，所以把「這筆合計佔了當天成交值多少」
  // 擺在金額底下。成交值只有前 300 名有（daily 就留到那裡），其餘的留白。
  const share = stock && stock.value
    ? `佔成交值 ${num((Math.abs(sum) * 1e8 / stock.value) * 100, 1)}%`
    : '—';
  return `<a class="row" href="#/stock/${entry.code}">
    <div class="rank"><span class="no">${seq}</span>
      <span class="delta flat">${stock ? `名次 ${stock.rank}` : `${KEPT} 名外`}</span></div>
    <div class="ident">
      <span class="name">${state.watch.has(entry.code) ? '<span class="star">★</span>' : ''}${esc(entry.name)}</span>
      <span class="code">${entry.code} · ${esc(MARKET_TAGS[entry.market])}${
        hasIndustry() ? ` · ${esc(industryOf(entry.code))}` : ''}</span>
      <span class="chips">${instiChips(entry)}</span>
    </div>
    <div class="figures">
      <span class="value ${trend(sum)}">${signedOku(sum)}</span>
      <span class="price">${share}</span>
      <span class="price">${num(entry.close, 2)}${pct}</span>
    </div>
  </a>`;
}

/**
 * 法人清單。這一頁問的是「外資與投信站在同一邊嗎」，所以桌面把兩邊各給一欄，合計
 * 與佔成交值接在後面——手機版那三個 chip 就是這幾個數字，只是排成一行小字。
 * 自營商不出欄：同買與對作這兩張榜的條件裡沒有它。
 */
const instiList = (entries, ranked) => listOf(entries,
  (r, i) => instiRow(r, i + 1, ranked),
  () => ({
    href: (r) => `#/stock/${r.code}`,
    cols: [
      colSeq,
      col('名稱', W.name, 'w-name', (r) => wideName(r.code, r.name, r.market)),
      ...(hasIndustry() ? [colIndustry((r) => r.code)] : []),
      col('外資', W.oku, 'w-num', (r) => wideOku(r.fo)),
      col('投信', W.oku, 'w-num', (r) => wideOku(r.tr)),
      col('合計', W.oku, 'w-num w-val', (r) => wideOku(r.fo + r.tr)),
      col('佔成交值', W.share, 'w-num',
        (r) => wideShare(r.fo + r.tr, ranked.get(r.code))),
      col('收盤', W.price, 'w-num', (r) => cellNum(r.close)),
      col('漲跌%', W.pct, 'w-num',
        (r) => widePct((ranked.get(r.code) || {}).changePct)),
      col('名次', W.back, 'w-num w-streak',
        (r) => { const s = ranked.get(r.code); return s ? s.rank : `${KEPT}+`; }),
    ],
  }));

/** 這一頁共用的一段話：這些數字能講什麼、不能拿它講什麼。 */
const INSTI_CAVEAT = `個股的金額是<b>估算</b>的：官方的三大法人日報表從頭到尾只有股數，
  這裡的金額一律是「買賣超股數 × 當日收盤價」。真正的成交均價不等於收盤價，
  拿全市場合計去對官方那張買賣金額彙總表，外資的相對誤差中位數約 5%、
  金額差距中位數 2.8 億（22 個交易日、上市與上櫃分開算）。
  量級與方向是可靠的，<b>但門檻邊緣的個股會因為這幾個百分點進出榜</b>。
  表頭那六個全市場合計是官方金額，不是估算。`;

async function renderInsti(view) {
  let index;
  try {
    index = await loadInstiIndex();
  } catch (err) {
    view.innerHTML = `<p class="hint">還沒有法人資料（${esc(err.message)}）。<br>
      請先執行 <code>scripts/fetch_institutions.py</code> 與
      <code>scripts/build_institutions.py</code>；
      要一次補上一段歷史就加 <code>--days 30</code>。</p>`;
    return;
  }
  const days = index.days || [];
  if (!days.length) {
    view.innerHTML = '<p class="hint">法人目錄裡沒有任何交易日，請重跑 scripts/build_institutions.py。</p>';
    return;
  }

  const controls = `<div class="controls">${pills('instimin', INSTI_MINS, state.instiMin)}</div>`;
  const today = days.find((d) => d.d === state.date);
  if (!today) {
    // 法人資料是後來才開始累積的，涵蓋的交易日比排行短。缺哪一天要講清楚是
    // 「還沒抓到」而不是「那天法人沒動作」，不然畫面上兩者長得一模一樣。
    view.innerHTML = `${controls}
      <p class="hint">${state.date} 還沒有法人資料。<br>
      目前有 ${days.length} 個交易日：${esc(index.first)} ~ ${esc(index.latest)}。<br>
      請把日期挪到那一段裡面，或執行
      <code>scripts/fetch_institutions.py --days 30</code> 往前回補。</p>`;
    return;
  }

  const [payload, daily] = await Promise.all([loadInstiDay(state.date), loadDaily(state.date)]);
  const ranked = new Map(daily.stocks.map((s) => [s.code, s]));
  // 頂部的範圍選單對這一頁一樣有效：選了上市就只看上市，表頭的合計也跟著只留上市
  const markets = state.scope === 'all' ? ['twse', 'tpex'] : [state.scope];
  const rows = instiRows(payload).filter((r) => markets.includes(r.market));
  const min = state.instiMin;
  const buys = instiTogether(rows, 'buy', min);
  const sells = instiTogether(rows, 'sell', min);
  const foBuy = instiAgainst(rows, 'foBuy', min);
  const foSell = instiAgainst(rows, 'foSell', min);

  // 統計格一排三個，所以要嘛三個、要嘛六個：兩個市場 × 三邊法人剛好排滿兩排
  const stats = [];
  for (const market of markets) {
    const total = today[market] || {};
    for (const [key, label] of [['fo', '外資'], ['tr', '投信'], ['de', '自營商']]) {
      stats.push({
        b: signedOku(total[key]),
        span: `${MARKET_TAGS[market]}${label}`,
        cls: trend(total[key]),
      });
    }
  }

  const both = new Set([...buys, ...sells].map((r) => r.code));
  const against = new Set([...foBuy, ...foSell].map((r) => r.code));
  view.innerHTML = `
    ${controls}
    <section class="card">
      <h2>三大法人買賣超 <small>${esc(state.date)} ${esc(scopeLabel())} · 同買 ${buys.length} 檔、同賣 ${sells.length} 檔、對作 ${against.size} 檔</small></h2>
      <div class="stat-grid">${stats
        .map((s) => `<div class="stat"><b class="${s.cls}">${s.b}</b><span>${s.span}</span></div>`)
        .join('')}</div>
      <p class="note">上面那幾格是<b>官方</b>的全市場買賣超金額${today.e ? '（這一天官方彙總表抓不到，用估算值代替）' : ''}。
        「外資」含外資自營商，「自營商」含自行買賣與避險，與市場上引用的口徑一致。</p>
      <p class="note">下面兩張榜的門檻是<b>兩邊各自</b>都要達到 ${min} 億：外資買超 ${min} 億以上
        <b>而且</b>投信也買超 ${min} 億以上才算同買。不是合計達到就算 ——
        合計那樣算的話，外資買超十億配上投信賣超九億也會進榜，方向卻是相反的。
        這一天${esc(scopeLabel())}有 ${rows.length} 檔進了資料檔（三邊的估算金額都不到
        ${payload.cut} 億的不收），其中 ${both.size} 檔在目前門檻下同買或同賣、
        ${against.size} 檔是對作。</p>
      <p class="note">底下兩張是<b>土洋對作</b>：一邊買、另一邊賣，兩邊各自都達 ${min} 億。
        同買有意思的理由是「兩種完全不同的決策流程指到了同一個地方」，對作有意思的理由
        是同一句話的反面 —— <b>這次指到了相反的方向</b>。誰對誰錯事後才知道，但它標示的是
        「這一檔現在有分歧」。對作榜<b>依較小的那一邊排序</b>：合計在這裡接近零（兩邊互相
        抵消），拿它排序等於隨機；外資買 50 億配投信賣 0.5 億，與外資買 5 億配投信賣 5 億，
        後者才是真的兩邊都下了重手。</p>
    </section>
    ${listCard('外資投信同買', `兩邊各自都買超 ${min} 億以上 · 依合計排序 · 取前 ${INSTI_TOP}`,
      instiList(buys.slice(0, INSTI_TOP), ranked),
      `${state.date} 沒有任何一檔外資與投信都買超 ${min} 億以上`)}
    ${listCard('外資投信同賣', `兩邊各自都賣超 ${min} 億以上 · 依合計排序 · 取前 ${INSTI_TOP}`,
      instiList(sells.slice(0, INSTI_TOP), ranked),
      `${state.date} 沒有任何一檔外資與投信都賣超 ${min} 億以上`)}
    ${listCard('土洋對作 · 外資買投信賣', `兩邊各自都達 ${min} 億以上 · 依較小的那一邊排序 · 取前 ${INSTI_TOP}`,
      instiList(foBuy.slice(0, INSTI_TOP), ranked),
      `${state.date} 沒有任何一檔是外資買超、投信賣超各 ${min} 億以上`)}
    ${listCard('土洋對作 · 外資賣投信買', `兩邊各自都達 ${min} 億以上 · 依較小的那一邊排序 · 取前 ${INSTI_TOP}`,
      instiList(foSell.slice(0, INSTI_TOP), ranked),
      `${state.date} 沒有任何一檔是外資賣超、投信買超各 ${min} 億以上`)}
    <details class="card explain" data-fold="insti">
      <summary><h2>這一頁在講什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note">${INSTI_CAVEAT}</p>
      <p class="note">外資與投信的錢性質不同，「同買」才是這一頁的重點：外資動的是全球資金的
        配置，一天幾百億而且常常是被動的（ETF 調整成分、指數換股、避險部位）；投信動的是
        國內主動型基金，一檔幾千萬到幾億，經理人得對每一筆負責。兩種完全不同的決策流程
        在同一天指到同一檔，比任何單邊的買超排行都少見。</p>
      <p class="note">但買超不等於看多：外資的買超裡混著避險、借券還券與指數調整，投信在季底
        與年底有作帳的動機。而且淨額看不出成本 —— 同樣買超一億，開盤搶進與收盤前掛低接的
        處境完全不同，日報表只有一個淨數字，分不出來。<b>這是籌碼的事後紀錄，不是投資建議。</b></p>
      <p class="note">同一個門檻套在大小型股上意義不同：0.5 億對一檔日成交 200 億的權值股是零頭，
        對一檔日成交 3 億的中小型股是當天成交值的六分之一。所以每一列的金額底下擺了
        「<b>佔成交值</b>」＝外資與投信合計 ÷ 當日成交值：權值股常常不到 1%，
        中小型股可以到十幾趴，後者才是真的被法人吃掉了一大塊。成交值只有前 ${KEPT} 名
        有（本站的每日檔就留到那裡），其餘的那一格留白。</p>
      <p class="note">資料來自證交所「三大法人買賣超日報」與櫃買中心「三大法人買賣超彙總表」，
        涵蓋普通股、特別股與 ETF／ETN，已排除權證與牛熊證。表頭的全市場合計來自兩邊的
        「三大法人買賣金額彙總表」。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：買超（完整籌碼排行，含逆勢買超）
//
// 法人頁只答一個很窄的問題：外資與投信有沒有站在同一邊。那張榜好讀，卻把
// 「今天到底誰買最多」整個擋在外面 —— 而那是看籌碼的人第一個想問的。這一頁把它
// 補回來：外資、投信、自營商各自的買超榜與賣超榜，加上三大法人合計，一次看一邊。
//
// 但法人頁說單邊買超排行「看久了就沒有資訊」是對的：前幾名幾乎天天是同一批權值股，
// 台積電買超 0.3% 的量就比一檔中型股整天的成交值還大。所以這一頁不只有那兩張榜，
// 真正的重點是它的第二個軸 —— **逆勢**。
//
//   逆勢買超 ＝ 法人在買，這一檔今天卻收黑。
//   逆勢賣超 ＝ 法人在賣，這一檔今天卻收紅。
//
// 為什麼分這一刀：順勢的那一半（買超 + 收紅）常常是果不是因。股價自己在漲、買盤
// 跟著追進去，法人的買超只是那天成交量的一部分，「因為在漲所以有人買」這個最無聊的
// 解釋沒辦法排除。逆勢的那一半排除得掉 —— 買超是在賣壓裡接的、賣超是在漲勢裡出的。
// 那不代表它是對的（被動的指數調整照樣會撞上大盤下殺），但至少它不是跟風。
//
// 金額是估算的、買超不等於看多、淨額看不出成本 —— 三條警語與法人頁共用
// INSTI_CAVEAT。這一頁自己多一條：漲跌是收盤對收盤算的，沒有還原除權息。
// --------------------------------------------------------------------------
// 看哪一邊的法人。'sum' 是三邊相加，也就是市場上講的「三大法人買賣超」。
// 一次只排一邊：三張榜並排的話，每一張都只剩五、六列放得下，哪一張都讀不完。
const INSTI_LEGS = [
  { value: 'fo', label: '外資' },
  { value: 'tr', label: '投信' },
  { value: 'de', label: '自營' },
  { value: 'sum', label: '三大法人' },
];
// 卡片標題與說明裡的全名。pill 上要短（四個擠一列），句子裡要完整。
const LEG_NAMES = { fo: '外資', tr: '投信', de: '自營商', sum: '三大法人' };
const INSTI_LEG_KEY = 'stocktracker.instileg';

// 看哪一個期間。當日的資料在 insti/daily/ + insti/chg/，跨日的在 insti/sum/ ——
// 兩條路算出來的每一列形狀相同（三邊金額、三邊張數、期間漲跌），所以下面四張榜
// 與每一列的畫法完全共用，只有「從哪裡拿」不一樣。
const INSTI_WINS = [
  { value: 'd', label: '當日' },
  { value: '5', label: '近 5 日' },
  { value: '20', label: '近 20 日' },
];
const INSTI_WIN_KEY = 'stocktracker.instiwin';

// --------------------------------------------------------------------------
// 力道標：今天這筆買賣超，是這一檔平常的幾倍
//
// 「佔成交值」問的是「相對於**今天的量**大不大」，力道標問的是另一件事：
// 「相對於**這一檔自己的平常**大不大」。兩個都需要 —— 聯發科買超 50.9 億看起來很大，
// 但它平常就動 19.8 億，力道只有 2.6 倍；強茂買超 26.5 億而平常只有 2.7 億，
// 那是 9.8 倍。金額榜上兩檔挨在一起，異常程度差了四倍。
//
// 分母是後端算好的「平常的量」（過去 20 個交易日、日金額絕對值的中位數，
// 見 insti/base/）。這裡只負責除，外加一道**地板**：
//
//     力道 ＝ |今日金額| ÷ max(平常的量, 每日檔的收錄門檻)
//
// 地板是必要的：平常沒人動的個股分母趨近 0，今天動一次就是好幾百倍，那個數字
// 看起來最聳動、資訊量卻最低。而地板取每日檔自己的 cut（0.05 億）不是隨便挑的
// —— 比它小的金額，每日檔裡根本沒有記錄，那是這份資料的**解析度下限**。
// 真正的中位數是多少我們不知道，只知道在那之下；拿它當分母的地板，等於說
// 「最多只能講到這個倍數」，而不是假裝那一格沒有答案。
//
// 為什麼不乾脆把分母太小的列藏起來：實測 1,445 檔曾進過每日檔的個股裡，570 檔的
// 外資日金額中位數是 0、另有 98 檔不到 0.05 億 —— 藏起來等於對 58% 的個股留白，
// 而那裡面正好是最有意思的一類（平常沒人碰、今天忽然有人買三億）。
// --------------------------------------------------------------------------
const INSTI_SORTS = [
  { value: 'oku', label: '依金額' },
  { value: 'force', label: '依力道' },
];
const INSTI_SORT_KEY = 'stocktracker.instisort';

// 依力道排序時，金額至少要這麼多（億）才進榜。倍數高而金額是零頭的那些，
// 倍數再高也只是零頭的倍數 —— 地板擋掉了最誇張的，這一道擋掉剩下的。
const FORCE_MIN = 0.5;

// 四個 pill 在「每一邊各存一個值」那幾份資料裡的位置。insti/base/ 的 BASE_FIELDS
// 與 insti/sum/ 的四個均價欄共用這個順序。
//
// 第四個「三大法人」在兩份檔案裡都是**另外算**的，不是前三個的合成：中位數不可加
// （台積電三邊中位數相加 104.8 億，實際的三大法人淨額中位數只有 89.4 億），
// 均價更不可加。
const LEG_AT = { fo: 0, tr: 1, de: 2, sum: 3 };

const RANK_TOP = 30;   // 每張榜最多列幾檔

/** 選定那一邊的估算金額（億）。'sum' 是三邊相加。 */
const legOku = (entry, leg) => (leg === 'sum' ? entry.fo + entry.tr + entry.de : entry[leg]);

/** 選定那一邊的買賣超股數。 */
const legLots = (entry, leg) =>
  (leg === 'sum' ? entry.lots.fo + entry.lots.tr + entry.lots.de : entry.lots[leg]);

function loadInstiChg(date) {
  if (!state.instiChg.has(date)) {
    state.instiChg.set(date, getJSON(`${DATA}/insti/chg/${date}.json`));
  }
  return state.instiChg.get(date);
}

function loadInstiSum(date) {
  if (!state.instiSum.has(date)) {
    state.instiSum.set(date, getJSON(`${DATA}/insti/sum/${date}.json`));
  }
  return state.instiSum.get(date);
}

/**
 * 平常的量。資料起點往後那幾天前面湊不滿 10 個交易日，後端整天不寫檔 ——
 * 那不是錯誤，是「還講不出這一檔的平常」，所以 404 當成 null，力道標那一格留白。
 */
function loadInstiBase(date) {
  if (!state.instiBase.has(date)) {
    state.instiBase.set(date, getJSON(`${DATA}/insti/base/${date}.json`).catch(() => null));
  }
  return state.instiBase.get(date);
}

/** 力道倍數。算不出來（沒有那一天的檔、或這一檔不在裡面）回 null。 */
const forceOf = (norms, oku, floor) =>
  (norms === undefined || norms === null ? null : Math.abs(oku) / Math.max(norms, floor));

/** 力道那一格。10 倍以下給一位小數，以上就不必了。 */
const forceText = (force) =>
  (force === null || force === undefined ? '' : ` · 力道 ${num(force, force < 10 ? 1 : 0)} 倍`);

// 跨日累計檔的每一列。順序即 scripts/institutions.py 的 SUM_FIELDS，兩邊必須一致。
const W_FO = 0;        // 外資累計估算金額（億，逐日以當日收盤價換算後相加）
const W_TR = 1;        // 投信累計
const W_DE = 2;        // 自營商累計
const W_LFO = 3;       // 外資累計買賣超股數
const W_LTR = 4;       // 投信累計股數
const W_LDE = 5;       // 自營商累計股數
const W_RET = 6;       // 期間漲跌（%）：窗口第一天的前一個交易日收盤 -> 當日收盤
const W_PRICE = 7;     // 之後四個是三邊 + 三大法人的均價，順序同 LEG_AT
// meta 的三個值
const M_NAME = 0;
const M_MARKET = 1;
const M_CLOSE = 2;

/**
 * 跨日累計檔 -> 與 instiRows() 同一種形狀的一排。
 *
 * 差別只有金額怎麼來：當日那條路是「股數 × 收盤價」當場乘出來，跨日這條路是後端
 * 逐日以**當日**收盤價換算後相加的 —— 一段 20 天的期間裡股價本來就在動，用最後
 * 一天的價格回推會算錯（與連買頁累計金額同一個理由）。
 */
function sumRows(payload, win) {
  const block = (payload.w || {})[win];
  if (!block) return [];
  const meta = payload.meta || {};
  const out = [];
  for (const [code, row] of Object.entries(block.rows || {})) {
    const info = meta[code];
    if (!info) continue;
    out.push({
      code,
      market: info[M_MARKET],
      name: info[M_NAME],
      close: info[M_CLOSE],
      lots: { fo: row[W_LFO], tr: row[W_LTR], de: row[W_LDE] },
      fo: row[W_FO],
      tr: row[W_TR],
      de: row[W_DE],
      chg: row[W_RET],
      avgs: row.slice(W_PRICE, W_PRICE + 4),
    });
  }
  return out;
}

/** 當日漲跌。算不出來（前一個交易日沒有收盤價）就留白，不要寫成 0%。 */
const chgText = (chg) =>
  (chg === null || chg === undefined ? '—' : `${chg > 0 ? '+' : ''}${chg.toFixed(2)}%`);

/**
 * 依選定那一邊挑出一張榜，依金額大小排序。
 * side 是 'buy' 或 'sell'；against 為真時只留逆勢的那一半（買超收黑、賣超收紅）。
 *
 * 逆勢榜同樣依金額排序而不是依跌幅：跌幅排序會把一堆幾百萬的零頭推到最上面，
 * 而「誰在賣壓裡接了最多」才是這張榜要回答的。
 */
const legPick = (rows, leg, side, against = false) => {
  const want = side === 'buy' ? 1 : -1;
  return rows
    .filter((r) => {
      const oku = legOku(r, leg);
      if (Math.sign(oku) !== want) return false;
      if (!against) return true;
      // 平盤（chg 正好是 0）與算不出漲跌的都不算逆勢 —— 逆勢要有「勢」可逆
      return r.chg ? Math.sign(r.chg) === -want : false;
    })
    .sort((a, b) => (legOku(b, leg) - legOku(a, leg)) * want);
};

/**
 * 把一張榜改成依力道排序。力道算不出來的（那一天沒有 base 檔）與金額是零頭的
 * 都不進來 —— 零頭的倍數再高還是零頭。
 *
 * 刻意寫成「重排既有的榜」而不是 legPick 的一個模式：**統計用的母體必須是依金額
 * 那一份**。力道排序會套金額門檻，拿它去算「今天有幾檔買超」會少一大半，
 * 而那是另一個問題（今天有幾檔買超，與其中幾檔值得看，不是同一件事）。
 */
const byForce = (list, leg) => list
  .filter((r) => r.force !== null && r.force !== undefined
    && Math.abs(legOku(r, leg)) >= FORCE_MIN)
  .sort((a, b) => b.force - a.force);

/** 三邊的估算金額與張數，三個 chip。法人頁與買超頁共用。 */
const instiChips = (entry) => {
  const chip = (label, oku, shares) =>
    `<span class="chip">${label} <em class="${trend(oku)}">${signedOku(oku)}</em> · ${signedLots(shares)}</span>`;
  return `${chip('外資', entry.fo, entry.lots.fo)}${
    chip('投信', entry.tr, entry.lots.tr)}${chip('自營', entry.de, entry.lots.de)}`;
};

// 名次那一格擺的是**當日漲跌**，成交值名次退到中間的 chip 上。
// 四張榜裡有兩張是逆勢榜，逆不逆勢全看這一格；擺在 figures 那一欄的話，讀者得一列
// 一列往右找，而那一欄在手機上是最先被截掉的。
function instiRankRow(entry, seq, ranked, leg, win) {
  const stock = ranked.get(entry.code);
  const oku = legOku(entry, leg);
  // 當日擺「佔成交值」，跨日擺「買均／賣均」。
  //
  // 佔成交值只有當日算得出來（單日的成交值不能當 N 日累計的分母，而本站沒有存
  // N 日累計成交值）；均價則反過來，只有跨日才有意義 —— 當日的「均價」就是那天的
  // 收盤價本身，右邊那一格已經在顯示了。
  let tail = '';
  if (win === 'd') {
    tail = ` · ${stock && stock.value
      ? `佔成交值 ${num((Math.abs(oku) * 1e8 / stock.value) * 100, 1)}%`
      : '—'}`;
  } else {
    const avg = (entry.avgs || [])[LEG_AT[leg]];
    // 買均／賣均由淨額的方向決定：均價算的就是「與淨額同方向的那幾天」
    if (avg !== null && avg !== undefined) {
      tail = ` · ${oku > 0 ? '買均' : '賣均'} ${num(avg, 2)}`;
    }
  }
  return `<a class="row" href="#/stock/${entry.code}">
    <div class="rank"><span class="no">${seq}</span>
      <span class="delta ${trend(entry.chg)}">${chgText(entry.chg)}</span></div>
    <div class="ident">
      <span class="name">${state.watch.has(entry.code) ? '<span class="star">★</span>' : ''}${esc(entry.name)}</span>
      <span class="code">${entry.code} · ${esc(MARKET_TAGS[entry.market])}${
        hasIndustry() ? ` · ${esc(industryOf(entry.code))}` : ''}</span>
      <span class="chips">${instiChips(entry)}${
        stock ? `<span class="chip">名次 ${stock.rank}</span>` : ''}</span>
    </div>
    <div class="figures">
      <span class="value ${trend(oku)}">${signedOku(oku)}</span>
      <span class="price">${signedLots(legLots(entry, leg))}${forceText(entry.force)}</span>
      <span class="price">${num(entry.close, 2)}${tail}</span>
    </div>
  </a>`;
}

/**
 * 買超排行的清單。最後一欄跟著時間軸換：當日給「佔成交值」（單日的成交值只有當日
 * 的分母算得出來），跨日給「買賣均價」（當日的均價就是收盤價，隔壁那欄已經在顯示
 * 了）。這跟 instiRankRow() 右下角那行小字是同一條規則，只是換成一欄。
 */
const instiRankList = (entries, ranked, leg, win) => listOf(entries,
  (r, i) => instiRankRow(r, i + 1, ranked, leg, win),
  () => ({
    href: (r) => `#/stock/${r.code}`,
    cols: [
      colSeq,
      col('名稱', W.name, 'w-name', (r) => wideName(r.code, r.name, r.market)),
      ...(hasIndustry() ? [colIndustry((r) => r.code)] : []),
      col('估算金額', W.oku, 'w-num w-val', (r) => wideOku(legOku(r, leg))),
      col('張數', W.lots, 'w-num', (r) => signedLots(legLots(r, leg))),
      col('力道', W.force, 'w-num', (r) => wideForce(r.force)),
      col('收盤', W.price, 'w-num', (r) => cellNum(r.close)),
      col(win === 'd' ? '漲跌%' : '期間漲跌', W.pct, 'w-num',
        (r) => widePct(r.chg)),
      win === 'd'
        ? col('佔成交值', W.share, 'w-num',
          (r) => wideShare(legOku(r, leg), ranked.get(r.code)))
        : col('買賣均價', W.price, 'w-num',
          (r) => cellNum((r.avgs || [])[LEG_AT[leg]])),
      col('名次', W.back, 'w-num w-streak',
        (r) => { const s = ranked.get(r.code); return s ? s.rank : '—'; }),
    ],
  }));

async function renderInstiRank(view) {
  let index;
  try {
    index = await loadInstiIndex();
  } catch (err) {
    view.innerHTML = `<p class="hint">還沒有法人資料（${esc(err.message)}）。<br>
      請先執行 <code>scripts/fetch_institutions.py</code> 與
      <code>scripts/build_institutions.py</code>；
      要一次補上一段歷史就加 <code>--days 30</code>。</p>`;
    return;
  }
  const days = index.days || [];
  if (!days.length) {
    view.innerHTML = '<p class="hint">法人目錄裡沒有任何交易日，請重跑 scripts/build_institutions.py。</p>';
    return;
  }
  // 與連買頁同一個道理：舊的資料集有 daily/ 卻還沒有 chg/。少了這一行自我描述就先
  // 講清楚是哪一種情況，不然下面那個 fetch 會變成一則看不出原因的 404。
  if (!index.chg) {
    view.innerHTML = `<p class="hint">這份法人資料還沒有算當日漲跌。<br>
      請重跑 <code>scripts/build_institutions.py</code>（它會由
      <code>docs/data/insti/daily/</code> 與 <code>docs/data/close/</code>
      從頭重算，不用重抓）。</p>`;
    return;
  }

  // 舊的資料集有 daily/ 卻還沒有 sum/。與上面 chg 同一個道理。
  if (state.instiWin !== 'd' && !index.sum) {
    view.innerHTML = `${pills('instiwin', INSTI_WINS, state.instiWin)}
      <p class="hint">這份法人資料還沒有算跨日累計。<br>
      請重跑 <code>scripts/build_institutions.py</code>（它會由
      <code>docs/data/insti/daily/</code> 從頭重算，不用重抓）。</p>`;
    return;
  }

  // 排序那一排只在當日出現：跨日沒有力道可排，擺一顆按不動的 pill 比不擺更讓人困惑
  const sortRow = state.instiWin === 'd'
    ? `<div class="controls">${pills('instisort', INSTI_SORTS, state.instiSort)}</div>` : '';
  const controls = `<div class="controls">${pills('instileg', INSTI_LEGS, state.instiLeg)}</div>
    <div class="controls">${pills('instiwin', INSTI_WINS, state.instiWin)}</div>${sortRow}`;
  if (!days.some((d) => d.d === state.date)) {
    view.innerHTML = `${controls}
      <p class="hint">${state.date} 還沒有法人資料。<br>
      目前有 ${days.length} 個交易日：${esc(index.first)} ~ ${esc(index.latest)}。<br>
      請把日期挪到那一段裡面，或執行
      <code>scripts/fetch_institutions.py --days 30</code> 往前回補。</p>`;
    return;
  }

  const win = state.instiWin;
  const daily = await loadDaily(state.date);
  const ranked = new Map(daily.stocks.map((s) => [s.code, s]));
  // 頂部的範圍選單對這一頁一樣有效
  const markets = state.scope === 'all' ? ['twse', 'tpex'] : [state.scope];

  // 兩條路產出同一種形狀的一排，所以下面的四張榜完全共用。
  //   當日   insti/daily/ 的股數 × 收盤價，配 insti/chg/ 的當日漲跌
  //   跨日   insti/sum/ 後端算好的累計金額與期間漲跌
  let rows;
  let span;            // 這個窗口實際算了幾個交易日
  let pool;            // 這份資料檔在這個範圍下總共有幾檔，說明文要用
  let cutText;
  let base = null;     // 平常的量。只有當日算得出力道，跨日的沒有（理由見說明卡）
  if (win === 'd') {
    const [payload, moves, norms] = await Promise.all([
      loadInstiDay(state.date), loadInstiChg(state.date), loadInstiBase(state.date)]);
    const chg = moves.chg || {};
    base = norms;
    // 力道的分母地板取每日檔自己的 cut —— 比它小的金額檔案裡根本沒有記錄
    const at = LEG_AT[state.instiLeg];
    const table = (norms && norms.base) || {};
    rows = instiRows(payload)
      .filter((r) => markets.includes(r.market))
      .map((r) => ({
        ...r,
        chg: chg[r.code],
        force: forceOf((table[r.code] || [])[at], legOku(r, state.instiLeg), payload.cut),
      }));
    span = 1;
    pool = rows.length;
    cutText = `三邊的估算金額都不到 ${payload.cut} 億的不收`;
  } else {
    const payload = await loadInstiSum(state.date);
    rows = sumRows(payload, win).filter((r) => markets.includes(r.market));
    span = (payload.w[win] || {}).days || Number(win);
    pool = rows.length;
    cutText = `每個市場每一邊各留前 ${payload.keep} 名、不到 ${payload.floor} 億的不留`;
  }

  // 力道只有當日算得出來，所以排序軸也只在當日有作用；跨日一律依金額
  const canForce = win === 'd' && !!base;
  const sort = canForce ? state.instiSort : 'oku';
  const sortText = sort === 'force'
    ? `依力道排序 · 金額 ${FORCE_MIN} 億以上` : '依估算金額排序';

  const leg = state.instiLeg;
  const name = LEG_NAMES[leg];
  const winName = win === 'd' ? '' : `近 ${win} 日`;
  // 湊不滿的窗口要標出來：少算幾天的累計，看起來跟「那段時間法人沒什麼動作」一樣
  const shortfall = win !== 'd' && span < Number(win);
  const spanText = win === 'd' ? '當日'
    : `近 ${win} 日${shortfall ? `（實際只算得到 ${span} 天）` : ''}`;

  // 母體：四張榜的檔數統計一律取自這四份，與排序方式無關
  const buys = legPick(rows, leg, 'buy');
  const sells = legPick(rows, leg, 'sell');
  const buysAgainst = legPick(rows, leg, 'buy', true);
  const sellsAgainst = legPick(rows, leg, 'sell', true);
  // 顯示：依力道時重排並套金額門檻，依金額時就是母體本身
  const shown = (list) => (sort === 'force' ? byForce(list, leg) : list);

  const known = rows.filter((r) => r.chg !== null && r.chg !== undefined);
  const up = known.filter((r) => r.chg > 0).length;
  const down = known.filter((r) => r.chg < 0).length;
  const shareOfBuys = buys.length
    ? `${num((buysAgainst.length / buys.length) * 100, 0)}%` : '—';
  const moveWord = win === 'd' ? '收紅 / 收黑' : '期間漲 / 期間跌';
  const againstWord = win === 'd'
    ? ['逆勢買超（買超收黑）', '逆勢賣超（賣超收紅）']
    : ['逆勢買超（累計買超、期間卻跌）', '逆勢賣超（累計賣超、期間卻漲）'];

  setExport(`籌碼買超_${leg}_${win}_${state.scope}_${state.date}.csv`,
    ['代號', '名稱', '市場', '漲跌%', '外資(億)', '投信(億)', '自營(億)',
      `${name}(億)`, `${name}(張)`, '力道(倍)', '收盤'],
    [...buys, ...sells].map((r) => [r.code, r.name, MARKET_TAGS[r.market], r.chg,
      r.fo.toFixed(2), r.tr.toFixed(2), r.de.toFixed(2),
      legOku(r, leg).toFixed(2), Math.round(legLots(r, leg) / 1000),
      r.force === null || r.force === undefined ? '' : r.force.toFixed(1), r.close]));

  view.innerHTML = `
    ${controls}
    ${exportBar()}
    <section class="card">
      <h2>${esc(name)}${esc(winName)}買賣超排行 <small>${esc(state.date)} ${esc(scopeLabel())} · 買超 ${buys.length} 檔、賣超 ${sells.length} 檔</small></h2>
      <div class="stat-grid">
        <div class="stat"><b>${pair(up, down)}</b><span>${moveWord}</span></div>
        <div class="stat"><b class="up">${buysAgainst.length}</b><span>${againstWord[0]}</span></div>
        <div class="stat"><b class="down">${sellsAgainst.length}</b><span>${againstWord[1]}</span></div>
      </div>
      <p class="note">這一天${esc(scopeLabel())}有 ${pool} 檔進了${win === 'd' ? '法人的每日檔' : '累計檔'}（${cutText}），
        其中 ${known.length} 檔算得出${win === 'd' ? '當日漲跌' : '期間漲跌'} —— ${up} 檔漲、${down} 檔跌。
        ${esc(name)}${esc(spanText)}買超的有 ${buys.length} 檔，其中 ${buysAgainst.length} 檔（${shareOfBuys}）
        是在自己${win === 'd' ? '收黑' : '期間下跌'}的情況下被買的。</p>
      ${!canForce ? '' : `<p class="note">每一列的張數後面是<b>力道</b>：今天這筆是這一檔平常的幾倍
        （平常＝過去 ${base.win} 個交易日日金額絕對值的中位數，用了前 ${base.used} 天）。
        ${sort === 'force' ? `目前<b>依力道排序</b>，所以上面四張榜挑的是「對自己來說最異常」的，
        不是金額最大的 —— 金額不到 ${FORCE_MIN} 億的不進榜（買超 ${buys.length} 檔裡有
        ${byForce(buys, leg).length} 檔進得了力道榜）。上面那三格統計仍然是全部的檔數，
        不受排序影響。` : '權值股的力道常常只有一、兩倍：金額很大，但那是它的日常。'}</p>`}
      ${win === 'd' ? '' : `<p class="note">累計金額是逐日「買賣超股數 × <b>當日</b>收盤價」相加的，不是用最後一天
        的價格回推 —— 一段 ${win} 天的期間裡股價本來就在動，用同一個價格乘完會算錯。
        期間漲跌的基準是窗口第一天的<b>前一個交易日</b>收盤，與「連買連賣」同一個慣例。
        ${shortfall ? `<b>這一天的窗口湊不滿</b>：本站的法人資料從 ${esc(index.first)} 開始，
        往前只接得到 ${span} 個交易日，所以這是 ${span} 日的累計、不是 ${win} 日的。` : ''}</p>`}
      <p class="note">四張榜都依<b>${sort === 'force' ? '力道' : '估算金額'}</b>排序。逆勢那兩張不是另外挑出來的股票，而是上面那兩張
        <b>濾掉順勢的那一半</b>：買超榜裡${win === 'd' ? '當天收紅' : '期間上漲'}的拿掉，剩下的就是逆勢買超。
        順勢的那一半常常是果不是因 —— 股價自己在漲、買盤跟著追進去，「因為在漲所以有人買」
        這個解釋排除不掉；逆勢的那一半排除得掉。</p>
    </section>
    ${listCard(`${name}${winName}買超排行`, `${sortText} · 取前 ${RANK_TOP}`,
      instiRankList(shown(buys).slice(0, RANK_TOP), ranked, leg, win),
      `${state.date} ${scopeLabel()}沒有任何一檔${name}${winName}買超`)}
    ${listCard(`${name}${winName}逆勢買超`,
      `買超、${win === 'd' ? '當天卻收黑' : '期間卻下跌'} · ${sortText} · 取前 ${RANK_TOP}`,
      instiRankList(shown(buysAgainst).slice(0, RANK_TOP), ranked, leg, win),
      `${state.date} 沒有任何一檔${name}${winName}買超而股價${win === 'd' ? '收黑' : '下跌'}`)}
    ${listCard(`${name}${winName}賣超排行`, `${sortText} · 取前 ${RANK_TOP}`,
      instiRankList(shown(sells).slice(0, RANK_TOP), ranked, leg, win),
      `${state.date} ${scopeLabel()}沒有任何一檔${name}${winName}賣超`)}
    ${listCard(`${name}${winName}逆勢賣超`,
      `賣超、${win === 'd' ? '當天卻收紅' : '期間卻上漲'} · ${sortText} · 取前 ${RANK_TOP}`,
      instiRankList(shown(sellsAgainst).slice(0, RANK_TOP), ranked, leg, win),
      `${state.date} 沒有任何一檔${name}${winName}賣超而股價${win === 'd' ? '收紅' : '上漲'}`)}
    <details class="card explain" data-fold="instirank">
      <summary><h2>這一頁在講什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note">「土洋同買／對作」問的是「外資與投信有沒有站在同一邊」，這一頁問的是<b>單邊的大小</b>：
        ${esc(name)}買最多、賣最多的是哪幾檔。上面兩排 pill 是兩個各自獨立的軸 ——
        第一排選<b>看哪一邊</b>（「三大法人」是三邊相加，市場上引用的那個口徑），
        第二排選<b>看多長的期間</b>。</p>
      <p class="note"><b>累計買超不是連續買超。</b>這一頁的 5 日／20 日問的是「總共買了多少」，
        中間翻不翻向不管；「連買連賣」問的是「有沒有一路買下去」，中間一翻就斷。一檔可以在
        20 個交易日裡累計買超 50 億、而中間有 8 天是賣的 —— 連買連賣看不到它，這裡看得到；
        反過來一檔連買 12 天但每天只有幾千萬，連買連賣排在最前面，這裡排不進去。兩張榜挑出來的
        是不同的股票，所以上面那排把兩張榜並列。</p>
      <p class="note"><b>單純的買超排行前幾名幾乎天天是同一批權值股</b> —— 台積電買超 0.3% 的量
        就比一檔中型股整天的成交值還大。所以當日那個期間，每一列的最後擺了「佔成交值」＝
        這一邊的買賣超 ÷ 當日成交值：權值股常常不到 1%，中小型股可以到十幾趴。
        <b>跨日的兩個期間沒有這一格</b>：單日的成交值不能拿來當 N 日累計的分母，
        而本站沒有存 N 日累計成交值。成交值名次仍在中間的 chip 上（只有前 ${KEPT} 名有）。</p>
      <p class="note"><b>力道</b>＝今日金額 ÷ 這一檔<b>平常</b>的量（過去 ${(base && base.win) || 20} 個交易日、
        日金額絕對值的<b>中位數</b>）。「佔成交值」問的是「相對於今天的量大不大」，力道問的是
        「相對於這一檔自己的平常大不大」—— 兩個是不同的問題。${esc(state.date)} 的例子：
        聯發科外資買超 50.9 億看起來最大，但它平常就動 19.8 億，力道只有 2.6 倍；
        強茂買超 26.5 億、平常只有 2.7 億，那是 9.8 倍。金額榜上兩檔挨在一起，
        異常的程度差了快四倍。用中位數不用平均，是因為平均會被過去 20 天裡某一天的
        大額整個吃掉，算出來的「平常」其實是那一天。</p>
      <p class="note">分母有一道<b>地板</b>：平常沒人動的個股分母趨近 0，今天動一次就是好幾百倍，
        那個數字看起來最聳動、資訊量卻最低。地板取每日檔自己的收錄門檻（0.05 億）——
        比它小的金額，檔案裡根本沒有記錄，那是這份資料的<b>解析度下限</b>；真正的中位數是多少
        我們不知道，只知道在那之下。所以力道標的意思是「<b>最多</b>只能講到這個倍數」。
        依力道排序時另外要求金額至少 ${FORCE_MIN} 億：零頭的倍數再高還是零頭。</p>
      <p class="note"><b>跨日的兩個期間沒有力道標。</b>它要的是「5 日（或 20 日）累計的平常是多少」，
        而要有 20 個 20 日累計的樣本得回頭看 40 個交易日以上 —— 本站的法人資料目前只有
        ${days.length} 個交易日。這是「還不夠」不是「做不到」，資料長到那裡就補得上。</p>
      ${win === 'd' ? '' : `<p class="note">跨日的每一列最後是<b>買均／賣均</b>：這段期間裡，
        <b>與淨額同方向的那幾天</b>的股數加權收盤均價。淨買超就只算買進的那幾天、
        淨賣超就只算賣出的那幾天。</p>
      <p class="note">為什麼不直接拿「累計金額 ÷ 累計股數」——那個商數看起來就是均價，
        其實不是：<b>淨額是相減的結果，拿它當分母沒有物理意義</b>。實測近 20 日有外資
        淨額的 1,412 檔，只有 228 檔期間內是單邊（只買或只賣），其餘 1,184 檔有買有賣；
        用淨額算出來的「均價」有 219 檔落在期間的價格區間外，包括<b>負的價格</b>
        （竹陞科技 -4,849 元）與台積電的 2,597 元（那 20 天的收盤只在 2,350~2,440）。
        只取同方向的那幾天之後，權重全部同號，結果必定落在那幾天的收盤區間內。</p>
      <p class="note"><b>它描述的是那幾天，不是淨額。</b>一檔買 10,000 張、賣 9,900 張的股票，
        淨額只有 100 張，但買均描述的是那 10,000 張。</p>
      <p class="note"><b>而且它不是法人的成本。</b>官方的個股資料從頭到尾只有股數，本站的
        「金額」一律是股數 × <b>收盤價</b>，所以這裡的均價是「收盤價的加權平均」——
        真正的成交均價在盤中，日報表裡沒有任何一欄摸得到它。當天振幅越大差越遠。
        拿它去算「法人套住了沒」，那個結論建立在一個假的數字上。</p>`}
      <p class="note">漲跌是<b>收盤對收盤</b>算的。它與官方的「漲跌價差」差在一件事 ——
        官方是對除權息參考價算的，這裡沒有還原，所以<b>除權息會被算成下跌</b>，
        那一檔會出現在逆勢買超榜上而其實只是配息。金額大的那幾檔值得回頭確認一下
        期間內有沒有除權息。</p>
      <p class="note">${INSTI_CAVEAT}</p>
      <p class="note">逆勢買超不等於低接、也不等於看多：被動的指數調整、ETF 的成分股換股與避險
        部位照樣會撞上大盤下殺的那一天，它們在這張榜上與真的在建倉的錢長得一模一樣。
        這張榜排除掉的只是最無聊的那個解釋（因為在漲所以有人追），<b>不是替你做判斷</b>。
        要看一筆買盤有沒有持續性，切到上面的「連買連賣」；要看外資與投信有沒有同時站在同一邊，
        切到「土洋同買／對作」。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：連買（外資連續買超／賣超）
//
// 法人頁看的是一天，這一頁看的是**同一個方向撐了幾天**。
//
// 單日的買超很容易是別的東西：ETF 調整成分、指數換股、避險部位、除息前後的調節，
// 一天就結束。連續買超要的是「每一個交易日都站在同一邊」——一筆被動的調整不會
// 連著十天做同一件事，但一個真的在建倉（或減碼）的決定會。所以天數是這一頁的主軸，
// 排序也以它為先：金額大的單日買超在「排行」看得到，這裡要挑出來的是持續性。
//
// 兩個門檻各自解決一個問題：
//   - **天數**（3／5／8／12）決定「多久才算持續」。三天是最低的門檻，兩天在一天的
//     檔案裡就看得出來，算不上連續。
//   - **累計金額**（不限／1／5／20 億）把零頭濾掉。連買天數本身不分大小，一檔債券
//     ETF 每天被買進幾十萬元也能連上十幾天，那不是訊號、只是它天天有人申購。
//
// 每一列都帶「期間漲跌」，因為這一頁最容易被誤讀成「跟著買」。實際上兩邊都常見：
// 外資連賣二十幾天而股價還在漲的有、連買十幾天而股價沒動的也有。這一格擺在名單上，
// 讀者才不會自己把「連續買超」補完成「所以會漲」。
// --------------------------------------------------------------------------
const RUN_DAYS = [
  { value: 3, label: '3 天' },
  { value: 5, label: '5 天' },
  { value: 8, label: '8 天' },
  { value: 12, label: '12 天' },
];
// 累計金額的門檻。連買天數本身不分大小，這一格才分得出「真的在買」與「天天有零頭」。
const RUN_OKUS = [
  { value: 0, label: '不限' },
  { value: 1, label: '1 億' },
  { value: 5, label: '5 億' },
  { value: 20, label: '20 億' },
];
const RUN_DAYS_KEY = 'stocktracker.rundays';
const RUN_OKU_KEY = 'stocktracker.runoku';

// 每一段存的八個值，順序即 scripts/institutions.py 的 RUN_FIELDS，兩邊必須一致。
const R_NAME = 0;      // 簡稱
const R_DAYS = 1;      // 連續天數，正的是連買、負的是連賣
const R_LOTS = 2;      // 這段期間的累計買賣超股數
const R_OKU = 3;       // 這段期間的累計估算金額（億元，逐日以當日收盤價換算後相加）
const R_SINCE = 4;     // 這段連續的起算日
const R_CLOSE = 5;     // 最後一天（也就是選定日期那天）的收盤價
const R_RET = 6;       // 起算日「前一個交易日」收盤到最後一天收盤的漲跌（%）
const R_TRUNC = 7;     // 1 = 起算日的前一個交易日沒有法人資料，實際天數只可能更長

const RUN_TOP = 30;    // 每張榜最多列幾檔

function loadInstiRun(date) {
  if (!state.instiRun.has(date)) {
    state.instiRun.set(date, getJSON(`${DATA}/insti/streak/${date}.json`));
  }
  return state.instiRun.get(date);
}

/** 檔案攤平成一排。 */
function runRows(payload) {
  const out = [];
  for (const market of Object.keys(payload.stocks || {})) {
    for (const [code, row] of Object.entries(payload.stocks[market] || {})) {
      out.push({
        code,
        market,
        name: row[R_NAME],
        days: row[R_DAYS],
        lots: row[R_LOTS],
        oku: row[R_OKU],
        since: row[R_SINCE],
        close: row[R_CLOSE],
        ret: row[R_RET],
        trunc: !!row[R_TRUNC],
      });
    }
  }
  return out;
}

/**
 * 挑出一邊。'buy' 是連續買超、'sell' 是連續賣超。
 * 天數優先、同天數才比累計金額 —— 這一頁問的是持續性，不是單日的大小。
 */
const runPick = (rows, side, days, floor) =>
  rows
    .filter((r) => (side === 'buy' ? r.days >= days : -r.days >= days)
      && Math.abs(r.oku) >= floor)
    .sort((a, b) => Math.abs(b.days) - Math.abs(a.days) || Math.abs(b.oku) - Math.abs(a.oku));

/**
 * 連 N 天。沿用排行頁 streakLabel() 的兩個慣例：一樣寫成「連 N 天」，
 * 而連到資料起點（或缺口）的那幾段標 `+` —— 實際天數只可能更長。
 * 是買還是賣由所在的那張榜與紅綠決定，不必在每一列上再寫一次。
 */
const runDaysLabel = (entry) =>
  `連 ${Math.abs(entry.days)}${entry.trunc ? '+' : ''} 天`;

/** 期間漲跌。起算日的前一個交易日收盤起算，算不出來就留白。 */
const runRetLabel = (ret) =>
  (ret === null || ret === undefined
    ? '期間 —'
    : `期間 <em class="${trend(ret)}">${ret > 0 ? '+' : ''}${ret.toFixed(2)}%</em>`);

function runRow(entry, seq, ranked) {
  const stock = ranked.get(entry.code);
  const pct = stock && stock.changePct !== null && stock.changePct !== undefined
    ? ` <em class="${trend(stock.changePct)}">${stock.changePct > 0 ? '+' : ''}${stock.changePct.toFixed(2)}%</em>`
    : '';
  return `<a class="row" href="#/stock/${entry.code}">
    <div class="rank"><span class="no">${seq}</span>
      <span class="delta ${trend(entry.days)}">${runDaysLabel(entry)}</span></div>
    <div class="ident">
      <span class="name">${state.watch.has(entry.code) ? '<span class="star">★</span>' : ''}${esc(entry.name)}</span>
      <span class="code">${entry.code} · ${esc(MARKET_TAGS[entry.market])}${
        hasIndustry() ? ` · ${esc(industryOf(entry.code))}` : ''}</span>
      <span class="chips"><span class="chip">${esc(entry.since)} 起</span><span
        class="chip">${runRetLabel(entry.ret)}</span>${
        stock ? `<span class="chip">名次 ${stock.rank}</span>` : ''}</span>
    </div>
    <div class="figures">
      <span class="value ${trend(entry.oku)}">${signedOku(entry.oku)}</span>
      <span class="price">${signedLots(entry.lots)}</span>
      <span class="price">${num(entry.close, 2)}${pct}</span>
    </div>
  </a>`;
}

/**
 * 連買清單。手機把「起算日、期間漲跌、名次」收成三個 chip，桌面一段一欄——這一頁
 * 是依天數排的，起算日與期間漲跌各自成欄才對得起來：同樣連 10 天，一段從高點起算、
 * 一段從低點起算，是完全不同的兩回事。
 */
const runList = (entries, ranked) => listOf(entries,
  (r, i) => runRow(r, i + 1, ranked),
  () => ({
    href: (r) => `#/stock/${r.code}`,
    cols: [
      colSeq,
      col('名稱', W.name, 'w-name', (r) => wideName(r.code, r.name, r.market)),
      ...(hasIndustry() ? [colIndustry((r) => r.code, true)] : []),
      col('連續', W.note, 'w-num',
        (r) => `<em class="${trend(r.days)}">${runDaysLabel(r)}</em>`),
      col('起算日', W.date, 'w-num w-streak', (r) => esc(r.since)),
      col('期間漲跌', W.pct, 'w-num', (r) => widePct(r.ret)),
      col('累計金額', W.oku, 'w-num w-val', (r) => wideOku(r.oku)),
      col('張數', W.lots, 'w-num', (r) => signedLots(r.lots)),
      col('收盤', W.price, 'w-num', (r) => cellNum(r.close)),
      col('漲跌%', W.pct, 'w-num',
        (r) => widePct((ranked.get(r.code) || {}).changePct)),
      optional(col('名次', W.back, 'w-num w-streak',
        (r) => { const s = ranked.get(r.code); return s ? s.rank : '—'; })),
    ],
  }));

async function renderInstiRun(view) {
  let index;
  try {
    index = await loadInstiIndex();
  } catch (err) {
    view.innerHTML = `<p class="hint">還沒有法人資料（${esc(err.message)}）。<br>
      請先執行 <code>scripts/fetch_institutions.py</code> 與
      <code>scripts/build_institutions.py</code>；
      要一次補上一段歷史就加 <code>--days 30</code>。</p>`;
    return;
  }
  const days = index.days || [];
  if (!days.length) {
    view.innerHTML = '<p class="hint">法人目錄裡沒有任何交易日，請重跑 scripts/build_institutions.py。</p>';
    return;
  }
  // 舊的資料集有 daily/ 卻還沒有 streak/。少了這一行自我描述就先講清楚是哪一種情況，
  // 不然下面那個 fetch 會變成一則看不出原因的 404。
  if (!index.streak) {
    view.innerHTML = `<p class="hint">這份法人資料還沒有算連續買賣超。<br>
      請重跑 <code>scripts/build_institutions.py</code>（它會由
      <code>docs/data/insti/daily/</code> 從頭重算，不用重抓）。</p>`;
    return;
  }

  const controls = `<div class="controls">${pills('rundays', RUN_DAYS, state.runDays)}${
    pills('runoku', RUN_OKUS, state.runOku)}</div>`;
  if (!days.some((d) => d.d === state.date)) {
    // 與法人頁同一個道理：缺哪一天要講清楚是「還沒抓到」而不是「那天沒有連續買超」
    view.innerHTML = `${controls}
      <p class="hint">${state.date} 還沒有法人資料。<br>
      目前有 ${days.length} 個交易日：${esc(index.first)} ~ ${esc(index.latest)}。<br>
      請把日期挪到那一段裡面，或執行
      <code>scripts/fetch_institutions.py --days 30</code> 往前回補。</p>`;
    return;
  }

  const [payload, daily] = await Promise.all([loadInstiRun(state.date), loadDaily(state.date)]);
  const ranked = new Map(daily.stocks.map((s) => [s.code, s]));
  // 頂部的範圍選單對這一頁一樣有效
  const markets = state.scope === 'all' ? ['twse', 'tpex'] : [state.scope];
  const rows = runRows(payload).filter((r) => markets.includes(r.market));
  const n = state.runDays;
  const floor = state.runOku;
  const buys = runPick(rows, 'buy', n, floor);
  const sells = runPick(rows, 'sell', n, floor);
  const picked = [...buys, ...sells];
  const longest = Math.max(0, ...picked.map((r) => Math.abs(r.days)));
  // 最長那一段本身連到資料起點時，這一格也要標 +，不然它會與底下的列對不起來
  const longestOpen = picked.some((r) => Math.abs(r.days) === longest && r.trunc);
  const truncated = picked.filter((r) => r.trunc).length;
  const floorText = floor ? `累計 ${floor} 億以上` : '累計金額不限';

  view.innerHTML = `
    ${controls}
    <section class="card">
      <h2>外資連續買賣超 <small>${esc(state.date)} ${esc(scopeLabel())} · ${n} 天以上 · ${floorText}</small></h2>
      <div class="stat-grid">
        <div class="stat"><b class="up">${buys.length}</b><span>連買 ${n} 天以上</span></div>
        <div class="stat"><b class="down">${sells.length}</b><span>連賣 ${n} 天以上</span></div>
        <div class="stat"><b>${longest ? `${longest}${longestOpen ? '+' : ''} 天` : '—'}</b><span>最長一段</span></div>
      </div>
      <p class="note">天數的算法：從 ${esc(state.date)} 往前，<b>每一個交易日</b>外資的買賣超都同向
        才算一天，中間只要有一天翻向、歸零，或是<b>沒進當天的資料檔</b>（三邊的估算金額都
        不到 ${index.cut} 億，那天外資動的是幾萬元的零頭）就斷掉，從那裡重新起算。
        這一天${esc(scopeLabel())}有 ${rows.length} 檔連續 ${payload.min} 天以上（檔案就只留
        ${payload.min} 天以上的），目前的兩個門檻篩掉其中 ${rows.length - picked.length} 檔。</p>
      <p class="note">本站的法人資料從 ${esc(index.first)} 開始。起算日的前一個交易日沒有法人資料的
        那幾段標成「連 N<b>+</b> 天」——實際天數只可能更長，不可能更短。目前榜上有
        ${truncated} 段是這種。</p>
    </section>
    ${listCard('外資連續買超', `連 ${n} 天以上 · ${floorText} · 依天數排序 · 取前 ${RUN_TOP}`,
      runList(buys.slice(0, RUN_TOP), ranked),
      `${state.date} 沒有任何一檔外資連續買超 ${n} 天以上${floor ? `、且累計達 ${floor} 億` : ''}`)}
    ${listCard('外資連續賣超', `連 ${n} 天以上 · ${floorText} · 依天數排序 · 取前 ${RUN_TOP}`,
      runList(sells.slice(0, RUN_TOP), ranked),
      `${state.date} 沒有任何一檔外資連續賣超 ${n} 天以上${floor ? `、且累計達 ${floor} 億` : ''}`)}
    <details class="card explain" data-fold="instirun">
      <summary><h2>這一頁在講什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note">「排行」與「土洋同買／對作」看的是一天，這一頁看的是<b>同一個方向撐了幾天</b>。單日的買超很容易是
        別的東西 —— ETF 調整成分、指數換股、避險部位、除息前後的調節，一天就結束。
        一筆被動的調整不會連著十天做同一件事，但一個真的在建倉（或減碼）的決定會。
        所以這兩張榜以<b>天數</b>排序，同天數才比累計金額：金額大的單日買超在「排行」看得到，
        這裡要挑的是持續性。</p>
      <p class="note"><b>連續買超不等於會漲。</b>每一列都帶「期間漲跌」就是為了這件事 ——
        兩邊都常見：外資連賣二十幾天而股價還在漲的有、連買十幾天而股價原地不動的也有。
        期間漲跌是「起算日<b>前一個交易日</b>的收盤」到選定日期收盤的變化：外資是在起算日
        當天買的，那天的收盤價已經含了這筆買盤推上去的部分，拿它當起點會少算第一天。</p>
      <p class="note">${INSTI_CAVEAT}</p>
      <p class="note">累計金額是逐日「買賣超股數 × <b>當日</b>收盤價」相加的，不是用最後一天的
        價格回推 —— 一段連買十幾天的期間裡股價本來就在動，用同一個價格乘完會算錯。
        累計張數則是純粹的股數相加，不受價格影響，兩格並排就看得出這段期間的均價落在哪。</p>
      <p class="note">「外資」含外資自營商，與市場上引用的口徑一致。連續天數只算外資 ——
        投信與自營商的每日資料在「排行」切「投信」「自營」看，但這一頁要回答的是「外資有沒有一路買下去」，
        三邊都排出來只會讓人一次看三張榜、一張也讀不完。</p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁：雷達（多條件籌碼篩選）
//
// 前面幾頁各自是一張排行榜：買超頁問「誰買最多」、連買頁問「誰買最久」、
// 法人頁問「外資與投信同不同邊」。每一張都只排一個維度，而真正想問的往往是
// **交集**：「外資連買 5 天以上、今天還逆勢加碼、而且力道是平常的三倍的，有誰？」
//
// 所以這一頁不是排行榜，是**篩選器**。它輸出的是一個集合，不是一個名次。
//
// ## 八組條件，每一組預設「不限」
//
// 條件是**可組合**的，不是選單裡的幾種預設組合 —— 預設組合永遠少一種你要的。
// 外資／投信／自營三組各自選方向，所以「土洋同買」＝外資買超＋投信買超、
// 「對作」＝外資買超＋投信賣超，不必另外給名字。
//
// 歷史維度（連續、力道、近 20 日）一律看**外資**：連續榜本來就只算外資
// （見連買頁），力道與累計三邊都有，但三邊各給一組條件會讓這一頁變成 14 排 pill，
// 而外資是這三個維度上最常被問的那一邊。
//
// ## 漏斗：看得出是哪一條條件把清單砍光
//
// 多條件篩選最惱人的情況是「一檔都沒有」，而畫面不告訴你是哪一條害的。所以條件
// 逐條套用時記下每一步剩幾檔，畫成一個漏斗 —— 砍最兇的那一條一眼就看得出來。
//
// ## 歷史回看＝把頂部的日期往回挪
//
// 「對過去 20 天每天跑一次」要抓 20 × 159 KB ≈ 3.1 MB（這一頁一天就要五份檔案）。
// 不值得，而且瀏覽器要算 20 遍。這一頁吃的是全站共用的日期選單，往回挪一天就是
// 對那一天跑同一組條件 —— 條件記在 localStorage，換日期不會被重設。
// --------------------------------------------------------------------------
const RADAR_CONDS = [
  { key: 'fo', label: '外資', opts: [['', '不限'], ['buy', '買超'], ['sell', '賣超']] },
  { key: 'tr', label: '投信', opts: [['', '不限'], ['buy', '買超'], ['sell', '賣超']] },
  { key: 'de', label: '自營', opts: [['', '不限'], ['buy', '買超'], ['sell', '賣超']] },
  { key: 'against', label: '逆勢', opts: [['', '不限'], ['buy', '買超收黑'], ['sell', '賣超收紅']] },
  { key: 'force', label: '力道', opts: [['', '不限'], ['2', '2 倍'], ['3', '3 倍'], ['5', '5 倍']] },
  { key: 'run', label: '連續', opts: [['', '不限'], ['b3', '連買 3'], ['b5', '連買 5'], ['b8', '連買 8'], ['s3', '連賣 3'], ['s5', '連賣 5']] },
  { key: 'sum20', label: '近20日', opts: [['', '不限'], ['buy', '累計買超'], ['sell', '累計賣超']] },
  { key: 'min', label: '門檻', opts: [['0.1', '0.1 億'], ['0.5', '0.5 億'], ['1', '1 億'], ['3', '3 億']] },
];
const RADAR_KEY = 'stocktracker.radar';
const RADAR_TOP = 50;        // 命中太多時最多列幾檔

/** 條件列：左邊一個標籤、右邊一組 pill。八組疊在一起，沒有標籤就認不出在篩什麼。 */
const condRow = (cond, current) =>
  `<div class="cond"><b>${esc(cond.label)}</b><div class="pills">${cond.opts
    .map(([value, label]) => `<button class="pill ${value === current ? 'active' : ''}"
      data-radar="${cond.key}:${value}">${esc(label)}</button>`)
    .join('')}</div></div>`;

/**
 * 把五份檔案併成一排「每一檔的所有籌碼屬性」。
 * 缺哪一份就少哪一種屬性（例如資料起點附近沒有 base/，那幾天就沒有力道），
 * 對應的條件會篩不到東西 —— 那是誠實的空集合，不是壞掉。
 */
function radarRows(daily, chg, base, runs, sums, markets) {
  const moved = (chg && chg.chg) || {};
  const norms = (base && base.base) || {};
  const cut = daily.cut || 0.05;

  const streak = new Map();
  for (const stocks of Object.values((runs && runs.stocks) || {})) {
    for (const [code, row] of Object.entries(stocks)) streak.set(code, row[R_DAYS]);
  }

  const long = new Map();
  const block = sums && sums.w && sums.w['20'];
  for (const [code, row] of Object.entries((block && block.rows) || {})) {
    long.set(code, row[W_FO]);
  }

  return instiRows(daily)
    .filter((r) => markets.includes(r.market))
    .map((r) => ({
      ...r,
      chg: moved[r.code],
      // 力道與連續、累計一樣只看外資，理由見這一段最上面的說明
      force: forceOf((norms[r.code] || [])[LEG_AT.fo], r.fo, cut),
      run: streak.get(r.code),
      sum20: long.get(r.code),
    }));
}

/** 一條條件的判斷。回 true 代表這一檔通過。 */
function radarPass(row, key, value, min) {
  if (!value) return true;
  if (key === 'fo' || key === 'tr' || key === 'de') {
    return value === 'buy' ? row[key] >= min : row[key] <= -min;
  }
  if (key === 'against') {
    if (!row.chg) return false;                 // 平盤與算不出漲跌的都不算逆勢
    return value === 'buy' ? row.fo > 0 && row.chg < 0 : row.fo < 0 && row.chg > 0;
  }
  if (key === 'force') {
    return row.force !== null && row.force !== undefined && row.force >= Number(value);
  }
  if (key === 'run') {
    const days = row.run;
    if (!days) return false;
    const want = Number(value.slice(1));
    return value[0] === 'b' ? days >= want : -days >= want;
  }
  if (key === 'sum20') {
    if (row.sum20 === undefined) return false;
    return value === 'buy' ? row.sum20 > 0 : row.sum20 < 0;
  }
  return true;
}

/** 逐條套用，記下每一步剩幾檔。最後一格就是命中的集合。 */
function radarFunnel(rows, picks) {
  const steps = [];
  let left = rows;
  for (const cond of RADAR_CONDS) {
    if (cond.key === 'min') continue;           // 門檻不是獨立的一條，它是上面幾條的參數
    const value = picks[cond.key];
    if (!value) continue;
    left = left.filter((r) => radarPass(r, cond.key, value, Number(picks.min)));
    const label = (cond.opts.find(([v]) => v === value) || [])[1] || value;
    steps.push({ label: `${cond.label} ${label}`, n: left.length });
  }
  return { steps, hit: left };
}

function radarRow(entry, seq, ranked) {
  const stock = ranked.get(entry.code);
  const sum = entry.fo + entry.tr + entry.de;
  const extra = [];
  if (entry.run) extra.push(`<span class="chip">連${entry.run > 0 ? '買' : '賣'} ${Math.abs(entry.run)} 天</span>`);
  if (entry.sum20 !== undefined) extra.push(`<span class="chip">近20日 ${signedOku(entry.sum20)}</span>`);
  if (stock) extra.push(`<span class="chip">名次 ${stock.rank}</span>`);
  const share = stock && stock.value
    ? `佔成交值 ${num((Math.abs(sum) * 1e8 / stock.value) * 100, 1)}%` : '—';
  return `<a class="row" href="#/stock/${entry.code}">
    <div class="rank"><span class="no">${seq}</span>
      <span class="delta ${trend(entry.chg)}">${chgText(entry.chg)}</span></div>
    <div class="ident">
      <span class="name">${state.watch.has(entry.code) ? '<span class="star">★</span>' : ''}${esc(entry.name)}</span>
      <span class="code">${entry.code} · ${esc(MARKET_TAGS[entry.market])}${
        hasIndustry() ? ` · ${esc(industryOf(entry.code))}` : ''}</span>
      <span class="chips">${instiChips(entry)}${extra.join('')}</span>
    </div>
    <div class="figures">
      <span class="value ${trend(sum)}">${signedOku(sum)}</span>
      <span class="price">${forceText(entry.force).replace(' · ', '') || '力道 —'}</span>
      <span class="price">${num(entry.close, 2)} · ${share}</span>
    </div>
  </a>`;
}

/**
 * 雷達清單。這一頁是篩選器不是排行榜，桌面就把**每一條篩選條件看的那個數字**各給
 * 一欄：讀者按完漏斗，要能一眼核對「這幾檔憑什麼進來」。
 *
 * 連續與近 20 日來自衍生檔，那一天沒有那份檔就整欄不出——一整欄破折號只是佔位置，
 * 而上面的漏斗已經講過少了哪幾份。
 */
const radarList = (entries, ranked) => listOf(entries,
  (r, i) => radarRow(r, i + 1, ranked),
  (list) => ({
    href: (r) => `#/stock/${r.code}`,
    cols: [
      colSeq,
      col('名稱', W.name, 'w-name', (r) => wideName(r.code, r.name, r.market)),
      ...(hasIndustry() ? [colIndustry((r) => r.code, true)] : []),
      col('漲跌%', W.pct, 'w-num', (r) => widePct(r.chg)),
      col('外資', W.oku, 'w-num', (r) => wideOku(r.fo)),
      col('投信', W.oku, 'w-num', (r) => wideOku(r.tr)),
      col('自營', W.oku, 'w-num', (r) => wideOku(r.de)),
      col('三大法人', W.oku, 'w-num w-val',
        (r) => wideOku(r.fo + r.tr + r.de)),
      optional(col('佔成交值', W.share, 'w-num',
        (r) => wideShare(r.fo + r.tr + r.de, ranked.get(r.code)))),
      col('力道', W.force, 'w-num', (r) => wideForce(r.force)),
      ...(list.some((r) => r.run) ? [col('外資連續', W.note, 'w-num',
        (r) => (r.run
          ? `<em class="${trend(r.run)}">連${r.run > 0 ? '買' : '賣'} ${Math.abs(r.run)} 天</em>`
          : '—'))] : []),
      ...(list.some((r) => r.sum20 !== undefined)
        ? [col('近 20 日', W.oku, 'w-num',
          (r) => (r.sum20 === undefined ? '—' : wideOku(r.sum20)))] : []),
    ],
  }));

async function renderRadar(view) {
  let index;
  try {
    index = await loadInstiIndex();
  } catch (err) {
    view.innerHTML = `<p class="hint">還沒有法人資料（${esc(err.message)}）。<br>
      請先執行 <code>scripts/fetch_institutions.py</code> 與
      <code>scripts/build_institutions.py</code>。</p>`;
    return;
  }
  const days = index.days || [];
  const picks = state.radar;
  const conds = `<div class="conds">${RADAR_CONDS
    .map((c) => condRow(c, picks[c.key])).join('')}</div>`;

  if (!days.some((d) => d.d === state.date)) {
    view.innerHTML = `${conds}
      <p class="hint">${state.date} 還沒有法人資料。<br>
      目前有 ${days.length} 個交易日：${esc(index.first)} ~ ${esc(index.latest)}。<br>
      這一頁吃頂部的日期選單，把日期挪到那一段裡面就會跑。</p>`;
    return;
  }

  // 五份檔案缺哪一份就少哪一種條件，所以全部用 catch 包起來，不讓其中一份拖垮整頁
  const [daily, chg, base, runs, sums, dailyRank] = await Promise.all([
    loadInstiDay(state.date),
    loadInstiChg(state.date).catch(() => null),
    loadInstiBase(state.date),
    loadInstiRun(state.date).catch(() => null),
    loadInstiSum(state.date).catch(() => null),
    loadDaily(state.date),
  ]);
  const ranked = new Map(dailyRank.stocks.map((s) => [s.code, s]));
  const markets = state.scope === 'all' ? ['twse', 'tpex'] : [state.scope];
  const rows = radarRows(daily, chg, base, runs, sums, markets);
  const { steps, hit } = radarFunnel(rows, picks);
  const controls = condDrawer('radar', steps, hit.length, conds);

  const missing = [
    !chg && '當日漲跌（逆勢）', !base && '平常的量（力道）',
    !runs && '連續買賣（連續）', !sums && '跨日累計（近 20 日）',
  ].filter(Boolean);

  const sorted = [...hit].sort((a, b) =>
    Math.abs(b.fo + b.tr + b.de) - Math.abs(a.fo + a.tr + a.de));
  // 匯出的是**命中的全部**，不是畫面上取前 50 的那一份 —— 篩選器的產出就是那個集合
  setExport(`籌碼雷達_${state.scope}_${state.date}.csv`,
    ['代號', '名稱', '市場', '漲跌%', '外資(億)', '投信(億)', '自營(億)', '三大法人(億)',
      '力道(倍)', '外資連續天數', '近20日外資(億)', '收盤'],
    sorted.map((r) => [r.code, r.name, MARKET_TAGS[r.market], r.chg,
      r.fo.toFixed(2), r.tr.toFixed(2), r.de.toFixed(2), (r.fo + r.tr + r.de).toFixed(2),
      r.force === null || r.force === undefined ? '' : r.force.toFixed(1),
      r.run || '', r.sum20 === undefined ? '' : r.sum20, r.close]));

  view.innerHTML = `
    ${controls}
    <section class="card funnel-card">
      <h2>籌碼雷達 <small>${esc(state.date)} ${esc(scopeLabel())} · 命中 ${hit.length} 檔</small></h2>
      ${steps.length ? `<ol class="funnel">
        <li><span>全部</span><b>${rows.length}</b></li>
        ${steps.map((s) => `<li><span>${esc(s.label)}</span><b>${s.n}</b></li>`).join('')}
      </ol>`
      : `<p class="note funnel-empty">目前<b>一條條件都沒下</b>，所以這裡是這一天全部的 ${rows.length} 檔。
        八組條件各自預設「不限」，選幾組就是取它們的<b>交集</b>。</p>`}
      <details class="explain" data-fold="radar-tip" data-fold-first="0">
        <summary>漏斗與條件怎麼讀</summary>
        ${steps.length ? `<p class="note">上面是<b>漏斗</b>：條件由上而下逐條套用，每一格是套完之後還剩幾檔。
        一檔都不剩的時候，砍最兇的是哪一條一眼就看得出來 —— 多條件篩選最惱人的情況
        就是「什麼都沒有」而畫面不告訴你為什麼。</p>` : ''}
        <p class="note">「外資／投信／自營」看的是<b>當日</b>的方向，門檻那一排是它們共用的金額下限
        （買超 ≥ 門檻、賣超 ≤ −門檻）。所以「土洋同買」＝外資買超＋投信買超、
        「土洋對作」＝外資買超＋投信賣超，不必另外給名字。</p>
        <p class="note"><b>逆勢、力道、連續、近 20 日這四條只看外資。</b>連續榜本來就只算外資，
        而力道與累計三邊都有 —— 三邊各給一組條件會讓這一頁變成 14 排 pill，
        而外資是這三個維度上最常被問的那一邊。</p>
      </details>
      ${missing.length ? `<p class="note">${esc(state.date)} 少了這幾份衍生檔：
        ${esc(missing.join('、'))}。對應的條件會篩不到任何東西 —— 那是誠實的空集合，
        不是壞掉（資料起點附近算不出來的那幾天就會這樣）。</p>` : ''}
    </section>
    ${exportBar()}
    ${listCard('命中的股票',
      `依三大法人合計金額排序 · ${hit.length > RADAR_TOP ? `命中 ${hit.length} 檔，取前 ${RADAR_TOP}` : `共 ${hit.length} 檔`}`,
      radarList(sorted.slice(0, RADAR_TOP), ranked),
      `${state.date} 沒有任何一檔同時符合這幾條。把上面的漏斗由下往上看，
       最後一格掉到 0 的那一條就是最嚴的那一條。`)}
    <details class="card explain" data-fold="radar">
      <summary><h2>這一頁在講什麼 <small>以及不能拿它講什麼</small></h2></summary>
      <p class="note">法人買賣超那三張各自是一張排行榜：「排行」問「誰買最多」、「連買連賣」問「誰買最久」、
        「土洋同買／對作」問「外資與投信同不同邊」。每一張都只排一個維度，而真正想問的往往是<b>交集</b>。
        這一頁因此不是排行榜而是<b>篩選器</b> —— 它輸出的是一個集合，不是一個名次
        （列出來的順序只是為了好讀，依三大法人合計金額排）。</p>
      <p class="note"><b>歷史回看就是把頂部的日期往回挪。</b>這一頁一天要吃五份衍生檔
        （約 160 KB），「對過去 20 天每天跑一次」是 3 MB 加上瀏覽器算 20 遍，不值得。
        條件記在瀏覽器裡，換日期不會被重設，所以往回翻就是對那一天跑同一組條件。</p>
      <p class="note">${INSTI_CAVEAT}</p>
      <p class="note">條件全部是<b>事後的籌碼紀錄</b>：這些帳戶昨天收盤前做了什麼。它沒有說
        為什麼，也沒有說明天會怎樣 —— 外資的買超裡混著避險、借券還券與指數調整，
        投信在季底與年底有作帳的動機。<b>命中不是買進訊號，這一頁也不提供訊號。</b></p>
    </details>`;
}

// --------------------------------------------------------------------------
// 分頁六：族群（資金流向）
// --------------------------------------------------------------------------
const SECTOR_SORTS = [
  { value: 'flow', label: '依資金增減' },
  { value: 'shift', label: '依佔比位移' },
  { value: 'value', label: '依成交值' },
];

// 億元。10 億以下留一位小數，否則小族群與小額的資金變化會全部顯示成「0 億」。
const okuText = (yuan) => {
  const oku = yuan / 1e8;
  return `${num(oku, Math.abs(oku) < 10 ? 1 : 0)} 億`;
};
const signedPct = (v, digits = 1) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`);

/**
 * 成交值加權漲跌幅。成交值本身沒有方向（一買一賣才成交），
 * 所以「這一族的錢是把價格推上去還是砍下來」要靠漲跌幅補，
 * 而權重必須是成交值——族群的資金流向本來就由成交值大的那幾檔決定。
 */
function weightedChange(codes, pool) {
  let weight = 0;
  let sum = 0;
  for (const code of codes) {
    const s = pool.get(code);
    if (!s || s.changePct === null || s.changePct === undefined) continue;
    weight += s.value;
    sum += s.value * s.changePct;
  }
  return weight ? sum / weight : null;
}

/**
 * 替各族群算出與基準日相比的資金變化。兩個數字要一起看：
 *
 *   flow   成交值增減（元）——直覺的「錢變多還變少」，但大盤整體縮量時全部都會是負的
 *   shift  佔榜上成交值比重的變化（百分點）——把大盤的縮放抽掉，錢實際上從哪一族轉到哪一族
 *
 * 只出現在今天、基準日沒進榜的族群沒有比較基準，flow／shift 皆為 null，排序時沉到最後。
 */
function groupFlows(groups, baseGroups, pool, total, baseTotal) {
  return groups.map((g) => {
    const base = baseGroups.get(g.name);
    const share = total ? (g.value / total) * 100 : 0;
    return {
      ...g,
      share,
      chg: weightedChange(g.codes, pool),
      flow: base ? g.value - base.value : null,
      flowPct: base && base.value ? ((g.value - base.value) / base.value) * 100 : null,
      shift: base && baseTotal ? share - (base.value / baseTotal) * 100 : null,
      countDelta: base ? g.count - base.count : null,
    };
  });
}

/** 資金流向橫條：從中線往右是流入、往左是流出，長度對比當日最大流量。 */
function flowBar(flow, maxFlow) {
  if (flow === null || !maxFlow) return '<div class="flow-bar"></div>';
  const width = Math.min(50, (Math.abs(flow) / maxFlow) * 50);
  const side = flow >= 0 ? 'left:50%' : 'right:50%';
  return `<div class="flow-bar"><i class="${trend(flow)}" style="${side};width:${width.toFixed(1)}%"></i></div>`;
}

function sectorRow(g, maxFlow) {
  const flowText = g.flow === null
    ? '<span class="value flat">NEW</span>'
    : `<span class="value ${trend(g.flow)}">${g.flow > 0 ? '+' : ''}${okuText(g.flow)}</span>`;
  const shiftText = g.shift === null
    ? ''
    : ` · <em class="${trend(g.shift)}">${g.shift > 0 ? '+' : ''}${g.shift.toFixed(2)}pp</em>`;
  const countText = g.countDelta ? `${g.countDelta > 0 ? '+' : ''}${g.countDelta} 檔` : '檔';
  const identText = g.gone
    ? `整族退出前 ${TOP} 大${shiftText}`
    : `${okuText(g.value)} · 佔 ${num(g.share)}%${shiftText}`;
  const priceText = g.gone
    ? '已退榜'
    : `${g.flowPct === null ? '新進榜' : signedPct(g.flowPct)}
       · 加權 <em class="${trend(g.chg)}">${signedPct(g.chg, 2)}</em>`;

  const summary = `<div class="rank"><span class="no">${g.count}</span>
        <span class="delta ${trend(g.countDelta)}">${countText}</span></div>
      <div class="ident"><span class="name">${esc(g.name)}</span>
        <span class="code">${identText}</span></div>
      <div class="figures">${flowText}
        <span class="price">${priceText}</span></div>
      ${flowBar(g.flow, maxFlow)}`;

  // 整族退出榜外的沒有當日成分股可以展開，就畫成一般的列
  if (g.gone) return `<div class="row">${summary}</div>`;

  return `<details class="sector">
    <summary class="row">${summary}</summary>
    <div class="sector__body" data-sector="${esc(g.name)}"></div>
  </details>`;
}

/** 目前有效的分類軸。兩種並存，任一邊缺資料就退到另一邊；兩邊都沒有回傳 null。 */
function groupingMode() {
  if (!hasIndustry() && !hasThemes()) return null;
  if (state.grouping === 'theme') return hasThemes() ? 'theme' : 'industry';
  return hasIndustry() ? 'industry' : 'theme';
}

/** 族群頁與流向頁共用的一次計算：當日各族群，以及相對基準日的資金變化。 */
async function collectFlows(mode) {
  const baseDate = dateBack(state.baseline);
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(baseDate)]);
  const topStocks = today.stocks.filter((s) => s.rank <= TOP);
  const baseStocks = base ? base.stocks.filter((s) => s.rank <= TOP) : [];
  const group = mode === 'theme' ? byTheme : bySector;
  const baseGroups = new Map(group(baseStocks).map((g) => [g.name, g]));
  // 題材族群一檔可屬多個族群，拿各族群加總當分母會把重複計算的部分算進去。
  // 分母一律取「榜上成交值總額」，每檔只算一次；官方產業模式下兩者本來就相等。
  const sumValue = (list) => list.reduce((n, s) => n + s.value, 0);
  const totalValue = sumValue(topStocks);
  const baseTotal = sumValue(baseStocks);
  const byCode = new Map(topStocks.map((s) => [s.code, s]));

  const groups = groupFlows(group(topStocks), baseGroups, byCode, totalValue, baseTotal);
  // 基準日在榜、今天整族退出榜外的也是資金流出，不能因為今天榜上沒有就當作沒發生。
  // 「未分類」不算：它從名單裡消失代表今天全部歸類到了，不是有錢流出去。
  const present = new Set(groups.map((g) => g.name));
  for (const b of baseGroups.values()) {
    if (present.has(b.name) || b.name === UNGROUPED_LABEL) continue;
    groups.push({
      name: b.name, count: 0, codes: [], value: 0, share: 0, chg: null, gone: true,
      flow: -b.value, flowPct: -100, shift: -(b.value / baseTotal) * 100, countDelta: -b.count,
    });
  }

  return {
    baseDate, base, topStocks, byCode, totalValue, baseTotal, groups,
    totalFlowPct: baseTotal ? ((totalValue - baseTotal) / baseTotal) * 100 : null,
    marketChg: weightedChange([...byCode.keys()], byCode),
  };
}

/**
 * 展開後那一行「連動美股」的說明。連動不是因果：美股只是同一個訊號比台股早幾個小時
 * 反應，真正的驅動常是報價指數（SCFI、BDI、DXI、合約價）與匯率，這點要講在前面。
 */
function usNote() {
  if (!hasUsLink()) return '';
  const stars = [3, 2, 1].map((s) => `${US_STARS[s]} ${US_MEANS[s]}`).join('；');
  const bench = state.usBench.map((b) => `<b>${esc(b.t)}</b>（${esc(b.n)}）`).join('、');
  return `<br>展開一族會多一行<b>連動美股</b>（<code>data/us_link.json</code>${
    state.usUpdated ? `，維護於 ${esc(state.usUpdated)}` : ''}）：${stars}。
    ${bench ? `大盤層級另看 ${bench}。` : ''}
    美股只是同一個訊號比台股早幾個小時反應，真正的驅動常是報價與匯率——這是觀察的起點，不是訊號。
    星等是人工標的；想看實際算出來的相關性百分比與美股漲跌幅，去
    <a class="accent" href="us.html">美股 × 台股連動</a>。`;
}

/** 兩頁共用的說明文字：分類軸的來源與名單缺口。 */
function groupingNote(mode, topCount, ungrouped) {
  const coverage = ungrouped
    ? `今日榜上 ${topCount} 檔中還有 ${ungrouped} 檔沒歸類。`
    : `今日榜上 ${topCount} 檔都已歸類。`;
  return mode === 'theme'
    ? `題材族群是供應鏈視角，熱門股人工歸類、其餘依細產業自動補進（<code>data/themes.json</code>${state.themesUpdated ? `，維護於 ${esc(state.themesUpdated)}` : ''}），
       一檔可以同時屬於多個族群，所以各族群佔比加總會超過 100%。${coverage}`
    : '產業別採證交所的官方分類，跟著上市櫃公司基本資料自動更新，不會漏掉任何一檔；'
      + '但它與市場口中的題材族群對不起來時，切到「題材族群」看。分類取自最新一次抓取的結果，並回頭套用到歷史日期。';
}

/**
 * 族群頁的一句話。金額增減會被大盤整體的縮放帶著走，所以「錢從哪一族轉到哪一族」
 * 一律用抽掉縮放的佔比位移（pp）來挑，金額只是拿來標出規模。
 */
function sectorSay(mode, baseDate, totalFlowPct, marketChg, inflow, outflow, groups, totalValue) {
  const axis = mode === 'theme' ? '題材族群' : '官方產業';
  const real = groups.filter((g) => g.name !== UNGROUPED_LABEL);
  const shifted = real.filter((g) => g.shift !== null).slice().sort((a, b) => b.shift - a.shift);
  const sub = `榜上資金總量 · ${state.date}${baseDate ? ` vs ${baseDate}` : ''}`;
  const stats = [
    { b: okuText(totalValue), span: `前 ${TOP} 大成交值`, cls: 'sm' },
    { b: signedPct(totalFlowPct), span: '整體增減', cls: `sm ${trend(totalFlowPct)}` },
    { b: signedPct(marketChg, 2), span: '成交值加權漲跌', cls: `sm ${trend(marketChg)}` },
    { b: pair(inflow, outflow), span: '流入 / 流出族群', cls: 'sm' },
  ];
  const note = `整體增減是大盤的縮放，會讓所有族群一起變大或變小。
    要看「錢從哪一族轉到哪一族」，用抽掉大盤縮放的<b>佔比位移（pp）</b>。`;

  if (!baseDate || shifted.length < 2) {
    const biggest = real.reduce((a, b) => (b.value > a.value ? b : a), real[0]);
    return takeaway(`${state.date} 沒有可以比較的基準日，只看得出當下的分佈：榜上前 ${TOP} 大共
      ${okuText(totalValue)}，最大的一族是 <b>${esc(biggest.name)}</b>（${okuText(biggest.value)}、
      佔 ${num(biggest.share)}%）。`, sub, stats, note);
  }
  // 金額與位移各自照自己的正負上色，不共用一個顏色：大盤整體縮量的日子裡，
  // 一族可以是金額變少、佔比卻反而升高，兩個數字的方向本來就會不一樣。
  const figs = (g) => `（${tint(g.flow, `${g.flow > 0 ? '+' : ''}${okuText(g.flow)}`)}、位移
    ${tint(g.shift, `${g.shift > 0 ? '+' : ''}${g.shift.toFixed(2)}pp`)}）`;
  // 族群名跟著位移上色——這兩族是用位移挑出來的，顏色要對得上挑的那個標準
  const who = (g) => tint(g.shift, `<b>${esc(g.name)}</b>`);
  const inTop = shifted[0];
  const outTop = shifted[shifted.length - 1];
  return takeaway(
    `對比 ${baseDate}，榜上整體 ${tint(totalFlowPct, signedPct(totalFlowPct))}、成交值加權
     ${tint(marketChg, signedPct(marketChg, 2))}，${axis}裡 ${tint(1, `${inflow} 族流入`)}、
     ${tint(-1, `${outflow} 族流出`)}；抽掉大盤縮放之後，錢最明顯往 ${who(inTop)} 集中
     ${figs(inTop)}，從 ${who(outTop)} 撤出 ${figs(outTop)}。`,
    sub, stats, note);
}

async function renderSector(view) {
  const mode = groupingMode();
  if (!mode) {
    view.innerHTML = '<p class="hint">沒有分類資料，請先執行 scripts/fetch_industry.py。</p>';
    return;
  }

  const { baseDate, base, topStocks, byCode, totalValue, groups, totalFlowPct, marketChg }
    = await collectFlows(mode);

  const sorters = {
    flow: (a, b) => (b.flow ?? -Infinity) - (a.flow ?? -Infinity),
    shift: (a, b) => (b.shift ?? -Infinity) - (a.shift ?? -Infinity),
    value: (a, b) => b.value - a.value,
  };
  groups.sort((a, b) => {
    // 未分類是名單的缺口，不是族群，不管怎麼排都固定在最後
    if (a.name === UNGROUPED_LABEL) return 1;
    if (b.name === UNGROUPED_LABEL) return -1;
    return sorters[state.sectorSort](a, b);
  });
  const maxFlow = Math.max(...groups.map((g) => Math.abs(g.flow || 0)));

  const inflow = groups.filter((g) => g.flow > 0).length;
  const outflow = groups.filter((g) => g.flow < 0).length;

  // 名單的缺口要講出來，不然「未分類」看起來只是一個普通族群
  const ungrouped = groups.find((g) => g.name === UNGROUPED_LABEL)?.count || 0;
  // 連動美股只有族群頁講得到（要展開一族才看得到那一行），流向頁沒有可以展開的列
  const note = groupingNote(mode, topStocks.length, ungrouped) + (mode === 'theme' ? usNote() : '');

  view.innerHTML = `
    <div class="controls">
      ${hasIndustry() && hasThemes() ? pills('grouping', GROUPINGS, mode) : ''}
      ${pills('baseline', BASELINES, state.baseline)}
    </div>
    ${sectorSay(mode, baseDate, totalFlowPct, marketChg, inflow, outflow, groups, totalValue)}
    <div class="controls">${pills('sectorsort', SECTOR_SORTS, state.sectorSort)}</div>
    <section class="card">
      <h2>${mode === 'theme' ? '題材族群' : '官方產業'}
        <small>${groups.filter((g) => !g.gone).length} 族群在榜${baseDate ? ` · 資金流向 vs ${baseDate}` : ''}</small></h2>
      ${groups.map((g) => sectorRow(g, maxFlow)).join('')}
      <p class="note">紅條向右是資金流入、綠條向左是流出，長度對比當日最大流量。
        成交值是買賣雙邊的總量、本身沒有方向，「加權」是成交值加權的漲跌幅，
        看的是這些錢把價格推上去還是砍下來。點一列可以展開該族群當日在榜的個股。${note}</p>
    </section>`;

  // 展開時才填內容，200 檔一次全渲染沒必要
  const baseRanks = rankMap(base);
  const found = new Map(groups.map((g) => [g.name, g]));
  const rowsOf = (codes) => stockList(codes
    .slice()
    .sort((a, b) => byCode.get(a).rank - byCode.get(b).rank)
    .map((c) => ({ s: byCode.get(c), base: baseRanks.get(c) })));
  const bodyOf = (name) => {
    const g = found.get(name);
    if (!g) return '';
    // 連動美股只掛在題材族群上：官方產業（「電子零組件業」）的顆粒度對不到任何一段供應鏈
    const top = mode === 'theme' ? usLinkOf(name) : [];
    const head = usLine(top, usWhyOf(name));
    const subLine = (sub) => {
      const us = mode === 'theme' ? usLinkOf(name, sub.name) : [];
      return usLine(sameUs(us, top) ? [] : us);
    };
    if (!g.subs) return head + rowsOf(g.codes);
    if (g.subs.length < 2) return head + rowsOf(g.subs[0].codes);
    return head + g.subs.map((sub) =>
      `<p class="subhead">${esc(sub.name)}
        <small>${sub.codes.length} 檔 · ${fmtValue(sub.value)}</small></p>
       ${subLine(sub)}${rowsOf(sub.codes)}`).join('');
  };
  view.querySelectorAll('details.sector').forEach((el) => {
    el.addEventListener('toggle', () => {
      const box = $('.sector__body', el);
      if (el.open && !box.innerHTML) box.innerHTML = bodyOf(box.dataset.sector);
    });
  });
}

// --------------------------------------------------------------------------
// 分頁七：流向（把資金流向畫成圖）
//
// 族群頁是一張表，適合查數字；這一頁是兩張圖，適合一眼看出形狀：
//   資金地圖   面積＝今日成交值、顏色＝相對基準日的增減 → 錢在哪裡、往哪個方向動
//   量價四象限 橫軸＝成交值增減、縱軸＝加權漲跌       → 這些錢是買上去還是砍下來
// 兩張都用純 DOM／SVG 畫，不依賴圖表元件：離線時也要看得到。
// --------------------------------------------------------------------------

/** squarified treemap（Bruls et al.）：回傳每塊的 x/y/w/h，單位與傳入的矩形相同。 */
function squarify(items, rect, out = []) {
  if (!items.length || rect.w <= 0 || rect.h <= 0) return out;
  const total = items.reduce((n, it) => n + it.value, 0);
  if (total <= 0) return out;

  const scale = (rect.w * rect.h) / total;
  const side = Math.min(rect.w, rect.h);
  // 一列裡最方正的那組長寬比；越接近 1 越好看
  const worst = (areas) => {
    const s = areas.reduce((a, b) => a + b, 0);
    return Math.max((side * side * Math.max(...areas)) / (s * s),
      (s * s) / (side * side * Math.min(...areas)));
  };

  const row = [];
  let best = Infinity;
  for (const it of items) {
    const ratio = worst([...row, it].map((r) => r.value * scale));
    if (row.length && ratio > best) break;      // 再加一塊只會更扁，這一列就到這裡
    row.push(it);
    best = ratio;
  }

  const rowArea = row.reduce((n, it) => n + it.value, 0) * scale;
  const rest = items.slice(row.length);
  if (rect.w >= rect.h) {                        // 短邊是高 -> 這一列直排在左側
    const w = Math.min(rect.w, rowArea / rect.h);
    let y = rect.y;
    for (const it of row) {
      const h = (it.value * scale) / w;
      out.push({ ...it, x: rect.x, y, w, h });
      y += h;
    }
    return squarify(rest, { x: rect.x + w, y: rect.y, w: rect.w - w, h: rect.h }, out);
  }
  const h = Math.min(rect.h, rowArea / rect.w);   // 短邊是寬 -> 這一列橫排在上方
  let x = rect.x;
  for (const it of row) {
    const w = (it.value * scale) / h;
    out.push({ ...it, x, y: rect.y, w, h });
    x += w;
  }
  return squarify(rest, { x: rect.x, y: rect.y + h, w: rect.w, h: rect.h - h }, out);
}

// 地圖以百分比定位，實際像素依螢幕而定。用手機寬度（約 360px × 這個比例）估一下
/**
 * 資金地圖。面積是今日成交值，顏色深淺是相對基準日的增減幅度。
 * 用增減「幅度」而不是「金額」上色：小族群翻倍也該看得出來，
 * 不然顏色會被半導體那種量體整片洗掉。
 *
 * 這裡只給一個空盒子，實際的塊要等量到盒子的長寬才畫得出來（paintTreemap）。
 */
function treemap(groups) {
  if (!groups.some((g) => g.value > 0)) return '<p class="hint">這一天沒有資料。</p>';
  return '<div class="treemap"></div>';
}

/**
 * 把塊畫進盒子裡。
 *
 * squarify 一定要在盒子「真實的長寬」裡算，不能在 100×100 的百分比空間裡算完再拉開：
 * 正方形裡排得漂漂亮亮的一組方塊，拉成 3:1 之後每一塊都會跟著橫向拉長三倍。
 * 手機的地圖接近正方形所以看不出來，桌機滿版就整片扁掉了——這是實際踩過的坑。
 * 算完再換算成百分比，之後盒子微幅縮放才不需要重畫。
 */
function paintTreemap(box, groups, w, h) {
  const items = groups.filter((g) => g.value > 0).sort((a, b) => b.value - a.value);
  const tiles = squarify(items, { x: 0, y: 0, w, h });
  box.innerHTML = tiles.map((t) => {
    const cls = t.flow === null ? 'flat' : trend(t.flow);
    // 增減幅度對到 0.12～0.68 的底色濃度；60% 以上一律最濃
    const ink = t.flowPct === null ? 0.1 : 0.12 + Math.min(1, Math.abs(t.flowPct) / 60) * 0.56;
    const amount = t.flow === null ? 'NEW' : `${t.flow > 0 ? '+' : ''}${okuText(t.flow)}`;
    const pc = (v, all) => `${((v / all) * 100).toFixed(3)}%`;
    return `<div class="tile ${cls}" style="left:${pc(t.x, w)};top:${pc(t.y, h)};
        width:${pc(t.w, w)};height:${pc(t.h, h)};--ink:${ink.toFixed(2)}"
        title="${esc(t.name)}｜${okuText(t.value)}｜${amount}">
      <b>${esc(t.name)}</b><span>${amount}</span>
    </div>`;
  }).join('');
  fitTiles(box);
}

/**
 * 塊太小就把字收起來，只留 title 的提示。
 *
 * 塊是用百分比定位的，但「放不放得下字」是絕對尺寸的問題，所以一定要等畫出來
 * 以後量真實的 px——照假設的螢幕寬度去估的話，寬螢幕上明明放得下的格子也會被
 * 判成放不下（本來就是這樣寫壞的）。量完只加 class，不重排版面。
 */
function fitTiles(root) {
  root.querySelectorAll('.tile').forEach((el) => {
    const { width, height } = el.getBoundingClientRect();
    const name = el.querySelector('b');
    const num = el.querySelector('span');

    // 名字被切成「軍工 · 航太…」還讀得懂，金額被切成「+120…」卻會被誤讀成別的數字，
    // 所以金額只有在最小字級也塞得下時才顯示，塞不下就整個不出現。
    const numEm = emWidth(num.textContent);
    const numSize = Math.min(NAME_MAX - 2, Math.floor((width - TILE_PAD) / numEm), Math.floor(height / 3.4));
    const showNum = numSize >= 9;
    el.classList.toggle('no-num', !showNum);

    const fit = fitName(width, height, emWidth(name.textContent), showNum);
    el.classList.toggle('no-text', fit.size < NAME_MIN);
    el.style.setProperty('--name-size', `${fit.size}px`);
    el.style.setProperty('--lines', fit.lines);
    el.style.setProperty('--num-size', `${Math.max(9, numSize)}px`);
  });
}

const TILE_PAD = 12;      // .tile 的左右內距 5px 加上外框 1px，兩邊共 12px
const NAME_MAX = 13;      // 再大就跟卡片標題搶戲了
const NAME_MIN = 8;       // 比這小就不如不顯示，讓 title 去講

/**
 * 粗估一串字佔幾個「字寬」。中日韓字元算一個，英數與半形符號約 0.55 個——
 * 「-244 億」全照中文字寬算會比實際寬一倍，窄格子上的金額就會被誤判成放不下。
 */
function emWidth(text) {
  let em = 0;
  for (const ch of text) em += /[　-〿㐀-鿿＀-￯]/.test(ch) ? 1 : 0.55;
  return em || 1;
}

/**
 * 找塞得下的最大字級，以及那個字級需要折幾行。
 *
 * 同一個名字折一行、兩行、三行，能用的字級差很多，哪一種最好完全看塊的形狀：
 * 「文化創意業」在 43x38 的塊裡擠一行只能用 9px 還會被切，折兩行可以用 10px；
 * 「電器電纜」在 25x47 這種高瘦的塊裡，一個字一行直著排反而讀得到。
 *
 * 由大到小試，行數一定要用「一行塞得下幾個字」回推——直接拿寬度除以字數會算出
 * 小數個字，然後 CSS 實際折出來的行數比算的多，多出來的那行就被 line-clamp 切掉。
 */
function fitName(width, height, em, showNum) {
  const usableW = width - TILE_PAD;
  const usableH = height - (showNum ? 13 : 0) - 4;      // 扣掉金額那行與上下內距
  for (let size = NAME_MAX; size >= NAME_MIN; size--) {
    const perLine = Math.floor(usableW / size);         // 一行放得下幾個字
    if (perLine < 1) continue;
    const lines = Math.ceil(em / perLine);
    if (lines <= 4 && lines * size * 1.2 <= usableH) return { size, lines };
  }
  return { size: NAME_MIN - 1, lines: 1 };              // 連最小字級都塞不下
}

/**
 * 盯著兩張圖的盒子，尺寸一變就照新的長寬重畫。
 *
 * 地圖的排版、四象限的字級與泡泡都是拿盒子的真實長寬算出來的，所以不能只在
 * 第一次畫的時候算：手機轉向、視窗拉寬、側邊欄收合都會換一個長寬比，得整張重畫。
 * 用 ResizeObserver 而不是 window 的 resize，因為盒子變大變小不一定是視窗造成的，
 * 而且 observe() 一掛上就會先送一次。
 */
let chartObserver = null;

function watchFlowCharts(view, groups) {
  if (chartObserver) chartObserver.disconnect();     // 上一次 render 的觀察對象已經不在了
  const charts = [
    [$('.treemap', view), (box, w, h) => paintTreemap(box, groups, w, h)],
    [$('.quad-box', view), (box, w, h) => {
      const svg = quadrant(groups, w, h);
      // 畫不出來時只剩一行提示，這時候別讓盒子還撐著半個螢幕高的空白
      box.classList.toggle('empty', svg[0] !== '<' || svg[1] !== 's');
      box.innerHTML = svg;
    }],
  ].filter(([box]) => box);
  if (!charts.length) return;

  const last = new Map();
  const paint = () => charts.forEach(([box, draw]) => {
    const { width, height } = box.getBoundingClientRect();
    const size = `${Math.round(width)}x${Math.round(height)}`;
    if (!width || !height || size === last.get(box)) return;   // 沒變就不重畫，也擋掉自己觸發自己
    last.set(box, size);
    draw(box, width, height);
  });

  // 尺寸有時候會分兩步到位（媒體查詢換了長寬比、手機轉向的中間狀態），
  // 只認第一次量到的就會定在中間那個尺寸上。下一幀再確認一次，沒變就是空操作。
  const settle = () => {
    paint();
    if (window.requestAnimationFrame) requestAnimationFrame(paint);
  };

  // 先自己畫一次：背景分頁不會跑 ResizeObserver（連 rAF 都不跑），
  // 但 getBoundingClientRect() 照樣算得出來，切回來時才不會是一片空白。
  settle();
  if (!window.ResizeObserver) return;
  chartObserver = new ResizeObserver(settle);
  charts.forEach(([box]) => chartObserver.observe(box));
}

/*
 * 四象限的畫布就是盒子的真實像素，1 單位＝1px：字級寫 11 畫出來就是 11px。
 *
 * 原本是固定 360×300 的 viewBox 交給 CSS 等比拉大，桌機上字、泡泡、瞄準框
 * 會一起脹成 1.7 倍，所以只好限寬 620px 擺在正中間，右邊一整片螢幕空著。
 * 改成 1:1 之後，多出來的寬度全變成散開的空間：泡泡不再擠成一坨，
 * 標得出名字的族群也跟著變多——那正是這張圖最想給的東西。
 */
const QUAD_BASE = { w: 360, h: 300 };   // 手機的基準畫布，字級與泡泡都以它當 1 倍
const NAMED_ALWAYS = 6;   // 前幾大的族群一定要有名字，就算得把字壓在泡泡上

/**
 * 畫布多大，字、留白、泡泡就該多大——但三者放大的速度不一樣。
 *
 * 字幾乎不動（10→14 就到頂，桌機的字再大會變成海報），留白跟著字走
 * （它存在的理由就是放得下刻度），泡泡照面積開根號放大：泡泡是用面積在講話，
 * 畫布大了還維持手機的尺寸，滿版的桌機看起來會像沒有資料。
 */
function quadGeom(w, h) {
  // 用面積開根號當「畫布有多大」，不能用寬或高：桌機的圖又寬又扁，
  // 拿高度算會判成小畫布，拿寬度算又會在 800px 的平板上就直接頂到最大。
  const side = Math.sqrt(w * h) / Math.sqrt(QUAD_BASE.w * QUAD_BASE.h);
  const name = Math.min(14, Math.max(10, Math.round(10 + (side - 1) * 2)));   // 每大半個手機加 1px
  const small = Math.round(name * 0.85 * 10) / 10;
  return {
    w, h, name, small,
    u: name / 10,                       // 瞄準框、箭頭、間距這類裝飾尺寸的縮放
    dot: Math.min(2.4, Math.max(1, side)),
    l: Math.round(small * 3.6),         // 左邊留給縱軸刻度
    r: Math.round(small * 1.7),
    t: Math.round(small * 1.7),
    b: Math.round(small * 3.5),         // 底下兩行：橫軸刻度與軸名
  };
}

/**
 * 座標軸上限。取第 85 百分位而不是最大值：一兩檔冷門族群成交值翻三倍是常有的事，
 * 拿它當上限會把其餘二十幾族全擠在中間一坨。超出範圍的點貼在邊緣，數字仍在 tooltip 裡。
 * 另給一個下限，免得沒什麼波動的日子被放大成雜訊。
 */
function axisMax(values, floor) {
  const sorted = values.map((v) => Math.abs(v)).sort((a, b) => a - b);
  const p85 = sorted[Math.min(sorted.length - 1, Math.floor(0.85 * sorted.length))];
  return Math.max(floor, p85) * 1.15;
}

/**
 * 一段文字實際佔掉的方框。y 是 baseline，字往上長，往下只留一點給標點的收尾；
 * 兩側各留 1px，免得兩個標籤剛好切齊時看起來黏在一起。
 */
function labelBox(x, y, text, anchor, size) {
  const w = emWidth(text) * size;
  const left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
  return { x1: left - 1, x2: left + w + 1, y1: y - size * 0.8, y2: y + size * 0.25 };
}

/**
 * 量價四象限。橫軸是成交值增減（量），縱軸是成交值加權漲跌（價），
 * 泡泡大小是成交值，顏色是佔比位移——四個維度都是同一天的同一批數字。
 * w、h 是盒子量出來的真實像素，由 watchFlowCharts() 餵進來。
 */
function quadrant(groups, w, h) {
  const pts = groups.filter((g) => g.flowPct !== null && g.chg !== null && g.value > 0);
  if (pts.length < 2) return '<p class="hint">可比較的族群太少，畫不出四象限。</p>';

  const Q = quadGeom(w, h);
  const maxX = axisMax(pts.map((p) => p.flowPct), 25);
  const maxY = axisMax(pts.map((p) => p.chg), 2);
  const maxV = Math.max(...pts.map((p) => p.value));
  const innerW = Q.w - Q.l - Q.r;
  const innerH = Q.h - Q.t - Q.b;
  const clamp = (v, max) => Math.max(-1, Math.min(1, v / max)) * 0.9;   // 0.9：貼邊的泡泡不要被切一半
  const px = (v) => Q.l + ((clamp(v, maxX) + 1) / 2) * innerW;
  const py = (v) => Q.t + ((1 - clamp(v, maxY)) / 2) * innerH;
  const cx = px(0);
  const cy = py(0);

  // 四角的字往內縮，把最外圈讓給瞄準框
  const inset = 16 * Q.u;
  const corners = [
    { x: Q.w - Q.r - inset, y: Q.t + Q.small * 1.65, anchor: 'end', text: '量增價漲 · 資金進駐' },
    { x: Q.l + inset, y: Q.t + Q.small * 1.65, anchor: 'start', text: '量縮價漲 · 惜售' },
    { x: Q.w - Q.r - inset, y: Q.h - Q.b - Q.small, anchor: 'end', text: '量增價跌 · 出貨' },
    { x: Q.l + inset, y: Q.h - Q.b - Q.small, anchor: 'start', text: '量縮價跌 · 棄守' },
  ];

  const marks = pts.slice().sort((a, b) => b.value - a.value).map((p) => ({
    p, x: px(p.flowPct), y: py(p.chg), r: (3 + Math.sqrt(p.value / maxV) * 13) * Q.dot,
  }));

  /**
   * 標名字。不限幾個，塞得下就標——原本只標前六大，右半邊一整片空地就這樣空著，
   * 而離群的小族群正是最想知道名字的那種。上、下、右、左四個位置依序試，
   * 條件是不壓到別人的字、不壓到任何泡泡，四個都不行就不標：名字疊在一起等於兩個都讀不到。
   * 例外是前 NAMED_ALWAYS 大的族群，它們擠在一坨裡永遠找不到乾淨的位置，
   * 但少了名字整張圖就沒有錨點，所以放寬成「只要不壓到別人的字」，靠字的白邊讀出來。
   */
  const placed = corners.map((c) => labelBox(c.x, c.y, c.text, c.anchor, Q.small));
  const clearOfText = (box) => box.x1 >= Q.l + 2 && box.x2 <= Q.w - Q.r - 2
    && box.y1 >= Q.t + 2 && box.y2 <= Q.h - Q.b - 2
    && !placed.some((q) => box.x1 < q.x2 && box.x2 > q.x1 && box.y1 < q.y2 && box.y2 > q.y1);
  const clearOfDots = (box) => !marks.some((m) => {
    const nx = Math.max(box.x1, Math.min(m.x, box.x2));     // 矩形上離圓心最近的點
    const ny = Math.max(box.y1, Math.min(m.y, box.y2));
    return (nx - m.x) ** 2 + (ny - m.y) ** 2 < m.r * m.r;
  });

  const nameOf = (m, i) => {
    const gap = m.r + 4 * Q.u;
    const candidates = [
      { x: m.x, y: m.y - gap, anchor: 'middle' },
      { x: m.x, y: m.y + gap + Q.name * 0.8, anchor: 'middle' },
      { x: m.x + gap, y: m.y + Q.name * 0.35, anchor: 'start' },
      { x: m.x - gap, y: m.y + Q.name * 0.35, anchor: 'end' },
    ];
    const boxes = candidates.map((c) => ({ c, box: labelBox(c.x, c.y, m.p.name, c.anchor, Q.name) }));
    const pick = boxes.find((b) => clearOfText(b.box) && clearOfDots(b.box))
      || (i < NAMED_ALWAYS ? boxes.find((b) => clearOfText(b.box)) : null);
    if (!pick) return '';
    placed.push(pick.box);
    return `<text class="q-name" x="${pick.c.x.toFixed(1)}" y="${pick.c.y.toFixed(1)}"
           text-anchor="${pick.c.anchor}">${esc(m.p.name)}</text>`;
  };

  /*
   * 一顆泡泡畫三層：主體、外面一圈虛線瞄準環、中心一個實心點。
   * 環與點只給大顆的——小泡泡本來就只有幾個 px，再加東西就變成一團髒點。
   * 中心點還有個實用的好處：一堆泡泡疊在一起時，圓心在哪一眼看得出來。
   */
  const dots = marks.map((m, i) => {
    const p = m.p;
    const cls = p.shift === null ? 'flat' : trend(p.shift);
    const shiftText = p.shift === null ? '—' : `${p.shift > 0 ? '+' : ''}${p.shift.toFixed(2)}pp`;
    const c = `cx="${m.x.toFixed(1)}" cy="${m.y.toFixed(1)}"`;
    const ring = m.r >= 7 * Q.dot ? `<circle class="q-ring" ${c} r="${(m.r + 2.8 * Q.u).toFixed(1)}"/>` : '';
    const pip = m.r >= 6 * Q.dot ? `<circle class="q-pip" ${c} r="${(1.15 * Q.u).toFixed(2)}"/>` : '';
    return `<g class="q-dot ${cls}" style="--d:${(i * 26).toFixed(0)}ms">`
      + `<title>${esc(p.name)}｜成交值 ${signedPct(p.flowPct)}｜`
      + `加權 ${signedPct(p.chg, 2)}｜佔比 ${shiftText}</title>`
      + `${ring}<circle class="q-body" ${c} r="${m.r.toFixed(1)}"/>${pip}${nameOf(m, i)}</g>`;
  }).join('');

  // 網格切八等分，正中間那條剛好落在零軸上，所以格線本身就是「離零多遠」的刻度。
  const gx = innerW / 8;
  const gy = innerH / 8;

  // 四角的瞄準框。往內縮避開圓角，兩支腳各 9px（跟著畫布縮放），指向框內。
  const arm = 9 * Q.u;
  const bracket = (x, y, sx, sy) => `<path class="q-hud" d="M${(x + sx * arm).toFixed(1)} ${y.toFixed(1)}`
    + ` H${x.toFixed(1)} V${(y + sy * arm).toFixed(1)}"/>`;
  const bx0 = Q.l + 4 * Q.u;
  const bx1 = Q.w - Q.r - 4 * Q.u;
  const by0 = Q.t + 4 * Q.u;
  const by1 = Q.h - Q.b - 4 * Q.u;
  const ah = 2.6 * Q.u;         // 箭頭的半高，也是原點圈的半徑

  // 兩個角落的暈色：右上是資金進駐、左下是棄守，讓人不必讀完角落的字也知道哪邊是哪邊。
  // 淡到只剩暗示的程度——泡泡的紅綠是另一件事（佔比位移），不能讓底色搶了它的話。
  return `<svg class="quad" viewBox="0 0 ${Q.w.toFixed(1)} ${Q.h.toFixed(1)}"
    style="--q-fs:${Q.name}px;--q-fs-s:${Q.small}px" role="img" aria-label="量價四象限散佈圖">
    <defs>
      <clipPath id="q-clip"><rect x="${Q.l}" y="${Q.t}" width="${innerW}" height="${innerH}" rx="8"/></clipPath>
      <linearGradient id="q-panel" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" class="q-panel-a"/><stop offset="1" class="q-panel-b"/>
      </linearGradient>
      <pattern id="q-mesh" x="${Q.l}" y="${Q.t}" width="${gx.toFixed(2)}" height="${gy.toFixed(2)}"
               patternUnits="userSpaceOnUse">
        <path class="q-mesh-line" d="M${gx.toFixed(2)} 0 H0 V${gy.toFixed(2)}"/>
      </pattern>
      <radialGradient id="q-zone-up" cx="1" cy="0" r="1">
        <stop offset="0" class="q-stop-up"/><stop offset="1" class="q-stop-up q-stop-out"/>
      </radialGradient>
      <radialGradient id="q-zone-down" cx="0" cy="1" r="1">
        <stop offset="0" class="q-stop-down"/><stop offset="1" class="q-stop-down q-stop-out"/>
      </radialGradient>
    </defs>
    <rect class="q-plot" x="${Q.l}" y="${Q.t}" width="${innerW}" height="${innerH}" rx="8"
          fill="url(#q-panel)"/>
    <g clip-path="url(#q-clip)">
      <rect x="${Q.l}" y="${Q.t}" width="${innerW}" height="${innerH}" fill="url(#q-mesh)"/>
      <rect class="q-zone up" x="${cx}" y="${Q.t}" width="${Q.w - Q.r - cx}" height="${cy - Q.t}"/>
      <rect class="q-zone down" x="${Q.l}" y="${cy}" width="${cx - Q.l}" height="${Q.h - Q.b - cy}"/>
    </g>
    ${bracket(bx0, by0, 1, 1)}${bracket(bx1, by0, -1, 1)}
    ${bracket(bx0, by1, 1, -1)}${bracket(bx1, by1, -1, -1)}
    ${corners.map((c) => `<text class="q-corner" x="${c.x.toFixed(1)}" y="${c.y.toFixed(1)}" text-anchor="${c.anchor}">${c.text}</text>`).join('')}
    <line class="q-axis" x1="${Q.l}" y1="${cy}" x2="${Q.w - Q.r}" y2="${cy}"/>
    <line class="q-axis" x1="${cx}" y1="${Q.t}" x2="${cx}" y2="${Q.h - Q.b}"/>
    <path class="q-arrow" d="M${Q.w - Q.r - ah * 1.7} ${cy - ah} L${Q.w - Q.r} ${cy} L${Q.w - Q.r - ah * 1.7} ${cy + ah} Z"/>
    <path class="q-arrow" d="M${cx - ah} ${Q.t + ah * 1.7} L${cx} ${Q.t} L${cx + ah} ${Q.t + ah * 1.7} Z"/>
    <circle class="q-origin" cx="${cx}" cy="${cy}" r="${ah.toFixed(1)}"/>
    ${dots}
    <text class="q-tick" x="${Q.l - Q.small * 0.5}" y="${cy + Q.small * 0.35}" text-anchor="end">0</text>
    <text class="q-tick" x="${Q.w - Q.r}" y="${Q.h - Q.b + Q.small * 1.4}" text-anchor="end">成交值 +${maxX.toFixed(0)}%</text>
    <text class="q-tick" x="${Q.l}" y="${Q.h - Q.b + Q.small * 1.4}" text-anchor="start">−${maxX.toFixed(0)}%</text>
    <text class="q-tick" x="${Q.l - Q.small * 0.5}" y="${Q.t + Q.small}" text-anchor="end">+${maxY.toFixed(1)}%</text>
    <text class="q-tick" x="${Q.l - Q.small * 0.5}" y="${Q.h - Q.b}" text-anchor="end">−${maxY.toFixed(1)}%</text>
    <text class="q-tick q-axis-title" x="${Q.w / 2}" y="${Q.h - Q.small * 0.45}" text-anchor="middle">橫軸：成交值增減　縱軸：成交值加權漲跌</text>
  </svg>`;
}

/** 這一族落在量價四象限的哪一角：成交值增減看橫軸、加權漲跌看縱軸。 */
function quadText(g) {
  if (g.flowPct === null || g.chg === null) return '';
  return `${g.flowPct >= 0 ? '量增' : '量縮'}${g.chg >= 0 ? '價漲' : '價跌'}`;
}

/**
 * 流向頁的一句話。兩張圖各講一半——地圖講錢在哪裡、四象限講這些錢是買上去還是
 * 砍下來——這一句的工作就是把兩半接起來：最大的一族是誰，動得最多的那兩族
 * 各自落在哪一個象限。
 */
function flowSay(groups, top, bottom, totalFlowPct, marketChg, baseDate) {
  const real = groups.filter((g) => g.name !== UNGROUPED_LABEL && g.value > 0);
  const biggest = real.length ? real.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  const corner = (g) => (quadText(g) ? `（${quadText(g)}）` : '');
  const stats = [
    { b: signedPct(totalFlowPct), span: '榜上整體增減', cls: `sm ${trend(totalFlowPct)}` },
    { b: signedPct(marketChg, 2), span: '成交值加權漲跌', cls: `sm ${trend(marketChg)}` },
    { b: esc(top.name), cls: `sm ${trend(top.flow)}`,
      span: `${top.flow > 0 ? '流入最多 +' : '減少最少 '}${okuText(top.flow)}` },
    { b: esc(bottom.name), cls: `sm ${trend(bottom.flow)}`,
      span: `${bottom.flow < 0 ? '流出最多 ' : '增加最少 +'}${okuText(bottom.flow)}` },
  ];
  return takeaway(
    `對比 ${baseDate}，榜上整體 ${tint(totalFlowPct, signedPct(totalFlowPct))}、
     成交值加權 ${tint(marketChg, signedPct(marketChg, 2))}；${biggest
      ? `地圖上最大的一族是 <b>${esc(biggest.name)}</b>，一族就佔榜上 ${num(biggest.share)}%；` : ''}
     ${top.flow > 0 ? '資金流入最多的' : '資金減少最少的'}是 <b>${esc(top.name)}</b>${corner(top)}，
     ${bottom.flow < 0 ? '流出最多的' : '增加最少的'}是 <b>${esc(bottom.name)}</b>${corner(bottom)}。`,
    `${state.date} 前 ${TOP} 大`, stats);
}

async function renderFlow(view) {
  const mode = groupingMode();
  if (!mode) {
    view.innerHTML = '<p class="hint">沒有分類資料，請先執行 scripts/fetch_industry.py。</p>';
    return;
  }

  const { baseDate, topStocks, totalValue, groups, totalFlowPct, marketChg }
    = await collectFlows(mode);
  if (!baseDate) {
    view.innerHTML = '<p class="hint">這是最早的一天，沒有可以比較的基準日。</p>';
    return;
  }

  // 只有比得出增減的才排得出「流入／流出最多」；新進榜的沒有基準，不參與
  const ranked = groups.filter((g) => g.flow !== null).sort((a, b) => b.flow - a.flow);
  const top = ranked[0];
  const bottom = ranked[ranked.length - 1];
  const gone = groups.filter((g) => g.gone);
  const fresh = groups.filter((g) => g.flow === null);
  const ungrouped = groups.find((g) => g.name === UNGROUPED_LABEL)?.count || 0;

  view.innerHTML = `
    <div class="controls">
      ${hasIndustry() && hasThemes() ? pills('grouping', GROUPINGS, mode) : ''}
      ${pills('baseline', BASELINES, state.baseline)}
    </div>
    ${flowSay(groups, top, bottom, totalFlowPct, marketChg, baseDate)}
    <section class="card">
      <h2>資金地圖 <small>${state.date} vs ${baseDate} · 面積＝成交值，顏色＝資金增減</small></h2>
      <div class="map-box">${treemap(groups)}</div>
      <p class="note">整體 ${signedPct(totalFlowPct)}（${okuText(totalValue)}）。
        紅＝資金流入、綠＝流出，顏色越濃代表增減幅度越大——用幅度不用金額上色，
        小族群翻倍才不會被大族群的量體洗掉。整族退出前 ${TOP} 大的族群面積是 0，地圖上看不到，
        ${gone.length ? `今天有 ${gone.map((g) => esc(g.name)).join('、')}。` : '今天沒有。'}
        ${mode === 'theme' ? '題材族群一檔可屬多個族群，重疊的部分兩邊都算，所以地圖總面積會大於榜上總額——比的是彼此的相對大小，不是切分同一塊餅。' : ''}</p>
    </section>
    <section class="card">
      <h2>量價四象限 <small>泡泡大小＝成交值，顏色＝佔比位移</small></h2>
      <div class="map-box"><div class="quad-box"></div></div>
      <p class="note">右邊是量增、上面是價漲。右上角是量價齊揚的資金進駐，右下角是爆量下殺的出貨，
        兩者的成交值都在變大，方向卻相反——這就是為什麼光看成交值不能當成「買盤」。
        泡泡的紅綠是佔榜上比重的位移，紅色代表錢確實往這一族集中。
        座標軸取第 85 百分位當上限，超出範圍的族群貼在邊緣（真實數字在長按／滑過的提示裡）。
        ${fresh.length ? `新進榜的 ${fresh.map((g) => esc(g.name)).join('、')}沒有比較基準，不在圖上。` : ''}</p>
      <p class="note">${groupingNote(mode, topStocks.length, ungrouped)}
        要看每一族的細項與成分股，切到「族群資金」的「表格」。</p>
    </section>
`;

  watchFlowCharts(view, groups);
}

// --------------------------------------------------------------------------
// 分頁：動向（族群法人資金四象限，含回放）
// --------------------------------------------------------------------------
/*
 * 流向頁看的是「成交值」——一買一賣才成交，它沒有方向；這一頁看的是法人買賣超，
 * 有方向，而且拉長到 5 日與 20 日，回答的是「法人這週在加碼哪幾族、從哪幾族撤出」。
 *
 * 資料是 build_sector_flow.py 預先算好的（算法在 scripts/sector_flow.py，回測同一份）：
 * 每一族每一天一個點 [近 5 日淨買賣（億）, 日均差（億/天）, 20 日量（億）]。
 * 日均差＝近 5 日日均 − 近 20 日日均，> 0 就是這週比這個月更積極。
 *
 * 兩軸都是對數式刻度（symlog）：大族一天進出幾百億、小族幾千萬，線性刻度下小族全擠在
 * 原點；取對數又會在零附近炸掉，所以零附近維持線性、離零越遠越壓縮。
 *
 * ⚠️ 回測過，這張圖**不是訊號**（BACKTEST.md 2026-10-15）：同一天加碼 − 減碼的族，
 * 之後 20 日只多 +0.26%，比來回成本還小，2022 空頭歸零；「剛進加碼」反而比較差。
 * 所以畫面上只描述錢往哪裡跑，最下面一定附回測，不寫「加碼＝買」。
 */
const FLOW_WHO = [
  { value: '三大', label: '三大法人' },
  { value: '外資', label: '外資' },
  { value: '投信', label: '投信' },
];
const FLOW_WHO_KEY = 'stocktracker.flowwho';
const FLOW_GROUPS = [
  { value: 'industry', label: '官方產業' },
  { value: 'theme', label: '題材大類' },
  { value: 'sub', label: '題材細項' },
];
const FLOW_GROUP_KEY = 'stocktracker.flowgroup';
// 記的是「藏起來的」而不是「要看的」：之後新開的族群預設就看得到，不必回來勾
const FLOW_HIDE_KEY = 'stocktracker.flowhide';
const FLOW_SPANS = [
  { value: 10, label: '回放 10 日' },
  { value: 20, label: '回放 20 日' },
  { value: 60, label: '回放 60 日' },
];
const FLOW_TRAIL = 3;          // 尾巴拖幾天：再長的話跨過零軸那一段在對數刻度上會拉成一大條
const FLOW_STEP_MS = 520;      // 回放每一天停多久
const FLOW_NAMED = 3;          // 泡泡太小、字塞不進去的，買最多與賣最多各在旁邊標幾族

// 四個象限各一個顏色，樣式表裡的 --qd-* 。class 名跟著象限走，列表、統計格、泡泡共用
const FLOW_QUADS = [
  { q: '加碼', cls: 'qd-add', hint: '在買，而且這週更積極' },
  { q: '買盤收斂', cls: 'qd-ease', hint: '還在買，但力道在收' },
  { q: '賣壓收斂', cls: 'qd-calm', hint: '還在賣，但賣得比較少' },
  { q: '減碼', cls: 'qd-cut', hint: '在賣，而且這週賣更多' },
];
const flowCls = (q) => (FLOW_QUADS.find((x) => x.q === q) || {}).cls || '';

function loadSectorFlow() {
  // 同一個網址每天整份重寫，一律抓最新的
  if (!state.sectorFlow) state.sectorFlow = getJSON(`${DATA}/sector_flow.json`, { cache: 'reload' });
  return state.sectorFlow;
}

function flowQuad(p) {
  if (!p) return '';
  return p[0] > 0 ? (p[1] > 0 ? '加碼' : '買盤收斂') : (p[1] > 0 ? '賣壓收斂' : '減碼');
}

/** 億的金額：10 億以下一位小數，帶正負號。 */
const flowOku = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), Math.abs(v) < 10 ? 1 : 0)}億`;

/** 動向頁的一句話：各象限幾族，這週法人買最多、賣最多的是哪一族。 */
function instiFlowSay(rows, at, who, date) {
  const live = rows.map((g) => ({ g, p: g.pts[who][at] })).filter((x) => x.p);
  if (!live.length) return takeaway('這一天每一族都算不出來（前 20 個交易日的法人資料不齊）。', date);
  const count = (q) => live.filter((x) => flowQuad(x.p) === q).length;
  const buy = live.reduce((a, b) => (b.p[0] > a.p[0] ? b : a));
  const sell = live.reduce((a, b) => (b.p[0] < a.p[0] ? b : a));
  const whoText = FLOW_WHO.find((w) => w.value === who).label;
  const stats = FLOW_QUADS.map((x) => ({ b: count(x.q), span: `${x.q}<br><small>${x.hint}</small>`, cls: x.cls }));
  return takeaway(
    `近 5 個交易日，${whoText}在 ${live.length} 族裡淨買 ${count('加碼') + count('買盤收斂')} 族、
     淨賣 ${count('賣壓收斂') + count('減碼')} 族；買最多的是 <b>${esc(buy.g.name)}</b>
     ${tint(buy.p[0], flowOku(buy.p[0]))}（${flowQuad(buy.p)}），
     賣最多的是 <b>${esc(sell.g.name)}</b> ${tint(sell.p[0], flowOku(sell.p[0]))}（${flowQuad(sell.p)}）。`,
    `${date} · ${whoText} · 近 5 日`, stats);
}

async function renderInstiFlow(view) {
  stopFlowReplay();
  let data;
  try {
    data = await loadSectorFlow();
  } catch (err) {
    state.sectorFlow = null;
    view.innerHTML = `<p class="hint">還沒有族群法人資料（${esc(err.message)}）。<br>
      請先執行 <code>scripts/build_sector_flow.py</code>。</p>`;
    return;
  }
  if (data.v !== 2) {
    view.innerHTML = failBox('族群法人資料的格式跟這一版前端對不上。',
      `資料是 v${esc(data.v)}，前端 ${APP_VERSION} 要 v2；清除快取後重新整理。`);
    return;
  }
  const mode = data.groups[state.flowGroup]?.length ? state.flowGroup : 'industry';
  const rows = data.groups[mode] || [];
  const days = data.days || [];
  const who = state.flowWho;
  const at = days.indexOf(state.date);
  const controls = `<div class="controls">
      ${pills('flowgroup', FLOW_GROUPS, mode)}
      ${pills('flowwho', FLOW_WHO, who)}
      ${pills('flowspan', FLOW_SPANS, state.flowSpan)}
    </div>`;
  if (at < 0) {
    view.innerHTML = `${controls}<p class="hint">${state.date} 不在這一頁的範圍裡。<br>
      這一頁只留最近 ${days.length} 個交易日：${esc(days[0] || '—')} ~ ${esc(days[days.length - 1] || '—')}。</p>`;
    return;
  }
  const from = Math.max(0, at - state.flowSpan + 1);
  const pinned = state.flowPin;
  const hidden = state.flowHide[mode];

  const list = rows
    .map((g) => ({ g, p: g.pts[who][at] }))
    .filter((x) => x.p)
    .sort((a, b) => b.p[0] - a.p[0]);
  const listRows = list.map(({ g, p }) => {
    const q = flowQuad(p);
    return `
    <div class="row row--flow ${pinned.has(g.name) ? 'pin' : ''}" data-flowpin="${esc(g.name)}" role="button" tabindex="0"
         ${hidden.has(g.name) ? 'hidden' : ''}>
      <div class="tag ${flowCls(q)}"><span class="mark">${q}</span></div>
      <div class="ident"><span class="name">${esc(g.name)}</span>
        <span class="code">${g.n} 檔 · 20 日量 ${num(p[2], 0)} 億</span></div>
      <div class="figures"><span class="value ${trend(p[0])}">${flowOku(p[0])}</span>
        <span class="price">日均差 ${flowOku(p[1])}/天</span></div>
    </div>`;
  }).join('');

  view.innerHTML = `${controls}
    ${instiFlowSay(rows, at, who, state.date)}
    ${flowPicker(rows, list, mode)}
    <section class="card flow-card">
      <h2>族群法人四象限 <small>越右＝這週買越多，越上＝這週比這個月更積極，泡泡越大＝近 20 日進出越多</small></h2>
      <div class="map-box"><div class="quad-box flow-box"></div></div>
      <div class="flow-play">
        <!-- 不能掛 .pill：#view 上的委派會把任何 .pill 的點擊當成換條件、整頁重畫，回放一按就被打回最後一天 -->
        <button type="button" class="flow-btn" aria-label="播放">▶</button>
        <input type="range" class="flow-range" min="${from}" max="${at}" step="1" value="${at}"
               aria-label="回放日期">
        <span class="flow-date">${esc(days[at])}</span>
      </div>
      <p class="note">兩軸都是對數式刻度：零附近照實際比例，離零越遠越壓縮，一天進出幾百億的大族
        跟幾千萬的小族才放得進同一張圖。泡泡裡寫的是近 5 日淨買賣；塞不下字的泡泡，
        名字寫在旁邊的空位，離得遠的拉一條細線回去；太擠真的放不下的，滑過去或用上面的「選族群」少挑幾族就看得到。
        買最多與賣最多的各 ${FLOW_NAMED} 族旁邊另外寫金額，尾巴是它們前 ${FLOW_TRAIL} 天的位置。
        點泡泡或下面的列可以釘選，其他族會淡掉；按 ▶ 從 ${esc(days[from])} 播到 ${esc(days[at])}。
        ${mode === 'industry' ? '' : '題材族群一檔可屬多族，重疊的股票兩邊都算。'}
        只算普通股（ETF 的買賣超大多是申購買回），上市櫃合計，不跟頂部的範圍切換。</p>
    </section>
    <section class="card">
      <h2>這週法人買賣 <small>依近 5 日淨買賣排序 · <span class="flow-shown"></span></small></h2>
      ${listRows || '<p class="hint">這一天沒有算得出來的族群。</p>'}
      <p class="hint flow-none" hidden>一族都沒選，在上面的「選族群」挑幾族。</p>
    </section>
    <section class="card">
      <h2>回測 <small>2021-10 ~ 2026-10 · 族內等權、對全體普通股</small></h2>
      <p class="note rsi-bt"><b>同一天加碼 − 減碼</b>　之後 20 日 +0.26%（官方產業，t 2.4），
        2022 空頭時 +0.02%；題材大類 +0.46%（t 2.8）。比一趟來回成本 0.585% 還小。</p>
      <p class="note rsi-bt rsi-bt--down"><b>剛進加碼 − 剛進減碼</b>　之後 20 日 −0.36%（官方產業，t −2.1）：
        翻進加碼象限的那一天不是買點，反而比較差。</p>
      <p class="note rsi-bt"><b>縱軸</b>　加碼跟買盤收斂之後的表現幾乎一樣，賣壓收斂跟減碼也一樣——
        有差的只有「在買還是在賣」，「加速還是收手」看不出東西。外資、投信分開看也一樣。</p>
      <p class="note">所以這張圖是用來看「錢這週往哪裡跑」，不是用來挑族群。題材細項沒有回測。細節見 BACKTEST.md。</p>
    </section>`;

  const repaint = mountFlowChart(view, rows, who, days, from, at, (name) => !hidden.has(name));
  wireFlowPicker(view, list, mode, repaint);
}

/* ---------- 選族群 ---------- */
/*
 * 題材細項有七十幾族，全擠在一張圖上什麼都讀不到，所以讓人挑要看哪幾族。
 * 快速鍵挑的是「當天」的狀態（淨買、淨賣、量最大），挑完就是一份固定名單，回放時不會跟著變。
 * 不用 .pill：#view 上的委派會把 .pill 的點擊當成換條件、整頁重畫。
 */
const FLOW_PICKS = [
  { value: 'all', label: '全選' },
  { value: 'none', label: '全不選' },
  { value: 'buy', label: '只看淨買' },
  { value: 'sell', label: '只看淨賣' },
  { value: 'big', label: '量最大 10 族' },
];

function saveFlowHide() {
  try {
    const out = {};
    for (const [k, v] of Object.entries(state.flowHide)) out[k] = [...v];
    localStorage.setItem(FLOW_HIDE_KEY, JSON.stringify(out));
  } catch (err) {
    /* 記不住就算了，下次回到全選 */
  }
}

/** 題材細項依大類分段，大類的標題本身就是「整段勾／整段取消」的鈕；其他兩種分類只有一段。 */
function flowPicker(rows, list, mode) {
  const hidden = state.flowHide[mode];
  const live = new Set(list.map((x) => x.g.name));
  const chip = (name) => `<button type="button" class="fchip" data-fchip="${esc(name)}"
      aria-pressed="${!hidden.has(name)}" ${live.has(name) ? '' : 'disabled title="這一天算不出來"'}>${esc(name)}</button>`;
  let body;
  if (mode === 'sub' && state.themes.length) {
    const names = new Set(rows.map((g) => g.name));
    const seen = new Set();
    const parts = state.themes.map((t) => {
      const subs = t.subs.map((s) => s.name).filter((n) => names.has(n));
      subs.forEach((n) => seen.add(n));
      if (!subs.length) return '';
      return `<div class="fpick-sec"><button type="button" class="fpick-head" data-fsec="${esc(t.name)}"
          data-fnames="${esc(JSON.stringify(subs))}">${esc(t.name)}</button>
        <div class="fpick-chips">${subs.map(chip).join('')}</div></div>`;
    });
    const rest = rows.map((g) => g.name).filter((n) => !seen.has(n));
    body = parts.join('') + (rest.length ? `<div class="fpick-chips">${rest.map(chip).join('')}</div>` : '');
  } else {
    body = `<div class="fpick-chips">${rows.map((g) => chip(g.name)).join('')}</div>`;
  }
  return `<section class="card flow-pick">
      <h2>選族群 <small class="flow-shown"></small></h2>
      <div class="fpick-bar">${FLOW_PICKS.map((o) =>
        `<button type="button" class="fquick" data-fpick="${o.value}">${o.label}</button>`).join('')}</div>
      <details class="fpick-more">
        <summary>逐一挑選${mode === 'sub' ? '（點大類名稱可整段勾選）' : ''}</summary>
        <input type="search" class="fpick-q" id="flow-pick-q" placeholder="搜尋族群名稱" aria-label="搜尋族群名稱">
        <div class="fpick-list">${body}</div>
      </details>
    </section>`;
}

function wireFlowPicker(view, list, mode, repaint) {
  const card = $('.flow-pick', view);
  if (!card) return;
  const hidden = state.flowHide[mode];
  const all = list.map((x) => x.g.name);

  const apply = () => {
    saveFlowHide();
    card.querySelectorAll('.fchip').forEach((b) => b.setAttribute('aria-pressed', String(!hidden.has(b.dataset.fchip))));
    card.querySelectorAll('.fpick-head').forEach((b) => {
      const ns = JSON.parse(b.dataset.fnames);
      const on = ns.filter((n) => !hidden.has(n)).length;
      b.dataset.state = on === ns.length ? 'all' : on ? 'some' : 'none';
    });
    let shown = 0;
    view.querySelectorAll('.row--flow').forEach((r) => {
      const off = hidden.has(r.dataset.flowpin);
      r.hidden = off;
      if (!off) shown += 1;
    });
    view.querySelectorAll('.flow-shown').forEach((el) => { el.textContent = `顯示 ${shown} / ${all.length} 族`; });
    const none = $('.flow-none', view);
    if (none) none.hidden = shown > 0 || !all.length;
    if (repaint) repaint();
  };
  const only = (keep) => {
    hidden.clear();
    for (const n of all) if (!keep.has(n)) hidden.add(n);
    apply();
  };

  card.addEventListener('click', (e) => {
    const quick = e.target.closest('[data-fpick]');
    if (quick) {
      const k = quick.dataset.fpick;
      if (k === 'all') only(new Set(all));
      else if (k === 'none') only(new Set());
      else if (k === 'buy') only(new Set(list.filter((x) => x.p[0] > 0).map((x) => x.g.name)));
      else if (k === 'sell') only(new Set(list.filter((x) => x.p[0] < 0).map((x) => x.g.name)));
      else if (k === 'big') only(new Set(list.slice().sort((a, b) => b.p[2] - a.p[2]).slice(0, 10).map((x) => x.g.name)));
      return;
    }
    const head = e.target.closest('[data-fsec]');
    if (head) {
      const ns = JSON.parse(head.dataset.fnames);
      const turnOn = ns.some((n) => hidden.has(n));
      ns.forEach((n) => (turnOn ? hidden.delete(n) : hidden.add(n)));
      apply();
      return;
    }
    const c = e.target.closest('[data-fchip]');
    if (c && !c.disabled) {
      const n = c.dataset.fchip;
      if (hidden.has(n)) hidden.delete(n);
      else hidden.add(n);
      apply();
    }
  });

  const q = $('.fpick-q', card);
  q.addEventListener('input', () => {
    const s = q.value.trim().toLowerCase();
    card.querySelectorAll('.fchip').forEach((b) => { b.hidden = !!s && !b.dataset.fchip.toLowerCase().includes(s); });
    card.querySelectorAll('.fpick-sec').forEach((sec) => {
      sec.hidden = !!s && !sec.querySelector('.fchip:not([hidden])');
    });
  });

  apply();
}

/* ---------- 四象限 + 回放 ---------- */
let flowTimer = null;

function stopFlowReplay() {
  if (flowTimer) cancelAnimationFrame(flowTimer);
  flowTimer = null;
}

/**
 * 對數式刻度：零附近（|v| < c）近似線性，外面是 log。c 取「這張圖上算小的金額」，
 * 太大的話小族全擠在中間，太小的話零附近一點點雜訊就被放大成一大段。
 */
const symlog = (v, c) => Math.sign(v) * Math.log10(1 + Math.abs(v) / c);

/** 回放期間座標軸固定不動，所以範圍拿整段窗口的點算，而不是只看當天。 */
function flowAxes(rows, who, from, to) {
  const xs = [];
  const ys = [];
  const gs = [];
  rows.forEach((g) => {
    for (let i = Math.max(0, from - FLOW_TRAIL); i <= to; i++) {
      const p = g.pts[who][i];
      if (!p) continue;
      xs.push(Math.abs(p[0]));
      ys.push(Math.abs(p[1]));
      gs.push(p[2]);
    }
  });
  const pick = (vs) => {
    const s = vs.sort((a, b) => a - b);
    return { max: s[s.length - 1] || 1, mid: s[Math.floor(s.length / 2)] || 1 };
  };
  const x = pick(xs);
  const y = pick(ys);
  // 線性段取中位數的四分之一：一半的族群落在對數段，零附近也還看得出正負
  const cx = Math.max(0.5, x.mid / 4);
  const cy = Math.max(0.05, y.mid / 4);
  // 泡泡的基準取第 80 百分位而不是最大值：半導體一族的量是其他族的十幾倍，
  // 拿它當基準的話其餘全縮成小點，字也塞不進去。超過基準的照樣變大，但有上限
  gs.sort((a, b) => a - b);
  return {
    cx, cy, refG: gs[Math.floor(gs.length * 0.8)] || 1,
    mx: symlog(x.max, cx) * 1.06,
    my: symlog(y.max, cy) * 1.06,
  };
}

/** frame 可以是小數：兩天之間照比例內插，回放才是滑過去而不是一格一格跳。 */
function flowPoint(g, who, frame) {
  const a = Math.floor(frame);
  const t = frame - a;
  const pa = g.pts[who][a];
  const pb = g.pts[who][Math.min(a + 1, g.pts[who].length - 1)];
  if (!pa) return t > 0.5 ? pb : null;
  if (!pb || t === 0) return pa;
  return pa.map((v, k) => v + (pb[k] - v) * t);
}

function mountFlowChart(view, rows, who, days, from, at, isShown = () => true) {
  const box = $('.flow-box', view);
  const range = $('.flow-range', view);
  const btn = $('.flow-btn', view);
  const dateEl = $('.flow-date', view);
  if (!box) return null;
  // 座標軸拿全部的族算、不跟著勾選變：挑掉幾族圖就縮放的話，同一個點換個勾選就跑位
  const axes = flowAxes(rows, who, from, at);
  let frame = at;
  let paint = null;

  const build = () => {
    const { width, height } = box.getBoundingClientRect();
    if (!width || !height) return;
    const svg = flowSvg(rows, axes, width, height, isShown);
    box.innerHTML = svg.html;
    paint = svg.paint;
    paint(who, frame, state.flowPin);
  };
  const show = (f) => {
    frame = f;
    if (paint) paint(who, frame, state.flowPin);
    const d = Math.round(frame);
    dateEl.textContent = days[d];
    range.value = String(d);
  };

  range.addEventListener('input', () => {
    stopFlowReplay();
    btn.textContent = '▶';
    show(Number(range.value));
  });
  btn.addEventListener('click', () => {
    if (flowTimer) {
      stopFlowReplay();
      btn.textContent = '▶';
      show(Math.round(frame));
      return;
    }
    if (frame >= at) show(from);
    btn.textContent = '❚❚';
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const f0 = frame;
    let t0 = null;
    const tick = (now) => {
      if (!box.isConnected) return stopFlowReplay();
      if (t0 === null) t0 = now;
      // 不想看動畫的人一格一格跳，但每一天停的時間一樣
      const run = f0 + (now - t0) / FLOW_STEP_MS;
      const next = still ? Math.floor(run) : run;
      if (next >= at) {
        show(at);
        stopFlowReplay();
        btn.textContent = '▶';
        return;
      }
      show(next);
      flowTimer = requestAnimationFrame(tick);
    };
    flowTimer = requestAnimationFrame(tick);
  });

  // 釘選：點泡泡或點清單的列。只重畫狀態，不整頁重繪（回放播到一半也不會被打斷）
  const toggle = (name) => {
    if (state.flowPin.has(name)) state.flowPin.delete(name);
    else state.flowPin.add(name);
    view.querySelectorAll('.row--flow').forEach((r) => r.classList.toggle('pin', state.flowPin.has(r.dataset.flowpin)));
    if (paint) paint(who, frame, state.flowPin);
  };
  box.addEventListener('click', (e) => {
    const g = e.target.closest('[data-g]');
    if (g) toggle(g.dataset.g);
  });
  view.querySelectorAll('.row--flow').forEach((r) => {
    r.addEventListener('click', () => toggle(r.dataset.flowpin));
    r.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggle(r.dataset.flowpin);
      }
    });
  });

  build();
  if (chartObserver) chartObserver.disconnect();
  if (window.ResizeObserver) {
    let size = '';
    chartObserver = new ResizeObserver(() => {
      const { width, height } = box.getBoundingClientRect();
      const now = `${Math.round(width)}x${Math.round(height)}`;
      if (now === size) return;
      size = now;
      build();
    });
    chartObserver.observe(box);
  }
  return () => { if (paint) paint(who, frame, state.flowPin); };
}

/** 刻度：從一串好讀的金額裡挑，畫在圖上彼此至少隔 gap px。 */
function flowTicks(c, m, span, gap) {
  const nice = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
  const out = [];
  let last = 0;
  for (const v of nice) {
    const s = symlog(v, c);
    if (s > m) break;
    if ((s - last) / m * span >= gap) {
      out.push(v);
      last = s;
    }
  }
  return out.flatMap((v) => [v, -v]);
}

/**
 * 畫一次骨架（底板、軸、刻度、四象限的底色、每族一組泡泡），回傳 paint(who, frame, pinned)：
 * 回放時只改座標、半徑、字與 class，不重建 DOM。
 */
function flowSvg(rows, axes, w, h, isShown = () => true) {
  const Q = quadGeom(w, h);
  Q.l = Math.round(Q.small * 4);       // 縱軸刻度是「−200」這種寬度，比流向頁的百分比寬
  const innerW = Q.w - Q.r - Q.l;
  const innerH = Q.h - Q.b - Q.t;
  // 0.86：最外面那一圈留給泡泡的半徑，貼邊的大泡泡才不會跑出圖框
  const px = (v) => Q.l + ((symlog(v, axes.cx) / axes.mx * 0.86 + 1) / 2) * innerW;
  const py = (v) => Q.t + ((1 - symlog(v, axes.cy) / axes.my * 0.86) / 2) * innerH;
  // 泡泡比流向頁大：裡面要塞得下名字與金額。大小跟著畫布短邊走，手機上不會一顆蓋半張圖
  const side = Math.min(innerW, innerH);
  const rMin = Math.max(5, side * 0.018);
  const rRef = side * 0.075;
  const pr = (g) => rMin + (rRef - rMin) * Math.min(1.6, Math.sqrt(Math.max(0, g) / axes.refG));
  const cx = px(0);
  const cy = py(0);
  const inset = 10 * Q.u;
  const corners = [
    { x: Q.w - Q.r - inset, y: Q.t + Q.small * 1.6, anchor: 'end', q: FLOW_QUADS[0] },
    { x: Q.w - Q.r - inset, y: Q.h - Q.b - Q.small * 0.8, anchor: 'end', q: FLOW_QUADS[1] },
    { x: Q.l + inset, y: Q.t + Q.small * 1.6, anchor: 'start', q: FLOW_QUADS[2] },
    { x: Q.l + inset, y: Q.h - Q.b - Q.small * 0.8, anchor: 'start', q: FLOW_QUADS[3] },
  ];
  const xt = flowTicks(axes.cx, axes.mx, innerW / 2, Q.small * 4.2);
  const yt = flowTicks(axes.cy, axes.my, innerH / 2, Q.small * 2.2);
  const tickText = (v, unit = '') => `${v > 0 ? '+' : '−'}${Math.abs(v) >= 1 ? Math.abs(v) : Math.abs(v).toFixed(1)}${unit}`;
  const grad = (q) => `<radialGradient id="f-${q.cls}" class="${q.cls}" cx=".38" cy=".32" r=".75">
      <stop offset="0" stop-color="currentColor" stop-opacity=".62"/>
      <stop offset=".7" stop-color="currentColor" stop-opacity=".26"/>
      <stop offset="1" stop-color="currentColor" stop-opacity=".14"/></radialGradient>`;
  const zone = (q, x, y, ww, hh, gx, gy) => `<radialGradient id="fz-${q.cls}" class="${q.cls}" cx="${gx}" cy="${gy}" r="1">
      <stop offset="0" stop-color="currentColor" stop-opacity=".13"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
    </radialGradient><rect x="${x}" y="${y}" width="${ww}" height="${hh}" fill="url(#fz-${q.cls})"/>`;

  const html = `<svg class="quad q-live" viewBox="0 0 ${Q.w.toFixed(1)} ${Q.h.toFixed(1)}"
    style="--q-fs:${Q.name}px;--q-fs-s:${Q.small}px" role="img" aria-label="族群法人資金四象限">
    <defs>
      <clipPath id="f-clip"><rect x="${Q.l}" y="${Q.t}" width="${innerW}" height="${innerH}" rx="10"/></clipPath>
      <linearGradient id="f-panel" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" class="q-panel-a"/><stop offset="1" class="q-panel-b"/>
      </linearGradient>
      ${FLOW_QUADS.map(grad).join('')}
    </defs>
    <rect class="q-plot" x="${Q.l}" y="${Q.t}" width="${innerW}" height="${innerH}" rx="10" fill="url(#f-panel)"/>
    <g clip-path="url(#f-clip)">
      ${zone(FLOW_QUADS[0], cx, Q.t, Q.w - Q.r - cx, cy - Q.t, 1, 0)}
      ${zone(FLOW_QUADS[1], cx, cy, Q.w - Q.r - cx, Q.h - Q.b - cy, 1, 1)}
      ${zone(FLOW_QUADS[2], Q.l, Q.t, cx - Q.l, cy - Q.t, 0, 0)}
      ${zone(FLOW_QUADS[3], Q.l, cy, cx - Q.l, Q.h - Q.b - cy, 0, 1)}
      ${xt.map((v) => `<line class="f-grid" x1="${px(v).toFixed(1)}" y1="${Q.t}" x2="${px(v).toFixed(1)}" y2="${Q.h - Q.b}"/>`).join('')}
      ${yt.map((v) => `<line class="f-grid" x1="${Q.l}" y1="${py(v).toFixed(1)}" x2="${Q.w - Q.r}" y2="${py(v).toFixed(1)}"/>`).join('')}
    </g>
    ${corners.map((c) => `<text class="f-corner ${c.q.cls}" x="${c.x.toFixed(1)}" y="${c.y.toFixed(1)}" text-anchor="${c.anchor}">${c.q.q}</text>`).join('')}
    <line class="f-axis" x1="${Q.l}" y1="${cy}" x2="${Q.w - Q.r}" y2="${cy}"/>
    <line class="f-axis" x1="${cx}" y1="${Q.t}" x2="${cx}" y2="${Q.h - Q.b}"/>
    <g class="f-dots">${rows.map((g) => `<g class="q-dot" data-g="${esc(g.name)}">
      <polyline class="q-trail"/><circle class="f-halo"/><circle class="q-body"/>
      <text class="f-in f-in1" text-anchor="middle"></text><text class="f-in f-in2" text-anchor="middle"></text>
      <text class="q-name"></text><title></title></g>`).join('')}</g>
    <g class="f-names" aria-hidden="true"></g>
    <text class="q-tick" x="${(Q.l - Q.small * 0.5).toFixed(1)}" y="${(cy + Q.small * 0.35).toFixed(1)}" text-anchor="end">0</text>
    ${yt.map((v) => `<text class="q-tick" x="${(Q.l - Q.small * 0.5).toFixed(1)}" y="${(py(v) + Q.small * 0.35).toFixed(1)}" text-anchor="end">${tickText(v)}</text>`).join('')}
    ${xt.map((v) => `<text class="q-tick" x="${px(v).toFixed(1)}" y="${(Q.h - Q.b + Q.small * 1.4).toFixed(1)}" text-anchor="middle">${tickText(v)}</text>`).join('')}
    <text class="q-tick" x="${cx.toFixed(1)}" y="${(Q.h - Q.b + Q.small * 1.4).toFixed(1)}" text-anchor="middle">0</text>
    <text class="q-tick q-axis-title" x="${(Q.l + innerW / 2).toFixed(1)}" y="${(Q.h - Q.small * 0.45).toFixed(1)}" text-anchor="middle">← 近 5 日淨賣（億）　　淨買（億）→</text>
    <text class="q-tick q-axis-title" x="${(Q.l + 4).toFixed(1)}" y="${(Q.t - Q.small * 0.5).toFixed(1)}" text-anchor="start">↑ 這週日均比這個月多買（億/天）</text>
  </svg>`;

  const paint = (who, frame, pinned) => {
    const layer = document.querySelector('.flow-box .f-dots');
    if (!layer) return;
    const pointOf = (g) => (isShown(g.name) ? flowPoint(g, who, frame) : null);
    const now = rows.map((g) => ({ g, p: pointOf(g) })).filter((x) => x.p);
    const byBuy = now.slice().sort((a, b) => b.p[0] - a.p[0]);
    const named = new Set([
      ...byBuy.slice(0, FLOW_NAMED).filter((x) => x.p[0] > 0),
      ...byBuy.slice(-FLOW_NAMED).filter((x) => x.p[0] < 0),
    ].map((x) => x.g.name));
    // 大的先畫、小的疊在上面，小泡泡才不會被大泡泡整顆蓋掉；有名字的、釘選的再往上
    const order = now.slice().sort((a, b) => b.p[2] - a.p[2]).map((x) => x.g.name);
    const els = new Map();
    const inner = [];             // 想在泡泡裡寫字的，最後統一挑不重疊的
    const dotsNow = [];           // 這一幀畫出來的每一顆，泡泡裡寫不下字的要在外面補名字
    rows.forEach((g) => {
      const el = layer.querySelector(`[data-g="${CSS.escape(g.name)}"]`);
      els.set(g.name, el);
      const p = pointOf(g);
      el.style.display = p ? '' : 'none';
      if (!p) return;
      const x = px(p[0]);
      const y = py(p[1]);
      const r = pr(p[2]);
      const pin = pinned.has(g.name);
      const q = flowQuad(p);
      el.setAttribute('class', `q-dot ${flowCls(q)}${pin ? ' pin' : ''}${pinned.size && !pin ? ' dim' : ''}`);
      const body = el.querySelector('.q-body');
      body.setAttribute('cx', x.toFixed(1));
      body.setAttribute('cy', y.toFixed(1));
      body.setAttribute('r', r.toFixed(1));
      // 要寫在 style 上：.q-body 的 fill: currentColor 是 CSS，會蓋過 fill 屬性
      body.style.fill = `url(#f-${flowCls(q)})`;
      const halo = el.querySelector('.f-halo');
      halo.setAttribute('cx', x.toFixed(1));
      halo.setAttribute('cy', y.toFixed(1));
      halo.setAttribute('r', (r + 3 * Q.u).toFixed(1));

      // 字塞得進泡泡就寫在裡面：名字一行、金額一行。名字太長就截掉尾巴加「…」
      const fs = Math.max(9, Math.min(Q.name + 1, r * 0.42));
      const room = (r * 1.7) / fs;            // 泡泡裡一行放得下幾個全形字寬
      const inside = r >= 15 && room >= 2.2;
      let label = g.name;
      if (inside && emWidth(label) > room) {
        while (label.length > 1 && emWidth(`${label}…`) > room) label = label.slice(0, -1);
        label = `${label}…`;
      }
      const in1 = el.querySelector('.f-in1');
      const in2 = el.querySelector('.f-in2');
      in1.textContent = '';
      in2.textContent = '';
      if (inside) {
        const half = (Math.max(emWidth(label), emWidth(flowOku(p[0])) * 0.86) * fs) / 2;
        inner.push({ in1, in2, x, y, fs, label, amt: flowOku(p[0]), prio: Math.abs(p[0]),
          box: { x1: x - half, x2: x + half, y1: y - fs * 1.05, y2: y + fs * 1.25 } });
      }

      // 尾巴與旁邊的名字只給沒寫在泡泡裡、但值得看的那幾族：三十幾族都拖尾巴就是一團毛線
      const show = pin || (!pinned.size && named.has(g.name));
      const trail = [];
      for (let k = show ? FLOW_TRAIL : 0; k >= 1; k--) {
        const t = flowPoint(g, who, Math.max(0, frame - k));
        if (t) trail.push(`${px(t[0]).toFixed(1)},${py(t[1]).toFixed(1)}`);
      }
      trail.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      el.querySelector('.q-trail').setAttribute('points', show ? trail.join(' ') : '');
      el.querySelector('.q-name').textContent = '';
      dotsNow.push({ g, el, x, y, r, amt: flowOku(p[0]), prio: (pin ? 1e9 : 0) + (show ? 1e6 : 0) + Math.abs(p[0]),
        full: show, insideRef: inside ? inner[inner.length - 1] : null });
      el.querySelector('title').textContent = `${g.name}｜${q}｜近 5 日 ${flowOku(p[0])}｜`
        + `日均差 ${flowOku(p[1])}/天｜20 日量 ${num(p[2], 0)} 億`;
    });
    // 金額大的先放；字跟已經放好的字重疊就不寫——疊在一起的兩行字等於兩行都讀不到
    const taken = [];
    inner.sort((a, b) => b.prio - a.prio).forEach((c) => {
      const b = c.box;
      if (taken.some((t) => b.x1 < t.x2 && b.x2 > t.x1 && b.y1 < t.y2 && b.y2 > t.y1)) return;
      taken.push(b);
      c.in1.textContent = c.label;
      c.in1.setAttribute('x', c.x.toFixed(1));
      c.in1.setAttribute('y', (c.y - c.fs * 0.1).toFixed(1));
      c.in1.style.fontSize = `${c.fs.toFixed(1)}px`;
      c.in2.textContent = c.amt;
      c.in2.setAttribute('x', c.x.toFixed(1));
      c.in2.setAttribute('y', (c.y + c.fs * 1.0).toFixed(1));
      c.in2.style.fontSize = `${(c.fs * 0.86).toFixed(1)}px`;
      c.placed = true;
    });

    /*
     * 泡泡裡沒寫上字的，每一顆都在外面補名字：先試貼著泡泡的八個方位，再試外面一圈
     * （拉一條引線回去）。字跟已經放好的字不能重疊；先找不壓到別顆泡泡的位置，
     * 找不到才退一步壓在泡泡上（字有描邊，壓在泡泡上還讀得到）。真的放不下才不標，
     * 滑過去的提示仍然有名字。買最多／賣最多與釘選的那幾族先放，旁邊多寫金額。
     */
    const fsN = Q.name;
    const labels = [];
    const plotBox = (b) => b.x1 >= Q.l + 2 && b.x2 <= Q.w - Q.r - 2 && b.y1 >= Q.t + 2 && b.y2 <= Q.h - Q.b - 2;
    const hitsText = (b) => taken.some((t) => b.x1 < t.x2 && b.x2 > t.x1 && b.y1 < t.y2 && b.y2 > t.y1);
    const hitsDot = (b, self) => dotsNow.some((d) => {
      if (d === self) return false;
      const nx = Math.max(b.x1, Math.min(d.x, b.x2));
      const ny = Math.max(b.y1, Math.min(d.y, b.y2));
      return (nx - d.x) ** 2 + (ny - d.y) ** 2 < d.r * d.r;
    });
    const spots = (d, w) => {
      const out = [];
      // 由近到遠五圈、每圈十六個方位；越外圈越要靠引線才找得回是哪一顆
      [0, 1.6, 3.4, 5.6, 8.2].forEach((far, ring) => {
        const k = d.r + 3 * Q.u + fsN * far;
        // 先試正右、正左、正上、正下，再試斜角：橫著貼最好讀
        [0, 8, 4, 12, 2, 6, 10, 14, 1, 7, 9, 15, 3, 5, 11, 13].forEach((i) => {
          const a = (i * Math.PI) / 8;
          const dx = Math.cos(a) * k;
          const dy = -Math.sin(a) * k;
          const anchor = Math.abs(dx) < k * 0.3 ? 'middle' : dx > 0 ? 'start' : 'end';
          const tx = d.x + dx;
          // 字的基線：上方的往上推、下方的往下推，左右的跟圓心對齊
          const ty = d.y + dy + (dy < -k * 0.3 ? -fsN * 0.2 : dy > k * 0.3 ? fsN * 0.85 : fsN * 0.35);
          const x1 = anchor === 'start' ? tx : anchor === 'end' ? tx - w : tx - w / 2;
          out.push({ tx, ty, anchor, lead: ring > 0, dx, dy,
            box: { x1: x1 - 2, x2: x1 + w + 2, y1: ty - fsN * 0.95, y2: ty + fsN * 0.3 } });
        });
      });
      return out;
    };
    dotsNow.filter((d) => !(d.insideRef && d.insideRef.placed))
      .sort((a, b) => b.prio - a.prio)
      .forEach((d) => {
        const text = d.full ? `${d.g.name} ${d.amt}` : d.g.name;
        const cands = spots(d, emWidth(text) * fsN).filter((c) => plotBox(c.box) && !hitsText(c.box));
        const pick = cands.find((c) => !hitsDot(c.box, d)) || cands[0];
        if (!pick) return;
        taken.push(pick.box);
        // 外面的名字畫在最上面一層：放在各自的 <g> 裡的話，後畫的泡泡會把前面的字蓋掉
        const mood = d.el.classList.contains('dim') ? ' dim' : d.el.classList.contains('pin') ? ' pin' : '';
        if (pick.lead) {
          // 引線從泡泡邊緣拉到字旁邊，不穿過字
          const len = Math.hypot(pick.dx, pick.dy) || 1;
          const ux = pick.dx / len;
          const uy = pick.dy / len;
          labels.push(`<line class="f-lead${mood}" x1="${(d.x + ux * d.r).toFixed(1)}" y1="${(d.y + uy * d.r).toFixed(1)}"
            x2="${(pick.tx - ux * 3 * Q.u).toFixed(1)}" y2="${(pick.ty - fsN * 0.35 - uy * 3 * Q.u).toFixed(1)}"/>`);
        }
        labels.push(`<text class="q-name f-out${mood}" x="${pick.tx.toFixed(1)}" y="${pick.ty.toFixed(1)}"
          text-anchor="${pick.anchor}">${esc(text)}</text>`);
      });
    const nameLayer = document.querySelector('.flow-box .f-names');
    if (nameLayer) nameLayer.innerHTML = labels.join('');
    const top = order.filter((n) => pinned.has(n) || named.has(n));
    [...order.filter((n) => !top.includes(n)), ...top].forEach((n) => layer.appendChild(els.get(n)));
  };
  return { html, paint };
}

// --------------------------------------------------------------------------
// 分頁五：大盤（成交值走勢與資金集中度）
// --------------------------------------------------------------------------
const SPANS = [
  { value: 60, label: '60 日' },
  { value: 120, label: '120 日' },
  { value: 9999, label: '全部' },
];

/** a[i] / b[i] 的百分比；b 為 0 時給 null，圖上會斷線而不是畫成 0。 */
function ratioSeries(a, b) {
  return a.map((v, i) => (b[i] ? Math.round((v / b[i]) * 1000) / 10 : null));
}

function signed(pct) {
  if (pct === null) return '—';
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

/**
 * 大盤頁的一句話。今天的集中度單看一個百分比沒有意義，要跟這段期間的平均比，
 * 才知道錢是比平常更集中在少數幾檔，還是散到更多股票上去。
 */
function marketSay(labels, shares, shareNow, top10Now, value, dod) {
  // 樣本太少時平均值幾乎就是今天自己，拿來對照沒有意義，寧可不講這一句
  const known = shares.filter((v) => v !== null);
  const avg = known.length >= 5 ? known.reduce((a, b) => a + b, 0) / known.length : null;
  const gap = avg === null || shareNow === null ? null : shareNow - avg;
  const stats = [
    { b: num(value, 0), span: `${scopeLabel()}成交值（億）` },
    { b: signed(dod), span: '對比前一日', cls: trend(dod) },
    { b: `${num(shareNow)}%`, span: `前 ${TOP} 大佔比` },
    ...(gap === null ? [] : [{
      b: `${gap > 0 ? '+' : ''}${num(gap)}pp`,
      span: `集中度對比 ${labels.length} 日均`,
      cls: trend(gap),
    }]),
  ];
  const note = `成交值是本站追蹤範圍（普通股與 ETF，已排除權證等商品）的合計，
    與交易所公布的市場總成交值會有小幅差異。`;
  const mood = gap === null
    ? ''
    : Math.abs(gap) < 0.5
      ? `跟近 ${labels.length} 個交易日的平均 ${num(avg)}% 差不多，集中度沒什麼變`
      : gap > 0
        ? `比近 ${labels.length} 個交易日的平均 ${num(avg)}% 高 ${num(gap)} 個百分點，錢比平常更集中在少數幾檔`
        : `比近 ${labels.length} 個交易日的平均 ${num(avg)}% 低 ${num(-gap)} 個百分點，錢比平常更擴散`;
  return takeaway(
    `${state.date} ${esc(scopeLabel())}成交值 <b>${num(value, 0)} 億</b>，對比前一日
     ${tint(dod, signed(dod))}；前 ${TOP} 大佔 ${num(shareNow)}%、前 10 大佔 ${num(top10Now)}%${
      mood ? `，${mood}` : ''}。`,
    `${state.date} 市場概況 · ${scopeLabel()}`, stats, note);
}

async function renderMarket(view) {
  const idx = state.index;
  const ser = idx.scopes && scopeSeries();
  if (!ser) {
    view.innerHTML = '<p class="hint">index.json 格式是舊的，請重新執行 scripts/build_history.py。</p>';
    return;
  }

  const at = idx.dates.indexOf(state.date);          // 目前選定日在全序列中的位置
  const from = Math.max(0, at + 1 - state.span);
  const labels = idx.dates.slice(from, at + 1);
  const cut = (arr) => arr.slice(from, at + 1);

  const market = cut(ser.marketValues);
  const top200 = cut(ser.top200Values);
  const top10 = cut(ser.top10Values);

  const dod = at > 0 && ser.marketValues[at - 1]
    ? ((ser.marketValues[at] - ser.marketValues[at - 1]) / ser.marketValues[at - 1]) * 100
    : null;
  const share = (v) => (ser.marketValues[at] ? (v / ser.marketValues[at]) * 100 : null);

  view.innerHTML = `
    <div class="controls">${pills('span', SPANS, state.span)}</div>
    ${marketSay(labels, ratioSeries(top200, market), share(ser.top200Values[at]),
      share(ser.top10Values[at]), ser.marketValues[at], dod)}
    <section class="card">
      <h2>成交值走勢 <small>億元</small></h2>
      <div class="chart-box lwc" id="c-market"></div>
    </section>
    <section class="card">
      <h2>資金集中度 <small>前 N 大佔大盤成交值的比重</small></h2>
      <div class="chart-box lwc" id="c-share"></div>
      <p class="note">往上代表錢集中到少數幾檔，往下代表資金擴散到更多股票。</p>
    </section>
    <div id="margin-box"></div>`;

  try {
    const LWC = await LWChart.load();
    drawLine(LWC, $('#c-market'), labels, [
      { data: market, color: LINE.market, label: scopeLabel() },
      { data: top200, color: LINE.top200, label: '前 200 大' },
    ], { emptyText: '無資料' });
    drawLine(LWC, $('#c-share'), labels, [
      { data: ratioSeries(top200, market), color: LINE.top200, label: '前 200 大' },
      { data: ratioSeries(top10, market), color: LINE.top10, label: '前 10 大' },
    ], { suffix: '%', emptyText: '無資料' });
  } catch (err) {
    document.querySelectorAll('.chart-box').forEach((box) => {
      box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
    });
  }

  await renderMarginBox($('#margin-box'));
}

// --------------------------------------------------------------------------
// 大盤頁下半：融資（上市＋上櫃）
//
// 2021-10 起的資料看下來（BACKTEST.md「融資與大盤」），融資是跟著大盤走的：
// 20 日變化同期相關 +0.67，指數先動之後融資跟 +0.36，融資先動之後指數 −0.01。
// 「融資暴增＝過熱」在這段期間不成立。只有兩件事值得標出來：
//   斷頭區      維持率 < 145% 或融資 20 日減 15% 以上 —— 之後 20 日偏強，但只有兩段，
//               walk-forward 邊緣（平移 p≈0.07），當描述用
//   追價過快    融資 20 日 − 指數 20 日落在「當天以前」的前 10% —— walk-forward
//               （2023-10～2026-09）之後 20 日內跌超過 8% 的機率 29%，基準 10%（平移 p≈0.03）；
//               平均報酬沒有比較差，所以講的是急跌風險，不是會跌
// 原本的「指數漲、融資減」背離沒通過 walk-forward（之後跟基準差不多），只留在關係表裡當描述。
// 關係那張表是在瀏覽器裡用選定日以前的資料現算的，不寫死數字：資料長了結論會跟著動。
// --------------------------------------------------------------------------
const MARGIN_WIN = 20;          // 變化與「之後」都看 20 個交易日（約一個月）
const MARGIN_FLOOR = 145;       // 維持率低於這個算斷頭區
const MARGIN_DROP = -15;        // 融資 20 日減少超過這個百分比也算斷頭區
const MARGIN_HOT = 0.10;        // 追價過快：融資減指數的 20 日差，落在過去的前 10%
const MARGIN_HOT_MIN = 250;     // 過去至少要有這麼多天才定得出門檻
const MLINE = { margin: '#f79009', taiex: '#2f6fed', mt: '#7b61ff', spread: '#d92d20', hot: '#8a8f98' };

function loadMargin() {
  if (!state.margin) {
    state.margin = Promise.all([
      getJSON(`${DATA}/margin.json`).catch(() => null),
      getJSON(`${DATA}/taiex.json`).catch(() => null),
    ]);
  }
  return state.margin;
}

/** 皮爾森相關係數；樣本太少（< 30）時不給，免得兩三個點畫出一個像樣的數字。 */
function pearson(pairs) {
  if (pairs.length < 30) return null;
  const n = pairs.length;
  const ma = pairs.reduce((s, p) => s + p[0], 0) / n;
  const mb = pairs.reduce((s, p) => s + p[1], 0) / n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (const [a, b] of pairs) {
    cov += (a - ma) * (b - mb);
    va += (a - ma) ** 2;
    vb += (b - mb) ** 2;
  }
  return va && vb ? cov / Math.sqrt(va * vb) : null;
}

/** 截到 upto 為止的融資序列，加上 20 日變化、指數對照與四種情況之後的報酬。百分比都已乘 100。 */
function marginModel(m, t, upto) {
  let n = m.d.length - 1;
  while (n >= 0 && m.d[n] > upto) n -= 1;
  if (n < MARGIN_WIN) return null;
  const d = m.d.slice(0, n + 1);
  const amt = d.map((_, i) => m.amt_tw[i] + m.amt_tp[i]);
  const tx = new Map(t ? t.d.map((day, i) => [day, t.c[i]]) : []);
  const ix = d.map((day) => tx.get(day) ?? null);
  const sb = d.map((_, i) => (m.sb ? m.sb[i] ?? null : null));
  const back = (arr, i) => (i >= MARGIN_WIN && arr[i] && arr[i - MARGIN_WIN]
    ? (arr[i] / arr[i - MARGIN_WIN] - 1) * 100 : null);
  const chg = d.map((_, i) => back(amt, i));
  const ixChg = d.map((_, i) => back(ix, i));
  const fwd = d.map((_, i) => (i + MARGIN_WIN <= n && ix[i] && ix[i + MARGIN_WIN]
    ? (ix[i + MARGIN_WIN] / ix[i] - 1) * 100 : null));

  const quads = [
    { key: 'upUp', label: '指數漲、融資增（一起追）', rs: [] },
    { key: 'upDown', label: '指數漲、融資減（散戶下車）', rs: [] },
    { key: 'downUp', label: '指數跌、融資增（散戶接刀）', rs: [] },
    { key: 'downDown', label: '指數跌、融資減（去槓桿）', rs: [] },
  ];
  const quadOf = (ixc, mgc) => quads[(ixc > 0 ? 0 : 2) + (mgc > 0 ? 0 : 1)];
  const rel = { same: [], ixLead: [], mgLead: [] };
  const all = [];
  for (let i = MARGIN_WIN; i <= n; i += 1) {
    if (chg[i] === null || ixChg[i] === null) continue;
    rel.same.push([chg[i], ixChg[i]]);
    if (fwd[i] !== null) {
      rel.mgLead.push([chg[i], fwd[i]]);
      quadOf(ixChg[i], chg[i]).rs.push(fwd[i]);
      all.push(fwd[i]);
    }
    if (i + MARGIN_WIN <= n) rel.ixLead.push([ixChg[i], (amt[i + MARGIN_WIN] / amt[i] - 1) * 100]);
  }
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const upRate = (xs) => (xs.length ? (xs.filter((v) => v > 0).length / xs.length) * 100 : null);
  quads.forEach((q) => { q.avg = avg(q.rs); q.up = upRate(q.rs); });

  const now = chg[n];
  const known = chg.filter((v) => v !== null);
  // 追價過快：每一天的門檻只用那一天以前的日子定，跟 walk-forward 驗證的做法一樣，
  // 所以圖上的門檻線會隨時間移動。past 維持排序，逐日用二分插入。
  const spread = d.map((_, i) => (chg[i] === null || ixChg[i] === null ? null : chg[i] - ixChg[i]));
  const hotLine = new Array(n + 1).fill(null);
  const past = [];
  for (let i = 0; i <= n; i += 1) {
    if (past.length >= MARGIN_HOT_MIN) hotLine[i] = past[past.length - Math.ceil(past.length * MARGIN_HOT)];
    if (spread[i] === null) continue;
    let lo = 0;
    let hi = past.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (past[mid] < spread[i]) lo = mid + 1; else hi = mid;
    }
    past.splice(lo, 0, spread[i]);
  }
  return {
    spreads: spread,
    hotLines: hotLine,
    spread: spread[n],
    hotLine: hotLine[n],
    hot: hotLine[n] !== null && spread[n] !== null && spread[n] >= hotLine[n],
    d, n, amt, ix, chg, ixChg, now,
    mt: m.mt.slice(0, n + 1),
    sr: m.sr[n],
    sbChg: back(sb, n),
    pct: now !== null && known.length ? (known.filter((v) => v <= now).length / known.length) * 100 : null,
    corr: { same: pearson(rel.same), ixLead: pearson(rel.ixLead), mgLead: pearson(rel.mgLead) },
    quads,
    current: ixChg[n] !== null && now !== null ? quadOf(ixChg[n], now).key : null,
    base: { avg: avg(all), up: upRate(all), n: all.length },
    hasIndex: rel.same.length > 0,
  };
}

/** 今天的融資狀態。判讀句與「怎麼用這張圖」共用，兩邊的顏色與標記才會一致。 */
function marginState(x) {
  const ixc = x.ixChg[x.n];
  if (x.mt[x.n] < MARGIN_FLOOR || x.now <= MARGIN_DROP) return 'broke';
  if (x.hot) return 'hot';
  if (x.now < 0 && ixc !== null && ixc < 0) return 'down';
  return 'normal';
}

const MARGIN_STATES = {
  hot: '追價過快',
  normal: '正常',
  down: '去槓桿',
  broke: '斷頭區',
};

const mgPill = (key) => `<span class="mg-pill mg--${key}">${MARGIN_STATES[key]}</span>`;
/** 文字裡提到圖上的線時，用跟圖一樣的顏色 */
const mgLine = (name, color) => `<b class="mg-line" style="color:${color}">${name}</b>`;

function marginVerdict(x) {
  const mt = x.mt[x.n];
  const ixc = x.ixChg[x.n];
  const state = marginState(x);
  if (state === 'broke') {
    return `${mgPill(state)}<b>落在斷頭區</b>：維持率 ${num(mt)}%、融資 ${MARGIN_WIN} 日 ${tint(x.now, signedPct(x.now))}。
      過去這種時候多半在底部附近，之後一個月偏強——但五年裡只有 2022、2025 兩段，次數很少。`;
  }
  if (state === 'hot') {
    return `${mgPill(state)}<b>融資追價過快</b>：融資 ${MARGIN_WIN} 日 ${tint(x.now, signedPct(x.now))}、指數只有
      ${tint(ixc, signedPct(ixc))}，差 ${num(x.spread)} 個百分點，落在過去的前 ${MARGIN_HOT * 100}%
      （門檻 ${num(x.hotLine)} 個百分點）。walk-forward 驗證過：這種時候之後一個月內急跌 8% 以上的機率
      約是平常的三倍——但平均報酬沒有比較差，講的是風險升高，不是會跌。`;
  }
  const ixText = ixc === null ? '' : `指數 ${MARGIN_WIN} 日 ${tint(ixc, signedPct(ixc))}、`;
  return `${mgPill(state)}沒有特別的訊號：${ixText}融資 ${tint(x.now, signedPct(x.now))}，維持率 ${num(mt)}%。
    融資跟著大盤走，本身不預測漲跌；要留意的是斷頭區（維持率跌破 ${MARGIN_FLOOR}%）與融資追價過快
    （融資 ${MARGIN_WIN} 日增幅減掉指數漲幅，落在過去的前 ${MARGIN_HOT * 100}%）。`;
}

/**
 * 「20 日變化」那張圖的用法。只有紅線＋虛線（追價過快）是 walk-forward 驗證過的，
 * 其餘幾種狀況是描述——表上要把這個分別寫出來，不然四列看起來份量一樣。
 * 今天落在哪一列由 marginModel 的數字判斷，標「← 現在」。
 */
function marginGuideCard(x) {
  const now = marginState(x);
  const rows = [
    { key: 'hot', tag: 'ok',
      when: '紅線在虛線上',
      means: '一個月內急跌 8% 以上的機率約是平常的<b>三倍</b>（walk-forward 29% 對 10%）；平均報酬沒有比較差',
      act: '<b>不再加槓桿、不追高</b>；新部位縮小、停損拉近；獲利多的先收一部分' },
    { key: 'normal', tag: '',
      when: '紅線在虛線下（含兩線一起往上）',
      means: '散戶跟著行情進出，正常狀態',
      act: '照平常的節奏操作' },
    { key: 'down', tag: 'desc',
      when: '橘、藍兩線一起往下',
      means: '去槓桿中，常常還有下一段',
      act: '先別急著接，等殺完' },
    { key: 'broke', tag: 'desc',
      when: `兩線深跌，且維持率 &lt; ${MARGIN_FLOOR}% 或融資 ${MARGIN_WIN} 日減 ${-MARGIN_DROP}% 以上`,
      means: '斷頭潮，過去在底部附近（只有 2022、2025 兩段）',
      act: '可以留意、分批，<b>不重押</b>' },
  ];
  const tag = { ok: '<span class="mg-tag mg-tag--ok">驗證過</span>', desc: '<span class="mg-tag">描述</span>' };
  const body = rows.map((r) => `<tr class="mg--${r.key}${r.key === now ? ' is-now' : ''}">
      <th>${mgPill(r.key)}${r.key === now ? '<span class="mg-now">現在</span>' : ''}${r.tag ? tag[r.tag] : ''}
        <span class="mg-when">${r.when}</span></th>
      <td>${r.means}</td><td>${r.act}</td></tr>`).join('');
  const red = mgLine('紅線', MLINE.spread);
  return `<details class="card explain" data-fold="market-guide">
    <summary><h2>怎麼用這張圖 <small>大盤風險的背景燈號</small></h2></summary>
    <div class="lede">每天看三件事：
      <ol class="mg-steps">
        <li>${red}在不在${mgLine('虛線', MLINE.hot)}上</li>
        <li>${red}是不是正在往虛線靠近</li>
        <li>${red}變高是因為${mgLine('橘線', MLINE.margin)}往上衝（散戶加碼），還是${mgLine('藍線', MLINE.taiex)}往下掉、橘線沒跟著掉（散戶逢低接，<b>更危險</b>）</li>
      </ol>
    </div>
    <div class="tbl-wrap"><table class="tbl tbl--text tbl--guide">
      <thead><tr><th>狀況</th><th>代表</th><th>波段操作上可以</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <div class="mg-dont"><b>不要這樣用</b>
      <ul>
        <li><b>看到紅線越過虛線就放空</b>：觸發後平均還是漲的，完整走完的 7 段裡 4 段照漲，提高的是急跌的機率、不是方向</li>
        <li><b>拿來挑個股</b>：這是全市場的融資與指數</li>
        <li><b>只看一天</b>：剛碰到又掉下去的參考價值低，連著幾天站在虛線上比較可靠</li>
      </ul>
    </div>
    <p class="note">比較期間換成 10、15 日結果差不多，5 日太吵、40 日以上太慢。</p>
  </details>`;
}

const corrText = (v) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}`);
const pctCell = (v) => (v === null ? '—' : `<b class="${trend(v)}">${signedPct(v, 2)}</b>`);
const rateCell = (v) => (v === null ? '—' : `${v.toFixed(0)}%`);

function marginRelationCard(x) {
  if (!x.hasIndex) return '';
  const rows = [
    ['同期：融資增減 vs 指數漲跌', x.corr.same, '一起動'],
    ['指數先動 → 之後融資', x.corr.ixLead, '散戶跟著價格進出'],
    ['融資先動 → 之後指數', x.corr.mgLead, '接近 0 就是沒有預測力'],
  ];
  const quad = x.quads.map((q) => {
    const now = q.key === x.current;
    return `<tr><th>${now ? '<b>' : ''}${esc(q.label)}${now ? '</b> ← 現在' : ''}</th>
      <td>${q.rs.length}</td><td>${pctCell(q.avg)}</td><td>${rateCell(q.up)}</td></tr>`;
  }).join('');
  return `<section class="card">
    <h2>融資和大盤的關係 <small>${esc(x.d[0])} ~ ${esc(x.d[x.n])} · ${MARGIN_WIN} 日</small></h2>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>誰跟著誰</th><th>相關係數</th><th>讀法</th></tr></thead>
      <tbody>${rows.map(([a, v, b]) => `<tr><th>${a}</th><td><b>${corrText(v)}</b></td><td>${b}</td></tr>`).join('')}</tbody>
    </table></div>
    <div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>過去 ${MARGIN_WIN} 日的狀況</th><th>天數</th><th>之後 ${MARGIN_WIN} 日指數</th><th>上漲比例</th></tr></thead>
      <tbody>${quad}<tr><th>全部日子</th><td>${x.base.n}</td><td>${pctCell(x.base.avg)}</td><td>${rateCell(x.base.up)}</td></tr></tbody>
    </table></div>
    <p class="note">用選定日以前的資料現算。「之後 ${MARGIN_WIN} 日」是收盤到收盤、不含息；天數是重疊的日子，
      實際上獨立的段落少很多（每組大約十到三十段）。這段期間大多是多頭、空頭只有 2022 年，
      所以這張表是描述，不是買賣訊號。</p>
  </section>`;
}

async function renderMarginBox(box) {
  if (!box) return;
  const [m, t] = await loadMargin();
  const x = m && marginModel(m, t, state.date);
  if (!x) {
    box.innerHTML = '<section class="card"><p class="hint">融資資料還沒有（scripts/fetch_margin.py、build_margin.py）。</p></section>';
    return;
  }
  const from = Math.max(0, x.n + 1 - state.span);
  const labels = x.d.slice(from);
  const cut = (arr) => arr.slice(from, x.n + 1);
  const rebase = (arr) => {
    const first = arr.find((v) => v);
    return arr.map((v) => (v && first ? Math.round((v / first) * 1000) / 10 : null));
  };
  const round1 = (arr) => arr.map((v) => (v === null ? null : Math.round(v * 10) / 10));
  const mt = x.mt[x.n];

  box.innerHTML = `
    <section class="card">
      <h2>融資 <small>${esc(x.d[x.n])} · 上市＋上櫃</small></h2>
      <p class="lede">${marginVerdict(x)}</p>
      <div class="stat-grid">
        <div class="stat"><b>${num(x.amt[x.n], 0)} 億</b><span>融資餘額</span></div>
        <div class="stat"><b class="${trend(x.now)}">${signedPct(x.now)}</b><span>${MARGIN_WIN} 日變化（第 ${x.pct === null ? '—' : x.pct.toFixed(0)} 百分位）</span></div>
        <div class="stat"><b class="${mt < MARGIN_FLOOR ? 'down' : ''}">${num(mt)}%</b><span>大盤融資維持率</span></div>
        <div class="stat"><b>${num(x.sr, 2)}%</b><span>券資比</span></div>
        ${x.sbChg === null ? '' : `<div class="stat"><b class="${trend(x.sbChg)}">${signedPct(x.sbChg)}</b><span>借券賣出 ${MARGIN_WIN} 日（張數）</span></div>`}
      </div>
      <p class="note">百分位是跟 ${esc(x.d[0])} 以來每一天的 ${MARGIN_WIN} 日變化比。維持率官方沒有公布，這裡是
        Σ（各檔融資餘額 × 收盤）÷ 融資金額；剛買進時約 166%，130% 附近開始追繳、斷頭。
        ${state.scope === 'all' ? '' : '融資一律是上市＋上櫃合計，不跟著上面的範圍切換。'}</p>
    </section>
    ${x.hasIndex ? `<section class="card">
      <h2>融資 vs 加權指數 <small>期間第一天 = 100</small></h2>
      <div class="chart-box lwc" id="c-margin-rel"></div>
      <p class="note">兩條線一起走是常態；融資那條明顯跑得比指數快，就是散戶加槓桿的速度超過行情。</p>
    </section>
    <section class="card">
      <h2>${MARGIN_WIN} 日變化 <small>%</small></h2>
      <div class="chart-box lwc" id="c-margin-chg"></div>
      <p class="note">紅線＝融資減指數的差距；灰色虛線＝追價過快的門檻（當天以前所有日子的前
        ${MARGIN_HOT * 100}%，所以會隨時間移動）。紅線越過虛線就是追價過快，回到虛線下就解除。</p>
    </section>
    ${marginGuideCard(x)}` : ''}
    <section class="card">
      <h2>大盤融資維持率 <small>%</small></h2>
      <div class="chart-box lwc" id="c-margin-mt"></div>
      <p class="note">低於 ${MARGIN_FLOOR}% 算斷頭區。五年內最低是 2025-04 的 130%，2022 年兩次低點都在 139% 上下。</p>
    </section>
    ${marginRelationCard(x)}`;

  try {
    const LWC = await LWChart.load();
    if (x.hasIndex) {
      drawLine(LWC, $('#c-margin-rel'), labels, [
        { data: rebase(cut(x.amt)), color: MLINE.margin, label: '融資餘額' },
        { data: rebase(cut(x.ix)), color: MLINE.taiex, label: '加權指數' },
      ], { emptyText: '無資料' });
      drawLine(LWC, $('#c-margin-chg'), labels, [
        { data: round1(cut(x.chg)), color: MLINE.margin, label: `融資 ${MARGIN_WIN} 日` },
        { data: round1(cut(x.ixChg)), color: MLINE.taiex, label: `指數 ${MARGIN_WIN} 日` },
        { data: round1(cut(x.spreads)), color: MLINE.spread, label: '差距（融資 − 指數）' },
        { data: round1(cut(x.hotLines)), color: MLINE.hot, label: '追價過快門檻', dash: [6, 4], thin: true },
      ], { suffix: '%', emptyText: '無資料' });
    }
    drawLine(LWC, $('#c-margin-mt'), labels, [
      { data: cut(x.mt), color: MLINE.mt, label: '維持率' },
    ], { suffix: '%', emptyText: '無資料' });
  } catch (err) {
    box.querySelectorAll('.chart-box').forEach((el) => {
      el.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
    });
  }
}

// --------------------------------------------------------------------------
// 分頁：報價
//
// 追蹤上游產品的公開報價（記憶體、面板、太陽能、鋰電池材料）、原物料成本
// （銅、金、銀、鈀、鋁、原油）與大環境（費半、美元台幣），資料由
// scripts/fetch_quotes.py 抓、scripts/build_quotes.py 算成 data/quotes/。
//
// 三件必須寫在畫面上、不能只寫在註解裡的事：
//   1. 被動元件與功率元件沒有可自動抓的公開成品報價 —— 這一頁給的是它們的上游
//      原料價（銅、銀、鈀、多晶矽），kind 是 cost 不是 price，兩者不能混為一談。
//   2. 報價的點距不等寬：現貨一天一點、合約一個月一點。那是報價自己的節奏，
//      不是資料缺漏，所以每張表都標自己的更新頻率與報價日。
//   3. 族群成交值只算「當天排進成交值前 300 名」的成分股，不是整族的全貌。
//
// 報價與族群要並排看的理由：報價是因，股價與成交值是果，但兩者不會同步——
// 報價漲了資金沒進來，或資金先進來報價才動，都是這一頁想讓人看見的落差。
// --------------------------------------------------------------------------

// value 是 index.json 裡 chg 的鍵；days 是族群成交值要往回推幾個交易日。
// 報價用日曆日算（報價不是每個交易日都動），族群用交易日算，兩者對不齊是必然的，
// 所以畫面上要把「近一月」與「20 個交易日前」兩種說法都寫出來。
const QUOTE_SPANS = [
  { value: 'prev', label: '較前次', days: 1, days_label: '前一個交易日' },
  { value: 'w1', label: '近一週', days: 5, days_label: '5 個交易日前' },
  { value: 'm1', label: '近一月', days: 20, days_label: '20 個交易日前' },
  { value: 'm3', label: '近三月', days: 60, days_label: '60 個交易日前' },
  { value: 'y1', label: '近一年', days: 240, days_label: '240 個交易日前' },
];

const QUOTE_CHART_SPANS = [
  { value: 90, label: '90 天' },
  { value: 365, label: '一年' },
  { value: 0, label: '全部' },
];

// kind 決定這條數字能不能被當成「這一族產品的報價」來讀。
const QUOTE_KINDS = {
  price: { label: '成品報價', tag: '' },
  cost: { label: '成本指標', tag: '成本' },
  index: { label: '指數／匯率', tag: '大環境' },
};

const CUR_NAMES = { USD: '美元', RMB: '人民幣', USX: '美分', TWD: '台幣', EUR: '歐元', JPY: '日圓' };

// 報價與族群成交值要疊在同一張圖上，兩條線的顏色不能跟排名／大盤那組撞。
const QLINE = { quote: '#f79009', theme: '#2f6fed' };

const SPARK_MAX = 60;          // 迷你走勢最多畫幾個點，再多在 68px 寬裡也看不出來

/** 統計格的標籤塞不下整個品項名時切短。切掉的地方要留刪節號，不然看起來像原本就叫那個名字。 */
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function loadQuoteIndex() {
  // 報價的更新頻率與交易日無關（合約價半個月才動一次），一律抓最新的目錄，
  // 序列檔則是內容幾乎不變的大檔，照常吃快取。
  if (!state.quotes) state.quotes = getJSON(`${DATA}/quotes/index.json`, { cache: 'reload' });
  return state.quotes;
}

function loadQuoteSeries(cat) {
  if (!state.quoteSeries.has(cat)) {
    state.quoteSeries.set(cat, getJSON(`${DATA}/quotes/series/${cat}.json`).catch(() => null));
  }
  return state.quoteSeries.get(cat);
}

/** 報價的位數要跟著級距走：0.33 元的電池片與 4,405 元的黃金不能用同一種格式。 */
function quoteNum(v) {
  if (v === null || v === undefined) return '—';
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 0 : abs >= 100 ? 1 : abs >= 10 ? 2 : 3;
  return v.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 幣別與單位合成一句。單位裡已經寫了幣別（「美元／顆」）就不要再重複一次。 */
function quoteUnit(item) {
  const cur = CUR_NAMES[item.cur] || item.cur || '';
  if (!item.unit) return cur;
  if (!cur || item.unit.includes(cur)) return item.unit;
  return `${cur} ${item.unit}`;
}

const quoteSpanSpec = () =>
  QUOTE_SPANS.find((s) => s.value === state.quoteSpan) || QUOTE_SPANS[2];

/** 某個期間的漲跌幅；那個期間湊不出基準（序列還太短）就回 null。 */
function quoteChg(item, key = state.quoteSpan) {
  const v = item.chg ? item.chg[key] : undefined;
  return v === undefined || v === null ? null : v;
}

/**
 * 迷你走勢。只有兩個點以上才畫得出線，一個點的品項留白 ——
 * 畫一條平的假線會讓人以為那個報價這段時間沒有動過。
 */
function sparkline(values) {
  const w = 68;
  const h = 24;
  const pts = values.length > SPARK_MAX ? values.slice(-SPARK_MAX) : values;
  if (pts.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"></svg>`;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const line = pts
    .map((v, i) => {
      const x = 1 + (i / (pts.length - 1)) * (w - 2);
      const y = h - 1 - ((v - min) / span) * (h - 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return `<svg class="spark ${trend(pts[pts.length - 1] - pts[0])}" viewBox="0 0 ${w} ${h}"
    preserveAspectRatio="none" aria-hidden="true"><polyline points="${line}"/></svg>`;
}

function quoteRow(item, values, { withTable = true } = {}) {
  const chg = quoteChg(item);
  const kind = QUOTE_KINDS[item.kind] || QUOTE_KINDS.price;
  const sub = [withTable ? item.table : '', quoteUnit(item), kind.tag].filter(Boolean).join(' · ');
  return `<a class="row row--quote" href="#/quote/${encodeURIComponent(item.id)}">
    <div class="ident">
      <span class="name">${esc(item.name)}</span>
      <span class="code">${esc(sub)}</span>
    </div>
    ${sparkline(values)}
    <div class="figures">
      <span class="value">${quoteNum(item.last.v)}</span>
      <span class="price"><em class="${trend(chg)}">${signedPct(chg, 2)}</em> ${esc(quoteSpanSpec().label)}</span>
    </div>
  </a>`;
}

/**
 * 報價清單。手機一列是「名稱＋迷你走勢＋數字」，桌面把擠在名稱底下那行小字（來源
 * 表、單位、類別）拆成欄——同一張卡裡的品項單位常常不一樣（美元／噸 與 人民幣／片
 * 並排），單位成欄才看得出「這兩個數字不能直接比大小」。
 *
 * valuesOf 給迷你走勢的序列；withTable 為假時來源表寫在卡片標題上，不再出一欄。
 */
const quoteList = (items, valuesOf, { withTable = true } = {}) => listOf(items,
  (item) => quoteRow(item, valuesOf(item), { withTable }),
  () => ({
    href: (item) => `#/quote/${encodeURIComponent(item.id)}`,
    cols: [
      col('品項', W.title, 'w-name', (item) => esc(item.name)),
      ...(withTable
        ? [col('來源表', W.text, 'w-ind', (item) => esc(item.table))] : []),
      col('單位', W.text, 'w-ind', (item) => esc(quoteUnit(item))),
      col('類別', W.kind, 'w-ind',
        (item) => esc((QUOTE_KINDS[item.kind] || QUOTE_KINDS.price).label)),
      col('走勢', W.spark, 'w-spark', (item) => sparkline(valuesOf(item))),
      col('最新', W.price, 'w-num w-val', (item) => quoteNum(item.last.v)),
      col('報價日', W.date, 'w-num w-streak', (item) => esc(item.last.d)),
      col(quoteSpanSpec().label, W.pct, 'w-num', (item) => {
        const chg = quoteChg(item);
        return chg === null ? '—' : `<em class="${trend(chg)}">${signedPct(chg, 2)}</em>`;
      }),
    ],
  }));

/**
 * 這一頁的一句話。挑的是「這個期間誰動得最多」——報價的意義在變化，
 * 不在絕對值（0.33 人民幣的電池片與 4,405 美元的黃金比大小毫無意義）。
 */
function quoteSay(items, movers, latest) {
  const spec = quoteSpanSpec();
  const graded = items.filter((i) => quoteChg(i) !== null);
  const up = graded.filter((i) => quoteChg(i) > 0).length;
  const down = graded.filter((i) => quoteChg(i) < 0).length;
  const top = movers.up[0] || null;
  const bottom = movers.down[0] || null;
  const costs = items.filter((i) => i.kind !== 'price').length;

  const stats = [
    { b: pair(up, down), span: `${esc(spec.label)}漲／跌（項）` },
    ...(top ? [{ b: signedPct(quoteChg(top), 1), span: esc(clip(top.name, 18)), cls: 'up' }] : []),
    ...(bottom ? [{ b: signedPct(quoteChg(bottom), 1), span: esc(clip(bottom.name, 18)), cls: 'down' }] : []),
    { b: `${items.length - costs} / ${items.length}`, span: '成品報價／全部品項' },
  ];

  const sentence = graded.length
    ? `以 ${esc(spec.label)}計，${items.length} 個追蹤品項裡有 ${graded.length} 項算得出變化，
       ${tint(1, `${up} 項在漲`)}、${tint(-1, `${down} 項在跌`)}${
        top ? `；漲最多的是 <b>${esc(top.name)}</b> ${tint(quoteChg(top), signedPct(quoteChg(top), 2))}` : ''}${
        bottom ? `，跌最多的是 <b>${esc(bottom.name)}</b> ${tint(quoteChg(bottom), signedPct(quoteChg(bottom), 2))}` : ''}。`
    : `${items.length} 個追蹤品項都還算不出 ${esc(spec.label)}的變化 ——
       TrendForce 的免費頁只給現在那一筆，歷史要靠每天累積（或先跑
       <code>scripts/backfill_quotes.py</code> 從網頁典藏館補一段）。`;

  const note = `被動元件（MLCC／晶片電阻）與功率元件（MOSFET／IGBT／SiC）沒有可自動抓的
    公開成品報價，這一頁能給的是它們的上游原料價：銅、銀、鈀與多晶矽，標成「成本」的那些。
    原料漲不等於成品漲得動 —— 漲價能不能轉嫁出去是另一件事，這一頁不回答那個問題。`;

  return takeaway(sentence, `最新報價日 ${latest}`, stats, note);
}

function quoteMovers(items) {
  const graded = items.filter((i) => quoteChg(i) !== null);
  const sorted = graded.slice().sort((a, b) => quoteChg(b) - quoteChg(a));
  return {
    up: sorted.filter((i) => quoteChg(i) > 0),
    down: sorted.filter((i) => quoteChg(i) < 0).reverse(),
  };
}

/**
 * 報價 × 族群。把每個大族群的「報價變化」與「這一族在台股的資金與價格反應」擺在一起。
 *
 * 報價取中位數而不是平均：同一族裡 DDR5 與 DDR3 的漲幅可以差一個數量級，
 * 平均會被單一品項帶著跑，中位數講的是「這一族大多數品項在做什麼」。
 *
 * 族群成交值取當天排進前 300 名的成分股合計 —— 名單外的個股本站沒有資料，
 * 所以這個數字是「這一族在榜上的部分」，不是整族的全貌。
 */
async function quoteThemeRows(items, spec) {
  if (!hasThemes()) return null;

  const buckets = new Map();
  for (const item of items) {
    for (const pair of item.themes || []) {
      const [group, sub] = pair;
      let bucket = buckets.get(group);
      if (!bucket) buckets.set(group, (bucket = { subs: new Set(), items: [] }));
      bucket.subs.add(sub);
      bucket.items.push(item);
    }
  }
  if (!buckets.size) return null;

  const baseDate = dateBack(spec.days);
  const [today, base] = await Promise.all([loadDaily(state.date), loadDaily(baseDate)]);
  const poolOf = (payload) =>
    new Map(payload ? payload.stocks.filter((s) => s.rank <= KEPT).map((s) => [s.code, s]) : []);
  const pool = poolOf(today);
  const basePool = poolOf(base);

  const rows = [];
  for (const [group, bucket] of buckets) {
    const codes = new Set();
    for (const sub of bucket.subs) for (const code of themeCodes(group, sub)) codes.add(code);
    const onBoard = [...codes].filter((c) => pool.has(c));
    const value = onBoard.reduce((n, c) => n + pool.get(c).value, 0);
    const baseOn = [...codes].filter((c) => basePool.has(c));
    const baseValue = baseOn.reduce((n, c) => n + basePool.get(c).value, 0);
    const moves = bucket.items
      .map((i) => quoteChg(i))
      .filter((v) => v !== null)
      .sort((a, b) => a - b);
    rows.push({
      group,
      quotes: bucket.items.length,
      graded: moves.length,
      mid: moves.length ? moves[(moves.length - 1) >> 1] : null,
      kinds: new Set(bucket.items.map((i) => i.kind)),
      value,
      // 金額增減而不是百分比：基準日沒進榜的成分股讓分母變得很小，
      // 百分比會被「進榜」本身放大成 +4700%，那不是資金真的變成 48 倍。
      flow: baseOn.length ? value - baseValue : null,
      chg: weightedChange(onBoard, pool),
      onBoard: onBoard.length,
      baseOn: baseOn.length,
      codes: codes.size,
    });
  }

  rows.sort((a, b) => {
    if (a.mid === null) return 1;
    if (b.mid === null) return -1;
    return Math.abs(b.mid) - Math.abs(a.mid);
  });
  return { rows, baseDate };
}

function quoteThemeCard(pack, spec) {
  if (!pack || !pack.rows.length) return '';
  const rows = pack.rows.map((r) => {
    const onlyCost = !r.kinds.has('price');
    return `<div class="row row--theme">
      <div class="ident">
        <span class="name">${esc(r.group)}</span>
        <span class="code">${r.quotes} 個品項${onlyCost ? '（只有成本指標）' : ''}
          · 榜上 ${r.onBoard}／${r.codes} 檔${r.baseOn === r.onBoard ? '' : `（基準日 ${r.baseOn} 檔）`}</span>
      </div>
      <div class="figures">
        <span class="value"><em class="${trend(r.mid)}">${signedPct(r.mid, 2)}</em></span>
        <span class="price">報價中位數</span>
      </div>
      <div class="figures">
        <span class="value"><em class="${trend(r.flow)}">${
          r.flow === null ? '—' : `${r.flow > 0 ? '+' : '-'}${okuText(Math.abs(r.flow))}`}</em></span>
        <span class="price">成交值 ${okuText(r.value)}</span>
      </div>
      <div class="figures">
        <span class="value"><em class="${trend(r.chg)}">${signedPct(r.chg, 2)}</em></span>
        <span class="price">加權漲跌</span>
      </div>
    </div>`;
  });
  return `<section class="card">
    <h2>報價 × 族群 <small>${esc(spec.label)}</small></h2>
    ${rows.join('')}
    <p class="note">左邊是報價（${esc(spec.label)}，取該族群所有品項的中位數），
      右邊三格是這一族在台股的反應：對比 ${esc(pack.baseDate || '—')}（${esc(spec.days_label)}）的
      成交值增減、${state.date} 的成交值，以及成交值加權漲跌幅。
      增減用金額不用百分比：成交值只含當天排進前 300 名的成分股，基準日在榜的檔數
      不一樣時（括號裡標出來的那些），百分比會被「進榜」本身放大成幾千 %。
      報價與成交值的期間也對不齊 —— 報價按日曆日算、成交值按交易日算，
      而報價本身不是每個交易日都會更新。</p>
  </section>`;
}

async function renderQuoteList(view, index) {
  const spec = quoteSpanSpec();
  const catPills = [
    { value: 'all', label: '全部' },
    ...index.cats.map((c) => ({ value: c.key, label: c.name })),
  ];
  const known = new Set(index.cats.map((c) => c.key));
  if (state.quoteCat !== 'all' && !known.has(state.quoteCat)) state.quoteCat = 'all';
  const inCat = state.quoteCat === 'all'
    ? index.items
    : index.items.filter((i) => i.cat === state.quoteCat);
  // stale 是「已經不在最新那張表上」的品項（見 build_quotes.py 的 mark_stale）。
  // 回補歷史一定會撈到一批停止報價的舊規格，混在清單裡看起來就像今天的數字。
  const picked = inCat.filter((i) => !i.stale);
  const retired = inCat.filter((i) => i.stale);

  // 迷你走勢要序列，序列一個品類一個檔；篩掉的品類就不必抓
  const cats = [...new Set(picked.map((i) => i.cat))];
  const loaded = await Promise.all(cats.map((c) => loadQuoteSeries(c)));
  const seriesByCat = new Map(cats.map((c, i) => [c, loaded[i]]));
  const valuesOf = (item) => {
    const series = seriesByCat.get(item.cat);
    if (!series || !series.items[item.id]) return [];
    return series.items[item.id].map((p) => p[1]);
  };

  const movers = quoteMovers(picked);
  const themePack = await quoteThemeRows(picked, spec);

  // 一張表一張卡：同一張表的所有品項共用報價日與更新頻率，寫在卡片標題上就好
  const byTable = new Map();
  for (const item of picked) {
    const key = `${item.cat}|${item.table}`;
    if (!byTable.has(key)) byTable.set(key, []);
    byTable.get(key).push(item);
  }

  const catName = (key) => (index.cats.find((c) => c.key === key) || {}).name || key;
  const tableCards = [...byTable.entries()].map(([key, group]) => {
    const [cat, table] = key.split('|');
    const asof = group.reduce((a, b) => (b.last.d > a ? b.last.d : a), group[0].last.d);
    const rows = quoteList(
      group.slice().sort((a, b) => (quoteChg(b) ?? -Infinity) - (quoteChg(a) ?? -Infinity)),
      valuesOf, { withTable: false });
    // 金屬與指數的「表」就是品類本身（一個品類一張卡），不要印成「金屬原料 · 金屬原料」
    const title = table === catName(cat) ? table : `${catName(cat)} · ${table}`;
    return listCard(title,
      `報價日 ${asof} · ${group[0].freq}更新 · ${group.length} 項`, rows);
  });

  const moverRows = (list, n = 6) => quoteList(list.slice(0, n), valuesOf);

  view.innerHTML = `
    <div class="controls">${pills('quotecat', catPills, state.quoteCat)}</div>
    <div class="controls">${pills('quotespan', QUOTE_SPANS, state.quoteSpan)}</div>
    ${quoteSay(picked, movers, index.latest)}
    ${quoteThemeCard(themePack, spec)}
    ${listCard('漲最多', `${spec.label} · 取前 6 項`, moverRows(movers.up), '這個期間沒有品項在漲')}
    ${listCard('跌最多', `${spec.label} · 取前 6 項`, moverRows(movers.down), '這個期間沒有品項在跌')}
    ${tableCards.join('')}
    ${retired.length ? `<section class="card">
      <h2>已停止報價 <small>${retired.length} 個品項</small></h2>
      ${quoteList(retired.slice().sort((a, b) => (a.last.d < b.last.d ? 1 : -1)), valuesOf)}
      <p class="note">這些品項在最新的表上已經找不到（規格換代或下架），最後一筆報價
        停在各自標的日期。序列還留著，點進去看得到當時的走勢，但它們不列入上面的漲跌
        統計 —— 停更的數字混進「今天在漲的有幾項」就沒有意義了。</p>
    </section>` : ''}
    <details class="card explain" data-fold="quote-source">
      <summary><h2>資料來源 <small>都是可公開瀏覽的頁面</small></h2></summary>
      ${index.cats.map((c) => `<div class="row row--quote">
        <div class="ident">
          <span class="name">${esc(c.name)}</span>
          <span class="code">${esc(c.source)} · ${c.n} 項${
            c.retired ? `（另 ${c.retired} 項已停更）` : ''} · 最新 ${esc(c.latest)}</span>
        </div>
        <div class="figures"><span class="price">${esc((QUOTE_KINDS[c.kind] || {}).label || '')}</span></div>
      </div>`).join('')}
      <p class="note">記憶體、面板、太陽能與鋰電池材料取自 TrendForce 的免費價格頁；
        金屬、能源與指數取自 Yahoo Finance 的日線。免費頁只顯示最新一筆，
        所以歷史是本站自己每天累積的，起點就是開始追蹤的那一天。
        目錄更新於 ${esc((index.updated || '').slice(0, 16).replace('T', ' '))}。</p>
    </details>`;
}

/**
 * 單一品項。上面是報價自己的走勢，下面把它與對應族群的成交值疊在一起。
 *
 * 兩條線都換算成「以區間第一天為 100」的指數才疊得起來：一邊是美元／顆，
 * 一邊是億元，共用一個縱軸只會讓其中一條變成貼著軸的直線。
 */
async function renderQuoteItem(view, index, rawId) {
  const id = decodeURIComponent(rawId);
  const item = (index.items || []).find((i) => i.id === id);
  if (!item) {
    view.innerHTML = `<p class="hint">找不到這個報價品項。<br><a class="linky" href="#/quote">回報價清單</a></p>`;
    return;
  }

  const series = await loadQuoteSeries(item.cat);
  const raw = series && series.items[id] ? series.items[id] : [];
  const all = raw.map(([i, v]) => ({ d: series.dates[i], v }));
  const span = state.quoteChart;
  const floor = span && all.length
    ? new Date(new Date(all[all.length - 1].d).getTime() - span * 86400000).toISOString().slice(0, 10)
    : '';
  const points = floor ? all.filter((p) => p.d >= floor) : all;

  const values = points.map((p) => p.v);
  const high = values.length ? Math.max(...values) : null;
  const low = values.length ? Math.min(...values) : null;
  const kind = QUOTE_KINDS[item.kind] || QUOTE_KINDS.price;
  const cat = (index.cats || []).find((c) => c.key === item.cat) || {};

  const stats = [
    { b: quoteNum(item.last.v), span: `最新（${esc(item.last.d)}）` },
    { b: signedPct(quoteChg(item, 'prev'), 2), span: '較前次', cls: trend(quoteChg(item, 'prev')) },
    { b: signedPct(quoteChg(item, 'm1'), 2), span: '近一月', cls: trend(quoteChg(item, 'm1')) },
    { b: signedPct(quoteChg(item, 'y1'), 2), span: '近一年', cls: trend(quoteChg(item, 'y1')) },
  ];

  const themeText = (item.themes || []).map(([g, s]) => `${g}／${s}`).join('、');

  view.innerHTML = `
    <section class="card">
      <h2>${esc(item.name)} <small>${esc(cat.name || item.cat)} · ${esc(item.table)}</small></h2>
      <div class="stat-grid">${stats
        .map((s) => `<div class="stat"><b class="${s.cls || ''}">${s.b}</b><span>${s.span}</span></div>`)
        .join('')}</div>
      <p class="note">單位 ${esc(quoteUnit(item))} · ${esc(item.freq)}更新 ·
        ${item.n} 個報價日（${esc(item.first)} 起）· ${esc(kind.label)}
        ${item.why ? `<br>${esc(item.why)}。` : ''}
        ${themeText ? `<br>對應族群：${esc(themeText)}` : ''}</p>
    </section>
    <div class="controls">${pills('quotechart', QUOTE_CHART_SPANS, state.quoteChart)}</div>
    <section class="card">
      <h2>報價走勢 <small>${esc(quoteUnit(item))}</small></h2>
      <div class="chart-box lwc" id="c-quote"></div>
      <p class="note">${points.length >= 2
        ? `區間高 ${quoteNum(high)}、低 ${quoteNum(low)}，目前在區間的 ${
            high === low ? '—' : `${(((item.last.v - low) / (high - low)) * 100).toFixed(0)}%`} 位置。
           點距不等寬：${esc(item.freq)}更新的報價就是${esc(item.freq)}一個點。`
        : '只有一個報價日，畫不出走勢。TrendForce 的免費頁只給最新一筆，歷史要靠每天累積。'}</p>
    </section>
    <section class="card" id="quote-vs">
      <h2>報價 × 族群成交值 <small>以區間首日為 100</small></h2>
      <div class="chart-box lwc" id="c-quote-vs"></div>
      <p class="note">兩條線的單位不同（一邊是報價、一邊是億元），所以都換算成
        以區間第一天為 100 的指數。報價在下一次更新之前維持不變（畫成水平段），
        族群成交值只含當天排進前 300 名的成分股，沒進榜的日子斷線。</p>
    </section>
    <p class="hint"><a class="linky" href="#/quote">← 回報價清單</a>
      ${cat.url ? `<a class="linky" href="${esc(cat.url)}" target="_blank" rel="noopener">來源頁</a>` : ''}</p>`;

  let LWC;
  try {
    LWC = await LWChart.load();
  } catch (err) {
    view.querySelectorAll('.chart-box').forEach((box) => {
      box.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
    });
    return;
  }

  drawLine(LWC, $('#c-quote'), points.map((p) => p.d), [
    { data: values, color: QLINE.quote, label: item.name },
  ], { emptyText: '無報價' });

  await drawQuoteVsTheme(LWC, item, points);
}

/** 把報價與族群成交值疊在交易日軸上。族群對不起來時整張卡收起來，不要留一張空圖。 */
async function drawQuoteVsTheme(LWC, item, points) {
  const box = $('#quote-vs');
  if (!box) return;
  const all = item.themes || [];
  if (!all.length || !hasThemes() || points.length < 2) {
    box.hidden = true;
    return;
  }
  // 一個報價可以對應到好幾個族群（白銀既是 MLCC 端電極也是太陽能銀漿），
  // 但圖上只畫一條線 —— 那就只能是第一個大族群，而且加總的範圍要跟圖例上寫的一致。
  const primary = all[0][0];
  const themes = all.filter(([group]) => group === primary);
  const others = [...new Set(all.map(([group]) => group))].filter((g) => g !== primary);

  const dates = state.index.dates;
  const from = points[0].d;
  const axis = dates.filter((d) => d >= from && d <= state.date);
  if (axis.length < 2) {
    box.hidden = true;
    return;
  }

  const totals = await themeTotalsOnAxis(themes, axis);
  if (!totals || !totals.some((v) => v !== null)) {
    box.hidden = true;
    return;
  }

  const quoteLine = indexTo100(stepOnto(axis, points.map((p) => p.d), points.map((p) => p.v)));
  drawLine(LWC, $('#c-quote-vs'), axis, [
    { data: quoteLine, color: QLINE.quote, label: `${item.name}（報價）` },
    { data: indexTo100(totals), color: QLINE.theme, label: `${primary} 成交值` },
  ], { emptyText: '無資料' });

  if (others.length) {
    const note = box.querySelector('.note');
    if (note) {
      note.insertAdjacentHTML('beforeend',
        `<br>這個報價也對應到 ${esc(others.join('、'))}，圖上只畫第一個（${esc(primary)}）。`);
    }
  }
}

/** 該族群（含所有對應子族群）在指定交易日軸上的成交值合計，單位億元。 */
async function themeTotalsOnAxis(themes, axis) {
  const codes = new Set();
  for (const [group, sub] of themes) for (const code of themeCodes(group, sub)) codes.add(code);
  if (!codes.size) return null;

  const want = new Set(axis);
  const totals = new Map();
  const years = [...new Set(axis.map((d) => d.slice(0, 4)))].sort();
  for (const year of years) {
    const hist = await loadHistory(year);
    for (const code of codes) {
      const entry = hist.stocks[code];
      if (!entry) continue;
      for (const [i, , value] of entry.p) {
        const date = hist.dates[i];
        if (want.has(date)) totals.set(date, (totals.get(date) || 0) + value);
      }
    }
  }
  return axis.map((d) => (totals.has(d) ? Math.round(totals.get(d) * 10) / 10 : null));
}

/**
 * 把稀疏的報價鋪到交易日軸上：每一天取「當天或之前最後一筆」。
 * 合約價一個月才動一次，不鋪的話一年只有 12 個點、跟成交值那條完全對不起來。
 */
function stepOnto(axis, days, values) {
  const out = [];
  let at = -1;
  for (const date of axis) {
    while (at + 1 < days.length && days[at + 1] <= date) at += 1;
    out.push(at >= 0 ? values[at] : null);
  }
  return out;
}

/** 換算成「以第一個有值的點為 100」的指數，兩種單位才疊得起來。 */
function indexTo100(arr) {
  const first = arr.find((v) => v !== null && v !== undefined);
  if (!first) return arr.map(() => null);
  return arr.map((v) => (v === null || v === undefined ? null : Math.round((v / first) * 1000) / 10));
}

async function renderQuote(view, id) {
  let index;
  try {
    index = await loadQuoteIndex();
  } catch (err) {
    state.quotes = null;      // 讓下一次進來還會再試一次，不要記住這次的失敗
    view.innerHTML = `<p class="hint">還沒有報價資料（${esc(err.message)}）。<br>
      請先執行 <code>scripts/fetch_quotes.py</code> 與 <code>scripts/build_quotes.py</code>。</p>`;
    return;
  }
  if (!index || !Array.isArray(index.items) || !index.items.length) {
    view.innerHTML = '<p class="hint">報價目錄是空的，請重新執行 scripts/build_quotes.py。</p>';
    return;
  }
  if (id) await renderQuoteItem(view, index, id);
  else await renderQuoteList(view, index);
}

// --------------------------------------------------------------------------
// 分頁四：任兩日對照
// --------------------------------------------------------------------------
async function renderCompare(view, params) {
  const dates = state.index.dates;
  const dateB = params.get('b') || state.date;
  const dateA = params.get('a') || dateBack(20, dateB) || dates[0];
  const options = (selected) =>
    dates.slice().reverse().map((d) => `<option value="${d}" ${d === selected ? 'selected' : ''}>${d}</option>`).join('');

  view.innerHTML = `
    <div class="controls">
      <select id="cmp-a" aria-label="基準日">${options(dateA)}</select>
      <select id="cmp-b" aria-label="比較日">${options(dateB)}</select>
    </div>
    <div id="cmp-body"><p class="hint">載入中…</p></div>`;

  const go = () => {
    location.hash = `#/compare?a=${$('#cmp-a').value}&b=${$('#cmp-b').value}`;
  };
  $('#cmp-a').addEventListener('change', go);
  $('#cmp-b').addEventListener('change', go);

  if (dateA === dateB) {
    $('#cmp-body').innerHTML = '<p class="hint">請選擇兩個不同的日期。</p>';
    return;
  }
  const [a, b] = await Promise.all([loadDaily(dateA), loadDaily(dateB)]);
  const [older, newer] = dateA < dateB ? [a, b] : [b, a];
  $('#cmp-body').innerHTML = diffSections(newer, older, older.date, newer.date);
}

// --------------------------------------------------------------------------
// 頁內切換：被併在一起的幾頁，頂上一排「家族」切換
//
// 導覽從 38 項收成 28 項，收掉的那幾頁（異動、站穩、週月、對照、法人、連買、流向、
// 爆量／均線／MACD／RSI）**路由一個都沒刪**——書籤、分享連結、別頁連過來的網址照舊
// 打得開，只是不在導覽上，改由這一排切過去。每一顆就是原本的路由，切換時網址照樣
// 變成 #/moves，所以「回上一頁」與書籤都不受影響。
//
// 這一排是**換頁**，不是篩選，所以長相刻意跟篩選的藥丸不同：一整條相連的分段鈕，
// 而且用 <a> 不用 .pill——全站的 .pill 點了會被委派去改 state 再 render()，
// 跟 hashchange 疊在一起就是同一頁畫兩次。
//
// 由 render() 在每一頁畫完之後補到最上面（familyBar），不用改各頁的 render 函式：
// 那些函式有好幾條提早 return 的路（資料不足、沒有資料），每一條都得記得加。
// --------------------------------------------------------------------------
const FAMILIES = [
  { label: '成交值排行', items: [
    { v: 'rank', label: '今日榜' }, { v: 'moves', label: '異動', also: ['compare'] },
    { v: 'streak', label: '站穩' }, { v: 'period', label: '週／月' }] },
  { label: '法人買賣超', items: [
    { v: 'instirank', label: '排行' }, { v: 'insti', label: '土洋同買／對作' },
    { v: 'instirun', label: '連買連賣' }] },
  { label: '族群資金', items: [
    { v: 'sector', label: '表格' }, { v: 'flow', label: '地圖' }] },
  { label: '技術選股', items: [
    { v: 'combo', label: '組合條件' }, { v: 'burst', label: '爆量' }, { v: 'ma', label: '均線' },
    { v: 'macd', label: 'MACD' }, { v: 'rsi', label: 'RSI' }] },
  // 研究：索引頁與唯一一份整頁的研究（進榜後表現）。其他研究在各自的頁裡，從索引點過去
  { label: '研究', items: [
    { v: 'research', label: '索引' }, { v: 'entry', label: '進榜後表現' }] },
];

/*
 * 技術選股的「常用」捷徑：一鍵把條件換成單一指標頁最常看的那一種，其他排清回「不限」
 * （近 N 日那一排是參數，保留使用者自己選的）。值都取自 COMBO_CONDS 的選項。
 */
const COMBO_PRESETS = [
  { key: 'burst', label: '爆量', picks: { vh: '20', bar: 'red' } },
  { key: 'ma', label: '站上 20 日線', picks: { ma: 'u20' } },
  { key: 'macd', label: 'MACD 黃金交叉', picks: { macd: 'up' } },
  { key: 'rsi', label: 'RSI 上穿 50', picks: { rsi: '50up' } },
  { key: 'none', label: '清空條件', picks: {} },
];

/** 套用捷徑之後的完整條件（除了天數，其他排全部重設） */
function comboPresetPicks(preset) {
  const picks = { days: state.combo.days };
  for (const cond of COMBO_CONDS) if (cond.key !== 'days') picks[cond.key] = preset.picks[cond.key] || '';
  return picks;
}

const comboPresetOn = (preset) => COMBO_CONDS.every((c) => c.key === 'days'
  || (state.combo[c.key] || '') === (preset.picks[c.key] || ''));

function familyBarHTML(view) {
  const fam = FAMILIES.find((f) => f.items.some((t) => t.v === view || (t.also || []).includes(view)));
  if (!fam) return '';
  const seg = fam.items.map((t) => {
    const on = t.v === view || (t.also || []).includes(view);
    return `<a class="family__item${on ? ' is-on' : ''}" href="#/${t.v}"${on ? ' aria-current="page"' : ''}>${esc(t.label)}</a>`;
  }).join('');

  let extra = '';
  // 對照（任選兩天）是異動的延伸：異動固定比 1／5／20 日前，想比別的日子就到這裡
  if (view === 'moves') {
    extra = '<a class="linky family__more" href="#/compare">自訂對比日 →</a>';
  } else if (view === 'compare') {
    extra = '<span class="family__note">自訂對比日：任選兩個交易日比進出榜</span>';
  }

  let presets = '';
  if (view === 'combo') {
    presets = `<div class="family__presets"><b>常用</b><div class="pills">${COMBO_PRESETS
      .map((p) => `<button class="pill ${p.key !== 'none' && comboPresetOn(p) ? 'active' : ''}"
        data-combopreset="${p.key}">${esc(p.label)}</button>`).join('')}</div></div>
      <p class="note family__tip">明天臨界價與 RSI 回測只在單一指標頁：點上面那排的爆量、均線、MACD、RSI。</p>`;
  }

  return `<nav class="family" aria-label="${esc(fam.label)}">
    <div class="family__seg">${seg}</div>${extra}</nav>${presets}`;
}

/** 補到這一頁最上面；同一頁重畫時已經有了就換掉，不疊兩排 */
// --------------------------------------------------------------------------
// 歷史回測：每個選股頁頂上一張收合的卡，寫這一頁的訊號過去 20 日跟同群比的結果
//
// 數字來自 scripts/backtest_signals.py --json（data/signal_stats.json，不在每日排程裡，手動更新）。
// 有反向訊號的一律連多空對照一起列：法人單日買超或賣超 ≥0.3 億的股票不論方向都跑贏法人檔全體，
// 只看一邊會把「這群股票本來就比較會漲」誤當成訊號的功勞（BACKTEST.md「方法」的多空對照）。
// --------------------------------------------------------------------------
const BT_VIEWS = {
  rank: { rows: ['新進前 200', '成交值前 300 名全體（流動性基準）'] },
  moves: { rows: ['新進前 200', '名次一天跳升 ≥100'] },
  streak: { rows: ['新進前 200'] },
  burst: { rows: ['爆量收紅（≥5千張、20 日量新高）', '爆量收紅（≥5千張、60 日量新高）', '爆量收黑（≥5千張、20 日量新高）'],
    pairs: ['爆量收紅（≥5千張、20 日量新高） − 爆量收黑（≥5千張、20 日量新高）'] },
  ma: { rows: ['四線全上（狀態）', '剛變四線全上', '站上 MA20', '站上 MA60', '剛變四線全下', '跌破 MA20'],
    pairs: ['剛變四線全上 − 剛變四線全下', '站上 MA20 − 跌破 MA20'] },
  macd: { rows: ['MACD 黃金交叉', 'MACD 零軸下黃金交叉', 'MACD 死亡交叉'], pairs: ['MACD 黃金交叉 − MACD 死亡交叉'] },
  combo: { rows: ['四線全上（狀態）', 'MACD 黃金交叉', '爆量收紅（≥5千張、20 日量新高）', '站上 MA20'] },
  insti: { rows: ['土洋同買（各 ≥0.3 億）', '投信買、外資賣（各 ≥0.3 億）', '土洋同賣（各 ≥0.3 億）'],
    pairs: ['土洋同買（各 ≥0.3 億） − 土洋同賣（各 ≥0.3 億）'] },
  instirank: { rows: ['外資買超 ≥0.3 億', '投信買超 ≥0.3 億', '投信買超 ≥1 億', '外資逆勢買超（買 ≥0.3 億、收黑）',
    '外資賣超 ≥0.3 億', '投信賣超 ≥0.3 億'],
  pairs: ['外資買超 ≥0.3 億 − 外資賣超 ≥0.3 億', '投信買超 ≥0.3 億 − 投信賣超 ≥0.3 億'] },
  instirun: { rows: ['外資剛滿連買 5 天', '外資剛滿連賣 5 天'], pairs: ['外資剛滿連買 5 天 − 外資剛滿連賣 5 天'] },
  radar: { rows: ['土洋同買（各 ≥0.3 億）', '外資力道 ≥3 倍（且 ≥0.3 億）', '外資逆勢買超（買 ≥0.3 億、收黑）'],
    pairs: ['土洋同買（各 ≥0.3 億） − 土洋同賣（各 ≥0.3 億）'] },
  holders: { rows: ['400 張大戶週增幅前 10%', '股東人數週減幅前 10%', '400 張大戶週減幅前 10%'] },
  structure: { rows: ['回踩守住（k5）', '突破（k5）', '突破失敗（k5）', '破位（k5）', '反彈受阻（k5）', '破位失敗（k5）'],
    pairs: ['突破（k5） − 破位（k5）', '回踩守住（k5） − 反彈受阻（k5）'] },
  sector: { rows: ['5 日最強 3 個題材族群的成分股', '5 日最弱 3 個題材族群的成分股', '5 日最強 3 個官方產業的成分股'],
    pairs: ['5 日最強 3 個題材族群的成分股 − 5 日最弱 3 個題材族群的成分股'] },
};
BT_VIEWS.flow = BT_VIEWS.sector;

const BT_UNI = { all: '全市場普通股', top300: '成交值前 300 名', insti: '法人名單', elec: '電子股',
  theme: '題材成分股', ind: '產業成分股' };

let btStats = null;
function loadSignalStats() {
  if (!btStats) btStats = getJSON(`${DATA}/signal_stats.json`).catch(() => null);
  return btStats;
}

/** 一個訊號的一句話結論：t 不到 2 就是看不出來，不管平均是正是負 */
function btVerdict(r) {
  if (Math.abs(r.t) < 2) return { cls: 'flat', text: '看不出效果' };
  if (r.t <= -2) return { cls: 'down', text: '落後同群' };
  return r.net > 0 ? { cls: 'up', text: '扣成本後仍贏' } : { cls: 'flat', text: '贏同群，但扣成本不賺' };
}

const btPct = (v) => `${v > 0 ? '+' : ''}${num(v, 2)}%`;

function btStripHTML(stats, cfg) {
  const rows = cfg.rows.map((n) => [n, stats.rows[n]]).filter(([, r]) => r);
  if (!rows.length) return '';
  const [n0, r0] = rows[0];
  const v0 = btVerdict(r0);
  const body = rows.map(([n, r]) => {
    const v = btVerdict(r);
    return `<tr><th>${esc(n)}<small>${esc(BT_UNI[r.uni] || r.uni)} · ${num(r.n, 0)} 筆</small></th>
      <td class="${trend(r.m)}">${btPct(r.m)}</td><td class="${trend(r.net)}">${btPct(r.net)}</td>
      <td>${r.hit}%</td><td>${num(r.t, 1)}</td><td class="bt-v is-${v.cls}">${v.text}</td></tr>`;
  }).join('');
  const pairs = (cfg.pairs || []).map((k) => [k, stats.pairs[k]]).filter(([, p]) => p).map(([k, p]) =>
    `<li><b>${esc(k)}</b>：同一天兩邊相減 <span class="${trend(p.d)}">${btPct(p.d)}</span>（t ${num(p.t, 1)}，${p.days} 天）——
      ${Math.abs(p.t) >= 2 ? '方向有分別' : '方向看不出分別，兩邊的漲跌主要是那一群股票本身'}</li>`).join('');
  return `<details class="card bt-strip">
    <summary><b>歷史回測</b> ${esc(n0)}：20 日扣成本 <span class="${trend(r0.net)}">${btPct(r0.net)}</span>
      <span class="bt-v is-${v0.cls}">${v0.text}</span></summary>
    <div class="table-wrap"><table class="bt-table"><thead><tr><th>訊號</th><th>20 日超額</th><th>扣成本</th>
      <th>贏中位數</th><th>t</th><th></th></tr></thead><tbody>${body}</tbody></table></div>
    ${pairs ? `<ul class="bt-pairs">${pairs}</ul>` : ''}
    <p class="note">${esc(stats.from)}～${esc(stats.to)}。訊號隔天開盤進、第 20 個交易日收盤出（還原除權息），
      減掉同一天同一群股票的平均；扣成本是再減 ${stats.cost}%（散戶來回）。t 以日為單位，不到 2 就當看不出來；
      贏中位數 50% 是沒有鑑別力。完整的表與讀法在 BACKTEST.md，彙整在<a class="linky" href="#/research">研究</a>。</p>
  </details>`;
}

/** render() 畫完之後補在切換列下面；資料是非同步的，回來時已經換頁就不插 */
function btStrip(view, routeView) {
  const cfg = BT_VIEWS[routeView];
  view.querySelectorAll(':scope > .bt-strip').forEach((el) => el.remove());
  if (!cfg) return;
  const hash = location.hash;
  loadSignalStats().then((stats) => {
    if (!stats || location.hash !== hash || view.querySelector(':scope > .bt-strip')) return;
    const html = btStripHTML(stats, cfg);
    if (!html) return;
    const tops = view.querySelectorAll(':scope > .family, :scope > .family__presets, :scope > .family__tip');
    if (tops.length) tops[tops.length - 1].insertAdjacentHTML('afterend', html);
    else view.insertAdjacentHTML('afterbegin', html);
  });
}

function familyBar(view, routeView) {
  const html = familyBarHTML(routeView);
  view.querySelectorAll(':scope > .family, :scope > .family__presets, :scope > .family__tip').forEach((el) => el.remove());
  if (html) view.insertAdjacentHTML('afterbegin', html);
}

// --------------------------------------------------------------------------
// 外框：日期選單、分頁、路由
// --------------------------------------------------------------------------
/*
 * 導覽（群組 → 分頁）整組搬到 docs/nav.js 了：us.html 以前是照著這裡的 NAV 手抄
 * 一份寫死在它自己的 HTML 裡，兩邊得靠記性同步。現在兩頁共用同一份，這裡只剩呼叫。
 */

// --------------------------------------------------------------------------
// 匯出與分享
//
// 在這之前完全沒有把資料帶走的方法，也沒有把「我現在看到的畫面」給別人的方法。
// 兩件事都不需要後端。
//
// ## CSV：前端組字串 + Blob
//
// 開頭一定要放 BOM（﻿）。少了它，Excel 會用系統的 ANSI 編碼去猜，中文股名
// 整欄變亂碼 —— 這是最常被回報、又最容易漏掉的一件事。
//
// 欄位裡的逗號、引號與換行照 RFC 4180 處理（用雙引號包起來、內部的引號變兩個）。
// 股票名稱裡確實有逗號以外的怪字元（「臻鼎-KY」「國巨*」「康霈*」），但真正會
// 咬到的是題材族群那種人工維護的欄位，所以一律照規矩跳脫，不挑欄位。
//
// ## 分享連結：把狀態放進網址，而且用完就拿掉
//
// 這支 SPA 的 hash 只有「哪一頁」（#/rank），日期與範圍是存在 state 裡的 ——
// 所以直接複製網址給別人，對方看到的是他自己的日期與範圍，不是你的。
//
// 分享鈕產生的網址帶 `?d=` 與 `?s=`，render() 開場時讀到就套用，**然後立刻從網址
// 上拿掉**（replaceState，不會觸發 hashchange）。一次性的理由很實際：留著的話，
// 使用者接下來自己換日期會被網址上的 d 一直蓋回去 —— 那是個很難查的 bug。
// --------------------------------------------------------------------------

/** 一格 CSV。逗號、雙引號、換行都要包起來（RFC 4180）。 */
const csvCell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * 把畫面上那份資料存成 CSV。
 * BOM 開頭，否則 Excel 會把中文欄位整欄讀成亂碼。
 */
function downloadCSV(name, header, rows) {
  const text = '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // 立刻釋放：Blob 會一直佔著記憶體直到分頁關掉
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** 目前畫面上那一份帶得走的資料。render 時設好，匯出鈕按下去才有東西可給。 */
function setExport(name, header, rows) {
  state.csv = rows && rows.length ? { name, header, rows } : null;
}

/**
 * 匯出與分享那兩顆鈕。兩顆一律都畫出來 —— 外層的 HTML 在 state.csv 填好之前就
 * 排好了（排行頁的清單是 paint() 之後才進去的），依 state.csv 決定要不要畫，
 * 第一次進頁面就會少一顆。按下去沒東西可匯出時由事件那邊講話。
 */
const exportBar = () => `<div class="controls tools">
  <button class="linky" id="export-csv">⤓ 下載 CSV</button>
  <button class="linky" id="share-link">🔗 複製分享連結</button>
  <span class="tools-said" id="tools-said"></span>
</div>`;

/**
 * 目前畫面的分享網址：帶上日期與範圍，別人打開才會看到同一個畫面。
 * 其餘的篩選條件（門檻、排序、雷達的八組條件）不放進去 —— 那些記在對方自己的
 * localStorage 裡，硬塞進網址會變成「打開別人的連結，自己的設定被改掉」。
 */
function shareURL() {
  const { view, arg } = parseHash();
  const path = `${view}${arg ? `/${arg}` : ''}`;
  const params = new URLSearchParams({ d: state.date, s: state.scope });
  return `${location.origin}${location.pathname}#/${path}?${params}`;
}

/**
 * 網址上的 d／s 套用到 state，然後把這兩個參數從網址拿掉。
 * 回傳有沒有動到東西（有的話 paintChrome 要重畫選單）。
 */
function applyShareParams(route) {
  const wantDate = route.params.get('d');
  const wantScope = route.params.get('s');
  let changed = false;
  if (wantDate && state.index.dates.includes(wantDate)) {
    state.date = wantDate;
    changed = true;
  }
  if (wantScope && SCOPES.some((s) => s.value === wantScope)) {
    state.scope = wantScope;
    changed = true;
  }
  if (!wantDate && !wantScope) return false;

  // 用完就拿掉，其餘參數（例如對照頁的 a／b）原樣留著
  route.params.delete('d');
  route.params.delete('s');
  const rest = route.params.toString();
  const path = `${route.view}${route.arg ? `/${route.arg}` : ''}`;
  history.replaceState(null, '', `${location.pathname}#/${path}${rest ? `?${rest}` : ''}`);
  return changed;
}

/**
 * 沒帶 hash 進站（含 PWA 的 start_url）時到「今天」。曾經可以在今天頁改成先到成交值排行
 * （stocktracker.home），2026-12 拿掉了；舊的鍵留在瀏覽器裡也不再讀。
 */
function homeView() {
  return 'today';
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { view: parts[0] || homeView(), arg: parts[1] || null, params: new URLSearchParams(qs || '') };
}

function paintChrome() {
  const idx = state.index;
  const select = $('#date-select');
  select.innerHTML = idx.dates.slice().reverse().map((d) => `<option value="${d}">${d}</option>`).join('');
  select.value = state.date;

  // 走到序列兩端就把按鈕鎖起來，免得按了沒反應讓人以為壞掉
  const at = idx.dates.indexOf(state.date);
  $('#date-prev').disabled = at <= 0;
  $('#date-next').disabled = at < 0 || at >= idx.dates.length - 1;

  $('#scope-select').value = state.scope;

  const i = idx.dates.indexOf(state.date);
  const ser = scopeSeries();
  const market = ser ? ser.marketValues[i] : null;
  $('#meta').textContent =
    `${scopeLabel()}成交值 ${num(market, 0)} 億 · 共 ${idx.dates.length} 個交易日（${idx.dates[0]} 起）`
    + ` · 更新 ${idx.updated.slice(0, 16).replace('T', ' ')}`;

  // 排程停擺時畫面看起來一切正常，使用者會以為看到的是當天的盤，所以要明講。
  const stale = daysSinceTaipei(idx.latest);
  const banner = $('#stale');
  banner.hidden = stale < STALE_DAYS;
  banner.textContent = banner.hidden ? '' : `⚠ 最新資料只到 ${idx.latest}，已 ${stale} 天沒有更新`;
}

/**
 * 不看頂部日期與範圍的頁：研究索引是手寫的靜態表，進榜後表現是整段歷史的彙總。
 * render() 不替它們檢查「這個範圍這一天有沒有資料」，頁首也把日期與範圍選單收起來。
 */
const DATELESS_VIEWS = new Set(['research', 'entry']);

/** 上一次畫的是哪一頁。用來分辨「換頁」與「同一頁換條件」，見 render()。 */
let lastRouteKey = null;

async function render() {
  const route = parseHash();
  // 分享連結帶來的日期與範圍。套用之後就從網址上拿掉，不然使用者自己換日期會被蓋回去
  applyShareParams(route);
  StockNav.paintNav(route.view);
  destroyCharts();
  const view = $('#view');
  // 流向頁那兩張圖看的是面積，寬螢幕不跟其他分頁一樣限在 720px
  view.classList.toggle('wide', route.view === 'flow' || route.view === 'instiflow');
  // 不吃日期與範圍的頁把頁首那兩個選單收起來，免得以為換日期有作用（CSS 的 .is-dateless）
  document.body.classList.toggle('is-dateless', DATELESS_VIEWS.has(route.view));

  /*
   * 換頁要回到頂端，換篩選不要。
   *
   * render() 不只在 hashchange 時跑——換日期、換範圍、按藥丸都會叫它一次，而那些
   * 都不動 hash。正在比較兩組條件時被彈回頂端很煩，所以比對的是「哪一頁」而不是
   * 「有沒有重畫」。個股頁換代號（#/stock/2330 → 2454）算換頁，所以 arg 也要比。
   */
  const routeKey = `${route.view}/${route.arg || ''}`;
  const turned = routeKey !== lastRouteKey;
  if (turned) {
    lastRouteKey = routeKey;
    window.scrollTo(0, 0);
    view.scrollTop = 0;   // 桌面版捲的是 .view（固定外殼），不是 window
  }

  /*
   * 換頁才清空畫面，同一頁換條件**不要**清空。
   *
   * 清空會讓文件高度塌陷，瀏覽器就把捲動位置夾到 0；資料回來、高度長回去了，位置也
   * 不會自己復原。行動網路上捲到第 80 名再換一個日期，就是這樣被彈回頂端的——換頁
   * 本來就要回頂端所以看不出來，換日期時才看得出來。
   *
   * 留著舊內容高度就還在，位置自然保得住，而且換日期時舊資料留在畫面上反而利於比較。
   * 換頁那一路照舊給「載入中…」：捲動位置已經歸零了，上一頁的內容留著只會看起來像
   * 沒反應。
   */
  if (turned) view.innerHTML = '<p class="hint">載入中…</p>';
  view.classList.add('loading');
  // 上一頁的匯出資料不能留到下一頁 —— 那會讓人在圖表頁按下匯出、拿到別頁的清單
  state.csv = null;

  try {
    // 某個範圍在某一天沒有資料時，直接講清楚，不要讓它變成一則 404 載入失敗。
    // 不吃日期與範圍的頁（DATELESS_VIEWS）不擋。
    if (!DATELESS_VIEWS.has(route.view) && !hasScopeData(state.date)) {
      view.innerHTML = `<p class="hint">${scopeLabel()}在 ${state.date} 沒有資料。<br>請改選其他日期或範圍。</p>`;
      // 被合併的頁（異動、連買連賣…）這條路也要有頂上的切換列，不然沒資料的日子就切不回同一家的其他頁
      familyBar(view, route.view);
      paintChrome();
      return;
    }
    if (route.view === 'today') await renderToday(view);   // today.js
    else if (route.view === 'market') await renderMarket(view);
    else if (route.view === 'sector') await renderSector(view);
    else if (route.view === 'flow') await renderFlow(view);
    else if (route.view === 'instiflow') await renderInstiFlow(view);
    else if (route.view === 'streak') await renderStreak(view);
    else if (route.view === 'moves') await renderMoves(view);
    else if (route.view === 'entry') await renderEntry(view);
    else if (route.view === 'research') renderResearch(view);
    else if (route.view === 'period') await renderPeriod(view);
    else if (route.view === 'burst') await renderBurst(view);
    else if (route.view === 'ma') await renderMa(view);
    else if (route.view === 'macd') await renderMacd(view);
    else if (route.view === 'rsi') await renderRsi(view);
    else if (route.view === 'combo') await renderCombo(view);
    else if (route.view === 'structure') await renderStructure(view, route.arg);
    else if (route.view === 'holders') await renderHolders(view, route.arg);
    else if (route.view === 'insti') await renderInsti(view);
    else if (route.view === 'instirank') await renderInstiRank(view);
    else if (route.view === 'instirun') await renderInstiRun(view);
    else if (route.view === 'radar') await renderRadar(view);
    else if (route.view === 'quote') await renderQuote(view, route.arg);
    else if (route.view === 'stock') await renderStock(view, route.arg);
    else if (route.view === 'compare') await renderCompare(view, route.params);
    else if (route.view === 'grid') await renderWatchGrid(view);
    else await renderRank(view);
    familyBar(view, route.view);
    // 個股頁（#/holders/代號、#/structure/代號）不放：那是一檔股票，不是一份選股清單
    if (!route.arg) btStrip(view, route.view);
    paintChrome();
  } catch (err) {
    view.innerHTML = failBox(`載入失敗：${err.message}`,
      `前端版本 ${APP_VERSION}。若清除快取後仍然一樣，就不是快取的問題。`);
  } finally {
    // 上面有一條提早 return 的路（那個範圍那一天沒有資料），所以放 finally
    view.classList.remove('loading');
  }
}

/** 沿著交易日序列前後各挪一天（step 為 -1 或 +1），到頭了就不動 */
function shiftDate(step) {
  const dates = state.index.dates;
  const at = dates.indexOf(state.date);
  if (at < 0) return;
  const next = dates[at + step];
  if (!next) return;
  state.date = next;
  render();
}

function bindGlobalControls() {
  $('#date-select').addEventListener('change', (e) => {
    state.date = e.target.value;
    render();
  });

  $('#date-prev').addEventListener('click', () => shiftDate(-1));
  $('#date-next').addEventListener('click', () => shiftDate(1));

  $('#scope-select').addEventListener('change', (e) => {
    state.scope = e.target.value;
    try {
      localStorage.setItem(SCOPE_KEY, state.scope);
    } catch (err) {
      /* 記不住就算了，不影響這次瀏覽 */
    }
    render();
  });

  // pill 按鈕以事件委派處理，畫面重繪後不必重新綁定
  $('#view').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    if (pill.dataset.klineperiod) {
      state.klinePeriod = pill.dataset.klineperiod;
      try {
        localStorage.setItem(KLINE_PERIOD_KEY, state.klinePeriod);
      } catch (err) {
        /* 記不住就算了，下次回到日 K */
      }
      pill.parentElement.querySelectorAll('.pill').forEach((b) => b.classList.toggle('active', b === pill));
      if (state.klineRedraw) state.klineRedraw();
      return;
    }
    if (pill.dataset.klineind) {
      state.klineInd = pill.dataset.klineind;
      try {
        localStorage.setItem(KLINE_IND_KEY, state.klineInd);
      } catch (err) {
        /* 記不住就算了，下次回到不加指標 */
      }
      pill.parentElement.querySelectorAll('.pill').forEach((b) => b.classList.toggle('active', b === pill));
      if (state.klineRedraw) state.klineRedraw();
      return;
    }
    if (pill.dataset.baseline) state.baseline = Number(pill.dataset.baseline);
    if (pill.dataset.span) state.span = Number(pill.dataset.span);
    if (pill.dataset.gridspan) state.gridSpan = Number(pill.dataset.gridspan);
    if (pill.dataset.streak) state.streakDays = Number(pill.dataset.streak);
    if (pill.dataset.burstlots) state.burstLots = Number(pill.dataset.burstlots);
    if (pill.dataset.bursthigh) state.burstHigh = Number(pill.dataset.bursthigh);
    if (pill.dataset.burstred) state.burstRed = pill.dataset.burstred;
    if (pill.dataset.maline) state.maWindow = Number(pill.dataset.maline);
    if (pill.dataset.madays) state.maDays = Number(pill.dataset.madays);
    if (pill.dataset.maside) state.maSide = pill.dataset.maside;
    if (pill.dataset.mastack) state.maStack = pill.dataset.mastack;
    if (pill.dataset.mazone) state.maZone = pill.dataset.mazone;
    if (pill.dataset.macdside) state.macdSide = pill.dataset.macdside;
    if (pill.dataset.macdwhen) state.macdWhen = pill.dataset.macdwhen;
    if (pill.dataset.macdstack) state.macdStack = pill.dataset.macdstack;
    if (pill.dataset.rsiline) state.rsiLine = pill.dataset.rsiline;
    if (pill.dataset.rsiside) state.rsiSide = pill.dataset.rsiside;
    if (pill.dataset.rsiwhen) state.rsiWhen = pill.dataset.rsiwhen;
    if (pill.dataset.rsistack) state.rsiStack = pill.dataset.rsistack;
    if (pill.dataset.combopreset) {
      const preset = COMBO_PRESETS.find((p) => p.key === pill.dataset.combopreset);
      if (preset) {
        state.combo = comboPresetPicks(preset);
        try {
          localStorage.setItem(COMBO_KEY, JSON.stringify(state.combo));
        } catch (err) {
          /* 記不住就算了，這次照樣套用 */
        }
      }
    }
    if (pill.dataset.combo) {
      const [key, value] = pill.dataset.combo.split(':');
      state.combo = { ...state.combo, [key]: value };
      try {
        localStorage.setItem(COMBO_KEY, JSON.stringify(state.combo));
      } catch (err) {
        /* 記不住就算了，下次回到全部「不限」 */
      }
    }
    if (pill.dataset.structk) {
      state.structK = Number(pill.dataset.structk);
      try {
        localStorage.setItem(STRUCT_K_KEY, String(state.structK));
      } catch (err) {
        /* 記不住就算了，下次回到預設的 k=3 */
      }
    }
    if (pill.dataset.structdir) state.structDir = pill.dataset.structdir;
    if (pill.dataset.structind !== undefined) state.structInd = pill.dataset.structind;
    if (pill.dataset.structphase) state.structPhase = Number(pill.dataset.structphase);
    if (pill.dataset.structdays) state.structDays = Number(pill.dataset.structdays);
    if (pill.dataset.sectorsort) state.sectorSort = pill.dataset.sectorsort;
    if (pill.dataset.holderlots) {
      state.holderLots = Number(pill.dataset.holderlots);
      try {
        localStorage.setItem(HOLDER_LOTS_KEY, String(state.holderLots));
      } catch (err) {
        /* 記不住就算了，下次回到預設的 400 張 */
      }
    }
    if (pill.dataset.holderspan) state.holderSpan = pill.dataset.holderspan;
    if (pill.dataset.instimin) {
      state.instiMin = Number(pill.dataset.instimin);
      try {
        localStorage.setItem(INSTI_MIN_KEY, String(state.instiMin));
      } catch (err) {
        /* 記不住就算了，下次回到預設的 0.5 億 */
      }
    }
    if (pill.dataset.instileg) {
      state.instiLeg = pill.dataset.instileg;
      try {
        localStorage.setItem(INSTI_LEG_KEY, state.instiLeg);
      } catch (err) {
        /* 記不住就算了，下次回到預設的外資 */
      }
    }
    if (pill.dataset.instiwin) {
      state.instiWin = pill.dataset.instiwin;
      try {
        localStorage.setItem(INSTI_WIN_KEY, state.instiWin);
      } catch (err) {
        /* 記不住就算了，下次回到預設的當日 */
      }
    }
    if (pill.dataset.period) {
      state.period = pill.dataset.period;
      try {
        localStorage.setItem(PERIOD_KEY, state.period);
      } catch (err) {
        /* 記不住就算了，下次回到預設的本週 */
      }
    }
    if (pill.dataset.radar) {
      const [key, value] = pill.dataset.radar.split(':');
      state.radar = { ...state.radar, [key]: value };
      try {
        localStorage.setItem(RADAR_KEY, JSON.stringify(state.radar));
      } catch (err) {
        /* 記不住就算了，下次回到八組都「不限」 */
      }
    }
    if (pill.dataset.instisort) {
      state.instiSort = pill.dataset.instisort;
      try {
        localStorage.setItem(INSTI_SORT_KEY, state.instiSort);
      } catch (err) {
        /* 記不住就算了，下次回到預設的依金額 */
      }
    }
    if (pill.dataset.rundays) {
      state.runDays = Number(pill.dataset.rundays);
      try {
        localStorage.setItem(RUN_DAYS_KEY, String(state.runDays));
      } catch (err) {
        /* 記不住就算了，下次回到預設的 3 天 */
      }
    }
    // 「不限」的 value 是 0，但 dataset 讀出來是字串 "0"，照樣進得來
    if (pill.dataset.runoku) {
      state.runOku = Number(pill.dataset.runoku);
      try {
        localStorage.setItem(RUN_OKU_KEY, String(state.runOku));
      } catch (err) {
        /* 記不住就算了，下次回到預設的「不限」 */
      }
    }
    if (pill.dataset.quotecat) state.quoteCat = pill.dataset.quotecat;
    if (pill.dataset.quotespan) state.quoteSpan = pill.dataset.quotespan;
    if (pill.dataset.quotechart) state.quoteChart = Number(pill.dataset.quotechart);
    if (pill.dataset.flowwho) {
      state.flowWho = pill.dataset.flowwho;
      try {
        localStorage.setItem(FLOW_WHO_KEY, state.flowWho);
      } catch (err) {
        /* 記不住就算了，下次回到預設的三大法人 */
      }
    }
    if (pill.dataset.flowgroup) {
      state.flowGroup = pill.dataset.flowgroup;
      try {
        localStorage.setItem(FLOW_GROUP_KEY, state.flowGroup);
      } catch (err) {
        /* 記不住就算了，下次回到預設的官方產業 */
      }
    }
    if (pill.dataset.flowspan) state.flowSpan = Number(pill.dataset.flowspan);
    if (pill.dataset.grouping) {
      state.grouping = pill.dataset.grouping;
      try {
        localStorage.setItem(GROUPING_KEY, state.grouping);
      } catch (err) {
        /* 記不住就算了，下次回到預設的官方產業 */
      }
    }
    if (pill.dataset.watch) toggleWatch(pill.dataset.watch);
    render();
  });

  // 匯出與分享。畫面重繪後不必重新綁定，所以用事件委派。
  $('#view').addEventListener('click', async (e) => {
    const said = (text) => {
      const box = $('#tools-said');
      if (box) box.textContent = text;
    };
    if (e.target.closest('#export-csv')) {
      if (!state.csv) return said('這一頁沒有可以匯出的清單');
      downloadCSV(state.csv.name, state.csv.header, state.csv.rows);
      said(`已下載 ${state.csv.rows.length} 列`);
    }
    if (e.target.closest('#share-link')) {
      const url = shareURL();
      try {
        await navigator.clipboard.writeText(url);
        said('已複製，連結帶著目前的日期與範圍');
      } catch (err) {
        // 非 HTTPS 或使用者拒絕剪貼簿權限時，至少把網址秀出來讓他自己複製
        said(url);
      }
    }
  });

  window.addEventListener('hashchange', render);

  /*
   * 跨過 1024px（換不換多欄）或 1280px（窄桌面要不要省略上下文欄）就得重畫：清單的
   * 欄位是在 render() 裡決定的，不是 CSS 能切換的東西。
   * 只有真的跨過斷點才會發事件，拉視窗的過程中不會一直重畫。
   */
  wide.addEventListener('change', render);
  roomy.addEventListener('change', render);
}

async function start() {
  try {
    // index.json 一定要繞過快取：它決定有哪些交易日，讀到舊的就永遠看不到新資料。
    // daily/ 與 history/ 的內容幾乎不變，維持正常快取即可（每天的新資料是新的網址）。
    state.index = await getJSON(`${DATA}/index.json`, { cache: 'reload' });
  } catch (err) {
    $('#view').innerHTML = `<p class="hint">找不到資料檔（${esc(err.message)}）。<br>請先執行 scripts/fetch_daily.py 與 scripts/build_history.py。</p>`;
    return;
  }

  // index.json 讀得到、卻不是這一版看得懂的格式，代表跑的是被快取住的舊 app.js。
  // 先自己清一次快取重載；真的還是壞的才把按鈕交給使用者。
  const idx = state.index;
  const usable = idx && Array.isArray(idx.dates) && idx.dates.length && idx.scopes && idx.scopes.all;
  if (!usable) {
    if (autoHealOnce()) return;
    $('#view').innerHTML = failBox(
      'data/index.json 的格式與目前的前端對不起來。',
      `前端版本 ${APP_VERSION}。多半是瀏覽器留著舊版程式檔；若是本機環境，請重跑 scripts/build_history.py。`);
    return;
  }
  // 產業別與題材族群都是選配：抓不到就當作沒有那一種分類，不影響其他分頁。
  try {
    const ind = await getJSON(`${DATA}/industry.json`);
    state.industry = ind.map || {};
    state.names = ind.names || {};
  } catch (err) {
    state.industry = {};
    state.names = {};
  }
  try {
    const th = await getJSON(`${DATA}/themes.json`);
    state.themes = Array.isArray(th.groups) ? th.groups : [];
    state.themesUpdated = th._updated || '';
  } catch (err) {
    state.themes = [];
  }
  // 美股對照又是題材族群的選配：沒有這一份，族群頁照常，只是少了「連動美股」那一行。
  try {
    const us = await getJSON(`${DATA}/us_link.json`);
    state.usLink = Array.isArray(us.groups) ? us.groups : [];
    state.usUpdated = us._updated || '';
    state.usBench = Array.isArray(us.benchmarks) ? us.benchmarks : [];
  } catch (err) {
    state.usLink = [];
  }

  state.watch = loadWatch();
  try {
    // 除了在選單裡，還要這份 index.json 真的有這個範圍——舊版留下來的設定不該讓整頁掛掉
    const saved = localStorage.getItem(SCOPE_KEY);
    if (SCOPES.some((s) => s.value === saved) && state.index.scopes[saved]) state.scope = saved;
    const grouping = localStorage.getItem(GROUPING_KEY);
    if (GROUPINGS.some((g) => g.value === grouping)) state.grouping = grouping;
    const flowWho = localStorage.getItem(FLOW_WHO_KEY);
    if (FLOW_WHO.some((o) => o.value === flowWho)) state.flowWho = flowWho;
    const flowGroup = localStorage.getItem(FLOW_GROUP_KEY);
    if (FLOW_GROUPS.some((o) => o.value === flowGroup)) state.flowGroup = flowGroup;
    try {
      const flowHide = JSON.parse(localStorage.getItem(FLOW_HIDE_KEY) || '{}');
      for (const k of Object.keys(state.flowHide)) {
        if (Array.isArray(flowHide[k])) state.flowHide[k] = new Set(flowHide[k].map(String));
      }
    } catch (err) {
      /* 存壞了就當全選，不要拖累後面幾項的讀取 */
    }
    const lots = Number(localStorage.getItem(HOLDER_LOTS_KEY));
    if (HOLDER_LOTS.some((o) => o.value === lots)) state.holderLots = lots;
    const instiMin = Number(localStorage.getItem(INSTI_MIN_KEY));
    if (INSTI_MINS.some((o) => o.value === instiMin)) state.instiMin = instiMin;
    const instiLeg = localStorage.getItem(INSTI_LEG_KEY);
    if (INSTI_LEGS.some((o) => o.value === instiLeg)) state.instiLeg = instiLeg;
    const instiWin = localStorage.getItem(INSTI_WIN_KEY);
    if (INSTI_WINS.some((o) => o.value === instiWin)) state.instiWin = instiWin;
    const instiSort = localStorage.getItem(INSTI_SORT_KEY);
    if (INSTI_SORTS.some((o) => o.value === instiSort)) state.instiSort = instiSort;
    // 雷達的條件整包存成 JSON。只收認得的鍵與認得的值 —— 舊版存下來的條件組合
    // 換了選項之後可能已經不存在，照單全收會讓畫面上一顆 pill 都不是 active
    const period = localStorage.getItem(PERIOD_KEY);
    if (PERIODS.some((o) => o.value === period)) state.period = period;
    const radar = JSON.parse(localStorage.getItem(RADAR_KEY) || '{}');
    for (const cond of RADAR_CONDS) {
      if (cond.opts.some(([v]) => v === radar[cond.key])) state.radar[cond.key] = radar[cond.key];
    }
    const combo = JSON.parse(localStorage.getItem(COMBO_KEY) || '{}');
    for (const cond of COMBO_CONDS) {
      if (cond.opts.some(([v]) => v === combo[cond.key])) state.combo[cond.key] = combo[cond.key];
    }
    // 「不限」是 0，而讀不到時 Number(null) 也是 0 —— 兩者的結果一樣，所以不用分辨
    const runDays = Number(localStorage.getItem(RUN_DAYS_KEY));
    if (RUN_DAYS.some((o) => o.value === runDays)) state.runDays = runDays;
    const runOku = Number(localStorage.getItem(RUN_OKU_KEY));
    if (RUN_OKUS.some((o) => o.value === runOku)) state.runOku = runOku;
    const structK = Number(localStorage.getItem(STRUCT_K_KEY));
    if (STRUCT_KS.some((o) => o.value === structK)) state.structK = structK;
    const klineInd = localStorage.getItem(KLINE_IND_KEY);
    if (KLINE_INDS.some((o) => o.value === klineInd)) state.klineInd = klineInd;
    const klinePeriod = localStorage.getItem(KLINE_PERIOD_KEY);
    if (KLINE_PERIODS.some((o) => o.value === klinePeriod)) state.klinePeriod = klinePeriod;
  } catch (err) {
    /* 讀不到就用預設的「全部」與「官方產業」 */
  }

  $('#scope-select').innerHTML =
    SCOPES.map((s) => `<option value="${s.value}">${s.label}</option>`).join('');

  state.date = state.index.latest;
  bindGlobalControls();
  await render();

  if ('serviceWorker' in navigator) {
    // updateViaCache: 'none'：sw.js 自己絕不能從 HTTP 快取拿，否則換了版也發現不了
    const had = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // 新版 SW 用 skipWaiting + claim 直接接手，這一頁的外殼卻還是舊的，重載一次拿新版。
      // 第一次安裝就接手是正常的，不用重載。
      if (!had || reloading) return;
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
}

start();
