/** Shared attendance rendering used by the personal, team and company views. */

import React from 'react';
import type { AttendanceRecord, Employee } from '../types';
import { Badge, DataTable, EmptyState, Figures, Person, type Column, type Tone } from './ui';
import { formatDay, formatDuration, formatTime, hoursFromMinutes, plural, round2, sum } from '../lib/utils';

/** The one thing worth saying about a day, worst first. */
export function dayVerdict(r: AttendanceRecord): { text: string; tone: Tone } {
  const has = (f: AttendanceRecord['flags'][number]) => r.flags.includes(f);
  if (has('absent')) return { text: 'Absent', tone: 'danger' };
  if (has('no_time_out')) return { text: 'No time-out', tone: 'danger' };
  if (has('on_leave')) return { text: 'On leave', tone: 'brand' };
  if (has('late')) return { text: `Late ${formatDuration(r.lateMinutes)}`, tone: 'warn' };
  if (has('undertime')) return { text: `Left ${formatDuration(r.undertimeMinutes)} early`, tone: 'warn' };
  if (r.dayType === 'rest_day') return { text: 'Rest day work', tone: 'muted' };
  if (r.dayType !== 'regular') return { text: 'Holiday work', tone: 'muted' };
  return { text: 'On time', tone: 'ok' };
}

export function summarize(records: AttendanceRecord[]) {
  const count = (f: AttendanceRecord['flags'][number]) => records.filter((r) => r.flags.includes(f)).length;
  return {
    present: records.filter((r) => r.timeIn && !r.flags.includes('absent')).length,
    late: count('late'),
    absent: count('absent'),
    onLeave: count('on_leave'),
    missing: count('no_time_out'),
    lateMinutes: sum(records, (r) => r.lateMinutes),
    undertimeMinutes: sum(records, (r) => r.undertimeMinutes),
    regularHours: round2(hoursFromMinutes(sum(records, (r) => r.regularMinutes))),
    overtimeHours: round2(hoursFromMinutes(sum(records, (r) => r.overtimeMinutes))),
    nightDiffHours: round2(hoursFromMinutes(sum(records, (r) => r.nightDiffMinutes))),
  };
}

export function HoursSummary({ records }: { records: AttendanceRecord[] }) {
  const s = summarize(records);
  return (
    <Figures items={[
      { label: 'Days worked', value: s.present, note: `${s.absent} absent, ${s.onLeave} on leave` },
      { label: 'Regular hours', value: s.regularHours },
      { label: 'Past shift end', value: s.overtimeHours, note: 'Paid once approved' },
      ...(s.nightDiffHours ? [{ label: 'Night hours', value: s.nightDiffHours }] : []),
      { label: 'Late', value: s.lateMinutes ? formatDuration(s.lateMinutes) : 'None', note: s.late ? plural(s.late, 'day') : undefined },
    ]} />
  );
}

export function AttendanceTable({
  records, employees, onRowClick, emptyTitle = 'No hours for these dates', emptyMessage = 'Choose a wider date range.',
}: {
  records: AttendanceRecord[];
  employees?: Employee[];
  onRowClick?: (record: AttendanceRecord) => void;
  emptyTitle?: string;
  emptyMessage?: string;
}) {
  const byId = new Map((employees ?? []).map((e) => [e.id, e]));
  const nil = <span className="muted">None</span>;
  const columns: Column<AttendanceRecord>[] = [
    { key: 'date', header: 'Date', sortValue: (r) => r.date, render: (r) => <span className="nowrap">{formatDay(r.date)}</span> },
    ...(employees ? [{
      key: 'employee', header: 'Employee', sortValue: (r: AttendanceRecord) => byId.get(r.employeeId)?.firstName ?? '',
      render: (r: AttendanceRecord) => { const e = byId.get(r.employeeId); return e ? <Person employee={e} size="sm" /> : r.employeeId; },
    }] : []),
    { key: 'shift', header: 'Shift', wide: 'desktop', render: (r) => <span className="muted nowrap">{r.scheduledIn ? `${formatTime(r.scheduledIn)} to ${formatTime(r.scheduledOut)}` : r.dayType === 'rest_day' ? 'Rest day' : 'Holiday'}</span> },
    { key: 'in', header: 'In', align: 'right', wide: !!employees, render: (r) => (r.timeIn ? formatTime(r.timeIn) : nil) },
    { key: 'out', header: 'Out', align: 'right', wide: !!employees, render: (r) => (r.timeOut ? formatTime(r.timeOut) : r.timeIn ? <strong className="neg">Missing</strong> : nil) },
    { key: 'worked', header: 'Worked', align: 'right', wide: true, sortValue: (r) => r.workedMinutes, render: (r) => (r.workedMinutes ? formatDuration(r.workedMinutes) : nil) },
    { key: 'ot', header: 'Past shift', align: 'right', wide: true, sortValue: (r) => r.overtimeMinutes, render: (r) => (r.overtimeMinutes ? formatDuration(r.overtimeMinutes) : nil) },
    {
      key: 'status', header: 'Result',
      render: (r) => { const v = dayVerdict(r); return <span className="chip-row"><Badge tone={v.tone}>{v.text}</Badge>{r.flags.includes('manual_edit') && <Badge>Corrected</Badge>}</span>; },
    },
  ];
  return (
    <DataTable
      columns={columns}
      rows={records}
      rowKey={(r) => r.id}
      onRowClick={onRowClick}
      rowLabel={(r) => `Correct hours for ${byId.get(r.employeeId)?.firstName ?? ''} on ${formatDay(r.date)}`}
      initialSort={{ key: 'date', direction: 'desc' }}
      empty={<EmptyState icon="calendar" title={emptyTitle} message={emptyMessage} />}
    />
  );
}
