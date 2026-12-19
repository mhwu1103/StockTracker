/*
 * 期貨（futures.html）：台指期與台指選擇權的籌碼，一張卡一個指標。
 *
 *   關卡     加權指數，疊上選擇權未平倉最大的買權、賣權履約價
 *   外資     約當大台淨部位（大台 ＋ 小台 ÷ 4）、近 20 日變化在近一年的位置
 *   選擇權   外資買權淨金額 − 賣權淨金額
 *   成本     外資這批部位的估算平均成本與損益
 *   散戶     小台散戶多空比
 *   大額     前十大特定法人的淨部位
 *   P/C      賣權÷買權未平倉
 *   基差     台指期近月 − 加權指數
 *
 * 每張卡都標回測怎麼說（build_futures.py 的 VERDICT，出處 BACKTEST.md「期貨籌碼的七個指標」）：
 * 沒有預測力的照樣列，但明講它只是盤面，不是訊號。算式在 scripts/futures.py，這裡只畫。
 */

const DATA = 'data';
const state = { data: null };

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v, digits = 0) => (v === null || v === undefined ? '—'
  : Number(v).toLocaleString('zh-TW', { maximumFractionDigits: digits, minimumFractionDigits: digits }));
const signed = (v, digits = 0) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${fmt(v, digits)}`);
const dir = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const md = (d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');

/**
 * 折線圖：同一條時間軸（data.d）上的幾條線，用 lwc.js（TradingView Lightweight Charts）畫：
 * 可以拖曳、縮放，十字線移到哪一天，左上角就列出那天的數字。
 * zero 時畫零軸；只有一條線又有零軸的，零軸以上紅、以下綠（跟上面數字的顏色同一套）。
 * 單位不同的東西不擠在同一張（一張圖一個 y 軸），要對照就上下兩張對齊。
 */
const LINE_COLORS = {
  'fut-line--main': { color: '--text' },
  'fut-line--up': { color: '--side', dash: true, thin: true },
  'fut-line--down': { color: '--star3', dash: true, thin: true },
};

function lineChart(lines, { zero = false, unit = '' } = {}) {
  const all = lines.flatMap((l) => l.data).filter((v) => v !== null && v !== undefined);
  if (!all.length) return '<p class="hint">還沒有資料。</p>';
  const baseline = zero && lines.length === 1;
  return LWChart.slot({
    dates: state.data.d, zero, suffix: unit, digits: lines[0].digits || 0,
    series: lines.map((l) => ({ ...LINE_COLORS[l.cls], label: l.label, data: l.data, digits: l.digits || 0,
      ...(baseline ? { kind: 'baseline', signed: true } : {}) })),
  });
}

function verdict(v) {
  if (v.ok === null || v.ok === undefined) return '';
  return `<p class="fut-verdict ${v.ok ? 'is-ok' : 'is-no'}"><b>${v.ok ? '回測：有預測力' : '回測：沒有預測力'}</b>
    <span>${esc(v.say)}</span></p>`;
}

const rankText = (rank) => (rank === null || rank === undefined ? '' : `近一年第 ${rank}%`);

function stat(value, label, cls = '') {
  return `<div class="stat"><b class="${cls}">${value}</b><span>${label}</span></div>`;
}

// --------------------------------------------------------------------------
/** 回測標籤：有預測力（琥珀實框）、沒有（灰框，只當參考） */
const tag = (v) => (v.ok === null || v.ok === undefined ? ''
  : `<span class="fut-tag ${v.ok ? 'is-ok' : 'is-no'}">${v.ok ? '有預測力' : '只當參考'}</span>`);

/** 近一年位置：一條 0～100 的軌道，標記在第幾 %（越右＝近一年越高） */
const rankBar = (rank) => (rank === null || rank === undefined ? '<span class="fut-rank">—</span>'
  : `<span class="fut-rank"><i><b style="width:${rank}%"></b><em style="left:${rank}%"></em></i><small>近一年第 ${rank}%</small></span>`);

function wallCard(D) {
  const w = D.wall;
  const up = w.cw ? ((w.cw - w.close) / w.close) * 100 : null;
  const down = w.pw ? ((w.close - w.pw) / w.close) * 100 : null;
  // 加權收盤落在兩道關卡之間的哪裡；缺一邊就拿收盤上下各 10% 當軌道的端點
  const hi = w.cw || w.close * 1.1;
  const lo = w.pw || w.close * 0.9;
  const at = Math.max(0, Math.min(100, ((w.close - lo) / (hi - lo)) * 100));
  return `<section class="card fut-wall" id="fut-wall">
    <h2>選擇權關卡 <small>最近月契約未平倉最大的履約價</small></h2>
    <div class="fut-wall__rows">
      <div class="fut-wall__row is-up"><span>買權關卡</span><b class="num">${w.cw ? fmt(w.cw) : '—'}</b><small class="num">${w.cw ? `${fmt(w.cwo)} 口 · 上方 ${fmt(up, 1)}%` : '今天沒有'}</small></div>
      <div class="fut-wall__row is-now"><span>${md(D.asof)} 加權</span><b class="num">${fmt(w.close)}</b><small></small></div>
      <div class="fut-wall__row is-down"><span>賣權關卡</span><b class="num">${w.pw ? fmt(w.pw) : '—'}</b><small class="num">${w.pw ? `${fmt(w.pwo)} 口 · 下方 ${fmt(down, 1)}%` : '今天沒有落在下方'}</small></div>
      <div class="fut-wall__track" aria-hidden="true"><i style="left:${at.toFixed(1)}%"></i></div>
      <div class="fut-wall__ends" aria-hidden="true"><span>${w.pw ? '賣權關卡' : '收盤 −10%'}</span><span>加權在兩道關卡之間的位置</span><span>${w.cw ? '買權關卡' : '收盤 +10%'}</span></div>
    </div>
    ${lineChart([
      { data: D.index, cls: 'fut-line--main', label: '加權指數' },
      { data: w.cwSeries, cls: 'fut-line--up', label: '買權關卡' },
      { data: w.pwSeries, cls: 'fut-line--down', label: '賣權關卡' },
    ], { label: '加權指數與選擇權關卡', height: 160 })}
    <details class="explain" data-fold="futures-wall"><summary>怎麼讀</summary>
      <p class="note">買權未平倉最大的那個履約價常被說成「壓力」、賣權的是「支撐」：賣方（多半是法人、造市商）押的是指數不會過去。
      只看月契約——週選的未平倉小、天天換。</p></details>
    ${verdict(w)}
  </section>`;
}

/** 外資淨部位：放在左上當主角，大數字、近一年位置、走勢與兩個變化 */
function netCard(D) {
  const n = D.net;
  return `<section class="card fut-hero" id="fut-net">
    <div class="fut-hero__lab">外資淨部位 · 約當大台（大台 ＋ 小台 ÷ 4）</div>
    <div class="fut-hero__big"><b class="num ${dir(n.now)}">${signed(n.now)}</b><span>口</span>
      <em class="fut-chip ${dir(n.now)}">${n.now < 0 ? '淨空' : '淨多'} · ${rankText(n.rank)}</em></div>
    ${lineChart([{ data: n.series, cls: 'fut-line--main', label: '外資淨部位' }], { zero: true, label: '外資淨部位', unit: ' 口' })}
    <div class="fut-hero__stats">
      <div><span>近 20 日變化</span><b class="num ${dir(n.chg20)}">${signed(n.chg20)}</b><small>近一年第 ${n.fastRank ?? '—'}%</small></div>
      <div><span>近 5 日變化</span><b class="num ${dir(n.chg5)}">${signed(n.chg5)}</b></div>
      <div><span>投信 / 自營（大台）</span><b class="num">${signed(n.tr)} / ${signed(n.de)}</b></div>
    </div>
    ${n.fast ? `<p class="rule-level rule-level--warn"><b>外資空單一個月加得特別快</b>
      <span>近 20 日變化落在近一年最快的 ${D.rules.fast}%。回測（2019 起）這種日子之後 5 天大盤平均約 0%，其他日子 +0.6%——短線別追高。
      放進策略當多空開關則比 120 日線差，所以只是提醒。</span></p>` : ''}
    <details class="explain" data-fold="futures-net"><summary>怎麼讀</summary>
      <p class="note">外資長年淨空，有一大塊是幫手上的現股避險，所以水位本身不代表看空；要看的是<b>變化</b>：空單在短時間內加很多才是訊號。</p></details>
    ${verdict(n)}
  </section>`;
}

/** 右上：七個指標一張表，點一列捲到下面那一張的走勢與說明 */
function overviewCard(D) {
  const rows = [
    { id: 'net', name: '外資淨部位', sub: `約當大台 · ${D.net.now < 0 ? '淨空' : '淨多'}`, v: D.net, now: `${signed(D.net.now)}<small>口</small>`, chg: signed(D.net.chg5), unit: '口' },
    { id: 'fopt', name: '外資選擇權', sub: `買權 − 賣權淨金額 · ${D.fopt.now >= 0 ? '偏多' : '偏空'}`, v: D.fopt, now: `${signed(D.fopt.now, 1)}<small>億</small>`, chg: signed(D.fopt.chg5, 1), unit: '億' },
    { id: 'retail', name: '散戶多空比', sub: `小台 · ${D.retail.now > 0 ? '散戶偏多' : '散戶偏空'}`, v: D.retail, now: `${signed(D.retail.now, 1)}%`, chg: signed(D.retail.chg5, 1), unit: 'pp' },
    { id: 'pnl', name: '外資期貨成本', sub: `估算損益 ${signed(D.pnl.now, 1)} 億`, v: D.pnl, now: `${fmt(D.pnl.cost)}<small>點</small>`, chg: signed(D.pnl.chg5, 1), unit: '億', neutral: true },
    { id: 'large', name: '大額交易人', sub: '前十大特定法人淨部位', v: D.large, now: `${signed(D.large.now, 1)}%`, chg: signed(D.large.chg5, 1), unit: 'pp' },
    { id: 'pc', name: 'P/C 未平倉比', sub: `成交量 P/C ${fmt(D.pc.pcv, 1)}%`, v: D.pc, now: `${fmt(D.pc.now, 1)}%`, chg: signed(D.pc.chg5, 1), unit: 'pp', neutral: true },
    { id: 'basis', name: '基差', sub: `${D.basis.now >= 0 ? '正價差' : '逆價差'} ${signed(D.basis.pct, 2)}%`, v: D.basis, now: `${signed(D.basis.now)}<small>點</small>`, chg: signed(D.basis.chg5), unit: '點' },
  ];
  return `<section class="card fut-over">
    <h2>七個指標 <small>${esc(D.asof)} · 近一年的位置與回測結論 · 點一列看走勢</small></h2>
    <div class="fut-over__head" aria-hidden="true"><span>指標</span><span>今天</span><span>近一年位置</span><span>5 日變化</span><span>回測</span></div>
    ${rows.map((r) => {
      const d = r.neutral ? '' : dir(r.dirOf ?? r.v.now);
      return `<a class="fut-over__row" href="#fut-${r.id}">
        <span class="fut-over__name"><b>${r.name}</b><small>${esc(r.sub)}</small></span>
        <span class="fut-over__now num ${d}">${r.now}</span>
        ${rankBar(r.v.rank)}
        <span class="fut-over__chg num">${r.chg}<small>${r.unit}</small></span>
        <span class="fut-over__tag">${tag(r.v)}</span></a>`;
    }).join('')}
    <p class="note">選擇權關卡另見左下。「有預測力」是 2019～2026 以 2022-07 切前後兩段、兩段都同方向才算；
      效果是 5 天內零點幾個百分點，不是買賣訊號。</p>
  </section>`;
}

/** 右下：只看回測有預測力的那幾個，今天有沒有亮燈（燈號就是頁面原本的三個警示條件） */
function readCard(D) {
  const cells = [
    { k: '外資淨部位 20 日', on: D.net.fast, yes: '空單加速', no: '沒有加速',
      why: `近 20 日${D.net.chg20 < 0 ? '空單多了' : '空單少了'} ${fmt(Math.abs(D.net.chg20))} 口，速度排近一年第 ${D.net.fastRank ?? '—'}%；最快的 ${D.rules.fast}% 才亮燈` },
    { k: '外資選擇權', on: D.fopt.bear, yes: '偏空警訊', no: '沒有偏空',
      why: `${signed(D.fopt.now, 1)} 億，近一年第 ${D.fopt.rank}%；最偏空的 20% 才亮燈` },
    { k: '散戶多空比（反向）', on: D.retail.hot, yes: '散戶過熱', no: '沒有過熱',
      why: `${signed(D.retail.now, 1)}%，近一年第 ${D.retail.rank}%；最偏多的 ${D.rules.hot}% 才亮燈` },
  ];
  return `<section class="card fut-read">
    <h2>今天的讀法 <small>只看回測有預測力的三個</small></h2>
    <div class="fut-read__grid">${cells.map((c) => `<div class="fut-read__cell${c.on ? ' is-on' : ''}">
      <span>${c.k}</span><b>${c.on ? c.yes : c.no}</b><small>${esc(c.why)}</small></div>`).join('')}</div>
    <p class="note">亮燈的意思是「短線小心」：回測裡這種日子之後 5 天大盤比平常弱，但沒有一個拿來當多空開關比 120 日線好。</p>
  </section>`;
}

function foptCard(D) {
  const x = D.fopt;
  return `<section class="card fut-detail" id="fut-fopt">
    <h2>外資選擇權 <small>買權淨金額 − 賣權淨金額 · 億元</small></h2>
    <div class="stat-grid">
      ${stat(signed(x.now, 1), `${x.now >= 0 ? '偏多' : '偏空'} · ${rankText(x.rank)}`, dir(x.now))}
      ${stat(`${signed(x.cv, 1)} / ${signed(x.pv, 1)}`, '買權 / 賣權淨金額（億）')}
      ${stat(`${signed(x.cq)} / ${signed(x.pq)}`, '買權 / 賣權淨口數')}
      ${stat(signed(x.chg5, 1), '近 5 日變化（億）', dir(x.chg5))}
    </div>
    ${x.bear ? `<p class="rule-level rule-level--warn"><b>外資選擇權偏空到近一年最低的 20%</b>
      <span>回測：這種日子之後 5 天大盤平均 −0.2%、不到一半的日子上漲，其他日子 +0.7%。短線小心。</span></p>` : ''}
    ${lineChart([{ data: x.series, cls: 'fut-line--main', label: '外資選擇權多空淨額', digits: 1 }], { zero: true, label: '外資選擇權多空淨額', unit: ' 億' })}
    <details class="explain" data-fold="futures-fopt"><summary>怎麼讀</summary>
      <p class="note">買買權、賣賣權都是看多，所以「買權淨金額 − 賣權淨金額」越大越偏多。用金額不用口數：價外的選擇權很便宜，
      一口深價外跟一口價平的份量差很多。</p></details>
    ${verdict(x)}
  </section>`;
}

function pnlCard(D) {
  const p = D.pnl;
  return `<section class="card fut-detail" id="fut-pnl">
    <h2>外資期貨成本 <small>估算 · 損益單位億元</small></h2>
    <div class="stat-grid">
      ${stat(fmt(p.cost), '估算平均成本（點）')}
      ${stat(fmt(p.price), `${md(D.asof)} 近月結算`)}
      ${stat(signed(p.now, 1), `估算未實現損益（億）· ${rankText(p.rank)}`, dir(p.now))}
    </div>
    ${lineChart([{ data: p.series, cls: 'fut-line--main', label: '估算損益', digits: 1 }], { zero: true, label: '外資期貨估算損益', unit: ' 億' })}
    <details class="explain" data-fold="futures-pnl"><summary>怎麼讀</summary>
      <p class="note">算法跟持股的平均成本一樣：淨部位同方向加碼時用當天結算價加權平均、減碼時成本不變、翻空翻多時重設。
      <b>這是估算</b>：不知道真正的成交價，也分不出哪些是避險。空單成本在指數之下＝外資空單在賠，常被說成「回補壓力」。</p></details>
    ${verdict(p)}
  </section>`;
}

function retailCard(D) {
  const x = D.retail;
  return `<section class="card fut-detail" id="fut-retail">
    <h2>散戶多空比 <small>小台 · %</small></h2>
    <div class="stat-grid">
      ${stat(`${signed(x.now, 1)}%`, `${x.now > 0 ? '散戶偏多' : '散戶偏空'} · ${rankText(x.rank)}`, dir(x.now))}
      ${stat(`${signed(x.chg5, 1)}`, '近 5 日變化（百分點）', dir(x.chg5))}
      ${stat(fmt(x.oi), '小台全部未平倉（口）')}
    </div>
    ${x.hot ? `<p class="rule-level rule-level--warn"><b>散戶偏多到近一年的前 ${D.rules.hot}%</b>
      <span>回測：這種日子之後 5 天，大盤比散戶最偏空的時候平均少 0.5～1.0 個百分點，2020～2026 每一年都是。短線小心。</span></p>` : ''}
    ${lineChart([{ data: x.series, cls: 'fut-line--main', label: '散戶多空比', digits: 1 }], { zero: true, label: '散戶多空比', unit: '%' })}
    <details class="explain" data-fold="futures-retail"><summary>怎麼讀</summary>
      <p class="note">小台的參與者扣掉三大法人，剩下的幾乎是散戶：−（小台三大法人淨口數）÷ 小台全部未平倉。
      市場上常當反向指標用——散戶越偏多越要小心。</p></details>
    ${verdict(x)}
  </section>`;
}

function largeCard(D) {
  const x = D.large;
  return `<section class="card fut-detail" id="fut-large">
    <h2>大額交易人 <small>前十大特定法人淨部位 ÷ 全市場未沖銷 · %</small></h2>
    <div class="stat-grid">
      ${stat(`${signed(x.now, 1)}%`, rankText(x.rank), dir(x.now))}
      ${stat(`${fmt(x.b10)} / ${fmt(x.s10)}`, '買方 / 賣方（口）')}
      ${stat(signed(x.chg5, 1), '近 5 日變化（百分點）', dir(x.chg5))}
    </div>
    ${lineChart([{ data: x.series, cls: 'fut-line--main', label: '特定法人淨部位', digits: 1 }], { zero: true, label: '大額交易人淨部位', unit: '%' })}
    <details class="explain" data-fold="futures-large"><summary>怎麼讀</summary>
      <p class="note">期交所每天公布臺股期貨（大台＋小台÷4＋微台÷20）部位最大的前十名交易人，其中屬於「特定法人」的另外列。
      比三大法人更集中：就是那幾家最大的。</p></details>
    ${verdict(x)}
  </section>`;
}

function pcCard(D) {
  const x = D.pc;
  return `<section class="card fut-detail" id="fut-pc">
    <h2>P/C 比 <small>賣權未平倉 ÷ 買權未平倉 · %</small></h2>
    <div class="stat-grid">
      ${stat(`${fmt(x.now, 1)}%`, rankText(x.rank))}
      ${stat(`${fmt(x.pcv, 1)}%`, '成交量的 P/C')}
      ${stat(signed(x.chg5, 1), '近 5 日變化（百分點）', dir(x.chg5))}
    </div>
    ${lineChart([{ data: x.series, cls: 'fut-line--main', label: 'P/C 未平倉比', digits: 1 }], { label: 'P/C 比', unit: '%' })}
    <details class="explain" data-fold="futures-pc"><summary>怎麼讀</summary>
      <p class="note">賣權多＝避險多或看空的人多。市場上兩種讀法都有（「避險多所以底部近」與「看空的人多」），所以要看回測。</p></details>
    ${verdict(x)}
  </section>`;
}

function basisCard(D) {
  const x = D.basis;
  return `<section class="card fut-detail" id="fut-basis">
    <h2>基差 <small>台指期近月 − 加權指數 · 點</small></h2>
    <div class="stat-grid">
      ${stat(signed(x.now), `${x.now >= 0 ? '正價差' : '逆價差'}（${signed(x.pct, 2)}%）`, dir(x.now))}
      ${stat(fmt(x.fut), '台指期近月收盤')}
      ${stat(rankText(x.rank) || '—', '在近一年的位置')}
    </div>
    ${lineChart([{ data: x.series, cls: 'fut-line--main', label: '基差' }], { zero: true, label: '基差', unit: ' 點' })}
    <details class="explain" data-fold="futures-basis"><summary>怎麼讀</summary>
      <p class="note">期貨比現貨貴是正價差。7～8 月除息旺季，期貨價格要扣掉到期前的股息，會被壓成逆價差——那不是看空。
      期貨 13:45 收、現貨 13:30 收，差的那 15 分鐘也會算進來。</p></details>
    ${verdict(x)}
  </section>`;
}

// --------------------------------------------------------------------------
function render() {
  const D = state.data;
  $('#meta').textContent = `資料 ${D.asof} · 外資約當大台 ${signed(D.net.now)} 口${D.net.fast ? ' · ⚠ 外資空單加速' : ''}${D.retail.hot ? ' · ⚠ 散戶偏多' : ''}${D.fopt.bear ? ' · ⚠ 外資選擇權偏空' : ''}`;
  $('#view').innerHTML = `<div class="fut-grid">${netCard(D)}${overviewCard(D)}${wallCard(D)}${readCard(D)}</div>
    <h3 class="fut-sec">每個指標的走勢與回測</h3>
    <div class="fut-details">${foptCard(D)}${retailCard(D)}${pnlCard(D)}${largeCard(D)}${pcCard(D)}${basisCard(D)}</div>`;
  LWChart.mount($('#view'));
}

async function main() {
  try {
    const res = await fetch(`${DATA}/futpage.json`);
    if (!res.ok) throw new Error(`futpage.json ${res.status}`);
    state.data = await res.json();
  } catch (err) {
    console.error(err);
    $('#meta').textContent = '載入失敗';
    $('#view').innerHTML = '<p class="hint">資料載不到。這一頁要等 <code>scripts/build_futures.py</code> 跑過一次才有東西。</p>';
    return;
  }
  render();
}

main();
