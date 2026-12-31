/** Page logic: load data, run the engine, draw the results. */
import { parseCsv, detectColumns, buildDataset, analyse, demoPlant, toReport } from '../engine/index.js';
import { plantMap, dayChart, lossChart, dailyChart, curveChart, deviationColour, showTip, hideTip } from './charts.js';
import { openSettings } from './settings.js';
import { num, pct, energy, power, money, shortDate, longDate } from './format.js';

const $ = (id) => document.getElementById(id);
const make = (tag, className, text) => {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
};

const source = { csv: null, columns: null, config: null, demo: null, text: '' };
const state = { day: 0, device: null, finding: null };
let result = null;

function run(columns, config) {
  const next = analyse(buildDataset(source.csv, columns), config);
  Object.assign(source, { columns, config });
  result = next;
  Object.assign(state, { day: 0, device: null, finding: null });
  const first = result.findings.find((f) => f.type === 'outage' || f.type === 'plant_outage') ?? result.findings[0];
  if (first) select(first, false); else render();
}

function loadDemo(type) {
  const demo = demoPlant(type);
  source.csv = parseCsv(demo.csv);
  source.text = demo.csv;
  source.demo = type;
  run(detectColumns(source.csv.headers), demo.config);
}

async function loadFiles(files) {
  message('');
  try {
    const list = [...files];
    const jsonFile = list.find((f) => /\.json$/i.test(f.name));
    const csvFile = list.find((f) => !/\.json$/i.test(f.name));
    const saved = jsonFile ? JSON.parse(await jsonFile.text()) : null;
    if (csvFile) {
      const text = await csvFile.text();
      const csv = parseCsv(text);
      const previous = { ...source };
      const columns = saved?.columns ?? detectColumns(csv.headers);
      const config = saved ?? { name: csvFile.name.replace(/\.[^.]+$/, '') };
      Object.assign(source, { csv, text, columns, config, demo: null });
      try {
        run(columns, config);
        if (!saved) settings('Check the detected columns and enter the nameplate ratings. The ratings below are estimates.');
      } catch (err) {
        // Keep the new file open so its columns can be fixed; restore the old one on cancel.
        openSettings({ headers: csv.headers, columns, config: { tempCoefficient: -0.0035, tariff: 0, currency: '', ...config }, note: err.message }, apply);
        $('settings').addEventListener('close', () => { if (!result || result.source !== csv) Object.assign(source, previous); }, { once: true });
      }
    } else if (saved) run(saved.columns ?? source.columns, saved);
  } catch (err) {
    message(err instanceof SyntaxError ? 'The settings file is not valid JSON.' : err.message);
  }
}
const message = (text) => { $('message').textContent = text; $('message').hidden = !text; };
const apply = ({ columns, config }) => { run(columns, { ...source.config, ...config }); result.source = source.csv; };
const settings = (note) => openSettings({ headers: source.csv.headers, columns: source.columns, config: result.config, note }, apply);

function select(f, scroll = true) {
  state.finding = f.id;
  state.device = f.device;
  state.day = Math.floor((f.startDay + f.endDay) / 2);
  if (f.type === 'outage') state.day = f.startDay;
  render();
  if (scroll && innerWidth < 900) $('day-panel').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
const on = {
  day: (d) => { state.day = Math.min(result.days.length - 1, Math.max(0, d)); state.finding = null; render(); },
  finding: (f) => select(f),
};

function render() {
  hideTip();
  renderSummary();
  renderFindings();
  renderDevices();
  renderDaily();
  draw();
}

function renderSummary() {
  const { summary: s, config, days, type, findings } = result;
  document.title = `${config.name} | YieldScope`;
  $('plant').textContent = config.name;
  const costly = findings.filter((f) => f.lostKwh > 0).length;
  const range = days.length > 1 ? `${shortDate(days[0].date)} to ${longDate(days[days.length - 1].date).replace(/^\w+, /, '')}` : longDate(days[0].date);
  $('verdict').textContent = `${energy(s.energyKwh)} delivered, ${range}. `
    + (costly ? `Another ${energy(s.recoverableKwh)}${config.tariff ? ` (${money(s.recoverableRevenue, config.currency)})` : ''} was lost to ${costly} detected ${costly === 1 ? 'problem' : 'problems'}.` : 'No losses from faults were detected.');
  const wind = type === 'wind';
  const kpis = [
    [wind ? 'Performance index' : 'Performance ratio', pct(s.performance), wind ? 'Measured against the reference curve' : s.performanceCorrected ? `${pct(s.performanceCorrected)} temperature corrected` : 'Not temperature corrected'],
    [wind ? 'Capacity factor' : 'Capacity utilisation', pct(s.capacityFactor), `On ${power(s.acKw)} AC`],
    ['Availability', pct(s.availability), `${pct(s.energyAvailability)} weighted by energy`],
    ['Specific yield', num(s.specificYield, 1), wind ? 'kWh per kW' : 'kWh per kWp'],
    [wind ? 'Mean wind speed' : 'Irradiation', num(s.resource, 1), wind ? 'm/s' : 'kWh/m² on the module plane'],
    ['Data received', pct(s.dataCompleteness), wind ? 'Of all samples' : 'Of daylight samples'],
  ];
  $('kpis').replaceChildren(...kpis.map(([label, value, note]) => {
    const d = make('div');
    d.append(make('dt', '', label), make('dd', '', value), make('dd', 'kpi-note', note));
    return d;
  }));
  $('warnings').replaceChildren(...result.warnings.map((w) => make('li', '', w)));
  for (const b of document.querySelectorAll('[data-demo]')) b.setAttribute('aria-pressed', String(b.dataset.demo === source.demo));

  const view = $('view');
  view.replaceChildren(new Option('Whole plant', ''), ...result.devices.map((d) => new Option(d.name, d.name)));
  view.value = state.device ?? '';
}

function renderFindings() {
  const { findings, config } = result;
  $('findings-count').textContent = findings.length ? `${findings.length} found, largest loss first` : '';
  if (!findings.length) { $('findings').replaceChildren(make('li', 'empty', 'Nothing unusual in this period.')); return; }
  const icon = { critical: 'High', warning: 'Medium', info: 'Data' };
  $('findings').replaceChildren(...findings.map((f) => {
    const li = make('li');
    const b = make('button', `finding ${f.severity}`);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(state.finding === f.id));
    const head = make('span', 'finding-head');
    head.append(make('span', 'finding-title', `${f.device ? `${f.device}: ` : ''}${f.title}`), make('span', 'finding-loss', f.lostKwh ? energy(f.lostKwh) : ''));
    const when = f.startTime.slice(0, 10) === f.endTime.slice(0, 10)
      ? `${shortDate(f.startTime)}, ${f.startTime.slice(11)} to ${f.endTime.slice(11)}`
      : `${shortDate(f.startTime)} to ${shortDate(result.days[f.endDay].date)}`;
    const meta = make('span', 'finding-meta');
    meta.append(make('span', 'severity', icon[f.severity]), when, f.lostKwh && config.tariff ? `, ${money(f.lostRevenue, config.currency)}` : '');
    b.append(head, make('span', 'finding-detail', f.detail), meta);
    if (state.finding === f.id) b.append(make('span', 'finding-action', f.action));
    b.onclick = () => select(f);
    li.append(b);
    return li;
  }));
}

function renderDevices() {
  const wind = result.type === 'wind';
  $('perf-head').textContent = wind ? 'Index' : 'PR';
  $('yield-head').textContent = wind ? 'kWh/kW' : 'kWh/kWp';
  $('devices').replaceChildren(...result.devices.map((d) => {
    const tr = make('tr', d.name === state.device ? 'active' : '');
    const th = make('th');
    th.scope = 'row';
    const b = make('button', 'link', d.name);
    b.type = 'button';
    b.onclick = () => { state.device = d.name === state.device ? null : d.name; state.finding = null; render(); };
    th.append(b);
    tr.append(th);
    for (const v of [energy(d.energyKwh), num(d.yield, 1), pct(d.performance), pct(d.availability), d.lostKwh ? energy(d.lostKwh) : '0']) tr.append(make('td', '', v));
    const cell = make('td', 'strip-cell');
    const strip = make('div', 'strip');
    d.vsPeers.forEach((v, x) => {
      const c = make('span');
      c.style.background = deviationColour(v);
      c.onpointermove = (e) => showTip(e, `${d.name}, ${longDate(result.days[x].date)}`, [['Against peers', v === null ? 'Not assessed' : `${v >= 0 ? '+' : '−'}${pct(Math.abs(v))}`]]);
      c.onpointerleave = hideTip;
      c.onclick = () => { state.device = d.name; on.day(x); };
      strip.append(c);
    });
    cell.append(strip);
    tr.append(cell);
    return tr;
  }));
}

function renderDaily() {
  $('resource-head').textContent = result.type === 'wind' ? 'Wind, m/s' : 'kWh/m²';
  $('daily-rows').replaceChildren(...result.days.map((d) => {
    const tr = make('tr');
    const th = make('th', '', longDate(d.date));
    th.scope = 'row';
    tr.append(th, ...[energy(d.energyKwh), num(d.resource, 2), pct(d.performance), pct(d.availability)].map((v) => make('td', '', v)));
    return tr;
  }));
}

function draw() {
  if (!result) return;
  const { type, days } = result;
  plantMap($('map'), result, state, on);
  $('map-title').textContent = `${state.device ?? 'Whole plant'}: power by day and hour`;
  $('day-title').textContent = longDate(days[state.day].date);
  $('day-subject').textContent = state.device ?? 'Whole plant';
  $('prev').disabled = state.day === 0;
  $('next').disabled = state.day === days.length - 1;
  dayChart($('day'), result, state);
  lossChart($('losses'), result);
  const ref = result.losses.find((l) => l.key === 'reference');
  $('loss-note').textContent = `Share of the ${energy(ref.kwh)} ${type === 'wind' ? 'expected from the wind' : 'in the sunlight at rated efficiency'}.`;
  dailyChart($('daily'), result, state, on);
  $('daily-title').textContent = type === 'wind' ? 'Performance index by day' : 'Performance ratio by day';
  $('daily-legend').hidden = type === 'wind' || !result.summary.performanceCorrected;
  $('curve-panel').hidden = type !== 'wind';
  if (type === 'wind') {
    curveChart($('curve'), result, state);
    $('curve-device').textContent = state.device ?? 'Pick a turbine to highlight it';
  }
}

/* Export */
const csvCell = (v) => {
  let s = String(v ?? '');
  if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = `'${s}`; // keep spreadsheets from running it as a formula
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
const toCsv = (rows) => rows.length ? [Object.keys(rows[0]), ...rows.map(Object.values)].map((r) => r.map(csvCell).join(',')).join('\n') : 'No rows';
function download(name, text, type) {
  const a = make('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const round = (v, d) => (Number.isFinite(v) ? +v.toFixed(d) : null);
const exporters = {
  findings: () => download('findings.csv', toCsv(result.findings.map((f) => ({
    finding: f.title, device: f.device ?? 'Plant', start: f.startTime, end: f.endTime, lost_kwh: round(f.lostKwh, 1), lost_revenue: round(f.lostRevenue, 2), detail: f.detail, next_step: f.action,
  }))), 'text/csv'),
  daily: () => download('daily.csv', toCsv(result.days.map((d) => ({
    date: d.date, energy_kwh: round(d.energyKwh, 1), resource: round(d.resource, 3), performance: round(d.performance, 4), performance_temp_corrected: round(d.performanceCorrected, 4), availability: round(d.availability, 4),
  }))), 'text/csv'),
  report: () => download('report.json', JSON.stringify(toReport(result), null, 2), 'application/json'),
  settings: () => {
    const { ratingsEstimated, ...config } = result.config;
    download('plant-settings.json', JSON.stringify({ ...config, columns: source.columns }, null, 2), 'application/json');
  },
  data: () => download('data.csv', source.text, 'text/csv'),
  print: () => print(),
};

/* Events */
for (const b of document.querySelectorAll('[data-demo]')) b.onclick = () => { message(''); loadDemo(b.dataset.demo); };
for (const b of document.querySelectorAll('[data-export]')) b.onclick = () => { $('export').open = false; exporters[b.dataset.export](); };
$('open').onclick = () => $('file').click();
$('file').onchange = (e) => { loadFiles(e.target.files); e.target.value = ''; };
$('edit').onclick = () => settings();
$('view').onchange = (e) => { state.device = e.target.value || null; state.finding = null; render(); };
$('prev').onclick = () => on.day(state.day - 1);
$('next').onclick = () => on.day(state.day + 1);
document.addEventListener('click', (e) => { if (!$('export').contains(e.target)) $('export').open = false; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('export').open = false; });

let dragDepth = 0;
const drop = (active) => document.body.classList.toggle('dropping', active);
addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; drop(true); });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; drop(false); } });
addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; drop(false); if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files); });

const store = { get: () => { try { return localStorage.getItem('theme'); } catch { return null; } }, set: (v) => { try { localStorage.setItem('theme', v); } catch { /* private mode */ } } };
function theme(value) {
  document.documentElement.dataset.theme = value;
  $('theme').textContent = value === 'dark' ? 'Light mode' : 'Dark mode';
}
theme(store.get() ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('theme').onclick = () => { const v = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; store.set(v); theme(v); if (result) render(); };

let timer;
let lastWidth = innerWidth;
addEventListener('resize', () => { if (innerWidth === lastWidth) return; lastWidth = innerWidth; clearTimeout(timer); timer = setTimeout(draw, 120); });

loadDemo(new URLSearchParams(location.search).get('demo') === 'wind' ? 'wind' : 'solar');
