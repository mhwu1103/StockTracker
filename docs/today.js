/*
 * 今天（#/today）：打開就知道今天要做什麼的首頁。
 *
 * 一屏回答四件事——大盤現在偏多偏空、照規則明天要做什麼、我的股票有沒有事、今天市場上
 * 什麼在動。每一塊都只是摘要，數字跟原頁同一份資料、同一套算法，底下附「看全部 →」連回去。
 *
 *   資料新鮮度     index.json（app.js 啟動時已經讀好的那一份）
 *   大盤狀態       四格並排：三套策略（strategy.json 的 regime）、趨勢紀律溫控與現金水位、
 *                  價值紀律該動用幾份（這兩格由 taiex.json 重算，見下）、期貨外資淨部位（futpage.json）
 *   明天要做的事   strategy.json：三套合併成一張，買進、賣出、空位
 *   我的股票       stocktracker.rule.pos（持股）＋ stocktracker.watch（自選），只列今天有事的
 *   明天開始處置   disposal.json 的 today
 *   今天什麼在動   daily/（族群資金、新進榜）、insti/（法人買超）
 *   昨夜國際       cross/index.json（費半、那斯達克、台積電 ADR、四市題材）
 *
 * ## 為什麼趨勢紀律與價值紀律那兩格要在這裡重算
 *
 * 兩頁的大盤判斷都只吃加權指數收盤（scripts/build_rule.py 與 build_value.py 讀的都是
 * data/taiex.json），但它們各自的資料檔很重：rule.json 約 195 KB、value.json 約 585 KB，
 * 首頁只要其中兩個數字。所以這裡直接讀 28 KB 的 taiex.json，照原頁的規則重算一次：
 *
 *   溫控     rule.js 的 taiexState()：收盤在 60／20／10 日線之下，取最嚴重的那一條
 *   份數     build_value.py 的 market_view()：離 60 日最高收盤每多跌 5% 動用一份，最多 4／5 份
 *
 * 門檻改了要兩邊一起改（兩處都有註明）。rule.json 只有在「我的股票」裡有持股時才載——
 * 持股的出場判定要用到每一檔的均線，那一份只有它有。
 *
 * ## 每一塊各自載、各自畫
 *
 * 首頁要讀六、七份檔，一份慢或一份壞都不能拖垮整頁：每一塊先畫骨架，資料回來就填，
 * 讀不到的那一塊寫「暫無資料」，其餘照常。
 *
 * 這支跟 app.js 共用同一個全域語彙環境（傳統 script），所以整支包在 IIFE 裡，
 * 只往外露 window.renderToday；app.js 的 getJSON、loadDaily、esc、num 等在呼叫時才用到。
 */
(function () {
  // 持股與自選：跟紀律頁、排行榜同一份，這裡只讀不寫
  const POS_KEY = 'stocktracker.rule.pos';

  // rule.js 的 LEVELS（溫控水位）。改那邊的門檻要一起改這裡
  const RULE_LEVELS = [
    { title: '全數站上', cash: '現金不限', tone: 'ok' },
    { title: '跌破 10 日線', cash: '現金 ≥ 3 成', tone: 'warn' },
    { title: '跌破月線', cash: '現金 ≥ 5 成', tone: 'warn' },
    { title: '跌破季線', cash: '只留超長線，其餘清空', tone: 'stop' },
  ];

  // build_value.py 的大盤規則（LOOKBACK、NEAR_HIGH、DIP_DAY、CRASH_DAY、TRANCHE_STEP、TRANCHES）
  const VALUE_RULE = { lookback: 60, nearHigh: -3, dipDay: -2, crashDay: -4, step: 5, total: 5 };
  const VALUE_STANCE = {
    crash: { title: '大跌：多買一點', tone: 'warn' },
    dip: { title: '下跌：買一點', tone: 'warn' },
    high: { title: '高檔：等下跌', tone: 'ok' },
    wait: { title: '還沒跌到第一份', tone: 'ok' },
  };

  const STRATS = [
    { key: 'a', label: '動能＋營收創高' },
    { key: 'b', label: '好財報＋開高' },
    { key: 'c', label: '處置期間' },
  ];

  // 我的股票：法人力道幾倍以上算「有事」。金額門檻沿用買超頁依力道排序的 FORCE_MIN
  const FORCE_HIT = 3;
  // 營收、財報「剛公布」：最近幾個交易日內（含今天）
  const FRESH_DAYS = 3;
  // 除權息、法說「快到了」：往後幾個日曆日內
  const AHEAD_DAYS = 7;

  // ------------------------------------------------------------------------
  // 小工具
  // ------------------------------------------------------------------------
  const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');
  const pctText = (v, digits = 1) => (v === null || v === undefined || Number.isNaN(v) ? '—'
    : `${v > 0 ? '+' : ''}${Number(v).toFixed(digits)}%`);
  const lots = (v) => Math.abs(v).toLocaleString('zh-TW');
  const nameOf = (code, fallback) => state.names[code] || fallback || code;
  const stockLink = (code, name) => `<a class="today-stock" href="#/stock/${esc(code)}">${esc(name || nameOf(code))}</a>`;

  /** 同一個進站期間裡同一份檔只抓一次；index.json 換了（排程更新）就重抓 */
  const cache = new Map();
  function fetchOnce(path, opts) {
    const key = `${path}|${state.index.updated}`;
    if (!cache.has(key)) cache.set(key, getJSON(path, opts));
    return cache.get(key);
  }

  /** 讀到就回資料，讀不到回 null（那一塊自己寫「暫無資料」） */
  const soft = (p) => p.then((v) => v, () => null);

  function readPos() {
    try {
      const raw = JSON.parse(localStorage.getItem(POS_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((p) => p && typeof p.code === 'string') : [];
    } catch (err) {
      return [];
    }
  }

  /** 由某天往後推 n 個日曆日 */
  function addDays(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return t.toISOString().slice(0, 10);
  }

  /**
   * 下一個交易日：今天公告的處置起始日、C 訊號的處置起始日都是交易所排好的，最準；
   * 兩個都沒有就取下一個週一到週五——這個不知道國定假日，所以回傳時標 sure: false，
   * 用到它的地方（C 的處置結束日）要自己留餘地。
   */
  function nextTradeDay(latest, disposal, strategy) {
    const fromDisp = disposal && disposal.asof === latest && disposal.today && disposal.today[0];
    if (fromDisp && fromDisp.from) return { d: fromDisp.from, sure: true };
    const sigC = strategy && strategy.c && strategy.c.signals && strategy.c.signals[0];
    if (sigC && sigC.fr && sigC.fr > latest) return { d: sigC.fr, sure: true };
    let d = addDays(latest, 1);
    for (let k = 0; k < 7; k += 1) {
      const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
      if (wd !== 0 && wd !== 6) break;
      d = addDays(d, 1);
    }
    return { d, sure: false };
  }

  // 下一個交易日是估的時候，處置結束日落在這幾個日曆日內、又是最近要結束的那一批，
  // 就帶日期列出來（中間的平日可能休市，那天其實就是明天）。春節最長休九天左右
  const UNSURE_DAYS = 10;

  const card = (key, title, sub, href) => `<section class="card today-card" id="tc-${key}">
    <h2>${title}${sub ? ` <small>${sub}</small>` : ''}${href ? `<a class="today-all" href="${href}">看全部 →</a>` : ''}</h2>
    <div class="today-body"><p class="hint today-none">載入中…</p></div></section>`;

  const none = (text = '暫無資料') => `<p class="hint today-none">${text}</p>`;

  // ------------------------------------------------------------------------
  // 大盤：從 taiex.json 重算溫控與價值份數
  // ------------------------------------------------------------------------
  function maAt(c, i, n) {
    if (i + 1 < n) return null;
    let sum = 0;
    for (let k = i - n + 1; k <= i; k += 1) sum += c[k];
    return sum / n;
  }

  /** rule.js taiexState() 的 level：收盤在哪一條均線之下，取最嚴重的那一條 */
  function ruleLevel(tx) {
    if (!tx || !tx.c || tx.c.length < 60) return null;
    const c = tx.c;
    const i = c.length - 1;
    const close = c[i];
    const level = close < maAt(c, i, 60) ? 3 : close < maAt(c, i, 20) ? 2 : close < maAt(c, i, 10) ? 1 : 0;
    return { level, date: tx.d[i], close };
  }

  /** build_value.py market_view() 的 stance 與 used（pct 一樣四捨五入到兩位） */
  function valueStance(tx) {
    if (!tx || !tx.c || tx.c.length < 2) return null;
    const R = VALUE_RULE;
    const closes = tx.c;
    const win = closes.slice(-R.lookback);
    const last = win[win.length - 1];
    const hi = Math.max(...win);
    const round2 = (v) => Math.round(v * 100) / 100;
    const chg = round2((last / closes[closes.length - 2] - 1) * 100);
    const dd = round2((last / hi - 1) * 100);
    const used = Math.min(R.total - 1, Math.floor(-dd / R.step));
    let stance;
    if (chg <= R.crashDay) stance = 'crash';
    else if (chg <= R.dipDay || used > 0) stance = 'dip';
    else if (dd > R.nearHigh) stance = 'high';
    else stance = 'wait';
    return { stance, used: Math.max(0, used), total: R.total, dd, date: tx.d[tx.d.length - 1] };
  }

  /** 資料日跟首頁的資料日不同時，標在後面，免得把昨天的狀態當今天 */
  const lagNote = (d, latest) => (d && d !== latest ? `（${md(d)}）` : '');

  function stateCell(label, big, sub, tone, href) {
    return `<a class="today-cell is-${tone}" href="${href}">
      <small>${label}</small><b>${big}</b><span>${sub}</span></a>`;
  }

  /**
   * 加權指數那一格：指數、漲跌、近 60 日走勢線，底下四個數字（60 日高、距高點、成交值、交易檔數）。
   * 走勢線是純 SVG 折線（不載圖表庫），60 個點、寬高用 viewBox 縮放。
   */
  const SPARK_N = 60;
  function paintTaiex(box, tx, day, latest) {
    if (!tx || !tx.c || tx.c.length < 2) { box.innerHTML = none(); return; }
    const c = tx.c.slice(-SPARK_N);
    const d = tx.d.slice(-SPARK_N);
    const last = c[c.length - 1];
    const chg = last - c[c.length - 2];
    const pct = (chg / c[c.length - 2]) * 100;
    let hi = 0; let lo = 0;
    c.forEach((v, i) => { if (v > c[hi]) hi = i; if (v < c[lo]) lo = i; });
    const W = 600; const H = 150; const pad = 6;
    const span = c[hi] - c[lo] || 1;
    const pts = c.map((v, i) => `${((i / (c.length - 1)) * W).toFixed(1)} ${(pad + ((c[hi] - v) / span) * (H - 2 * pad)).toFixed(1)}`);
    const line = `M${pts.join(' L')}`;
    const fmt = (v) => Math.round(v).toLocaleString('en-US');
    const dd = (last / c[hi] - 1) * 100;
    const stat = (k, v, cls = '') => `<div><small>${k}</small><b class="num ${cls}">${v}</b></div>`;
    box.innerHTML = `<div class="today-taiex">
      <div class="today-taiex__head">
        <b class="num">${last.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
        <em class="num ${trend(chg)}">${chg > 0 ? '▲' : chg < 0 ? '▼' : ''} ${Math.abs(chg).toFixed(2)}　${pctText(pct, 2)}</em>
      </div>
      <svg class="today-taiex__spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img"
        aria-label="加權指數近 ${c.length} 個交易日走勢：${md(d[hi])} 高點 ${fmt(c[hi])}，${md(d[lo])} 低點 ${fmt(c[lo])}，最新 ${fmt(last)}">
        <path d="${line} L${W} ${H} L0 ${H} Z" class="today-taiex__area"/>
        <path d="${line}" class="today-taiex__line" vector-effect="non-scaling-stroke"/>
      </svg>
      <div class="today-taiex__axis num"><span>${md(d[0])}</span><span>${md(d[hi])} 高 · ${md(d[lo])} 低</span><span>${md(d[d.length - 1])}</span></div>
      <div class="today-taiex__stats">
        ${stat('60 日高', fmt(c[hi]))}
        ${stat('距高點', pctText(dd), trend(dd))}
        ${stat('成交值', day && day.marketValue ? `${fmt(day.marketValue / 1e8)} 億` : '—')}
        ${stat('交易檔數', day && day.marketCount ? fmt(day.marketCount) : '—')}
      </div>
    </div>`;
  }

  function paintState(box, latest, strategy, taiex, fut) {
    const cells = [];
    const R = strategy && strategy.regime;
    cells.push(R
      ? stateCell(`三套策略${lagNote(strategy.d, latest)}`,
        R.bull ? '多頭：照常買' : '空頭：不買新股',
        `0050 距 ${R.ma} 日線 ${pctText(R.gap)}`, R.bull ? 'ok' : 'warn', 'strategy.html')
      : stateCell('三套策略', '暫無資料', '', 'flat', 'strategy.html'));

    const lv = ruleLevel(taiex);
    cells.push(lv
      ? stateCell(`趨勢紀律${lagNote(lv.date, latest)}`, RULE_LEVELS[lv.level].title,
        RULE_LEVELS[lv.level].cash, RULE_LEVELS[lv.level].tone, 'rule.html')
      : stateCell('趨勢紀律', '暫無資料', '', 'flat', 'rule.html'));

    const vs = valueStance(taiex);
    cells.push(vs
      ? stateCell(`價值紀律${lagNote(vs.date, latest)}`, `動用 ${vs.used}/${vs.total} 份`,
        `${VALUE_STANCE[vs.stance].title} · 離高 ${pctText(vs.dd)}`, VALUE_STANCE[vs.stance].tone, 'value.html')
      : stateCell('價值紀律', '暫無資料', '', 'flat', 'value.html'));

    // 期貨：futpage.json 為主（跟期貨頁同一份）；讀不到退回 strategy.json 帶的那一段
    const n = fut && fut.net;
    const sf = R && R.fut;
    if (n && n.now !== null && n.now !== undefined) {
      cells.push(stateCell(`期貨（參考）${lagNote(fut.asof, latest)}`,
        `外資${n.now < 0 ? '淨空' : '淨多'} ${lots(n.now)} 口`,
        `近一年第 ${n.rank ?? '—'}% · 20 日${n.chg20 < 0 ? '空單多' : '空單少'} ${lots(n.chg20 || 0)}`,
        n.fast ? 'warn' : 'flat', 'futures.html'));
    } else if (sf) {
      cells.push(stateCell(`期貨（參考）${lagNote(sf.d, latest)}`,
        `外資${sf.net < 0 ? '淨空' : '淨多'} ${lots(sf.net)} 口`,
        `20 日變化近一年第 ${sf.rank}%`, sf.fast ? 'warn' : 'flat', 'futures.html'));
    } else {
      cells.push(stateCell('期貨（參考）', '暫無資料', '', 'flat', 'futures.html'));
    }

    box.innerHTML = `<div class="today-state">${cells.join('')}</div>
      <p class="note">三派管不同的錢：策略帳聽第一格、趨勢持股聽第二格、價值部位聽第三格。</p>`;
  }

  // ------------------------------------------------------------------------
  // 明天要做的事（三套策略合併）
  // ------------------------------------------------------------------------
  function paintActions(box, strategy, next, latest) {
    const nextDay = next.d;
    if (!strategy) {
      box.innerHTML = none();
      return;
    }
    const R = strategy.regime;
    const bear = R && !R.bull;
    const rows = STRATS.map(({ key, label }) => {
      const d = key === 'a' ? strategy : strategy[key];
      if (!d || !d.live) return '';
      const C = key === 'c';
      const slots = (d.rule && d.rule.slots) || 0;
      const L = d.live;
      const held = L.started ? L.holdings || [] : [];
      const sigs = d.signals || [];
      const stopped = !C && bear;

      // 買進：空頭時 A、B 一律不買；C 不看多空
      let buy;
      if (stopped) {
        buy = `<span class="today-tag is-warn">空頭</span>不買新股${sigs.length ? `（今天 ${sigs.length} 檔訊號都不買）` : ''}`;
      } else {
        const list = sigs.filter((s) => s.buy);
        buy = list.length
          ? list.map((s) => stockLink(s.c, s.n)).join('、')
          : sigs.length ? '有訊號，但空位都滿了' : '沒有訊號';
      }

      // 賣出：A、B 抱滿 20 天的明天開盤賣；C 處置最後一天收盤賣（收盤跌停沒賣掉的隔天開盤賣）
      // 下一個交易日是估的：最近一批處置結束日若在 UNSURE_DAYS 天內，帶日期列出來，免得
      // 估的那個平日其實休市、真正的明天就是處置最後一天，卻因為 to > nextDay 被漏掉
      const soonest = C && !next.sure
        ? held.map((h) => h.to).filter((t) => t && t > nextDay && t <= addDays(latest, UNSURE_DAYS)).sort()[0]
        : null;
      const why = (h) => {
        if (C) {
          if (h.sell === 'open') return '開盤賣：昨天跌停沒賣掉';
          if (h.to && h.to <= nextDay) return '處置結束，收盤賣';
          if (soonest && h.to === soonest) return `${md(h.to)} 處置結束，那天收盤賣；中間若休市就是明天`;
          return '';
        }
        return h.left !== undefined && h.left <= 1 ? `抱滿 ${(d.rule && d.rule.hold) || 20} 天，開盤賣` : '';
      };
      // 同一個理由的併成一句，手機上才不會一檔佔一行
      const byWhy = new Map();
      held.forEach((h) => {
        const w = why(h);
        if (w) byWhy.set(w, [...(byWhy.get(w) || []), stockLink(h.c, h.n)]);
      });
      const sells = [...byWhy].map(([w, list]) => `${list.join('、')}<small class="today-sub">（${w}）</small>`);

      const free = d.free ?? Math.max(0, slots - held.length);
      return `<div class="today-act">
        <div class="today-act__head"><b>${esc(label)}</b>
          <span>${C ? '不看多空' : bear ? '空頭停手' : '多頭'} · 持股 ${held.length} · 空位 ${free}/${slots}</span></div>
        <p><span class="today-k">買進</span>${buy}</p>
        <p><span class="today-k">賣出</span>${sells.length ? sells.join('、') : '沒有'}</p>
      </div>`;
    }).join('');
    box.innerHTML = rows || none();
  }

  // ------------------------------------------------------------------------
  // 我的股票：持股＋自選，只列今天有事的
  // ------------------------------------------------------------------------

  /** rule.js judge() 的最小版：只回「有事」的那兩種（該出場、長線左側買點），其餘回 null */
  function posAlert(p, row, level) {
    // 大盤那一條只看 taiex.json，rule.json 讀不到也要照判
    if (level === 3 && p.school !== 'core') return { tone: 'stop', say: '大盤跌破季線：清空' };
    if (!row) return null;
    // rule.json 的欄位順序：name, close, chg, ma10, ma20, ma60, ma240, ...（rule.js 的 FIELDS）
    const close = row[1];
    if (p.school === 'short' || p.school === 'mid') {
      const line = row[p.school === 'short' ? 3 : 4];
      if (line !== null && line !== undefined && close < line) {
        return { tone: 'stop', say: `跌破${p.school === 'short' ? ' 10 日線' : '月線'}：出場` };
      }
      return null;
    }
    if (p.school === 'long') {
      const zones = [[6, '跌破年線：大量買入'], [5, '跌破季線：多買一點'], [4, '跌破月線：小買一點']];
      for (const [i, say] of zones) {
        if (row[i] !== null && row[i] !== undefined && close < row[i]) return { tone: 'ok', say: `左側買點（${say}）` };
      }
    }
    return null;
  }

  async function paintMine(box, ctx) {
    const pos = readPos();
    const watch = [...state.watch];
    const codes = [...new Set([...pos.map((p) => p.code), ...watch])];
    if (!codes.length) {
      box.innerHTML = none(`還沒有自選或持股。在成交值排行任一列點星號加自選，或在
        <a class="accent" href="rule.html">趨勢紀律</a>加入持股，這裡就會列出它們今天有沒有事。`);
      return;
    }
    const { latest, nextDay, disposal, taiex } = ctx;
    const year = Number(latest.slice(0, 4));
    const freshFrom = dateBack(FRESH_DAYS - 1, latest) || latest;
    const until = addDays(latest, AHEAD_DAYS);

    // 有自選或持股才載這幾份（營收、財報與法說、除權息、紀律頁的均線都不小）
    const revIndex = await soft(fetchOnce(`${DATA}/revenue/index.json`));
    const revMonth = revIndex && revIndex.months && revIndex.months[0] && revIndex.months[0].m;
    const [insti, base, rule, rev, events, exNow, exNext] = await Promise.all([
      soft(loadInstiDay(latest)),
      soft(loadInstiBase(latest)),
      pos.length ? soft(fetchOnce(`${DATA}/rule.json`)) : null,
      revMonth ? soft(fetchOnce(`${DATA}/revenue/${revMonth}.json`)) : null,
      soft(fetchOnce(`${DATA}/events/page.json`)),
      soft(fetchOnce(`${DATA}/exright/${year}.json`)),
      until.slice(0, 4) !== String(year) ? soft(fetchOnce(`${DATA}/exright/${year + 1}.json`)) : null,
    ]);
    if (!box.isConnected) return;

    const instiBy = new Map(insti ? instiRows(insti).map((r) => [r.code, r]) : []);
    const norms = (base && base.base) || {};
    const revBy = new Map(rev && rev.rows ? rev.rows.map((r) => [r.c, r]) : []);
    const lv = ruleLevel(taiex);
    const level = lv ? lv.level : null;

    const items = codes.map((code) => {
      const tags = [];
      const p = pos.find((x) => x.code === code);
      const row = rule && rule.stocks ? rule.stocks[code] : null;
      if (p) {
        const a = posAlert(p, row, level);
        if (a) tags.push({ tone: a.tone, text: a.say });
      }
      const ins = instiBy.get(code);
      if (ins) {
        const tag = instiTagOf(ins.fo, ins.tr, state.instiMin);
        if (tag) tags.push({ tone: INSTI_TAGS[tag].cls, text: INSTI_TAGS[tag].label });
        // 力道：每一邊各自算（分母是那一邊的平常量），取最大的那一邊
        let best = null;
        for (const leg of ['fo', 'tr']) {
          const oku = ins[leg];
          const f = forceOf((norms[code] || [])[LEG_AT[leg]], oku, insti.cut);
          if (f !== null && f >= FORCE_HIT && Math.abs(oku) >= FORCE_MIN && (!best || f > best.f)) best = { leg, oku, f };
        }
        if (best) {
          tags.push({ tone: trend(best.oku),
            text: `${LEG_NAMES[best.leg]}${best.oku > 0 ? '買' : '賣'} ${num(Math.abs(best.oku), 1)} 億 · 力道 ${num(best.f, best.f < 10 ? 1 : 0)} 倍` });
        }
      }
      const r = revBy.get(code);
      if (r && r.pub && r.pub >= freshFrom) {
        const hi = r.hiAll ? '2019 起新高' : r.hi ? '12 個月新高' : '';
        tags.push({ tone: hi ? 'accent' : 'flat',
          text: `${md(r.pub)} 公布 ${Number(revMonth.slice(5))} 月營收 YoY ${pctText(r.yoy)}${hi ? ` · ${hi}` : ''}` });
      }
      if (disposal && disposal.today) {
        const dsp = disposal.today.find((x) => x.c === code);
        if (dsp) tags.push({ tone: 'warn', text: `明天開始處置 ${md(dsp.from)}～${md(dsp.to)}` });
      }
      const ex = [...((exNow && exNow[code]) || []), ...((exNext && exNext[code]) || [])]
        .find(([d]) => d > latest && d <= until);
      if (ex) tags.push({ tone: 'flat', text: `${md(ex[0])} 除權息${ex[0] === nextDay ? '（明天）' : ''}` });
      if (events) {
        const fin = (events.fin || []).find((x) => x.c === code && x.d >= freshFrom);
        if (fin) {
          const g = typeof fin.g === 'number' ? `淨利年增 ${pctText(fin.g, 0)}` : fin.g || '';
          tags.push({ tone: 'flat', text: `${md(fin.d)} 公布 ${fin.q || ''} 財報${g ? ` · ${g}` : ''}` });
        }
        const conf = (events.conf || []).find((x) => x.c === code && x.d > latest && x.d <= until);
        if (conf) tags.push({ tone: 'flat', text: `${md(conf.d)} 法說` });
      }
      const name = (row && row[0]) || nameOf(code, ins && ins.name);
      return { code, name, tags, held: !!p };
    });

    const busy = items.filter((x) => x.tags.length);
    const quiet = items.length - busy.length;
    const order = (x) => (x.tags.some((t) => t.tone === 'stop') ? 0 : x.held ? 1 : 2);
    busy.sort((a, b) => order(a) - order(b));
    // 持股的出場線要 rule.json 的均線；讀不到就明講，不要讓持股混進「沒事」裡報平安
    const noRule = pos.length && !(rule && rule.stocks)
      ? `<p class="note rule-bad">趨勢紀律頁的均線資料讀不到，持股 ${pos.length} 檔的出場線這次沒有判定（大盤溫控照判），請到
        <a class="accent" href="rule.html">趨勢紀律</a>看。</p>` : '';
    box.innerHTML = `${noRule}${busy.map((x) => `<div class="today-mine">
        <span class="today-mine__who">${stockLink(x.code, x.name)}<small>${x.name === x.code ? '' : `${esc(x.code)} · `}${x.held ? '持股' : '自選'}</small></span>
        <span class="today-mine__tags">${x.tags.map((t) => `<span class="today-tag is-${t.tone}">${esc(t.text)}</span>`).join('')}</span>
      </div>`).join('')}
      <p class="note">${busy.length ? (quiet ? `其餘 ${quiet} 檔沒事。` : '') : `持股與自選 ${items.length} 檔今天${noRule ? '沒有其他事' : '都沒事'}。`}
        「有事」是：跌破自己門派的出場線、土洋同買／同賣／對作、法人力道 ${FORCE_HIT} 倍以上、
        近 ${FRESH_DAYS} 個交易日公布營收或財報、明天開始處置、${AHEAD_DAYS} 天內除權息或法說。</p>`;
  }

  // ------------------------------------------------------------------------
  // 明天開始處置
  // ------------------------------------------------------------------------
  function paintDisposal(box, disposal, latest) {
    if (!disposal || !disposal.today) {
      box.innerHTML = none();
      return;
    }
    const list = disposal.today;
    const head = disposal.asof !== latest ? `<p class="note">處置資料停在 ${esc(disposal.asof)}。</p>` : '';
    box.innerHTML = head + (list.length
      ? list.map((r) => `<div class="today-line">
          ${stockLink(r.c, r.n)} <small class="today-sub">${esc(r.c)}${r.ind ? ` · ${esc(r.ind)}` : ''}</small>
          <span class="today-sub">${r.k >= 2 ? '第二次' : '第一次'} · ${md(r.from)}～${md(r.to)}${
            r.pre !== undefined ? ` · 處置前 10 日 <em class="${trend(r.pre)}">${pctText(r.pre)}</em>` : ''}</span>
        </div>`).join('')
      : '<p class="hint today-none">今天沒有新公布的處置股。</p>');
  }

  // ------------------------------------------------------------------------
  // 今天什麼在動
  // ------------------------------------------------------------------------
  async function paintMoving(box, latest) {
    const prev = dateBack(1, latest);
    const [today, base, insti] = await Promise.all([
      soft(loadDaily(latest)), prev ? soft(loadDaily(prev)) : null, soft(loadInstiDay(latest))]);
    if (!box.isConnected) return;
    const lines = [];

    // 族群資金：跟族群頁同一套（前 200 名、對比前一個交易日、抽掉大盤縮放的佔比位移）
    if (today && base) {
      const mode = groupingMode() || 'industry';
      const group = mode === 'theme' ? byTheme : bySector;
      const top = today.stocks.filter((s) => s.rank <= TOP);
      const bas = base.stocks.filter((s) => s.rank <= TOP);
      const sum = (list) => list.reduce((n, s) => n + s.value, 0);
      const byCode = new Map(top.map((s) => [s.code, s]));
      const groups = groupFlows(group(top), new Map(group(bas).map((g) => [g.name, g])), byCode, sum(top), sum(bas))
        .filter((g) => g.name !== UNGROUPED_LABEL && g.shift !== null)
        .sort((a, b) => b.shift - a.shift);
      const fmtG = (g) => `${esc(g.name)} <em class="${trend(g.shift)}">${g.shift > 0 ? '+' : ''}${g.shift.toFixed(2)}pp</em>`;
      const ins = groups.filter((g) => g.shift > 0).slice(0, 3);
      const outs = groups.filter((g) => g.shift < 0).slice(-3).reverse();
      lines.push(`<div class="today-line"><span class="today-k">資金流入</span>${ins.map(fmtG).join('、') || '—'}</div>`);
      lines.push(`<div class="today-line"><span class="today-k">資金流出</span>${outs.map(fmtG).join('、') || '—'}</div>`);

      // 成交值新進榜：今天在前 200、前一個交易日不在
      const entered = diffDays(today, base).entered.slice().sort((a, b) => a.rank - b.rank).slice(0, 5);
      lines.push(`<div class="today-line"><span class="today-k">新進榜</span>${entered.length
        ? entered.map((s) => `${stockLink(s.code, s.name)} <small class="today-sub">#${s.rank}</small>`).join('、')
        : '沒有'}</div>`);
    } else {
      lines.push('<div class="today-line"><span class="today-k">族群與新進榜</span>暫無資料</div>');
    }

    // 法人買超：跟法人買賣超頁同一邊（使用者上次選的外資／投信／自營／三大），當日、依金額
    if (insti) {
      const leg = state.instiLeg;
      const markets = state.scope === 'all' ? ['twse', 'tpex'] : [state.scope];
      const rows = instiRows(insti).filter((r) => markets.includes(r.market))
        .map((r) => ({ ...r, oku: legOku(r, leg) })).filter((r) => r.oku > 0)
        .sort((a, b) => b.oku - a.oku).slice(0, 5);
      lines.push(`<div class="today-line"><span class="today-k">${esc(LEG_NAMES[leg])}買超</span>${rows.length
        ? rows.map((r) => `${stockLink(r.code, r.name)} <small class="today-sub">${num(r.oku, r.oku < 10 ? 1 : 0)} 億</small>`).join('、')
        : '沒有'}</div>`);
    } else {
      lines.push('<div class="today-line"><span class="today-k">法人買超</span>暫無資料</div>');
    }
    box.innerHTML = `${lines.join('')}
      <p class="today-links"><a href="#/sector">族群資金 →</a><a href="#/moves">異動 →</a><a href="#/instirank">法人買賣超 →</a></p>`;
  }

  // ------------------------------------------------------------------------
  // 成交值前十：每列帶一條成交值長條（以第一名為滿格），點列進個股頁
  // ------------------------------------------------------------------------
  async function paintTop(box, latest) {
    const today = await soft(loadDaily(latest));
    if (!box.isConnected) return;
    if (!today || !today.stocks) { box.innerHTML = none(); return; }
    const top = today.stocks.filter((s) => s.rank <= 10).sort((a, b) => a.rank - b.rank);
    if (!top.length) { box.innerHTML = none(); return; }
    const max = top[0].value || 1;
    const share = today.marketValue ? (top.reduce((n, s) => n + s.value, 0) / today.marketValue) * 100 : null;
    const rows = top.map((s) => {
      const pct = s.changePct;
      const tone = trend(pct);
      return `<tr>
        <td class="num today-top__rank">${s.rank}</td>
        <td><a class="today-stock" href="#/stock/${esc(s.code)}">${esc(s.name)}</a> <small class="today-sub num">${esc(s.code)}</small></td>
        <td class="num">${num(s.close, s.close < 100 ? 2 : s.close < 1000 ? 1 : 0)}</td>
        <td class="num ${tone}">${pctText(pct, 2)}</td>
        <td class="num">${num(s.value / 1e8, 0)}</td>
        <td class="today-top__bar"><i class="${tone}" style="width:${((s.value / max) * 100).toFixed(1)}%"></i></td>
      </tr>`;
    }).join('');
    box.innerHTML = `<div class="tbl-wrap"><table class="today-top">
      <thead><tr><th>#</th><th>名稱</th><th>收盤</th><th>漲跌</th><th>成交值（億）</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>
      ${share !== null ? `<p class="note">前十名合計佔全市場成交值 ${share.toFixed(0)}%。</p>` : ''}`;
  }

  // ------------------------------------------------------------------------
  // 昨夜國際
  // ------------------------------------------------------------------------
  function paintWorld(box, cross) {
    if (!cross || !cross.bench) {
      box.innerHTML = none();
      return;
    }
    const lines = [];
    const us = (cross.markets || []).find((m) => m.k === 'us');
    const pick = (t) => cross.bench.find((b) => b.t === t);
    const tsm = cross.stocks && cross.stocks.us && cross.stocks.us.TSM;
    const cells = [
      ['費半', pick('^SOX')],
      ['那斯達克', pick('^IXIC')],
      ['台積電 ADR', tsm],
    ].map(([label, x]) => {
      const v = x && x.chg ? x.chg[0] : null;
      return `<span class="today-quote">${label} <em class="${trend(v)}">${pctText(v, 2)}</em></span>`;
    });
    lines.push(`<div class="today-line"><span class="today-k">美股${us ? ` ${md(us.asof)}` : ''}</span>${cells.join('')}</div>`);

    // 四市題材：跟四市頁預設同一把尺（近一週、原始漲跌、四個市場裡最弱的那一市）
    const SPAN = 1;
    const weak = (g) => {
      const vals = (cross.markets || []).map((mk) => {
        const cell = g.cells[mk.k];
        const v = cell ? cell.med[SPAN] : null;
        return v === null || v === undefined ? null : v;
      }).filter((v) => v !== null);
      return vals.length >= 2 ? Math.min(...vals) : null;
    };
    const ranked = (cross.groups || []).map((g) => ({ g, w: weak(g) })).filter((x) => x.w !== null)
      .sort((a, b) => b.w - a.w);
    if (ranked.length) {
      const best = ranked[0];
      const worst = ranked[ranked.length - 1];
      const span = (cross.spans && cross.spans[SPAN]) || '週';
      lines.push(`<div class="today-line"><span class="today-k">四市題材（${esc(span)}）</span>
        最強 ${esc(best.g.name)} <em class="${trend(best.w)}">${pctText(best.w)}</em>、
        最弱 ${esc(worst.g.name)} <em class="${trend(worst.w)}">${pctText(worst.w)}</em>
        <small class="today-sub">（取四市裡最慢的那一市）</small></div>`);
    }
    box.innerHTML = `${lines.join('')}
      <p class="today-links"><a href="cross.html">四市題材 →</a><a href="us.html">美股 →</a></p>`;
  }

  // ------------------------------------------------------------------------
  // 進入點
  // ------------------------------------------------------------------------
  async function renderToday(view) {
    const idx = state.index;
    const latest = idx.latest;
    const stale = daysSinceTaipei(latest);
    // 更新時間跟資料日同一天就只寫時分
    const up = idx.updated || '';
    const updated = up.slice(0, 10) === latest ? up.slice(11, 16) : `${md(up.slice(0, 10))} ${up.slice(11, 16)}`;

    view.innerHTML = `<div class="today">
      <div class="today-fresh">
        <span>資料日 <b>${md(latest)}</b> 收盤${up ? ` · 更新 ${esc(updated)}` : ''}${
          stale >= STALE_DAYS ? ` · <b class="rule-bad">已 ${stale} 天沒有更新</b>` : ''}${
          state.date !== latest ? ` · <b class="rule-bad">本頁固定看最新一天，不跟頁首選的 ${md(state.date)}</b>` : ''}</span>
      </div>
      ${card('taiex', '加權指數', '近 60 日', '#/market')}
      ${card('state', '大盤狀態', '', '')}
      ${card('act', '明天要做的事', '三套策略', 'strategy.html')}
      ${card('top', '成交值前十', '', '#/rank')}
      ${card('mine', '我的股票', '持股＋自選，只列今天有事的', '#/grid')}
      ${card('disp', '明天開始處置', '', 'disposal.html')}
      ${card('move', '今天什麼在動', '', '')}
      ${card('world', '昨夜國際', '', '')}
    </div>`;

    const boxes = {};
    for (const k of ['taiex', 'state', 'act', 'top', 'mine', 'disp', 'move', 'world']) boxes[k] = view.querySelector(`#tc-${k} .today-body`);

    const P = {
      strategy: soft(fetchOnce(`${DATA}/strategy.json`)),
      taiex: soft(fetchOnce(`${DATA}/taiex.json`)),
      fut: soft(fetchOnce(`${DATA}/futpage.json`)),
      disposal: soft(fetchOnce(`${DATA}/disposal.json`)),
      cross: soft(fetchOnce(`${DATA}/cross/index.json`)),
    };
    const guard = (box, fn) => (box && box.isConnected ? fn() : undefined);
    const fail = (box) => (err) => {
      console.warn('今天：一塊畫不出來', err);
      if (box && box.isConnected) box.innerHTML = none();
    };

    const jobs = [
      Promise.all([P.taiex, soft(loadDaily(latest))])
        .then(([t, d]) => guard(boxes.taiex, () => paintTaiex(boxes.taiex, t, d, latest)))
        .catch(fail(boxes.taiex)),
      Promise.all([P.strategy, P.taiex, P.fut])
        .then(([s, t, f]) => guard(boxes.state, () => paintState(boxes.state, latest, s, t, f)))
        .catch(fail(boxes.state)),
      Promise.all([P.strategy, P.disposal])
        .then(([s, d]) => guard(boxes.act, () => paintActions(boxes.act, s, nextTradeDay(latest, d, s), latest)))
        .catch(fail(boxes.act)),
      P.disposal.then((d) => guard(boxes.disp, () => paintDisposal(boxes.disp, d, latest))).catch(fail(boxes.disp)),
      paintMoving(boxes.move, latest).catch(fail(boxes.move)),
      paintTop(boxes.top, latest).catch(fail(boxes.top)),
      P.cross.then((c) => guard(boxes.world, () => paintWorld(boxes.world, c))).catch(fail(boxes.world)),
      Promise.all([P.strategy, P.disposal, P.taiex])
        .then(([s, d, t]) => paintMine(boxes.mine,
          { latest, nextDay: nextTradeDay(latest, d, s).d, disposal: d, taiex: t }))
        .catch(fail(boxes.mine)),
    ];
    /*
     * 不等這些區塊。每一塊有自己的「載入中…」，錯誤也都各自接住了（fail）；要是在這裡
     * await，app.js 的 render() 會等到最慢的那一塊（有自選時的 events／營收／rule.json，
     * 行動網路上要多好幾秒）才拿掉 #view 的 .loading 與跑 paintChrome——大盤狀態與明天
     * 要做的事早就畫好了，整頁卻還是半透明。回傳後 render() 若再跑一次（換日期、換頁），
     * 舊的區塊已經離開畫面，guard／isConnected 會讓它們什麼都不做。
     */
    Promise.all(jobs).catch(() => {});
  }

  window.renderToday = renderToday;
}());
