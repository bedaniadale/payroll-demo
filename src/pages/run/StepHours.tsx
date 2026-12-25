/** Step 1: problems in the hours, with the effect on pay shown before saving. */

import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { correctedRecord, previewPayslip, useStore } from '../../store/AppStore';
import { Avatar, EmptyState, Field, Notice, fullName } from '../../components/ui';
import { Icon } from '../../components/icons';
import { DayStrip, PayEffect } from '../../components/PayBits';
import { approvedOvertimeOn, signedMoney, type Issue } from '../../domain/review';
import { computePayslip, hoursAreIn } from '../../domain/payroll';
import type { Database, PayrollRun, WorkflowRequest } from '../../types';
import { addDays, classNames, formatDate, formatDay, formatFullDay, formatTime, minutesToTime, timeToMinutes } from '../../lib/utils';

const REASONS = ['Card not read', 'Forgot to clock out', 'Confirmed by manager', 'From gate logbook'];

export function StepHours({ run, issues, onNext }: { run: PayrollRun; issues: Issue[]; onNext: () => void }) {
  const { db, undoKeep } = useStore();
  const [params] = useSearchParams();
  const person = params.get('person');
  const [picked, setPicked] = useState<string | null>(null);

  // The guide can point at one person's problem.
  useEffect(() => {
    const target = person && issues.find((i) => i.employee.id === person);
    if (target) setPicked(target.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [person]);

  const open = issues.find((i) => i.key === picked) ?? issues[0];
  const must = issues.filter((i) => i.mustFix);
  const worth = issues.filter((i) => !i.mustFix);
  const fixes = run.fixes ?? [];
  const cleared = new Set(run.cleared ?? []);

  if (run.status === 'paid' && fixes.length === 0) {
    return <EmptyState icon="success" title="Hours were checked before this run was released" message="They are locked now. To correct a past day, add the difference to the next pay run." />;
  }

  const row = (i: Issue) => (
    <button key={i.key} type="button" className={classNames('issue', open?.key === i.key && 'is-open')} aria-pressed={open?.key === i.key} onClick={() => setPicked(i.key)}>
      <Avatar employee={i.employee} />
      <strong>{fullName(i.employee)}</strong>
      <span className="when">{formatDay(i.date)}</span>
      <span className="what"><b className={i.mustFix ? undefined : 'soft'}>{i.title}.</b> {i.detail}.</span>
    </button>
  );

  return (
    <>
      <div className={classNames('check', picked && open && 'is-picked')}>
        <div className="issues">
          {must.length > 0 && <section><h3><span>Fix before approving</span><span>{must.length}</span></h3>{must.map(row)}</section>}
          {worth.length > 0 && <section><h3><span>Worth checking</span><span>{worth.length}</span></h3>{worth.map(row)}</section>}
          {fixes.length > 0 && (
            <section>
              <h3><span>Done</span><span>{fixes.length}</span></h3>
              {fixes.map((f) => {
                const e = db.employees.find((x) => x.id === f.employeeId);
                if (!e) return null;
                return (
                  <div key={f.key} className="issue">
                    <Avatar employee={e} />
                    <strong>{fullName(e)}</strong>
                    <span className={classNames('when', f.delta > 0 && 'pos strong', f.delta < 0 && 'neg strong')}>
                      {f.delta === 0 ? 'Same pay' : signedMoney(f.delta)}
                    </span>
                    <span className="what">
                      {formatDay(f.date)}. {f.text}.{' '}
                      {cleared.has(f.key) && run.status !== 'paid' && (
                        <a href="#undo" onClick={(ev) => { ev.preventDefault(); undoKeep(run.id, f.key); }}>Check again</a>
                      )}
                    </span>
                  </div>
                );
              })}
            </section>
          )}
        </div>
        <div className="fixing">
          {open
            ? <Fix key={open.key} issue={open} run={run} />
            : (
              <EmptyState
                icon="success"
                title={run.status === 'paid' ? 'These hours are locked' : hoursAreIn(run) ? 'All hours are checked' : 'Hours so far are checked'}
                message={run.status === 'paid' ? 'This pay run has been released.' : 'Next, look over what each person will be paid.'}
                action={<button type="button" className="btn primary big" onClick={onNext}>Review pay</button>}
              />
            )}
        </div>
      </div>
      {open && (
        <div className="bar">
          <span className="muted">
            {!hoursAreIn(run)
              ? `You can look at pay now, but approval opens on ${formatDate(addDays(run.periodEnd, 1), 'long')}, once all hours are in.`
              : must.length > 0
              ? 'You can look at pay now, but approval opens once every missing time-out is fixed.'
              : 'Nothing here stops approval. Items left open go through as they are.'}
          </span>
          <button type="button" className={classNames('btn', must.length === 0 && 'primary')} onClick={onNext}>
            Review pay <Icon name="arrowRight" size={16} />
          </button>
        </div>
      )}
    </>
  );
}

function Fix({ issue, run }: { issue: Issue; run: PayrollRun }) {
  const { employee, date } = issue;
  return (
    <>
      <div className="fixing-head">
        <Avatar employee={employee} size="lg" />
        <div>
          <h2>{fullName(employee)}</h2>
          <p className="muted">{employee.position}, {formatFullDay(date)}</p>
        </div>
      </div>
      {issue.kind === 'missing_out' && <MissingOut issue={issue} run={run} />}
      {issue.kind === 'claim' && <Claim issue={issue} run={run} request={issue.request!} />}
      {issue.kind === 'unclaimed' && <Unclaimed issue={issue} run={run} />}
      {issue.kind === 'absence' && <Absence issue={issue} run={run} />}
    </>
  );
}

const slipOf = (run: PayrollRun, id: string) => run.payslips.find((p) => p.employeeId === id);

/** Payslip as if this request had been approved. */
function slipWith(db: Database, run: PayrollRun, employeeId: string, request: WorkflowRequest) {
  const employee = db.employees.find((e) => e.id === employeeId)!;
  const requests = [{ ...request, status: 'approved' as const } as WorkflowRequest, ...db.requests.filter((r) => r.id !== request.id)];
  const attendance = request.kind === 'leave'
    ? db.attendance.map((a) => (a.employeeId === employeeId && a.date >= request.startDate && a.date <= request.endDate ? { ...a, flags: ['on_leave' as const] } : a))
    : db.attendance;
  return computePayslip({ employee, attendance, requests, settings: db.settings, holidays: db.holidays, period: run });
}

function MissingOut({ issue, run }: { issue: Issue; run: PayrollRun }) {
  const { db, correctAttendance } = useStore();
  const { employee } = issue;
  const record = issue.record!;
  const overtime = approvedOvertimeOn(db.requests, employee.id, record.date);
  const shiftEnd = record.scheduledOut ?? employee.schedule.timeOut;
  const overtimeEnd = minutesToTime(((timeToMinutes(shiftEnd) ?? 0) + overtime * 60) % 1440);

  const [time, setTime] = useState(overtime > 0 ? overtimeEnd : shiftEnd);
  const [reason, setReason] = useState(REASONS[0]);
  const now = slipOf(run, employee.id)!;
  const after = useMemo(
    () => (time ? previewPayslip(db, run, correctedRecord(db, record, record.timeIn ?? '', time, reason)) : now),
    [db, run, record, time, reason, now],
  );

  return (
    <>
      <DayStrip employee={employee} record={record} timeIn={record.timeIn} timeOut={time || null} approvedOvertime={overtime} />
      <div className="fix-grid">
        <form onSubmit={(e) => { e.preventDefault(); if (time) correctAttendance(record, record.timeIn ?? '', time, reason); }}>
          <div className="col" style={{ gap: 14 }}>
            <p>The terminal has {employee.firstName} in at {formatTime(record.timeIn)} but never out. When did they leave?</p>
            <div className="suggest">
              {overtime > 0 && (
                <button type="button" className={classNames('btn', time === overtimeEnd && 'is-on')} aria-pressed={time === overtimeEnd} onClick={() => setTime(overtimeEnd)}>
                  <span>End of approved overtime</span><strong>{formatTime(overtimeEnd)}</strong>
                </button>
              )}
              <button type="button" className={classNames('btn', time === shiftEnd && 'is-on')} aria-pressed={time === shiftEnd} onClick={() => setTime(shiftEnd)}>
                <span>End of shift</span><strong>{formatTime(shiftEnd)}</strong>
              </button>
            </div>
            <div className="grid grid-2" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
            <Field label="Or enter the time"><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
            <Field label="Why it was missing">
              <select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
            </Field>
            </div>
            <button type="submit" className="btn primary big" disabled={!time}>Save time-out</button>
          </div>
        </form>
        <PayEffect now={now} after={after} name={employee.firstName} />
      </div>
    </>
  );
}

function Claim({ issue, run, request }: { issue: Issue; run: PayrollRun; request: WorkflowRequest }) {
  const { db, currentUser, decideRequest, keepAsIs, switchPerson } = useStore();
  const navigate = useNavigate();
  const { employee, record } = issue;
  const now = slipOf(run, employee.id)!;
  const after = useMemo(() => slipWith(db, run, employee.id, request), [db, run, employee.id, request]);
  const manager = db.employees.find((e) => e.id === employee.managerId);
  const mine = request.status === 'pending_hr' && request.employeeId !== currentUser?.id;
  const managerStep = request.approvals.find((a) => a.role === 'manager' && a.decision === 'approved');
  const keepText = request.kind === 'overtime' ? 'Overtime left unpaid for this run' : 'Leave left undecided for this run';

  return (
    <>
      {record && <DayStrip employee={employee} record={record} timeIn={record.timeIn} timeOut={record.timeOut} approvedOvertime={0} />}
      <div className="fix-grid">
        <div className="col" style={{ gap: 14 }}>
          <p>
            {employee.firstName} {request.kind === 'overtime'
              ? `claimed ${request.hours} hours of overtime, from ${formatTime(request.startTime)} to ${formatTime(request.endTime)}.`
              : `asked for ${request.days} days of leave.`}
          </p>
          <p className="muted">“{request.reason}”</p>
          {managerStep && <p>{managerStep.approverName} already said yes.</p>}
          {!mine && manager && <Notice tone="muted">{manager.firstName} {manager.lastName} decides first. You can switch to them in this demo.</Notice>}
          <div className="fix-actions" style={{ marginTop: 0 }}>
            {mine ? (
              <>
                <button type="button" className="btn primary" onClick={() => decideRequest(request.id, 'approved', '')}>
                  {request.kind === 'overtime' ? `Approve ${request.hours} hours` : 'Approve leave'}
                </button>
                <button type="button" className="btn" onClick={() => decideRequest(request.id, 'rejected', 'Not approved while checking hours.')}>Reject</button>
              </>
            ) : (
              <>
                {manager && <button type="button" className="btn primary" onClick={() => { switchPerson(manager.id); navigate('/'); }}>Switch to {manager.firstName}</button>}
                <button type="button" className="btn" onClick={() => keepAsIs(run.id, issue.key, employee.id, issue.date, keepText)}>Leave unpaid this run</button>
              </>
            )}
          </div>
        </div>
        <PayEffect now={now} after={after} name={employee.firstName} heading="If approved" />
      </div>
    </>
  );
}

function Unclaimed({ issue, run }: { issue: Issue; run: PayrollRun }) {
  const { db, approveUnclaimedOvertime, keepAsIs } = useStore();
  const { employee } = issue;
  const record = issue.record!;
  const hours = Math.floor((record.overtimeMinutes / 60) * 2) / 2;
  const now = slipOf(run, employee.id)!;
  const after = useMemo(
    () => slipWith(db, run, employee.id, { id: 'preview', kind: 'overtime', employeeId: employee.id, date: record.date, hours } as WorkflowRequest),
    [db, run, employee.id, record.date, hours],
  );
  return (
    <>
      <DayStrip employee={employee} record={record} timeIn={record.timeIn} timeOut={record.timeOut} approvedOvertime={0} />
      <div className="fix-grid">
        <div className="col" style={{ gap: 14 }}>
          <p>{employee.firstName} stayed until {formatTime(record.timeOut)} but did not claim overtime. Hours past the shift are only paid once approved.</p>
          <div className="fix-actions" style={{ marginTop: 0 }}>
            <button type="button" className="btn primary" onClick={() => approveUnclaimedOvertime(record)}>Pay {hours} hours of overtime</button>
            <button type="button" className="btn" onClick={() => keepAsIs(run.id, issue.key, employee.id, issue.date, 'Extra hours left unpaid')}>Leave unpaid</button>
          </div>
        </div>
        <PayEffect now={now} after={after} name={employee.firstName} heading="If you pay it" />
      </div>
    </>
  );
}

function Absence({ issue, run }: { issue: Issue; run: PayrollRun }) {
  const { db, fileLeaveForAbsence, keepAsIs } = useStore();
  const { employee } = issue;
  const record = issue.record!;
  const choices = (['vacation', 'sick', 'emergency'] as const).filter((t) => (employee.leaveBalances[t] ?? 0) >= 1);
  const [type, setType] = useState<'vacation' | 'sick' | 'emergency'>(choices[0] ?? 'vacation');
  const now = slipOf(run, employee.id)!;
  const after = useMemo(
    () => slipWith(db, run, employee.id, { id: 'preview', kind: 'leave', employeeId: employee.id, startDate: record.date, endDate: record.date, leaveType: type, days: 1, halfDay: false } as WorkflowRequest),
    [db, run, employee.id, record.date, type],
  );
  return (
    <div className="fix-grid" style={{ marginTop: 0 }}>
      <div className="col" style={{ gap: 14 }}>
        <p>{employee.firstName} was scheduled from {formatTime(record.scheduledIn)} to {formatTime(record.scheduledOut)} but has no time-in and no leave on file.</p>
        {choices.length > 0 && (
          <Field label="Cover it with leave">
            <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              {choices.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)} leave, {employee.leaveBalances[t]} days left</option>)}
            </select>
          </Field>
        )}
        <div className="fix-actions" style={{ marginTop: 0 }}>
          {choices.length > 0 && <button type="button" className="btn primary" onClick={() => fileLeaveForAbsence(record, type)}>File one day of leave</button>}
          <button type="button" className="btn" onClick={() => keepAsIs(run.id, issue.key, employee.id, issue.date, 'Kept as an unpaid absence')}>Keep as unpaid absence</button>
        </div>
      </div>
      <PayEffect now={now} after={after} name={employee.firstName} heading="If covered by leave" />
    </div>
  );
}
