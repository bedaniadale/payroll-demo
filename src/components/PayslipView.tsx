/** On-screen payslip, laid out like the PDF. */

import React from 'react';
import type { CompanySettings, Employee, PayrollRun, PayslipComputation } from '../types';
import { paidInto } from '../domain/payout';
import { verificationCode } from '../lib/pdf';
import { formatDate, formatPeriod, money } from '../lib/utils';
import { fullName, KeyValue } from './ui';

export function PayslipLines({ slip }: { slip: PayslipComputation }) {
  const list = (title: string, items: PayslipComputation['earnings'], totalLabel: string, total: number) => (
    <section>
      <h3 className="mb-2">{title}</h3>
      {items.map((i) => (
        <div className="slip-row" key={i.code + i.label}>
          <span>{i.label}{i.detail && <small>{i.detail}</small>}</span>
          <span className="amt">{money(i.amount)}</span>
        </div>
      ))}
      <div className="slip-row total"><span>{totalLabel}</span><span className="amt">{money(total)}</span></div>
    </section>
  );
  return (
    <div className="grid grid-2" style={{ gap: 32 }}>
      {list('What you earned', slip.earnings, 'Gross pay', slip.grossPay)}
      {list('What was taken off', slip.deductions, 'Total deductions', slip.totalDeductions)}
    </div>
  );
}

export function PayslipView({ employee, slip, run, settings }: { employee: Employee; slip: PayslipComputation; run: PayrollRun; settings: CompanySettings }) {
  return (
    <div>
      <header className="payslip-head">
        <span className="brand-mark" aria-hidden>{settings.logoText}</span>
        <div>
          <strong>{settings.companyName}</strong>
          <div className="small muted">{settings.address}</div>
          <div className="small muted">TIN {settings.tin}</div>
        </div>
        <div className="small muted">{run.reference}<br />Code {verificationCode(run.id, employee.id)}</div>
      </header>
      <div className="grid grid-2" style={{ gap: '0 32px', padding: '16px 0 24px', borderTop: '1px solid var(--line)' }}>
        <KeyValue items={[
          ['Employee', fullName(employee)],
          ['Number', employee.employeeNo],
          ['Job', employee.position],
          ['Paid into', paidInto(slip, employee)],
        ]} />
        <KeyValue items={[
          ['Pay period', formatPeriod(run.periodStart, run.periodEnd)],
          ['Pay day', formatDate(run.payDate, 'long')],
          ['Days worked', `${slip.daysPresent}${slip.daysAbsent ? `, ${slip.daysAbsent} absent` : ''}`],
          ['Overtime paid', `${slip.overtimeHours} hours`],
        ]} />
      </div>
      <PayslipLines slip={slip} />
      <div className="payslip-net"><span>Take-home pay</span><strong>{money(slip.netPay)}</strong></div>
      <EmployerShare slip={slip} />
    </div>
  );
}

export function EmployerShare({ slip }: { slip: PayslipComputation }) {
  return (
    <div className="mt-3">
      <h3>Paid by the company on top</h3>
      <p className="small muted mb-2">These are not taken from your pay.</p>
      {[...slip.employerCost, { code: '13', label: '13th month pay set aside', amount: slip.thirteenthMonthAccrual }].map((e) => (
        <div className="slip-row" key={e.code}><span>{e.label}</span><span className="amt">{money(e.amount)}</span></div>
      ))}
    </div>
  );
}
