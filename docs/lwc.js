/*
 * 時間序列圖的共用畫法：TradingView 的 Lightweight Charts（Apache 2.0，5.4.0）。
 *
 * 個股頁的 K 線（app.js 的 drawCandles）是同一套函式庫、同一份 CDN；這支管的是其他
 * 「x 軸是日期」的圖：成交值、排名、法人買賣超、營收、融資、持股比例、期貨籌碼、策略淨值……
 * 每一頁都會載它（index.html 與各獨立頁），所以只往外露一個 window.LWChart，
 * 跟 nav.js／theme.js 一樣包在 IIFE 裡，免得跟各頁的全域 const 撞名。
 *
 * 函式庫本身按需載入：頁面上第一張圖要畫的時候才去抓。
 * 授權要求標示 TradingView：圖角落的 logo（attributionLogo）預設開著，別關掉。
 *
 * 兩種用法：
 *   1. 已經有容器：LWChart.load().then((LWC) => LWChart.draw(LWC, box, spec))
 *   2. 頁面是拼 HTML 字串的：LWChart.slot(spec) 先佔一個位子，innerHTML 設好之後
 *      呼叫 LWChart.mount(root) 一次畫完（舊的、已經不在畫面上的圖會順手拆掉）。
 *
 * spec：
 *   dates      日期陣列（'YYYY-MM-DD'；month 時是 'YYYY-MM'），每條 series 的 data 跟它等長
 *   series     [{ label, data, color, kind, dash, thin, colors, digits, suffix }]
 *              kind：line（預設；只有一條時是 area）、area、baseline（零軸以上紅、以下綠）、bar
 *              color 可以給 '#2f6fed' 或 CSS 變數名 '--text'（後者跟著深淺色換）
 *              colors：bar 每一根的顏色（陣列），不給就用 color；null 的值是那天沒有資料
 *   stack      bar 全部疊在一起，零軸上下各自堆（法人買賣超）
 *   invert     y 軸反過來（名次 1 在上）
 *   digits     說明列的小數位數（預設 2）；suffix 接在數值後面（例如 '%'）；emptyText 沒有值時寫什麼
 *   month      月資料：畫在每月一日，說明列只寫到月
 *   zero       畫一條零軸
 *   levels     [{ price, color, label }] 水平虛線
 *   extra(i)   說明列要多一行時回傳 HTML（i 是 dates 的位置）
 *   height     slot 用：容器高度（px），不給就用 .chart-box 的預設
 */
window.LWChart = (function () {
  // 放在自己的網站上（docs/vendor/，授權 lightweight-charts-LICENSE.txt），不從 CDN 抓：CDN 掛掉或被公司網路
  // 擋掉時全站的圖都會出不來，service worker 也要等看過一次才有快取（現在 sw.js 的 SHELL 直接預載）。
  // 檔名帶版號，內容永遠不變；升級就換一個檔名，並重看 API。來源是 npm 的 lightweight-charts@5.4.0
  // dist/lightweight-charts.standalone.production.js，sha256 c46c8cf0…7f48cbd
  const CDN = 'vendor/lightweight-charts-5.4.0.js';

  let loading = null;
  function load() {
    if (window.LightweightCharts) return Promise.resolve(window.LightweightCharts);
    if (!loading) {
      loading = new Promise((resolve, reject) => {
        // app.js 的 loadKlineLib 可能已經插了同一個 <script>，等它就好，不要再抓一次
        let tag = document.querySelector(`script[src="${CDN}"]`);
        if (!tag) {
          tag = document.createElement('script');
          tag.src = CDN;
          document.head.appendChild(tag);
        }
        tag.addEventListener('load', () => resolve(window.LightweightCharts));
        tag.addEventListener('error', () => {
          loading = null;               // 下次換頁還能再試
          reject(new Error('圖表元件載入失敗（離線時無法繪圖）'));
        });
      });
    }
    return loading;
  }

  /** 跟著深淺色走的顏色，直接讀 style.css 的變數 */
  function theme() {
    const css = getComputedStyle(document.documentElement);
    const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    return { text: v('--muted', '#6b7480'), line: v('--line', '#e3e6ea'),
      up: v('--up', '#d92d20'), down: v('--down', '#0d9145') };
  }

  /** 套件回傳的時間可能是 '2026-10-22'、{ year, month, day } 或 UNIX 秒，一律轉回 '2026-10-22' */
  function day(t) {
    if (typeof t === 'string') return t;
    if (typeof t === 'number') return new Date(t * 1000).toISOString().slice(0, 10);
    return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;
  }

  /** 顏色可以直接給 '#2f6fed'，也可以給 CSS 變數名 '--text'：後者跟著深淺色換 */
  const pick = (c) => (typeof c === 'string' && c.startsWith('--')
    ? getComputedStyle(document.documentElement).getPropertyValue(c).trim() || '#6b7480' : c);
  const cssColor = (c) => (typeof c === 'string' && c.startsWith('--') ? `var(${c})` : c);

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (v, digits) => Number(v).toLocaleString('en-US', { maximumFractionDigits: digits });
  const isNum = (v) => v !== null && v !== undefined && Number.isFinite(v);

  function draw(LWC, box, spec) {
    const month = !!spec.month;
    const times = spec.dates.map((d) => (month ? `${d}-01` : d));
    const digits = spec.digits ?? 2;
    const emptyText = spec.emptyText ?? '—';
    const t0 = theme();
    box.classList.add('lwc');

    const chart = LWC.createChart(box, {
      autoSize: true,
      layout: { background: { type: LWC.ColorType.Solid, color: 'transparent' },
        textColor: t0.text, fontSize: 11, attributionLogo: true },
      grid: { vertLines: { visible: false }, horzLines: { color: t0.line } },
      rightPriceScale: { borderVisible: false, invertScale: !!spec.invert },
      timeScale: { borderVisible: false, rightOffset: 0, fixLeftEdge: true, fixRightEdge: true,
        minBarSpacing: 0.5,
        // 軸上的字：年、月、日各一種寫法，不要英文月份
        tickMarkFormatter: (t, type) => {
          const [y, m, d] = day(t).split('-');
          if (type === LWC.TickMarkType.Year) return y;
          if (type === LWC.TickMarkType.Month) return `${Number(m)}月`;
          return `${Number(m)}/${Number(d)}`;
        } },
      crosshair: { mode: LWC.CrosshairMode.Magnet },
      // 手機上直的滑動要留給整頁捲動，不然手指一碰到圖就卡住
      handleScroll: { vertTouchDrag: false },
      localization: { locale: 'zh-TW',
        timeFormatter: (t) => (month ? day(t).slice(0, 7) : day(t)),
        priceFormatter: (p) => fmt(p, Math.max(digits, 0)) },
    });

    const repaints = [];
    const single = spec.series.length === 1;
    const made = [];
    const bars = spec.series.filter((s) => s.kind === 'bar');

    if (spec.stack && bars.length) {
      // 函式庫沒有堆疊長條：零軸上下各自把累加值畫成一根，由外而內疊上去（後加的蓋在前面），
      // 看起來就是一段一段堆起來的
      [1, -1].forEach((sign) => {
        const cum = bars.map((_, k) => times.map((_t, i) => bars.slice(0, k + 1)
          .reduce((acc, b) => acc + (isNum(b.data[i]) && Math.sign(b.data[i]) === sign ? b.data[i] : 0), 0)));
        for (let k = bars.length - 1; k >= 0; k -= 1) {
          const s = chart.addSeries(LWC.HistogramSeries, { color: pick(bars[k].color), priceLineVisible: false,
            lastValueVisible: false, base: 0 });
          s.setData(times.map((time, i) => (cum[k][i] === 0 ? { time } : { time, value: cum[k][i] })));
        }
      });
    } else {
      bars.forEach((b) => {
        const s = chart.addSeries(LWC.HistogramSeries, { color: pick(b.color), priceLineVisible: false, lastValueVisible: false });
        s.setData(times.map((time, i) => (isNum(b.data[i])
          ? { time, value: b.data[i], ...(b.colors && b.colors[i] ? { color: b.colors[i] } : {}) } : { time })));
        made.push(s);
      });
    }

    spec.series.filter((s) => s.kind !== 'bar').forEach((s) => {
      const kind = s.kind || (single && !spec.invert ? 'area' : 'line');
      const common = { lineWidth: s.thin ? 1 : 2, priceLineVisible: false, lastValueVisible: !s.thin,
        lineStyle: s.dash ? LWC.LineStyle.Dashed : LWC.LineStyle.Solid, crosshairMarkerRadius: 3 };
      let series;
      if (kind === 'baseline') {
        series = chart.addSeries(LWC.BaselineSeries, { ...common, baseValue: { type: 'price', price: 0 } });
        const paint = (t) => series.applyOptions({
          topLineColor: t.up, topFillColor1: `${t.up}40`, topFillColor2: `${t.up}08`,
          bottomLineColor: t.down, bottomFillColor1: `${t.down}08`, bottomFillColor2: `${t.down}40` });
        paint(t0);
        repaints.push(paint);
      } else if (kind === 'area') {
        series = chart.addSeries(LWC.AreaSeries, common);
        const paint = () => {
          const c = pick(s.color);
          series.applyOptions({ lineColor: c, topColor: `${c}40`, bottomColor: `${c}05` });
        };
        paint();
        repaints.push(paint);
      } else {
        series = chart.addSeries(LWC.LineSeries, { ...common, color: pick(s.color) });
        repaints.push(() => series.applyOptions({ color: pick(s.color) }));
      }
      // null 給「空白資料點」：時間軸上有那一天，線在那裡斷開
      series.setData(times.map((time, i) => (isNum(s.data[i]) ? { time, value: s.data[i] } : { time })));
      made.push(series);
    });

    const host = made[0] || chart.panes()[0].getSeries()[0];
    if (spec.zero && host) {
      const zero = host.createPriceLine({ price: 0, color: t0.text, lineWidth: 1, lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: false });
      repaints.push((t) => zero.applyOptions({ color: t.text }));
    }
    (spec.levels || []).forEach((lv) => host && host.createPriceLine({ price: lv.price, color: pick(lv.color),
      lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, axisLabelVisible: true, title: lv.label || '' }));
    chart.timeScale().fitContent();

    // 左上角的說明列：平常顯示最後一天，十字線移到哪一天就換成那一天；同時也是圖例
    const legend = document.createElement('div');
    legend.className = 'kline-legend lwc-legend';
    box.appendChild(legend);
    const index = new Map(times.map((t, i) => [t, i]));
    const paintLegend = (i) => {
      const d = spec.dates[i];
      if (d === undefined) { legend.innerHTML = ''; return; }
      const vals = spec.series.map((s) => {
        const v = s.data[i];
        const text = isNum(v) ? `${s.signed && v > 0 ? '+' : ''}${fmt(v, s.digits ?? digits)}${s.suffix ?? spec.suffix ?? ''}` : emptyText;
        const color = s.kind === 'baseline' ? '' : ` style="color:${cssColor(s.color)}"`;
        const cls = s.kind === 'baseline' && isNum(v) ? (v > 0 ? 'up' : v < 0 ? 'down' : '') : '';
        return `<span${color}>${esc(s.label)} <b class="${cls}">${text}</b></span>`;
      }).join('');
      const extra = spec.extra ? spec.extra(i) : '';
      legend.innerHTML = `<div><b>${esc(d)}</b></div><div class="kline-legend__ma">${vals}</div>${extra ? `<div>${extra}</div>` : ''}`;
    };
    paintLegend(spec.dates.length - 1);
    chart.subscribeCrosshairMove((p) => {
      const i = p && p.time ? index.get(day(p.time)) : undefined;
      paintLegend(i === undefined ? spec.dates.length - 1 : i);
    });
    // 上緣讓給說明列：量它實際有多高，手機上一行擠不下時會變兩三行。
    // scaleMargins 是照圖面（扣掉底下約 28px 的日期軸）算的比例，y 軸反過來時也一樣是畫面上緣
    const fit = () => {
      const h = box.clientHeight - 28;
      if (h <= 0) return;
      const top = Math.min(0.55, (legend.offsetHeight + 18) / h);
      chart.priceScale('right').applyOptions({ scaleMargins: { top, bottom: 0.06 } });
    };
    fit();

    const watch = new MutationObserver(() => {
      const t = theme();
      chart.applyOptions({ layout: { textColor: t.text }, grid: { horzLines: { color: t.line } } });
      repaints.forEach((f) => f(t));
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    return { chart, destroy() { watch.disconnect(); chart.remove(); legend.remove(); } };
  }

  // ----- 拼 HTML 字串的頁面用：先佔位子，畫面就緒後再一次畫 -----
  const pending = new Map();      // id → spec
  let live = [];                  // [{ box, handle }]
  let seq = 0;

  function slot(spec) {
    seq += 1;
    const id = `lwc-${seq}`;
    pending.set(id, spec);
    const style = spec.height ? ` style="height:${spec.height}px"` : '';
    return `<div class="chart-box lwc" data-lwc="${id}"${style}></div>`;
  }

  async function mount(root = document) {
    // 已經被 innerHTML 換掉的舊圖要拆，不然 ResizeObserver 與深淺色的監聽都還掛著
    live = live.filter((x) => {
      if (x.box.isConnected) return true;
      x.handle.destroy();
      return false;
    });
    const boxes = [...root.querySelectorAll('[data-lwc]')].filter((b) => pending.has(b.dataset.lwc));
    if (!boxes.length) return;
    let LWC;
    try {
      LWC = await load();
    } catch (err) {
      boxes.forEach((b) => {
        pending.delete(b.dataset.lwc);
        b.innerHTML = `<p class="hint">${esc(err.message)}</p>`;
      });
      return;
    }
    boxes.forEach((b) => {
      const spec = pending.get(b.dataset.lwc);
      pending.delete(b.dataset.lwc);
      if (!b.isConnected) return;
      live.push({ box: b, handle: draw(LWC, b, spec) });
    });
    // 沒被放進畫面的位子（那一段 HTML 最後沒用上）不要一直留著
    pending.forEach((_, id) => { if (!document.querySelector(`[data-lwc="${id}"]`)) pending.delete(id); });
  }

  return { load, draw, slot, mount, theme };
}());
