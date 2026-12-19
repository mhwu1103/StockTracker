/*
 * 同盤市場 × 台股族群：jp.html（日股）與 kr.html（韓股）共用這一支。
 *
 * 與 us.html 一樣是獨立頁面，不是排行榜那支 SPA 的分頁：只讀
 * data/{市場}/index.json 一份檔案，不吃交易日與範圍那一整套狀態。
 *
 * 頁面回答的問題：那邊這一段在動，台股這一族跟上了沒。
 *
 * ## 為什麼兩頁一支程式
 *
 * 兩頁的資料**形狀完全一樣**（同一支 scripts/build_pair.py 出的），差的只有文案。
 * 各自一份 jp.js 與 kr.js 就是兩份逐字重複的來源，而這個 repo 已經為了同一件事
 * 付過代價：us.html 以前把 nav.js 的分頁清單手抄一份寫死在自己的 HTML 裡，
 * 版號漏同步了十個版本沒人發現。
 *
 * 所以差異全部收進下面的 MARKETS：一個市場一筆，加第三個同盤市場（港股？）
 * 只要加一筆設定加一個 html 外殼。挑哪一筆看 <body data-view>。
 *
 * us.js 的「看並排」軸長得像但不在這裡：它的資料是 build_us.py 依相關係數那一套
 * 算的、形狀不一樣，共用的只有 style.css 的 .pair-* 與 table.pair。
 *
 * ## 一族拆成子族群區塊
 *
 * 一族十幾檔外股堆成一排、台股再堆成一排，看不出誰對誰——半導體設備那一族裡，
 * 愛德萬對的是鴻勁與穎崴，東京威力科創對的是弘塑與辛耘，兩組人擠在同一段名單裡。
 *
 * 所以表格的單位是 group.blocks 裡的**區塊**（一個子族群）：外股在上、它的台股
 * 緊接在下，差距減的也是同一塊的外股中位數。切分在 build_pair.py 就做完了，
 * 這裡只照著畫。
 *
 * ## 為什麼是表格，不是 .row
 *
 * 全站的清單都用 .row（名次｜名稱｜一個數字，三欄格線）。這一頁不行：它要
 * **一次並排四個期間**再加一欄差距，七欄硬塞進三欄的格線，長字串會掉進
 * 3.4rem 那一欄被壓成一個字寬的直排——第一版就是這樣壞掉的。
 *
 * 並排比較的東西就該用表格。樣式在 style.css 的「並排表」那一節。
 *
 * ## 這兩頁都沒有相關係數，是故意的
 *
 * 美股那一頁有，因為美股收在台股開盤之前，D → D+1 的對齊本身就是一個因果方向。
 * 東京與首爾沒有這個方向：兩邊都是台北時間 8:00 開盤、14:30 收（JST 與 KST
 * 同一個時區），與台股同一天同一盤。同日的相關係數分不出「那邊領先一小時」與
 * 「兩邊都在反映昨夜美股」，而真正可交易的那一小時，日線資料量不到。
 *
 * 2026-09 拿日股實測過：同日原始相關普遍 +26~+70%，兩邊各自扣掉自己大盤後多數
 * 掉到 +5% 以內。放一個那樣的數字上來，只會被當成訊號用。完整的理由寫在
 * scripts/pair.py 的 docstring。
 *
 * 數字全部由 scripts/build_pair.py 算好，這裡只負責顯示——前端不做任何統計。
 */

const DATA = 'data';
const APP_VERSION = (() => {
  const src = document.currentScript?.src || '';
  return new URL(src, location.href).searchParams.get('v') || '?';
})();

const STARS = { 3: '★★★', 2: '★★☆', 1: '★☆☆' };

/*
 * 兩個市場的差異，全部在這裡。
 *
 * 只有文案：資料形狀、欄位、排序、橫條那把尺，兩邊一模一樣。
 *
 * tag 是表格第一欄那一個字。**只放一個字**：「日股」「韓股」兩個字擺在每一列的
 * 最前面，一頁三百列就是三百次「股」——那個字從來不是在分辨什麼，分辨的是
 * 「日」「韓」與「台」。
 *
 * role 是兩頁最不能互抄的一段。日股多半是設備材料的**上游**，韓股多半是同一個
 * 產品線上的**對手**；同樣一個「外股漲、台股不跟」，在日股頁多半讀成台股還沒跟上，
 * 在韓股頁可能是那張單被搶走了。
 */
const MARKETS = {
  jp: {
    label: '日股',
    tag: '日',
    sub: (data) => `供應鏈上對得起來的日股與台股，並排看漲跌幅。
      日股在台北時間 8:00 開盤，比台股早一小時——<b>同一天、同一盤，不是隔夜領先</b>。
      兩邊資料都到 ${esc(data.asof)}。`,
    fxNote: '上漲＝日圓變弱，反向讀',
    lede: '日股台北 8:00 開盤、同一天同一盤，這是同業與上下游的對照，不是隔夜領先。',
    benchHint: `族群漲得比自己的大盤多才叫強。<b>美元日圓</b>那一格要反過來讀：
      它上漲＝日圓變弱，日廠報價競爭力上升，被動元件與工具機容易出現
      「日股漲、台股不跟」——紅色在那一格不代表好消息。`,
    session: `<b>日股不是隔夜領先，是同一盤。</b>東京 9:00–15:30（日本時間）
      ＝台北 8:00–14:30，比台股早開一小時、晚收一小時。所以這裡是<b>同一天</b>的
      漲跌幅並排，不是美股那頁的「昨夜 → 今天」。日股比台股早開的那一小時，
      日線資料量不到。`,
    noCorr: `<b>為什麼沒有相關係數。</b>同日的相關數字分不出「日股領先一小時」
      與「兩邊都在反映昨夜美股」。2026-09 實測 122 個交易日：同日原始相關普遍
      +26~+70%，但兩邊各自扣掉自己大盤之後多數掉到 +5% 以內——那些數字大半是
      「亞股一起動」。放上來只會被當成訊號用，所以不放。`,
    role: `<b>角色跟美股不一樣。</b>美股多半是需求端（客戶的財報決定訂單），
      日股多半是設備材料的<b>上游</b>或正面<b>競爭者</b>。缺料時是台廠受害而不是同漲，
      搶單時是此消彼長。星等 ${STARS[3]} 是「同一條供應鏈的上下游」、
      ${STARS[2]} 是「同業或同一景氣循環」、${STARS[1]} 是「題材情緒」——
      那是供應鏈上的假說，不是漲跌幅的預測。`,
  },
  kr: {
    label: '韓股',
    tag: '韓',
    sub: (data) => `供應鏈上對得起來的韓股與台股，並排看漲跌幅。
      首爾在台北時間 8:00 開盤，比台股早一小時——<b>同一天、同一盤，不是隔夜領先</b>。
      而且韓股多半是<b>對手不是上游</b>：「韓漲台不跟」有時候不是台股落後，
      是那張單被搶走了。兩邊資料都到 ${esc(data.asof)}。`,
    fxNote: '上漲＝韓元變弱，反向讀',
    lede: '韓股台北 8:00 開盤、同一天同一盤；韓股多半是對手，「韓漲台不跟」有時是單被搶走，不一定是台股落後。',
    benchHint: `族群漲得比自己的大盤多才叫強——但 <b>KOSPI</b> 的前兩大權值就是
      三星電子與 SK 海力士，記憶體一動它就動，中小型的設備與材料要改跟
      <b>KOSDAQ</b> 比。<b>美元韓元</b>那一格要反過來讀：它上漲＝韓元變弱，
      韓廠報價競爭力上升，記憶體、面板、鋼鐵、造船容易出現「韓股漲、台股不跟」——
      紅色在那一格不代表好消息。`,
    session: `<b>韓股不是隔夜領先，是同一盤。</b>首爾 9:00–15:30（韓國時間）
      ＝台北 8:00–14:30，比台股早開一小時、晚收一小時。KST 與 JST 是同一個時區，
      所以這一頁與日股頁一樣是<b>同一天</b>的漲跌幅並排，不是美股那頁的
      「昨夜 → 今天」。韓股比台股早開的那一小時，日線資料量不到。`,
    noCorr: `<b>為什麼沒有相關係數。</b>同日的相關數字分不出「韓股領先一小時」
      與「兩邊都在反映昨夜美股」。這一頁沒有自己重跑那組驗證——日股頁跑過了：
      2026-09 的 122 個交易日裡，同日原始相關普遍 +26~+70%，兩邊各自扣掉自己大盤
      之後多數掉到 +5% 以內，剩下的大半是「亞股一起動」。韓國離台灣更近（同一個
      時區、同一批客戶、連指數的權值結構都像），沒有理由更乾淨。`,
    role: `<b>角色跟美股、日股都不一樣。</b>美股多半是需求端（客戶的財報決定訂單），
      日股多半是設備材料的<b>上游</b>；韓股多半是同一個產品線上的<b>對手</b>——
      記憶體、晶圓代工、面板、MLCC、造船、鋼鐵，兩邊搶的是同一批客戶的同一張單。
      報價循環時同漲同跌，搶單時是此消彼長，方向要看那一族在哪一種狀態。
      星等 ${STARS[3]} 是「同一個產品、同一批客戶的直接對手或直接上下游」、
      ${STARS[2]} 是「同業或同一景氣循環」、${STARS[1]} 是「題材情緒」——
      那是供應鏈上的假說，不是漲跌幅的預測。`,
  },
};

/*
 * 挑哪一個市場看 <body data-view>，那個屬性 nav.js 也在用（它靠它知道
 * 「這是獨立頁面，而且停在這一項」）。一個屬性兩個用途，不要再加第二個。
 */
const MARKET = document.body.dataset.view;
const M = MARKETS[MARKET];

const state = {
  data: null,
  span: 1,             // 差距與排序看哪一段：0 昨日、1 週、2 月、3 季
  /*
   * 展開的那一族。桌面上它畫在右邊那一欄，手機與平板上畫在那一列的正下方。
   * undefined＝還沒點過：桌面預設展開排第一的那一族（右欄不該一開始就空著），
   * 窄螢幕預設全收（一欄的版面上先給整張清單）。null＝點過又收起來了。
   */
  sel: undefined,
};

// 兩頁各記各的：在日股頁選了「季」，不該讓韓股頁也跟著換一欄
const SPAN_KEY = `stocktracker.${MARKET}span`;

/*
 * 手機的斷點仍然留著：它決定的是要不要重畫（例如大盤格子的排法），
 * 而展開的那一族畫在哪裡看下面的 STACK_MQ。
 */
const NARROW_MQ = '(max-width: 767px)';

/** 版面疊成一欄（< 1024px）：展開的那一族改畫在清單裡、那一列底下。 */
const STACK_MQ = '(max-width: 1023px)';
const stacked = () => window.matchMedia(STACK_MQ).matches;

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v, digits = 1) => (v === null || v === undefined
  ? '—'
  : v.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const trend = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const signedPct = (v, digits = 2) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${num(v, digits)}%`);

/*
 * 收盤價一定要帶單位：外股是日圓或韓元、台股是台幣，13,075 円與 944 元擺在同一欄
 * 卻不能互相比較。單位與小數位數都由 build_pair.py 決定，前端不猜——指數與匯率
 * 的單位是空字串（那是點數不是錢），而日圓報價 156.13 四捨五入成整數就看不出
 * 當天的變化，KOSDAQ 在 800 點上下也是同一件事。
 */
const price = (r) => (r.px === null || r.px === undefined ? '—'
  : `${num(r.px, r.dp ?? 0)}${r.cur ? `<span class="cur">${esc(r.cur)}</span>` : ''}`);

const spanLabel = () => state.data.spans[state.span] || '';

function pills(name, options, current) {
  return `<div class="pills">${options
    .map((o) => `<button class="pill ${o.value === current ? 'active' : ''}" data-${name}="${o.value}">${esc(o.label)}</button>`)
    .join('')}</div>`;
}

/** 差距：台股中位 − 外股中位。正值代表台股走得比它的對照強。 */
function gapOf(g) {
  const f = g.fxMed[state.span];
  const t = g.twMed[state.span];
  return (f === null || f === undefined || t === null || t === undefined) ? null : t - f;
}

function sortedGroups() {
  return state.data.groups.slice().sort((a, b) => {
    const [x, y] = [gapOf(a), gapOf(b)];
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return y - x;
  });
}

// --------------------------------------------------------------------------
// 版面
// --------------------------------------------------------------------------

/*
 * 開頭那一段：固定的說明，不是算出來的導讀。
 *
 * 這兩頁最容易被誤讀的地方是「那邊領先台股」，那要在看到任何數字之前就講掉——
 * 講在下面的方法說明裡就太晚了，人會先看表。
 */
const intro = (data) => `<p class="pair-sub">${M.sub(data)}</p>`;

/*
 * 控制列：pills 上面掛一個小標籤。
 *
 * 這一組 pills 決定的是最右邊那一欄與排序，不是整頁的期間——沒有標籤的話，
 * 它看起來像在切換整張表，但中間四欄不管選哪個都在。
 */
function controls(data) {
  const spanOpts = data.spans.map((label, i) => ({ value: String(i), label }));
  return `<div class="pair-controls px-controls">
    <div class="px-seg">${pills('span', spanOpts, String(state.span))}</div>
    <span class="px-ctl-lab">差距欄與排序看哪個期間</span>
  </div>`;
}

/*
 * 大盤：三層格——名稱、價位、四個期間串成一行。
 *
 * 四個期間一次全排出來，不跟著上面的 pills 走：族群表已經有一欄在強調當下那一段，
 * 大盤是拿來當底的，要一眼看完整條時間線才知道「這一族比的是什麼」。
 */
function benchCard(data) {
  if (!data.bench || !data.bench.length) return '';
  /*
   * 一格一個：大字是選的那一段，小字是價位與另外三段。
   * 匯率那一格**不上色**：它上漲是本幣變弱，紅色在那一格不代表好消息，
   * 塗成紅綠只會被讀反。
   */
  const cells = data.bench.map((b) => {
    const fx = /=X$/.test(b.t || '');
    const v = (b.chg || [])[state.span];
    const rest = data.spans.map((s, i) => {
      if (i === state.span) return '';
      const w = (b.chg || [])[i];
      return `${esc(s)} <span class="${fx ? '' : trend(w)}">${signedPct(w, 1)}</span>`;
    }).filter(Boolean).join(' · ');
    return `<div class="px-tile${fx ? ' px-tile--fx' : ''}">
      <span class="px-tile__lab">${esc(b.n)} <small>${esc(spanLabel())}</small></span>
      <b class="${fx ? '' : trend(v)}">${signedPct(v, 2)}</b>
      <span class="px-tile__sub">${price(b)}${fx ? ` · ${esc(M.fxNote)}` : ''}</span>
      <span class="px-tile__sub">${rest}</span>
    </div>`;
  }).join('');
  return `<div class="px-tiles">${cells}</div>
    <p class="pair-hint">${M.benchHint}</p>`;
}

/** 個股的四個期間，滑過去看得到（清單裡只擺選的那一段）。 */
const spanTitle = (r) => state.data.spans
  .map((s, i) => `${s} ${signedPct((r.chg || [])[i], 1)}`).join(' · ');

const pp = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${num(v, 1)}pp`);

/*
 * 族群清單的一列：兩邊中位數、差距，以及一條以中線為零的橫條——往右是台股強、
 * 往左是外股強。尺是全表族群差距的最大絕對值（族群只有二十來個，沒有個股那種
 * 離群值問題）。
 */
function famRow(g, scale) {
  const gap = gapOf(g);
  const on = state.sel === g.name;
  const w = gap === null ? 0 : Math.max(1, Math.round((Math.abs(gap) / scale) * 50));
  const bar = gap === null ? '' : `<i class="${trend(gap)}" style="${gap >= 0 ? 'left:50%' : `right:50%`};width:${w}%"></i>`;
  return `<button class="px-row${on ? ' is-on' : ''}" data-group="${esc(g.name)}" aria-expanded="${on}">
    <span class="px-row__name"><span class="caret">${on ? '▾' : '▸'}</span>${esc(g.name)}</span>
    <span class="px-row__n">${g.fxN} / ${g.twN}</span>
    <span class="px-row__fx ${trend(g.fxMed[state.span])}">${signedPct(g.fxMed[state.span])}</span>
    <span class="px-row__tw ${trend(g.twMed[state.span])}">${signedPct(g.twMed[state.span])}</span>
    <span class="px-row__bar">${bar}</span>
    <b class="px-row__gap ${trend(gap)}">${pp(gap)}</b>
  </button>`;
}

const fxItem = (r) => `<li title="${esc(spanTitle(r))}">
    <span class="px-tag">${esc(M.tag)}</span>
    <span class="px-it__nm">${esc(r.n)}<small>${esc(r.t)} · ${price(r)} · ${STARS[r.s] || ''}</small></span>
    <b class="${trend((r.chg || [])[state.span])}">${signedPct((r.chg || [])[state.span], 1)}</b>
  </li>`;

const twItem = (r, fxMed) => {
  const v = (r.chg || [])[state.span];
  const gap = (v === null || v === undefined || fxMed === null || fxMed === undefined) ? null : v - fxMed;
  return `<li class="px-it--tw" title="${esc(spanTitle(r))}">
    <span class="px-tag">台</span>
    <a class="px-it__nm" href="index.html#/stock/${esc(r.t)}">${esc(r.n)}<small>${esc(r.t)} · ${price(r)}${r.val ? ` · ${num(r.val / 1e8, 0)} 億` : ''}</small></a>
    <b class="${trend(v)}">${signedPct(v, 1)}<small class="${trend(gap)}">差 ${signedPct(gap, 1)}</small></b>
  </li>`;
};

/*
 * 一個區塊（子族群）：外股一欄、它的台股一欄並排。區塊差距是兩邊中位數的差。
 * 名字是空字串代表這一族沒切子族群，整族就是一塊，不畫標題。
 */
function blockCard(b) {
  const fm = b.fxMed[state.span];
  const tm = b.twMed[state.span];
  const gap = (fm === null || fm === undefined || tm === null || tm === undefined) ? null : tm - fm;
  return `<div class="px-block">
    <div class="px-block__head"><b>${esc(b.name || '整族')}</b>
      <span>${esc(M.tag)} <em class="${trend(fm)}">${signedPct(fm, 1)}</em> · 台 <em class="${trend(tm)}">${signedPct(tm, 1)}</em>
      · 差距 <em class="${trend(gap)}">${pp(gap)}</em></span></div>
    <div class="px-block__cols">
      <ul>${b.fx.map(fxItem).join('') || '<li class="px-none">沒有對到的外股</li>'}</ul>
      <ul>${b.tw.map((r) => twItem(r, fm)).join('') || '<li class="px-none">沒有對到的台股</li>'}</ul>
    </div>
  </div>`;
}

function detailCard(g) {
  if (!g) {
    return `<section class="card px-detail"><h2>族群明細</h2>
      <p class="lede px-empty">點左邊任何一族，看兩邊是哪幾檔。</p></section>`;
  }
  return `<section class="card px-detail">
    <h2>${esc(g.name)} <small>展開 · ${esc(M.tag)} ${g.fxN} 檔 · 台 ${g.twN} 檔</small>
      <span class="px-h2r">${esc(M.tag)} <em class="${trend(g.fxMed[state.span])}">${signedPct(g.fxMed[state.span])}</em>
      · 台 <em class="${trend(g.twMed[state.span])}">${signedPct(g.twMed[state.span])}</em></span></h2>
    ${g.why ? `<p class="px-why">${esc(g.why).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</p>` : ''}
    ${g.blocks.map(blockCard).join('')}
  </section>`;
}

function famList(groups) {
  const gaps = groups.map(gapOf).filter((v) => v !== null).map(Math.abs);
  const scale = Math.max(1, ...gaps);
  const sel = groups.find((g) => g.name === state.sel);
  const rows = groups.map((g) => famRow(g, scale)
    + (stacked() && sel === g ? `<div class="px-inline">${detailCard(g)}</div>` : '')).join('');
  return `<section class="card px-list">
    <h2>族群：${esc(M.label)} vs 台股 <small>${esc(spanLabel())}漲跌中位數 · 差距＝台股減${esc(M.label)} · 依差距排</small>
      <span class="px-h2r">兩邊都到 ${esc(state.data.asof)}</span></h2>
    <div class="px-row px-row--head">
      <span>族群</span><span>${esc(M.tag)} / 台檔數</span><span>${esc(M.label)}</span><span>台股</span>
      <span class="px-row__bar px-row__bar--head"><em>← ${esc(M.tag)}股強</em><em>台股強 →</em></span>
      <span class="is-sort">差距 ▼</span>
    </div>
    ${rows}
  </section>`;
}

/** 一句話：幾族台股比較強、兩頭各是誰。數字都是清單上已經有的。 */
function ledeCard(groups) {
  const withGap = groups.filter((g) => gapOf(g) !== null);
  const twWin = withGap.filter((g) => gapOf(g) > 0);
  const top = withGap[0];
  const low = withGap[withGap.length - 1];
  const name = (g) => `<b class="${trend(gapOf(g))}">${esc(g.name)}</b>`;
  const parts = [`${withGap.length} 族裡有 <b>${twWin.length}</b> 族這一${esc(spanLabel())}台股漲得比${esc(M.label)}多。`];
  if (top && gapOf(top) > 0) parts.push(`${name(top)} 台股領先 ${pp(gapOf(top))}`);
  if (low && gapOf(low) < 0) parts.push(`${name(low)} ${esc(M.label)}領先 ${pp(-gapOf(low))}。`);
  return `<section class="card takeaway px-lede"><h2>一句話</h2>
    <p class="lede">${parts.join(parts.length === 3 ? '，' : '')} ${esc(M.lede)}</p></section>`;
}

/*
 * 怎麼讀：原本散在表格下方的兩段 note。
 *
 * 改成條列是因為它們回答的是彼此無關的六件事（單位、期間、顏色、差距、橫條、排序），
 * 寫成兩段連續的散文，要找「橫條是什麼意思」得整段讀過去。
 */
function howToRead(groups) {
  return `<details class="pair-note explain">
    <summary><h2>怎麼讀</h2></summary>
    <ul>
      <li>代號旁邊的<b>收盤</b>是股價不是百分比——兩邊的幣別不一樣，不能互相比較。</li>
      <li>期間用<b>交易日</b>回推：昨日 1 日、週 5 日、月 21 日、季 63 日。</li>
      <li><b>紅漲綠跌</b>，照台股與${esc(M.label)}的慣例。名稱左邊的色條與那一個字是國別不是漲跌：
        磚紅是<b>${esc(M.tag)}</b>、藍是<b>台</b>。大盤那一排的匯率不上色，要反過來讀。</li>
      <li>每一族按<b>子族群</b>分塊：一塊是「這幾檔${esc(M.label)} → 對得上的這幾檔台股」，
        ${esc(M.label)}在左、它的台股在右（手機上下疊）。「<b>對到整族</b>」那一塊裝的是對照表只標在族群層、
        沒有指定子族的${esc(M.label)}。</li>
      <li>台股每一檔下面的<b>差</b>是這一檔台股減去<b>同一塊裡${esc(M.label)}的中位數</b>：正值代表它走得比
        那一段${esc(M.label)}強，負值代表落後。減的是自己那一塊，不是整族。</li>
      <li>族群清單與區塊標題上的<b>差距</b>是兩邊中位數的差。清單的<b>橫條</b>以那一段
        差距最大的那一族為滿格。${groups.length} 個族群依<b>差距</b>排，台股領先最多的在最上面；中線右邊的橫條是台股強、
        左邊是${esc(M.label)}強。<b>點族群那一列看兩邊的成分股</b>（桌面在右邊，手機在那一列底下），
        再點一次收起來。個股只擺選的那一段，<b>滑過去看得到四個期間</b>。</li>
    </ul>
  </details>`;
}

function methodNote(data) {
  return `<details class="pair-note explain">
    <summary><h2>這一頁怎麼算的</h2></summary>
    <p>${M.session}</p>
    <p>${M.noCorr}</p>
    <p>${M.role}</p>
    <p><b>期間最長只到季。</b>台股的日 K 線從 ${esc(data.from)} 才開始，
      湊不出一年。這是資料的限制，不是參數可以調的。漲跌幅沒有還原除權息，
      台股多在 7–8 月配息，跨過那一段的區間會被低估。</p>
    <p>兩邊都會被<b>裁到最後一場都有開盤的交易日</b>（${esc(data.twAsof)}）：
      要量同一段時間，差距那一欄才有意義。兩國的假期不一樣，所以停在
      ${esc(M.label)}那一天或台股那一天都有可能——差一天就是整欄的差距都錯，
      而畫面上兩個數字並排看起來完全正常。每一塊的台股最多列 <b>10 檔</b>，依<b>最近一個
      交易日的成交值</b>排；多數子族群的成員不到 10 檔，等於全部列出，超過的才會被砍。
      要看整族的資金流向，去排行榜的
      <a class="accent" href="index.html#/sector">族群</a>分頁。</p>
  </details>`;
}

function render() {
  const data = state.data;
  const groups = sortedGroups();
  if (state.sel === undefined && !stacked() && groups.length) state.sel = groups[0].name;
  const sel = groups.find((g) => g.name === state.sel) || null;

  $('#meta').textContent = `${M.label}與台股都到 ${data.asof}`
    + ` · ${groups.length} 個族群 · 差距看${spanLabel()}`;

  $('#view').innerHTML = `
    ${intro(data)}
    ${controls(data)}
    ${benchCard(data)}
    <div class="px-grid">
      ${famList(groups)}
      <aside class="px-side">${stacked() ? '' : detailCard(sel)}${ledeCard(groups)}</aside>
    </div>
    ${howToRead(groups)}
    ${methodNote(data)}`;
}

// --------------------------------------------------------------------------
// 啟動
// --------------------------------------------------------------------------
document.addEventListener('click', (ev) => {
  const pill = ev.target.closest('.pill');
  if (pill && pill.dataset.span) {
    state.span = Number(pill.dataset.span);
    try { localStorage.setItem(SPAN_KEY, String(state.span)); } catch (err) { /* 無痕模式 */ }
    render();
    return;
  }
  const grp = ev.target.closest('.px-row[data-group]');
  if (grp) {
    const name = grp.dataset.group;
    state.sel = state.sel === name ? null : name;
    render();
    if (stacked() && state.sel) {
      const row = [...document.querySelectorAll('.px-row[data-group]')].find((el) => el.dataset.group === name);
      if (row) row.scrollIntoView({ block: 'nearest' });
    }
  }
});

window.matchMedia(NARROW_MQ).addEventListener('change', () => {
  if (state.data) render();
});
window.matchMedia(STACK_MQ).addEventListener('change', () => {
  if (state.data) render();
});

async function start() {
  // data-view 打錯字的話，下面的 fetch 會去要 data/undefined/index.json 而錯誤
  // 訊息裡只有一個 404 —— 真正的原因在 HTML 裡，講清楚比較省事。
  if (!M) {
    $('#meta').textContent = '設定錯誤';
    $('#view').innerHTML = `<p class="hint">這一頁的 <code>&lt;body data-view&gt;</code>
      是 <code>${esc(String(MARKET))}</code>，不是 pair.js 認得的市場
      （${Object.keys(MARKETS).join('、')}）。</p>`;
    return;
  }
  try {
    const res = await fetch(`${DATA}/${MARKET}/index.json`, { cache: 'reload' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.data = await res.json();
  } catch (err) {
    $('#meta').textContent = '載入失敗';
    $('#view').innerHTML = `<p class="hint">讀不到 <code>data/${esc(MARKET)}/index.json</code>（${esc(err.message)}）。
      正常情況下每日排程會產生它；本機環境請先執行
      <code>python scripts/fetch_pair.py ${esc(MARKET)}</code> 與
      <code>python scripts/build_pair.py ${esc(MARKET)}</code>。
      前端版本 ${esc(APP_VERSION)}。</p>`;
    return;
  }
  try {
    /*
     * 沒存過要走 state 的預設值（週），所以空值必須先擋掉：Number(null) 與
     * Number('') 都是 0，會一路通過下面三個檢查把期間設成「昨日」——第一次進
     * 這一頁的人看到的就不是我們選的那一欄，而畫面完全正常，不會有人回報。
     *
     * 用 truthy 判斷剛好：要保留的 '0' 是非空字串，擋掉的是 null 與 ''。
     */
    const saved = localStorage.getItem(SPAN_KEY);
    const span = saved ? Number(saved) : NaN;
    if (Number.isInteger(span) && span >= 0 && span < state.data.spans.length) state.span = span;
  } catch (err) {
    /* 無痕模式讀不到，就用預設值 */
  }
  render();
}

start();
