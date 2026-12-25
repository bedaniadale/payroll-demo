/** Employee self-service profile: personal details, IDs and own documents. */

import React, { useMemo, useState } from 'react';
import { useStore } from '../store/AppStore';
import { Avatar, DataTable, EmptyState, Field, FormProblems, KeyValue, Modal, fullName, type Column } from '../components/ui';
import { History } from './EmployeeDetail';
import type { EmployeeDocument } from '../types';
import { resolveRates } from '../domain/payroll';
import { checkBank, cleanBank, type BankAccount } from '../domain/payout';
import { BankFields } from '../components/BankBits';
import { computeStatutory } from '../domain/statutory';
import { getBlob } from '../store/persistence';
import {
  bytes,
  DAY_NAMES,
  formatDate,
  formatTime,
  money,
  round2,
  tenureFrom,
  titleCase,
} from '../lib/utils';

export default function MyProfile() {
  const { db, currentUser, saveEmployee, employeeById } = useStore();
  const me = currentUser!;
  const [editing, setEditing] = useState(false);

  const manager = me.managerId ? employeeById(me.managerId) : undefined;
  const rates = resolveRates(me, db.settings, db.settings.payCycle === 'monthly' ? 'monthly' : 'semi_monthly_2');
  const statutory = useMemo(
    () => computeStatutory(rates.monthlyRate, round2(rates.monthlyRate + me.compensation.taxableAllowance)),
    [rates.monthlyRate, me.compensation.taxableAllowance],
  );

  const download = (doc: EmployeeDocument) => {
    const dataUrl = getBlob(doc.blobKey);
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = doc.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const docColumns: Column<EmployeeDocument>[] = [
    { key: 'name', header: 'Document', render: (d) => <><strong>{d.name}</strong><div className="small muted">{titleCase(d.category)}, {bytes(d.sizeBytes)}</div></> },
    { key: 'expires', header: 'Expires', wide: true, render: (d) => (d.expiresOn ? formatDate(d.expiresOn) : <span className="muted">No expiry</span>) },
    { key: 'actions', header: '', align: 'right', render: (d) => <button type="button" className="btn" onClick={() => download(d)}>Download</button> },
  ];
  const nil = 'Not on file';

  return (
    <>
      <header className="profile-head">
        <Avatar employee={me} size="xl" />
        <div>
          <h1>{fullName(me)}</h1>
          <p>{me.position}, {me.department}</p>
          <p className="muted">
            {me.employeeNo}. With Northwind {tenureFrom(me.dateHired)}.{manager && ` Reports to ${fullName(manager)}.`}
          </p>
        </div>
        <button type="button" className="btn primary" onClick={() => setEditing(true)}>Update contact or bank</button>
      </header>
      <div className="stack">
        <section className="card"><div className="card-body grid grid-2" style={{ gap: 32 }}>
          <section>
            <h2 className="mb-2">Personal</h2>
            <KeyValue items={[
              ['Birth date', formatDate(me.birthDate, 'long')],
              ['Civil status', titleCase(me.civilStatus)],
              ['Dependents', me.dependents],
              ['Address', me.address || nil],
              ['Mobile', me.phone || nil],
              ['Email', me.email],
              ['Paid into', me.bank.accountNo ? `${me.bank.name} ending ${me.bank.accountNo.slice(-4)}` : 'Cash or cheque, no bank account on file'],
            ]} />
          </section>
          <section>
            <h2 className="mb-2">Government numbers</h2>
            <KeyValue items={[
              ['SSS', me.govIds.sss || nil],
              ['PhilHealth', me.govIds.philhealth || nil],
              ['Pag-IBIG', me.govIds.pagibig || nil],
              ['TIN', me.govIds.tin || nil],
              ['Your share', `${money(statutory.totalEmployee)} a month in contributions`],
            ]} />
            <p className="small muted mt-2">Need a correction here or to your job details? Ask HR.</p>
          </section>
          <section>
            <h2 className="mb-2">Schedule</h2>
            <KeyValue items={[
              ['Shift', `${formatTime(me.schedule.timeIn)} to ${formatTime(me.schedule.timeOut)}`],
              ['Workdays', me.schedule.workdays.map((d) => DAY_NAMES[d]).join(', ')],
              ['Break', `${me.schedule.breakMinutes} minutes, unpaid`],
              ['Grace period', `${me.schedule.graceMinutes} minutes`],
            ]} />
          </section>
          <section>
            <h2 className="mb-2">Work history</h2>
            <History events={me.employmentHistory} />
          </section>
        </div></section>
        <section className="card">
          <header className="card-header"><h2>My documents</h2></header>
          <DataTable columns={docColumns} rows={me.documents} rowKey={(d) => d.id} empty={<EmptyState icon="documents" title="No documents yet" message="Your contract and certificates appear here once HR adds them." />} />
        </section>
      </div>

      {editing && (
        <ContactModal
          phone={me.phone}
          address={me.address}
          civilStatus={me.civilStatus}
          dependents={me.dependents}
          bank={me.bank}
          onClose={() => setEditing(false)}
          onSave={(patch) => {
            saveEmployee({
              ...me,
              phone: patch.phone,
              address: patch.address,
              civilStatus: patch.civilStatus,
              dependents: patch.dependents,
              bank: patch.bank,
            });
            setEditing(false);
          }}
        />
      )}
    </>
  );
}

interface ContactPatch {
  phone: string;
  address: string;
  civilStatus: 'single' | 'married' | 'widowed' | 'separated';
  dependents: number;
  bank: BankAccount;
}

function ContactModal({
  phone: initialPhone,
  address: initialAddress,
  civilStatus: initialCivil,
  dependents: initialDependents,
  bank: initialBank,
  onClose,
  onSave,
}: ContactPatch & { onClose: () => void; onSave: (patch: ContactPatch) => void }) {
  const [phone, setPhone] = useState(initialPhone);
  const [address, setAddress] = useState(initialAddress);
  const [civilStatus, setCivilStatus] = useState(initialCivil);
  const [dependents, setDependents] = useState(initialDependents);
  const [bank, setBank] = useState(initialBank);
  const [tried, setTried] = useState(0);
  const problems: { phone?: string; dependents?: string; bankName?: string; accountNo?: string } = {
    ...(!phone.trim() && { phone: 'Enter a mobile number.' }),
    ...(!(Number.isInteger(dependents) && dependents >= 0 && dependents <= 20) && { dependents: 'Enter 0 to 20.' }),
    ...checkBank(bank),
  };
  const shown = tried ? problems : {};

  const submit = () => {
    if (Object.keys(problems).length > 0) { setTried((n) => n + 1); return; }
    onSave({
      phone: phone.trim(),
      address: address.trim(),
      civilStatus,
      dependents,
      bank: cleanBank(bank),
    });
  };

  return (
    <Modal
      open
      title="Update contact details"
      subtitle="HR sees changes right away"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={submit}>Save</button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <div className="grid grid-2">
          <Field label="Mobile number" error={shown.phone}><input type="tel" maxLength={120} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="Civil status">
            <select value={civilStatus} onChange={(e) => setCivilStatus(e.target.value as ContactPatch['civilStatus'])}>
              <option value="single">Single</option>
              <option value="married">Married</option>
              <option value="widowed">Widowed</option>
              <option value="separated">Separated</option>
            </select>
          </Field>
        </div>
        <Field label="Home address"><input type="text" maxLength={120} value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <div className="grid grid-3">
          <Field label="Dependents" error={shown.dependents}>
            <input type="number" min={0} max={20} value={dependents} onChange={(e) => setDependents(Number(e.target.value))} />
          </Field>
          <BankFields bank={bank} onChange={setBank} errors={shown} />
        </div>
        <FormProblems count={tried ? Object.keys(problems).length : 0} attempt={tried} />
      </div>
    </Modal>
  );
}
