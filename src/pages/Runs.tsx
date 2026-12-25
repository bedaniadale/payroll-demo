/** Every pay run, newest first. */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import { Badge, ConfirmDialog, DataTable, EmptyState, PageHead, type Column } from '../components/ui';
import { runTotals } from '../domain/payroll';
import type { PayrollRun } from '../types';
import { registerPDF } from '../lib/pdf';
import { formatDate, formatPeriod, money } from '../lib/utils';

export default function Runs() {
  const { db, deletePayrollRun } = useStore();
  const navigate = useNavigate();
  const [removing, setRemoving] = useState<PayrollRun | null>(null);

  const columns: Column<PayrollRun>[] = [
    { key: 'period', header: 'Cut-off', sortValue: (r) => r.periodEnd, render: (r) => <strong>{formatPeriod(r.periodStart, r.periodEnd)}</strong> },
    { key: 'pay', header: 'Pay day', wide: true, sortValue: (r) => r.payDate, render: (r) => formatDate(r.payDate) },
    { key: 'people', header: 'People', align: 'right', wide: true, render: (r) => r.payslips.length },
    { key: 'gross', header: 'Gross pay', align: 'right', wide: true, sortValue: (r) => runTotals(r.payslips).gross, render: (r) => money(runTotals(r.payslips).gross) },
    { key: 'net', header: 'Take-home', align: 'right', sortValue: (r) => runTotals(r.payslips).net, render: (r) => money(runTotals(r.payslips).net) },
    {
      key: 'status', header: 'Status',
      render: (r) => (r.status === 'paid' ? <Badge tone="ok">Released</Badge> : r.status === 'approved' ? <Badge tone="brand">Approved</Badge> : <Badge tone="warn">In progress</Badge>),
    },
    {
      key: 'actions', header: '', align: 'right', wide: true,
      render: (r) => (
        <span className="row" style={{ justifyContent: 'flex-end' }}>
          {r.status !== 'paid' && db.payrollRuns.length > 1 && (
            <button type="button" className="btn ghost" onClick={(e) => { e.stopPropagation(); setRemoving(r); }}>Delete</button>
          )}
          <button type="button" className="btn" onClick={(e) => { e.stopPropagation(); void registerPDF(r, db.employees, db.settings); }}>Register PDF</button>
        </span>
      ),
    },
  ];

  return (
    <>
      <PageHead title="Past pay runs">Open one to see its payslips, or save the register for your records.</PageHead>
      <section className="card">
        <DataTable
          columns={columns}
          rows={db.payrollRuns}
          rowKey={(r) => r.id}
          rowLabel={(r) => `Open pay run for ${formatPeriod(r.periodStart, r.periodEnd)}`}
          onRowClick={(r) => navigate(`/runs/${r.id}`)}
          initialSort={{ key: 'period', direction: 'desc' }}
          empty={<EmptyState icon="money" title="No pay runs yet" message="Your first pay run will appear here." />}
        />
      </section>
      <ConfirmDialog
        open={!!removing}
        title="Delete this pay run?"
        message="Hours and requests stay as they are. You can start the run again from the released run before it."
        confirmLabel="Delete pay run"
        tone="danger"
        onCancel={() => setRemoving(null)}
        onConfirm={() => { if (removing) deletePayrollRun(removing.id); setRemoving(null); }}
      />
    </>
  );
}
