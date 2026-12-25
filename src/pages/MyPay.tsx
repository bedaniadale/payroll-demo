/** What an employee sees first: the latest payslip and how it adds up. */

import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import { EmptyState, Figures, Notice, PageHead } from '../components/ui';
import { EmployerShare, PayslipLines } from '../components/PayslipView';
import { accountFor } from '../domain/payout';
import { comparePay, signedMoney } from '../domain/review';
import { payslipPDF, verificationCode } from '../lib/pdf';
import { classNames, formatDate, formatPeriod, money, round2, sum, todayISO } from '../lib/utils';

export default function MyPay() {
  const { db, currentUser } = useStore();
  const me = currentUser!;
  const released = useMemo(
    () => db.payrollRuns
      .filter((r) => r.status === 'paid')
      .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))
      .flatMap((run) => { const slip = run.payslips.find((p) => p.employeeId === me.id); return slip ? [{ run, slip }] : []; }),
    [db.payrollRuns, me.id],
  );
  const [picked, setPicked] = useState<string | null>(null);
  const index = Math.max(0, released.findIndex((r) => r.run.id === picked));
  const current = released[index];
  const coming = db.payrollRuns.find((r) => r.status !== 'paid' && r.payslips.some((p) => p.employeeId === me.id));

  if (!current) {
    return (
      <>
        <PageHead title={`Hello, ${me.firstName}`} />
        <EmptyState icon="payslips" title="No payslips yet" message="Your first payslip appears here once HR releases a pay run that includes you." action={<Link className="btn" to="/me/hours">See my hours</Link>} />
      </>
    );
  }

  const account = accountFor(current.slip, me);
  const change = comparePay(current.slip, released[index + 1]?.slip);
  const upcoming = current.run.payDate > todayISO();
  const year = todayISO().slice(0, 4);
  const thisYear = released.filter((r) => r.run.payDate.startsWith(year));
  const total = (pick: (s: typeof current.slip) => number) => money(round2(sum(thisYear, (r) => pick(r.slip))));
  const deducted = (codes: string[]) => (s: typeof current.slip) => sum(s.deductions.filter((d) => codes.includes(d.code)), (d) => d.amount);

  return (
    <>
      <PageHead title={`Hello, ${me.firstName}`}>
        {coming && coming.periodEnd < todayISO()
          ? `Pay for ${formatPeriod(coming.periodStart, coming.periodEnd, false)} is being checked. Pay day is ${formatDate(coming.payDate, 'long')}.`
          : index === 0 ? 'Your latest payslip is below.' : 'You are looking at an earlier payslip.'}
      </PageHead>
      <div className="grid grid-side" style={{ gap: 32 }}>
        <div className="stack">
          <section>
            <div className="row-between row-wrap" style={{ alignItems: 'flex-end', gap: 16 }}>
              <div>
                <p className="muted">Take-home pay for {formatPeriod(current.run.periodStart, current.run.periodEnd)}</p>
                <p className="my-net">{money(current.slip.netPay)}</p>
                <p className="mt-1">
                  {current.slip.netPay <= 0 ? 'Nothing to pay out. Deductions came to as much as pay or more.' : (
                    <>
                      {upcoming ? 'Arrives' : 'Paid'} {formatDate(current.run.payDate, 'long')}
                      {account ? ` in your ${account.name} account ending ${account.accountNo.slice(-4)}` : ' in cash or by cheque'}
                    </>
                  )}
                </p>
              </div>
              <button type="button" className="btn primary big" onClick={() => void payslipPDF(me, current.slip, current.run, db.settings)}>Download PDF</button>
            </div>
            {change.before && (
              <p className="mt-2">
                <strong className={classNames(change.diff > 0 && 'pos', change.diff < 0 && 'neg')}>{signedMoney(change.diff)}</strong>
                {' '}compared with the payslip before. <span className="muted">{change.reason}.</span>
              </p>
            )}
          </section>
          <section className="card"><div className="card-body">
            <PayslipLines slip={current.slip} />
            <div className="payslip-net"><span>Take-home pay</span><strong>{money(current.slip.netPay)}</strong></div>
            <EmployerShare slip={current.slip} />
            <p className="muted small mt-3">{current.run.reference}, code {verificationCode(current.run.id, me.id)}. Something looks wrong? Tell HR within 5 working days of pay day.</p>
          </div></section>
        </div>
        <aside className="stack">
          <section className="card">
            <header className="card-header"><h2>Your payslips</h2></header>
            {released.map((r, i) => (
              <button key={r.run.id} type="button" className={classNames('issue', i === index && 'is-open')} style={{ gridTemplateColumns: '1fr auto' }} aria-pressed={i === index} onClick={() => setPicked(r.run.id)}>
                <strong>{formatPeriod(r.run.periodStart, r.run.periodEnd, false)}</strong>
                <span className="strong">{money(r.slip.netPay)}</span>
                <span className="what" style={{ gridColumn: '1 / 3' }}>Pay day {formatDate(r.run.payDate)}</span>
              </button>
            ))}
          </section>
          {thisYear.length > 0 && (
            <section>
              <h2 className="mb-2">Shown here for {year}</h2>
              <Figures items={[
                { label: 'Gross pay', value: total((s) => s.grossPay) },
                { label: 'Take-home', value: total((s) => s.netPay) },
                { label: 'Tax', value: total(deducted(['WTAX'])) },
                { label: 'SSS, PhilHealth, Pag-IBIG', value: total(deducted(['SSS', 'PHIC', 'HDMF'])) },
              ]} />
              <p className="muted small mt-2">Adds up the {thisYear.length === 1 ? 'payslip' : `${thisYear.length} payslips`} in this demo.</p>
            </section>
          )}
          {me.loans.length > 0 && <Notice tone="muted">{me.loans.map((l) => `${l.label}: ${money(l.remaining)} left to pay.`).join(' ')}</Notice>}
        </aside>
      </div>
    </>
  );
}
