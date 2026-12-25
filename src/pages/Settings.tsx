/** Pay rules, holiday calendar, statutory reference and the audit trail. */

import React, { useMemo, useState } from 'react';
import { useStore } from '../store/AppStore';
import {
  Badge,
  Card,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Field,
  Notice,
  PageHead,
  Search,
  Tabs,
  type Column,
} from '../components/ui';
import type { AuditEntry, CompanySettings, Holiday } from '../types';
import {
  PAGIBIG,
  PHILHEALTH,
  SSS,
  TAX_TABLES,
  computeSSS,
  computeStatutory,
} from '../domain/statutory';
import { storageFootprint } from '../store/persistence';
import { bytes, formatDate, formatDateTime, money, todayISO } from '../lib/utils';
import { Icon } from '../components/icons';

type TabKey = 'rules' | 'holidays' | 'statutory' | 'audit' | 'data';

export default function Settings() {
  const { db, updateSettings, addHoliday, removeHoliday, resetDemoData } = useStore();
  const [tab, setTab] = useState<TabKey>('rules');

  return (
    <>
      <PageHead title="Settings">Pay rules, holidays and the rates behind every payslip.</PageHead>
      <section className="card">
        <Tabs
          tabs={[
            { value: 'rules', label: 'Pay rules' },
            { value: 'holidays', label: 'Holidays' },
            { value: 'statutory', label: 'Government rates' },
            { value: 'audit', label: 'Activity' },
            { value: 'data', label: 'Demo data' },
          ]}
          value={tab}
          onChange={setTab}
        />
        <div className="card-body flat">
          {tab === 'rules' && <PayRules settings={db.settings} onSave={updateSettings} />}
          {tab === 'holidays' && <Holidays holidays={db.holidays} onAdd={addHoliday} onRemove={removeHoliday} />}
          {tab === 'statutory' && <StatutoryReference />}
          {tab === 'audit' && <AuditTrail entries={db.audit} />}
          {tab === 'data' && <DataPanel onReset={resetDemoData} />}
        </div>
      </section>
    </>
  );
}

/* ------------------------------------------------------------- pay rules */

function PayRules({
  settings,
  onSave,
}: {
  settings: CompanySettings;
  onSave: (settings: CompanySettings) => void;
}) {
  const [draft, setDraft] = useState<CompanySettings>(() => JSON.parse(JSON.stringify(settings)));
  const [error, setError] = useState('');

  const set = (patch: Partial<CompanySettings>) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);

  const submit = () => {
    if (!draft.companyName.trim()) return setError('Company name is required.');
    if (draft.workingDaysPerYear < 200 || draft.workingDaysPerYear > 366) {
      return setError('Working days per year should be between 200 and 366.');
    }
    if (draft.standardHoursPerDay < 1 || draft.standardHoursPerDay > 12) {
      return setError('Standard hours per day should be between 1 and 12.');
    }
    if (draft.nightDiffRate < 0 || draft.nightDiffRate > 1) {
      return setError('The night differential rate must be between 0 and 1.');
    }
    if ([...Object.values(draft.overtimeMultipliers), ...Object.values(draft.dayMultipliers)].some((m) => !(m >= 1 && m <= 5))) {
      return setError('Overtime and holiday rates must be between 1.00 and 5.00.');
    }
    setError('');
    onSave({ ...draft, companyName: draft.companyName.trim(), address: draft.address.trim(), tin: draft.tin.trim(), logoText: draft.logoText.trim().slice(0, 3) || 'HR' });
    return undefined;
  };

  return (
    <div className="col" style={{ gap: 18 }}>
      <div className="grid grid-2">
        <Card title="Company">
          <div className="col" style={{ gap: 12 }}>
            <Field label="Registered name">
              <input type="text" maxLength={120} value={draft.companyName} onChange={(e) => set({ companyName: e.target.value })} />
            </Field>
            <Field label="Address">
              <input type="text" maxLength={120} value={draft.address} onChange={(e) => set({ address: e.target.value })} />
            </Field>
            <div className="grid grid-2">
              <Field label="Company TIN">
                <input type="text" maxLength={120} value={draft.tin} onChange={(e) => set({ tin: e.target.value })} />
              </Field>
              <Field label="Logo initials" hint="Up to 3 characters">
                <input type="text" maxLength={3} value={draft.logoText} onChange={(e) => set({ logoText: e.target.value })} />
              </Field>
            </div>
          </div>
        </Card>

        <Card title="Pay cycle and rates">
          <div className="col" style={{ gap: 12 }}>
            <Field label="Pay cycle" hint="Applies from the next full month. Pay day moves to the last bank day before when it falls on a weekend or holiday.">
              <select value={draft.payCycle} onChange={(e) => set({ payCycle: e.target.value as CompanySettings['payCycle'] })}>
                <option value="semi_monthly">Twice a month</option>
                <option value="monthly">Monthly</option>
              </select>
            </Field>
            <div className="grid grid-2">
              <Field label="Working days per year" hint="Used to work out daily rates">
                <input type="number" min={200} max={366} value={draft.workingDaysPerYear} onChange={(e) => set({ workingDaysPerYear: Number(e.target.value) })} />
              </Field>
              <Field label="Standard hours per day">
                <input type="number" min={1} max={12} value={draft.standardHoursPerDay} onChange={(e) => set({ standardHoursPerDay: Number(e.target.value) })} />
              </Field>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={draft.lateDeductionEnabled} onChange={(e) => set({ lateDeductionEnabled: e.target.checked })} />
              Deduct tardiness and undertime from pay
            </label>
            <label className="check-row">
              <input type="checkbox" checked={draft.requireApprovedOvertime} onChange={(e) => set({ requireApprovedOvertime: e.target.checked })} />
              Pay overtime only when an approved request covers it
            </label>
          </div>
        </Card>

        <Card title="Night shift">
          <div className="grid grid-3">
            <Field label="Window starts">
              <input type="time" value={draft.nightDiffStart} onChange={(e) => set({ nightDiffStart: e.target.value })} />
            </Field>
            <Field label="Window ends">
              <input type="time" value={draft.nightDiffEnd} onChange={(e) => set({ nightDiffEnd: e.target.value })} />
            </Field>
            <Field label="Premium rate" hint="0.10 = 10% of the rate for that hour">
              <input type="number" min={0} max={1} step={0.01} value={draft.nightDiffRate} onChange={(e) => set({ nightDiffRate: Number(e.target.value) })} />
            </Field>
          </div>
          <div className="mt-2">
            <Notice tone="muted">
              The Labor Code minimum is 10% for work from 10 PM to 6 AM.
            </Notice>
          </div>
        </Card>

        <Card title="Overtime and holiday rates">
          <div className="grid grid-2">
            <Field label="Regular day OT">
              <input type="number" step={0.01} min={1} max={5} value={draft.overtimeMultipliers.regular}
                onChange={(e) => set({ overtimeMultipliers: { ...draft.overtimeMultipliers, regular: Number(e.target.value) } })} />
            </Field>
            <Field label="Rest day OT">
              <input type="number" step={0.01} min={1} max={5} value={draft.overtimeMultipliers.restDay}
                onChange={(e) => set({ overtimeMultipliers: { ...draft.overtimeMultipliers, restDay: Number(e.target.value) } })} />
            </Field>
            <Field label="Regular holiday OT">
              <input type="number" step={0.01} min={1} max={5} value={draft.overtimeMultipliers.regularHoliday}
                onChange={(e) => set({ overtimeMultipliers: { ...draft.overtimeMultipliers, regularHoliday: Number(e.target.value) } })} />
            </Field>
            <Field label="Special holiday OT">
              <input type="number" step={0.01} min={1} max={5} value={draft.overtimeMultipliers.specialHoliday}
                onChange={(e) => set({ overtimeMultipliers: { ...draft.overtimeMultipliers, specialHoliday: Number(e.target.value) } })} />
            </Field>
            <Field label="Rest day worked">
              <input type="number" step={0.01} min={1} max={5} value={draft.dayMultipliers.restDay}
                onChange={(e) => set({ dayMultipliers: { ...draft.dayMultipliers, restDay: Number(e.target.value) } })} />
            </Field>
            <Field label="Regular holiday worked">
              <input type="number" step={0.01} min={1} max={5} value={draft.dayMultipliers.regularHoliday}
                onChange={(e) => set({ dayMultipliers: { ...draft.dayMultipliers, regularHoliday: Number(e.target.value) } })} />
            </Field>
            <Field label="Special holiday worked">
              <input type="number" step={0.01} min={1} max={5} value={draft.dayMultipliers.specialHoliday}
                onChange={(e) => set({ dayMultipliers: { ...draft.dayMultipliers, specialHoliday: Number(e.target.value) } })} />
            </Field>
            <Field label="Regular holiday on a rest day">
              <input type="number" step={0.01} min={1} max={5} value={draft.dayMultipliers.regularHolidayRestDay}
                onChange={(e) => set({ dayMultipliers: { ...draft.dayMultipliers, regularHolidayRestDay: Number(e.target.value) } })} />
            </Field>
            <Field label="Regular holiday, rest day OT">
              <input type="number" step={0.01} min={1} max={5} value={draft.overtimeMultipliers.regularHolidayRestDay}
                onChange={(e) => set({ overtimeMultipliers: { ...draft.overtimeMultipliers, regularHolidayRestDay: Number(e.target.value) } })} />
            </Field>
            <Field label="Special holiday on a rest day">
              <input type="number" step={0.01} min={1} max={5} value={draft.dayMultipliers.specialHolidayRestDay}
                onChange={(e) => set({ dayMultipliers: { ...draft.dayMultipliers, specialHolidayRestDay: Number(e.target.value) } })} />
            </Field>
            <Field label="Special holiday, rest day OT">
              <input type="number" step={0.01} min={1} max={5} value={draft.overtimeMultipliers.specialHolidayRestDay}
                onChange={(e) => set({ overtimeMultipliers: { ...draft.overtimeMultipliers, specialHolidayRestDay: Number(e.target.value) } })} />
            </Field>
            <Field label="Minimum OT minutes" hint="Shorter stays are not overtime">
              <input type="number" min={0} max={120} value={draft.minimumOvertimeMinutes} onChange={(e) => set({ minimumOvertimeMinutes: Number(e.target.value) })} />
            </Field>
          </div>
        </Card>
      </div>

      {error && <Notice tone="danger" icon="error">{error}</Notice>}

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn primary" disabled={!dirty} onClick={submit}>Save pay rules</button>
        <button type="button" className="btn" disabled={!dirty} onClick={() => { setDraft(JSON.parse(JSON.stringify(settings))); setError(''); }}>
          Discard changes
        </button>
        {dirty && <span className="small muted" style={{ alignSelf: 'center' }}>Unsaved changes</span>}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- holidays */

function Holidays({
  holidays,
  onAdd,
  onRemove,
}: {
  holidays: Holiday[];
  onAdd: (holiday: Omit<Holiday, 'id'>) => void;
  onRemove: (id: string) => void;
}) {
  const [date, setDate] = useState(todayISO());
  const [name, setName] = useState('');
  const [type, setType] = useState<Holiday['type']>('regular_holiday');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<Holiday | null>(null);

  const sorted = useMemo(() => [...holidays].sort((a, b) => a.date.localeCompare(b.date)), [holidays]);

  const submit = () => {
    if (!date) return setError('Choose the date of the holiday.');
    if (!name.trim()) return setError('Give the holiday a name.');
    setError('');
    onAdd({ date, name: name.trim(), type });
    setName('');
    return undefined;
  };

  const columns: Column<Holiday>[] = [
    { key: 'date', header: 'Date', sortValue: (h) => h.date, render: (h) => <span className="nowrap">{formatDate(h.date)}</span> },
    { key: 'name', header: 'Holiday', render: (h) => <strong className="small holiday-name">{h.name}</strong> },
    {
      key: 'type',
      header: 'Type',
      render: (h) => (
        <Badge tone={h.type === 'regular_holiday' ? 'brand' : 'info'}>
          {h.type === 'regular_holiday' ? 'Regular' : 'Special'}
        </Badge>
      ),
    },
    {
      key: 'pay',
      header: 'Pay',
      wide: true,
      render: (h) => (
        <span className="small muted">
          {h.type === 'regular_holiday'
            ? 'Paid even if not worked, double if worked, 260% on a rest day'
            : 'If worked, 30% on top of salary, or 130% for daily paid. 150% on a rest day'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (h) => (
        <button type="button" className="btn ghost icon" onClick={() => setConfirm(h)} aria-label={`Remove ${h.name}`}><Icon name="trash" size={17} /></button>
      ),
    },
  ];

  return (
    <div className="col" style={{ gap: 16 }}>
      <Notice tone="muted" icon="calendar">
        A new holiday changes how that day is paid, and moves pay day if it falls on one. After adding one, open Hours, choose the date and press Recalculate.
        Movable dates such as Holy Week and Eid are not listed until they are declared.
      </Notice>

      <Card title="Add a holiday">
        <div className="row row-wrap" style={{ gap: 12, alignItems: 'flex-end' }}>
          <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Name" className="grow">
            <input type="text" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Founding Anniversary" />
          </Field>
          <Field label="Type">
            <select value={type} onChange={(e) => setType(e.target.value as Holiday['type'])}>
              <option value="regular_holiday">Regular holiday</option>
              <option value="special_holiday">Special non-working day</option>
            </select>
          </Field>
          <button type="button" className="btn primary" onClick={submit}>Add holiday</button>
        </div>
        {error && <div className="mt-2"><Notice tone="danger" icon="error">{error}</Notice></div>}
      </Card>

      <DataTable
        columns={columns}
        rows={sorted}
        rowKey={(h) => h.id}
        empty={<EmptyState icon="calendar" title="No holidays yet" message="Add this year’s holidays above." />}
      />

      <ConfirmDialog
        open={!!confirm}
        title="Remove holiday"
        message={<>Remove <strong>{confirm?.name}</strong> from the calendar?</>}
        confirmLabel="Remove"
        tone="danger"
        onCancel={() => setConfirm(null)}
        onConfirm={() => { if (confirm) onRemove(confirm.id); setConfirm(null); }}
      />
    </div>
  );
}

/* ----------------------------------------------------- statutory tables */

const SSS_TOTAL = 15;

function StatutoryReference() {
  const samples = [15000, 25000, 35000, 50000, 80000, 120000];

  return (
    <div className="col" style={{ gap: 16 }}>
      <Notice tone="muted">
        SSS is {SSS_TOTAL}% of the salary credit, from ₱{SSS.minMSC.toLocaleString()} to ₱{SSS.maxMSC.toLocaleString()}.
        PhilHealth is {PHILHEALTH.premiumRate * 100}% up to ₱{PHILHEALTH.incomeCeiling.toLocaleString()}.
        Pag-IBIG is {PAGIBIG.highRate * 100}% up to ₱{PAGIBIG.maxFundSalary.toLocaleString()}.
        Tax follows the TRAIN table in use since January 2023. Check each agency’s circulars every January before relying on these.
      </Notice>

      <div className="col" style={{ gap: 32, maxWidth: 820 }}>
        <Card title="What staff pay each month" subtitle="At a few sample salaries" padding="flush">
          <div className="table-wrap"><table className="data">
            <thead>
              <tr>
                <th>Monthly pay</th><th className="num wide">SSS credit</th><th className="num">SSS</th>
                <th className="num">PhilHealth</th><th className="num">Pag-IBIG</th><th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {samples.map((salary) => {
                const s = computeStatutory(salary, salary);
                return (
                  <tr key={salary}>
                    <td className="strong">{money(salary)}</td>
                    <td className="num wide">{money(computeSSS(salary).msc)}</td>
                    <td className="num">{money(s.sssEmployee)}</td>
                    <td className="num">{money(s.philhealthEmployee)}</td>
                    <td className="num">{money(s.pagibigEmployee)}</td>
                    <td className="num strong">{money(s.totalEmployee)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </Card>

        <Card title="Withholding tax, each cut-off" subtitle="TRAIN Law, in use since 1 January 2023" padding="flush">
          <div className="table-wrap"><table className="data">
            <thead>
              <tr><th>Taxable income over</th><th className="num">Base tax</th><th className="num">On the excess</th></tr>
            </thead>
            <tbody>
              {TAX_TABLES.semi_monthly.map((b, i) => (
                <tr key={i}>
                  <td>{money(b.over)}</td>
                  <td className="num">{money(b.baseTax)}</td>
                  <td className="num">{Math.round(b.rate * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <div className="card-footer">
            <span className="tiny muted">
              Taxable income is gross pay less tax-free allowances, absences and lateness, and contributions.
            </span>
          </div>
        </Card>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- audit trail */

function AuditTrail({ entries }: { entries: AuditEntry[] }) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => !q || `${e.action} ${e.target} ${e.actorName} ${e.details ?? ''}`.toLowerCase().includes(q));
  }, [entries, query]);

  const columns: Column<AuditEntry>[] = [
    { key: 'at', header: 'When', sortValue: (e) => e.at, render: (e) => <span className="nowrap">{formatDateTime(e.at)}</span> },
    { key: 'actor', header: 'Who', wide: true, render: (e) => e.actorName },
    { key: 'action', header: 'What', render: (e) => <><strong>{e.action}</strong><div className="small muted">{e.target}</div></> },
    { key: 'details', header: 'Details', wide: true, render: (e) => <span className="muted">{e.details}</span> },
  ];

  return (
    <div className="col">
      <Search label="Find an action" placeholder="Name, action or details" value={query} onChange={setQuery} />
      <DataTable
        columns={columns}
        rows={filtered.slice(0, 200)}
        rowKey={(e) => e.id}
        initialSort={{ key: 'at', direction: 'desc' }}
        empty={<EmptyState icon="history" title="Nothing recorded" message="Approvals, corrections and releases will be listed here." />}
      />
      {filtered.length > 200 && (
        <span className="small muted">Showing the 200 most recent of {filtered.length} entries.</span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ data */

function DataPanel({ onReset }: { onReset: () => void }) {
  const { db } = useStore();
  const [confirm, setConfirm] = useState(false);
  const footprint = storageFootprint();

  return (
    <div className="col" style={{ maxWidth: 620 }}>
      <h2>This is a demo</h2>
      <p>
        Northwind Solutions and its {db.employees.length} people are made up. Everything you change stays in this browser
        and nothing is sent anywhere. It uses {bytes(footprint.db + footprint.blobs)} of browser storage.
      </p>
      <div><button type="button" className="btn danger" onClick={() => setConfirm(true)}>Reset demo</button></div>

      <ConfirmDialog
        open={confirm}
        title="Reset the demo?"
        message="Everything goes back to the starting data. Fixes, approvals, imports and uploaded files from this visit are removed."
        confirmLabel="Reset demo"
        tone="danger"
        onCancel={() => setConfirm(false)}
        onConfirm={() => { onReset(); setConfirm(false); }}
      />
    </div>
  );
}
