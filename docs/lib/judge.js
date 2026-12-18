/*
 * 單檔判定（docs/lib/judge.js）：三套紀律對「一檔股票」的判斷，抽成同一份。
 *
 *   趨勢紀律（rule.html）   依門派看收盤在哪條均線的哪一邊，大盤溫控壓過門派
 *   價值紀律（value.html）  本益比落在自己近五年區間的哪一格、成長消化不消化得掉
 *   MK 七步（gooaye.html）   資料回答得了的那幾步打勾打叉
 *
 * 原頁與個股頁都呼叫這一份，算法只有一套——兩邊各寫一次，總有一天會改了一邊忘了另一邊，
 * 個股頁說「續抱」、紀律頁說「出場」。
 *
 * 這裡只有純函式：吃資料、吐判斷（文字或結構），不碰 DOM、不抓檔。資料一律由呼叫的頁面
 * 載好傳進來（rule.json、value.json、gooaye.json＋gooaye_stocks.json）。
 *
 * 輸出的文字刻意跟原頁一字不差（包括數字的格式：趨勢紀律的百分比兩位小數、MK 一位），
 * 所以三頁各自的小工具（fmt、pct）在這裡各留一份，不共用——它們本來就長得不一樣。
 *
 * 用 IIFE 包起來只掛一個 window.StockJudge：這幾支都是傳統 script，頂層的 const 共用同一個
 * 作用域，app.js、rule.js 都已經有自己的 fmt、pct、state，名字一撞整頁就起不來。
 */
(function () {
  const fmt = (v, digits = 2) => (v === null || v === undefined ? '—'
    : Number(v).toLocaleString('zh-TW', { maximumFractionDigits: digits }));

  // ------------------------------------------------------------------------
  // 趨勢紀律（rule.html）
  // ------------------------------------------------------------------------

  // rule.json 每一檔的欄位順序，必須與 scripts/build_rule.py 的 FIELDS 一致
  const FIELDS = ['name', 'close', 'chg', 'ma10', 'ma20', 'ma60', 'ma240',
    's10', 's20', 's60', 'bull', 'fo'];
  const F = Object.fromEntries(FIELDS.map((k, i) => [k, i]));

  /*
   * 大盤溫控的四個水位。依據是加權指數收在哪一條線下面，取最嚴重的那一條：
   * 破季線但還在月線上（很少見）也算破季線。
   */
  const LEVELS = [
    { title: '全數站上', act: '沒有降溫：照各門派自己的規則操作', cash: 0, tone: 'ok' },
    { title: '跌破 10 日線', act: '資金降溫：現金至少保留 3 成', cash: 30, tone: 'warn' },
    { title: '跌破月線', act: '防禦升級：現金至少保留 5 成', cash: 50, tone: 'warn' },
    { title: '跌破季線', act: '終極防禦：只留超長線 ETF 與超長線股票，其餘清空', cash: null, tone: 'stop' },
  ];

  /*
   * 四個門派（操作矩陣）。極短線／當沖不在這裡——手冊說絕對不要碰，所以也不讓人選。
   */
  const SCHOOLS = {
    short: { label: '短線', sub: '動能', target: '轉強族群', hold: '數日～數週',
      entry: '突破 10 日線', exit: '跌破 10 日線', demon: '漲停不嗨、跌停不慌' },
    mid: { label: '中線', sub: '波段', target: '未來爆發產業', hold: '3 個月～1 年',
      entry: '突破月線', exit: '跌破月線', demon: '忍住急著獲利的心' },
    long: { label: '長線', sub: '價值', target: '最大權值股', hold: '數年（跨牛熊）',
      entry: '跌破月／季／年線分批買', exit: '牛市多頭年部分調節', demon: '無視幾個月的漲跌' },
    core: { label: '超長線', sub: '指數', target: '全球／市值型 ETF', hold: '幾十年',
      entry: '定期定額', exit: '急需用錢才賣', demon: '無視市場大循環波動' },
  };

  const tPct = (v) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}%`);
  const gap = (close, line) => (line ? (close / line - 1) * 100 : null);

  /** 第 i 天的 n 日均線；往前湊不滿 n 天就是 null */
  function maAt(c, i, n) {
    if (i + 1 < n) return null;
    let sum = 0;
    for (let k = i - n + 1; k <= i; k += 1) sum += c[k];
    return sum / n;
  }

  /** 加權指數收盤序列的溫控水位（0～3，對到 LEVELS）。湊不滿 60 天回 null。 */
  function taiexLevel(c) {
    if (!c || c.length < 60) return null;
    const i = c.length - 1;
    const close = c[i];
    const ma = { 10: maAt(c, i, 10), 20: maAt(c, i, 20), 60: maAt(c, i, 60), 240: maAt(c, i, 240) };
    const level = close < ma[60] ? 3 : close < ma[20] ? 2 : close < ma[10] ? 1 : 0;
    return { close, ma, level };
  }

  /**
   * 一檔持股照它的門派判。p 是 { code, school }，row 是 rule.json 的那一列，level 是溫控水位。
   * 回傳 { tone, say, detail }：
   *   tone  exit 該出場／buy 左側買點／hold 續抱／na 判不了
   */
  function trend(p, row, level) {
    if (!row) {
      return { tone: 'na', say: '沒有今天的收盤價', detail: '停牌、下市，或是代號打錯了' };
    }
    const close = row[F.close];

    // 溫控壓過門派：大盤破季線時只留超長線
    if (level === 3 && p.school !== 'core') {
      return { tone: 'exit', say: '大盤跌破季線：清空',
        detail: p.school === 'long'
          ? '溫控只留超長線。長線的左側加碼要等大盤回到季線上再說——先保命'
          : '溫控只留超長線 ETF 與超長線股票，其餘部位全數清空' };
    }

    if (p.school === 'short' || p.school === 'mid') {
      const short = p.school === 'short';
      const line = row[short ? F.ma10 : F.ma20];
      // 接在中文字後面，數字前要空一格：「跌破 10 日線」「跌破月線」
      const name = short ? ' 10 日線' : '月線';
      if (line === null) return { tone: 'na', say: `${name}資料不足`, detail: '上市不久，或最近停牌過' };
      const g = gap(close, line);
      if (close < line) {
        return { tone: 'exit', say: `跌破${name}：無條件出場`,
          detail: `收 ${fmt(close)}，${name.trim()} ${fmt(line)}（${tPct(g)}）。猶豫只會讓虧損放大三到五倍` };
      }
      return { tone: 'hold', say: `站在${name}上：續抱`,
        detail: `距${name} ${tPct(g)}，收盤跌破 ${fmt(line)} 就出場。${SCHOOLS[p.school].demon}` };
    }

    if (p.school === 'long') {
      const zones = [
        [F.ma240, '年線', '跌破年線：大量買入（大打折）', '需要一年轉強'],
        [F.ma60, '季線', '跌破季線：多買一點', '需要一季轉強'],
        [F.ma20, '月線', '跌破月線：小買一點', '需要一個月轉強'],
      ];
      for (const [i, line, say, why] of zones) {
        if (row[i] !== null && close < row[i]) {
          return { tone: 'buy', say, detail: `收 ${fmt(close)}，${line} ${fmt(row[i])}（${tPct(gap(close, row[i]))}），${why}。分批，不要一次買完` };
        }
      }
      const noYear = row[F.ma240] === null ? '（年線資料不足，只看得到月線與季線）' : '';
      return { tone: 'hold', say: '無感持有', detail: `不管幾天、幾週、幾個月的漲跌。3–5 年一次的大循環，牛市大賺後再部分調節${noYear}` };
    }

    return { tone: 'hold', say: '定期定額', detail: '跟著世界經濟成長放幾十年，只有生活急需用錢才賣' };
  }

  /** 四條線各自站上還是跌破，個股頁那一行用：[{ label, line, gap }]，沒有資料的那條 line 為 null */
  function trendLines(row) {
    if (!row) return [];
    const close = row[F.close];
    return [[F.ma10, '10 日線'], [F.ma20, '月線'], [F.ma60, '季線'], [F.ma240, '年線']]
      .map(([i, label]) => ({ label, line: row[i], gap: row[i] === null ? null : gap(close, row[i]) }));
  }

  // ------------------------------------------------------------------------
  // 價值紀律（value.html）
  // ------------------------------------------------------------------------

  const VALUE_LEVEL = {
    cheap: '便宜',
    below: '相對便宜',
    above: '偏貴',
    pricey: '昂貴',
  };

  /**
   * value.json 的一檔（stocks 裡的那一筆；ETF 傳 etf=true）照價值紀律判成結構，原頁的估值卡與
   * 個股頁那一行都從這裡分岔。門檻（peMax）從 value.json 的 rules 帶進來。
   *
   *   pe    'none' 虧損或沒有本益比／'over' 超過上限不評價／'noband' 歷史不滿三年／'band' 有位階
   *   note  'digest' 成長消化得掉／'trap' 營收衰退的陷阱／'fwd' 只有粗估明年本益比／'' 都沒有
   *   under 股價在 5% 殖利率價下面
   *   fin   金融股（股淨比與 KD 價差才用在它身上）
   */
  function value(s, rules, etf = false) {
    if (etf) return { etf: true, pe: 'etf', note: '', under: false, fin: false };
    const pe = s.pe === null ? 'none' : s.pe > rules.peMax ? 'over' : s.peBand ? 'band' : 'noband';
    const note = s.digest ? 'digest' : s.trap ? 'trap' : s.fwd ? 'fwd' : '';
    return {
      etf: false,
      pe,
      note,
      under: Boolean(s.yldPrice && s.price && s.price <= s.yldPrice),
      fin: s.ind === '金融保險',
    };
  }

  /**
   * 本益比在自己區間裡的位置：0 是平均最低、100 是平均最高（可以超出兩端）。
   * 沒有位階的回 null。個股頁那一行用。
   */
  function peBandPos(s) {
    const b = s && s.peBand;
    if (!b || s.pe === null || s.pe === undefined || b.hi === b.lo) return null;
    return ((s.pe - b.lo) / (b.hi - b.lo)) * 100;
  }

  /**
   * 收盤離近 n 個交易日最高價幾 %（負的是在高點下面）。bars 是 K 線列 [{ h, c }]，最後一根是今天。
   * 價值紀律看大盤與台積電「離 60 日高點」，個股頁拿同一把尺量這一檔。
   */
  function fromHigh(bars, n = 60) {
    if (!bars || !bars.length) return null;
    const tail = bars.slice(-n).filter((r) => r && r.h);
    if (!tail.length) return null;
    const hi = Math.max(...tail.map((r) => r.h));
    const last = bars[bars.length - 1];
    return hi && last.c ? (last.c / hi - 1) * 100 : null;
  }

  // ------------------------------------------------------------------------
  // MK 七步（gooaye.html）
  // ------------------------------------------------------------------------

  const gEsc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const gPct = (v, digits = 0) => {
    if (v === null || v === undefined) return '—';
    const t = Number(v).toFixed(digits);
    return Number(t) === 0 ? `${(0).toFixed(digits)}%` : `${v > 0 ? '+' : ''}${t}%`;
  };

  const MK_LIST_LABEL = {
    drift: '營收創新高之後', accel: '突破＋營收加速', base: '整理後突破',
    hotbreak: '強勢股剛破季線', newlow: '創一年新低', laggard: '大盤創高時落後', lowbase: '低基期的高 YoY',
  };

  /**
   * 七步判斷。v 是 gooaye_stocks.json 的 s[代號]，market 是 gooaye.json 的 market。
   * 回傳 { name, ind, lists, steps: [{ q, ok, a }] }：ok 為 true 打勾、false 打叉、null 是資料
   * 回答不了；a 是那一步的說明（已經逸出過的 HTML 片段，原樣放進頁面）。
   */
  function mk(v, market) {
    const [name, ind, revM, yoy, streak, accel, lowBase, above60, ma60Up, fromHi, r20, lists] = v;
    const mkt = market || {};
    const t = mkt.taiex;
    const mg = mkt.margin;
    const vix = mkt.macro?.vix;
    const revOk = lowBase ? false : (streak >= 1 && yoy > 20) || accel ? true : (yoy !== null && yoy < 0 ? false : null);
    const priceOk = above60 === null ? null : Boolean(above60 && (fromHi === null || fromHi > -10)) && !lists.includes('newlow');
    const exitWarn = lists.includes('hotbreak') || lists.includes('laggard') || above60 === 0;
    const steps = [
      { q: '看得懂嗎？', ok: null, a: `${gEsc(ind || '—')}。這一步只有你能回答：講不出它的故事、算不出估值，就跳過。` },
      { q: '題材是真的嗎？營收有沒有進來', ok: revOk,
        a: revM ? `${gEsc(revM)} 營收 YoY ${gPct(yoy, 1)}${streak ? `，連 ${streak} 個月創歷史新高` : '，沒有創新高'}${accel ? '，YoY 連兩個月加速' : ''}。`
          + (lowBase ? '<b class="rule-bad">YoY 高但營收離兩年高點還遠：低基期，回測等於隨機。</b>' : '')
          : '沒有營收資料。' },
      { q: '市場認同嗎？股價有沒有跟上', ok: priceOk,
        a: `${above60 === null ? '季線資料不足' : above60 ? '在季線上' : '在季線下'}${ma60Up === null ? '' : `、季線${ma60Up ? '往上' : '往下'}`}，`
          + `離一年高點 ${gPct(fromHi, 1)}，近 20 日 ${gPct(r20, 1)}。`
          + (lists.includes('newlow') ? '<b class="rule-bad">最近創一年新低：回測說不要抄底。</b>' : '') },
      { q: '怎麼買？', ok: t ? t.hold : null,
        a: `分批（他常用 3-3-4），先試單 2–5%，漲了才往上加、跌了不攤平。大盤：${t ? (t.hold ? '照季線規則可以做多' : '<b class="rule-bad">照季線規則現在不做多</b>') : '—'}。` },
      { q: '買多少？', ok: null,
        a: `單一個股他在 10～30% 之間依行情調整，越不懂放越小。${mg ? `大盤融資維持率 ${fmt(mg.mt, 1)}%、融資 20 日 ${gPct(mg.chg20, 1)}。` : ''}` },
      { q: '什麼時候走？', ok: exitWarn ? false : null,
        a: (lists.includes('hotbreak') ? '<b class="rule-bad">強勢股剛跌破季線：回測 5 日 −0.72%。</b>' : '')
          + (lists.includes('laggard') ? '<b class="rule-bad">大盤創新高時它近 20 天沒創新高：回測 20 日輸大盤 0.78%，他說先減碼。</b>' : '')
          + '買進理由消失、大黑 K 或跌破均線、資訊優勢消失、漲超過原定比例就減回去；減碼不賣光。' },
      { q: '情緒怎麼看？', ok: null,
        a: `${vix ? `VIX ${fmt(vix.v, 1)}${vix.v >= 30 ? '（30 以上：回測是買點）' : ''}。` : ''}過熱：開戶排隊、大家問怎麼開槓桿；冰點：沒人想討論盤面。` },
    ];
    return { name, ind, lists, steps };
  }

  /** 七步裡打勾、打叉、問號各幾個 */
  function mkTally(steps) {
    return {
      ok: steps.filter((x) => x.ok === true).length,
      no: steps.filter((x) => x.ok === false).length,
      q: steps.filter((x) => x.ok === null || x.ok === undefined).length,
    };
  }

  window.StockJudge = {
    trend: { FIELDS, F, LEVELS, SCHOOLS, maAt, taiexLevel, judge: trend, lines: trendLines },
    value: { LEVEL: VALUE_LEVEL, judge: value, bandPos: peBandPos, fromHigh },
    mk: { LIST_LABEL: MK_LIST_LABEL, judge: mk, tally: mkTally },
  };
}());
