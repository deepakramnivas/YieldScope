/** Solar PV performance model. Formulas are explained in docs/METHODOLOGY.md. */
import { median, ratio } from './stats.js';
import { removeStuck, findOutages, findUnderperformance, findSoiling, findGaps } from './findings.js';

export function analyseSolar(input, config) {
  const raw = [];
  const hours = input.step / 3600000;
  const warnings = [];

  // 1. Clean the irradiance signal before anything depends on it.
  const ranged = input.irradiance.map((g) => (g > 1600 || g < -20 ? NaN : Math.max(0, g)));
  const stuck = removeStuck(ranged, input.step, 50);
  for (const [a, b] of stuck.ranges) {
    raw.push({ type: 'stuck_sensor', device: null, start: a, end: b, hours: (b - a + 1) * hours, lostKwh: 0 });
  }
  const ds = { ...input, irradiance: stuck.series };
  const { n, perDay, dayCount } = ds;
  const G = ds.irradiance;
  const nd = ds.devices.length;
  const caps = ds.devices.map((d) => config.devices[d.name]);
  const minG = config.minIrradiance;

  const factor = new Float64Array(n).fill(1);
  let hasTemp = false;
  if (ds.moduleTemp) {
    for (let i = 0; i < n; i++) {
      const T = ds.moduleTemp[i];
      if (T > -40 && T < 110) { factor[i] = 1 + config.tempCoefficient * (T - 25); hasTemp = true; }
    }
  }
  if (!hasTemp) warnings.push('No module temperature found, so temperature loss is included in "Other system losses".');

  const nominal = (d, i) => caps[d].dcKwp * (G[i] / 1000) * hours; // kWh at reference conditions
  const usable = (d, i) => Number.isFinite(G[i]) && Number.isFinite(ds.devices[d].power[i]);
  const offline = (d, i) => (usable(d, i) && G[i] >= minG ? ds.devices[d].power[i] <= 0.005 * caps[d].acKw : null);
  const clipped = (d, i) => ds.devices[d].power[i] >= 0.985 * caps[d].acKw;

  // 2. The healthy level of each device: median output ratio when running and unclipped.
  const healthy = ds.devices.map((dev, d) => {
    const r = [];
    for (let i = 0; i < n; i++) {
      if (usable(d, i) && G[i] >= 300 && !offline(d, i) && !clipped(d, i)) {
        r.push((dev.power[i] * hours) / (nominal(d, i) * factor[i]));
      }
    }
    return median(r);
  });
  const fleet = median(healthy);
  const k = healthy.map((h) => (Number.isFinite(h) ? h : Number.isFinite(fleet) ? fleet : 0.85));
  const expected = (d, i) => k[d] * nominal(d, i) * factor[i];

  // 3. Accumulate energy.
  const table = () => Array.from({ length: nd }, () => new Float64Array(dayCount));
  const energy = table(); // all measured energy
  const paired = table(); // measured energy with valid irradiance
  const ref = table();
  const refT = table();
  const assessed = table();
  const down = table();
  const lostDown = table();
  const lostClip = table();
  const runE = table();
  const runRef = table();
  const runN = table();
  const irradiation = new Float64Array(dayCount);

  for (let i = 0; i < n; i++) {
    const day = Math.floor(i / perDay);
    if (Number.isFinite(G[i])) irradiation[day] += (G[i] / 1000) * hours;
    for (let d = 0; d < nd; d++) {
      const p = Math.max(0, ds.devices[d].power[i]);
      if (!Number.isFinite(p)) continue;
      const e = p * hours;
      energy[d][day] += e;
      if (!Number.isFinite(G[i])) continue;
      const r = nominal(d, i);
      paired[d][day] += e;
      ref[d][day] += r;
      refT[d][day] += r * factor[i];
      const off = offline(d, i);
      if (off === null) continue;
      assessed[d][day]++;
      if (off) { down[d][day]++; lostDown[d][day] += expected(d, i); continue; }
      if (clipped(d, i)) { lostClip[d][day] += Math.max(0, expected(d, i) - e); continue; }
      if (G[i] >= 200) { runE[d][day] += e; runRef[d][day] += r * factor[i]; runN[d][day]++; }
    }
  }

  // 4. Compare devices with their peers, day by day.
  const minSamples = Math.ceil(1 / hours);
  const running = energy.map((_, d) => Array.from({ length: dayCount }, (_, x) => (runN[d][x] >= minSamples ? ratio(runE[d][x], runRef[d][x]) : null)));
  const output = energy.map((_, d) => Array.from({ length: dayCount }, (_, x) => ratio(paired[d][x], refT[d][x])));
  const vsPeers = (rows) => {
    const mid = Array.from({ length: dayCount }, (_, x) => {
      const v = rows.map((r) => r[x]).filter((q) => q !== null);
      return v.length >= 3 ? median(v) : null;
    });
    return rows.map((r) => r.map((v, x) => (v === null || !mid[x] ? null : v / mid[x] - 1)));
  };
  const deviation = vsPeers(running);
  const heat = vsPeers(output);
  if (nd < 3) warnings.push('Peer comparison needs at least three devices.');

  // 5. Findings.
  const dayEnergy = Array.from({ length: dayCount }, (_, x) => energy.reduce((s, e) => s + e[x], 0));
  const level = Array.from({ length: dayCount }, (_, x) => median(running.map((r) => (r[x] === null ? NaN : r[x]))));
  const daylight = daylightSlots(G, perDay, minG);
  raw.push(
    ...findOutages(ds, offline, expected),
    ...findUnderperformance(ds, deviation, energy, config.underperformanceLimit),
    ...findSoiling(ds, level, dayEnergy),
    ...findGaps(ds, (i) => daylight[i % perDay]),
  );

  const sum = (t) => t.reduce((s, r) => s + r.reduce((a, b) => a + b, 0), 0);
  const total = sum(energy);
  const lossOf = (type) => raw.filter((f) => f.type === type).reduce((s, f) => s + f.lostKwh, 0);
  const E = sum(paired);
  const R = sum(ref);
  const RT = sum(refT);
  const downLoss = sum(lostDown);
  const clipLoss = sum(lostClip);
  const under = lossOf('underperformance');
  const soiling = lossOf('soiling');
  const losses = [
    { key: 'reference', label: 'Energy in the sunlight', kwh: R, kind: 'total' },
    ...(hasTemp ? [{ key: 'temperature', label: 'Module temperature', kwh: RT - R, kind: 'loss' }] : []),
    { key: 'downtime', label: 'Downtime', kwh: -downLoss, kind: 'loss', recoverable: true },
    { key: 'underperformance', label: 'Weak devices', kwh: -under, kind: 'loss', recoverable: true },
    { key: 'soiling', label: 'Soiling trend', kwh: -soiling, kind: 'loss', recoverable: true },
    { key: 'clipping', label: 'Inverter clipping', kwh: -clipLoss, kind: 'loss' },
    { key: 'other', label: 'Other system losses', kwh: E - (RT - downLoss - under - soiling - clipLoss), kind: 'loss' },
    { key: 'measured', label: 'Energy delivered', kwh: E, kind: 'total' },
  ];

  let slots = 0;
  let got = 0;
  for (let i = ds.first; i <= ds.last; i++) {
    if (!daylight[i % perDay]) continue;
    for (let d = 0; d < nd; d++) { slots++; if (usable(d, i)) got++; }
  }

  const dc = caps.reduce((s, c) => s + c.dcKwp, 0);
  const ac = caps.reduce((s, c) => s + c.acKw, 0);
  const col = (t, x) => t.reduce((s, r) => s + r[x], 0);
  const add = (a) => a.reduce((s, v) => s + v, 0);
  const periodHours = (ds.last - ds.first + 1) * hours;

  return {
    dataset: ds,
    raw,
    warnings,
    losses,
    totalKwh: total,
    summary: {
      energyKwh: total,
      performance: ratio(E, R),
      performanceCorrected: hasTemp ? ratio(E, RT) : null,
      capacityFactor: ratio(total, ac * periodHours),
      specificYield: ratio(total, dc),
      resource: add(irradiation),
      availability: ratio(sum(assessed) - sum(down), sum(assessed)),
      energyAvailability: ratio(E, E + downLoss),
      dataCompleteness: ratio(got, slots),
      dcKwp: dc,
      acKw: ac,
    },
    days: dayEnergy.map((e, x) => ({
      energyKwh: e,
      resource: irradiation[x],
      performance: ratio(col(paired, x), col(ref, x)),
      performanceCorrected: hasTemp ? ratio(col(paired, x), col(refT, x)) : null,
      availability: ratio(col(assessed, x) - col(down, x), col(assessed, x)),
    })),
    devices: ds.devices.map((dev, d) => ({
      name: dev.name,
      ...caps[d],
      energyKwh: add(energy[d]),
      yield: ratio(add(energy[d]), caps[d].dcKwp),
      performance: ratio(add(paired[d]), add(ref[d])),
      availability: ratio(add(assessed[d]) - add(down[d]), add(assessed[d])),
      vsPeers: heat[d],
    })),
    expected: (d, i) => (Number.isFinite(G[i]) ? Math.min(caps[d].acKw, expected(d, i) / hours) : NaN),
    curve: null,
  };
}

/** Times of day that normally have usable sun, so gaps at night are ignored. */
function daylightSlots(G, perDay, minG) {
  return Array.from({ length: perDay }, (_, s) => {
    const v = [];
    for (let i = s; i < G.length; i += perDay) v.push(G[i]);
    return median(v) >= minG;
  });
}
