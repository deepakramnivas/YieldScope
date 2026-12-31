#!/usr/bin/env node
/** Command line: yieldscope data.csv [--config plant.json] [--json] */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseCsv, detectColumns, buildDataset, analyse, toReport } from '../src/engine/index.js';

const HELP = `Usage: yieldscope <data.csv> [options]

  -c, --config <file>  Plant settings (JSON), as exported from the web app
  -j, --json           Print the full report as JSON
  -h, --help           Show this help`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { config: { type: 'string', short: 'c' }, json: { type: 'boolean', short: 'j' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help || positionals.length !== 1) {
    console.log(HELP);
    process.exit(values.help ? 0 : 2);
  }
  const csv = parseCsv(readFileSync(positionals[0], 'utf8'));
  const { columns, ...config } = values.config ? JSON.parse(readFileSync(values.config, 'utf8')) : {};
  const result = analyse(buildDataset(csv, columns ?? detectColumns(csv.headers)), config);
  if (values.json) console.log(JSON.stringify(toReport(result), null, 2));
  else print(result);
} catch (err) {
  console.error(`yieldscope: ${err.message}`);
  process.exit(1);
}

function print({ type, config, summary: s, findings, warnings, days }) {
  const pct = (v) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
  const kwh = (v) => `${Math.round(v).toLocaleString('en')} kWh`;
  const rows = [
    ['Energy', kwh(s.energyKwh)],
    [type === 'wind' ? 'Performance index' : 'Performance ratio', pct(s.performance)],
    ...(s.performanceCorrected ? [['Temperature corrected', pct(s.performanceCorrected)]] : []),
    [type === 'wind' ? 'Capacity factor' : 'Capacity utilisation', pct(s.capacityFactor)],
    ['Availability', pct(s.availability)],
    ['Data received', pct(s.dataCompleteness)],
    ['Detected losses', `${kwh(s.recoverableKwh)}${config.tariff ? ` (${config.currency} ${Math.round(s.recoverableRevenue).toLocaleString('en')})` : ''}`],
  ];
  console.log(`\n${config.name}, ${days[0].date} to ${days[days.length - 1].date}\n`);
  for (const [k, v] of rows) console.log(`  ${k.padEnd(24)}${v}`);
  console.log(`\nFindings (${findings.length})\n`);
  for (const f of findings) {
    console.log(`  ${(f.device ?? 'Plant').padEnd(10)}${f.startTime}  ${kwh(f.lostKwh).padStart(12)}  ${f.title}. ${f.detail}`);
  }
  if (warnings.length) console.log(`\nNotes\n\n${warnings.map((w) => `  ${w}`).join('\n')}`);
  console.log('');
}
