/** Display formatting. Dates are calendar dates in Philippine time, never shifted by the viewer's zone. */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export type DatePrecision = 'day' | 'month' | 'year';

export function formatDate(iso: string | null | undefined, precision: DatePrecision = 'day'): string {
  if (!iso) return 'Date not recorded';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return 'Date not recorded';
  if (precision === 'year') return String(y);
  if (precision === 'month') return `${MONTHS[m - 1]} ${y}`;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

const manilaDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const isoDay = (value: Date) => manilaDay.format(value);
export const formatStamp = (value: Date | string | null | undefined) => (value ? formatDate(isoDay(new Date(value))) : 'Not recorded');

export const formatDateTime = (value: Date | string) =>
  new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));

const int = new Intl.NumberFormat('en-PH');
export const formatInt = (n: number) => int.format(n);

const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
const pesoWhole = new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP',
  maximumFractionDigits: 0,
});

export const formatPeso = (n: number | string | null | undefined, whole = false) =>
  n === null || n === undefined || n === '' ? 'Not stated' : (whole ? pesoWhole : peso).format(Number(n));

export function formatPesoShort(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === '') return 'Not stated';
  const v = Number(n);
  const abs = Math.abs(v);
  if (abs >= 1e12) return `₱${(v / 1e12).toFixed(2)} trillion`;
  if (abs >= 1e9) return `₱${(v / 1e9).toFixed(1)} billion`;
  if (abs >= 1e6) return `₱${(v / 1e6).toFixed(1)} million`;
  return pesoWhole.format(v);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

export const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10);

/** A share in words. It never rounds a small share to nothing or an incomplete one to everything. */
export function share(part: number, whole: number, digits = 0): string {
  const p = whole === 0 ? 0 : (part / whole) * 100;
  const step = 10 ** -digits;
  if (part > 0 && p < step) return `Under ${step}%`;
  if (part < whole && p > 100 - step) return `Over ${100 - step}%`;
  return `${Number(p.toFixed(digits))}%`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${formatInt(n)} ${n === 1 ? one : many}`;
