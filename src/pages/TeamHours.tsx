/** A manager's view of their direct reports' hours. */

import React, { useMemo, useState } from 'react';
import { useStore } from '../store/AppStore';
import { DataTable, EmptyState, Field, Modal, PageHead, Person, fullName, type Column } from '../components/ui';
import { AttendanceTable, HoursSummary, summarize } from '../components/AttendanceViews';
import type { AttendanceRecord, Employee } from '../types';
import { addDays, downloadCSV, formatDay, formatDuration, todayISO } from '../lib/utils';

type Row = ReturnType<typeof summarize> & { employee: Employee; records: AttendanceRecord[] };

export default function TeamHours() {
  const { db, currentUser, directReports } = useStore();
  const me = currentUser!;
  const today = todayISO();
  const [start, setStart] = useState(addDays(today, -14));
  const [end, setEnd] = useState(addDays(today, -1));
  const [open, setOpen] = useState<string | null>(null);

  const rows = useMemo<Row[]>(
    () => directReports(me.id).map((employee) => {
      const records = db.attendance.filter((a) => a.employeeId === employee.id && a.date >= start && a.date <= end);
      return { employee, records, ...summarize(records) };
    }),
    [db.attendance, directReports, me.id, start, end],
  );
  const away = db.requests.filter((r) => r.kind === 'leave' && r.status === 'approved' && r.startDate <= today && r.endDate >= today && rows.some((x) => x.employee.id === r.employeeId));
  const none = <span className="muted">None</span>;

  const columns: Column<Row>[] = [
    { key: 'name', header: 'Employee', sortValue: (r) => fullName(r.employee), render: (r) => <Person employee={r.employee} /> },
    { key: 'days', header: 'Days worked', align: 'right', sortValue: (r) => r.present, render: (r) => r.present },
    { key: 'hours', header: 'Regular hours', align: 'right', wide: true, sortValue: (r) => r.regularHours, render: (r) => r.regularHours },
    { key: 'ot', header: 'Past shift', align: 'right', wide: true, sortValue: (r) => r.overtimeHours, render: (r) => (r.overtimeHours ? `${r.overtimeHours} hr` : none) },
    { key: 'late', header: 'Late', align: 'right', sortValue: (r) => r.lateMinutes, render: (r) => (r.lateMinutes ? formatDuration(r.lateMinutes) : none) },
    { key: 'absent', header: 'Absent', align: 'right', wide: true, sortValue: (r) => r.absent, render: (r) => (r.absent ? <strong className="neg">{r.absent}</strong> : none) },
    { key: 'missing', header: 'No time-out', align: 'right', wide: true, sortValue: (r) => r.missing, render: (r) => (r.missing ? <strong className="neg">{r.missing}</strong> : none) },
  ];
  const detail = rows.find((r) => r.employee.id === open);

  const exportCsv = () => downloadCSV(
    [
      ['Employee no.', 'Name', 'Days worked', 'Regular hours', 'Hours past shift', 'Late (min)', 'Absent', 'No time-out'],
      ...rows.map((r) => [r.employee.employeeNo, fullName(r.employee), r.present, r.regularHours, r.overtimeHours, r.lateMinutes, r.absent, r.missing]),
    ],
    `team-hours-${start}-to-${end}.csv`,
  );

  return (
    <>
      <PageHead title="Team hours" actions={<button type="button" className="btn" onClick={exportCsv}>Export CSV</button>}>
        {away.length ? `Away today: ${away.map((r) => db.employees.find((e) => e.id === r.employeeId)?.firstName).join(', ')}.` : 'Nobody on your team is on leave today.'}
      </PageHead>
      <section className="card">
        <div className="filter-bar">
          <Field label="From"><input type="date" value={start} max={end} onChange={(e) => e.target.value && setStart(e.target.value)} /></Field>
          <Field label="To"><input type="date" value={end} min={start} onChange={(e) => e.target.value && setEnd(e.target.value)} /></Field>
        </div>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.employee.id}
          rowLabel={(r) => `See days for ${fullName(r.employee)}`}
          onRowClick={(r) => setOpen(r.employee.id)}
          initialSort={{ key: 'name', direction: 'asc' }}
          empty={<EmptyState icon="team" title="Nobody reports to you yet" message="HR can set this on each employee's record." />}
        />
      </section>
      {detail && (
        <Modal open size="lg" title={fullName(detail.employee)} subtitle={`${formatDay(start)} to ${formatDay(end)}`} onClose={() => setOpen(null)}>
          <div className="col"><HoursSummary records={detail.records} /><div className="card"><AttendanceTable records={detail.records} /></div></div>
        </Modal>
      )}
    </>
  );
}
