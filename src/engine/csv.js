/** CSV reading, column detection and conversion to a regular time grid. */
import { median } from './stats.js';

/** Parse delimited text. Detects comma, semicolon and tab; supports quoted fields. */
export function parseCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const delimiter = [',', ';', '\t']
    .map((d) => [d, firstLine.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0];

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }

  const clean = rows.filter((r) => r.some((x) => x.trim() !== ''));
  if (clean.length < 2) throw new Error('The file needs a header row and at least one data row.');
  return { headers: clean[0].map((h) => h.trim()), rows: clean.slice(1), delimiter };
}

/** Number parser. Decimal commas are accepted only when the comma is not the delimiter. */
export function toNumber(raw, delimiter = ',') {
  if (raw === undefined) return NaN;
  let s = raw.trim();
  if (s === '') return NaN;
  if (delimiter !== ',' && /^-?\d+,\d+$/.test(s)) s = s.replace(',', '.');
  return Number(s);
}

const ISO = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/;
const LOCAL = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?/;

/**
 * Parse a column of timestamps as plant wall-clock time. UTC offsets are ignored
 * on purpose: "10:00" in the file stays 10:00 in every chart.
 */
export function parseTimes(values) {
  let dayFirst = null;
  for (const v of values) {
    const m = LOCAL.exec(v.trim());
    if (!m) continue;
    if (+m[1] > 12) { dayFirst = true; break; }
    if (+m[2] > 12) { dayFirst = false; break; }
  }
  const ambiguous = dayFirst === null && values.some((v) => LOCAL.test(v.trim()));
  const useDayFirst = dayFirst !== false;
  const times = values.map((v) => {
    const s = v.trim();
    let m = ISO.exec(s);
    if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    m = LOCAL.exec(s);
    if (!m) return NaN;
    const [d, mo] = useDayFirst ? [+m[1], +m[2]] : [+m[2], +m[1]];
    let h = +(m[4] || 0);
    if (m[7]) h = (h % 12) + (/p/i.test(m[7]) ? 12 : 0);
    return Date.UTC(+m[3], mo - 1, d, h, +(m[5] || 0), +(m[6] || 0));
  });
  return { times, ambiguous };
}

/** Multiplier that converts a power column to kW, read from its header. */
export function powerUnitFactor(header) {
  if (/(^|[^a-z])mw($|[^a-z])/i.test(header)) return 1000;
  if (/(^|[^a-z])kw($|[^a-z])/i.test(header)) return 1;
  if (/(^|[^a-z0-9])w($|[^a-z/])/i.test(header)) return 0.001;
  return 1;
}

/** "INV-01_kw" and "INV-01 Power (kW)" both become "INV-01". */
export function deviceName(header) {
  const name = header
    .replace(/[([].*?[)\]]/g, '')
    .replace(/[\s_.-]*(active[\s_]*power|ac[\s_]*power|power|pac)\b/gi, '')
    .replace(/[\s_.-]+(kw|mw|w)$/i, '')
    .trim();
  return name || header;
}

/** Guess what each column is. The result can be edited before it is used. */
export function detectColumns(headers) {
  const find = (re, not) => headers.find((h) => re.test(h) && !(not && not.test(h))) ?? null;
  const time = find(/time|date/i) ?? headers[0];
  const irradiance = find(/poa|gti|plane/i) ?? find(/irrad|ghi|w\/?m2|w\/m²/i);
  const moduleTemp = find(/(mod|cell|panel|bom).*(temp|_c$)|t_?mod/i);
  const isWind = (h) => /wind|_ms$|m\/s|(^|[^a-z])ws($|[^a-z])/i.test(h) && !/dir/i.test(h);
  const devices = headers.filter((h) =>
    h !== time && h !== irradiance && h !== moduleTemp && !isWind(h)
    && /(kw|mw|power|pac|_w$)/i.test(h)
    && !/kwh|mwh|meter|grid|total|plant|reactive|kvar|factor/i.test(h));

  const winds = headers.filter(isWind);
  const deviceWind = {};
  for (const d of devices) {
    const own = winds.find((w) => w.toLowerCase().startsWith(deviceName(d).toLowerCase()));
    if (own) deviceWind[d] = own;
  }
  const wind = winds.find((w) => !Object.values(deviceWind).includes(w)) ?? null;
  const type = !irradiance && winds.length ? 'wind' : 'solar';
  return { type, time, irradiance, moduleTemp, wind, deviceWind, devices };
}

/** Put mapped columns on a regular time grid. Missing timestamps become NaN. */
export function buildDataset(csv, columns) {
  const { headers, rows, delimiter } = csv;
  const index = (h) => headers.indexOf(h);
  if (index(columns.time) < 0) throw new Error('Choose the timestamp column.');
  if (!columns.devices.length) throw new Error('No device power columns found. Name them like "INV-01_kw" or pick them in Settings.');
  if (columns.type === 'solar' && !columns.irradiance) throw new Error('Solar analysis needs an irradiance column (W/m²).');
  if (columns.type === 'wind' && !columns.wind && columns.devices.some((d) => !columns.deviceWind?.[d])) {
    throw new Error('Wind analysis needs a wind speed column (m/s), shared or one per turbine.');
  }

  const { times, ambiguous } = parseTimes(rows.map((r) => r[index(columns.time)] ?? ''));
  const warnings = [];
  if (ambiguous) warnings.push('Dates could be day-first or month-first. They were read as day/month/year.');
  const bad = times.filter((t) => !Number.isFinite(t)).length;
  if (bad === times.length) throw new Error('No timestamp could be read. Use a format like 2026-03-01 10:15.');
  if (bad) warnings.push(`${bad} rows had an unreadable timestamp and were skipped.`);

  const sorted = [...new Set(times.filter(Number.isFinite))].sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < sorted.length; i++) gaps.push(sorted[i] - sorted[i - 1]);
  const step = Math.round(median(gaps) / 60000) * 60000;
  if (!(step >= 60000 && step <= 3600000)) throw new Error('The logging interval must be between 1 and 60 minutes.');

  const DAY = 86400000;
  if (DAY % step) throw new Error(`A ${step / 60000}-minute interval does not divide a day evenly. Resample the file first.`);
  const start = Math.floor(sorted[0] / DAY) * DAY;
  const end = (Math.floor(sorted[sorted.length - 1] / DAY) + 1) * DAY;
  const n = (end - start) / step;
  if (n > 2_000_000) throw new Error('The file spans too long a period for its interval. Check the timestamps.');

  const slot = times.map((t) => (Number.isFinite(t) ? Math.floor((t - start) / step) : -1));
  const column = (header, factor = 1) => {
    const out = new Float64Array(n).fill(NaN);
    const c = index(header);
    if (c < 0) return out;
    for (let r = 0; r < rows.length; r++) {
      if (slot[r] < 0) continue;
      const v = toNumber(rows[r][c], delimiter) * factor;
      if (Number.isFinite(v)) out[slot[r]] = v;
    }
    return out;
  };

  return {
    type: columns.type,
    start,
    step,
    n,
    perDay: DAY / step,
    dayCount: (end - start) / DAY,
    first: Math.floor((sorted[0] - start) / step),
    last: Math.floor((sorted[sorted.length - 1] - start) / step),
    irradiance: columns.irradiance ? column(columns.irradiance) : null,
    moduleTemp: columns.moduleTemp ? column(columns.moduleTemp) : null,
    devices: columns.devices.map((h) => ({
      name: deviceName(h),
      power: column(h, powerUnitFactor(h)),
      wind: columns.type === 'wind' ? column(columns.deviceWind?.[h] ?? columns.wind) : null,
    })),
    warnings,
  };
}
