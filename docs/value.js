/*
 * 價值紀律（value.html）：逢低、看本益比位階的價值派規則，每天照資料機械式地套一次。
 *
 * 回答的問題：**照這套價值規則，今天該不該撿？撿哪一族、哪一檔？**
 *
 * 與同一組的「趨勢紀律」是兩套相反的派別：那一頁是趨勢派（跌破均線就走），這一頁是價值派
 * （跌下來、本益比回到自己的歷史低檔就撿）。兩頁並排，是為了讓人先決定自己這一筆錢屬於
 * 哪一派，再照那一派的規則做——同一筆錢兩套一起用，停損隨時會被「跌了要加碼」推翻。
 *
 * 四個分頁，照「先看大盤 → 挑族群 → 挑個股 → 回頭查規則」的順序；一個分頁裡有幾段的，第二排切段：
 *
 *   今天         大盤：高檔不追、下跌分批撿、台積電下跌是訊號、盤整別碰正 2（槓桿 ETF）
 *   挑哪一族     題材   子族群的月營收（量）與報價（價），量價齊揚的排前面
 *                價差   KD 20／80，只給 ETF 與金融股
 *   挑哪一檔     估值   每一檔的本益比落在它自己近五年區間的哪一格
 *                本益比 全市場照近四季本益比直接排（低到高／高到低），可篩上市上櫃與產業
 *                存股   金融股的殖利率、5% 殖利率價、股淨比位階
 *   規則與回測   規則   上面每一條的門檻
 *                回測   過去每個月底照同一套規則判的位階，之後 3／6／12 個月真的比較會漲嗎
 *
 * 段的值就是改版前 8 個分頁的值（market、theme…），所以 stocktracker.valueview 存過的舊值
 * 照 OLD_VIEW 對到新分頁、而且直接落在原本那一段。
 *
 * 最上面的搜尋框跨過這六個軸：打代號、名稱或子族群名，列出符合的每一檔，並把這一頁對它的
 * 所有判斷（本益比位階、營收、存股、KD、題材）攤在同一張卡上——從某一檔出發問「照這套
 * 規則它現在算什麼」，不必在六個軸之間來回找。
 *
 * 所有判斷都在 scripts/build_value.py 算好，門檻也從那裡帶過來（data.rules），這裡只畫。
 * 規則為什麼長這樣，完整版在那支的 docstring。
 */

const DATA = 'data';

// 四個分頁，每個分頁裡的段（段的值＝改版前的分頁值）
const TABS = [
  { value: 'today', label: '今天', secs: ['market'] },
  { value: 'group', label: '挑哪一族', secs: ['theme', 'kd'] },
  { value: 'pick', label: '挑哪一檔', secs: ['stock', 'pe', 'income'] },
  { value: 'rules', label: '規則與回測', secs: ['rules', 'backtest'] },
];

const SECS = [
  { value: 'market', label: '大盤' },
  { value: 'theme', label: '題材（量價）' },
  { value: 'kd', label: '價差（KD）' },
  { value: 'stock', label: '估值位階' },
  { value: 'pe', label: '本益比排行' },
  { value: 'income', label: '存股' },
  { value: 'rules', label: '規則' },
  { value: 'backtest', label: '回測' },
];

// 改版前 stocktracker.valueview 存的是 8 個分頁之一：對到新的分頁（段就是它自己）
const OLD_VIEW = {
  market: 'today',
  theme: 'group',
  kd: 'group',
  stock: 'pick',
  pe: 'pick',
  income: 'pick',
  backtest: 'rules',
  rules: 'rules',
};

const tabOf = (sec) => (Object.prototype.hasOwnProperty.call(OLD_VIEW, sec) ? OLD_VIEW[sec] : 'today');

const LEVEL = StockJudge.value.LEVEL;   // 位階的名稱與單檔判定在 lib/judge.js，個股頁也用同一份

const LEVEL_FILTERS = [
  { value: 'cheap', label: '便宜' },
  { value: 'below', label: '相對便宜' },
  { value: 'digest', label: '偏貴但成長消化得掉' },
  { value: 'above', label: '偏貴' },
  { value: 'pricey', label: '昂貴' },
];

const STOCK_SORTS = [
  { value: 'pos', label: '位階低到高' },
  { value: 'yoy', label: '營收年增' },
];

const PE_SORTS = [
  { value: 'asc', label: '低到高' },
  { value: 'desc', label: '高到低' },
];

const PE_MARKETS = [
  { value: 'all', label: '全部' },
  { value: 't', label: '上市' },
  { value: 'o', label: '上櫃' },
];

const PE_FLAGS = [
  { value: 'all', label: '全部' },
  { value: 'clean', label: '排除警示' },
  { value: 'flag', label: '只看警示' },
];

const PE_PAGE = 100;

/*
 * 產業顏色：三十幾個產業各給一色會分不出來，所以併成七大類＋其他，每類一個固定的顏色
 * （跟著產業走，不跟名次走；篩選後留下來的不會換色）。顏色只是輔助，產業名稱一定照寫。
 */
const IND_FAMILIES = [
  { key: 'semi', label: '半導體', inds: ['半導體業'] },
  { key: 'elec', label: '電子', inds: ['電子零組件業', '電腦及週邊設備業', '光電業', '通信網路業', '電子通路業', '資訊服務業', '其他電子業', '數位雲端'] },
  { key: 'fin', label: '金融', inds: ['金融保險'] },
  { key: 'bio', label: '生技、綠能、農業', inds: ['生技醫療業', '綠能環保', '農業科技業'] },
  { key: 'mat', label: '原物料傳產', inds: ['水泥工業', '塑膠工業', '化學工業', '鋼鐵工業', '橡膠工業', '玻璃陶瓷', '造紙工業', '紡織纖維', '油電燃氣業'] },
  { key: 'con', label: '消費與服務', inds: ['食品工業', '貿易百貨', '觀光餐旅', '居家生活', '運動休閒', '文化創意業'] },
  { key: 'ind', label: '機電、營建、運輸', inds: ['電機機械', '電器電纜', '汽車工業', '建材營造', '航運業'] },
  { key: 'other', label: '其他', inds: [] },
];
const IND_FAMILY = Object.fromEntries(IND_FAMILIES.flatMap((f) => f.inds.map((i) => [i, f.key])));
const indTag = (ind) => (ind ? `<span class="ind-tag ind--${IND_FAMILY[ind] || 'other'}">${esc(ind)}</span>` : '');          // 一次畫幾列；全市場一千多列一次畫完，手機會卡

const TAG = {
  vol: '量增',
  accel: '加速',
  high: '營收新高',
  price: '價漲',
};

const KD_SIG = {
  addmore: { label: '週 K 也在低檔：續跌可再加碼', tone: 'buy' },
  buy: { label: '日 K < 20：分批買', tone: 'buy' },
  pause: { label: '日 K 20～40：暫停加碼', tone: 'hold' },
  sell: { label: '日 K > 80：分批賣', tone: 'sell' },
};

const state = {
  data: null,
  tab: 'today',
  sec: {},             // 分頁 -> 停在哪一段；沒有就是那一分頁的第一段
  lv: 'cheap',
  sort: 'pos',
  openT: new Set(),
  q: '',
  h: '12',
  peSort: 'asc',
  peMk: 'all',
  peInd: '',
  peFlag: 'all',
  peN: PE_PAGE,
  peMonth: null,       // null = 最新
  bt: undefined,       // 回測資料：undefined 還沒載、null 載不到
};

// 本益比河流圖：代號前兩碼一份（build_value.py 的 write_river），搜尋卡打開時才抓
const rivers = {};            // 前兩碼 -> {代號: [[月份, 收盤, 本益比]…]}；null = 載不到
const riverLoading = new Set();
const RIVER_MAX_CARDS = 3;    // 結果超過幾張卡就不畫河流圖（打一個字就命中上百檔）

function riverFor(code) {
  const k = code.slice(0, 2);
  if (k in rivers) return rivers[k] ? rivers[k][code] || null : null;
  if (!riverLoading.has(k)) {
    riverLoading.add(k);
    fetch(`${DATA}/value/river/${k}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((j) => {
        rivers[k] = j;
        riverLoading.delete(k);
        if (state.q.trim()) render();
      });
  }
  return undefined;
}

/**
 * 河流圖：每個月底的收盤，疊上「那個月的 EPS × 平均最低／平均／平均最高本益比」三條線。
 * 收盤在最上面那條之上是偏貴、最下面那條之下是便宜——跟上面那條位階條是同一把尺，只是攤在時間上。
 * 虧損（沒有本益比）的月份那三條線斷開。
 */
function riverChart(rows, b) {
  if (!rows || rows.length < 6 || !b) return '';
  // lwc.js 畫：十字線移到哪個月，左上角列出那個月的收盤與三條線（兼圖例）
  const at = (k) => rows.map(([, c, pe]) => (pe ? (c / pe) * k : null));
  return `<div class="val-river">${LWChart.slot({
    dates: rows.map(([m]) => m), month: true, digits: 1, height: 200,
    series: [
      { label: '收盤', data: rows.map(([, c]) => c), color: '--text', kind: 'line' },
      { label: `偏貴 ${fmt(b.hi, 1)} 倍`, data: at(b.hi), color: '--side', dash: true, thin: true },
      { label: `平均 ${fmt(b.avg, 1)} 倍`, data: at(b.avg), color: '--muted', dash: true, thin: true },
      { label: `便宜 ${fmt(b.lo, 1)} 倍`, data: at(b.lo), color: '--star3', dash: true, thin: true },
    ],
    extra: (i) => (rows[i] && !rows[i][2] ? '虧損，沒有本益比' : ''),
  })}</div>`;
}

// 搜尋結果最多列幾檔。打一個字（「電」）就會命中上百檔，全畫出來既慢也不是在找東西
const SEARCH_LIMIT = 30;

const KEYS = {
  view: 'stocktracker.valueview',      // 分頁：today／group／pick／rules（舊值見 OLD_VIEW）
  sec: 'stocktracker.valuesec',        // 每個分頁停在哪一段，逗號隔開：kd,pe…（段＝改版前的分頁值）
  lv: 'stocktracker.valuelv',
  sort: 'stocktracker.valuesort',
  h: 'stocktracker.valueh',
  peSort: 'stocktracker.valuepesort',
  peMk: 'stocktracker.valuepemk',
  peFlag: 'stocktracker.valuepeflag',
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, digits = 2) => (v === null || v === undefined ? '—'
  : Number(v).toLocaleString('zh-TW', { maximumFractionDigits: digits }));
const pct = (v, digits = 1) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(digits)}%`);
const dir = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

function pills(name, options, current) {
  return `<div class="pills">${options
    .map((o) => `<button class="pill ${o.value === current ? 'active' : ''}" data-${name}="${o.value}">${esc(o.label)}</button>`)
    .join('')}</div>`;
}

/** 現在畫的是哪一段 */
function curSec() {
  const t = TABS.find((x) => x.value === state.tab) || TABS[0];
  const s = state.sec[t.value];
  return t.secs.includes(s) ? s : t.secs[0];
}

/** 每個分頁停在哪一段都記下來（不是只記目前這一段），重新整理後切回別的分頁也停在原本那一段 */
function saveSecs() {
  save(KEYS.sec, Object.values(state.sec).join(','));
}

/** 跳到某一段（連帶切到它所在的分頁），並記下來 */
function goSec(sec) {
  state.tab = tabOf(sec);
  state.sec[state.tab] = sec;
  save(KEYS.view, state.tab);
  saveSecs();
}

const lvChip = (lv) => (lv ? `<span class="val-lv val-lv--${lv}">${LEVEL[lv]}</span>` : '');

/**
 * 本益比在區間裡的位置：一條橫線，三道刻度是平均最低／平均／平均最高，圓點是現在。
 * 圓點落在哪一段，就是那一格的判斷——數字對不上直覺的時候，看這條比看三個數字快。
 */
function bandBar(value, b) {
  if (value === null || value === undefined || !b) return '<span class="val-band val-band--none">不評價</span>';
  const lo = Math.min(b.lo, value) * 0.9;
  const hi = Math.max(b.hi, value) * 1.1;
  const at = (v) => `${((v - lo) / (hi - lo)) * 100}%`;
  return `<span class="val-band" title="平均最低 ${fmt(b.lo)}／平均 ${fmt(b.avg)}／平均最高 ${fmt(b.hi)}">
    <i class="val-band__seg" style="left:${at(b.lo)};width:calc(${at(b.hi)} - ${at(b.lo)})"></i>
    <i class="val-band__tick" style="left:${at(b.lo)}"></i>
    <i class="val-band__tick val-band__tick--avg" style="left:${at(b.avg)}"></i>
    <i class="val-band__tick" style="left:${at(b.hi)}"></i>
    <i class="val-band__dot" style="left:${at(value)}"></i>
  </span>`;
}

function stockLink(code, s, body, figures) {
  return `<a class="row val-row" href="index.html#/stock/${esc(code)}">
    <span class="val-row__band">${body}</span>
    <span class="ident">
      <span class="name">${esc(s.n || code)}</span>
      <span class="code">${esc(code)}${s.subs && s.subs.length ? ` · ${esc(s.subs[0][1])}` : s.ind ? ` · ${esc(s.ind)}` : ''}</span>
    </span>
    <span class="figures">${figures}</span>
  </a>`;
}

// --------------------------------------------------------------------------
// 1. 大盤
// --------------------------------------------------------------------------

const STANCE = {
  crash: { title: '大跌：多買一點，不選股', act: '股災那天直接買市值型 ETF，不花時間挑個股；照下面的份數動用資金，最後一份不動。', tone: 'warn' },
  dip: { title: '下跌：買一點', act: '照離高點的跌幅分批，一次只動一份；沒跌到下一格就不加。', tone: 'warn' },
  high: { title: '高檔：等下跌，別追', act: '相信長期往上，但現在位於高點——等下跌才買，寧可保留現金。', tone: 'ok' },
  wait: { title: '還沒跌到第一份', act: '離高點有一段了，但還不到第一份資金的位置；耐心等。', tone: 'ok' },
};

/**
 * 分批的梯子：60 日高點在左、低點在右，每一份的點位一道刻度，白色那條是現在。
 * 已經跌到的那幾份打勾；跌過的那一段底色是琥珀色。
 */
function ladderBar(tx, t, r) {
  const hi = tx.hi;
  const lo = Math.min(tx.lo, tx.c, ...t.levels) * 0.995;
  const x = (v) => Math.max(0, Math.min(100, ((hi - v) / (hi - lo)) * 100));
  const marks = t.levels.map((lvl, k) => `<i class="val-ladder__mark${k < t.used ? ' is-on' : ''}" style="left:${x(lvl).toFixed(2)}%">
      <span>第 ${k + 1} 份${k < t.used ? ' ✓' : ''}<br><b>${fmt(lvl, 0)}</b></span></i>`).join('');
  return `<div class="val-ladder" role="img" aria-label="離 ${r.lookback} 日高點 ${pct(tx.dd)}，已到第 ${t.used} 份（共 ${t.total} 份，最後一份不動）">
    <span class="val-ladder__end">高 ${fmt(hi, 0)}</span><span class="val-ladder__end is-lo">低 ${fmt(lo, 0)}</span>
    <div class="val-ladder__track"><i class="val-ladder__done" style="width:${x(tx.c).toFixed(2)}%"></i>${marks}
      <i class="val-ladder__now" style="left:${x(tx.c).toFixed(2)}%"><span>現在 <b>${fmt(tx.c, 0)}</b></span></i></div>
  </div>`;
}

/** 「今天」右下：營收年增最快的幾個題材，與成分股本益比落在自己區間的哪一段 */
function themePeek(d) {
  const rows = d.themes.slice().sort((a, b) => (b.yoy ?? -Infinity) - (a.yoy ?? -Infinity)).slice(0, 6);
  if (!rows.length) return '';
  const bar = (lv) => {
    const n = (lv.cheap || 0) + (lv.below || 0) + (lv.above || 0) + (lv.pricey || 0);
    if (!n) return '<span class="val-mix val-mix--none">不評價</span>';
    return `<span class="val-mix" title="${['cheap', 'below', 'above', 'pricey'].map((k) => `${LEVEL[k]} ${lv[k] || 0}`).join('、')}">${
      ['cheap', 'below', 'above', 'pricey'].filter((k) => lv[k]).map((k) => `<i class="val-mix--${k}" style="flex:${lv[k]}"></i>`).join('')}</span>`;
  };
  return `<section class="card val-peek">
    <h2>挑哪一族 <small>營收年增最快的題材 · 成分股本益比落在自己五年區間的哪一段</small>
      <button type="button" class="val-go" data-vsec="theme">全部 ${d.themes.length} 族 →</button></h2>
    <div class="tbl-wrap"><table class="tbl val-peek__tbl">
      <thead><tr><th>題材</th><th class="is-sort">營收年增 ▼</th><th>創新高</th><th>便宜 ← 本益比位置 → 貴</th></tr></thead>
      <tbody>${rows.map((t) => `<tr><th><b>${esc(t.g)}</b> <small>${esc(t.s)}</small></th>
        <td class="num ${dir(t.yoy)}">${t.yoy === null ? '—' : pct(t.yoy, 0)}</td>
        <td class="num">${t.high}/${t.revN}</td><td>${bar(t.lv)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="note">色條由左到右：${['cheap', 'below', 'above', 'pricey'].map((k) => `<span class="val-key val-mix--${k}"></span>${LEVEL[k]}`).join('　')}。</p>
  </section>`;
}

function marketView(d) {
  const m = d.market;
  const tx = m.taiex;
  const ts = m.tsmc;
  const r = m.rules;
  const st = STANCE[m.stance];
  const t = m.tranches;

  const ladder = t.levels.map((lvl, k) => {
    const on = k < t.used;
    return `<li class="${on ? 'is-on' : ''}">
      <span>第 ${k + 1} 份</span>
      <span>離 ${r.lookback} 日高點跌 ${t.step * (k + 1)}%</span>
      <span class="rule-ladder__now">${fmt(lvl, 0)} 點${on ? ' ✓' : ''}</span>
    </li>`;
  }).join('') + `<li><span>第 ${t.total} 份</span><span>永遠不動：不 All in</span><span class="rule-ladder__now">—</span></li>`;

  const t2 = d.stocks && d.stocks['2330'];
  const tsCard = ts ? `<section class="card val-tsmc">
      <h2>台積電 <small>佔大盤約四成</small></h2>
      <div class="val-tsmc__body">
        <b class="val-tsmc__big ${m.tsmcSignal ? 'is-warn' : 'is-ok'}">${m.tsmcSignal ? '下跌：進場訊號' : '沒有明顯下跌'}</b>
        <p class="num">收 ${fmt(ts.c)}（${pct(ts.chg, 2)}）· 離 ${r.lookback} 日高 <em class="${dir(ts.dd)}">${pct(ts.dd)}</em>（門檻 ${r.tsmcDd}%）</p>
        ${t2 && t2.pe ? `<div class="val-tsmc__pe"><span>本益比 <b class="num">${fmt(t2.pe, 1)} 倍</b> ${lvChip(t2.peLv)}</span>${bandBar(t2.pe, t2.peBand)}
          ${t2.peBand ? `<small class="num">近 ${t2.peBand.years} 年 平均最低 ${fmt(t2.peBand.lo, 1)}／平均 ${fmt(t2.peBand.avg, 1)}／平均最高 ${fmt(t2.peBand.hi, 1)}</small>` : ''}</div>` : ''}
      </div>
      <p class="note">規則：單日跌 ${Math.abs(r.tsmcDay)}% 以上，或離 ${r.lookback} 日高點跌 ${Math.abs(r.tsmcDd)}% 以上。
        業績好的權值股跌下來會有買盤支撐，而大盤跟著它走——所以它跌的那天，布局的是<b>市值型 ETF</b>，
        勇敢一點才是正 2。</p>
    </section>` : '';

  return `<div class="val-grid">
    <section class="card val-hero is-${st.tone}">
      <span class="val-hero__lab">大盤判斷 · 加權指數 ${esc(tx.d)}</span>
      <b class="val-hero__big">${esc(st.title)}</b>
      <p>${esc(st.act)}</p>
      <div class="val-hero__stats">
        <div><span>加權 <em class="${dir(tx.chg)}">${pct(tx.chg, 2)}</em></span><b class="num">${fmt(tx.c, 0)}</b></div>
        <div><span>離 ${r.lookback} 日高點</span><b class="num ${dir(tx.dd)}">${pct(tx.dd)}</b></div>
        <div><span>該動用的資金</span><b class="num accent">${t.used} / ${t.total} 份</b></div>
      </div>
    </section>
    <section class="card val-ladder-card">
      <h2>分批的梯子 <small>${r.lookback} 日高點 ${fmt(tx.hi, 0)} · 每跌 ${t.step}% 動一份 · 第 ${t.total} 份永遠不動</small></h2>
      ${ladderBar(tx, t, r)}
      <details class="val-ladder__more"><summary>每一份的點位</summary><ol class="rule-ladder">${ladder}</ol></details>
      <p class="note">高點是最近 ${r.lookback} 個交易日的最高收盤 ${fmt(tx.hi, 0)}，${r.lookback} 日高低差 ${pct(tx.range)}。單日跌 ${Math.abs(r.dipDay)}% 算下跌、
        ${Math.abs(r.crashDay)}% 算大跌；離高點不到 ${Math.abs(r.nearHigh)}% 算高檔。</p>
    </section>
    ${tsCard}
    ${themePeek(d)}
    <section class="card val-lev">
      <h2>正 2 <small>槓桿 ETF</small></h2>
      <p class="rule-level rule-level--${m.box ? 'stop' : 'ok'}">
        <b>${m.box ? '盤整中：正 2 會越盤越低' : '不是區間盤整'}</b>
        <span>${r.lookback} 日高低差 ${pct(tx.range)}（門檻 ${r.boxRange}%）</span>
      </p>
      <p class="note">正 2 每天重設槓桿：漲了加碼、跌了減碼。一路漲會超過兩倍，一路跌也不會歸零，
        最怕的是<b>來回盤整</b>——加碼後碰到下跌多賠、減碼後碰到上漲少賺。預期往上才定期定額買；
        預期盤整或下跌就完全不要買；不會預測的話，只在大跌時分散資金慢慢買。</p>
    </section>
  </div>`;
}

// --------------------------------------------------------------------------
// 2. 題材
// --------------------------------------------------------------------------

function themeView(d) {
  const rows = d.themes.map((t) => {
    const key = `${t.g}|${t.s}`;
    const open = state.openT.has(key);
    const tags = t.tags.map((k) => `<span class="chip accent">${TAG[k]}</span>`).join('');
    const both = t.tags.includes('vol') && t.tags.includes('price');
    const lv = ['cheap', 'below', 'above', 'pricey']
      .filter((k) => t.lv[k]).map((k) => `${LEVEL[k]} ${t.lv[k]}`).join('・');

    let body = '';
    if (open) {
      const members = t.codes.filter((c) => d.stocks[c]).map((c) => [c, d.stocks[c]])
        .sort((a, b) => pos(a[1]) - pos(b[1]));
      body = `<div class="val-theme__body">${members.map(([c, s]) => valuationRow(c, s)).join('')}</div>`;
    }

    return `<article class="val-theme ${open ? 'is-open' : ''} ${both ? 'is-hot' : ''}">
      <button class="val-theme__head" data-t="${esc(key)}">
        <span class="val-theme__name">${open ? '▾' : '▸'} ${esc(t.s)} <small>${esc(t.g)}</small></span>
        <span class="val-theme__tags">${both ? '<span class="chip val-hot">量價齊揚</span>' : ''}${tags}</span>
        <span class="val-theme__nums">
          營收年增中位數 <b class="${dir(t.yoy)}">${pct(t.yoy)}</b>（上月 ${pct(t.yoyPrev)}）
          ・創一年新高 ${t.high}/${t.revN}
          ${t.quotes ? `・報價三個月 <b class="${dir(t.qm3)}">${pct(t.qm3)}</b>` : ''}
        </span>
        <span class="val-theme__lv">${lv || '沒有可評價的成分股'}${t.digest ? `・成長消化得掉 ${t.digest}` : ''}</span>
      </button>
      ${body}
    </article>`;
  }).join('');

  return `<section class="card">${rows}</section>`;
}

/** 題材這一段的說明：放進分頁列那張卡（這一段第一張卡原本只有說明，收起來只剩一行） */
function themeExplain(d) {
  const r = d.rules;
  return `<details class="explain"><summary>這一段在講什麼</summary>
      <p class="lede">找題材的順序是：<b>哪裡在漲價、缺貨</b> → 往上下游找受惠股 → 看獲利成長 → 最後才看本益比。
      這裡把「漲價、缺貨」換成抓得到的兩個訊號：<b>量</b>是子族群 ${esc(d.revMonth)} 月營收年增率的中位數
      （≥ ${r.volUp}% 量增、比上月多 ${r.volAccel} 個百分點加速、過半公司創一年新高），
      <b>價</b>是「上游報價」裡對到這一族的報價近三個月漲跌（≥ ${r.priceUp}% 價漲）。量價齊揚的排最前面。
      點開看成分股在自己歷史區間的哪一格。</p>
      </details>`;
}

// --------------------------------------------------------------------------
// 3. 估值
// --------------------------------------------------------------------------

/** 本益比相對平均的位置，排序用：越小越便宜；不評價的排最後。 */
function pos(s) {
  if (s.pe === null || !s.peBand || !s.peLv) return Infinity;
  return s.pe / s.peBand.avg;
}

function valuationRow(code, s) {
  const rev = s.rev;
  const growth = rev ? `營收年增 <span class="${dir(rev.yoy)}">${pct(rev.yoy)}</span>${rev.high ? '・新高' : ''}` : '沒有營收';
  const fwd = s.fwd ? `<span class="val-fwd" title="若獲利跟近三月營收同速成長的粗估">粗估明年 ${fmt(s.fwd, 1)} 倍</span>` : '';
  return stockLink(code, s, bandBar(s.pe, s.peBand), `
      <span class="value">${s.pe ? `${fmt(s.pe, 1)} 倍` : '虧損'} ${lvChip(s.peLv)}</span>
      <span class="price">${growth}</span>
      ${s.digest ? '<span class="price val-digest">成長消化得掉</span>'
    : s.trap ? '<span class="price val-trap">營收衰退，小心是陷阱</span>'
      : fwd ? `<span class="price">${fwd}</span>` : ''}`);
}

function stockView(d) {
  const all = Object.entries(d.stocks);
  const rows = all.filter(([, s]) => (state.lv === 'digest' ? s.digest : s.peLv === state.lv));
  if (state.sort === 'yoy') rows.sort((a, b) => ((b[1].rev || {}).yoy ?? -999) - ((a[1].rev || {}).yoy ?? -999));
  else rows.sort((a, b) => pos(a[1]) - pos(b[1]));
  const count = (k) => all.filter(([, s]) => (k === 'digest' ? s.digest : s.peLv === k)).length;
  const rated = all.filter(([, s]) => s.peLv).length;
  const r = d.rules;

  return `<section class="card">
      <details class="explain"><summary>這一段在講什麼</summary>
      <p class="lede">本益比只跟<b>它自己</b>的歷史比。近 ${r.bandYears} 年每一年各取最低、平均、最高，
      平均起來是三道門檻：≤ 平均最低叫<b>便宜</b>、≤ 平均叫<b>相對便宜</b>、再往上是偏貴、≥ 平均最高是昂貴。
      題材族群與金融股共 ${all.length} 檔，${rated} 檔評得出來（虧損、歷史不滿 ${r.minYears} 年的不評價）。
      便宜的前提是<b>業績沒問題</b>：本益比低、但近三個月營收平均負成長的，標成「小心是陷阱」。</p>
      </details>
      <div class="controls">
        ${pills('lv', LEVEL_FILTERS.map((o) => ({ ...o, label: `${o.label} ${count(o.value)}` })), state.lv)}
        ${pills('sort', STOCK_SORTS, state.sort)}
      </div>
      ${state.lv === 'digest' ? `<p class="note">「現在的昂貴，可能是未來的便宜」：本益比偏貴或昂貴，但近三個月營收年增 ${r.growthMin}%～${r.growthMax}%，
        如果獲利跟營收同速成長，明年的本益比會回到平均以下。這是<b>粗估</b>——營收成長不等於獲利成長，
        毛利率一變就不成立。</p>` : ''}
    </section>
    <section class="card">
      ${rows.length ? rows.map(([c, s]) => valuationRow(c, s)).join('') : '<p class="hint">這一格今天沒有標的。</p>'}
    </section>`;
}

// --------------------------------------------------------------------------
// 3b. 本益比排行：全市場（不只題材股與金融股），單純照近四季本益比排
// --------------------------------------------------------------------------

/*
 * 時間軸：value/pe/{twse,tpex}/YYYY-MM.json 是每個月最後一個交易日的全市場本益比
 * （fetch_value.py 寫的，本來就在網站上），選到過去的月份時才去抓，抓過的留著。
 * 最新那個月直接用 value.json 的 peAll，不另外抓。
 */
const peHist = {};            // 月份 -> {d: 日期, rows} | null（載不到） | 'loading'

function peMonths(d) {
  const out = [];
  const last = (d.peAsof || '').slice(0, 7);
  let [y, m] = (d.peSince || last).split('-').map(Number);
  for (let k = 0; k < 400; k += 1) {
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    out.push(ym);
    if (ym >= last) break;
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  return out;
}

async function loadPeMonth(d, month) {
  if (peHist[month] !== undefined) return;
  peHist[month] = 'loading';
  const meta = new Map((d.peAll || []).map((r) => [r[0], [r[1], r[6]]]));
  for (const [c, s] of Object.entries(d.stocks)) if (!meta.has(c)) meta.set(c, [s.n, s.ind]);
  try {
    const got = await Promise.all(['twse', 'tpex'].map(async (mk) => {
      const res = await fetch(`${DATA}/value/pe/${mk}/${month}.json`);
      if (!res.ok) throw new Error(`${mk} ${month} ${res.status}`);
      return [mk, await res.json()];
    }));
    const rows = [];
    let day = null;
    for (const [mk, body] of got) {
      day = day && day > body.d ? day : body.d;
      for (const [code, [pe, yld, pb]] of Object.entries(body.c || {})) {
        if (!(pe > 0)) continue;
        const [name, ind] = meta.get(code) || [null, null];
        rows.push([code, name, mk === 'twse' ? 't' : 'o', pe, yld || null, pb || null, ind]);
      }
    }
    peHist[month] = { d: day, rows };
  } catch (err) {
    console.error(err);
    peHist[month] = null;
  }
  if (curSec() === 'pe' && state.peMonth === month) render();
}

function peView(d) {
  const all = d.peAll || [];
  if (!all.length) return '<section class="card"><p class="hint">還沒有全市場本益比資料，要等 build_value.py 重跑一次。</p></section>';
  const months = peMonths(d);
  const latest = months[months.length - 1];
  const month = state.peMonth && months.includes(state.peMonth) && state.peMonth !== latest ? state.peMonth : null;
  const years = [...new Set(months.map((m) => m.slice(0, 4)))].reverse();

  let src = { d: d.peAsof, rows: all };
  if (month) {
    const h = peHist[month];
    if (h === undefined) loadPeMonth(d, month);
    src = h && h !== 'loading' ? h : null;
  }
  const nowPe = new Map(all.map((r) => [r[0], r[3]]));
  const inds = [...new Set(all.map((r) => r[6]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
  // 獲利高峰／崩落：現在 EPS ÷ 過去 epsWindow 個月平均（只有最新那天有，過去月份不算）
  const r = d.rules;
  const flagOf = (ratio) => (ratio === null || ratio === undefined ? null
    : ratio > r.epsPeak ? 'peak' : ratio < r.epsFall ? 'fall' : null);
  const flagOn = !month;
  const rows = src ? src.rows.filter(([, , mk, , , , ind, ratio]) =>
    (state.peMk === 'all' || mk === state.peMk) && (!state.peInd || ind === state.peInd)
    && (!flagOn || state.peFlag === 'all' || (state.peFlag === 'flag') === Boolean(flagOf(ratio)))) : [];
  rows.sort((a, b) => (state.peSort === 'desc' ? b[3] - a[3] : a[3] - b[3]) || a[0].localeCompare(b[0]));
  const shown = rows.slice(0, state.peN);
  const peMax = d.rules.peMax;

  const yrs = Math.round(r.epsWindow / 12);
  const flagText = (ratio) => {
    const f = flagOf(ratio);
    if (!flagOn || !f) return '';
    return f === 'peak'
      ? `<span class="price"><span class="val-flag val-flag--peak">⚠ 獲利高峰</span> 近 ${yrs} 年平均的 ${fmt(ratio, 1)} 倍</span>`
      : `<span class="price"><span class="val-flag val-flag--fall">⚠ 獲利崩落</span> 近 ${yrs} 年平均的 ${fmt(ratio, 1)} 倍</span>`;
  };

  const line = ([code, name, mk, pe, yld, pb, ind, ratio], i) => {
    const s = d.stocks[code];
    const now = nowPe.get(code);
    return `<a class="row val-row val-pe-row" href="index.html#/stock/${esc(code)}">
      <span class="rank"><span class="no sm">${i + 1}</span></span>
      <span class="ident">
        <span class="name">${esc(name || code)}</span>
        <span class="code">${esc(code)} · ${mk === 't' ? '上市' : '上櫃'} ${indTag(ind)}</span>
      </span>
      <span class="figures">
        <span class="value">${fmt(pe, 1)} 倍 ${!month && s ? lvChip(s.peLv) : ''}</span>
        <span class="price">殖利率 ${yld ? `${fmt(yld, 2)}%` : '—'}・股淨比 ${pb ? fmt(pb, 2) : '—'}</span>
        ${flagText(ratio)}
        ${month ? `<span class="price val-muted">現在 ${now ? `${fmt(now, 1)} 倍` : '虧損或已下市'}</span>` : ''}
        ${pe > peMax ? `<span class="price val-muted">超過 ${peMax} 倍：獲利接近零</span>` : ''}
      </span>
    </a>`;
  };

  let body;
  if (!src) {
    body = peHist[month] === null ? `<p class="hint">${esc(month)} 的資料載不到。</p>` : '<p class="hint">載入中…</p>';
  } else {
    body = `${shown.length ? shown.map(line).join('') : '<p class="hint">這個條件下沒有標的。</p>'}
      ${rows.length > shown.length ? `<button class="pill val-more" data-pemore="1">再顯示 ${Math.min(PE_PAGE, rows.length - shown.length)} 檔（共 ${rows.length} 檔）</button>` : ''}`;
  }

  return `<section class="card">
      <details class="explain"><summary>這一段在講什麼</summary>
      <p class="lede">全市場有本益比的個股，照<b>近四季</b>本益比直接排，虧損的不列。
      這是絕對數字，不同產業不能直接比——金融、營建、航運的本益比本來就低；排在最前面的個位數，常是賣地、處分投資這類一次性獲利撐出來的，點進去看營收與 EPS 再說。要看一檔跟它自己的歷史比貴不貴，用同一分頁的「估值位階」那一段。
      有色塊的是題材股或金融股，顯示它今天在自己歷史區間的位階。</p>
      </details>
      <details class="val-defs">
        <summary>標示怎麼看</summary>
        <dl>
          <dt>位階色塊 ${lvChip('cheap')} ${lvChip('below')} ${lvChip('above')} ${lvChip('pricey')}</dt>
          <dd>只有題材股與金融股有。拿<b>它自己</b>的本益比比：近 ${r.bandYears} 年每 12 個月各取最低、平均、最高，
            再各自平均成三道門檻（虧損與超過 ${r.peMax} 倍的月份不算，至少要 ${r.minYears} 年）。
            現在 ≤ 平均最低是<b>便宜</b>、≤ 平均是<b>相對便宜</b>、< 平均最高是<b>偏貴</b>、再往上是<b>昂貴</b>。</dd>
          <dd>回測（2021-12 起、還原含息、跟全市場中位數比）：<b>相對便宜</b>一年後約 55% 贏、多 2～3%，前後兩段都一樣；
            <b>便宜</b>反而只有五成左右——最便宜那一格常是獲利在高峰的循環股：它過去本益比高是因為那時獲利低，
            獲利一衝上來本益比就跌破區間下緣。便宜裡的高峰股一年後只有 37～41% 贏。
            <b>同一列同時出現「便宜」與「獲利高峰」，以警示為準。</b></dd>
          <dt><span class="val-flag val-flag--peak">⚠ 獲利高峰</span> <span class="val-flag val-flag--fall">⚠ 獲利崩落</span></dt>
          <dd>現在的近四季 EPS 跟近 ${yrs} 年（每月底的近四季 EPS）平均比：${r.epsPeak} 倍以上是高峰，不到 ${r.epsFall} 倍是崩落。
            回測裡本益比低兩成但獲利在高峰的，一年後只有三到四成贏，兩段都輸——記憶體、航運高峰期的低本益比就是這種。
            崩落的反過來，以前很會賺、現在不賺，用平均獲利算看起來便宜，一樣輸。
            本益比高的成長股也可能被標高峰，那只是獲利成長很快，回測沒有測這一種。虧損的月份當成 0，所以倍數偏低。
            時間軸切到過去的月份時不標。</dd>
          <dt>產業顏色</dt>
          <dd class="ind-legend">${IND_FAMILIES.map((f) => `<span class="ind-tag ind--${f.key}">${esc(f.label)}</span>`).join(' ')}</dd>
        </dl>
      </details>
      <div class="cond"><b>時間</b><div class="pills">
        <button class="pill ${month ? '' : 'active'}" data-peyear="now">最新</button>
        ${years.map((y) => `<button class="pill ${month && month.startsWith(y) ? 'active' : ''}" data-peyear="${y}">${y}</button>`).join('')}
      </div></div>
      ${month ? `<div class="cond"><b>${esc(month.slice(0, 4))}</b><div class="val-pe-months">
        ${Array.from({ length: 12 }, (_, k) => {
    const ym = `${month.slice(0, 4)}-${String(k + 1).padStart(2, '0')}`;
    const ok = months.includes(ym) && ym !== latest;
    return `<button class="pill ${ym === month ? 'active' : ''}" data-pemonth="${ym}" ${ok ? '' : 'disabled'}>${k + 1} 月</button>`;
  }).join('')}
      </div></div>` : ''}
      <p class="val-pe-asof">${month ? `${esc(src ? src.d : month)}（月底）的排行` : `${esc(d.peAsof)}，最新`}</p>
      <div class="cond"><b>排序</b>${pills('pesort', PE_SORTS, state.peSort)}</div>
      <div class="cond"><b>市場</b>${pills('pemk', PE_MARKETS, state.peMk)}</div>
      ${flagOn ? `<div class="cond"><b>警示</b>${pills('peflag', PE_FLAGS, state.peFlag)}</div>` : ''}
      <div class="cond"><b>產業</b><select id="pe-ind"><option value="">全部產業</option>${inds
    .map((x) => `<option value="${esc(x)}" ${x === state.peInd ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></div>
      ${month ? `<p class="note">過去月份是那個月最後一個交易日的本益比；名稱與產業用今天的，已下市的只顯示代號、選產業時不會出現。
        「現在」是 ${esc(d.peAsof)} 的本益比。</p>` : ''}
    </section>
    <section class="card">${body}</section>`;
}

// --------------------------------------------------------------------------
// 4. 存股
// --------------------------------------------------------------------------

function incomeView(d) {
  const fin = Object.entries(d.stocks).filter(([, s]) => s.ind === '金融保險' && s.pb)
    .sort((a, b) => (b[1].yld || 0) - (a[1].yld || 0));
  const row = ([code, s]) => {
    const under = s.yldPrice && s.price ? s.price <= s.yldPrice : false;
    return stockLink(code, { ...s, subs: [] }, bandBar(s.pb, s.pbBand), `
      <span class="value">殖利率 ${s.yld ? `${fmt(s.yld, 2)}%` : '—'} ${s.state ? '<span class="chip accent">官股</span>' : ''}</span>
      <span class="price">股淨比 ${fmt(s.pb, 2)} ${lvChip(s.pbLv)}</span>
      <span class="price">5% 價 ${s.yldPrice ? fmt(s.yldPrice, 2) : '—'}${under ? '・<b class="val-good">股價在下面</b>' : ''}</span>`);
  };
  return `<section class="card">${fin.map(row).join('')}</section>`;
}

function incomeExplain(d) {
  const r = d.rules;
  return `<details class="explain"><summary>這一段在講什麼</summary>
      <p class="lede">存股的前提是<b>不會倒</b>：往下攤平只對不會歸零的東西有意義。金融股用比較保守的<b>股淨比</b>
      看位階（門檻算法同估值），<b>5% 殖利率價 = 現金股利 × ${r.yieldPrice}</b>，股價在它下面，殖利率就有 5%。
      官股銀行另外標出來。照殖利率由高到低排。</p>
      <p class="note">殖利率是證交所與櫃買用最近一次的股利算的；配股（股票股利）不在裡面，愛配股的金融股會被低估。</p>
      </details>`;
}

// --------------------------------------------------------------------------
// 5. 價差
// --------------------------------------------------------------------------

function kdView(d) {
  const groups = ['addmore', 'buy', 'pause', 'sell'].map((sig) => {
    const list = d.kd.filter((k) => k.sig === sig);
    if (!list.length) return '';
    return `<section class="card">
      <h2>${esc(KD_SIG[sig].label)} <small>${list.length} 檔</small></h2>
      ${list.map((k) => `<a class="row val-row" href="index.html#/stock/${esc(k.c)}">
        <span class="val-row__band"><span class="val-k val-k--${KD_SIG[sig].tone}">K ${fmt(k.k, 0)}</span></span>
        <span class="ident">
          <span class="name">${esc(k.n || k.c)}</span>
          <span class="code">${esc(k.c)} · ${k.etf ? 'ETF' : '金融股'}</span>
        </span>
        <span class="figures">
          <span class="value">${fmt(k.price)}</span>
          <span class="price">D ${fmt(k.d, 0)}・週 K ${k.wk === null ? '—' : fmt(k.wk, 0)}</span>
        </span>
      </a>`).join('')}
    </section>`;
  }).join('');

  return groups || '<section class="card"><p class="hint">今天沒有 KD 訊號。</p></section>';
}

function kdExplain(d) {
  const r = d.rules;
  return `<details class="explain"><summary>這一段在講什麼</summary>
      <p class="lede">做價差只用 KD：日 K &lt; ${r.kdLow} 分批買、到 ${r.kdPause} 暫停加碼、&gt; ${r.kdHigh} 分批賣；
      日 K 已低、週 K 也 &lt; ${r.kdLow} 的，是「續跌還可以再加碼」。<b>只用在不會歸零的東西上</b>——
      名單只有近 20 個交易日進過成交值前 300 名的原型 ETF（不含債券、槓桿、反向——後兩者長期會被磨耗）與金融股。</p>
      <p class="note">股價不可能每次猜對：分批進、分批出，有賺就好，再等下一次。借錢買的部位不要長抱。</p>
      </details>`;
}

// --------------------------------------------------------------------------
// 6. 規則
// --------------------------------------------------------------------------

// --------------------------------------------------------------------------
// 7. 回測
// --------------------------------------------------------------------------

const HORIZONS = [
  { value: '3', label: '持有 3 個月' },
  { value: '6', label: '持有 6 個月' },
  { value: '12', label: '持有 12 個月' },
];

// 回測的組。後三組是把前兩格再依業績切開，或把偏貴那兩格挑出成長夠的——
// 驗證的是頁面上那兩條補充規則，所以跟四格並列、但用縮排標出它們是子集合。
const BT_GROUPS = [
  { key: 'cheap', label: '便宜' },
  { key: 'below', label: '相對便宜' },
  { key: 'above', label: '偏貴' },
  { key: 'pricey', label: '昂貴' },
  { key: 'solid', label: '便宜＋營收沒衰退', sub: true },
  { key: 'trap', label: '便宜＋營收衰退（陷阱）', sub: true },
  { key: 'digest', label: '偏貴＋成長消化得掉', sub: true },
];

async function loadBacktest() {
  if (state.bt !== undefined) return;
  state.bt = null;
  try {
    const res = await fetch(`${DATA}/value_backtest.json`);
    if (!res.ok) throw new Error(res.status);
    state.bt = await res.json();
  } catch (err) {
    console.warn('載不到回測', err);
    state.bt = false;
  }
  render();
}

/** 一句話的結論：只講資料說了什麼，並且把「說不了什麼」接在後面。 */
function btVerdict(g) {
  const c = g.cheap;
  const p = g.pricey;
  if (!c || !p || !c.n || !p.n) return '樣本不足，下不了結論。';
  const gap = c.medEx - p.medEx;
  const lead = gap >= 1
    ? `便宜那一格的超額中位數比昂貴那一格多 <b>${gap.toFixed(1)}</b> 個百分點，這把尺在這段期間<b>有用</b>。`
    : gap <= -1
      ? `便宜那一格反而比昂貴那一格少 <b>${(-gap).toFixed(1)}</b> 個百分點，這把尺在這段期間<b>不管用</b>——多頭裡漲最多的常常本來就貴。`
      : '便宜與昂貴兩格的差距不到 1 個百分點，這段期間<b>看不出差別</b>。';
  const s = g.solid;
  const t = g.trap;
  const trap = s && t && s.n && t.n
    ? (s.medEx - t.medEx >= 1
      ? `便宜而營收沒衰退的，比營收衰退的多 ${(s.medEx - t.medEx).toFixed(1)} 個百分點：「便宜的前提是業績沒問題」站得住。`
      : `便宜而營收沒衰退的，沒有比營收衰退的好（差 ${(s.medEx - t.medEx).toFixed(1)} 個百分點）：陷阱這條在這段期間沒有幫上忙。`)
    : '';
  return `${lead}${trap}`;
}

function backtestView() {
  if (state.bt === undefined || state.bt === null) {
    loadBacktest();
    return '<p class="hint">載入回測中…</p>';
  }
  if (state.bt === false) {
    return `<p class="hint">回測資料載不到。要先跑 <code>scripts/build_value_backtest.py</code>。</p>`;
  }
  const bt = state.bt;
  const g = bt.groups[state.h];
  const per = bt.periods[state.h];
  const cell = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
  const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
  const rows = BT_GROUPS.map(({ key, label, sub }) => {
    const x = g[key] || { n: 0 };
    return `<tr class="${sub ? 'val-bt-sub' : ''}">
      <th>${sub ? '└ ' : ''}${esc(label)}</th>
      <td><b>${x.n ? x.n.toLocaleString('zh-TW') : '—'}</b></td>
      <td><b class="${cls(x.med)}">${cell(x.med)}</b></td>
      <td><b class="${cls(x.medEx)}">${cell(x.medEx)}</b></td>
      <td><b>${x.n ? `${x.up}%` : '—'}</b></td>
      <td><b>${x.n ? `${x.beat}%` : '—'}</b></td>
    </tr>`;
  }).join('');

  const years = [...new Set(Object.values(bt.byYear[state.h] || {}).flatMap((y) => Object.keys(y)))].sort();
  const yearRows = BT_GROUPS.filter(({ key }) => (bt.byYear[state.h] || {})[key]).map(({ key, label, sub }) => `<tr class="${sub ? 'val-bt-sub' : ''}">
      <th>${sub ? '└ ' : ''}${esc(label)}</th>
      ${years.map((y) => {
        const v = bt.byYear[state.h][key][y];
        return `<td><b class="${cls(v)}">${cell(v)}</b></td>`;
      }).join('')}
    </tr>`).join('');

  return `<section class="card">
      <details class="explain"><summary>這一段在講什麼</summary>
      <p class="lede">把「今天」換成過去的每一個月底：用<b>那時候</b>看得到的本益比區間與營收，照這一頁同一套規則判位階，
      再看之後的報酬。報酬含當時殖利率換算的現金股利；<b>超額</b>是減掉同一個月底全市場普通股的報酬中位數（等權）。
      範圍是全市場，不是題材清單——題材清單是今天挑的，拿它回測等於先挑了贏家。</p>
      </details>
      <div class="controls">${pills('h', HORIZONS, state.h)}</div>
      <p class="rule-level rule-level--${(g.cheap && g.pricey && g.cheap.medEx - g.pricey.medEx >= 1) ? 'ok' : 'warn'}">
        <span>${btVerdict(g)}</span></p>
      <div class="tbl-wrap"><table class="tbl val-bt">
        <thead><tr><th>當時的位階</th><th>樣本（檔×月）</th><th>報酬中位數</th><th>超額中位數</th><th>上漲比例</th><th>贏市場比例</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="note">起點是 ${esc(per.from || '—')} 到 ${esc(per.to || '—')} 的 ${per.n} 個月底。本益比資料從 ${esc(bt.dataFrom)} 開始，
        區間要滿三年才評價，所以最早只能從 ${esc(bt.firstRated || '—')} 起算。</p>
    </section>
    <section class="card">
      <h2>逐年的超額中位數 <small>一年贏、一年輸的話，平均起來的數字不可信</small></h2>
      <div class="tbl-wrap"><table class="tbl val-bt">
        <thead><tr><th>起點年份</th>${years.map((y) => `<th>${esc(y)}</th>`).join('')}</tr></thead>
        <tbody>${yearRows}</tbody>
      </table></div>
    </section>
    <section class="card note">
      <h2>這組數字不能說明的</h2>
      <p><b>整段幾乎都是 AI 多頭。</b>多頭裡漲最多的常常本來就貴，「便宜」輸很正常；便宜真正的價值是空頭裡跌得少，
        這一段資料回答不了。</p>
      <p><b>樣本數看起來比實際可靠。</b>每個月重判一次、持有期又重疊，同一檔會連續好幾個月被算進同一組，樣本是「檔 × 月」，
        不是獨立的次數。</p>
      <p><b>股票股利與分割補不回來。</b>收盤價沒有還原權息，現金股利用殖利率補了，配股與分割沒有；配股多的金融股、營建股
        會被低估。只看中位數，就是為了不讓幾檔分割把數字拉走。</p>
      <p><b>存活者偏誤。</b>下市、合併的公司在期末沒有價格，被排除在外，每一組都偏高一點。</p>
    </section>`;
}

function rulesView(d) {
  const r = d.rules;
  const m = d.market.rules;
  const items = [
    ['前提', '台股長期往上、權值股帶著大盤走。所以大跌是撿便宜的時候，不是逃命的時候。'],
    ['高檔不追', `離 ${m.lookback} 日高點不到 ${Math.abs(m.nearHigh)}%：等下跌才買，寧可保留現金。`],
    ['分批、不 All in', `資金分 ${d.market.tranches.total} 份，離高點每多跌 ${d.market.tranches.step}% 動用一份，最後一份永遠不動。`],
    ['股災不選股', `單日跌 ${Math.abs(m.crashDay)}%：直接買市值型 ETF，不花時間挑個股。`],
    ['台積電是訊號', `台積電單日跌 ${Math.abs(m.tsmcDay)}% 或離高點跌 ${Math.abs(m.tsmcDd)}%：布局市值型 ETF。`],
    ['盤整別碰正 2', `${m.lookback} 日高低差 ≤ ${m.boxRange}%：每日重設與複利會磨耗槓桿 ETF。`],
    ['題材先看量價', `營收年增中位數 ≥ ${r.volUp}%、報價三個月 ≥ ${r.priceUp}%：量價齊揚的族群才往下找個股。`],
    ['本益比只跟自己比', `近 ${r.bandYears} 年的平均最低／平均／平均最高是三道門檻；低於平均才叫不貴。`],
    ['昂貴可能是未來的便宜', `近三月營收年增 ${r.growthMin}%～${r.growthMax}% 的，粗估明年本益比；回到平均以下就還能看。金融股與年增超過一倍的景氣循環股不做。`],
    ['不追高昂貴的股票', '需求降、供給增、估值又不便宜的，一點利空就回檔——保命比賺錢重要。'],
    ['存股要不會倒', `往下攤平只對不會歸零的東西；金融股看股淨比，5% 殖利率價 = 股利 × ${r.yieldPrice}。`],
    ['價差用 KD', `K < ${r.kdLow} 買、${r.kdPause} 暫停、> ${r.kdHigh} 賣；只給原型 ETF 與金融股，槓桿與反向不算。`],
    ['專注', '見一個愛一個是最常犯的錯：專注在有把握的標的，好過亂買一大堆。'],
  ];
  return `<section class="card">
      <h2>這一頁的規則</h2>
      <ol class="rule-rules">${items.map(([t, b], k) => `<li><b>${k + 1}｜${esc(t)}</b><span>${esc(b)}</span></li>`).join('')}</ol>
      <p class="note">跟「趨勢紀律」的趨勢派是相反的兩套：那邊跌破均線就走，這邊跌下來才撿。先決定這一筆錢
        屬於哪一派，再照那一派做，不要兩套混用。</p>
    </section>
    <section class="card note">
      <h2>資料與限制</h2>
      <p>本益比、殖利率、股淨比來自證交所 BWIBBU 與櫃買 peQryDate，是<b>近四季</b>的，不是法人預估的明年；
        區間用每個月最後一個交易日的值（${esc(d.peSince)} 起），會略為低估年內真正的最高與最低。</p>
      <p>月營收來自公開資訊觀測站（最新 ${esc(d.revMonth)}）；報價來自本站「上游報價」。收盤到 ${esc(d.asof)}。</p>
      <p>這些都是機械式的判斷，不是投資建議。規則的門檻寫在 <code>scripts/build_value.py</code>。</p>
    </section>`;
}

// --------------------------------------------------------------------------
// 搜尋
// --------------------------------------------------------------------------

/**
 * 符合的代號，排序照「多像」：代號完全相同 > 代號開頭 > 名稱開頭 > 名稱包含 > 子族群名包含。
 * 子族群那一層是讓「ABF」「CPO」這種題材詞也搜得到——使用者腦中的問題常常是一個題材。
 */
function searchHits(d, q) {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const pool = [
    ...Object.entries(d.stocks).map(([c, s]) => [c, s, false]),
    ...Object.entries(d.etfs || {}).map(([c, s]) => [c, s, true]),
  ];
  const scored = [];
  for (const [code, s, etf] of pool) {
    const lc = code.toLowerCase();
    const name = (s.n || '').toLowerCase();
    const subs = (s.subs || []).map(([g, sub]) => `${g} ${sub}`.toLowerCase());
    let score = null;
    if (lc === needle) score = 0;
    else if (lc.startsWith(needle)) score = 1;
    else if (name.startsWith(needle)) score = 2;
    else if (name.includes(needle)) score = 3;
    else if (subs.some((t) => t.includes(needle))) score = 4;
    if (score !== null) scored.push({ code, s, etf, score });
  }
  scored.sort((a, b) => a.score - b.score || a.code.localeCompare(b.code));
  return scored;
}

function kdLine(k, eligible) {
  if (!k) return '<span class="val-muted">KD 資料不足</span>';
  const vals = `<span>日 K ${fmt(k.k, 0)}・D ${fmt(k.d, 0)}・週 K ${k.wk === null ? '—' : fmt(k.wk, 0)}</span>`;
  if (k.sig) return `${vals}<b class="val-k val-k--${KD_SIG[k.sig].tone}">${esc(KD_SIG[k.sig].label)}</b>`;
  return `${vals}${eligible ? '<span class="val-muted">沒有訊號</span>'
    : '<span class="val-muted">KD 價差只給原型 ETF 與金融股，這一檔只列數值</span>'}`;
}

/** 一檔的完整判斷卡：這一頁六個軸對它說了什麼，攤在同一張上。 */
function searchCard({ code, s, etf }, river = false) {
  const link = `<a class="linky" href="index.html#/stock/${esc(code)}">個股頁 ↗</a>`;
  if (etf) {
    return `<article class="val-card">
      <header class="val-card__head"><b>${esc(s.n || code)}</b><small>${esc(code)} · ETF</small>
        <span class="val-card__price">${fmt(s.price)}</span>${link}</header>
      <dl class="val-card__dl">
        <dt>價差</dt><dd>${kdLine(s, true)}</dd>
        <dt>估值</dt><dd><span class="val-muted">ETF 不看本益比位階</span></dd>
      </dl>
    </article>`;
  }

  const j = StockJudge.value.judge(s, state.data.rules);
  const { fin } = j;
  const b = s.peBand;
  const rev = s.rev;
  let note = '';
  if (j.note === 'digest') note = `<b class="val-digest">成長消化得掉：粗估明年 ${fmt(s.fwd, 1)} 倍</b>`;
  else if (j.note === 'trap') note = '<b class="val-trap">營收衰退，便宜可能是陷阱</b>';
  else if (j.note === 'fwd') note = `<span class="val-muted">粗估明年 ${fmt(s.fwd, 1)} 倍</span>`;
  const pe = j.pe === 'none'
    ? '<span class="val-muted">虧損或沒有本益比，不評價</span>'
    : j.pe === 'over'
      ? `<span>${fmt(s.pe, 1)} 倍</span><span class="val-muted">超過 ${state.data.rules.peMax} 倍：獲利接近零時的本益比沒有意義，不評價</span>`
    : `<span>${fmt(s.pe, 1)} 倍 ${lvChip(s.peLv)}</span>${j.pe === 'band'
      ? `<span class="val-muted">平均最低 ${fmt(b.lo, 1)}／平均 ${fmt(b.avg, 1)}／平均最高 ${fmt(b.hi, 1)}（${b.years} 年）</span>`
      : '<span class="val-muted">歷史不滿三年，不評價</span>'}${note}`;
  const growth = rev
    ? `<span>${esc(state.data.revMonth)} 年增 <b class="${dir(rev.yoy)}">${pct(rev.yoy)}</b>（上月 ${pct(rev.yoyPrev)}、近三月平均 ${pct(rev.yoy3)}）</span>${
      rev.high ? '<span class="val-good">營收創一年新高</span>' : ''}`
    : '<span class="val-muted">沒有月營收</span>';
  const { under } = j;
  const income = `<span>殖利率 ${s.yld ? `${fmt(s.yld, 2)}%` : '—'}・5% 殖利率價 ${s.yldPrice ? fmt(s.yldPrice, 2) : '—'}${
    under ? ' <b class="val-good">股價在它下面</b>' : ''}</span>
    <span>股淨比 ${fmt(s.pb, 2)} ${fin ? lvChip(s.pbLv) : '<span class="val-muted">（金融股才用這把尺）</span>'}</span>${
    s.state ? '<span class="chip accent">官股</span>' : ''}`;
  const themes = (s.subs || []).length
    ? s.subs.map(([g, sub]) => `<button class="chip accent val-card__theme" data-goto="${esc(`${g}|${sub}`)}">${esc(sub)}</button>`).join('')
    : `<span class="val-muted">${esc(s.ind || '不在題材族群表上')}</span>`;

  return `<article class="val-card">
    <header class="val-card__head"><b>${esc(s.n || code)}</b><small>${esc(code)}${s.ind ? ` · ${esc(s.ind)}` : ''}</small>
      <span class="val-card__price">${fmt(s.price)}</span>${link}</header>
    <div class="val-card__band">${bandBar(s.pe, b)}</div>
    ${river && b ? riverBlock(code, b) : ''}
    <dl class="val-card__dl">
      <dt>估值</dt><dd>${pe}</dd>
      <dt>營收</dt><dd>${growth}</dd>
      <dt>存股</dt><dd>${income}</dd>
      <dt>價差</dt><dd>${kdLine(s.kd, fin)}</dd>
      <dt>題材</dt><dd>${themes}</dd>
    </dl>
  </article>`;
}

function riverBlock(code, b) {
  const rows = riverFor(code);
  if (rows === undefined) return '<p class="val-muted val-river__wait">河流圖載入中…</p>';
  return rows ? riverChart(rows, b) : '';
}

function searchView(d) {
  const hits = searchHits(d, state.q);
  const shown = hits.slice(0, SEARCH_LIMIT);
  const head = hits.length
    ? `找到 ${hits.length} 檔${hits.length > shown.length ? `，列出前 ${shown.length} 檔——再多打幾個字縮小範圍` : ''}。`
    : '沒有符合的標的。這一頁只收題材族群的成分股、金融股，與成交熱絡的原型 ETF。';
  return `<section class="card"><p class="lede">「${esc(state.q.trim())}」：${head}</p></section>
    ${shown.length ? `<section class="card">${shown.map((h) => searchCard(h, shown.length <= RIVER_MAX_CARDS)).join('')}</section>` : ''}`;
}

// --------------------------------------------------------------------------

function render() {
  const d = state.data;
  $('#meta').textContent = `收盤 ${d.asof} · 本益比 ${d.peAsof} · 營收 ${d.revMonth}`;
  if (state.q.trim()) {
    $('#view').innerHTML = searchView(d);
    LWChart.mount($('#view'));
    return;
  }
  const sec = curSec();
  const tab = TABS.find((x) => x.value === state.tab) || TABS[0];
  const view = { market: marketView, theme: themeView, stock: stockView, pe: peView, income: incomeView, kd: kdView, backtest: backtestView, rules: rulesView }[sec] || marketView;
  // 只有說明、沒有別的東西的段，說明跟「這一頁在講什麼」並排放在分頁列這張卡裡，不另開一張只有一行的卡
  const explain = { theme: themeExplain, income: incomeExplain, kd: kdExplain }[sec];
  const secPills = tab.secs.length > 1
    ? `<div class="controls val-secs">${pills('vsec', SECS.filter((o) => tab.secs.includes(o.value)), sec)}</div>` : '';
  $('#view').innerHTML = `
    <section class="card"><div class="controls val-views">${pills('vtab', TABS, tab.value)}</div>${secPills}
      <div class="val-explains">
      <details class="explain"><summary>這一頁在講什麼</summary>
        <p class="lede">價值派的規則：<b>跌下來、本益比回到自己的歷史低檔才撿</b>，高檔不追。照順序看——
          「今天」先看大盤該動用幾份資金、台積電與正 2（槓桿 ETF）；「挑哪一族」找量價齊揚的題材，ETF 與金融股看 KD 做價差；
          「挑哪一檔」看每一檔的本益比落在自己近五年區間的哪一格、全市場本益比排行、金融股存股；
          「規則與回測」是每一條的門檻，與過去照同一套規則判的位階之後真的有沒有比較會漲。</p>
        <p class="note">跟「趨勢紀律」是相反的兩派：那邊跌破均線就走，這邊跌下來才撿。先決定這一筆錢屬於哪一派，再照那一派做。
          「三套策略」管的是策略帳，也不跟這一頁的份數混用。最上面的搜尋框可以直接查一檔，把這一頁對它的判斷攤在同一張卡上。</p>
      </details>
      ${explain ? explain(d) : ''}
      </div>
    </section>
    ${view(d)}`;
}

function bind() {
  $('#view').addEventListener('click', (ev) => {
    const btn = ev.target.closest('button');
    if (!btn) return;
    const ds = btn.dataset;
    if (ds.vtab) {
      state.tab = ds.vtab;
      save(KEYS.view, state.tab);
    } else if (ds.vsec) {
      goSec(ds.vsec);
    } else if (ds.lv) {
      state.lv = ds.lv;
      save(KEYS.lv, state.lv);
    } else if (ds.h) {
      state.h = ds.h;
      save(KEYS.h, state.h);
    } else if (ds.pesort) {
      state.peSort = ds.pesort;
      state.peN = PE_PAGE;
      save(KEYS.peSort, state.peSort);
    } else if (ds.pemk) {
      state.peMk = ds.pemk;
      state.peN = PE_PAGE;
      save(KEYS.peMk, state.peMk);
    } else if (ds.peyear) {
      // 換年份時盡量留在同一個月；那一年沒有這個月（2019 之前、今年還沒到）就取那一年最後一個有的月
      const months = peMonths(state.data).slice(0, -1);
      if (ds.peyear === 'now') {
        state.peMonth = null;
      } else {
        const mm = (state.peMonth || '').slice(5) || '12';
        const inYear = months.filter((m) => m.startsWith(ds.peyear));
        state.peMonth = inYear.includes(`${ds.peyear}-${mm}`) ? `${ds.peyear}-${mm}` : inYear[inYear.length - 1] || null;
      }
      state.peN = PE_PAGE;
    } else if (ds.pemonth) {
      state.peMonth = ds.pemonth;
      state.peN = PE_PAGE;
    } else if (ds.peflag) {
      state.peFlag = ds.peflag;
      state.peN = PE_PAGE;
      save(KEYS.peFlag, state.peFlag);
    } else if (ds.pemore) {
      state.peN += PE_PAGE;
    } else if (ds.sort) {
      state.sort = ds.sort;
      save(KEYS.sort, state.sort);
    } else if (ds.goto) {
      // 搜尋卡上的題材：清掉搜尋、切到題材軸、展開那一族
      state.q = '';
      $('#q').value = '';
      goSec('theme');
      state.openT.add(ds.goto);
    } else if (ds.t) {
      if (state.openT.has(ds.t)) state.openT.delete(ds.t);
      else state.openT.add(ds.t);
    } else {
      return;
    }
    render();
  });
  $('#view').addEventListener('change', (ev) => {
    if (ev.target.id === 'pe-ind') {
      state.peInd = ev.target.value;
    } else {
      return;
    }
    state.peN = PE_PAGE;
    render();
  });
}

function bindSearch() {
  const input = $('#q');
  if (!input) return;
  input.addEventListener('input', () => {
    state.q = input.value;
    render();
  });
  // Esc 清空。手機上沒有這個鍵，但 type=search 的框本身有清除鈕
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && input.value) {
      input.value = '';
      state.q = '';
      render();
    }
  });
}

function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    /* 記不住就算了，下次回到預設 */
  }
}

function restore() {
  try {
    const pick = (key, list) => {
      const v = localStorage.getItem(key);
      return list.some((o) => o.value === v) ? v : null;
    };
    // 分頁：新值直接用；改版前的 8 個值照 OLD_VIEW 對過去，而且停在原本那一段
    const v = localStorage.getItem(KEYS.view);
    (localStorage.getItem(KEYS.sec) || '').split(',').forEach((x) => {
      if (Object.prototype.hasOwnProperty.call(OLD_VIEW, x)) state.sec[tabOf(x)] = x;
    });
    if (TABS.some((t) => t.value === v)) {
      state.tab = v;
    } else if (Object.prototype.hasOwnProperty.call(OLD_VIEW, v)) {
      goSec(v);
    }
    state.lv = pick(KEYS.lv, LEVEL_FILTERS) || state.lv;
    state.sort = pick(KEYS.sort, STOCK_SORTS) || state.sort;
    state.h = pick(KEYS.h, HORIZONS) || state.h;
    state.peSort = pick(KEYS.peSort, PE_SORTS) || state.peSort;
    state.peMk = pick(KEYS.peMk, PE_MARKETS) || state.peMk;
    state.peFlag = pick(KEYS.peFlag, PE_FLAGS) || state.peFlag;
  } catch (err) {
    /* 讀不到就用預設 */
  }
}

async function main() {
  restore();
  try {
    const res = await fetch(`${DATA}/value.json`);
    if (!res.ok) throw new Error(`value.json ${res.status}`);
    state.data = await res.json();
  } catch (err) {
    console.error(err);
    $('#meta').textContent = '載入失敗';
    $('#view').innerHTML = `<p class="hint">資料載不到。這一頁要等
      <code>scripts/fetch_value.py</code> 與 <code>scripts/build_value.py</code> 跑過一次才有東西。</p>`;
    return;
  }
  bind();
  bindSearch();
  // 個股頁的「估值」連結帶 ?q=代號 過來：直接打開這一檔的判斷卡
  const q = new URLSearchParams(location.search).get('q');
  if (q && $('#q')) {
    state.q = q;
    $('#q').value = q;
  }
  render();
}

main();
