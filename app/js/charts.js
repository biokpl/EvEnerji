// ECharts sarmalayıcı: tema renkleri CSS değişkenlerinden okunur
const instances = new Set();
let quiet = false;
// Arka plan yenilemesinde grafikler animasyonsuz çizilir (kullanıcı fark etmesin)
export function setQuiet(on) { quiet = on; }

export function colors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return {
    text: v('--text'), muted: v('--muted'), faint: v('--faint'), line: v('--line'), card: v('--card-solid'),
    hi: v('--card-hi'), accent: v('--accent'), accent2: v('--accent2'), ev: v('--ev'), home: v('--home'),
    good: v('--good'), mid: v('--mid'), bad: v('--bad'),
  };
}

// Dokunulan çubuk kendi renginde kalır, diğerleri solar
const secim = (x) => ({ ...x, emphasis: { focus: 'self', blurScope: 'series', itemStyle: { color: 'inherit' } }, blur: { itemStyle: { opacity: 0.26 } } });
// Bilgi kutusu çubukları kapatmasın: grafiğin hemen üstünde, seçilen çubuğun hizasında durur
const ustte = (p, _v, _d, _r, sz) => [Math.max(0, Math.min(sz.viewSize[0] - sz.contentSize[0], p[0] - sz.contentSize[0] / 2)), 4 - sz.contentSize[1]];

export function mount(el, option) {
  if (!el || typeof echarts === 'undefined') return null;
  const ch = echarts.init(el, null, { renderer: 'canvas' });
  const c = colors();
  ch.setOption({
    textStyle: { fontFamily: 'Manrope, system-ui, sans-serif', color: c.text },
    animationDuration: 800, animationEasing: 'cubicOut',
    ...option,
    series: option.series.map((x) => (x.type === 'bar' ? secim(x) : x)),
    // Grafiğin kendi tooltip ayarı tema kutusunu ezmesin: ikisi birleşir (confine: kutu ekrandan taşmaz)
    tooltip: {
      backgroundColor: c.card, borderColor: c.line, borderWidth: 1, padding: [8, 12], confine: true,
      textStyle: { color: c.text, fontSize: 12 }, extraCssText: 'border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);',
      ...(option.series.some((x) => x.type === 'bar') ? { confine: false, position: ustte, transitionDuration: 0.15 } : {}),
      ...option.tooltip,
    },
    ...(quiet ? { animation: false } : {}),
  });
  // Eksen kutusu diğer çubukları kendiliğinden soldurmaz (notBlur): seçim değişince vurguyu biz göndeririz
  const bar = option.series.flatMap((x, i) => (x.type === 'bar' ? [i] : []));
  if (bar.length) {
    let sec = null;
    const vurgu = (type, i) => setTimeout(() => { if (!ch.isDisposed()) ch.dispatchAction({ type, seriesIndex: bar, ...(i != null ? { dataIndex: i } : {}) }); });
    ch.on('updateAxisPointer', (e) => {
      const i = e.axesInfo?.length ? e.dataIndex ?? e.axesInfo[0].value : null;
      if (i === sec) return;
      sec = i; vurgu('downplay'); if (i != null) vurgu('highlight', i);
    });
    ch.on('hideTip', () => { sec = null; vurgu('downplay'); });
  }
  instances.add(ch);
  return ch;
}

// Sayfa yeniden çizilirken eski grafikleri temizler; açık alt paneldeki (cihaz detayı) grafiklere dokunmaz
export function disposeAll() {
  instances.forEach((ch) => {
    const dom = ch.getDom();
    if (dom?.isConnected && dom.closest('.sheet')) return;
    ch.dispose();
    instances.delete(ch);
  });
}

let rt;
window.addEventListener('resize', () => {
  clearTimeout(rt);
  rt = setTimeout(() => instances.forEach((ch) => ch.resize()), 120);
});

export function axisStyle(c) {
  return {
    axisLine: { lineStyle: { color: c.line } },
    axisTick: { show: false },
    axisLabel: { color: c.muted, fontSize: 11, fontWeight: 600 },
    splitLine: { lineStyle: { color: c.line } },
  };
}

// Dokunulan çubuktan bilgi kutusuna ince çizgi. z: 1 şart: ECharts varsayılanı (50) çubuğun üstüne çizer
export const cubukVurgu = (c) => ({ type: 'line', z: 1, lineStyle: { color: c.faint, width: 1, type: 'solid' } });

// İki serili (Togg + ev) yığılı çubuk: 2 px boşluk, üstte 4 px yuvarlak uç
export function stackedBars(c, cats, ev, home, { evName = 'Togg', homeName = 'Ev (diğer)', tip } = {}) {
  const ax = axisStyle(c);
  return {
    grid: { left: 38, right: 6, top: 14, bottom: 24 },
    tooltip: { trigger: 'axis', axisPointer: cubukVurgu(c), formatter: tip },
    xAxis: { type: 'category', data: cats, ...ax, axisLabel: { ...ax.axisLabel, hideOverlap: true } },
    yAxis: { type: 'value', ...ax, axisLine: { show: false }, splitNumber: 4 },
    series: [
      { name: homeName, type: 'bar', stack: 's', data: home, barMaxWidth: 22,
        itemStyle: { color: c.home, borderColor: c.card, borderWidth: 1 } },
      { name: evName, type: 'bar', stack: 's', data: ev, barMaxWidth: 22,
        itemStyle: { color: c.ev, borderRadius: [4, 4, 0, 0], borderColor: c.card, borderWidth: 1 } },
    ],
  };
}
