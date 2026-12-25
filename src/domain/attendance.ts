/**
 * Biometric / RFID log ingestion and daily attendance evaluation.
 *
 * The importer accepts the export formats produced by the common terminals
 * (ZKTeco, Anviz, Hikvision, generic RFID gate controllers) plus any CSV whose
 * header names can be mapped onto credential + timestamp columns.
 */

import type {
  AttendanceFlag,
  AttendanceRecord,
  CompanySettings,
  Database,
  DayType,
  Employee,
  Holiday,
  RawPunch,
  WorkflowRequest,
} from '../types';
import {
  addDays,
  dateRange,
  detectDelimiter,
  minutesToTime,
  overlapMinutes,
  parseDelimited,
  timeToMinutes,
  toISODate,
  todayISO,
  uid,
} from '../lib/utils';

/* ------------------------------------------------------------ file parsing */

export interface ParsedPunch {
  credential: string;
  date: string;
  time: string;
  direction: 'in' | 'out' | 'unknown';
  verifyMode: RawPunch['verifyMode'];
  rowNumber: number;
}

export interface ParseResult {
  punches: ParsedPunch[];
  errors: string[];
  rowsRead: number;
  format: string;
  delimiter: string;
  headerDetected: boolean;
}

const CREDENTIAL_KEYS = [
  'userid', 'user id', 'user_id', 'employeeid', 'employee id', 'employee_id', 'empno', 'emp no',
  'emp_no', 'employeeno', 'employee no', 'badgenumber', 'badge', 'badge id', 'pin', 'ac-no',
  'acno', 'card', 'cardno', 'card no', 'card_no', 'rfid', 'rfid tag', 'enrollid', 'enroll id',
  'enrollno', 'device user id', 'personnel id', 'person id', 'no',
];
const DATETIME_KEYS = [
  'datetime', 'date time', 'date_time', 'timestamp', 'time stamp', 'punchtime', 'punch time',
  'logtime', 'log time', 'checktime', 'check time', 'attendance time', 'event time', 'scan time',
  'access time', 'record time', 'time',
];
const DATE_KEYS = ['date', 'log date', 'attendance date', 'work date', 'punch date'];
const TIME_ONLY_KEYS = ['time', 'log time', 'punch time', 'clock time'];
const DIRECTION_KEYS = [
  'state', 'status', 'direction', 'inout', 'in/out', 'in out', 'checktype', 'check type',
  'attendance status', 'event', 'event type', 'punch state', 'verify state', 'io',
];
const VERIFY_KEYS = ['verify', 'verify mode', 'verifycode', 'verification', 'mode', 'auth type'];

const normalizeHeader = (h: string) => h.trim().toLowerCase().replace(/^﻿/, '');

function findColumn(headers: string[], keys: string[]): number {
  for (let i = 0; i < headers.length; i += 1) {
    if (keys.includes(headers[i])) return i;
  }
  // Fall back to a contains-match so `Employee Number (ID)` still resolves.
  for (let i = 0; i < headers.length; i += 1) {
    if (keys.some((k) => headers[i].includes(k))) return i;
  }
  return -1;
}

const MONTH_ABBR: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Parse the many date/time shapes terminals emit. Returns null when unusable. */
export function parseLogDateTime(raw: string): { date: string; time: string } | null {
  const s = raw.trim().replace(/^"|"$/g, '');
  if (!s) return null;

  // Split date part from time part on the first space or `T`.
  const m = /^(\S+)(?:[ T]+(.*))?$/.exec(s);
  if (!m) return null;
  const datePart = m[1];
  const timePart = (m[2] || '').trim();

  let y = 0;
  let mo = 0;
  let d = 0;

  let dm = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(datePart);
  if (dm) {
    y = +dm[1]; mo = +dm[2]; d = +dm[3];
  } else if ((dm = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(datePart))) {
    const a = +dm[1];
    const b = +dm[2];
    y = +dm[3];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    // Disambiguate D/M vs M/D: a value above 12 can only be the day.
    if (a > 12) { d = a; mo = b; } else { mo = a; d = b; }
  } else if ((dm = /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/.exec(datePart))) {
    d = +dm[1];
    mo = MONTH_ABBR[dm[2].toLowerCase()] || 0;
    y = +dm[3];
    if (y < 100) y += 2000;
  } else return null;

  // The day has to exist: 31 February is a typing slip, not 3 March.
  if (!y || !mo || !d || mo > 12 || d > new Date(y, mo, 0).getDate()) return null;

  let hh = 0;
  let mi = 0;
  if (timePart) {
    const tm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?/.exec(timePart);
    if (!tm) return null;
    hh = +tm[1];
    mi = +tm[2];
    const ampm = tm[4]?.toLowerCase();
    if (ampm === 'pm' && hh < 12) hh += 12;
    if (ampm === 'am' && hh === 12) hh = 0;
    if (hh > 23 || mi > 59) return null;
  }

  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${y}-${p(mo)}-${p(d)}`, time: `${p(hh)}:${p(mi)}` };
}

function parseDirection(raw: string | undefined): 'in' | 'out' | 'unknown' {
  if (!raw) return 'unknown';
  const v = raw.trim().toLowerCase();
  if (['0', 'i', 'in', 'c/in', 'check-in', 'checkin', 'check in', 'entry', 'clock in', 'clock-in', 'duty on', 'on'].includes(v)) return 'in';
  if (['1', 'o', 'out', 'c/out', 'check-out', 'checkout', 'check out', 'exit', 'clock out', 'clock-out', 'duty off', 'off'].includes(v)) return 'out';
  if (v.includes('in')) return 'in';
  if (v.includes('out')) return 'out';
  return 'unknown';
}

function parseVerify(raw: string | undefined): RawPunch['verifyMode'] {
  if (!raw) return 'fingerprint';
  const v = raw.trim().toLowerCase();
  if (v.includes('face')) return 'face';
  if (v.includes('card') || v.includes('rfid') || v === '2') return 'rfid';
  if (v.includes('pass') || v.includes('pin') || v === '0') return 'password';
  if (v.includes('finger') || v === '1') return 'fingerprint';
  return 'fingerprint';
}

const looksLikeHeader = (cells: string[]) =>
  cells.some((c) => {
    const n = normalizeHeader(c);
    return CREDENTIAL_KEYS.includes(n) || DATETIME_KEYS.includes(n) || DATE_KEYS.includes(n);
  });

/**
 * Read a raw device export into normalised punches.
 * Rows that cannot be understood are reported in `errors` rather than dropped silently.
 */
export function parseAttendanceFile(text: string): ParseResult {
  const errors: string[] = [];
  const delimiter = detectDelimiter(text);
  const rows = parseDelimited(text, delimiter);
  if (rows.length === 0) {
    return { punches: [], errors: ['File is empty or unreadable.'], rowsRead: 0, format: 'unknown', delimiter, headerDetected: false };
  }

  const headerDetected = looksLikeHeader(rows[0]);
  const headers = headerDetected ? rows[0].map(normalizeHeader) : [];
  const dataRows = headerDetected ? rows.slice(1) : rows;

  let credCol = -1;
  let dtCol = -1;
  let dateCol = -1;
  let timeCol = -1;
  let dirCol = -1;
  let verifyCol = -1;
  let format = 'Generic delimited log';

  if (headerDetected) {
    credCol = findColumn(headers, CREDENTIAL_KEYS);
    dtCol = findColumn(headers, DATETIME_KEYS);
    dateCol = findColumn(headers, DATE_KEYS);
    timeCol = findColumn(headers, TIME_ONLY_KEYS);
    dirCol = findColumn(headers, DIRECTION_KEYS);
    verifyCol = findColumn(headers, VERIFY_KEYS);
    // A single column can't be both the date and the time half.
    if (dtCol >= 0 && dtCol === timeCol) timeCol = -1;
    if (dateCol >= 0 && dateCol === dtCol) dtCol = -1;
    format = headers.some((h) => h.includes('ac-no') || h.includes('badgenumber'))
      ? 'ZKTeco attendance export'
      : 'Delimited log with headers';
  } else {
    // Headerless: probe the first data row for the id + datetime positions.
    const probe = dataRows[0] || [];
    for (let i = 0; i < probe.length; i += 1) {
      if (dtCol < 0 && parseLogDateTime(probe[i])) { dtCol = i; continue; }
      if (credCol < 0 && /^[A-Za-z0-9._-]{1,24}$/.test(probe[i].trim())) credCol = i;
    }
    if (dtCol >= 0 && dtCol + 1 < probe.length) dirCol = dtCol + 1;
    format = 'Headerless terminal dump';
  }

  if (credCol < 0) errors.push('Could not locate an employee / card identifier column.');
  if (dtCol < 0 && dateCol < 0) errors.push('Could not locate a timestamp column.');
  if (credCol < 0 || (dtCol < 0 && dateCol < 0)) {
    return { punches: [], errors, rowsRead: dataRows.length, format, delimiter, headerDetected };
  }

  const punches: ParsedPunch[] = [];
  dataRows.forEach((cells, idx) => {
    const rowNumber = idx + (headerDetected ? 2 : 1);
    const credential = (cells[credCol] || '').trim();
    if (!credential) {
      errors.push(`Row ${rowNumber}: missing identifier.`);
      return;
    }
    let stamp: { date: string; time: string } | null = null;
    if (dtCol >= 0) {
      stamp = parseLogDateTime(cells[dtCol] || '');
      // Some exports keep the date and time in adjacent columns.
      if (stamp && !cells[dtCol]?.includes(':') && timeCol >= 0) {
        const t = parseLogDateTime(`${stamp.date} ${cells[timeCol] || ''}`);
        if (t) stamp = t;
      }
    } else if (dateCol >= 0) {
      stamp = parseLogDateTime(`${cells[dateCol] || ''} ${timeCol >= 0 ? cells[timeCol] || '' : ''}`);
    }
    if (!stamp) {
      errors.push(`Row ${rowNumber}: unrecognised timestamp "${(cells[dtCol] ?? cells[dateCol] ?? '').slice(0, 32)}".`);
      return;
    }
    punches.push({
      credential,
      date: stamp.date,
      time: stamp.time,
      direction: parseDirection(dirCol >= 0 ? cells[dirCol] : undefined),
      verifyMode: parseVerify(verifyCol >= 0 ? cells[verifyCol] : undefined),
      rowNumber,
    });
  });

  return { punches, errors, rowsRead: dataRows.length, format, delimiter, headerDetected };
}

/* ------------------------------------------------- credential -> employee */

export function buildCredentialIndex(employees: Employee[]): Map<string, Employee> {
  const index = new Map<string, Employee>();
  for (const e of employees) {
    for (const key of [e.biometricId, e.rfid, e.employeeNo]) {
      if (!key) continue;
      const k = key.trim().toLowerCase();
      if (k) index.set(k, e);
      // Terminals often zero-pad or strip leading zeros; index both shapes.
      const stripped = k.replace(/^0+/, '');
      if (stripped && !index.has(stripped)) index.set(stripped, e);
    }
  }
  return index;
}

export function matchEmployee(index: Map<string, Employee>, credential: string): Employee | undefined {
  const k = credential.trim().toLowerCase();
  return index.get(k) || index.get(k.replace(/^0+/, ''));
}

/* ------------------------------------------------------ shift attribution */

/**
 * Punches are stamped with a calendar date, but a shift is not a calendar day:
 * a night shift that starts 21:00 Monday clocks out 06:00 Tuesday, and day-shift
 * overtime can spill past midnight. Both halves must land on the same record or
 * the out-punch is read as a separate 23-hour shift.
 *
 * How far before the scheduled start a punch is still treated as part of that shift.
 */
const SHIFT_LOOKBACK_MINUTES = 240;

/** Minutes-past-midnight before which a punch belongs to the previous day's shift. */
function shiftCutover(employee: Employee): number | null {
  const schedIn = timeToMinutes(employee.schedule.timeIn);
  const schedOut = timeToMinutes(employee.schedule.timeOut);
  if (schedIn === null || schedOut === null) return null;
  return schedOut <= schedIn
    // Shift crosses midnight: everything up to a few hours past the scheduled
    // end still belongs to the shift that began yesterday.
    ? Math.min(schedOut + SHIFT_LOOKBACK_MINUTES, schedIn)
    // Day shift: only the small hours after midnight can be spill-over overtime.
    : Math.max(0, Math.min(schedIn - 60, SHIFT_LOOKBACK_MINUTES));
}

/** The date of the shift a punch belongs to, which may be the previous day. */
export function shiftDateFor(employee: Employee, isoDate: string, time: string): string {
  const punchMin = timeToMinutes(time);
  const cutover = shiftCutover(employee);
  if (punchMin === null || cutover === null) return isoDate;
  return punchMin < cutover ? addDays(isoDate, -1) : isoDate;
}

/**
 * Orders punches around the shift rather than around midnight, so a 21:00
 * time-in still sorts before the 06:00 time-out that follows it.
 */
function shiftOrder(employee: Employee, time: string): number {
  const schedIn = timeToMinutes(employee.schedule.timeIn) ?? 0;
  const anchor = (((schedIn - SHIFT_LOOKBACK_MINUTES) % 1440) + 1440) % 1440;
  const t = timeToMinutes(time) ?? 0;
  return ((t - anchor) % 1440 + 1440) % 1440;
}

/* ------------------------------------------------------- sorting an import */

export interface SortedPunches {
  /** New punches, with the date of the shift each belongs to. */
  ready: (ParsedPunch & { shiftDate: string })[];
  duplicates: number;
  /** IDs nobody on file has, with how many punches each had. */
  unmatched: Map<string, number>;
  /** Punches for days whose pay has been released. */
  locked: number;
  /** Punches dated after today, usually a terminal with the wrong clock. */
  future: number;
}

/** Decide what happens to each punch in a file. The preview and the import both use this. */
export function sortPunches(
  db: Pick<Database, 'punches' | 'payrollRuns'>,
  index: Map<string, Employee>,
  parsed: ParsedPunch[],
  today: string,
): SortedPunches {
  const seen = new Set(db.punches.map((p) => `${p.credential.toLowerCase()}|${p.timestamp}`));
  const paidUntil = db.payrollRuns.reduce((last, r) => (r.status === 'paid' && r.periodEnd > last ? r.periodEnd : last), '');
  const out: SortedPunches = { ready: [], duplicates: 0, unmatched: new Map(), locked: 0, future: 0 };
  for (const p of parsed) {
    const employee = matchEmployee(index, p.credential);
    if (!employee) { out.unmatched.set(p.credential, (out.unmatched.get(p.credential) ?? 0) + 1); continue; }
    const key = `${p.credential.toLowerCase()}|${punchTimestamp(p.date, p.time)}`;
    if (seen.has(key)) { out.duplicates += 1; continue; }
    const shiftDate = shiftDateFor(employee, p.date, p.time);
    if (p.date > today) { out.future += 1; continue; }
    if (shiftDate <= paidUntil) { out.locked += 1; continue; }
    seen.add(key);
    out.ready.push({ ...p, shiftDate });
  }
  return out;
}

/* --------------------------------------------------------- day evaluation */

export interface DayContext {
  settings: CompanySettings;
  holidayByDate: Map<string, Holiday>;
  /** Dates covered by an approved leave, keyed `employeeId|date`. */
  approvedLeaveDays: Set<string>;
  /** Approved overtime hours keyed `employeeId|date`. */
  approvedOvertime: Map<string, number>;
}

export function buildDayContext(
  settings: CompanySettings,
  holidays: Holiday[],
  requests: WorkflowRequest[],
): DayContext {
  const holidayByDate = new Map(holidays.map((h) => [h.date, h]));
  const approvedLeaveDays = new Set<string>();
  const approvedOvertime = new Map<string, number>();
  for (const r of requests) {
    if (r.status !== 'approved') continue;
    if (r.kind === 'leave') {
      for (const d of dateRange(r.startDate, r.endDate)) approvedLeaveDays.add(`${r.employeeId}|${d}`);
    } else {
      const key = `${r.employeeId}|${r.date}`;
      approvedOvertime.set(key, (approvedOvertime.get(key) || 0) + r.hours);
    }
  }
  return { settings, holidayByDate, approvedLeaveDays, approvedOvertime };
}

export function resolveDayType(date: string, employee: Employee, ctx: DayContext): DayType {
  const holiday = ctx.holidayByDate.get(date);
  if (holiday) return holiday.type === 'regular_holiday' ? 'regular_holiday' : 'special_holiday';
  const dow = new Date(`${date}T00:00:00`).getDay();
  return employee.schedule.workdays.includes(dow) ? 'regular' : 'rest_day';
}

/** Unpaid break in a shift of this length: only shifts long enough to have taken one. */
export function unpaidBreak(spanMinutes: number, breakMinutes: number): number {
  return spanMinutes > breakMinutes + 240 ? breakMinutes : 0;
}

/**
 * Night minutes worked in a shift, split into its first part and the overtime at its end.
 * The unpaid break is not work. Clocks do not record it, so it is taken to be mid-shift.
 */
export function nightMinutesWorked(
  startMin: number,
  endMin: number,
  overtimeMinutes: number,
  breakMinutes: number,
  settings: CompanySettings,
): { regular: number; overtimeFrom: number } {
  const overtimeFrom = endMin - overtimeMinutes;
  const rest = unpaidBreak(endMin - startMin, breakMinutes);
  const restFrom = startMin + Math.max(0, Math.round((overtimeFrom - startMin - rest) / 2));
  return {
    regular: nightDifferentialMinutes(startMin, overtimeFrom, settings) - nightDifferentialMinutes(restFrom, restFrom + rest, settings),
    overtimeFrom,
  };
}

/** Minutes of a span that fall inside the night-differential window. */
export function nightDifferentialMinutes(
  startMin: number,
  endMin: number,
  settings: CompanySettings,
): number {
  const ndStart = timeToMinutes(settings.nightDiffStart) ?? 1320; // 22:00
  const ndEnd = timeToMinutes(settings.nightDiffEnd) ?? 360; // 06:00
  // The window wraps midnight, so evaluate it on three consecutive days and
  // sum the overlaps against the (possibly past-midnight) worked span.
  let total = 0;
  for (const offset of [-1440, 0, 1440]) {
    const winStart = ndStart + offset;
    const winEnd = (ndEnd <= ndStart ? ndEnd + 1440 : ndEnd) + offset;
    total += overlapMinutes(startMin, endMin, winStart, winEnd);
  }
  return total;
}

export interface EvaluateInput {
  employee: Employee;
  date: string;
  /** Punches for this employee on this date, any order. */
  punches: { time: string; direction: 'in' | 'out' | 'unknown'; id: string }[];
  ctx: DayContext;
  source?: AttendanceRecord['source'];
}

/**
 * Turn a set of punches into one evaluated attendance day: derives time in/out,
 * then flags tardiness, undertime, absence, rendered overtime and night hours.
 */
export function evaluateDay({ employee, date, punches, ctx, source = 'biometric' }: EvaluateInput): AttendanceRecord {
  const { settings } = ctx;
  const sched = employee.schedule;
  const dayType = resolveDayType(date, employee, ctx);
  const isScheduledWorkday = dayType === 'regular';
  const onLeave = ctx.approvedLeaveDays.has(`${employee.id}|${date}`);

  const schedInMin = timeToMinutes(sched.timeIn);
  const schedOutMinRaw = timeToMinutes(sched.timeOut);
  // A shift that ends before it starts runs past midnight.
  const schedOutMin =
    schedInMin !== null && schedOutMinRaw !== null && schedOutMinRaw <= schedInMin
      ? schedOutMinRaw + 1440
      : schedOutMinRaw;
  const standardMinutes =
    schedInMin !== null && schedOutMin !== null
      ? Math.max(0, schedOutMin - schedInMin - sched.breakMinutes)
      : settings.standardHoursPerDay * 60;

  const flags: AttendanceFlag[] = [];
  const sorted = [...punches].sort((a, b) => shiftOrder(employee, a.time) - shiftOrder(employee, b.time));

  // Collapse punches recorded within a minute of each other (double taps).
  const deduped: typeof sorted = [];
  for (const p of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(shiftOrder(employee, p.time) - shiftOrder(employee, prev.time)) < 1) {
      if (!flags.includes('duplicate_punch')) flags.push('duplicate_punch');
      continue;
    }
    deduped.push(p);
  }

  const explicitIn = deduped.find((p) => p.direction === 'in');
  const explicitOut = [...deduped].reverse().find((p) => p.direction === 'out');
  const timeIn = explicitIn?.time ?? deduped[0]?.time ?? null;
  const timeOut =
    explicitOut?.time ?? (deduped.length > 1 ? deduped[deduped.length - 1].time : null);

  const base: AttendanceRecord = {
    id: uid('att'),
    employeeId: employee.id,
    date,
    dayType,
    scheduledIn: isScheduledWorkday ? sched.timeIn : null,
    scheduledOut: isScheduledWorkday ? sched.timeOut : null,
    timeIn,
    timeOut,
    workedMinutes: 0,
    regularMinutes: 0,
    overtimeMinutes: 0,
    nightDiffMinutes: 0,
    lateMinutes: 0,
    undertimeMinutes: 0,
    flags,
    source,
    punchIds: deduped.map((p) => p.id),
  };

  if (onLeave) {
    flags.push('on_leave');
    return base;
  }

  if (!timeIn) {
    if (isScheduledWorkday) flags.push('absent');
    return base;
  }

  const inMin = timeToMinutes(timeIn)!;
  let outMin = timeOut ? timeToMinutes(timeOut)! : null;
  if (outMin !== null && outMin <= inMin) outMin += 1440; // crossed midnight

  if (outMin === null) {
    // Punched in but never out: log the hours as zero and flag for HR review.
    flags.push('no_time_out');
    if (isScheduledWorkday && schedInMin !== null) {
      const late = Math.max(0, inMin - (schedInMin + sched.graceMinutes));
      if (late > 0) { base.lateMinutes = late; flags.push('late'); }
    }
    return base;
  }

  const span = outMin - inMin;
  const worked = Math.max(0, span - unpaidBreak(span, sched.breakMinutes));
  base.workedMinutes = worked;

  if (isScheduledWorkday && schedInMin !== null && schedOutMin !== null) {
    const late = Math.max(0, inMin - (schedInMin + sched.graceMinutes));
    if (late > 0) { base.lateMinutes = late; flags.push('late'); }

    const undertime = Math.max(0, schedOutMin - outMin);
    if (undertime > 0) { base.undertimeMinutes = undertime; flags.push('undertime'); }

    base.regularMinutes = Math.min(worked, standardMinutes);
    const overtime = Math.max(0, outMin - schedOutMin);
    if (overtime >= settings.minimumOvertimeMinutes) {
      base.overtimeMinutes = overtime;
      flags.push('overtime_rendered');
    }
  } else {
    // Rest day or holiday: the first 8 hours are premium day work, the rest is OT.
    const premiumCap = settings.standardHoursPerDay * 60;
    base.regularMinutes = Math.min(worked, premiumCap);
    const overtime = Math.max(0, worked - premiumCap);
    if (overtime >= settings.minimumOvertimeMinutes) {
      base.overtimeMinutes = overtime;
      flags.push('overtime_rendered');
    }
    flags.push(dayType === 'rest_day' ? 'rest_day_work' : 'holiday_work');
  }

  const night = nightMinutesWorked(inMin, outMin, base.overtimeMinutes, sched.breakMinutes, settings);
  base.nightDiffMinutes = night.regular + nightDifferentialMinutes(night.overtimeFrom, outMin, settings);
  if (base.nightDiffMinutes > 0) flags.push('night_differential');

  return base;
}

/** Re-run evaluation for a set of dates from the stored punch log. */
export function rebuildAttendance(
  employees: Employee[],
  punches: RawPunch[],
  ctx: DayContext,
  dates: string[],
): AttendanceRecord[] {
  const wanted = new Set(dates);
  const index = buildCredentialIndex(employees);
  const byEmployeeDate = new Map<string, { time: string; direction: 'in' | 'out' | 'unknown'; id: string }[]>();

  for (const p of punches) {
    const emp = matchEmployee(index, p.credential);
    if (!emp) continue;
    // Attribute the punch to the shift it belongs to, not the calendar day it
    // was stamped on, so shifts that cross midnight stay in one record.
    const date = shiftDateFor(emp, p.timestamp.slice(0, 10), p.timestamp.slice(11, 16));
    if (!wanted.has(date)) continue;
    const key = `${emp.id}|${date}`;
    let list = byEmployeeDate.get(key);
    if (!list) { list = []; byEmployeeDate.set(key, list); }
    list.push({ time: p.timestamp.slice(11, 16), direction: p.direction, id: p.id });
  }

  const out: AttendanceRecord[] = [];
  for (const employee of employees) {
    if (employee.status === 'resigned') continue;
    for (const date of dates) {
      const key = `${employee.id}|${date}`;
      const dayPunches = byEmployeeDate.get(key) || [];
      const dayType = resolveDayType(date, employee, ctx);
      const onLeave = ctx.approvedLeaveDays.has(key);
      if (date < employee.dateHired && dayPunches.length === 0) continue;
      // Skip empty non-working days entirely so the log stays readable.
      if (dayPunches.length === 0 && dayType !== 'regular' && !onLeave) continue;
      // Nobody is absent from a day that is not over yet.
      if (dayPunches.length === 0 && !onLeave && date >= todayISO()) continue;
      out.push(evaluateDay({ employee, date, punches: dayPunches, ctx, source: dayPunches.length ? 'biometric' : 'seed' }));
    }
  }
  return out;
}

/** Convert a punch record's date + time into the stored ISO datetime. */
export function punchTimestamp(date: string, time: string): string {
  return `${date}T${time}:00`;
}

export const FLAG_LABELS: Record<AttendanceFlag, string> = {
  late: 'Late',
  undertime: 'Undertime',
  absent: 'Absent',
  no_time_out: 'No time-out',
  no_time_in: 'No time-in',
  overtime_rendered: 'OT rendered',
  night_differential: 'Night diff',
  rest_day_work: 'Rest day work',
  holiday_work: 'Holiday work',
  on_leave: 'On leave',
  manual_edit: 'Manual edit',
  duplicate_punch: 'Duplicate punch',
};

export const FLAG_TONES: Record<AttendanceFlag, 'danger' | 'warn' | 'info' | 'ok' | 'muted'> = {
  late: 'warn',
  undertime: 'warn',
  absent: 'danger',
  no_time_out: 'danger',
  no_time_in: 'danger',
  overtime_rendered: 'info',
  night_differential: 'info',
  rest_day_work: 'info',
  holiday_work: 'info',
  on_leave: 'muted',
  manual_edit: 'muted',
  duplicate_punch: 'muted',
};

export function attendanceStatusLabel(record: AttendanceRecord): string {
  if (record.flags.includes('on_leave')) return 'On leave';
  if (record.flags.includes('absent')) return 'Absent';
  if (record.dayType === 'regular_holiday' || record.dayType === 'special_holiday') {
    return record.timeIn ? 'Holiday (worked)' : 'Holiday';
  }
  if (record.dayType === 'rest_day') return record.timeIn ? 'Rest day (worked)' : 'Rest day';
  if (record.flags.includes('late')) return 'Late';
  if (record.flags.includes('undertime')) return 'Undertime';
  if (record.flags.includes('no_time_out')) return 'Incomplete';
  return record.timeIn ? 'Present' : '—';
}

/** Human summary used in the import receipt. */
export function summarizeSpan(dates: string[]): string {
  if (dates.length === 0) return '—';
  const sorted = [...dates].sort();
  return sorted[0] === sorted[sorted.length - 1]
    ? sorted[0]
    : `${sorted[0]} → ${sorted[sorted.length - 1]}`;
}

export { minutesToTime, toISODate };
