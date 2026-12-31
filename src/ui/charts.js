/** Charts drawn with plain SVG and canvas. No chart library. */
import { num, pct, energy, power, shortDate, longDate, clock } from './format.js';

const NS = 'http://www.w3.org/2000/svg';
const token = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function svg(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (k === 'text') node.textContent = v; else node.setAttribute(k, v);
  parent?.append(node);
  return node;
}

function frame(box, height, label) {
  box.replaceChildren();
  const width = Math.max(280, box.clientWidth);
  const root = svg('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label });
  box.append(root);
  return { root, width, height };
}

/* Tooltip: rows are [label, value]. Text only, so file contents cannot inject HTML. */
const tip = document.createElement('div');
tip.className = 'tooltip';
tip.hidden = true;
document.body.append(tip);
export function showTip(event, title, rows) {
  tip.replaceChildren();
  const h = document.createElement('strong');
  h.textContent = title;
  tip.append(h);
  for (const [label, value] of rows) {
    const p = document.createElement('div');
    const a = document.createElement('span');
    const b = document.createElement('b');
    a.textContent = label;
    b.textContent = value;
    p.append(a, b);
    tip.append(p);
  }
  tip.hidden = false;
  const { width, height } = tip.getBoundingClientRect();
  const x = event.clientX + 14 + width > innerWidth ? event.clientX - width - 14 : event.clientX + 14;
  const y = Math.min(event.clientY + 14, innerHeight - height - 8);
  tip.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
}
export const hideTip = () => { tip.hidden = true; };

/** Round tick values covering [min, max]. */
function ticks(min, max, count = 4) {
  const span = max - min || 1;
  const rawStep = span / count;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rawStep);
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(+v.toPrecision(12));
  return out;
}

function linePath(values, x, y) {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) { pen = false; return; }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}

const every = (count, width, minGap) => Math.max(1, Math.ceil(count / Math.max(1, Math.floor(width / minGap))));

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * The plant map: one column per day, one row per time of day, darker = more power.
 * Findings are drawn below it on the same date axis.
 */
export function plantMap(box, result, state, on) {
  const { dataset: ds, days, findings, config } = result;
  box.replaceChildren();
  const picked = ds.devices.map((d, i) => i).filter((i) => !state.device || ds.devices[i].name === state.device);
  const share = new Float64Array(ds.n).fill(NaN);
  let lo = ds.perDay;
  let hi = 0;
  for (let i = 0; i < ds.n; i++) {
    let p = 0;
    let c = 0;
    for (const d of picked) {
      const v = ds.devices[d].power[i];
      if (Number.isFinite(v)) { p += Math.max(0, v); c += config.devices[ds.devices[d].name].acKw; }
    }
    if (c) share[i] = p / c;
    if (share[i] > 0.01) { lo = Math.min(lo, i % ds.perDay); hi = Math.max(hi, i % ds.perDay); }
  }
  if (hi <= lo) { lo = 0; hi = ds.perDay - 1; }
  const perHour = 3600000 / ds.step;
  lo = Math.floor(Math.floor(lo / perHour) * perHour);
  hi = Math.min(ds.perDay, Math.ceil((hi + 1) / perHour) * perHour);
  const slots = hi - lo;

  const width = Math.max(280, box.clientWidth);
  const left = width < 560 ? 52 : 74;
  const plotW = width - left;
  const mapH = width < 560 ? 200 : 280;
  const lanes = findings.slice(0, 8);
  const laneH = 20;
  const axisH = 26;
  const height = mapH + axisH + lanes.length * laneH + 4;

  const wrap = document.createElement('div');
  wrap.className = 'map';
  wrap.style.height = `${height}px`;
  box.append(wrap);

  const image = document.createElement('canvas');
  image.width = ds.dayCount;
  image.height = slots;
  const ctx = image.getContext('2d');
  const pixels = ctx.createImageData(ds.dayCount, slots);
  const ramp = [0, 1, 2, 3, 4, 5].map((i) => hexToRgb(token(`--ramp-${i}`)));
  const none = hexToRgb(token('--no-data'));
  for (let x = 0; x < ds.dayCount; x++) {
    for (let s = 0; s < slots; s++) {
      const i = x * ds.perDay + lo + s;
      const v = share[i];
      let rgb = none;
      if (Number.isFinite(v)) {
        const f = Math.min(1, v) * (ramp.length - 1);
        const a = Math.min(ramp.length - 2, Math.floor(f));
        rgb = ramp[a].map((q, j) => q + (ramp[a + 1][j] - q) * (f - a));
      }
      pixels.data.set([...rgb, 255], (s * ds.dayCount + x) * 4);
    }
  }
  ctx.putImageData(pixels, 0, 0);
  image.className = 'map-image';
  Object.assign(image.style, { left: `${left}px`, width: `${plotW}px`, height: `${mapH}px` });
  wrap.append(image);

  const root = svg('svg', { width, height, role: 'img', 'aria-label': `Power by day and time of day for ${state.device ?? 'the whole plant'}, with ${findings.length} findings marked by date` });
  wrap.append(root);
  const dayW = plotW / ds.dayCount;
  const hourStep = slots / perHour > 14 ? 6 : 3;
  for (let h = Math.ceil(lo / perHour / hourStep) * hourStep; h * perHour <= hi; h += hourStep) {
    const y = ((h * perHour - lo) / slots) * mapH;
    svg('text', { x: left - 10, y: Math.min(mapH - 2, Math.max(10, y + 4)), 'text-anchor': 'end', class: 'tick', text: clock(h) }, root);
  }
  const skip = every(ds.dayCount, plotW, 58);
  days.forEach((d, x) => {
    if (x % skip === 0) svg('text', { x: left + (x + 0.5) * dayW, y: mapH + 17, 'text-anchor': 'middle', class: 'tick', text: shortDate(d.date) }, root);
  });
  svg('rect', { x: left + state.day * dayW + 1, y: 1, width: Math.max(2, dayW - 2), height: mapH - 2, class: 'day-frame' }, root);

  const hit = svg('rect', { x: left, y: 0, width: plotW, height: mapH, fill: 'transparent', class: 'clickable' }, root);
  const locate = (e) => {
    const r = root.getBoundingClientRect();
    const x = Math.min(ds.dayCount - 1, Math.max(0, Math.floor((e.clientX - r.left - left) / dayW)));
    const s = Math.min(slots - 1, Math.max(0, Math.floor(((e.clientY - r.top) / mapH) * slots)));
    return { x, slot: lo + s };
  };
  hit.addEventListener('pointermove', (e) => {
    const { x, slot } = locate(e);
    const v = share[x * ds.perDay + slot];
    showTip(e, `${longDate(days[x].date)}, ${clock(slot / perHour)}`, [['Power', Number.isFinite(v) ? `${pct(v, 0)} of rating` : 'No data']]);
  });
  hit.addEventListener('pointerleave', hideTip);
  hit.addEventListener('click', (e) => on.day(locate(e).x));

  lanes.forEach((f, row) => {
    const y = mapH + axisH + row * laneH;
    const g = svg('g', { class: `lane ${f.severity}${state.finding === f.id ? ' active' : ''}` }, root);
    svg('text', { x: left - 10, y: y + 13, 'text-anchor': 'end', class: 'tick', text: shorten(f.device ?? 'Plant', width < 560 ? 7 : 10) }, g);
    svg('line', { x1: left, x2: width, y1: y + 9, y2: y + 9, class: 'grid' }, g);
    const x0 = left + (f.start / ds.n) * plotW;
    const w = Math.max(8, ((f.end + 1 - f.start) / ds.n) * plotW);
    svg('rect', { x: Math.min(x0, width - w), y: y + 4, width: w, height: 10, rx: 3, class: 'lane-bar' }, g);
    svg('rect', { x: 0, y, width, height: laneH, fill: 'transparent', class: 'clickable' }, g);
    g.addEventListener('pointermove', (e) => showTip(e, f.title, [['Where', f.device ?? 'Whole plant'], ['From', f.startTime], ['To', f.endTime], ['Lost', f.lostKwh ? energy(f.lostKwh) : 'Not counted']]));
    g.addEventListener('pointerleave', hideTip);
    g.addEventListener('click', () => on.finding(f));
  });
}
const shorten = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One day: measured against expected power, with the resource in a strip below. */
export function dayChart(box, result, state) {
  const { dataset: ds, type } = result;
  const picked = ds.devices.map((d, i) => i).filter((i) => !state.device || ds.devices[i].name === state.device);
  const from = state.day * ds.perDay;
  const measured = [];
  const expected = [];
  const resource = [];
  for (let s = 0; s < ds.perDay; s++) {
    const i = from + s;
    let m = 0; let e = 0; let nm = 0; let ne = 0; let w = 0; let nw = 0;
    for (const d of picked) {
      const p = ds.devices[d].power[i];
      const x = result.expected(d, i);
      if (Number.isFinite(p)) { m += p; nm++; }
      if (Number.isFinite(x)) { e += x; ne++; }
      const v = ds.devices[d].wind?.[i];
      if (Number.isFinite(v)) { w += v; nw++; }
    }
    measured.push(nm ? m : null);
    expected.push(ne ? e : null);
    resource.push(type === 'wind' ? (nw ? w / nw : null) : ds.irradiance[i]);
  }
  const { root, width, height } = frame(box, 330, 'Measured and expected power through the day');
  const left = 52;
  const top = 10;
  const mainH = 205;
  const stripTop = top + mainH + 34;
  const stripH = 48;
  const plotW = width - left - 10;
  const x = (s) => left + ((s + 0.5) / ds.perDay) * plotW;
  const max = Math.max(1, ...measured.map((v) => v ?? 0), ...expected.map((v) => v ?? 0));
  const yTicks = ticks(0, max * 1.05);
  const y = (v) => top + mainH - (v / (max * 1.05)) * mainH;
  for (const t of yTicks) {
    svg('line', { x1: left, x2: width - 10, y1: y(t), y2: y(t), class: 'grid' }, root);
    svg('text', { x: left - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'tick', text: num(t) }, root);
  }
  const base = `L${x(ds.perDay - 1)} ${y(0)}L${x(0)} ${y(0)}Z`;
  svg('path', { d: linePath(measured.map((v) => v ?? 0), x, y) + base, class: 'area' }, root);
  svg('path', { d: linePath(expected, x, y), class: 'line expected' }, root);
  svg('path', { d: linePath(measured, x, y), class: 'line s1' }, root);

  const rMax = Math.max(1, ...resource.map((v) => (Number.isFinite(v) ? v : 0)));
  const ry = (v) => stripTop + stripH - (v / rMax) * stripH;
  const unit = type === 'wind' ? 'm/s' : 'W/m²';
  svg('text', { x: left, y: stripTop - 8, class: 'tick', text: `${type === 'wind' ? 'Wind speed' : 'Irradiance'}, ${unit}` }, root);
  svg('line', { x1: left, x2: width - 10, y1: stripTop + stripH, y2: stripTop + stripH, class: 'grid' }, root);
  svg('text', { x: left - 8, y: stripTop + 8, 'text-anchor': 'end', class: 'tick', text: num(rMax) }, root);
  svg('path', { d: linePath(resource, x, ry), class: 'line s2' }, root);
  for (let h = 0; h <= 24; h += 6) {
    svg('text', { x: left + (h / 24) * plotW, y: height - 6, 'text-anchor': h === 24 ? 'end' : 'middle', class: 'tick', text: clock(h) }, root);
  }

  const cross = svg('line', { y1: top, y2: stripTop + stripH, class: 'cross', visibility: 'hidden' }, root);
  const hit = svg('rect', { x: left, y: 0, width: plotW, height: stripTop + stripH, fill: 'transparent' }, root);
  hit.addEventListener('pointermove', (e) => {
    const s = Math.min(ds.perDay - 1, Math.max(0, Math.floor(((e.clientX - root.getBoundingClientRect().left - left) / plotW) * ds.perDay)));
    cross.setAttribute('x1', x(s));
    cross.setAttribute('x2', x(s));
    cross.setAttribute('visibility', 'visible');
    const show = (v, f) => (v === null || !Number.isFinite(v) ? 'No data' : f(v));
    showTip(e, clock((s * 24) / ds.perDay), [
      ['Measured', show(measured[s], power)], ['Expected', show(expected[s], power)],
      [type === 'wind' ? 'Wind' : 'Irradiance', show(resource[s], (v) => `${num(v, type === 'wind' ? 1 : 0)} ${unit}`)],
    ]);
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
}

/** Losses as horizontal bars. Detected problems are highlighted. */
export function lossChart(box, result) {
  const reference = result.losses.find((l) => l.key === 'reference').kwh;
  const items = result.losses.filter((l) => l.kind === 'loss' && Math.abs(l.kwh) > reference * 1e-5).sort((a, b) => a.kwh - b.kwh);
  const { root, width } = frame(box, items.length * 40 + 8, 'Energy losses by cause');
  const labelW = Math.min(180, width * 0.46);
  const valueW = 66;
  const min = Math.min(0, ...items.map((l) => l.kwh));
  const max = Math.max(0, ...items.map((l) => l.kwh));
  const plotW = width - labelW - valueW;
  const scale = plotW / (max - min || 1);
  // Losses grow to the right; a gain grows to the left of the zero line.
  const zero = labelW + max * scale;
  items.forEach((l, i) => {
    const y = i * 40 + 6;
    const w = Math.max(2, Math.abs(l.kwh) * scale);
    const g = svg('g', {}, root);
    svg('text', { x: 0, y: y + 18, class: 'label', text: l.label }, g);
    svg('path', { d: bar(l.kwh < 0 ? zero : zero - w, y + 4, w, 20, l.kwh < 0), class: l.recoverable ? 'fill-1' : 'fill-muted' }, g);
    svg('text', { x: l.kwh < 0 ? zero + w + 8 : zero + 8, y: y + 18, class: 'label strong', text: `${l.kwh > 0 ? '+' : ''}${pct(Math.abs(l.kwh) / reference)}` }, g);
    svg('rect', { x: 0, y: y - 6, width, height: 40, fill: 'transparent' }, g);
    g.addEventListener('pointermove', (e) => showTip(e, l.label, [[l.kwh < 0 ? 'Lost' : 'Gained', energy(Math.abs(l.kwh))], ['Share of available energy', pct(Math.abs(l.kwh) / reference, 2)]]));
    g.addEventListener('pointerleave', hideTip);
  });
}
/** Bar with a rounded data end and a square baseline. */
function bar(x, y, w, h, right) {
  const r = Math.min(4, w);
  return right
    ? `M${x} ${y}h${w - r}q${r} 0 ${r} ${r}v${h - 2 * r}q0 ${r} ${-r} ${r}h${-(w - r)}Z`
    : `M${x + w} ${y}h${-(w - r)}q${-r} 0 ${-r} ${r}v${h - 2 * r}q0 ${r} ${r} ${r}h${w - r}Z`;
}

/** Daily performance line above daily energy columns. */
export function dailyChart(box, result, state, on) {
  const { days, type } = result;
  const { root, width, height } = frame(box, 320, 'Daily performance and energy');
  const left = 46;
  const plotW = width - left - 6;
  const top = 10;
  const lineH = 170;
  const barTop = top + lineH + 32;
  const barH = 72;
  const x = (i) => left + ((i + 0.5) / days.length) * plotW;
  const values = days.flatMap((d) => [d.performance, d.performanceCorrected]).filter(Number.isFinite);
  const lo = Math.max(0, Math.min(1, ...values) - 0.03);
  const hi = Math.max(...values, lo + 0.1) + 0.03;
  const y = (v) => top + lineH - ((v - lo) / (hi - lo)) * lineH;
  for (const t of ticks(lo, hi)) {
    svg('line', { x1: left, x2: width - 6, y1: y(t), y2: y(t), class: 'grid' }, root);
    svg('text', { x: left - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'tick', text: pct(t, 0) }, root);
  }
  const maxE = Math.max(1, ...days.map((d) => d.energyKwh));
  svg('text', { x: left, y: barTop - 9, class: 'tick', text: `Energy per day, peak ${energy(maxE)}` }, root);
  const slot = plotW / days.length;
  const bw = Math.max(1, Math.min(24, slot - 2));
  days.forEach((d, i) => {
    const h = (d.energyKwh / maxE) * barH;
    const r = Math.min(3, h, bw / 2);
    if (h > 0) svg('path', { d: `M${x(i) - bw / 2} ${barTop + barH}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}Z`, class: i === state.day ? 'fill-ink' : 'fill-muted' }, root);
  });
  if (type === 'solar') svg('path', { d: linePath(days.map((d) => d.performanceCorrected), x, y), class: 'line s2' }, root);
  svg('path', { d: linePath(days.map((d) => d.performance), x, y), class: 'line s1' }, root);
  if (days.length === 1 && days[0].performance) svg('circle', { cx: x(0), cy: y(days[0].performance), r: 4, class: 'fill-1' }, root);
  const skip = every(days.length, plotW, 58);
  days.forEach((d, i) => { if (i % skip === 0) svg('text', { x: x(i), y: height - 6, 'text-anchor': 'middle', class: 'tick', text: shortDate(d.date) }, root); });

  const cross = svg('line', { y1: top, y2: barTop + barH, class: 'cross', visibility: 'hidden' }, root);
  const hit = svg('rect', { x: left, y: 0, width: plotW, height: barTop + barH, fill: 'transparent', class: 'clickable' }, root);
  const at = (e) => Math.min(days.length - 1, Math.max(0, Math.floor((e.clientX - root.getBoundingClientRect().left - left) / slot)));
  hit.addEventListener('pointermove', (e) => {
    const i = at(e);
    const d = days[i];
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    cross.setAttribute('visibility', 'visible');
    showTip(e, longDate(d.date), [
      [type === 'wind' ? 'Performance index' : 'Performance ratio', pct(d.performance)],
      ...(d.performanceCorrected ? [['Temperature corrected', pct(d.performanceCorrected)]] : []),
      ['Energy', energy(d.energyKwh)], ['Availability', pct(d.availability)],
      type === 'wind' ? ['Mean wind', `${num(d.resource, 1)} m/s`] : ['Irradiation', `${num(d.resource, 2)} kWh/m²`],
    ]);
  });
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); hideTip(); });
  hit.addEventListener('click', (e) => on.day(at(e)));
}

/** Wind only: every sample against the reference power curve. */
export function curveChart(box, result, state) {
  const { dataset: ds, curve, config } = result;
  const { root, width, height } = frame(box, 320, 'Power against wind speed with the reference curve');
  const left = 46;
  const top = 10;
  const plotW = width - left - 8;
  const plotH = height - top - 40;
  const maxV = Math.min(config.cutOut, Math.ceil(curve[curve.length - 1].wind + 1));
  const x = (v) => left + (v / maxV) * plotW;
  const y = (s) => top + plotH - (s / 1.1) * plotH;
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    svg('line', { x1: left, x2: width - 8, y1: y(t), y2: y(t), class: 'grid' }, root);
    svg('text', { x: left - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'tick', text: pct(t, 0) }, root);
  }
  for (const t of ticks(0, maxV, 5)) svg('text', { x: x(t), y: height - 22, 'text-anchor': 'middle', class: 'tick', text: num(t) }, root);
  svg('text', { x: left + plotW / 2, y: height - 4, 'text-anchor': 'middle', class: 'tick', text: 'Wind speed, m/s' }, root);

  const canvas = document.createElement('canvas');
  const dpr = devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.className = 'under';
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const order = ds.devices.map((d, i) => i).sort((a, b) => (ds.devices[a].name === state.device) - (ds.devices[b].name === state.device));
  const stride = Math.max(1, Math.ceil((ds.n * ds.devices.length) / 60000));
  for (const d of order) {
    const chosen = ds.devices[d].name === state.device;
    ctx.fillStyle = token(chosen ? '--series-1' : '--scatter');
    const size = chosen ? 3 : 2;
    const cap = config.devices[ds.devices[d].name].acKw;
    for (let i = 0; i < ds.n; i += chosen ? 1 : stride) {
      const v = ds.devices[d].wind[i];
      const p = ds.devices[d].power[i] / cap;
      if (v <= maxV && Number.isFinite(p)) ctx.fillRect(x(v) - size / 2, y(Math.min(1.1, Math.max(0, p))) - size / 2, size, size);
    }
  }
  box.prepend(canvas);
  svg('path', { d: linePath(curve.map((c) => c.share), (i) => x(curve[i].wind), y), class: 'line ink' }, root);
  const hit = svg('rect', { x: left, y: top, width: plotW, height: plotH, fill: 'transparent' }, root);
  hit.addEventListener('pointermove', (e) => {
    const v = ((e.clientX - root.getBoundingClientRect().left - left) / plotW) * maxV;
    const c = curve.reduce((a, b) => (Math.abs(b.wind - v) < Math.abs(a.wind - v) ? b : a));
    showTip(e, `${num(c.wind, 1)} m/s`, [['Reference output', pct(c.share)], ['Samples', num(c.count)]]);
  });
  hit.addEventListener('pointerleave', hideTip);
}

/** Colour for a deviation from peers: red below, blue above, neutral at zero. */
export function deviationColour(v) {
  if (v === null) return token('--no-data');
  const t = Math.min(1, Math.abs(v) / 0.2);
  return `color-mix(in oklab, ${token(v < 0 ? '--below' : '--above')} ${Math.round(t * 100)}%, ${token('--neutral')})`;
}
