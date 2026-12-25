/** Bank account fields, and the list of people who are paid another way. */

import React, { useState } from 'react';
import { useStore } from '../store/AppStore';
import { checkBank, cleanBank, type BankAccount, type PayoutSplit } from '../domain/payout';
import type { Employee } from '../types';
import { formatDate, money, plural, round2 } from '../lib/utils';
import { Field, FormProblems, Modal, fullName } from './ui';

export function BankFields({ bank, onChange, errors }: {
  bank: BankAccount;
  onChange: (bank: BankAccount) => void;
  errors: { bankName?: string; accountNo?: string };
}) {
  return (
    <>
      <Field label="Bank" error={errors.bankName}>
        <input type="text" maxLength={60} value={bank.name} onChange={(e) => onChange({ ...bank, name: e.target.value })} />
      </Field>
      <Field label="Account number" hint="10 to 16 digits" error={errors.accountNo}>
        <input type="text" inputMode="numeric" autoComplete="off" maxLength={40} value={bank.accountNo} onChange={(e) => onChange({ ...bank, accountNo: e.target.value })} />
      </Field>
    </>
  );
}

function AddAccount({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const { saveEmployee } = useStore();
  const [bank, setBank] = useState(employee.bank);
  const [tried, setTried] = useState(0);
  const found = checkBank(bank);
  const problems = bank.name.trim() || bank.accountNo.trim() ? found : { bankName: 'Enter the name of the bank.', accountNo: 'Enter the account number.' };
  const count = Object.keys(problems).length;
  const save = () => {
    if (count) { setTried((n) => n + 1); return; }
    saveEmployee({ ...employee, bank: cleanBank(bank) });
    onClose();
  };
  return (
    <Modal
      open
      title="Add bank account"
      subtitle={`${fullName(employee)}, ${employee.employeeNo}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={save}>Save account</button>
        </>
      )}
    >
      <div className="col" style={{ gap: 14 }}>
        <div className="grid grid-2"><BankFields bank={bank} onChange={setBank} errors={tried ? problems : {}} /></div>
        <FormProblems count={tried ? count : 0} attempt={tried} />
      </div>
    </Modal>
  );
}

/** Shown only when the bank file does not cover everyone. Its rows add up to the take-home pay. */
export function PaidAnotherWay({ split, released, payDate }: { split: PayoutSplit; released: boolean; payDate: string }) {
  const { db } = useStore();
  const [adding, setAdding] = useState<Employee | null>(null);
  const { bank, other, owing } = split;
  if (!other.length && !owing.length) return null;
  return (
    <section className="card">
      <header className="card-header"><h2>{other.length ? `${plural(other.length, 'person needs', 'people need')} cash or a cheque` : 'Nothing to pay out'}</h2></header>
      <div className="card-body">
        {other.length > 0 && (
          <p className="mb-2">
            {released
              ? `No bank account was on file when this run was released, so they are not in the bank transfer file. Pay them by ${formatDate(payDate, 'long')}. An account added now is used from the next pay run.`
              : 'No bank account is on file, so they are left out of the bank transfer file. Pay them another way, or add an account.'}
          </p>
        )}
        <ul className="payees">
          {other.map(({ slip, employee }) => {
            const now = db.employees.find((e) => e.id === slip.employeeId);
            return (
              <li key={slip.employeeId}>
                <span>{employee ? fullName(employee) : slip.employeeId}</span>
                <strong>{money(slip.netPay)}</strong>
                {now && (now.bank.accountNo ? <span className="muted">Account added</span> : <button type="button" className="btn" onClick={() => setAdding(now)}>Add account</button>)}
              </li>
            );
          })}
          {owing.map(({ slip, employee }) => (
            <li key={slip.employeeId}>
              <span>{employee ? fullName(employee) : slip.employeeId}<small>Deductions are higher than pay, so nothing goes out.{!released && ' Check their hours.'}</small></span>
              <strong className="neg">{money(slip.netPay)}</strong>
            </li>
          ))}
        </ul>
        <table className="sum">
          <tbody>
            <tr><th scope="row">Bank transfer file, {plural(bank.length, 'person', 'people')}</th><td>{money(split.bankTotal)}</td></tr>
            {other.length > 0 && <tr><th scope="row">Cash or cheque, {plural(other.length, 'person', 'people')}</th><td>{money(split.otherTotal)}</td></tr>}
            {owing.length > 0 && <tr><th scope="row">Not paid out, {plural(owing.length, 'person', 'people')}</th><td>{money(split.owingTotal)}</td></tr>}
            <tr className="total"><th scope="row">Total take-home pay</th><td>{money(round2(split.bankTotal + split.otherTotal + split.owingTotal))}</td></tr>
          </tbody>
        </table>
      </div>
      {adding && <AddAccount employee={adding} onClose={() => setAdding(null)} />}
    </section>
  );
}
