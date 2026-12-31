/** Settings dialog: columns, ratings and tariff. */
import { deviceName } from '../engine/csv.js';

const field = (label, input, hint) => {
  const l = document.createElement('label');
  l.className = 'field';
  const s = document.createElement('span');
  s.textContent = label;
  l.append(s, input);
  if (hint) { const h = document.createElement('small'); h.textContent = hint; l.append(h); }
  return l;
};
const input = (name, value, attrs = {}) => Object.assign(document.createElement('input'), { name, value: value ?? '', ...attrs });
function select(name, options, value) {
  const s = document.createElement('select');
  s.name = name;
  for (const [v, text] of options) s.append(new Option(text, v, false, v === (value ?? '')));
  return s;
}

/** Fill and open the dialog. `apply` may throw; its message is shown in place. */
export function openSettings({ headers, columns, config, note }, apply) {
  const dialog = document.getElementById('settings');
  const form = dialog.querySelector('form');
  const body = form.querySelector('.settings-body');
  const error = form.querySelector('.form-error');
  error.textContent = '';
  body.replaceChildren();
  const cols = [['', 'Not in this file'], ...headers.map((h) => [h, h])];

  const section = (title, text) => {
    const s = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = title;
    s.append(legend);
    if (text) { const p = document.createElement('p'); p.textContent = text; s.append(p); }
    const grid = document.createElement('div');
    grid.className = 'field-grid';
    s.append(grid);
    body.append(s);
    return grid;
  };
  if (note) { const p = document.createElement('p'); p.className = 'note'; p.textContent = note; body.append(p); }

  section('Plant').append(
    field('Plant name', input('name', config.name)),
    field('Type', select('type', [['solar', 'Solar PV'], ['wind', 'Wind']], columns.type)),
    field('Energy price per kWh', input('tariff', config.tariff, { type: 'number', step: 'any', min: 0 })),
    field('Currency', input('currency', config.currency, { maxLength: 6, placeholder: 'INR' })),
    field('Module temperature coefficient, % per °C', input('gamma', +(config.tempCoefficient * 100).toFixed(4), { type: 'number', step: 'any', max: 0 }), 'Solar only. From the module datasheet (Pmax).'),
  );
  section('Columns').append(
    field('Timestamp', select('time', cols.slice(1), columns.time)),
    field('Irradiance on the module plane, W/m²', select('irradiance', cols, columns.irradiance)),
    field('Module temperature, °C', select('moduleTemp', cols, columns.moduleTemp)),
    field('Shared wind speed, m/s', select('wind', cols, columns.wind), 'Leave empty if each turbine has its own column.'),
  );

  const used = new Set([columns.time, columns.irradiance, columns.moduleTemp, columns.wind, ...Object.values(columns.deviceWind)]);
  const candidates = headers.filter((h) => columns.devices.includes(h) || !used.has(h));
  const devices = section('Devices', 'Tick the inverter or turbine power columns and enter nameplate ratings.');
  const table = document.createElement('table');
  table.className = 'ratings';
  table.innerHTML = '<thead><tr><th scope="col">Power column</th><th scope="col">AC rating, kW</th><th scope="col">DC capacity, kWp</th></tr></thead>';
  const tbody = document.createElement('tbody');
  const lines = candidates.map((h) => {
    const saved = config.devices?.[deviceName(h)] ?? {};
    const on = input('', h, { type: 'checkbox', checked: columns.devices.includes(h) });
    const ac = input('', saved.acKw, { type: 'number', step: 'any', min: 0, ariaLabel: `AC rating of ${h}` });
    const dc = input('', saved.dcKwp && +saved.dcKwp.toFixed(2), { type: 'number', step: 'any', min: 0, ariaLabel: `DC capacity of ${h}` });
    const tr = document.createElement('tr');
    const l = document.createElement('label');
    l.append(on, ` ${h}`);
    for (const node of [l, ac, dc]) { const td = document.createElement('td'); td.append(node); tr.append(td); }
    tbody.append(tr);
    return { h, on, ac, dc };
  });
  table.append(tbody);
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'button';
  copy.textContent = 'Copy first ratings to all';
  copy.onclick = () => {
    const first = lines.find((r) => r.on.checked);
    if (first) for (const r of lines) { r.ac.value = first.ac.value; r.dc.value = first.dc.value; }
  };
  devices.replaceWith(table, copy);

  form.onsubmit = (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    const chosen = lines.filter((r) => r.on.checked);
    try {
      apply({
        columns: {
          type: f.type, time: f.time, irradiance: f.irradiance || null, moduleTemp: f.moduleTemp || null, wind: f.wind || null,
          deviceWind: Object.fromEntries(Object.entries(columns.deviceWind).filter(([d]) => chosen.some((r) => r.h === d))),
          devices: chosen.map((r) => r.h),
        },
        config: {
          name: f.name.trim() || 'My plant', tariff: Number(f.tariff) || 0, currency: f.currency.trim(),
          tempCoefficient: f.gamma === '' ? -0.0035 : Number(f.gamma) / 100,
          devices: Object.fromEntries(chosen.map((r) => [deviceName(r.h), { acKw: Number(r.ac.value) || 0, dcKwp: Number(r.dc.value) || 0 }])),
        },
      });
      dialog.close();
    } catch (err) {
      error.textContent = err.message;
      error.scrollIntoView({ block: 'nearest' });
    }
  };
  form.querySelector('[data-close]').onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
}
