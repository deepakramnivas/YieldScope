import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, detectColumns, buildDataset, analyse, demoPlant, toReport } from '../src/engine/index.js';
import { parseTimes, toNumber, deviceName, powerUnitFactor } from '../src/engine/csv.js';
import { theilSen, median } from '../src/engine/stats.js';

const load = (text, config, patch = {}) => {
  const csv = parseCsv(text);
  return analyse(buildDataset(csv, { ...detectColumns(csv.headers), ...patch }), config);
};
const near = (a, b, tol, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} expected ${b} ± ${tol}, got ${a}`);

/** Constant-sun plant whose KPIs can be worked out by hand. */
function steadyPlant({ days = 1, power = () => 80, irradiance = 1000, temp = 45, devices = 3 } = {}) {
  const lines = [`timestamp,poa_wm2,module_temp_c,${Array.from({ length: devices }, (_, d) => `INV-${d + 1}_kw`).join(',')}`];
  for (let day = 0; day < days; day++) {
    for (let h = 0; h < 24; h++) {
      for (const m of ['00', '15', '30', '45']) {
        const sun = h >= 8 && h < 16;
        // A tiny ripple keeps the constant signal from looking like a frozen sensor.
        const ripple = (+m / 15) % 2 ? 0.5 : -0.5;
        lines.push([`2026-01-${String(day + 1).padStart(2, '0')} ${String(h).padStart(2, '0')}:${m}`, sun ? irradiance + ripple : 0, temp,
          ...Array.from({ length: devices }, (_, d) => (sun ? power(d, day, h) : 0))].join(','));
      }
    }
  }
  return lines.join('\n');
}
const ratings = { dcKwp: 300, acKw: 300, tempCoefficient: -0.004 };

test('solar KPIs match a hand calculation', () => {
  const r = load(steadyPlant(), ratings);
  // 3 x 80 kW x 8 h = 1920 kWh; 8 kWh/m2; PR = 1920 / (300 x 8) = 0.8
  near(r.summary.energyKwh, 1920, 1e-6);
  near(r.summary.resource, 8, 1e-9);
  near(r.summary.performance, 0.8, 1e-9);
  // Correction = 1 - 0.004 x (45 - 25) = 0.92, so 0.8 / 0.92
  near(r.summary.performanceCorrected, 0.8 / 0.92, 1e-9);
  near(r.summary.capacityFactor, 1920 / (300 * 24), 1e-9);
  assert.equal(r.summary.availability, 1);
  assert.equal(r.findings.length, 0);
});

test('downtime is priced at what the device would have produced', () => {
  const r = load(steadyPlant({ power: (d, day, h) => (d === 1 && h >= 10 && h < 12 ? 0 : 80) }), { ...ratings, tariff: 2 });
  const f = r.findings.find((x) => x.type === 'outage');
  assert.equal(f.device, 'INV-2');
  assert.equal(f.startTime, '2026-01-01 10:00');
  assert.equal(f.endTime, '2026-01-01 12:00');
  near(f.lostKwh, 160, 0.5);
  near(f.lostRevenue, 320, 1);
  near(r.summary.availability, 22 / 24, 1e-9);
});

test('a stop across all devices is one plant event', () => {
  const r = load(steadyPlant({ power: (d, day, h) => (h === 11 ? 0 : 80) }), ratings);
  assert.deepEqual(r.findings.map((f) => f.type), ['plant_outage']);
  near(r.findings[0].lostKwh, 240, 0.5);
});

test('missing inverter data does not lower the performance ratio', () => {
  const r = load(steadyPlant({ power: (d, day, h) => (d === 0 && h < 12 ? '' : 80) }), ratings);
  near(r.summary.performance, 0.8, 1e-4);
  assert.ok(r.summary.dataCompleteness < 1);
  assert.ok(r.findings.some((f) => f.type === 'data_gap' && f.device === 'INV-1'));
});

for (const type of ['solar', 'wind']) {
  test(`${type} demo: every planted fault is found, and nothing is invented`, () => {
    const demo = demoPlant(type);
    const r = load(demo.csv, demo.config);
    for (const fault of demo.faults) {
      const hit = r.findings.find((f) => f.type === fault.type && f.device === fault.device && f.startTime === fault.start);
      assert.ok(hit, `missed ${fault.type} on ${fault.device ?? 'plant'} at ${fault.start}`);
    }
    // The solar plant soils again after the rain, so a second soiling finding is right.
    const extra = r.findings.length - demo.faults.length;
    assert.equal(extra, type === 'solar' ? 1 : 0);
  });

  test(`${type} losses add up to the measured energy`, () => {
    const demo = demoPlant(type);
    const { losses } = load(demo.csv, demo.config);
    const get = (k) => losses.find((l) => l.key === k).kwh;
    const sum = losses.filter((l) => l.kind === 'loss').reduce((s, l) => s + l.kwh, 0);
    near(get('reference') + sum, get('measured'), 0.01);
  });
}

test('simulated fault sizes are recovered', () => {
  const s = demoPlant('solar');
  const solar = load(s.csv, s.config);
  near(solar.findings.find((f) => f.type === 'underperformance').deviation, -0.1, 0.01);
  near(solar.findings.find((f) => f.type === 'soiling').ratePerDay, -0.0028, 0.0004);
  const w = demoPlant('wind');
  near(load(w.csv, w.config).findings.find((f) => f.type === 'underperformance').deviation, -0.14, 0.02);
});

test('timestamps: day-first, month-first, AM/PM and ambiguity', () => {
  const t = (v) => parseTimes(v).times.map((x) => new Date(x).toISOString().slice(0, 16));
  assert.deepEqual(t(['13/02/2026 10:15']), ['2026-02-13T10:15']);
  assert.deepEqual(t(['02/13/2026 1:05 PM', '02/03/2026 12:00 AM']), ['2026-02-13T13:05', '2026-02-03T00:00']);
  assert.deepEqual(t(['2026-02-13T10:15:00+05:30']), ['2026-02-13T10:15']);
  assert.equal(parseTimes(['02/03/2026 10:00']).ambiguous, true);
  assert.equal(parseTimes(['31/03/2026 10:00']).ambiguous, false);
});

test('CSV: quotes, semicolons, decimal commas and byte order mark', () => {
  const csv = parseCsv('\uFEFFtime;"INV ""A"" (kW)"\n2026-01-01 00:00;1,5\n');
  assert.deepEqual(csv.headers, ['time', 'INV "A" (kW)']);
  assert.equal(toNumber(csv.rows[0][1], csv.delimiter), 1.5);
  assert.ok(Number.isNaN(toNumber('', ',')));
  assert.ok(Number.isNaN(toNumber('Bad', ',')));
});

test('column detection and units', () => {
  const c = detectColumns(['Date Time', 'GHI', 'POA Irradiance (W/m2)', 'Module Temp', 'INV-01 Active Power (kW)', 'INV-02 Active Power (kW)', 'Meter kW', 'INV-01 Energy kWh']);
  assert.equal(c.type, 'solar');
  assert.equal(c.irradiance, 'POA Irradiance (W/m2)');
  assert.equal(c.moduleTemp, 'Module Temp');
  assert.deepEqual(c.devices, ['INV-01 Active Power (kW)', 'INV-02 Active Power (kW)']);
  assert.equal(deviceName('INV-01 Active Power (kW)'), 'INV-01');
  assert.equal(deviceName('WTG-01_kw'), 'WTG-01');
  assert.equal(powerUnitFactor('INV-01_mw'), 1000);
  assert.equal(powerUnitFactor('INV-01 (W)'), 0.001);
  assert.equal(powerUnitFactor('INV-01_kw'), 1);
  const w = detectColumns(['timestamp', 'WTG-01_ms', 'WTG-01_kw']);
  assert.equal(w.type, 'wind');
  assert.deepEqual(w.deviceWind, { 'WTG-01_kw': 'WTG-01_ms' });
});

test('bad input gives a clear message', () => {
  assert.throws(() => parseCsv('only,a,header'), /header row/);
  assert.throws(() => load('timestamp,poa_wm2,INV-1_kw\nfoo,1,2\n', {}), /timestamp/);
  assert.throws(() => load('timestamp,INV-1_kw\n2026-01-01 00:00,2\n2026-01-01 00:10,2\n', {}), /irradiance/);
  assert.throws(() => load('timestamp,poa_wm2,x\n2026-01-01 00:00,2,1\n', {}), /power columns/);
});

test('the report is valid JSON and estimates are flagged', () => {
  const r = load(demoPlant('solar', 5).csv, {});
  assert.ok(r.warnings.some((w) => /estimated/.test(w)));
  const report = JSON.parse(JSON.stringify(toReport(r)));
  assert.equal(report.days.length, 5);
  assert.equal(report.days[0].date, '2026-03-01');
});

test('statistics helpers', () => {
  assert.equal(median([3, NaN, 1, 2]), 2);
  assert.ok(Number.isNaN(median([])));
  const { slope, intercept } = theilSen([0, 1, 2, 3, 4], [1, 3, 5, 100, 9]); // one outlier
  near(slope, 2, 1e-9);
  near(intercept, 1, 1e-9);
});
