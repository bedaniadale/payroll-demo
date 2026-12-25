/** An employee's own daily record. */

import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import { Field, Notice, PageHead } from '../components/ui';
import { AttendanceTable, HoursSummary } from '../components/AttendanceViews';
import { formatPeriod, formatTime, plural, todayISO } from '../lib/utils';

export default function MyHours() {
  const { db, currentUser } = useStore();
  const me = currentUser!;
  const today = todayISO();
  const mine = useMemo(() => db.attendance.filter((a) => a.employeeId === me.id), [db.attendance, me.id]);

  // Cut-offs that have hours in them, newest first.
  const periods = useMemo(() => {
    const keys = new Map<string, { start: string; end: string }>();
    for (const a of mine) {
      const first = Number(a.date.slice(8)) <= 15;
      const ym = a.date.slice(0, 7);
      const last = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0).getDate();
      keys.set(`${ym}-${first ? 1 : 2}`, first ? { start: `${ym}-01`, end: `${ym}-15` } : { start: `${ym}-16`, end: `${ym}-${last}` });
    }
    return [...keys.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [mine]);
  const [key, setKey] = useState(periods[0]?.[0] ?? '');
  const range = periods.find((p) => p[0] === key)?.[1];
  const records = range ? mine.filter((a) => a.date >= range.start && a.date <= range.end) : [];
  const missing = records.filter((r) => r.flags.includes('no_time_out')).length;

  return (
    <>
      <PageHead
        title="My hours"
        actions={periods.length > 0 && (
          <Field label="Cut-off">
            <select value={key} onChange={(e) => setKey(e.target.value)}>
              {periods.map(([k, p]) => <option key={k} value={k}>{formatPeriod(p.start, p.end)}{p.end >= today ? ' (now)' : ''}</option>)}
            </select>
          </Field>
        )}
      >
        Your shift is {formatTime(me.schedule.timeIn)} to {formatTime(me.schedule.timeOut)}.
      </PageHead>
      <div className="stack">
        {missing > 0 && <Notice tone="warn">{plural(missing, 'day has', 'days have')} no time-out. HR will set the time before your pay is approved.</Notice>}
        <HoursSummary records={records} />
        <section className="card"><AttendanceTable records={records} emptyTitle="No hours yet" emptyMessage="Your days appear here after the terminal file is imported." /></section>
        <p className="muted small">Worked past your shift? <Link to="/me/requests">Claim overtime</Link> so it can be paid.</p>
      </div>
    </>
  );
}
