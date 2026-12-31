/** Number and date formatting. */
const nf = (digits) => new Intl.NumberFormat('en', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export const num = (v, digits = 0) => (Number.isFinite(v) ? nf(digits).format(v) : 'n/a');
export const pct = (v, digits = 1) => (Number.isFinite(v) ? `${nf(digits).format(v * 100)}%` : 'n/a');

/** Energy with a unit that keeps the number short. */
export function energy(kwh) {
  const a = Math.abs(kwh);
  if (a >= 1e6) return `${num(kwh / 1e6, 2)} GWh`;
  if (a >= 1e4) return `${num(kwh / 1e3, 1)} MWh`;
  return `${num(kwh)} kWh`;
}

export const power = (kw) => (Math.abs(kw) >= 10000 ? `${num(kw / 1000, 1)} MW` : `${num(kw)} kW`);
export const money = (v, currency) => `${currency ? `${currency} ` : ''}${num(v)}`;

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const shortDate = (iso) => dayFormat.format(new Date(`${iso.slice(0, 10)}T00:00Z`));
export const longDate = (iso) => longFormat.format(new Date(`${iso.slice(0, 10)}T00:00Z`));
export const clock = (hours) => `${String(Math.floor(hours)).padStart(2, '0')}:${String(Math.round((hours % 1) * 60)).padStart(2, '0')}`;
