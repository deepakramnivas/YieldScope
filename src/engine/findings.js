/** Fault and data-quality detection shared by the solar and wind models. */
import { median, theilSen } from './stats.js';

export const LOSS_TYPES = ['plant_outage', 'outage', 'underperformance', 'soiling'];

/**
 * Remove sensor readings that repeat one exact value for an hour or more.
 * Returns cleaned data plus the index ranges that were removed.
 */
export function removeStuck(series, stepMs, minValue) {
  const out = Float64Array.from(series);
  const need = Math.max(4, Math.ceil(3600000 / stepMs));
  const ranges = [];
  let from = 0;
  for (let i = 1; i <= series.length; i++) {
    if (i < series.length && series[i] === series[from]) continue;
    if (series[from] > minValue && i - from >= need) {
      ranges.push([from, i - 1]);
      out.fill(NaN, from, i);
    }
    from = i;
  }
  return { series: out, ranges };
}

/**
 * Group flagged samples into runs. `state(i)` returns true (flagged), false
 * (healthy, ends the run) or null (not assessable, e.g. night: run continues).
 */
export function runs(from, to, state) {
  const out = [];
  let run = null;
  for (let i = from; i <= to; i++) {
    const s = state(i);
    if (s === null) continue;
    if (s) {
      if (run) { run.end = i; run.count++; } else run = { start: i, end: i, count: 1 };
    } else if (run) { out.push(run); run = null; }
  }
  if (run) out.push(run);
  return out;
}

/**
 * Outages. When at least 80 % of three or more devices stop together it is one
 * plant event, not many device events.
 * `offline(d, i)` -> true / false / null, `lost(d, i)` -> kWh.
 */
export function findOutages(ds, offline, lost) {
  const nd = ds.devices.length;
  const hours = ds.step / 3600000;
  const minCount = Math.max(1, Math.ceil(1 / hours));
  const plantDown = new Uint8Array(ds.n);
  const plantState = (i) => {
    let seen = 0;
    let down = 0;
    for (let d = 0; d < nd; d++) {
      const s = offline(d, i);
      if (s === null) continue;
      seen++;
      if (s) down++;
    }
    return seen < 3 ? null : down / seen >= 0.8;
  };
  const found = [];
  for (const r of runs(ds.first, ds.last, plantState)) {
    // Shorter events stay with the devices, so nothing is dropped silently.
    if (r.count < minCount) continue;
    let kwh = 0;
    for (let i = r.start; i <= r.end; i++) {
      plantDown[i] = 1;
      for (let d = 0; d < nd; d++) if (offline(d, i)) kwh += lost(d, i);
    }
    found.push({ type: 'plant_outage', device: null, start: r.start, end: r.end, hours: r.count * hours, lostKwh: kwh });
  }
  for (let d = 0; d < nd; d++) {
    for (const r of runs(ds.first, ds.last, (i) => (plantDown[i] ? null : offline(d, i)))) {
      if (r.count < minCount) continue;
      let kwh = 0;
      for (let i = r.start; i <= r.end; i++) if (!plantDown[i] && offline(d, i)) kwh += lost(d, i);
      found.push({ type: 'outage', device: ds.devices[d].name, start: r.start, end: r.end, hours: r.count * hours, lostKwh: kwh });
    }
  }
  return found;
}

/**
 * Devices that ran below their peers for three or more assessable days in a row.
 * `deviation[d][day]` is relative to the peer median; null = not assessable.
 */
export function findUnderperformance(ds, deviation, energy, limit) {
  const found = [];
  deviation.forEach((row, d) => {
    for (const r of runs(0, ds.dayCount - 1, (k) => (row[k] === null ? null : row[k] <= -limit))) {
      if (r.count < 3) continue;
      let kwh = 0;
      const devs = [];
      for (let k = r.start; k <= r.end; k++) {
        if (row[k] === null) continue;
        devs.push(row[k]);
        kwh += energy[d][k] * (1 / Math.max(0.2, 1 + row[k]) - 1);
      }
      found.push({
        type: 'underperformance', device: ds.devices[d].name,
        start: r.start * ds.perDay, end: (r.end + 1) * ds.perDay - 1,
        days: r.count, deviation: median(devs), lostKwh: kwh,
      });
    }
  });
  return found;
}

/**
 * Soiling: a steady decline of the healthy performance level, split wherever
 * the level recovers by 2 % or more (rain or cleaning).
 */
export function findSoiling(ds, level, energy) {
  const pts = level.map((v, k) => ({ k, v })).filter((p) => Number.isFinite(p.v));
  const segments = [];
  let from = 0;
  for (let i = 3; i <= pts.length - 3; i++) {
    const before = median(pts.slice(i - 3, i).map((p) => p.v));
    const after = median(pts.slice(i, i + 3).map((p) => p.v));
    const jump = pts[i].v / pts[i - 1].v - 1;
    if (after / before - 1 >= 0.02 && jump >= 0.015) { segments.push(pts.slice(from, i)); from = i; }
  }
  segments.push(pts.slice(from));

  const found = [];
  for (const seg of segments) {
    if (seg.length < 7) continue;
    const { slope, intercept } = theilSen(seg.map((p) => p.k), seg.map((p) => p.v));
    const a = seg[0].k;
    const b = seg[seg.length - 1].k;
    const v0 = intercept + slope * a;
    const rate = slope / v0;
    if (rate > -0.001 || rate * (b - a) > -0.02) continue;
    let kwh = 0;
    for (const p of seg) kwh += energy[p.k] * (v0 / (intercept + slope * p.k) - 1);
    found.push({
      type: 'soiling', device: null, start: a * ds.perDay, end: (b + 1) * ds.perDay - 1,
      days: seg.length, ratePerDay: rate, lostKwh: kwh,
    });
  }
  return found;
}

/** Periods of an hour or more with no data, for the plant or one device. */
export function findGaps(ds, expected) {
  const need = Math.ceil(3600000 / ds.step);
  const hours = ds.step / 3600000;
  const missing = (d, i) => !Number.isFinite(ds.devices[d].power[i]);
  const all = (i) => ds.devices.every((_, d) => missing(d, i));
  const found = [];
  const add = (device, r) => {
    if (r.count >= need) found.push({ type: 'data_gap', device, start: r.start, end: r.end, hours: r.count * hours, lostKwh: 0 });
  };
  for (const r of runs(ds.first, ds.last, (i) => (expected(i) ? all(i) : null))) add(null, r);
  ds.devices.forEach((dev, d) => {
    for (const r of runs(ds.first, ds.last, (i) => (!expected(i) || all(i) ? null : missing(d, i)))) add(dev.name, r);
  });
  return found;
}

const pct = (v, digits = 1) => `${Math.abs(v * 100).toFixed(digits)}%`;

const TEXT = {
  plant_outage: (f) => ['Whole plant stopped', `No output for ${f.hours.toFixed(1)} productive hours.`,
    'Check the grid breaker, protection relay log and utility outage notices.'],
  outage: (f) => ['Device stopped', `No output for ${f.hours.toFixed(1)} productive hours while other devices ran.`,
    'Read the fault code, then check the AC breaker, DC isolators and communications.'],
  underperformance: (f, wind) => ['Below its peers', `Ran ${pct(f.deviation)} under the peer median for ${f.days} days.`,
    wind ? 'Check pitch and yaw alignment, blade condition and any active power limit.'
      : 'Check for open strings, blown fuses, shading and tracker position.'],
  soiling: (f) => ['Steady decline, likely soiling', `Performance fell ${pct(f.ratePerDay, 2)} per day over ${f.days} days.`,
    'Inspect the modules and compare the lost revenue with the cost of cleaning.'],
  stuck_sensor: (f, wind) => ['Sensor reading frozen', `${wind ? 'Wind speed' : 'Irradiance'} repeated one value for ${f.hours.toFixed(1)} hours. Those samples were left out.`,
    'Check the sensor, its cable and the logger channel.'],
  data_gap: (f) => ['No data received', `${f.hours.toFixed(1)} productive hours are missing.`,
    'Check the logger, network link and device communications.'],
};

/** Add text, severity and time to raw findings, largest loss first. */
export function finishFindings(ds, raw, totalKwh, tariff) {
  const time = (i) => new Date(ds.start + i * ds.step).toISOString().slice(0, 16).replace('T', ' ');
  return raw
    .map((f) => {
      const [title, detail, action] = TEXT[f.type](f, ds.type === 'wind');
      const share = totalKwh > 0 ? f.lostKwh / totalKwh : 0;
      const severity = f.type === 'plant_outage' || share >= 0.01 ? 'critical' : LOSS_TYPES.includes(f.type) ? 'warning' : 'info';
      return {
        ...f, title, detail, action, severity,
        startTime: time(f.start), endTime: time(f.end + 1),
        startDay: Math.floor(f.start / ds.perDay), endDay: Math.floor(f.end / ds.perDay),
        lostRevenue: f.lostKwh * tariff,
      };
    })
    .sort((a, b) => b.lostKwh - a.lostKwh || a.start - b.start)
    .map((f, i) => ({ id: i + 1, ...f }));
}
