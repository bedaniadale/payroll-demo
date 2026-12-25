/**
 * Employee document & information hub: profile, compensation, attendance,
 * filings, uploaded contracts and the full employment history.
 */

import React, { useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import { checkEmployee, visibleProblems } from '../domain/employeeForm';
import { FormProblems,
  Avatar,
  Badge,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Field,
  Figures,
  KeyValue,
  Modal,
  Notice,
  Tabs,
  fullName,
  type Column,
} from '../components/ui';
import { AttendanceTable, HoursSummary } from '../components/AttendanceViews';
import { RequestRow } from '../components/RequestViews';
import { payslipPDF } from '../lib/pdf';
import type { Employee, EmployeeDocument, EmploymentEvent, LeaveType, LoanDeduction } from '../types';
import { resolveRates } from '../domain/payroll';
import { cleanBank } from '../domain/payout';
import { computeStatutory, computeWithholdingTax } from '../domain/statutory';
import { BankFields } from '../components/BankBits';
import { LEAVE_TYPES, YEARLY_LEAVE } from '../domain/workflow';
import { fileToDataUrl, getBlob } from '../store/persistence';
import { Icon } from '../components/icons';
import {
  addDays,
  ageFrom,
  bytes,
  DAY_NAMES,
  formatDate,
  formatPeriod,
  formatTime,
  money,
  round2,
  tenureFrom,
  titleCase,
  todayISO,
  uid,
} from '../lib/utils';

type TabKey = 'profile' | 'compensation' | 'attendance' | 'requests' | 'documents' | 'history';

const DOC_CATEGORIES: EmployeeDocument['category'][] = ['contract', 'government_id', 'certificate', 'medical', 'clearance', 'other'];
const MAX_DOC_BYTES = 1.5 * 1024 * 1024;

export default function EmployeeDetail() {
  const { employeeId } = useParams();
  const { db, saveEmployee, addDocument, removeDocument, addEmploymentEvent } = useStore();

  const employee = db.employees.find((e) => e.id === employeeId);
  const [tab, setTab] = useState<TabKey>('profile');
  const [editing, setEditing] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [eventOpen, setEventOpen] = useState(false);
  const [viewing, setViewing] = useState<{ doc: EmployeeDocument; url: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<EmployeeDocument | null>(null);

  const records = useMemo(
    () =>
      employee
        ? db.attendance.filter((a) => a.employeeId === employee.id).sort((a, b) => b.date.localeCompare(a.date))
        : [],
    [db.attendance, employee],
  );
  const recentRecords = useMemo(() => {
    const cutoff = addDays(todayISO(), -45);
    return records.filter((r) => r.date >= cutoff);
  }, [records]);

  const requests = useMemo(
    () =>
      employee
        ? db.requests.filter((r) => r.employeeId === employee.id).sort((a, b) => b.filedAt.localeCompare(a.filedAt))
        : [],
    [db.requests, employee],
  );

  const payslips = useMemo(
    () =>
      employee
        ? db.payrollRuns
            .map((run) => ({ run, slip: run.payslips.find((p) => p.employeeId === employee.id) }))
            .filter((x): x is { run: (typeof db.payrollRuns)[number]; slip: NonNullable<(typeof x)['slip']> } => !!x.slip)
        : [],
    [db.payrollRuns, employee],
  );

  if (!employee) {
    return (
      <EmptyState
        icon="search"
        title="Employee not found"
        message="The demo may have been reset since this link was made."
        action={<Link className="btn primary" to="/employees">See all employees</Link>}
      />
    );
  }

  const rates = resolveRates(employee, db.settings, db.settings.payCycle === 'monthly' ? 'monthly' : 'semi_monthly_2');
  const monthlyComp = round2(rates.monthlyRate + employee.compensation.taxableAllowance);
  const statutory = computeStatutory(rates.monthlyRate, monthlyComp);
  const manager = employee.managerId ? db.employees.find((e) => e.id === employee.managerId) : undefined;
  const reports = db.employees.filter((e) => e.managerId === employee.id);

  const handleUpload = async (file: File, category: EmployeeDocument['category'], expiresOn: string) => {
    const dataUrl = await fileToDataUrl(file);
    addDocument(
      employee.id,
      {
        name: file.name,
        category,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        uploadedAt: new Date().toISOString(),
        uploadedBy: 'HR',
        expiresOn: expiresOn || undefined,
      },
      dataUrl,
    );
  };

  const openDocument = (doc: EmployeeDocument) => {
    const url = getBlob(doc.blobKey);
    if (url) setViewing({ doc, url });
  };

  const downloadDocument = (doc: EmployeeDocument) => {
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
    { key: 'name', header: 'Document', sortValue: (d) => d.name, render: (d) => <><strong>{d.name}</strong><div className="small muted">{titleCase(d.category)}, {bytes(d.sizeBytes)}</div></> },
    { key: 'uploaded', header: 'Added', wide: true, sortValue: (d) => d.uploadedAt, render: (d) => formatDate(d.uploadedAt.slice(0, 10)) },
    {
      key: 'expires', header: 'Expires', wide: true,
      render: (d) => (d.expiresOn
        ? <Badge tone={d.expiresOn < todayISO() ? 'danger' : d.expiresOn < addDays(todayISO(), 60) ? 'warn' : 'muted'}>{formatDate(d.expiresOn)}</Badge>
        : <span className="muted">No expiry</span>),
    },
    {
      key: 'actions', header: '', align: 'right',
      render: (d) => (
        <span className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
          {/^(image\/|application\/pdf|text\/)/.test(d.mimeType) && <button type="button" className="btn" onClick={() => openDocument(d)}>View</button>}
          <button type="button" className="btn" onClick={() => downloadDocument(d)}>Download</button>
          <button type="button" className="btn ghost icon" onClick={() => setConfirmDelete(d)} aria-label={`Delete ${d.name}`}><Icon name="trash" size={17} /></button>
        </span>
      ),
    },
  ];

  const nil = 'Not on file';
  const block = (title: string, items: [React.ReactNode, React.ReactNode][]) => (
    <section><h2 className="mb-2">{title}</h2><KeyValue items={items} /></section>
  );

  return (
    <>
      <p className="mb-2"><Link to="/employees">All employees</Link></p>
      <header className="profile-head">
        <Avatar employee={employee} size="xl" />
        <div>
          <h1>{fullName(employee)}</h1>
          <p>{employee.position}, {employee.department}</p>
          <p className="muted">
            {employee.employeeNo}. {titleCase(employee.employmentType)}, with us {tenureFrom(employee.dateHired)}.
            {manager && <> Reports to <Link to={`/employees/${manager.id}`}>{fullName(manager)}</Link>.</>}
          </p>
          {employee.status !== 'active' && <Badge tone="danger">{titleCase(employee.status)}</Badge>}
        </div>
        <div className="page-actions" style={{ flex: 'none' }}>
          <button type="button" className="btn primary" onClick={() => setEditing(true)}>Edit record</button>
        </div>
      </header>

      <section className="card">
        <Tabs
          tabs={[
            { value: 'profile', label: 'Details' },
            { value: 'compensation', label: 'Pay' },
            { value: 'attendance', label: 'Hours' },
            { value: 'requests', label: 'Requests', count: requests.length },
            { value: 'documents', label: 'Documents', count: employee.documents.length },
            { value: 'history', label: 'Work history' },
          ]}
          value={tab}
          onChange={setTab}
        />

        {tab === 'profile' && (
          <div className="card-body grid grid-2" style={{ gap: 32 }}>
            {block('Personal', [
              ['Full name', `${employee.firstName} ${employee.middleName} ${employee.lastName}`],
              ['Birth date', `${formatDate(employee.birthDate, 'long')}, age ${ageFrom(employee.birthDate)}`],
              ['Civil status', titleCase(employee.civilStatus)],
              ['Dependents', employee.dependents],
              ['Address', employee.address || nil],
              ['Mobile', employee.phone || nil],
              ['Email', employee.email],
            ])}
            <section>
              {block('Government and bank', [
                ['SSS', employee.govIds.sss || nil],
                ['PhilHealth', employee.govIds.philhealth || nil],
                ['Pag-IBIG', employee.govIds.pagibig || nil],
                ['TIN', employee.govIds.tin || nil],
                ['Bank', employee.bank.accountNo ? `${employee.bank.name} ${employee.bank.accountNo}` : 'Not on file, paid in cash or by cheque'],
              ])}
              {(!employee.govIds.sss || !employee.govIds.tin) && <div className="mt-2"><Notice tone="warn">SSS or TIN is missing. Add it before the next pay run so contributions can be reported.</Notice></div>}
            </section>
            {block('Schedule', [
              ['Shift', `${formatTime(employee.schedule.timeIn)} to ${formatTime(employee.schedule.timeOut)}`],
              ['Workdays', employee.schedule.workdays.map((d) => DAY_NAMES[d]).join(', ')],
              ['Break', `${employee.schedule.breakMinutes} minutes, unpaid`],
              ['Grace period', `${employee.schedule.graceMinutes} minutes`],
              ['Fingerprint ID', employee.biometricId],
              ['Card number', employee.rfid],
            ])}
            {block('Leave credits', LEAVE_TYPES.filter((t) => YEARLY_LEAVE.includes(t.value)).map((t) => [t.label, `${employee.leaveBalances[t.value] ?? 0} days`]))}
            {reports.length > 0 && block('Team', reports.map((r) => [r.position, <Link key={r.id} to={`/employees/${r.id}`}>{fullName(r)}</Link>]))}
          </div>
        )}

        {tab === 'compensation' && (
          <div className="card-body stack">
            <Figures items={[
              { label: 'Monthly rate', value: money(rates.monthlyRate), strong: true },
              { label: 'Daily rate', value: money(rates.dailyRate), note: `${db.settings.workingDaysPerYear} working days a year` },
              { label: 'Hourly rate', value: money(rates.hourlyRate) },
              { label: 'Tax-free allowance', value: money(employee.compensation.allowance) },
              { label: 'Taxable allowance', value: money(employee.compensation.taxableAllowance) },
            ]} />
            <div className="grid grid-2" style={{ gap: 32 }}>
              <section>
                <h2 className="mb-2">Contributions each month</h2>
                <table className="sum">
                  <thead><tr className="small muted"><th>For</th><td>Employee</td><td>Company</td></tr></thead>
                  <tbody>
                    <tr><th scope="row">SSS<small>Salary credit ₱{statutory.sssMSC.toLocaleString()}</small></th><td>{money(statutory.sssEmployee)}</td><td>{money(statutory.sssEmployer)}</td></tr>
                    <tr><th scope="row">Employees’ compensation</th><td className="muted">None</td><td>{money(statutory.sssEC)}</td></tr>
                    <tr><th scope="row">PhilHealth</th><td>{money(statutory.philhealthEmployee)}</td><td>{money(statutory.philhealthEmployer)}</td></tr>
                    <tr><th scope="row">Pag-IBIG</th><td>{money(statutory.pagibigEmployee)}</td><td>{money(statutory.pagibigEmployer)}</td></tr>
                    <tr className="total"><th scope="row">Total</th><td>{money(statutory.totalEmployee)}</td><td>{money(statutory.totalEmployer)}</td></tr>
                  </tbody>
                </table>
                <p className="small muted mt-2">
                  Estimated monthly tax before attendance: {money(computeWithholdingTax(Math.max(0, monthlyComp - statutory.totalEmployee), 'monthly').tax)}.
                </p>
              </section>
              <section>
                <h2 className="mb-2">Loans</h2>
                {employee.loans.length === 0 ? <p className="muted">No loans being repaid.</p> : employee.loans.map((l: LoanDeduction) => (
                  <div className="slip-row" key={l.id}>
                    <span>{l.label}<small>{money(l.amortization)} on each second cut-off, of {money(l.principal)}</small></span>
                    <strong>{money(l.remaining)} left</strong>
                  </div>
                ))}
              </section>
            </div>
            <section>
              <h2 className="mb-2">Pay runs</h2>
              <div className="card">
                <DataTable
                  columns={[
                    { key: 'p', header: 'Cut-off', render: (x) => formatPeriod(x.run.periodStart, x.run.periodEnd) },
                    { key: 'g', header: 'Gross pay', align: 'right', wide: true, render: (x) => money(x.slip.grossPay) },
                    { key: 'd', header: 'Deductions', align: 'right', wide: true, render: (x) => money(x.slip.totalDeductions) },
                    { key: 'n', header: 'Take-home', align: 'right', render: (x) => <strong>{money(x.slip.netPay)}</strong> },
                    { key: 's', header: 'Status', wide: true, render: (x) => <Badge tone={x.run.status === 'paid' ? 'ok' : 'warn'}>{x.run.status === 'paid' ? 'Released' : 'In progress'}</Badge> },
                    { key: 'a', header: '', align: 'right', render: (x) => <button type="button" className="btn" onClick={() => void payslipPDF(employee, x.slip, x.run, db.settings)}>PDF</button> },
                  ]}
                  rows={payslips}
                  rowKey={(x) => x.run.id}
                  empty={<EmptyState icon="payslips" title="Not in a pay run yet" message="They will be included in the next run after their hire date." />}
                />
              </div>
            </section>
          </div>
        )}

        {tab === 'attendance' && (
          <>
            <div className="card-body"><h2 className="mb-2">Last 45 days</h2><HoursSummary records={recentRecords} /></div>
            <AttendanceTable records={recentRecords} emptyTitle="No hours yet" emptyMessage="Import a device file that includes their fingerprint ID or card." />
          </>
        )}

        {tab === 'requests' && (requests.length === 0
          ? <EmptyState icon="inbox" title="No requests yet" message="Leave and overtime they file will be listed here." />
          : requests.map((r) => <RequestRow key={r.id} request={r} />))}

        {tab === 'documents' && (
          <>
            {employee.documents.length > 0 && (
              <div className="card-body row-between">
                <p className="muted">Contracts, IDs and certificates. The employee can download them too.</p>
                <button type="button" className="btn primary" onClick={() => setUploadOpen(true)}>Add document</button>
              </div>
            )}
            <DataTable
              columns={docColumns}
              rows={employee.documents}
              rowKey={(d) => d.id}
              initialSort={{ key: 'uploaded', direction: 'desc' }}
              empty={<EmptyState icon="documents" title="No documents yet" message="Add the signed contract, government IDs and clearances. Files stay in this browser." action={<button type="button" className="btn primary" onClick={() => setUploadOpen(true)}>Add document</button>} />}
            />
          </>
        )}

        {tab === 'history' && (
          <div className="card-body stack">
            <div className="row-between"><p className="muted">Promotions, transfers and pay changes.</p><button type="button" className="btn" onClick={() => setEventOpen(true)}>Add entry</button></div>
            <History events={employee.employmentHistory} />
          </div>
        )}
      </section>

      {viewing && (
        <Modal open size="lg" title={viewing.doc.name} onClose={() => setViewing(null)} footer={<button type="button" className="btn primary" onClick={() => downloadDocument(viewing.doc)}>Download</button>}>
          {viewing.doc.mimeType.startsWith('image/')
            ? <img src={viewing.url} alt={viewing.doc.name} style={{ maxWidth: '100%' }} />
            : <iframe title={viewing.doc.name} src={viewing.url} sandbox="" style={{ border: 0, width: '100%', height: '65vh' }} />}
        </Modal>
      )}

      {editing && (
        <EditEmployeeModal
          employee={employee}
          employees={db.employees}
          onClose={() => setEditing(false)}
          onSave={(next) => { saveEmployee(next); setEditing(false); }}
        />
      )}

      {uploadOpen && (
        <UploadModal
          onClose={() => setUploadOpen(false)}
          onUpload={async (file, category, expiresOn) => {
            await handleUpload(file, category, expiresOn);
            setUploadOpen(false);
          }}
        />
      )}

      {eventOpen && (
        <EventModal
          onClose={() => setEventOpen(false)}
          onSave={(event) => { addEmploymentEvent(employee.id, event); setEventOpen(false); }}
        />
      )}

      <ConfirmDialog
        open={!!confirmDelete}
        title="Delete document?"
        message={<>Permanently remove <strong>{confirmDelete?.name}</strong> from this employee&apos;s file? This cannot be undone.</>}
        confirmLabel="Delete"
        tone="danger"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) removeDocument(employee.id, confirmDelete.id);
          setConfirmDelete(null);
        }}
      />
    </>
  );
}

export function History({ events }: { events: EmploymentEvent[] }) {
  const past = events.filter((e) => e.date <= todayISO());
  if (past.length === 0) return <p className="muted">Nothing recorded yet.</p>;
  return (
    <div className="timeline">
      {past.map((event) => (
        <div className="timeline-item" key={event.id}>
          <p className="small muted">{formatDate(event.date, 'long')}</p>
          <h3>{event.title}</h3>
          {event.details && <p>{event.details}</p>}
          {event.newValue && <p>{event.previousValue ? `From ${event.previousValue} to ` : ''}<strong>{event.newValue}</strong></p>}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- modals */

function EditEmployeeModal({
  employee,
  employees,
  onClose,
  onSave,
}: {
  employee: Employee;
  employees: Employee[];
  onClose: () => void;
  onSave: (employee: Employee) => void;
}) {
  const [draft, setDraft] = useState<Employee>(() => JSON.parse(JSON.stringify(employee)) as Employee);
  const [tried, setTried] = useState(0);
  const others = employees.filter((e) => e.id !== draft.id);
  const problems = checkEmployee({ ...draft, ...draft.compensation, ...draft.schedule }, others);
  const shown = visibleProblems(problems, tried > 0);

  const set = (patch: Partial<Employee>) => setDraft((d) => ({ ...d, ...patch }));

  const toggleDay = (day: number) => {
    const workdays = draft.schedule.workdays.includes(day)
      ? draft.schedule.workdays.filter((d) => d !== day)
      : [...draft.schedule.workdays, day].sort();
    set({ schedule: { ...draft.schedule, workdays } });
  };

  const submit = () => {
    if (Object.keys(problems).length > 0) { setTried((n) => n + 1); return; }
    const { sss, philhealth, pagibig, tin } = draft.govIds;
    onSave({
      ...draft,
      firstName: draft.firstName.trim(),
      middleName: draft.middleName.trim(),
      lastName: draft.lastName.trim(),
      email: draft.email.trim(),
      phone: draft.phone.trim(),
      address: draft.address.trim(),
      department: draft.department.trim(),
      position: draft.position.trim(),
      biometricId: draft.biometricId.trim(),
      rfid: draft.rfid.trim(),
      bank: cleanBank(draft.bank),
      govIds: { sss: sss.trim(), philhealth: philhealth.trim(), pagibig: pagibig.trim(), tin: tin.trim() },
    });
  };

  return (
    <Modal
      open
      title="Edit employee record"
      subtitle={`${employee.firstName} ${employee.lastName}, ${employee.employeeNo}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={submit}>Save changes</button>
        </>
      }
    >
      <div className="col" style={{ gap: 16 }}>
        <div className="grid grid-3">
          <Field label="First name" error={shown.firstName}><input type="text" maxLength={120} value={draft.firstName} onChange={(e) => set({ firstName: e.target.value })} /></Field>
          <Field label="Middle name"><input type="text" maxLength={120} value={draft.middleName} onChange={(e) => set({ middleName: e.target.value })} /></Field>
          <Field label="Last name" error={shown.lastName}><input type="text" maxLength={120} value={draft.lastName} onChange={(e) => set({ lastName: e.target.value })} /></Field>
          <Field label="Email" error={shown.email}><input type="email" maxLength={120} value={draft.email} onChange={(e) => set({ email: e.target.value })} /></Field>
          <Field label="Mobile"><input type="tel" maxLength={120} value={draft.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
          <Field label="Civil status">
            <select value={draft.civilStatus} onChange={(e) => set({ civilStatus: e.target.value as Employee['civilStatus'] })}>
              <option value="single">Single</option>
              <option value="married">Married</option>
              <option value="widowed">Widowed</option>
              <option value="separated">Separated</option>
            </select>
          </Field>
        </div>

        <Field label="Address"><input type="text" maxLength={120} value={draft.address} onChange={(e) => set({ address: e.target.value })} /></Field>

        <div className="grid grid-3">
          <Field label="Department" error={shown.department}><input type="text" maxLength={120} value={draft.department} onChange={(e) => set({ department: e.target.value })} /></Field>
          <Field label="Position" error={shown.position}><input type="text" maxLength={120} value={draft.position} onChange={(e) => set({ position: e.target.value })} /></Field>
          <Field label="Employment type">
            <select value={draft.employmentType} onChange={(e) => set({ employmentType: e.target.value as Employee['employmentType'] })}>
              <option value="probationary">Probationary</option>
              <option value="regular">Regular</option>
              <option value="contractual">Contractual</option>
              <option value="part_time">Part time</option>
            </select>
          </Field>
          <Field label="Status">
            <select value={draft.status} onChange={(e) => set({ status: e.target.value as Employee['status'] })}>
              <option value="active">Active</option>
              <option value="on_leave">On leave</option>
              <option value="suspended">Suspended</option>
              <option value="resigned">Resigned</option>
            </select>
          </Field>
          <Field label="System role">
            <select value={draft.role} onChange={(e) => set({ role: e.target.value as Employee['role'] })}>
              <option value="employee">Employee</option>
              <option value="manager">Manager</option>
              <option value="hr">HR administrator</option>
            </select>
          </Field>
          <Field label="Reports to">
            <select value={draft.managerId ?? ''} onChange={(e) => set({ managerId: e.target.value || null })}>
              <option value="">Nobody</option>
              {employees.filter((e) => e.id !== draft.id).map((e) => (
                <option key={e.id} value={e.id}>{e.firstName} {e.lastName}, {e.position}</option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-4">
          <Field label="Pay basis">
            <select
              value={draft.compensation.basis}
              onChange={(e) => set({ compensation: { ...draft.compensation, basis: e.target.value as Employee['compensation']['basis'] } })}
            >
              <option value="monthly">Monthly</option>
              <option value="daily">Daily</option>
              <option value="hourly">Hourly</option>
            </select>
          </Field>
          <Field label="Base rate (₱)" error={shown.baseRate}>
            <input
              type="number"
              min={0}
              step={100}
              value={draft.compensation.baseRate}
              onChange={(e) => set({ compensation: { ...draft.compensation, baseRate: Number(e.target.value) } })}
            />
          </Field>
          <Field label="Allowance (non-taxable)" error={shown.allowance}>
            <input
              type="number"
              min={0}
              step={100}
              value={draft.compensation.allowance}
              onChange={(e) => set({ compensation: { ...draft.compensation, allowance: Number(e.target.value) } })}
            />
          </Field>
          <Field label="Allowance (taxable)" error={shown.taxableAllowance}>
            <input
              type="number"
              min={0}
              step={100}
              value={draft.compensation.taxableAllowance}
              onChange={(e) => set({ compensation: { ...draft.compensation, taxableAllowance: Number(e.target.value) } })}
            />
          </Field>
        </div>

        <div className="grid grid-4">
          <Field label="Time in" error={shown.timeIn}>
            <input type="time" value={draft.schedule.timeIn} onChange={(e) => set({ schedule: { ...draft.schedule, timeIn: e.target.value } })} />
          </Field>
          <Field label="Time out" error={shown.timeOut}>
            <input type="time" value={draft.schedule.timeOut} onChange={(e) => set({ schedule: { ...draft.schedule, timeOut: e.target.value } })} />
          </Field>
          <Field label="Break (min)" error={shown.breakMinutes}>
            <input type="number" min={0} max={180} value={draft.schedule.breakMinutes} onChange={(e) => set({ schedule: { ...draft.schedule, breakMinutes: Number(e.target.value) } })} />
          </Field>
          <Field label="Grace (min)" error={shown.graceMinutes}>
            <input type="number" min={0} max={60} value={draft.schedule.graceMinutes} onChange={(e) => set({ schedule: { ...draft.schedule, graceMinutes: Number(e.target.value) } })} />
          </Field>
        </div>

        <div>
          <div className="field-label mb-2">Workdays</div>
          <div className="row row-wrap" style={{ gap: 6 }}>
            {DAY_NAMES.map((d, i) => (
              <button
                key={d}
                type="button"
                className={`btn ${draft.schedule.workdays.includes(i) ? 'is-on' : ''}`}
                aria-pressed={draft.schedule.workdays.includes(i)}
                onClick={() => toggleDay(i)}
              >
                {d}
              </button>
            ))}
          </div>
          {shown.workdays && <span className="error-text" role="alert">{shown.workdays}</span>}
        </div>

        <div className="grid grid-2">
          <Field label="Biometric enrollment ID" error={shown.biometricId}><input type="text" maxLength={120} value={draft.biometricId} onChange={(e) => set({ biometricId: e.target.value })} /></Field>
          <Field label="RFID card number" error={shown.rfid}><input type="text" maxLength={120} value={draft.rfid} onChange={(e) => set({ rfid: e.target.value })} /></Field>
        </div>

        <div className="grid grid-4">
          <Field label="SSS"><input type="text" maxLength={120} value={draft.govIds.sss} onChange={(e) => set({ govIds: { ...draft.govIds, sss: e.target.value } })} /></Field>
          <Field label="PhilHealth"><input type="text" maxLength={120} value={draft.govIds.philhealth} onChange={(e) => set({ govIds: { ...draft.govIds, philhealth: e.target.value } })} /></Field>
          <Field label="Pag-IBIG"><input type="text" maxLength={120} value={draft.govIds.pagibig} onChange={(e) => set({ govIds: { ...draft.govIds, pagibig: e.target.value } })} /></Field>
          <Field label="TIN"><input type="text" maxLength={120} value={draft.govIds.tin} onChange={(e) => set({ govIds: { ...draft.govIds, tin: e.target.value } })} /></Field>
        </div>

        <div className="grid grid-2"><BankFields bank={draft.bank} onChange={(bank) => set({ bank })} errors={shown} /></div>

        <div>
          <div className="field-label mb-2">Leave credits</div>
          <div className="grid grid-4">
            {LEAVE_TYPES.filter((t) => t.paid).map((t) => (
              <Field key={t.value} label={t.label}>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={draft.leaveBalances[t.value] ?? 0}
                  onChange={(e) =>
                    set({ leaveBalances: { ...draft.leaveBalances, [t.value as LeaveType]: Number(e.target.value) } })
                  }
                />
              </Field>
            ))}
          </div>
        </div>

        <FormProblems count={tried ? Object.keys(problems).length : 0} attempt={tried} />
        <Notice tone="muted" icon="info">
          Pay changes apply to the open pay run right away. Released runs never change.
        </Notice>
      </div>
    </Modal>
  );
}

function UploadModal({
  onClose,
  onUpload,
}: {
  onClose: () => void;
  onUpload: (file: File, category: EmployeeDocument['category'], expiresOn: string) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<EmployeeDocument['category']>('contract');
  const [expiresOn, setExpiresOn] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!file) return setError('Choose a file to upload.');
    if (file.size > MAX_DOC_BYTES) {
      return setError(`${file.name} is ${bytes(file.size)}. Browser storage limits uploads to ${bytes(MAX_DOC_BYTES)}.`);
    }
    setBusy(true);
    try {
      await onUpload(file, category, expiresOn);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  return (
    <Modal
      open
      title="Add document"
      subtitle="Contracts, government IDs, certificates and clearances"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Adding' : 'Add document'}
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <input
          ref={inputRef}
          type="file"
          style={{ display: 'none' }}
          accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.txt"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(''); }}
        />
        <div className="dropzone" onClick={() => inputRef.current?.click()} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') inputRef.current?.click(); }}>
          <div className="dropzone-icon" aria-hidden><Icon name="documents" size={26} strokeWidth={1.5} /></div>
          <h3>{file ? file.name : 'Choose a file'}</h3>
          <p>{file ? bytes(file.size) : `PDF, image or document up to ${bytes(MAX_DOC_BYTES)}`}</p>
        </div>

        <div className="grid grid-2">
          <Field label="Category">
            <select value={category} onChange={(e) => setCategory(e.target.value as EmployeeDocument['category'])}>
              {DOC_CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
            </select>
          </Field>
          <Field label="Expiry date" hint="Optional">
            <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
          </Field>
        </div>

        {error && <Notice tone="danger" icon="error">{error}</Notice>}
      </div>
    </Modal>
  );
}

function EventModal({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (event: Omit<EmploymentEvent, 'id'>) => void;
}) {
  const [date, setDate] = useState(todayISO());
  const [type, setType] = useState<EmploymentEvent['type']>('promotion');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [previousValue, setPreviousValue] = useState('');
  const [newValue, setNewValue] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    if (!date) return setError('Choose the date it takes effect.');
    if (!title.trim()) return setError('Give the entry a title.');
    onSave({
      date,
      type,
      title: title.trim(),
      details: details.trim() || undefined,
      previousValue: previousValue.trim() || undefined,
      newValue: newValue.trim() || undefined,
    });
    return undefined;
  };

  return (
    <Modal
      open
      title="Add employment record"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={submit}>Add entry</button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        <div className="grid grid-2">
          <Field label="Effective date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Type">
            <select value={type} onChange={(e) => setType(e.target.value as EmploymentEvent['type'])}>
              <option value="regularized">Regularisation</option>
              <option value="promotion">Promotion</option>
              <option value="transfer">Transfer</option>
              <option value="salary_adjustment">Salary adjustment</option>
              <option value="disciplinary">Disciplinary action</option>
              <option value="separation">Separation</option>
            </select>
          </Field>
        </div>
        <Field label="Title"><input type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Promoted to Senior Engineer" /></Field>
        <div className="grid grid-2">
          <Field label="Previous value" hint="Optional"><input type="text" maxLength={120} value={previousValue} onChange={(e) => setPreviousValue(e.target.value)} /></Field>
          <Field label="New value" hint="Optional"><input type="text" maxLength={120} value={newValue} onChange={(e) => setNewValue(e.target.value)} /></Field>
        </div>
        <Field label="Details"><textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={400} /></Field>
        {error && <Notice tone="danger" icon="error">{error}</Notice>}
      </div>
    </Modal>
  );
}
