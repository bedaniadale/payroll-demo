/** Step 3: where the money goes, what was checked, and the approval itself. */

import React from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../../store/AppStore';
import { Notice, fullName } from '../../components/ui';
import { Icon } from '../../components/icons';
import { PaidAnotherWay } from '../../components/BankBits';
import { splitPayout } from '../../domain/payout';
import { daysWithoutHours, type Issue } from '../../domain/review';
import { hoursAreIn, runTotals } from '../../domain/payroll';
import type { PayrollRun } from '../../types';
import type { StepKey } from '../PayRun';
import { addDays, formatDate, formatDay, money, plural, round2, sum } from '../../lib/utils';

export function StepApprove({ run, before, issues, go }: { run: PayrollRun; before?: PayrollRun; issues: Issue[]; go: (s: StepKey) => void }) {
  const { db, setRunStatus } = useStore();
  const totals = runTotals(run.payslips);
  const approved = run.status !== 'computed' && run.status !== 'draft';
  const split = splitPayout(run.payslips, db.employees);
  const noHours = approved ? [] : daysWithoutHours(db, run);
  const must = issues.filter((i) => i.mustFix);
  const worth = issues.filter((i) => !i.mustFix);
  const ee = (code: string) => round2(sum(run.payslips, (p) => sum(p.deductions.filter((d) => d.code === code), (d) => d.amount)));
  const er = (...codes: string[]) => round2(sum(run.payslips, (p) => sum(p.employerCost.filter((d) => codes.includes(d.code)), (d) => d.amount)));
  const loans = round2(sum(run.payslips, (p) => sum(p.deductions.filter((d) => d.code.startsWith('LOAN_')), (d) => d.amount)));
  const agencies = [
    { name: 'SSS', share: ee('SSS'), company: er('SSS_ER', 'EC') },
    { name: 'PhilHealth', share: ee('PHIC'), company: er('PHIC_ER') },
    { name: 'Pag-IBIG', share: ee('HDMF'), company: er('HDMF_ER') },
  ];
  const tax = ee('WTAX');
  const cost = round2(totals.net + tax + loans + sum(agencies, (a) => a.share + a.company));
  const big = before
    ? run.payslips.filter((p) => {
      const last = before.payslips.find((x) => x.employeeId === p.employeeId);
      return last && Math.abs((p.netPay - last.netPay) / last.netPay) >= 0.1;
    }).length
    : 0;
  const approver = db.employees.find((e) => e.id === run.approvedBy);
  const complete = approved || hoursAreIn(run);

  return (
    <div className="two">
      <section className="card">
        <header className="card-header"><h2>Where the money goes</h2></header>
        <div className="card-body">
          <table className="sum">
            <tbody>
              <tr><th scope="row">Bank transfers to {plural(split.bank.length, 'person', 'people')}<small>Take-home pay, arrives {formatDate(run.payDate, 'long')}</small></th><td>{money(split.bankTotal)}</td></tr>
              {split.other.length > 0 && <tr><th scope="row">Cash or cheque to {plural(split.other.length, 'person', 'people')}<small>Take-home pay, no bank account on file</small></th><td>{money(split.otherTotal)}</td></tr>}
              {split.owing.length > 0 && <tr><th scope="row">Not paid out to {plural(split.owing.length, 'person', 'people')}<small>Deductions are higher than pay</small></th><td>{money(split.owingTotal)}</td></tr>}
              {agencies.map((a) => (
                <tr key={a.name}><th scope="row">{a.name}<small>{money(a.share)} from staff, {money(a.company)} from the company</small></th><td>{money(round2(a.share + a.company))}</td></tr>
              ))}
              <tr><th scope="row">BIR withholding tax</th><td>{money(tax)}</td></tr>
              {loans > 0 && <tr><th scope="row">Loan repayments</th><td>{money(loans)}</td></tr>}
              <tr className="total"><th scope="row">Total cost of this pay run</th><td>{money(cost)}</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="col">
        <h2>{approved ? 'Approved' : 'Before you approve'}</h2>
        <ul className="ticks">
          {!complete && (
            <li className="bad">
              <Icon name="warning" size={20} />
              <span>Hours come in until {formatDate(run.periodEnd, 'long')}. You can approve from {formatDate(addDays(run.periodEnd, 1), 'long')}.</span>
            </li>
          )}
          <li className={must.length ? 'bad' : 'ok'}>
            <Icon name={must.length ? 'warning' : 'success'} size={20} />
            <span>{must.length
              ? <>{plural(must.length, 'missing time-out')} still to fix: {must.map((i) => i.employee.firstName).join(', ')}. <a href="#hours" onClick={(e) => { e.preventDefault(); go('hours'); }}>Fix now</a></>
              : `Every shift${complete ? '' : ' so far'} has a time in and a time out.`}
            </span>
          </li>
          {noHours.length > 0 && (
            <li className="soft">
              <Icon name="info" size={20} />
              <span>
                No hours on file for {noHours.slice(0, 3).map(formatDay).join('; ')}{noHours.length > 3 && ` and ${plural(noHours.length - 3, 'more day')}`}.
                {' '}Monthly staff would be paid as if they worked. <Link to="/hours/import">Import the device file</Link>
              </span>
            </li>
          )}
          <li className={worth.length ? 'soft' : 'ok'}>
            <Icon name={worth.length ? 'info' : 'success'} size={20} />
            <span>{worth.length
              ? <>{plural(worth.length, 'item')} worth checking will go through unpaid. <a href="#hours" onClick={(e) => { e.preventDefault(); go('hours'); }}>Look again</a></>
              : 'Overtime, leave and absences are settled.'}
            </span>
          </li>
          <li className="soft">
            <Icon name="info" size={20} />
            <span>{big
              ? <>{plural(big, 'person has', 'people have')} pay that moved 10% or more. <a href="#pay" onClick={(e) => { e.preventDefault(); go('pay'); }}>Review them</a></>
              : 'Nobody’s pay moved by 10% or more.'}
            </span>
          </li>
        </ul>

        <PaidAnotherWay split={split} released={run.status === 'paid'} payDate={run.payDate} />

        {approved ? (
          <>
            <Notice tone="ok">
              {approver ? fullName(approver) : 'HR'} approved this run on {formatDate(run.approvedAt?.slice(0, 10), 'long')}.
              {run.status === 'approved' && ' Any change to hours or pay will ask for approval again.'}
            </Notice>
            <div className="fix-actions" style={{ marginTop: 0 }}>
              <button type="button" className="btn primary big" onClick={() => go('release')}>
                {run.status === 'paid' ? 'See released payslips' : 'Continue to release'}
              </button>
              {run.status === 'approved' && <button type="button" className="btn big" onClick={() => setRunStatus(run.id, 'computed')}>Undo approval</button>}
            </div>
          </>
        ) : (
          <div>
            <button type="button" className="btn primary big" disabled={must.length > 0 || !complete} onClick={() => { setRunStatus(run.id, 'approved'); go('release'); }}>
              Approve {money(cost)}
            </button>
            <p className="muted small mt-2">Nothing is paid or shown to staff until you release payslips.</p>
          </div>
        )}
      </section>
    </div>
  );
}
