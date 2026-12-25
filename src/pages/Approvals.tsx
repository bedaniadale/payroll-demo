/** Leave and overtime waiting for a decision. First page for managers. */

import React, { useMemo, useState } from 'react';
import { useStore } from '../store/AppStore';
import { EmptyState, Field, Modal, Notice, PageHead, Search, Tabs, fullName } from '../components/ui';
import { RequestRow, requestSearchText } from '../components/RequestViews';
import { inboxFor, projectedBalance } from '../domain/workflow';
import type { WorkflowRequest } from '../types';
import { hoursFromMinutes, plural, round2 } from '../lib/utils';

type TabKey = 'inbox' | 'others' | 'decided';

export default function Approvals() {
  const { db, currentUser, decideRequest, employeeById, directReports } = useStore();
  const me = currentUser!;
  const [tab, setTab] = useState<TabKey>('inbox');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | 'leave' | 'overtime'>('all');
  const [rejecting, setRejecting] = useState<WorkflowRequest | null>(null);

  const scope = useMemo(
    () => new Set((me.role === 'hr' ? db.employees.filter((e) => e.id !== me.id) : directReports(me.id)).map((e) => e.id)),
    [db.employees, directReports, me],
  );
  const inbox = useMemo(() => inboxFor(db.requests, me, db.employees), [db.requests, db.employees, me]);
  const inboxIds = new Set(inbox.map((r) => r.id));
  const newest = (a: WorkflowRequest, b: WorkflowRequest) => b.filedAt.localeCompare(a.filedAt);
  const lists: Record<TabKey, WorkflowRequest[]> = {
    inbox,
    others: db.requests.filter((r) => scope.has(r.employeeId) && r.status.startsWith('pending') && !inboxIds.has(r.id)).sort(newest),
    decided: db.requests.filter((r) => scope.has(r.employeeId) && r.approvals.some((s) => s.approverId === me.id && s.decision !== 'pending')).sort(newest),
  };
  const q = query.trim().toLowerCase();
  const shown = lists[tab]
    .filter((r) => kind === 'all' || r.kind === kind)
    .filter((r) => !q || requestSearchText(r, employeeById(r.employeeId)).includes(q));

  const note = (r: WorkflowRequest): React.ReactNode => {
    const e = employeeById(r.employeeId);
    if (!e || !inboxIds.has(r.id)) return null;
    if (r.kind === 'overtime') {
      const paid = db.payrollRuns.find((x) => x.status === 'paid' && r.date >= x.periodStart && r.date <= x.periodEnd);
      if (paid) return <p className="small muted">Pay for that day is already out, so approving this will not change it.</p>;
      const day = db.attendance.find((a) => a.employeeId === r.employeeId && a.date === r.date);
      if (!day) return <p className="small muted">No device record for that day yet.</p>;
      const worked = round2(hoursFromMinutes(day.overtimeMinutes));
      return <p className="small muted">The terminal shows {worked} hours past the shift. Pay covers {Math.min(worked, r.hours)} hours if approved.</p>;
    }
    const left = r.leaveType === 'unpaid' ? null : projectedBalance(e, db.requests, r.leaveType);
    const away = db.requests.filter((x) => x.kind === 'leave' && x.id !== r.id && x.status === 'approved' && x.employeeId !== r.employeeId
      && scope.has(x.employeeId) && x.startDate <= r.endDate && x.endDate >= r.startDate).length;
    return (
      <p className="small muted">
        {left === null ? 'Unpaid leave.' : `${plural(left, 'day')} of credit left after this.`}{' '}
        {away ? `${plural(away, 'other person is', 'other people are')} away then.` : 'Nobody else is away then.'}
      </p>
    );
  };

  return (
    <>
      <PageHead title={me.role === 'manager' ? `Requests from your team` : 'Requests'}>
        {inbox.length ? `${plural(inbox.length, 'request')} waiting for you.` : 'Nothing is waiting for you.'}
        {me.role === 'manager' ? ' Once you approve, HR gives the final yes.' : ' Approved overtime goes straight into the open pay run.'}
      </PageHead>
      <section className="card">
        <Tabs
          tabs={[
            { value: 'inbox', label: 'Waiting for you', count: lists.inbox.length },
            { value: 'others', label: 'Waiting for others', count: lists.others.length },
            { value: 'decided', label: 'Decided by you', count: lists.decided.length },
          ]}
          value={tab}
          onChange={setTab}
        />
        {lists[tab].length > 4 && (
          <div className="filter-bar">
            <Search label="Find a request" placeholder="Name, reason or date" value={query} onChange={setQuery} />
            <Field label="Type">
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="all">Leave and overtime</option>
                <option value="leave">Leave</option>
                <option value="overtime">Overtime</option>
              </select>
            </Field>
          </div>
        )}
        {shown.length === 0 ? (
          <EmptyState
            icon="approvals"
            title={tab === 'inbox' && !q ? 'You are all caught up' : 'No requests here'}
            message={tab === 'inbox' && !q ? 'New leave and overtime requests will show up here.' : 'Try another tab or clear the search.'}
          />
        ) : shown.map((r) => (
          <RequestRow
            key={r.id}
            request={r}
            employee={employeeById(r.employeeId)}
            note={note(r)}
            actions={inboxIds.has(r.id) ? (
              <>
                <button type="button" className="btn" onClick={() => setRejecting(r)}>Reject</button>
                <button type="button" className="btn primary" onClick={() => decideRequest(r.id, 'approved', '')}>Approve</button>
              </>
            ) : undefined}
          />
        ))}
      </section>
      {rejecting && (
        <RejectModal
          name={(() => { const e = employeeById(rejecting.employeeId); return e ? fullName(e) : 'them'; })()}
          onClose={() => setRejecting(null)}
          onConfirm={(reason) => { decideRequest(rejecting.id, 'rejected', reason); setRejecting(null); }}
        />
      )}
    </>
  );
}

function RejectModal({ name, onClose, onConfirm }: { name: string; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  return (
    <Modal
      open
      title={`Reject request from ${name}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn danger" onClick={() => (reason.trim() ? onConfirm(reason.trim()) : setError('Write a short reason first.'))}>Reject request</button>
        </>
      )}
    >
      <div className="col">
        <Field label="Reason" error={error || undefined}>
          <textarea value={reason} maxLength={400} onChange={(e) => { setReason(e.target.value); setError(''); }} />
        </Field>
        <Notice tone="muted">They will see this reason next to their request.</Notice>
      </div>
    </Modal>
  );
}
