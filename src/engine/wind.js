/** Wind performance model based on a binned power curve. See docs/METHODOLOGY.md. */
import { median, ratio } from './stats.js';
import { removeStuck, findOutages, findUnderperformance, findGaps } from './findings.js';

const BIN = 0.5; // m/s

export function analyseWind(input, config) {
  const raw = [];
  const warnings = [];
  const hours = input.step / 3600000;

  const seen = new Set();
  const devices = input.devices.map((dev) => {
    const ranged = dev.wind.map((v) => (v < 0 || v > 60 ? NaN : v));
    const s = removeStuck(ranged, input.step, 0.5);
    for (const [a, b] of s.ranges) {
      const key = `${a}-${b}`;
      if (seen.has(key)) continue; // a shared mast is reported once
      seen.add(key);
      raw.push({ type: 'stuck_sensor', device: null, start: a, end: b, hours: (b - a + 1) * hours, lostKwh: 0 });
    }
    return { ...dev, wind: s.series };
  });
  const ds = { ...input, devices };
  const { n, perDay, dayCount } = ds;
  const nd = devices.length;
  const caps = devices.map((d) => config.devices[d.name]);

  const usable = (d, i) => Number.isFinite(devices[d].wind[i]) && Number.isFinite(devices[d].power[i]);
  const inRange = (v) => v >= config.cutIn + 0.5 && v < config.cutOut;
  const offline = (d, i) => (usable(d, i) && inRange(devices[d].wind[i]) ? devices[d].power[i] <= 0.005 * caps[d].acKw : null);

  // Reference curve: median output (as a share of rated power) in each wind bin.
  const bins = Array.from({ length: Math.ceil(config.cutOut / BIN) + 1 }, () => []);
  for (let d = 0; d < nd; d++) {
    for (let i = 0; i < n; i++) {
      if (!usable(d, i) || offline(d, i)) continue;
      const b = Math.round(devices[d].wind[i] / BIN);
      if (b < bins.length) bins[b].push(Math.max(0, devices[d].power[i]) / caps[d].acKw);
    }
  }
  const curve = [];
  bins.forEach((v, b) => { if (v.length >= 3) curve.push({ wind: b * BIN, share: median(v), count: v.length }); });
  if (curve.length < 5) throw new Error('Not enough wind data to build a power curve. Load a longer period.');

  const shareAt = (v) => {
    if (v < curve[0].wind || v >= config.cutOut) return 0;
    for (let j = 1; j < curve.length; j++) {
      if (v <= curve[j].wind) {
        const a = curve[j - 1];
        const b = curve[j];
        return a.share + ((v - a.wind) / (b.wind - a.wind)) * (b.share - a.share);
      }
    }
    return curve[curve.length - 1].share;
  };
  const expected = (d, i) => shareAt(devices[d].wind[i]) * caps[d].acKw * hours;

  const table = () => Array.from({ length: nd }, () => new Float64Array(dayCount));
  const energy = table();
  const paired = table();
  const exp = table();
  const runE = table();
  const runExp = table();
  const assessed = table();
  const down = table();
  const lostDown = table();
  const windSum = new Float64Array(dayCount);
  const windN = new Float64Array(dayCount);

  for (let i = 0; i < n; i++) {
    const day = Math.floor(i / perDay);
    for (let d = 0; d < nd; d++) {
      const v = devices[d].wind[i];
      if (Number.isFinite(v)) { windSum[day] += v; windN[day]++; }
      const p = Math.max(0, devices[d].power[i]);
      if (!Number.isFinite(p)) continue;
      energy[d][day] += p * hours;
      if (!Number.isFinite(v)) continue;
      const x = expected(d, i);
      paired[d][day] += p * hours;
      exp[d][day] += x;
      const off = offline(d, i);
      if (off !== null) assessed[d][day]++;
      if (off) { down[d][day]++; lostDown[d][day] += x; } else { runE[d][day] += p * hours; runExp[d][day] += x; }
    }
  }

  // Calm days say little about a turbine, so they are not assessed.
  const windy = (d, x, t) => t[d][x] >= 0.03 * caps[d].acKw * 24;
  const vsPeers = (e, r) => {
    const rows = e.map((_, d) => Array.from({ length: dayCount }, (_, x) => (windy(d, x, r) ? e[d][x] / r[d][x] : null)));
    const mid = Array.from({ length: dayCount }, (_, x) => {
      const v = rows.map((q) => q[x]).filter((q) => q !== null);
      return v.length >= 3 ? median(v) : null;
    });
    return rows.map((q) => q.map((v, x) => (v === null || !mid[x] ? null : v / mid[x] - 1)));
  };
  const deviation = vsPeers(runE, runExp);
  const heat = vsPeers(paired, exp);
  if (nd < 3) warnings.push('Peer comparison needs at least three devices.');

  raw.push(
    ...findOutages(ds, offline, expected),
    ...findUnderperformance(ds, deviation, energy, config.underperformanceLimit),
    ...findGaps(ds, () => true),
  );

  const sum = (t) => t.reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
  const add = (a) => a.reduce((s, v) => s + v, 0);
  const col = (t, x) => t.reduce((s, r) => s + r[x], 0);
  const total = sum(energy);
  const E = sum(paired);
  const X = sum(exp);
  const downLoss = sum(lostDown);
  const under = raw.filter((f) => f.type === 'underperformance').reduce((s, f) => s + f.lostKwh, 0);
  const ac = caps.reduce((s, c) => s + c.acKw, 0);

  let got = 0;
  for (let i = ds.first; i <= ds.last; i++) for (let d = 0; d < nd; d++) if (usable(d, i)) got++;
  const samples = ds.last - ds.first + 1;

  return {
    dataset: ds,
    raw,
    warnings,
    totalKwh: total,
    losses: [
      { key: 'reference', label: 'Expected from the wind', kwh: X, kind: 'total' },
      { key: 'downtime', label: 'Downtime', kwh: -downLoss, kind: 'loss', recoverable: true },
      { key: 'underperformance', label: 'Weak turbines', kwh: -under, kind: 'loss', recoverable: true },
      { key: 'other', label: 'Other differences', kwh: E - (X - downLoss - under), kind: 'loss' },
      { key: 'measured', label: 'Energy delivered', kwh: E, kind: 'total' },
    ],
    summary: {
      energyKwh: total,
      performance: ratio(E, X),
      performanceCorrected: null,
      capacityFactor: ratio(total, ac * samples * hours),
      specificYield: ratio(total, ac),
      resource: ratio(add(windSum), add(windN)),
      availability: ratio(sum(assessed) - sum(down), sum(assessed)),
      energyAvailability: ratio(E, E + downLoss),
      dataCompleteness: ratio(got, samples * nd),
      dcKwp: null,
      acKw: ac,
    },
    days: Array.from({ length: dayCount }, (_, x) => ({
      energyKwh: col(energy, x),
      resource: ratio(windSum[x], windN[x]),
      performance: ratio(col(paired, x), col(exp, x)),
      performanceCorrected: null,
      availability: ratio(col(assessed, x) - col(down, x), col(assessed, x)),
    })),
    devices: devices.map((dev, d) => ({
      name: dev.name,
      acKw: caps[d].acKw,
      dcKwp: null,
      energyKwh: add(energy[d]),
      yield: ratio(add(energy[d]), caps[d].acKw),
      performance: ratio(add(paired[d]), add(exp[d])),
      availability: ratio(add(assessed[d]) - add(down[d]), add(assessed[d])),
      vsPeers: heat[d],
    })),
    expected: (d, i) => (Number.isFinite(devices[d].wind[i]) ? expected(d, i) / hours : NaN),
    curve,
  };
}
