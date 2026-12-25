/**
 * What HR has to look at before a pay run goes out: problems in the hours, and
 * how each person's pay differs from the run before.
 */

import type { AttendanceRecord, Database, Employee, PayrollRun, PayslipComputation, WorkflowRequest } from '../types';
import { dateRange, dayOfWeek, formatTime, hoursFromMinutes, money, round2, todayISO } from '../lib/utils';
import { LEAVE_LABELS } from './workflow';

export type IssueKind = 'missing_out' | 'claim' | 'unclaimed' | 'absence';

export interface Issue {
  key: string;
  kind: IssueKind;
  /** Approval stays closed until these are fixed. */
  mustFix: boolean;
  employee: Employee;
  date: string;
  title: string;
  detail: string;
  record?: AttendanceRecord;
  request?: WorkflowRequest;
}

const KIND_ORDER: IssueKind[] = ['missing_out', 'claim', 'unclaimed', 'absence'];

export function approvedOvertimeOn(requests: WorkflowRequest[], employeeId: string, date: string): number {
  return requests.reduce(
    (total, r) =>
      r.kind === 'overtime' && r.status === 'approved' && r.employeeId === employeeId && r.date === date
        ? total + r.hours
        : total,
    0,
  );
}

export function findIssues(db: Database, run: PayrollRun): Issue[] {
  const byId = new Map(db.employees.map((e) => [e.id, e]));
  const inRun = (date: string) => date >= run.periodStart && date <= run.periodEnd;
  const cleared = new Set(run.cleared ?? []);
  const issues: Issue[] = [];
  const claimed = new Set<string>();

  for (const request of db.requests) {
    if (request.status !== 'pending_manager' && request.status !== 'pending_hr') continue;
    const employee = byId.get(request.employeeId);
    const date = request.kind === 'leave' ? request.startDate : request.date;
    if (!employee || !inRun(date)) continue;
    claimed.add(`${employee.id}|${date}`);
    const waiting = request.status === 'pending_hr' ? 'waiting for you' : 'waiting for their manager';
    issues.push({
      key: `claim:${request.id}`,
      kind: 'claim',
      mustFix: false,
      employee,
      date,
      request,
      record: db.attendance.find((a) => a.employeeId === employee.id && a.date === date),
      title: request.kind === 'leave' ? `${LEAVE_LABELS[request.leaveType]} not decided` : `${request.hours} hours of overtime not decided`,
      detail: `Unpaid until approved, ${waiting}`,
    });
  }

  for (const record of db.attendance) {
    if (!inRun(record.date)) continue;
    const employee = byId.get(record.employeeId);
    if (!employee || employee.status === 'resigned') continue;
    const id = `${employee.id}|${record.date}`;
    const base = { employee, date: record.date, record };

    if (record.flags.includes('no_time_out')) {
      const approved = approvedOvertimeOn(db.requests, employee.id, record.date);
      issues.push({
        ...base,
        key: `out:${id}`,
        kind: 'missing_out',
        mustFix: true,
        title: 'No time-out',
        detail: approved > 0
          ? `Clocked in ${formatTime(record.timeIn)}, ${approved} hours of approved overtime not paid yet`
          : `Clocked in ${formatTime(record.timeIn)}, no hours counted yet`,
      });
    } else if (record.flags.includes('absent')) {
      issues.push({ ...base, key: `abs:${id}`, kind: 'absence', mustFix: false, title: 'Absent, no leave filed', detail: 'Not paid for this day' });
    } else if (
      db.settings.requireApprovedOvertime &&
      record.overtimeMinutes >= 60 &&
      !claimed.has(id) &&
      approvedOvertimeOn(db.requests, employee.id, record.date) === 0 &&
      !db.requests.some((r) => r.kind === 'overtime' && r.employeeId === employee.id && r.date === record.date && r.status === 'rejected')
    ) {
      issues.push({
        ...base,
        key: `extra:${id}`,
        kind: 'unclaimed',
        mustFix: false,
        title: 'Extra hours, no overtime claim',
        detail: `Stayed ${hoursFromMinutes(record.overtimeMinutes)} hours past the shift, not paid`,
      });
    }
  }

  return issues
    .filter((i) => !cleared.has(i.key))
    .sort(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        Number(/approved overtime/.test(b.detail)) - Number(/approved overtime/.test(a.detail)) ||
        a.date.localeCompare(b.date),
    );
}

/** Finished workdays of the cut-off that have no hours for anyone, usually a device file still to import. */
export function daysWithoutHours(db: Database, run: PayrollRun): string[] {
  const seen = new Set(db.attendance.map((a) => a.date));
  const off = new Set(db.holidays.map((h) => h.date));
  return dateRange(run.periodStart, run.periodEnd).filter((d) => d < todayISO() && !seen.has(d) && !off.has(d)
    && db.employees.some((e) => e.status !== 'resigned' && e.dateHired <= d && e.schedule.workdays.includes(dayOfWeek(d))));
}

/* ------------------------------------------------------- run comparison */

export interface LineChange {
  code: string;
  label: string;
  side: 'earning' | 'deduction';
  before: number;
  now: number;
  /** Effect on take-home pay: positive means the person gets more. */
  effect: number;
}

export interface PayChange {
  slip: PayslipComputation;
  before?: PayslipComputation;
  diff: number;
  percent: number;
  lines: LineChange[];
  reason: string;
}

/** Lines that only follow from other lines, so they never explain a change alone. */
const FOLLOW_ON = new Set(['WTAX', 'SSS', 'PHIC', 'HDMF']);

export function compareSlips(slip: PayslipComputation, before?: PayslipComputation): LineChange[] {
  const lines = new Map<string, LineChange>();
  const add = (list: PayslipComputation['earnings'], side: LineChange['side'], when: 'before' | 'now') => {
    for (const item of list) {
      const key = `${side}:${item.code}`;
      const line = lines.get(key) ?? { code: item.code, label: item.label, side, before: 0, now: 0, effect: 0 };
      line[when] = round2(line[when] + item.amount);
      lines.set(key, line);
    }
  };
  if (before) { add(before.earnings, 'earning', 'before'); add(before.deductions, 'deduction', 'before'); }
  add(slip.earnings, 'earning', 'now');
  add(slip.deductions, 'deduction', 'now');
  return [...lines.values()].map((l) => ({
    ...l,
    effect: round2((l.now - l.before) * (l.side === 'earning' ? 1 : -1)),
  }));
}

const REASONS: Record<string, [more: string, less: string]> = {
  BASIC: ['More days worked', 'Fewer days worked'],
  OT: ['More overtime', 'Less overtime'],
  ND: ['More night hours', 'Fewer night hours'],
  RD: ['Worked a rest day', 'No rest day work'],
  RHU: ['Paid for a holiday', 'No holiday pay'],
  RH: ['Worked a holiday', 'No holiday work'],
  SH: ['Worked a special holiday', 'No special holiday work'],
  ABS: ['Fewer absences', 'Absent without leave'],
  LWOP: ['Less unpaid leave', 'Unpaid leave'],
  LATE: ['Less lateness', 'More lateness'],
  UT: ['Less undertime', 'Left early'],
  ALLOW_T: ['Allowance raised', 'Allowance lowered'],
  ALLOW_NT: ['Allowance raised', 'Allowance lowered'],
};

export function comparePay(slip: PayslipComputation, before?: PayslipComputation): PayChange {
  const lines = compareSlips(slip, before);
  const diff = before ? round2(slip.netPay - before.netPay) : 0;
  const percent = before && before.netPay !== 0 ? (diff / before.netPay) * 100 : 0;
  let reason = 'Same as last run';
  if (!before) reason = 'First pay run';
  else if (Math.abs(diff) >= 1) {
    const causes = lines
      .filter((l) => !FOLLOW_ON.has(l.code) && Math.abs(l.effect) >= 1)
      .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
    const say = (l: LineChange) =>
      l.code.startsWith('LOAN_')
        ? l.now === 0 ? 'No loan payment this cut-off' : 'Loan payment this cut-off'
        : REASONS[l.code]?.[l.effect > 0 ? 0 : 1] ?? l.label;
    const same = causes.filter((l) => Math.sign(l.effect) === Math.sign(diff));
    reason = same.length ? [...new Set(same.slice(0, 2).map(say))].join(', ').replace(/, (\w)/, (m) => m.toLowerCase()) : 'Tax and contributions';
  }
  return { slip, before, diff, percent, lines, reason };
}

/** The released run right before this one. */
export function previousRun(runs: PayrollRun[], run: PayrollRun): PayrollRun | undefined {
  return runs
    .filter((r) => r.id !== run.id && r.periodEnd < run.periodStart)
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))[0];
}

/** The run HR should be working on: the oldest one not yet released, else the newest. */
export function currentRun(runs: PayrollRun[]): PayrollRun | undefined {
  const byEnd = [...runs].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  return byEnd.find((r) => r.status !== 'paid') ?? byEnd[byEnd.length - 1];
}

export const signedMoney = (n: number) =>
  Math.abs(n) < 0.005 ? 'No change' : `${n > 0 ? '+' : '−'}${money(Math.abs(n))}`;
