/** Small helpers shared across the app: ids, dates, times, money, CSV. */

let counter = 0;
export function uid(prefix = 'id'): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/* ------------------------------------------------------------------ dates */

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Parse `YYYY-MM-DD` as a local-midnight Date (avoids the UTC shift of `new Date(str)`). */
export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function toISODate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function todayISO(): string {
  return toISODate(new Date());
}

export function addDays(iso: string, days: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function dayOfWeek(iso: string): number {
  return parseISODate(iso).getDay();
}

/** Inclusive list of dates between two ISO dates. */
export function dateRange(startISO: string, endISO: string): string[] {
  const out: string[] = [];
  let cur = startISO;
  let guard = 0;
  while (cur <= endISO && guard < 5000) {
    out.push(cur);
    cur = addDays(cur, 1);
    guard += 1;
  }
  return out;
}

export function formatDate(iso: string | null | undefined, style: 'short' | 'long' | 'medium' = 'medium'): string {
  if (!iso) return 'Not set';
  const d = parseISODate(iso.slice(0, 10));
  if (Number.isNaN(d.getTime())) return 'Not set';
  if (style === 'short') return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
  if (style === 'long') return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
}

export function formatDateTime(isoDateTime: string): string {
  const d = new Date(isoDateTime);
  if (Number.isNaN(d.getTime())) return 'Not set';
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}, ${formatTime(
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
  )}`;
}

export function monthLabel(iso: string): string {
  const d = parseISODate(iso);
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function ageFrom(birthISO: string): number {
  const b = parseISODate(birthISO);
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  const m = now.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < b.getDate())) age -= 1;
  return age;
}

export function tenureFrom(hiredISO: string): string {
  const h = parseISODate(hiredISO);
  const now = new Date();
  let months = (now.getFullYear() - h.getFullYear()) * 12 + (now.getMonth() - h.getMonth());
  if (now.getDate() < h.getDate()) months -= 1;
  if (months < 0) months = 0;
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m} mo`;
  return m === 0 ? `${y} yr` : `${y} yr ${m} mo`;
}

/* ------------------------------------------------------------------ times */

/** `HH:mm` -> minutes past midnight. Returns null on malformed input. */
export function timeToMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 47 || min > 59) return null;
  return h * 60 + min;
}

export function minutesToTime(mins: number): string {
  const norm = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(norm / 60)).padStart(2, '0')}:${String(norm % 60).padStart(2, '0')}`;
}

export function formatTime(hhmm: string | null | undefined): string {
  const mins = timeToMinutes(hhmm);
  if (mins === null) return 'Not set';
  const norm = ((mins % 1440) + 1440) % 1440;
  const h24 = Math.floor(norm / 60);
  const m = norm % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatDuration(minutes: number): string {
  if (!minutes) return 'Not set';
  const sign = minutes < 0 ? '-' : '';
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${sign}${m}m`;
  return m === 0 ? `${sign}${h}h` : `${sign}${h}h ${m}m`;
}

export function hoursFromMinutes(minutes: number): number {
  return round2(minutes / 60);
}

/** Minutes of overlap between [aStart,aEnd) and [bStart,bEnd), all in minutes-past-midnight. */
export function overlapMinutes(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/* ------------------------------------------------------------------ money */

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const pesoFormatter = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function money(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return 'Not set';
  const peso = round2(n);
  return `${peso < 0 ? '−' : ''}₱${pesoFormatter.format(Math.abs(peso))}`;
}

export function moneyPlain(n: number): string {
  return pesoFormatter.format(round2(n));
}

export function compactNumber(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `${round2(n / 1_000_000)}M`;
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 100) / 10}k`;
  return String(Math.round(n));
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 102.4) / 10} KB`;
  return `${Math.round(n / 104857.6) / 10} MB`;
}

/* -------------------------------------------------------------------- csv */

/** RFC-4180-ish parser: handles quotes, embedded delimiters and CRLF. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === delimiter) { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** Guess the delimiter from the first few lines. */
export function detectDelimiter(text: string): string {
  const sample = text.split('\n').slice(0, 10).join('\n');
  const candidates = [',', '\t', ';', '|'];
  let best = ',';
  let bestScore = -1;
  for (const c of candidates) {
    const score = sample.split(c).length - 1;
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return bestScore <= 0 ? ',' : best;
}

/** Lower-case letters a to z only: "Peña" becomes "pena". */
export const plainLetters = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');

/** Text that a spreadsheet would run as a formula gets a leading apostrophe. Plain numbers do not. */
const safeCell = (cell: string | number) => {
  const s = String(cell ?? '');
  return typeof cell === 'string' && /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
};

export function toCSV(rows: (string | number)[][]): string {
  return rows
    .map((r) =>
      r
        .map((cell) => {
          const s = safeCell(cell);
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\r\n');
}

/** The marker in front tells Excel the file is UTF-8, so names such as Peña read right. */
export const UTF8_MARKER = '\uFEFF';

export function downloadCSV(rows: (string | number)[][], fileName: string): void {
  downloadBlob(UTF8_MARKER + toCSV(rows), fileName, 'text/csv;charset=utf-8');
}

export function downloadBlob(content: BlobPart, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ misc */

export function classNames(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function initials(first: string, last: string): string {
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

export function titleCase(s: string): string {
  return s
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function sum<T>(items: T[], pick: (item: T) => number): number {
  return items.reduce((acc, item) => acc + (pick(item) || 0), 0);
}

export function groupBy<T>(items: T[], key: (item: T) => string): Record<string, T[]> {
  const out: Record<string, T[]> = {};
  for (const item of items) {
    const k = key(item);
    (out[k] ||= []).push(item);
  }
  return out;
}

/** Deterministic pseudo-random generator so seeded demo data is stable across reloads. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** "1 to 15 December 2026", or with both months when a range crosses them. */
export function formatPeriod(start: string, end: string, withYear = true): string {
  const a = parseISODate(start);
  const b = parseISODate(end);
  const month = (d: Date) => d.toLocaleDateString('en-PH', { month: 'long' });
  const left = a.getMonth() === b.getMonth() ? `${a.getDate()}` : `${a.getDate()} ${month(a)}`;
  return `${left} to ${b.getDate()} ${month(b)}${withYear ? ` ${b.getFullYear()}` : ''}`;
}

/** "Fri, 11 Dec" */
export function formatDay(iso: string): string {
  const d = parseISODate(iso);
  return `${DAY_NAMES[d.getDay()]}, ${d.getDate()} ${d.toLocaleDateString('en-PH', { month: 'short' })}`;
}

export function formatFullDay(iso: string): string {
  const d = parseISODate(iso);
  return `${d.toLocaleDateString('en-PH', { weekday: 'long' })}, ${d.getDate()} ${d.toLocaleDateString('en-PH', { month: 'long' })}`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
