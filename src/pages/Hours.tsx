/** Company-wide daily records, with correction and export. */

import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { correctedRecord, previewPayslip, useStore } from '../store/AppStore';
import { Avatar, Field, Modal, Notice, PageHead, Search, Tabs, fullName } from '../components/ui';
import { AttendanceTable } from '../components/AttendanceViews';
import { DayStrip, PayEffect } from '../components/PayBits';
import { Icon } from '../components/icons';
import { approvedOvertimeOn } from '../domain/review';
import type { AttendanceRecord } from '../types';
import { addDays, dateRange, downloadCSV, formatDate, formatFullDay, todayISO } from '../lib/utils';

type View = 'all' | 'problems' | 'missing';
const PROBLEMS = ['late', 'undertime', 'absent', 'no_time_out'] as const;

export default function Hours() {
  const { db, recomputeAttendance } = useStore();
  const today = todayISO();
  const openRun = db.payrollRuns.find((r) => r.status !== 'paid');
  const [view, setView] = useState<View>('all');
  const [start, setStart] = useState(openRun?.periodStart ?? addDays(today, -13));
  const [end, setEnd] = useState(today);
  const [department, setDepartment] = useState('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<AttendanceRecord | null>(null);

  const inRange = useMemo(() => {
    const byId = new Map(db.employees.map((e) => [e.id, e]));
    const q = query.trim().toLowerCase();
    return db.attendance.filter((a) => {
      const e = byId.get(a.employeeId);
      return !!e && a.date >= start && a.date <= end
        && (department === 'all' || e.department === department)
        && `${fullName(e)} ${e.employeeNo} ${e.position}`.toLowerCase().includes(q);
    });
  }, [db.attendance, db.employees, start, end, department, query]);

  const views: Record<View, AttendanceRecord[]> = {
    all: inRange,
    problems: inRange.filter((a) => PROBLEMS.some((f) => a.flags.includes(f))),
    missing: inRange.filter((a) => a.flags.includes('no_time_out')),
  };
  const rows = views[view];

  const exportCsv = () => {
    const byId = new Map(db.employees.map((e) => [e.id, e]));
    downloadCSV(
      [
        ['Date', 'Employee no.', 'Name', 'Department', 'Shift in', 'Shift out', 'Time in', 'Time out', 'Worked (min)', 'Regular (min)', 'Overtime (min)', 'Night (min)', 'Late (min)', 'Undertime (min)', 'Corrected', 'Note'],
        ...rows.map((a) => {
          const e = byId.get(a.employeeId)!;
          return [a.date, e.employeeNo, fullName(e), e.department, a.scheduledIn ?? '', a.scheduledOut ?? '', a.timeIn ?? '', a.timeOut ?? '',
            a.workedMinutes, a.regularMinutes, a.overtimeMinutes, a.nightDiffMinutes, a.lateMinutes, a.undertimeMinutes,
            a.flags.includes('manual_edit') ? 'Yes' : '', a.note ?? ''];
        }),
      ],
      `hours-${start}-to-${end}.csv`,
    );
  };

  return (
    <>
      <PageHead
        title="Hours"
        actions={(
          <>
            <button type="button" className="btn" onClick={exportCsv} disabled={!rows.length}>Export CSV</button>
            <button type="button" className="btn" onClick={() => recomputeAttendance(dateRange(start, end))}>Recalculate</button>
            <Link className="btn primary" to="/hours/import"><Icon name="import" size={17} /> Import device file</Link>
          </>
        )}
      >
        Choose a day to correct it. Pay in the open run updates by itself.
      </PageHead>
      <section className="card">
        <Tabs
          tabs={[
            { value: 'all', label: 'All days', count: views.all.length },
            { value: 'problems', label: 'Late, early or absent', count: views.problems.length },
            { value: 'missing', label: 'Missing time-out', count: views.missing.length },
          ]}
          value={view}
          onChange={setView}
        />
        <div className="filter-bar">
          <Search label="Find someone" placeholder="Name, job or number" value={query} onChange={setQuery} />
          <Field label="From"><input type="date" value={start} max={end} onChange={(e) => e.target.value && setStart(e.target.value)} /></Field>
          <Field label="To"><input type="date" value={end} min={start} onChange={(e) => e.target.value && setEnd(e.target.value)} /></Field>
          <Field label="Department">
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="all">All departments</option>
              {[...new Set(db.employees.map((e) => e.department))].sort().map((d) => <option key={d}>{d}</option>)}
            </select>
          </Field>
        </div>
        <AttendanceTable
          records={rows.slice(0, 200)}
          employees={db.employees}
          onRowClick={setEditing}
          emptyTitle={view === 'missing' ? 'No missing time-outs' : undefined}
          emptyMessage={view === 'missing' ? 'Every shift in these dates has a time in and a time out.' : 'Choose a wider date range or clear the search.'}
        />
        {rows.length > 200 && <div className="card-footer muted small">Showing the latest 200 of {rows.length} days. Narrow the dates to see the rest.</div>}
      </section>
      {editing && <CorrectDay key={editing.id} record={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CorrectDay({ record, onClose }: { record: AttendanceRecord; onClose: () => void }) {
  const { db, correctAttendance } = useStore();
  const employee = db.employees.find((e) => e.id === record.employeeId)!;
  const [timeIn, setTimeIn] = useState(record.timeIn ?? '');
  const [timeOut, setTimeOut] = useState(record.timeOut ?? '');
  const [note, setNote] = useState(record.note ?? '');
  const [error, setError] = useState('');
  const covering = db.payrollRuns.find((r) => record.date >= r.periodStart && record.date <= r.periodEnd);
  const locked = covering?.status === 'paid';
  const overtime = approvedOvertimeOn(db.requests, employee.id, record.date);
  const now = covering?.payslips.find((p) => p.employeeId === employee.id);
  const after = useMemo(
    () => (covering && now ? previewPayslip(db, covering, correctedRecord(db, record, timeIn, timeOut, note)) : null),
    [db, covering, now, record, timeIn, timeOut, note],
  );
  const changed = timeIn !== (record.timeIn ?? '') || timeOut !== (record.timeOut ?? '');

  const save = () => {
    if (timeOut && !timeIn) return setError('Enter a time in as well, or clear both to mark the day absent.');
    if (timeIn && !timeOut) return setError('Enter a time out as well.');
    if (!note.trim()) return setError('Say why the hours were changed. It is kept with the record.');
    if (correctAttendance(record, timeIn, timeOut, note.trim())) onClose();
    return undefined;
  };

  return (
    <Modal
      open
      title={locked ? 'Hours are locked' : 'Correct hours'}
      subtitle={`${fullName(employee)}, ${formatFullDay(record.date)}`}
      onClose={onClose}
      size={locked ? 'md' : 'lg'}
      footer={locked ? <button type="button" className="btn primary" onClick={onClose}>Close</button> : (
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={save} disabled={!changed}>Save hours</button>
        </>
      )}
    >
      <div className="col">
        <div className="row"><Avatar employee={employee} size="lg" /><div style={{ flex: 1, minWidth: 0 }}>{record.flags.includes('on_leave') ? <p>On approved leave this day.</p> : <p className="muted">{employee.position}, {employee.department}</p>}</div></div>
        <DayStrip employee={employee} record={record} timeIn={timeIn || null} timeOut={timeOut || null} approvedOvertime={overtime} />
        {locked && covering ? (
          <Notice tone="muted">This day was paid in the run released on {formatDate((covering.releasedAt ?? covering.payDate).slice(0, 10), 'long')}. Add any difference to the open pay run instead.</Notice>
        ) : (
          <div className="fix-grid" style={{ marginTop: 0 }}>
            <div className="col" style={{ gap: 14 }}>
              <div className="grid grid-2" style={{ gap: 12 }}>
                <Field label="Time in"><input type="time" value={timeIn} onChange={(e) => { setTimeIn(e.target.value); setError(''); }} /></Field>
                <Field label="Time out"><input type="time" value={timeOut} onChange={(e) => { setTimeOut(e.target.value); setError(''); }} /></Field>
              </div>
              <Field label="Reason" error={error || undefined}>
                <textarea value={note} maxLength={300} placeholder="For example: terminal was offline, checked with the gate logbook" onChange={(e) => { setNote(e.target.value); setError(''); }} />
              </Field>
            </div>
            {now && after
              ? <PayEffect now={now} after={after} name={employee.firstName} />
              : <Notice tone="muted">This day is not in a pay run yet. It will count when the next run starts.</Notice>}
          </div>
        )}
      </div>
    </Modal>
  );
}
