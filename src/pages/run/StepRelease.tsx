/** Step 4: release payslips, then the files payroll needs afterwards. */

import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../../store/AppStore';
import { DataTable, Modal, Notice, Person, fullName, type Column } from '../../components/ui';
import { Icon } from '../../components/icons';
import { PayslipView } from '../../components/PayslipView';
import { hoursAreIn, periodAfter, runReference } from '../../domain/payroll';
import { bankFileRows, paidInto, splitPayout } from '../../domain/payout';
import { PaidAnotherWay } from '../../components/BankBits';
import type { PayrollRun, PayslipComputation } from '../../types';
import type { StepKey } from '../PayRun';
import { payslipPDF, registerPDF } from '../../lib/pdf';
import { addDays, downloadCSV, formatDate, formatPeriod, money, plural } from '../../lib/utils';

export function StepRelease({ run, go, onRunOpened }: { run: PayrollRun; go: (s: StepKey) => void; onRunOpened: (id: string) => void }) {
  const { db, setRunStatus, switchPerson, createPayrollRun, notify } = useStore();
  const navigate = useNavigate();
  const [sent, setSent] = useState<number | null>(null);
  const [open, setOpen] = useState<PayslipComputation | null>(null);
  const timer = useRef<number>();
  const total = run.payslips.length;
  const paid = run.status === 'paid';
  const split = splitPayout(run.payslips, db.employees);
  useEffect(() => () => window.clearInterval(timer.current), []);

  const release = () => {
    let n = 0;
    setSent(0);
    timer.current = window.setInterval(() => {
      n += 1;
      setSent(n);
      if (n >= total) {
        window.clearInterval(timer.current);
        setSent(null);
        setRunStatus(run.id, 'paid');
      }
    }, 70);
  };

  const person = (id: string) => db.employees.find((e) => e.id === id);
  const showcase = person([...(run.fixes ?? [])].filter((f) => f.delta > 0).sort((a, b) => b.delta - a.delta)[0]?.employeeId ?? 'emp_009') ?? db.employees[8];

  const bankFile = () => {
    downloadCSV(bankFileRows(run, db.employees), `bank-transfers-${run.reference}.csv`);
    notify(`Bank transfer file saved: ${plural(split.bank.length, 'person', 'people')}, ${money(split.bankTotal)}.`);
  };

  // The cut-off after this one, for starting the next run.
  const next = periodAfter(run, db.settings.payCycle, db.holidays);
  const nextRun = db.payrollRuns.find((r) => r.periodStart === next.periodStart);
  const nextComplete = hoursAreIn(next);
  const startNext = () => {
    const made = createPayrollRun(next, runReference(next), '');
    if (made) onRunOpened(made.id);
  };

  const columns: Column<PayslipComputation>[] = [
    {
      key: 'name', header: 'Employee', sortValue: (s) => { const e = person(s.employeeId); return e ? fullName(e) : ''; },
      render: (s) => { const e = person(s.employeeId); return e ? <Person employee={e} secondary={e.email} /> : s.employeeId; },
    },
    {
      key: 'bank', header: 'Paid into', wide: true,
      render: (s) => paidInto(s, person(s.employeeId)),
    },
    { key: 'net', header: 'Take-home', align: 'right', sortValue: (s) => s.netPay, render: (s) => <strong>{money(s.netPay)}</strong> },
    { key: 'state', header: 'Payslip', wide: true, render: () => (paid ? <span className="pos">Released</span> : <span className="muted">Not released</span>) },
    { key: 'act', header: '', align: 'right', render: (s) => <button type="button" className="btn" onClick={() => setOpen(s)}>View</button> },
  ];
  const viewed = open && person(open.employeeId);

  return (
    <div className="stack">
      {paid ? (
        <div className="done">
          <Icon name="success" size={34} />
          <div>
            <h2>Payslips are out to {plural(total, 'person', 'people')}</h2>
            <p>
              {money(split.bankTotal)} is set to arrive{split.other.length > 0 && ` in ${plural(split.bank.length, 'bank account')}`} on {formatDate(run.payDate, 'long')}.
              {split.other.length > 0 && ` ${money(split.otherTotal)} goes out in cash or by cheque.`} Everyone can now open their payslip.
            </p>
          </div>
          <button type="button" className="btn primary big" onClick={() => { switchPerson(showcase.id); navigate('/'); }}>
            See it as {showcase.firstName}
          </button>
        </div>
      ) : run.status === 'approved' ? (
        <section className="card">
          <div className="card-body row-between row-wrap">
            <div style={{ flex: '1 1 320px' }}>
              <h2>Ready to release {plural(total, 'payslip')}</h2>
              <p className="muted">Each person sees only their own. Hours for this cut-off are locked after this.</p>
            </div>
            {sent === null
              ? <button type="button" className="btn primary big" onClick={release}>Release payslips</button>
              : (
                <div style={{ flex: '0 1 300px' }} role="status">
                  <p className="strong mb-2">Releasing {sent} of {total}</p>
                  <div className="progress"><div style={{ width: `${(sent / total) * 100}%` }} /></div>
                </div>
              )}
          </div>
        </section>
      ) : (
        <Notice tone="warn">
          This run has to be approved before payslips can go out.{' '}
          <a href="#approve" onClick={(e) => { e.preventDefault(); go('approve'); }}>Go to approval</a>
        </Notice>
      )}

      {(paid || run.status === 'approved') && <PaidAnotherWay split={split} released={paid} payDate={run.payDate} />}

      <section className="card">
        <header className="card-header">
          <div className="card-title"><h2>Payslips</h2></div>
          <div className="card-header-actions">
            <button type="button" className="btn" onClick={() => void registerPDF(run, db.employees, db.settings)}>Payroll register (PDF)</button>
            <button type="button" className="btn" onClick={bankFile} disabled={run.status === 'computed' || !split.bank.length}>Bank transfer file</button>
          </div>
        </header>
        <DataTable columns={columns} rows={run.payslips} rowKey={(s) => s.employeeId} initialSort={{ key: 'name', direction: 'asc' }} />
      </section>

      {paid && (
        <section className="row-between row-wrap">
          <div>
            <h2>Next: {formatPeriod(next.periodStart, next.periodEnd)}</h2>
            <p className="muted">
              {nextRun ? 'This pay run is already open.' : nextComplete ? 'All hours are in and ready to check.' : `Hours come in until ${formatDate(next.periodEnd, 'long')}. You can start checking now and approve from ${formatDate(addDays(next.periodEnd, 1), 'long')}.`}
            </p>
          </div>
          <button type="button" className="btn" onClick={() => (nextRun ? onRunOpened(nextRun.id) : startNext())}>
            {nextRun ? 'Open that pay run' : nextComplete ? 'Start next pay run' : 'Start checking hours'}
          </button>
        </section>
      )}
      <p className="muted small">Demo: no emails or bank transfers are sent. Payslips appear inside this app.</p>

      {open && viewed && (
        <Modal
          open
          size="lg"
          title={`Payslip for ${fullName(viewed)}`}
          subtitle={formatPeriod(run.periodStart, run.periodEnd)}
          onClose={() => setOpen(null)}
          footer={<button type="button" className="btn primary" onClick={() => void payslipPDF(viewed, open, run, db.settings)}>Download PDF</button>}
        >
          <PayslipView employee={viewed} slip={open} run={run} settings={db.settings} />
        </Modal>
      )}
    </div>
  );
}
