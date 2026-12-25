/** Employee self-service: file leave applications and overtime claims. */

import React, { useMemo, useState } from 'react';
import { useStore } from '../store/AppStore';
import { EmptyState, Field, Meter, Modal, Notice, PageHead, Tabs, fullName } from '../components/ui';
import { RequestRow } from '../components/RequestViews';
import {
  LEAVE_TYPES, YEARLY_LEAVE,
  countWorkingDays,
  createLeaveRequest,
  createOvertimeRequest,
  projectedBalance,
} from '../domain/workflow';
import type { Employee, LeaveType, WorkflowRequest } from '../types';
import { addDays, dayOfWeek, DAY_NAMES, formatDate, formatPeriod, minutesToTime, timeToMinutes, todayISO } from '../lib/utils';

type TabKey = 'open' | 'history';

const MAX_LEAVE_SPAN_DAYS = 120;

export default function MyRequests() {
  const { db, currentUser, submitRequest, withdrawRequest, employeeById } = useStore();
  const me = currentUser!;
  const manager = me.managerId ? employeeById(me.managerId) : undefined;

  const [tab, setTab] = useState<TabKey>('open');
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [otOpen, setOtOpen] = useState(false);

  const mine = useMemo(
    () => db.requests.filter((r) => r.employeeId === me.id).sort((a, b) => b.filedAt.localeCompare(a.filedAt)),
    [db.requests, me.id],
  );
  const open = mine.filter((r) => r.status === 'pending_manager' || r.status === 'pending_hr');
  const history = mine.filter((r) => r.status !== 'pending_manager' && r.status !== 'pending_hr');
  const shown = tab === 'open' ? open : history;

  // Days in a released run cannot change pay any more.
  const paidUntil = db.payrollRuns.reduce((last, r) => (r.status === 'paid' && r.periodEnd > last ? r.periodEnd : last), '');

  const handleSubmit = (request: WorkflowRequest) => {
    submitRequest(request);
    setTab('open');
  };

  return (
    <>
      <PageHead
        title="Time off and overtime"
        actions={(
          <>
            <button type="button" className="btn" onClick={() => setOtOpen(true)}>Claim overtime</button>
            <button type="button" className="btn primary" onClick={() => setLeaveOpen(true)}>Ask for leave</button>
          </>
        )}
      >
        {manager && me.role === 'employee' ? `${fullName(manager)} decides first, then HR.` : 'HR decides on your requests.'}
      </PageHead>
      <div className="grid grid-side">
        <section className="card">
          <Tabs
            tabs={[
              { value: 'open', label: 'Waiting', count: open.length },
              { value: 'history', label: 'Decided', count: history.length },
            ]}
            value={tab}
            onChange={setTab}
          />
          {shown.length === 0 ? (
            <EmptyState
              icon="leave"
              title={tab === 'open' ? 'Nothing waiting' : 'Nothing decided yet'}
              message={tab === 'open' ? 'Ask for leave or claim overtime and you can follow it here.' : 'Approved and rejected requests will be listed here.'}
              action={tab === 'open' ? <button type="button" className="btn" onClick={() => setLeaveOpen(true)}>Ask for leave</button> : undefined}
            />
          ) : shown.map((r) => (
            <RequestRow
              key={r.id}
              request={r}
              actions={tab === 'open' ? <button type="button" className="btn" onClick={() => withdrawRequest(r.id)}>Withdraw</button> : undefined}
            />
          ))}
        </section>
        <section className="card">
          <header className="card-header"><h2>Leave you have left</h2></header>
          <div className="card-body col">
            {LEAVE_TYPES.filter((t) => YEARLY_LEAVE.includes(t.value) && (me.leaveBalances[t.value] ?? 0) > 0).map((t) => {
              const left = projectedBalance(me, db.requests, t.value);
              const balance = me.leaveBalances[t.value] ?? 0;
              return (
                <div key={t.value}>
                  <div className="row-between mb-2" style={{ marginBottom: 6 }}><span>{t.label}</span><strong>{left} {left === 1 ? 'day' : 'days'}</strong></div>
                  <Meter label={`${t.label} left`} value={Math.max(0, left)} max={Math.max(balance, 1)} tone={left <= 2 ? 'warn' : undefined} />
                </div>
              );
            })}
            {!LEAVE_TYPES.some((t) => t.paid && (me.leaveBalances[t.value] ?? 0) > 0) && <p className="muted">No paid leave yet. You can still ask for unpaid leave.</p>}
            <p className="small muted">Requests still waiting are already counted. Maternity, paternity, solo parent and bereavement leave are also there when you need them.</p>
          </div>
        </section>
      </div>

      {leaveOpen && (
        <LeaveModal
          me={me}
          manager={manager}
          requests={db.requests}
          paidUntil={paidUntil}
          onSubmit={handleSubmit}
          onClose={() => setLeaveOpen(false)}
        />
      )}
      {otOpen && (
        <OvertimeModal
          me={me}
          manager={manager}
          store={db}
          paidUntil={paidUntil}
          onSubmit={handleSubmit}
          onClose={() => setOtOpen(false)}
        />
      )}
    </>
  );
}

/* --------------------------------------------------------------- modals */

function LeaveModal({
  me,
  manager,
  requests,
  paidUntil,
  onSubmit,
  onClose,
}: {
  me: Employee;
  manager: Employee | undefined;
  requests: WorkflowRequest[];
  paidUntil: string;
  onSubmit: (request: WorkflowRequest) => void;
  onClose: () => void;
}) {
  const today = todayISO();
  const [leaveType, setLeaveType] = useState<LeaveType>('vacation');
  const [startDate, setStartDate] = useState(addDays(today, 3));
  const [endDate, setEndDate] = useState(addDays(today, 3));
  const [halfDay, setHalfDay] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const workingDays = useMemo(
    () => (startDate && endDate && startDate <= endDate ? countWorkingDays(me, startDate, endDate) : 0),
    [me, startDate, endDate],
  );
  const requested = halfDay ? 0.5 : workingDays;
  const available = projectedBalance(me, requests, leaveType);
  const isPaid = LEAVE_TYPES.find((t) => t.value === leaveType)?.paid ?? false;

  const submit = () => {
    if (!startDate || !endDate) return setError('Choose a start and an end date.');
    if (startDate <= paidUntil) return setError(`Pay up to ${formatDate(paidUntil, 'long')} is already out. Ask HR to correct earlier days in the next pay run.`);
    if (startDate > endDate) return setError('The end date cannot be before the start date.');
    if (workingDays === 0) return setError('The selected range contains no working days on your schedule.');
    if (workingDays > MAX_LEAVE_SPAN_DAYS) return setError('That range is too long to file in one request.');
    if (!reason.trim()) return setError('Give a short reason so your manager can act on it.');
    if (isPaid && requested > available) {
      return setError(`You have ${available} days of this leave left, counting requests still waiting.`);
    }
    const overlap = requests.some(
      (r) =>
        r.kind === 'leave' &&
        r.employeeId === me.id &&
        (r.status === 'approved' || r.status === 'pending_manager' || r.status === 'pending_hr') &&
        r.startDate <= endDate &&
        r.endDate >= startDate,
    );
    if (overlap) return setError('You already have a leave filing that overlaps these dates.');

    onSubmit(
      createLeaveRequest({ employee: me, manager, leaveType, startDate, endDate, halfDay, reason: reason.trim() }),
    );
    onClose();
    return undefined;
  };

  return (
    <Modal
      open
      title="Ask for leave"
      subtitle={manager ? `${manager.firstName} ${manager.lastName} decides first, then HR` : 'HR decides'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={submit}>Send request</button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <Field label="Leave type" hint={LEAVE_TYPES.find((t) => t.value === leaveType)?.note}>
          <select value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)}>
            {LEAVE_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
                {t.paid ? `, ${projectedBalance(me, requests, t.value)} days left` : ', no pay'}
              </option>
            ))}
          </select>
        </Field>

        <div className="grid grid-2">
          <Field label="Start date">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (halfDay || e.target.value > endDate) setEndDate(e.target.value);
              }}
            />
          </Field>
          <Field label="End date">
            <input
              type="date"
              value={endDate}
              min={startDate}
              disabled={halfDay}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </Field>
        </div>

        <label className="check-row">
          <input
            type="checkbox"
            checked={halfDay}
            onChange={(e) => {
              setHalfDay(e.target.checked);
              if (e.target.checked) setEndDate(startDate);
            }}
          />
          Half day only
        </label>

        <Field label="Reason">
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Give your approver enough context to decide."
            maxLength={400}
          />
        </Field>

        {error && <Notice tone="danger" icon="error">{error}</Notice>}

        <Notice tone={isPaid && requested > available ? 'warn' : 'muted'} icon="calendar">
          <strong>{requested} working day{requested === 1 ? '' : 's'}</strong> requested
          {startDate && endDate && startDate !== endDate && !halfDay ? ` from ${formatPeriod(startDate, endDate, false)}` : ''}.
          {isPaid ? ` You have ${available} days left to use.` : ' This leave is not paid.'}
          <div className="tiny mt-1">
            Only your workdays count: {me.schedule.workdays.map((d) => DAY_NAMES[d]).join(', ')}.
          </div>
        </Notice>
      </div>
    </Modal>
  );
}

function OvertimeModal({
  me,
  manager,
  store,
  paidUntil,
  onSubmit,
  onClose,
}: {
  me: Employee;
  manager: Employee | undefined;
  store: { requests: WorkflowRequest[]; attendance: { employeeId: string; date: string; overtimeMinutes: number }[]; settings: { overtimeMultipliers: { regular: number; restDay: number } } };
  paidUntil: string;
  onSubmit: (request: WorkflowRequest) => void;
  onClose: () => void;
}) {
  const today = todayISO();
  const [date, setDate] = useState(today);
  const [startTime, setStartTime] = useState(me.schedule.timeOut);
  const [endTime, setEndTime] = useState(minutesToTime(((timeToMinutes(me.schedule.timeOut) ?? 1020) + 120) % 1440));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const hours = useMemo(() => {
    const s = timeToMinutes(startTime);
    const e = timeToMinutes(endTime);
    if (s === null || e === null) return 0;
    const span = e <= s ? e + 1440 - s : e - s;
    return Math.round((span / 60) * 100) / 100;
  }, [startTime, endTime]);

  const record = store.attendance.find((a) => a.employeeId === me.id && a.date === date);
  const renderedHours = record ? Math.round((record.overtimeMinutes / 60) * 100) / 100 : null;
  const isRestDay = !!date && !me.schedule.workdays.includes(dayOfWeek(date));

  const submit = () => {
    if (!date) return setError('Choose the date you worked.');
    if (date <= paidUntil) return setError(`Pay up to ${formatDate(paidUntil, 'long')} is already out. Ask HR to add earlier overtime to the next pay run.`);
    if (!startTime || !endTime || startTime === endTime) return setError('Enter a start and an end time.');
    if (hours <= 0) return setError('The end time must be after the start time.');
    if (hours > 12) return setError('An overtime claim cannot exceed 12 hours.');
    if (!reason.trim()) return setError('State the business reason for the overtime.');
    if (date > addDays(today, 30)) return setError('Overtime can only be filed up to 30 days ahead.');
    const duplicate = store.requests.some(
      (r) =>
        r.kind === 'overtime' &&
        r.employeeId === me.id &&
        r.date === date &&
        (r.status === 'approved' || r.status === 'pending_manager' || r.status === 'pending_hr'),
    );
    if (duplicate) return setError('You already have an overtime claim on that date.');

    onSubmit(createOvertimeRequest({ employee: me, manager, date, startTime, endTime, hours, reason: reason.trim() }));
    onClose();
    return undefined;
  };

  return (
    <Modal
      open
      title="Claim overtime"
      subtitle="Overtime is paid once it is approved"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={submit}>Send request</button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <Field label="Date" hint={isRestDay ? 'This is your rest day, so the higher rate applies.' : undefined}>
          <input type="date" value={date} max={addDays(today, 30)} onChange={(e) => setDate(e.target.value)} />
        </Field>

        <div className="grid grid-2">
          <Field label="Start time">
            <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </Field>
          <Field label="End time">
            <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </Field>
        </div>

        <Field label="Reason">
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What work required the extra hours?"
            maxLength={400}
          />
        </Field>

        {error && <Notice tone="danger" icon="error">{error}</Notice>}

        <Notice tone="muted" icon="timer">
          Claiming <strong>{hours} hour{hours === 1 ? '' : 's'}</strong>.
          {renderedHours !== null && (
            <> The terminal shows <strong>{renderedHours} hours</strong> past your shift that day.</>
          )}
          <div className="tiny mt-1">
            You are paid for hours that were both approved and worked, at{' '}
            {store.settings.overtimeMultipliers.regular}× on a regular day and{' '}
            {store.settings.overtimeMultipliers.restDay}× on a rest day.
          </div>
        </Notice>
      </div>
    </Modal>
  );
}
