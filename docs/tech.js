/*
 * 技術面與研究那幾頁：後續（#/entry）、研究（#/research）、週月（#/period）、爆量（#/burst）、均線（#/ma）、
 * MACD（#/macd）、RSI（#/rsi）、組合（#/combo）。2026-12 從 app.js 拆出來（拆檔第二步），
 * 第一次進其中一頁或首頁閒下來時才載（app.js 的 loadLazy／prefetchLazy）。
 *
 * 跟 app.js、stock.js 一樣是傳統 script、最外層宣告共用全域。開站時讀設定、綁按鈕就要用到的常數
 * （PERIODS、MA_WINDOWS、rsiSides、COMBO_CONDS 與它展開用到的 BURST_LOTS、BURST_HIGHS、RSI_LEVELS……）、
 * 雷達頁也要用的 condDrawer、全站的 lots 留在 app.js；app.js 只有路由那幾行會呼叫這裡，呼叫前一定先等這支載好。
 */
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
  const count = (v) => RESEARCH_LOG.filter((r) => r.v === v).length;
  const n = { ok: count('ok'), ref: count('ref'), no: count('no') };
  const all = RESEARCH_LOG.length;
  const w = (v) => `${((n[v] / all) * 100).toFixed(1)}%`;

  // 網站上的研究：格子，一格一個去處
  const pages = RESEARCH_PAGES.map((r) => `<li class="rs-cell">
      ${researchLink(r, `${r.label} →`)}<small>${esc(r.where)}</small>
      <p>${esc(r.say)}</p></li>`).join('');

  const go = (r) => (r.href ? researchLink(r, '網站上看 →') : '<span class="rs-only">只在 BACKTEST.md</span>');
  // 採用：表格，一列一輪
  const okRows = RESEARCH_LOG.filter((r) => r.v === 'ok').map((r) => `<tr>
      <td><span class="research-tag is-ok">${esc(RESEARCH_VERDICT.ok.label)}</span></td>
      <th>${esc(r.t)}</th><td class="num rs-d">${esc(r.d.slice(5))}</td>
      <td class="rs-say">${esc(r.say)}</td><td class="rs-go">${go(r)}</td></tr>`).join('');
  // 參考、不成立：側欄的精簡列表（一句話照樣留著，只是字小一號）
  const side = (v) => RESEARCH_LOG.filter((r) => r.v === v).map((r) => `<li class="rs-mini is-${v}">
      <div><b>${esc(r.t)}</b><small class="num">${esc(r.d.slice(5))}</small></div>
      <p>${esc(r.say)}</p>${r.href ? `<p class="rs-mini__go">${go(r)}</p>` : ''}</li>`).join('');

  view.innerHTML = `
    <div class="rs-grid">
      <section class="card rs-hero">
        <span class="rs-hero__lab">回測帳本 · ${all} 輪</span>
        <div class="rs-hero__big"><b class="num">${n.ok}</b><span>輪變成規則或頁面</span></div>
        <div class="rs-bar" role="img" aria-label="採用 ${n.ok}、參考 ${n.ref}、不成立 ${n.no}">
          <i class="is-ok" style="width:${w('ok')}"></i><i class="is-ref" style="width:${w('ref')}"></i><i class="is-no" style="width:${w('no')}"></i></div>
        <p class="rs-key"><span class="is-ok">採用 ${n.ok}</span><span class="is-ref">參考 ${n.ref}</span><span class="is-no">不成立 ${n.no}</span></p>
        <p class="rs-hero__say">照每一頁挑出來的股票，之後真的比較會漲嗎？多數答案是<b class="accent">「沒有」或「只在多頭」</b>，
          站得住的那幾條才變成三套策略與各頁的規則。</p>
        <p class="note">這裡講的是整段歷史，不是某一天，所以這一頁沒有日期與範圍選單。
          點帶分頁的連結（策略、價值、MK 規則…）會把那一頁切到對應的分頁，下次打開也停在那裡。</p>
      </section>
      <section class="card rs-pages">
        <h2>網站上的研究 <small>${RESEARCH_PAGES.length} 條 · 點了到那一頁</small></h2>
        <ul class="rs-cells">${pages}</ul>
      </section>
      <section class="card rs-ok">
        <h2>採用 <small>${n.ok} 輪 · 規則或頁面在用 · 新的在前</small></h2>
        <div class="tbl-wrap"><table class="tbl rs-tbl"><tbody>${okRows}</tbody></table></div>
        <p class="note">數字照抄帳本：報酬多半是減同群對照之後的超額、隔天開盤進場；策略那幾列是整個組合、扣過成本。</p>
      </section>
      <section class="card rs-side">
        <h2>${esc(RESEARCH_VERDICT.ref.head)} <small>${n.ref} 輪</small></h2>
        <ul class="rs-minis">${side('ref')}</ul>
        <h2 class="rs-side__h">${esc(RESEARCH_VERDICT.no.head)} <small>${n.no} 輪</small></h2>
        <ul class="rs-minis">${side('no')}</ul>
        <p class="note">完整的做法、對照組、分段與限制在 repo 根目錄的 <code>BACKTEST.md</code>（不在網站上）。</p>
      </section>
    </div>`;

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
const BURST_REDS = [
  { value: 'red', label: '只看收紅' },
  { value: 'any', label: '不限漲跌' },
];

// build_history.py 的 VOL_HIGH_MAX：再往前算對「爆量」已經沒有分辨力
const VOL_HIGH_MAX = 250;

/** 成交量新高天數。build_history.py 省略了 1（連昨天都沒超過），讀不到就是 1。 */
const volHigh = (stock) => stock.vh || 1;

const volHighLabel = (n) => `創 ${n >= VOL_HIGH_MAX ? `${VOL_HIGH_MAX}+` : n} 日新高`;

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
const MA_STREAK_MAX = 60;              // build_history.py 的同名常數：天數最多算到這裡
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
const RSI_LINES = RSI_LEVELS.map((v) => ({ value: String(v), label: `${v} 線` }));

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
      col('名稱', 'minmax(9rem, 1.6fr)', 'w-name', (s) => wideName(s.code, s.name, s.m)),
      col('收盤', W.price, 'w-num', (s) => cellNum(s.close)),
      col('漲跌%', W.pct, 'w-num', (s) => widePct(s.changePct)),
      col('成交量', W.lots, 'w-num w-val', (s) => `${num(lots(s.volume), 0)} 張`),
      col('量能', W.note, 'w-num w-streak', (s) => volHighLabel(volHigh(s))),
      col('RSI', 'minmax(6.4rem, 8rem)', 'w-num', (s) => {
        const r = rsiOf(s);
        return r ? `<i class="cb-rsi"><i style="left:${Math.min(100, Math.max(0, r.value)).toFixed(1)}%"></i></i>${num(r.value, 1)}` : '—';
      }),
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

  // 上面四格：這一批命中的長相。K 棒、四線、MACD 交叉都是用條件列同一個判斷函式數的
  const days = Number(picks.days);
  const cnt = (f) => hit.filter(f).length;
  const red = cnt((s) => comboPass(s, 'bar', 'red', days));
  const black = cnt((s) => comboPass(s, 'bar', 'black', days));
  const stackUp = cnt((s) => maStacked(s, 'up'));
  const stackDown = cnt((s) => maStacked(s, 'down'));
  const golden = cnt((s) => macdCrossed(s, 'up', days));
  const death = cnt((s) => macdCrossed(s, 'down', days));
  const pairCell = (a, b) => `<span class="up">${a}</span> / <span class="down">${b}</span>`;

  view.innerHTML = `
    ${hasOpen ? '' : `<p class="hint">${state.date} 的資料沒有開盤價，「K 棒」那一排篩不到東西。</p>`}
    <div class="cb-grid">
    <section class="card cb-panel">
      <h2 class="cb-panel__h">條件 <small>選幾排就取交集 · 數字是單選那一格的檔數</small></h2>
      ${condDrawer('combo', steps, hit.length,
    `<div class="conds">${COMBO_CONDS.map((c) => comboCond(c, picks, pool)).join('')}</div>`)}
      <p class="note cb-panel__tip">明天臨界價與 RSI 回測只在單一指標頁：點上面那排的爆量、均線、MACD、RSI。</p>
    </section>
    <div class="cb-main">
    <div class="card cb-stats"><div class="stat-grid stat-grid--4">
      <div class="stat"><small class="rk-sub">${steps.length ? `榜上前 ${TOP} 名的 ${num((hit.length / (pool.length || 1)) * 100, 0)}%` : '還沒下條件＝榜上全部'}</small>
        <b class="accent">${hit.length}<span class="unit">檔</span></b><span>命中</span></div>
      <div class="stat"><b>${hasOpen ? pairCell(red, black) : '—'}</b><span>收紅 / 收黑</span></div>
      <div class="stat"><b>${pairCell(stackUp, stackDown)}</b><span>四線全上 / 全下</span></div>
      <div class="stat"><b>${pairCell(golden, death)}</b><span>MACD 黃金 / 死亡交叉（近 ${days} 日）</span></div>
    </div></div>
    <section class="card funnel-card${steps.length ? '' : ' is-empty'}">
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
    <section class="card cb-hits">
      <div class="rk-head"><h2>命中的股票 <small>${steps.length ? '' : '還沒下條件 · '}依名次排序 · 共 ${hit.length} 檔</small></h2>
        ${exportBar()}</div>
      ${sorted.length ? comboList(sorted, baseMap)
    : `<p class="hint">${state.date} 榜上沒有一檔同時符合這幾條。看上面的漏斗，掉到 0 的那一條就是最緊的。</p>`}
      ${sorted.length ? '<p class="note cb-legend">▲ 收在線上、▼ 收在線下，MACD 看柱子在零軸上或下；RSI 那條尺是 0～100，細線在 30／50／70。</p>' : ''}
    </section>
    </div>
    </div>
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

