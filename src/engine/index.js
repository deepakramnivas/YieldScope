/** Public API of the calculation engine. Works in browsers and in Node. */
import { analyseSolar } from './solar.js';
import { analyseWind } from './wind.js';
import { finishFindings, LOSS_TYPES } from './findings.js';
import { maxOf } from './stats.js';

export { parseCsv, detectColumns, buildDataset } from './csv.js';
export { demoPlant } from './demo.js';

export const DEFAULTS = {
  name: 'My plant',
  tariff: 0,
  currency: '',
  tempCoefficient: -0.0035, // per °C
  minIrradiance: 75, // W/m²
  cutIn: 3, // m/s
  cutOut: 25, // m/s
};

/**
 * Fill in missing settings. Device ratings come from `devices`, then from the
 * plant totals shared equally, then from the highest power seen in the data.
 */
export function completeConfig(dataset, config = {}) {
  const c = { ...DEFAULTS, underperformanceLimit: dataset.type === 'wind' ? 0.08 : 0.05, ...config };
  const n = dataset.devices.length;
  let estimated = false;
  c.devices = Object.fromEntries(dataset.devices.map((dev) => {
    const own = config.devices?.[dev.name] ?? {};
    let acKw = own.acKw > 0 ? own.acKw : config.acKw > 0 ? config.acKw / n : 0;
    if (!acKw) { acKw = Math.ceil(maxOf(dev.power) / 5) * 5 || 1; estimated = true; }
    let dcKwp = null;
    if (dataset.type === 'solar') {
      dcKwp = own.dcKwp > 0 ? own.dcKwp : config.dcKwp > 0 ? config.dcKwp / n : 0;
      if (!dcKwp) { dcKwp = acKw * 1.2; estimated = true; }
    }
    return [dev.name, { acKw, dcKwp }];
  }));
  c.ratingsEstimated = estimated;
  return c;
}

/** Run the full analysis on a dataset from buildDataset(). */
export function analyse(dataset, userConfig = {}) {
  const names = dataset.devices.map((d) => d.name);
  if (new Set(names).size !== names.length) throw new Error('Two power columns have the same device name. Rename one of them.');
  const config = completeConfig(dataset, userConfig);
  const r = dataset.type === 'wind' ? analyseWind(dataset, config) : analyseSolar(dataset, config);
  const { raw, totalKwh, warnings, ...rest } = r;
  const findings = finishFindings(r.dataset, raw, totalKwh, config.tariff);
  const recoverableKwh = findings.filter((f) => LOSS_TYPES.includes(f.type)).reduce((s, f) => s + f.lostKwh, 0);
  const date = (x) => new Date(dataset.start + x * 86400000).toISOString().slice(0, 10);
  return {
    ...rest,
    type: dataset.type,
    config,
    findings,
    warnings: [
      ...dataset.warnings,
      ...(config.ratingsEstimated ? ['Device ratings were estimated from peak power. Enter nameplate values in Settings for a true result.'] : []),
      ...warnings,
    ],
    summary: { ...rest.summary, recoverableKwh, recoverableRevenue: recoverableKwh * config.tariff },
    days: rest.days.map((d, x) => ({ date: date(x), ...d })),
    devices: rest.devices.map((d) => ({
      ...d,
      lostKwh: findings.filter((f) => f.device === d.name).reduce((s, f) => s + f.lostKwh, 0),
    })),
  };
}

/** Plain JSON version of a result, without the raw time series. */
export function toReport(result) {
  const { type, config, summary, losses, findings, days, devices, curve, warnings } = result;
  return {
    type, config, summary, warnings, losses,
    findings: findings.map(({ start, end, startDay, endDay, ...f }) => f),
    days, devices, curve,
  };
}
