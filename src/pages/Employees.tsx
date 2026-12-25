/** Employee directory: search, filter, add, and jump into the full record. */

import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import { checkEmployee, payIsValid, visibleProblems } from '../domain/employeeForm';
import { FormProblems, Badge, DataTable, EmptyState, Field, Modal, Notice, PageHead, Person, Search, fullName, type Column } from '../components/ui';
import type { Employee, EmploymentType, LeaveType, PayBasis, Role } from '../types';
import { resolveRates } from '../domain/payroll';
import { cleanBank } from '../domain/payout';
import { computeStatutory } from '../domain/statutory';
import { BankFields } from '../components/BankBits';
import {
  addDays,
  downloadCSV,
  money,
  round2,
  tenureFrom,
  titleCase,
  todayISO,
  uid,
} from '../lib/utils';

const AVATAR_COLORS = ['#4f46e5', '#0891b2', '#c026d3', '#ea580c', '#16a34a', '#dc2626', '#7c3aed', '#0284c7'];

export default function Employees() {
  const { db, addEmployee } = useStore();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('all');
  const [status, setStatus] = useState<'all' | Employee['status']>('active');
  const [type, setType] = useState<'all' | EmploymentType>('all');
  const [addOpen, setAddOpen] = useState(false);

  const departments = useMemo(() => [...new Set(db.employees.map((e) => e.department))].sort(), [db.employees]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return db.employees
      .filter((e) => status === 'all' || e.status === status)
      .filter((e) => department === 'all' || e.department === department)
      .filter((e) => type === 'all' || e.employmentType === type)
      .filter(
        (e) =>
          !q ||
          `${e.firstName} ${e.lastName} ${e.employeeNo} ${e.position} ${e.department} ${e.email} ${e.govIds.tin}`
            .toLowerCase()
            .includes(q),
      )
      .sort((a, b) => a.lastName.localeCompare(b.lastName));
  }, [db.employees, query, department, status, type]);

  const columns: Column<Employee>[] = [
    { key: 'name', header: 'Employee', sortValue: (e) => fullName(e), render: (e) => <Person employee={e} /> },
    { key: 'dept', header: 'Department', wide: true, sortValue: (e) => e.department, render: (e) => e.department },
    { key: 'no', header: 'Number', wide: 'desktop', sortValue: (e) => e.employeeNo, render: (e) => e.employeeNo },
    {
      key: 'type', header: 'Type', wide: true, sortValue: (e) => e.employmentType,
      render: (e) => (
        <span className="chip-row">
          {e.employmentType === 'regular' ? 'Regular' : <Badge tone="warn">{titleCase(e.employmentType)}</Badge>}
          {e.status !== 'active' && <Badge tone="danger">{titleCase(e.status)}</Badge>}
        </span>
      ),
    },
    { key: 'hired', header: 'With us', wide: true, sortValue: (e) => -Date.parse(e.dateHired), render: (e) => tenureFrom(e.dateHired) },
    {
      key: 'rate', header: 'Rate', align: 'right', sortValue: (e) => resolveRates(e, db.settings, 'monthly').monthlyRate,
      render: (e) => <>{money(e.compensation.baseRate)}<div className="small muted">a {e.compensation.basis === 'monthly' ? 'month' : e.compensation.basis === 'daily' ? 'day' : 'hour'}</div></>,
    },
  ];

  const exportCsv = () => {
    const data: (string | number)[][] = [
      ['Employee no.', 'Last name', 'First name', 'Middle name', 'Email', 'Department', 'Position', 'Employment type', 'Status', 'Date hired', 'Pay basis', 'Base rate', 'Monthly rate', 'SSS', 'PhilHealth', 'Pag-IBIG', 'TIN', 'Biometric ID', 'RFID'],
      ...rows.map((e) => [
        e.employeeNo, e.lastName, e.firstName, e.middleName, e.email, e.department, e.position,
        e.employmentType, e.status, e.dateHired, e.compensation.basis, e.compensation.baseRate,
        resolveRates(e, db.settings, 'monthly').monthlyRate,
        e.govIds.sss, e.govIds.philhealth, e.govIds.pagibig, e.govIds.tin, e.biometricId, e.rfid,
      ]),
    ];
    downloadCSV(data, `employees-${todayISO()}.csv`);
  };

  return (
    <>
      <PageHead
        title="Employees"
        actions={(
          <>
            <button type="button" className="btn" onClick={exportCsv}>Export list</button>
            <button type="button" className="btn primary" onClick={() => setAddOpen(true)}>Add employee</button>
          </>
        )}
      >
        {rows.length === db.employees.length ? `${rows.length} people` : `${rows.length} of ${db.employees.length} people`}
      </PageHead>

      <section className="card">
          <div className="filter-bar">
            <Search label="Find someone" placeholder="Name, number, email or TIN" value={query} onChange={setQuery} />
            <Field label="Department">
              <select value={department} onChange={(e) => setDepartment(e.target.value)}>
                <option value="all">All</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </Field>
            <Field label="Employment type">
              <select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
                <option value="all">All</option>
                <option value="regular">Regular</option>
                <option value="probationary">Probationary</option>
                <option value="contractual">Contractual</option>
                <option value="part_time">Part time</option>
              </select>
            </Field>
            <Field label="Status">
              <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="all">All</option>
                <option value="active">Active</option>
                <option value="on_leave">On leave</option>
                <option value="suspended">Suspended</option>
                <option value="resigned">Resigned</option>
              </select>
            </Field>
          </div>

          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(e) => e.id}
            onRowClick={(e) => navigate(`/employees/${e.id}`)}
            rowLabel={(e) => `Open ${fullName(e)}`}
            initialSort={{ key: 'name', direction: 'asc' }}
            empty={<EmptyState icon="search" title="Nobody matches" message="Clear the search or choose All in the filters." />}
          />
      </section>

      {addOpen && (
        <AddEmployeeModal
          existing={db.employees}
          departments={departments}
          onClose={() => setAddOpen(false)}
          onCreate={(employee) => {
            addEmployee(employee);
            setAddOpen(false);
            navigate(`/employees/${employee.id}`);
          }}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------ add modal */

const EMPTY_BALANCES: Record<LeaveType, number> = {
  vacation: 0, sick: 0, emergency: 3, bereavement: 3,
  maternity: 0, paternity: 0, solo_parent: 0, unpaid: 0,
};

function AddEmployeeModal({
  existing,
  departments,
  onClose,
  onCreate,
}: {
  existing: Employee[];
  departments: string[];
  onClose: () => void;
  onCreate: (employee: Employee) => void;
}) {
  const today = todayISO();
  const [form, setForm] = useState({
    firstName: '',
    middleName: '',
    lastName: '',
    email: '',
    phone: '',
    department: departments[0] ?? 'Operations',
    position: '',
    role: 'employee' as Role,
    managerId: existing.find((e) => e.role === 'manager')?.id ?? '',
    employmentType: 'probationary' as EmploymentType,
    dateHired: today,
    birthDate: '1995-01-01',
    basis: 'monthly' as PayBasis,
    baseRate: 30000,
    allowance: 2000,
    taxableAllowance: 0,
    biometricId: '',
    rfid: '',
    timeIn: '08:00',
    timeOut: '17:00',
    breakMinutes: 60,
    graceMinutes: 15,
    workdays: [1, 2, 3, 4, 5],
    sss: '',
    philhealth: '',
    pagibig: '',
    tin: '',
    bank: { name: '', accountNo: '' },
  });
  const [tried, setTried] = useState(0);
  const problems = checkEmployee(form, existing);
  const shown = visibleProblems(problems, tried > 0);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const nextEmployeeNo = useMemo(() => {
    const max = existing.reduce((acc, e) => {
      const n = Number(e.employeeNo.replace(/\D/g, ''));
      return Number.isFinite(n) ? Math.max(acc, n) : acc;
    }, 1000);
    return `NS-${max + 1}`;
  }, [existing]);

  const suggestedBiometric = useMemo(() => {
    const max = existing.reduce((acc, e) => Math.max(acc, Number(e.biometricId) || 0), 100);
    return String(max + 1);
  }, [existing]);

  const statutoryPreview = useMemo(() => {
    const monthly =
      form.basis === 'monthly'
        ? form.baseRate
        : form.basis === 'daily'
          ? round2((form.baseRate * 261) / 12)
          : round2((form.baseRate * 8 * 261) / 12);
    return { monthly, ...computeStatutory(monthly, monthly + form.taxableAllowance) };
  }, [form.basis, form.baseRate, form.taxableAllowance]);

  const submit = () => {
    if (Object.keys(problems).length > 0) { setTried((n) => n + 1); return; }
    const biometricId = form.biometricId.trim() || suggestedBiometric;
    const taken = new Set(existing.map((e) => e.rfid));
    let card = 45000 + existing.length * 137;
    while (taken.has(`RF${card}`)) card += 1;
    const rfid = form.rfid.trim() || `RF${card}`;

    const id = uid('emp');
    onCreate({
      id,
      employeeNo: nextEmployeeNo,
      biometricId,
      rfid,
      firstName: form.firstName.trim(),
      middleName: form.middleName.trim(),
      lastName: form.lastName.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      role: form.role,
      managerId: form.managerId || null,
      department: form.department.trim(),
      position: form.position.trim(),
      employmentType: form.employmentType,
      status: 'active',
      dateHired: form.dateHired,
      dateRegularized: form.employmentType === 'regular' ? form.dateHired : undefined,
      birthDate: form.birthDate,
      civilStatus: 'single',
      dependents: 0,
      address: '',
      compensation: {
        basis: form.basis,
        baseRate: form.baseRate,
        allowance: form.allowance,
        taxableAllowance: form.taxableAllowance,
      },
      schedule: {
        workdays: [...form.workdays].sort(),
        timeIn: form.timeIn,
        timeOut: form.timeOut,
        breakMinutes: form.breakMinutes,
        graceMinutes: form.graceMinutes,
      },
      govIds: {
        sss: form.sss.trim(),
        philhealth: form.philhealth.trim(),
        pagibig: form.pagibig.trim(),
        tin: form.tin.trim(),
      },
      bank: cleanBank(form.bank),
      leaveBalances: {
        ...EMPTY_BALANCES,
        vacation: form.employmentType === 'regular' ? 10 : 0,
        sick: form.employmentType === 'regular' ? 10 : 0,
      },
      loans: [],
      employmentHistory: [
        {
          id: uid('evt'),
          date: form.dateHired,
          type: 'hired',
          title: `Hired as ${form.position.trim()}`,
          details: `${form.department.trim()}, ${form.employmentType.replace('_', ' ')}`,
        },
      ],
      documents: [],
      avatarColor: AVATAR_COLORS[existing.length % AVATAR_COLORS.length],
    });
  };

  const toggleDay = (day: number) =>
    set('workdays', form.workdays.includes(day) ? form.workdays.filter((d) => d !== day) : [...form.workdays, day]);

  return (
    <Modal
      open
      title="Add employee"
      subtitle={`They will be number ${nextEmployeeNo}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" onClick={submit}>Add employee</button>
        </>
      }
    >
      <div className="col" style={{ gap: 16 }}>
        <div>
          <h3 className="mb-2">Personal</h3>
          <div className="grid grid-3">
            <Field label="First name" error={shown.firstName}><input type="text" maxLength={120} value={form.firstName} onChange={(e) => set('firstName', e.target.value)} /></Field>
            <Field label="Middle name"><input type="text" maxLength={120} value={form.middleName} onChange={(e) => set('middleName', e.target.value)} /></Field>
            <Field label="Last name" error={shown.lastName}><input type="text" maxLength={120} value={form.lastName} onChange={(e) => set('lastName', e.target.value)} /></Field>
            <Field label="Work email" error={shown.email}><input type="email" maxLength={120} value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
            <Field label="Mobile"><input type="tel" maxLength={120} value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
            <Field label="Birth date"><input type="date" max={addDays(todayISO(), -365 * 18)} value={form.birthDate} onChange={(e) => set('birthDate', e.target.value)} /></Field>
          </div>
        </div>

        <div>
          <h3 className="mb-2">Employment</h3>
          <div className="grid grid-3">
            <Field label="Department" error={shown.department}>
              <input type="text" maxLength={120} list="departments" value={form.department} onChange={(e) => set('department', e.target.value)} />
              <datalist id="departments">{departments.map((d) => <option key={d} value={d} />)}</datalist>
            </Field>
            <Field label="Position" error={shown.position}><input type="text" maxLength={120} value={form.position} onChange={(e) => set('position', e.target.value)} /></Field>
            <Field label="Date hired" error={shown.dateHired}><input type="date" value={form.dateHired} onChange={(e) => set('dateHired', e.target.value)} /></Field>
            <Field label="Employment type">
              <select value={form.employmentType} onChange={(e) => set('employmentType', e.target.value as EmploymentType)}>
                <option value="probationary">Probationary</option>
                <option value="regular">Regular</option>
                <option value="contractual">Contractual</option>
                <option value="part_time">Part time</option>
              </select>
            </Field>
            <Field label="System role" hint="Managers can approve their reports' filings.">
              <select value={form.role} onChange={(e) => set('role', e.target.value as Role)}>
                <option value="employee">Employee</option>
                <option value="manager">Manager</option>
                <option value="hr">HR administrator</option>
              </select>
            </Field>
            <Field label="Reports to">
              <select value={form.managerId} onChange={(e) => set('managerId', e.target.value)}>
                <option value="">Nobody</option>
                {existing
                  .filter((e) => e.role !== 'employee')
                  .map((e) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}, {e.position}</option>)}
              </select>
            </Field>
          </div>
        </div>

        <div>
          <h3 className="mb-2">Pay</h3>
          <div className="grid grid-4">
            <Field label="Pay basis">
              <select value={form.basis} onChange={(e) => set('basis', e.target.value as PayBasis)}>
                <option value="monthly">Monthly</option>
                <option value="daily">Daily</option>
                <option value="hourly">Hourly</option>
              </select>
            </Field>
            <Field label="Base rate (₱)" error={shown.baseRate}>
              <input type="number" min={0} step={100} value={form.baseRate} onChange={(e) => set('baseRate', Number(e.target.value))} />
            </Field>
            <Field label="Allowance (non-taxable)" error={shown.allowance}>
              <input type="number" min={0} step={100} value={form.allowance} onChange={(e) => set('allowance', Number(e.target.value))} />
            </Field>
            <Field label="Allowance (taxable)" error={shown.taxableAllowance}>
              <input type="number" min={0} step={100} value={form.taxableAllowance} onChange={(e) => set('taxableAllowance', Number(e.target.value))} />
            </Field>
          </div>
          <div className="mt-2">
            <Notice tone="muted" icon="calculator">
              {payIsValid(problems) ? (
                <>
                  Monthly rate <strong>{money(statutoryPreview.monthly)}</strong>. Staff share each month: SSS{' '}
                  {money(statutoryPreview.sssEmployee)}, PhilHealth {money(statutoryPreview.philhealthEmployee)},
                  Pag-IBIG {money(statutoryPreview.pagibigEmployee)}.
                </>
              ) : 'The monthly rate and staff share show here once the pay amounts are right.'}
            </Notice>
          </div>
        </div>

        <div>
          <h3>Bank account</h3>
          <p className="small muted mb-2">Can be added later. Until then pay goes out in cash or by cheque.</p>
          <div className="grid grid-2"><BankFields bank={form.bank} onChange={(bank) => set('bank', bank)} errors={shown} /></div>
        </div>

        <div>
          <h3 className="mb-2">Schedule and terminal</h3>
          <div className="grid grid-4">
            <Field label="Time in" error={shown.timeIn}><input type="time" value={form.timeIn} onChange={(e) => set('timeIn', e.target.value)} /></Field>
            <Field label="Time out" error={shown.timeOut}><input type="time" value={form.timeOut} onChange={(e) => set('timeOut', e.target.value)} /></Field>
            <Field label="Break (min)" error={shown.breakMinutes}><input type="number" min={0} max={180} value={form.breakMinutes} onChange={(e) => set('breakMinutes', Number(e.target.value))} /></Field>
            <Field label="Grace (min)" error={shown.graceMinutes}><input type="number" min={0} max={60} value={form.graceMinutes} onChange={(e) => set('graceMinutes', Number(e.target.value))} /></Field>
          </div>
          <div className="mt-2">
            <span className="field-label">Workdays</span>
            <div className="row row-wrap" style={{ gap: 6, marginTop: 4 }}>
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (
                <button
                  key={d}
                  type="button"
                  className={`btn ${form.workdays.includes(i) ? 'is-on' : ''}`}
                  aria-pressed={form.workdays.includes(i)}
                  onClick={() => toggleDay(i)}
                >
                  {d}
                </button>
              ))}
            </div>
            {shown.workdays && <span className="error-text" role="alert">{shown.workdays}</span>}
          </div>
          <div className="grid grid-2 mt-2">
            <Field label="Biometric enrollment ID" hint={`Suggested: ${suggestedBiometric}`} error={shown.biometricId}>
              <input type="text" maxLength={120} placeholder={suggestedBiometric} value={form.biometricId} onChange={(e) => set('biometricId', e.target.value)} />
            </Field>
            <Field label="RFID card number" hint="Optional, used at gates" error={shown.rfid}>
              <input type="text" maxLength={120} value={form.rfid} onChange={(e) => set('rfid', e.target.value)} />
            </Field>
          </div>
        </div>

        <div>
          <h3 className="mb-2">Government IDs</h3>
          <div className="grid grid-4">
            <Field label="SSS"><input type="text" maxLength={120} value={form.sss} onChange={(e) => set('sss', e.target.value)} placeholder="00-0000000-0" /></Field>
            <Field label="PhilHealth"><input type="text" maxLength={120} value={form.philhealth} onChange={(e) => set('philhealth', e.target.value)} placeholder="00-000000000-0" /></Field>
            <Field label="Pag-IBIG"><input type="text" maxLength={120} value={form.pagibig} onChange={(e) => set('pagibig', e.target.value)} placeholder="0000-0000-0000" /></Field>
            <Field label="TIN"><input type="text" maxLength={120} value={form.tin} onChange={(e) => set('tin', e.target.value)} placeholder="000-000-000-000" /></Field>
          </div>
        </div>

        <FormProblems count={tried ? Object.keys(problems).length : 0} attempt={tried} />
      </div>
    </Modal>
  );
}
