/**
 * Application state: one reducer over the whole database plus the actions the
 * UI dispatches. Every mutation is persisted and, where it matters, recorded in
 * the audit trail.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import type {
  AttendanceRecord,
  AuditEntry,
  CompanySettings,
  Database,
  Employee,
  EmployeeDocument,
  EmploymentEvent,
  Holiday,
  ImportBatch,
  LeaveType,
  PayrollRun,
  RawPunch,
  WorkflowRequest,
} from '../types';
import {
  buildDayContext,
  buildCredentialIndex,
  evaluateDay,
  punchTimestamp,
  rebuildAttendance,
  sortPunches,
  type ParsedPunch,
} from '../domain/attendance';
import { computePayslip, computeRun, hoursAreIn, payDayFor, type PayrollPeriod } from '../domain/payroll';
import { lockAccounts } from '../domain/payout';
import {
  applyDecision,
  cancelRequest as cancelReq,
  createLeaveRequest,
  createOvertimeRequest,
} from '../domain/workflow';
import {
  DEFAULT_PERSON,
  GUIDE_KEY,
  deleteBlob,
  loadDatabase,
  loadSession,
  putBlob,
  resetDatabase,
  saveDatabase,
  saveSession,
  StorageQuotaError,
} from './persistence';
import { dateRange, formatDate, formatTime, minutesToTime, money, round2, timeToMinutes, todayISO, uid } from '../lib/utils';

/* ---------------------------------------------------------------- reducer */

type Action =
  | { type: 'replace'; db: Database }
  | { type: 'patch'; patch: Partial<Database> };

function reducer(state: Database, action: Action): Database {
  switch (action.type) {
    case 'replace':
      return action.db;
    case 'patch':
      return { ...state, ...action.patch };
    default:
      return state;
  }
}

/* ------------------------------------------------------- open pay runs */

const byDateThenPerson = (a: AttendanceRecord, b: AttendanceRecord) =>
  b.date.localeCompare(a.date) || a.employeeId.localeCompare(b.employeeId);

/**
 * Pay for a run that has not been released always follows the latest hours and
 * approvals. If the money changes after approval, the approval is withdrawn.
 */
function refreshOpenRuns(db: Database): PayrollRun[] {
  return db.payrollRuns.map((saved) => {
    if (saved.status === 'paid') return saved;
    const run = { ...saved, payDate: payDayFor(saved, db.holidays, todayISO()) };
    const payslips = computeRun(db.employees, db.attendance, db.requests, db.settings, db.holidays, run);
    const net = (list: PayrollRun['payslips']) => list.map((p) => `${p.employeeId}:${p.netPay}:${p.grossPay}`).join();
    if (run.status !== 'approved' || net(payslips) === net(run.payslips)) return { ...run, payslips };
    return { ...run, payslips, status: 'computed' as const, approvedAt: undefined, approvedBy: undefined };
  });
}

const netOf = (runs: PayrollRun[], runId: string, employeeId: string) =>
  runs.find((r) => r.id === runId)?.payslips.find((p) => p.employeeId === employeeId)?.netPay ?? 0;

/** Record a fix against the open run covering the date, with its effect on net pay. */
function logFix(before: Database, runs: PayrollRun[], key: string, employeeId: string, date: string, text: string): PayrollRun[] {
  return runs.map((run) => {
    if (run.status === 'paid' || date < run.periodStart || date > run.periodEnd) return run;
    const delta = round2(netOf(runs, run.id, employeeId) - netOf(before.payrollRuns, run.id, employeeId));
    const old = run.fixes?.find((f) => f.key === key);
    return {
      ...run,
      fixes: [
        { key, employeeId, date, text, delta: round2(delta + (old?.delta ?? 0)) },
        ...(run.fixes ?? []).filter((f) => f.key !== key),
      ],
    };
  });
}

/** Attendance, balances and requests after a request has been fully decided. */
function settleRequest(db: Database, request: WorkflowRequest): Database {
  const requests = db.requests.some((r) => r.id === request.id)
    ? db.requests.map((r) => (r.id === request.id ? request : r))
    : [request, ...db.requests];
  const next: Database = { ...db, requests };
  if (request.status !== 'approved') return next;

  // A fully approved request changes how the affected days are evaluated.
  const dates = request.kind === 'leave' ? dateRange(request.startDate, request.endDate) : [request.date];
  // Hours in a released run stay locked.
  const locked = (d: string) => db.payrollRuns.some((r) => r.status === 'paid' && d >= r.periodStart && d <= r.periodEnd);
  const affected = new Set(dates.filter((d) => !locked(d) && (d < todayISO() || db.attendance.some((a) => a.date === d))));
  const keep = (a: AttendanceRecord) =>
    a.employeeId !== request.employeeId || !affected.has(a.date) || a.flags.includes('manual_edit');
  const subject = db.employees.filter((e) => e.id === request.employeeId);
  const regenerated = rebuildAttendance(
    subject, db.punches, buildDayContext(db.settings, db.holidays, requests), [...affected],
  );
  const manual = new Set(
    db.attendance.filter((a) => a.employeeId === request.employeeId && a.flags.includes('manual_edit')).map((a) => a.date),
  );
  next.attendance = [...db.attendance.filter(keep), ...regenerated.filter((a) => !manual.has(a.date))].sort(byDateThenPerson);

  // Approved paid leave draws down the employee's credits.
  if (request.kind === 'leave' && request.leaveType !== 'unpaid') {
    next.employees = db.employees.map((e) =>
      e.id === request.employeeId
        ? {
            ...e,
            leaveBalances: {
              ...e.leaveBalances,
              [request.leaveType]: Math.round(((e.leaveBalances[request.leaveType] ?? 0) - request.days) * 10) / 10,
            },
          }
        : e,
    );
  }
  return next;
}

/** One day re-evaluated with corrected times, exactly as a device punch would be. */
export function correctedRecord(
  db: Database,
  record: AttendanceRecord,
  timeIn: string,
  timeOut: string,
  note: string,
): AttendanceRecord {
  const employee = db.employees.find((e) => e.id === record.employeeId)!;
  const ctx = buildDayContext(db.settings, db.holidays, db.requests);
  const punches = [
    ...(timeIn ? [{ time: timeIn, direction: 'in' as const, id: 'manual-in' }] : []),
    ...(timeOut ? [{ time: timeOut, direction: 'out' as const, id: 'manual-out' }] : []),
  ];
  const day = evaluateDay({ employee, date: record.date, punches, ctx, source: 'manual' });
  return {
    ...day,
    id: record.id,
    punchIds: record.punchIds,
    flags: [...day.flags.filter((f) => f !== 'manual_edit'), 'manual_edit'],
    note: note || undefined,
  };
}

/** Payslip for one person in a run as if the record had these values. */
export function previewPayslip(db: Database, run: PayrollRun, record: AttendanceRecord) {
  const employee = db.employees.find((e) => e.id === record.employeeId)!;
  const attendance = db.attendance.map((a) => (a.id === record.id ? record : a));
  return computePayslip({ employee, attendance, requests: db.requests, settings: db.settings, holidays: db.holidays, period: run });
}

/* ----------------------------------------------------------------- toasts */

export interface Toast {
  id: string;
  tone: 'success' | 'error' | 'info';
  message: string;
}

/* ------------------------------------------------------------------ store */

export interface ImportOutcome {
  batch: ImportBatch;
  daysAffected: string[];
}

interface AppStoreValue {
  db: Database;
  currentUser: Employee | null;
  employeeById: (id: string) => Employee | undefined;
  directReports: (managerId: string) => Employee[];
  toasts: Toast[];
  notify: (message: string, tone?: Toast['tone']) => void;
  dismissToast: (id: string) => void;

  switchPerson: (employeeId: string) => void;

  importPunches: (args: {
    parsed: ParsedPunch[];
    fileName: string;
    deviceId: string;
    format: string;
    rowsRead: number;
    errors: string[];
  }) => ImportOutcome;
  correctAttendance: (record: AttendanceRecord, timeIn: string, timeOut: string, note: string) => boolean;
  /** HR signs off overtime that was worked but never claimed. */
  approveUnclaimedOvertime: (record: AttendanceRecord) => void;
  /** HR files and approves a day of leave for someone who was absent. */
  fileLeaveForAbsence: (record: AttendanceRecord, leaveType: LeaveType) => void;
  keepAsIs: (runId: string, key: string, employeeId: string, date: string, text: string) => void;
  undoKeep: (runId: string, key: string) => void;
  recomputeAttendance: (dates: string[]) => void;

  submitRequest: (request: WorkflowRequest) => void;
  decideRequest: (requestId: string, decision: 'approved' | 'rejected', remarks: string) => void;
  withdrawRequest: (requestId: string) => void;

  createPayrollRun: (period: PayrollPeriod, reference: string, notes: string) => PayrollRun | null;
  setRunStatus: (runId: string, status: PayrollRun['status']) => void;
  deletePayrollRun: (runId: string) => void;

  saveEmployee: (employee: Employee) => void;
  addEmployee: (employee: Employee) => void;
  addDocument: (employeeId: string, doc: Omit<EmployeeDocument, 'id' | 'blobKey'>, dataUrl: string) => void;
  removeDocument: (employeeId: string, documentId: string) => void;
  addEmploymentEvent: (employeeId: string, event: Omit<EmploymentEvent, 'id'>) => void;

  updateSettings: (settings: CompanySettings) => void;
  addHoliday: (holiday: Omit<Holiday, 'id'>) => void;
  removeHoliday: (id: string) => void;

  resetDemoData: () => void;
}

const AppStoreContext = createContext<AppStoreValue | null>(null);

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [db, dispatch] = useReducer(reducer, undefined, loadDatabase);
  const [currentUserId, setCurrentUserId] = useState<string>(() => loadSession());
  const [toasts, setToasts] = useState<Toast[]>([]);
  const firstRender = useRef(true);

  // Persist after every change except the initial hydration.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    try {
      saveDatabase(db);
    } catch (err) {
      const message = err instanceof StorageQuotaError ? err.message : 'Could not save changes to browser storage.';
      setToasts((t) => [...t, { id: uid('toast'), tone: 'error', message }]);
    }
  }, [db]);

  const notify = useCallback((message: string, tone: Toast['tone'] = 'success') => {
    const toast = { id: uid('toast'), tone, message };
    setToasts([toast]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== toast.id)), 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const currentUser = useMemo(
    () => db.employees.find((e) => e.id === currentUserId) ?? db.employees[0] ?? null,
    [db.employees, currentUserId],
  );

  const employeeById = useCallback(
    (id: string) => db.employees.find((e) => e.id === id),
    [db.employees],
  );

  const directReports = useCallback(
    (managerId: string) => db.employees.filter((e) => e.managerId === managerId),
    [db.employees],
  );

  const audit = useCallback(
    (action: string, target: string, details?: string): AuditEntry => ({
      id: uid('aud'),
      at: new Date().toISOString(),
      actorId: currentUserId,
      actorName: currentUser ? `${currentUser.firstName} ${currentUser.lastName}` : 'System',
      action,
      target,
      details,
    }),
    [currentUser, currentUserId],
  );

  /* ------------------------------------------------------------- session */

  const switchPerson = useCallback((employeeId: string) => {
    setCurrentUserId(employeeId);
    saveSession(employeeId);
  }, []);

  /** Apply a change, then bring every open pay run up to date with it. */
  const commit = useCallback(
    (next: Database, entry: AuditEntry, finish?: (runs: PayrollRun[]) => PayrollRun[]) => {
      const runs = refreshOpenRuns(next);
      const reopened = runs.some((r) => r.status === 'computed' && db.payrollRuns.find((x) => x.id === r.id)?.status === 'approved');
      dispatch({
        type: 'replace',
        db: { ...next, payrollRuns: finish ? finish(runs) : runs, audit: [entry, ...db.audit] },
      });
      if (reopened) notify('Pay changed, so this run needs your approval again.', 'info');
      return runs;
    },
    [db.audit, db.payrollRuns, notify],
  );

  const paidRunFor = useCallback(
    (date: string) => db.payrollRuns.find((r) => r.status === 'paid' && date >= r.periodStart && date <= r.periodEnd),
    [db.payrollRuns],
  );

  /* ---------------------------------------------------------- attendance */

  const importPunches = useCallback<AppStoreValue['importPunches']>(
    ({ parsed, fileName, deviceId, format, rowsRead, errors }) => {
      const batchId = uid('bat');
      const index = buildCredentialIndex(db.employees);
      const sorted = sortPunches(db, index, parsed, todayISO());
      const accepted: RawPunch[] = sorted.ready.map((p) => ({
        id: uid('pch'),
        deviceId,
        credential: p.credential,
        timestamp: punchTimestamp(p.date, p.time),
        direction: p.direction,
        verifyMode: p.verifyMode,
        batchId,
      }));
      const { duplicates } = sorted;
      const unmatched = [...sorted.unmatched.values()].reduce((a, b) => a + b, 0);

      // A punch can belong to the previous day's shift (night shifts, overtime
      // past midnight), so both candidate days are re-evaluated.
      const affectedDays = new Set<string>();
      for (const p of sorted.ready) {
        if (!paidRunFor(p.date)) affectedDays.add(p.date);
        affectedDays.add(p.shiftDate);
      }
      const daysAffected = [...affectedDays].sort();
      const punches = [...db.punches, ...accepted].sort((a, b) => a.timestamp.localeCompare(b.timestamp));

      const ctx = buildDayContext(db.settings, db.holidays, db.requests);
      const regenerated = rebuildAttendance(db.employees, punches, ctx, daysAffected);
      const affected = new Set(daysAffected);
      // Manual corrections survive a re-import of the same day.
      const preserved = db.attendance.filter(
        (a) => !affected.has(a.date) || a.flags.includes('manual_edit'),
      );
      const manualKeys = new Set(
        preserved.filter((a) => a.flags.includes('manual_edit')).map((a) => `${a.employeeId}|${a.date}`),
      );
      const attendance = [
        ...preserved,
        ...regenerated.filter((a) => !manualKeys.has(`${a.employeeId}|${a.date}`)),
      ].sort((a, b) => (a.date === b.date ? a.employeeId.localeCompare(b.employeeId) : b.date.localeCompare(a.date)));

      const batch: ImportBatch = {
        id: batchId,
        fileName,
        deviceId,
        format,
        importedAt: new Date().toISOString(),
        importedBy: currentUserId,
        rowsRead,
        punchesAccepted: accepted.length,
        duplicates,
        unmatched,
        daysGenerated: regenerated.length,
        errors,
        unmatchedCredentials: [...sorted.unmatched.keys()],
      };

      commit(
        { ...db, punches, attendance, batches: [batch, ...db.batches] },
        audit('Imported device file', fileName, `${accepted.length} punches added, ${duplicates} already on file, ${unmatched} not matched.`),
      );

      return { batch, daysAffected };
    },
    [db, audit, commit, currentUserId, paidRunFor],
  );

  const correctAttendance = useCallback<AppStoreValue['correctAttendance']>(
    (record, timeIn, timeOut, note) => {
      const paid = paidRunFor(record.date);
      if (paid) {
        notify(`Hours up to ${formatDate(paid.periodEnd)} are locked because that pay run was released.`, 'error');
        return false;
      }
      const fixed = correctedRecord(db, record, timeIn, timeOut, note);
      const person = db.employees.find((e) => e.id === record.employeeId)!;
      const next = { ...db, attendance: db.attendance.map((a) => (a.id === record.id ? fixed : a)) };
      const text = record.timeOut === null && timeOut
        ? `Time-out set to ${formatTime(timeOut)}`
        : `Hours changed to ${formatTime(timeIn || null)} to ${formatTime(timeOut || null)}`;
      let delta = 0;
      commit(
        next,
        audit('Corrected hours', `${person.firstName} ${person.lastName}, ${formatDate(record.date)}`, `${text}. ${note}`.trim()),
        (runs) => {
          const logged = logFix(db, runs, `hours:${record.employeeId}:${record.date}`, record.employeeId, record.date, text);
          const run = logged.find((r) => r.status !== 'paid' && record.date >= r.periodStart && record.date <= r.periodEnd);
          if (run) delta = round2(netOf(runs, run.id, person.id) - netOf(db.payrollRuns, run.id, person.id));
          return logged;
        },
      );
      notify(
        delta === 0
          ? `Saved ${person.firstName}'s hours. Net pay stays the same.`
          : `Saved ${person.firstName}'s hours. Net pay ${delta > 0 ? 'up' : 'down'} ${money(Math.abs(delta))}.`,
      );
      return true;
    },
    [db, audit, commit, notify, paidRunFor],
  );

  const approveUnclaimedOvertime = useCallback(
    (record: AttendanceRecord) => {
      const person = db.employees.find((e) => e.id === record.employeeId);
      if (!person || !currentUser) return;
      const hours = Math.floor((record.overtimeMinutes / 60) * 2) / 2;
      const start = timeToMinutes(record.scheduledOut ?? person.schedule.timeOut) ?? 0;
      const filed = createOvertimeRequest({
        employee: person, date: record.date, hours,
        startTime: minutesToTime(start), endTime: minutesToTime(start + hours * 60),
        reason: 'Worked past the shift, filed by HR from the device log.',
      });
      const { request } = applyDecision(filed, currentUser, person, 'approved', 'Approved while checking hours.');
      const next = settleRequest(db, request);
      commit(next, audit('Approved overtime', `${person.firstName} ${person.lastName}, ${formatDate(record.date)}`, `${hours} hours`), (runs) =>
        logFix(db, runs, `ot:${person.id}:${record.date}`, person.id, record.date, `${hours} hours of overtime approved`));
      notify(`${hours} hours of overtime added to ${person.firstName}'s pay.`);
    },
    [db, currentUser, audit, commit, notify],
  );

  const fileLeaveForAbsence = useCallback(
    (record: AttendanceRecord, leaveType: LeaveType) => {
      const person = db.employees.find((e) => e.id === record.employeeId);
      if (!person || !currentUser) return;
      const filed = createLeaveRequest({
        employee: person, leaveType, startDate: record.date, endDate: record.date, halfDay: false,
        reason: 'Filed by HR for an absence found while checking hours.',
      });
      const { request } = applyDecision(filed, currentUser, person, 'approved', 'Approved while checking hours.');
      const next = settleRequest(db, request);
      commit(next, audit('Filed leave', `${person.firstName} ${person.lastName}, ${formatDate(record.date)}`, leaveType), (runs) =>
        logFix(db, runs, `leave:${person.id}:${record.date}`, person.id, record.date, 'Absence covered by paid leave'));
      notify(`One day of ${leaveType} leave filed for ${person.firstName}.`);
    },
    [db, currentUser, audit, commit, notify],
  );

  const keepAsIs = useCallback<AppStoreValue['keepAsIs']>(
    (runId, key, employeeId, date, text) => {
      dispatch({
        type: 'patch',
        patch: {
          payrollRuns: db.payrollRuns.map((r) =>
            r.id === runId
              ? { ...r, cleared: [...(r.cleared ?? []), key], fixes: [{ key, employeeId, date, text, delta: 0 }, ...(r.fixes ?? [])] }
              : r,
          ),
        },
      });
    },
    [db.payrollRuns],
  );

  const undoKeep = useCallback<AppStoreValue['undoKeep']>(
    (runId, key) => {
      dispatch({
        type: 'patch',
        patch: {
          payrollRuns: db.payrollRuns.map((r) =>
            r.id === runId
              ? { ...r, cleared: (r.cleared ?? []).filter((k) => k !== key), fixes: (r.fixes ?? []).filter((f) => f.key !== key) }
              : r,
          ),
        },
      });
    },
    [db.payrollRuns],
  );

  const recomputeAttendance = useCallback(
    (dates: string[]) => {
      const open = dates.filter((d) => !paidRunFor(d) && d <= todayISO());
      if (open.length === 0) {
        notify('Those days belong to a released pay run, so their hours are locked.', 'error');
        return;
      }
      const ctx = buildDayContext(db.settings, db.holidays, db.requests);
      const affected = new Set(open);
      // Hours corrected by hand stay as they were set.
      const kept = db.attendance.filter((a) => !affected.has(a.date) || a.flags.includes('manual_edit'));
      const manual = new Set(kept.filter((a) => a.flags.includes('manual_edit')).map((a) => `${a.employeeId}|${a.date}`));
      const regenerated = rebuildAttendance(db.employees, db.punches, ctx, open)
        .filter((a) => !manual.has(`${a.employeeId}|${a.date}`));
      commit(
        { ...db, attendance: [...kept, ...regenerated].sort(byDateThenPerson) },
        audit('Recalculated hours', `${open.length} days`),
      );
      notify(`Recalculated ${regenerated.length} daily records from the device log.`);
    },
    [db, audit, commit, notify, paidRunFor],
  );

  /* ------------------------------------------------------------ requests */

  const submitRequest = useCallback(
    (request: WorkflowRequest) => {
      dispatch({
        type: 'patch',
        patch: {
          requests: [request, ...db.requests],
          audit: [audit(request.kind === 'leave' ? 'Filed leave' : 'Claimed overtime', request.kind === 'leave' ? formatDate(request.startDate) : formatDate(request.date), request.reason), ...db.audit],
        },
      });
      notify(request.kind === 'leave' ? 'Leave request sent for approval.' : 'Overtime claim sent for approval.');
    },
    [db.requests, db.audit, audit, notify],
  );

  const decideRequest = useCallback(
    (requestId: string, decision: 'approved' | 'rejected', remarks: string) => {
      const request = db.requests.find((r) => r.id === requestId);
      if (!request || !currentUser) return;
      const subject = db.employees.find((e) => e.id === request.employeeId);
      const result = applyDecision(request, currentUser, subject, decision, remarks);
      if (!result.changed) {
        notify(result.message, 'error');
        return;
      }

      const next = settleRequest(db, result.request);
      const date = request.kind === 'leave' ? request.startDate : request.date;
      const settled = result.request.status === 'approved' || result.request.status === 'rejected';
      commit(
        next,
        audit(
          `${decision === 'approved' ? 'Approved' : 'Rejected'} ${request.kind}`,
          subject ? `${subject.firstName} ${subject.lastName}, ${formatDate(date)}` : formatDate(date),
          remarks,
        ),
        (runs) =>
          settled && request.kind === 'overtime'
            ? logFix(db, runs, `ot:${request.employeeId}:${date}`, request.employeeId, date,
                decision === 'approved' ? `${request.hours} hours of overtime approved` : 'Overtime claim rejected')
            : runs,
      );
      const latePay = request.kind === 'overtime' && result.request.status === 'approved' && paidRunFor(request.date);
      notify(
        latePay ? `${result.message} Pay for that day is already out, so this does not change it.` : result.message,
        decision === 'rejected' || latePay ? 'info' : 'success',
      );
    },
    [db, currentUser, audit, commit, notify, paidRunFor],
  );

  const withdrawRequest = useCallback(
    (requestId: string) => {
      const request = db.requests.find((r) => r.id === requestId);
      if (!request) return;
      dispatch({
        type: 'patch',
        patch: {
          requests: db.requests.map((r) => (r.id === requestId ? cancelReq(r) : r)),
          audit: [audit(`Withdrew ${request.kind}`, request.kind === 'leave' ? formatDate(request.startDate) : formatDate(request.date)), ...db.audit],
        },
      });
      notify('Request withdrawn.', 'info');
    },
    [db.requests, db.audit, audit, notify],
  );

  /* ------------------------------------------------------------- payroll */

  const createPayrollRun = useCallback<AppStoreValue['createPayrollRun']>(
    (period, reference, notes) => {
      const clash = db.payrollRuns.find(
        (r) => r.periodStart <= period.periodEnd && r.periodEnd >= period.periodStart,
      );
      if (clash) {
        notify('There is already a pay run for those days.', 'error');
        return null;
      }
      const payslips = computeRun(db.employees, db.attendance, db.requests, db.settings, db.holidays, period);
      const run: PayrollRun = {
        id: uid('run'),
        reference,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        payDate: payDayFor(period, db.holidays, todayISO()),
        cycle: period.cycle,
        status: 'computed',
        createdAt: new Date().toISOString(),
        createdBy: currentUserId,
        payslips,
        notes,
      };
      dispatch({
        type: 'patch',
        patch: {
          payrollRuns: [run, ...db.payrollRuns],
          audit: [audit('Started pay run', reference, `${payslips.length} payslips`), ...db.audit],
        },
      });
      notify(`Pay worked out for ${payslips.length} people.`);
      return run;
    },
    [db, currentUserId, audit, notify],
  );

  const setRunStatus = useCallback(
    (runId: string, status: PayrollRun['status']) => {
      const run = db.payrollRuns.find((r) => r.id === runId);
      if (!run || run.status === 'paid') return;
      if (status !== 'computed' && !hoursAreIn(run)) {
        notify(`Hours come in until ${formatDate(run.periodEnd, 'long')}. This run can be approved after that.`, 'error');
        return;
      }
      if (status === 'paid' && run.status !== 'approved') return;
      const now = new Date().toISOString();
      const payDate = payDayFor(run, db.holidays, todayISO());
      const payrollRuns = db.payrollRuns.map((r) => {
        if (r.id !== runId) return r;
        if (status === 'approved') return { ...r, status, payDate, approvedAt: now, approvedBy: currentUserId };
        if (status === 'paid') return { ...r, status, payDate, releasedAt: now, payslips: lockAccounts(r.payslips, db.employees) };
        return { ...r, status, approvedAt: undefined, approvedBy: undefined };
      });
      // Releasing pay takes this cut-off's instalment off each loan balance.
      const employees = status !== 'paid' ? db.employees : db.employees.map((e) => {
        const slip = run.payslips.find((p) => p.employeeId === e.id);
        if (!slip || e.loans.length === 0) return e;
        return {
          ...e,
          loans: e.loans.map((loan) => {
            const taken = slip.deductions.find((d) => d.code === `LOAN_${loan.type.toUpperCase()}` && d.label === loan.label);
            return taken ? { ...loan, remaining: round2(Math.max(0, loan.remaining - taken.amount)) } : loan;
          }),
        };
      });
      const label = status === 'paid' ? 'Released payslips' : status === 'approved' ? 'Approved pay run' : 'Reopened pay run';
      dispatch({
        type: 'patch',
        patch: { payrollRuns, employees, audit: [audit(label, run.reference, `${run.payslips.length} people`), ...db.audit] },
      });
      notify(
        status === 'paid'
          ? `Payslips released to ${run.payslips.length} people.`
          : status === 'approved' ? 'Pay run approved.' : 'Pay run reopened for changes.',
      );
    },
    [db.payrollRuns, db.employees, db.holidays, db.audit, currentUserId, audit, notify],
  );

  const deletePayrollRun = useCallback(
    (runId: string) => {
      const run = db.payrollRuns.find((r) => r.id === runId);
      if (!run || run.status === 'paid') return;
      dispatch({
        type: 'patch',
        patch: {
          payrollRuns: db.payrollRuns.filter((r) => r.id !== runId),
          audit: [audit('Deleted pay run', run.reference), ...db.audit],
        },
      });
      notify('Pay run deleted.', 'info');
    },
    [db.payrollRuns, db.audit, audit, notify],
  );

  /* ----------------------------------------------------------- employees */

  const saveEmployee = useCallback(
    (employee: Employee) => {
      const old = db.employees.find((e) => e.id === employee.id)?.bank;
      const { accountNo, name } = employee.bank;
      const moved = old && (old.accountNo !== accountNo || old.name !== name);
      commit(
        { ...db, employees: db.employees.map((e) => (e.id === employee.id ? employee : e)) },
        audit('Updated employee', `${employee.firstName} ${employee.lastName}`,
          moved ? (accountNo ? `Bank account changed to ${name} ending ${accountNo.slice(-4)}.` : 'Bank account removed.') : undefined),
      );
      notify('Employee record saved.');
    },
    [db, audit, commit, notify],
  );

  const addEmployee = useCallback(
    (employee: Employee) => {
      commit(
        { ...db, employees: [...db.employees, employee] },
        audit('Added employee', `${employee.firstName} ${employee.lastName}`),
      );
      notify(`${employee.firstName} ${employee.lastName} added.`);
    },
    [db, audit, commit, notify],
  );

  const addDocument = useCallback(
    (employeeId: string, doc: Omit<EmployeeDocument, 'id' | 'blobKey'>, dataUrl: string) => {
      const blobKey = uid('blob');
      try {
        putBlob(blobKey, dataUrl);
      } catch (err) {
        notify(err instanceof StorageQuotaError ? err.message : 'Upload failed.', 'error');
        return;
      }
      const full: EmployeeDocument = { ...doc, id: uid('doc'), blobKey };
      dispatch({
        type: 'patch',
        patch: {
          employees: db.employees.map((e) =>
            e.id === employeeId ? { ...e, documents: [full, ...e.documents] } : e,
          ),
          audit: [audit('Uploaded document', doc.name), ...db.audit],
        },
      });
      notify(`${doc.name} uploaded.`);
    },
    [db.employees, db.audit, audit, notify],
  );

  const removeDocument = useCallback(
    (employeeId: string, documentId: string) => {
      const employee = db.employees.find((e) => e.id === employeeId);
      const doc = employee?.documents.find((d) => d.id === documentId);
      if (doc) deleteBlob(doc.blobKey);
      dispatch({
        type: 'patch',
        patch: {
          employees: db.employees.map((e) =>
            e.id === employeeId ? { ...e, documents: e.documents.filter((d) => d.id !== documentId) } : e,
          ),
          audit: [audit('Deleted document', doc?.name ?? documentId), ...db.audit],
        },
      });
      notify('Document deleted.', 'info');
    },
    [db.employees, db.audit, audit, notify],
  );

  const addEmploymentEvent = useCallback(
    (employeeId: string, event: Omit<EmploymentEvent, 'id'>) => {
      const full: EmploymentEvent = { ...event, id: uid('evt') };
      dispatch({
        type: 'patch',
        patch: {
          employees: db.employees.map((e) =>
            e.id === employeeId
              ? { ...e, employmentHistory: [full, ...e.employmentHistory].sort((a, b) => b.date.localeCompare(a.date)) }
              : e,
          ),
          audit: [audit('Added to work history', event.title), ...db.audit],
        },
      });
      notify('Employment record added.');
    },
    [db.employees, db.audit, audit, notify],
  );

  /* ------------------------------------------------------------ settings */

  const updateSettings = useCallback(
    (settings: CompanySettings) => {
      commit({ ...db, settings }, audit('Changed pay rules', settings.companyName));
      notify('Settings saved. Open pay runs now use the new rules.');
    },
    [db, audit, commit, notify],
  );

  const addHoliday = useCallback(
    (holiday: Omit<Holiday, 'id'>) => {
      if (db.holidays.some((h) => h.date === holiday.date)) {
        notify('There is already a holiday on that date. Choose another date.', 'error');
        return;
      }
      const holidays = [...db.holidays, { ...holiday, id: uid('hol') }].sort((a, b) => a.date.localeCompare(b.date));
      commit({ ...db, holidays }, audit('Added holiday', holiday.name));
      notify(`${holiday.name} added. Recalculate hours on that date to apply it.`);
    },
    [db, audit, commit, notify],
  );

  const removeHoliday = useCallback(
    (id: string) => {
      const gone = db.holidays.find((h) => h.id === id);
      if (!gone) return;
      commit({ ...db, holidays: db.holidays.filter((h) => h.id !== id) }, audit('Removed holiday', gone.name));
      notify('Holiday removed.', 'info');
    },
    [db, audit, commit, notify],
  );

  const resetDemoData = useCallback(() => {
    const fresh = resetDatabase();
    dispatch({ type: 'replace', db: fresh });
    localStorage.removeItem(GUIDE_KEY);
    setCurrentUserId(DEFAULT_PERSON);
    saveSession(DEFAULT_PERSON);
    notify('Demo reset. You are back to the starting data.');
  }, [notify]);

  const value = useMemo<AppStoreValue>(
    () => ({
      db,
      currentUser,
      employeeById,
      directReports,
      toasts,
      notify,
      dismissToast,
      switchPerson,
      importPunches,
      correctAttendance,
      approveUnclaimedOvertime,
      fileLeaveForAbsence,
      keepAsIs,
      undoKeep,
      recomputeAttendance,
      submitRequest,
      decideRequest,
      withdrawRequest,
      createPayrollRun,
      setRunStatus,
      deletePayrollRun,
      saveEmployee,
      addEmployee,
      addDocument,
      removeDocument,
      addEmploymentEvent,
      updateSettings,
      addHoliday,
      removeHoliday,
      resetDemoData,
    }),
    [
      db, currentUser, employeeById, directReports, toasts, notify, dismissToast, switchPerson,
      importPunches, correctAttendance, approveUnclaimedOvertime, fileLeaveForAbsence, keepAsIs, undoKeep, recomputeAttendance, submitRequest, decideRequest,
      withdrawRequest, createPayrollRun, setRunStatus, deletePayrollRun,
      saveEmployee, addEmployee, addDocument, removeDocument, addEmploymentEvent, updateSettings,
      addHoliday, removeHoliday, resetDemoData,
    ],
  );

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
}

export function useStore(): AppStoreValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useStore must be used inside <AppStoreProvider>.');
  return ctx;
}

/** The signed-in user, asserted non-null for screens behind the auth gate. */
export function useCurrentUser(): Employee {
  const { currentUser } = useStore();
  if (!currentUser) throw new Error('No authenticated user in context.');
  return currentUser;
}

export { todayISO };
