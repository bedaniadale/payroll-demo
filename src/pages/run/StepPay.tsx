/** Step 2: everyone's pay beside the last run, biggest changes first. */

import React, { useMemo, useState } from 'react';
import { useStore } from '../../store/AppStore';
import { DataTable, EmptyState, Field, Modal, Person, Search, fullName, type Column } from '../../components/ui';
import { Icon } from '../../components/icons';
import { comparePay, signedMoney, type PayChange } from '../../domain/review';
import { runTotals } from '../../domain/payroll';
import type { Employee, PayrollRun } from '../../types';
import { payslipPDF } from '../../lib/pdf';
import { classNames, formatPeriod, money, round2 } from '../../lib/utils';

type Row = PayChange & { employee: Employee };
type Show = 'all' | 'big' | 'fixed';
const BIG = 10;

export function StepPay({ run, before, onNext }: { run: PayrollRun; before?: PayrollRun; onNext: () => void }) {
  const { db } = useStore();
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('all');
  const [show, setShow] = useState<Show>('all');
  const [open, setOpen] = useState<string | null>(null);

  const rows = useMemo<Row[]>(() => {
    const last = new Map(before?.payslips.map((p) => [p.employeeId, p]));
    return run.payslips.flatMap((slip) => {
      const employee = db.employees.find((e) => e.id === slip.employeeId);
      return employee ? [{ ...comparePay(slip, last.get(slip.employeeId)), employee }] : [];
    });
  }, [run.payslips, before, db.employees]);

  const fixed = useMemo(() => new Set((run.fixes ?? []).filter((f) => f.delta !== 0).map((f) => f.employeeId)), [run.fixes]);
  const isBig = (r: Row) => Math.abs(r.percent) >= BIG;
  const shown = rows.filter((r) => {
    if (department !== 'all' && r.employee.department !== department) return false;
    if (show === 'big' && !isBig(r)) return false;
    if (show === 'fixed' && !fixed.has(r.employee.id)) return false;
    return `${fullName(r.employee)} ${r.employee.position} ${r.employee.employeeNo}`.toLowerCase().includes(query.trim().toLowerCase());
  });
  const totals = runTotals(shown.map((r) => r.slip));
  const change = round2(shown.reduce((t, r) => t + r.diff, 0));
  const detail = rows.find((r) => r.employee.id === open);

  const columns: Column<Row>[] = [
    { key: 'name', header: 'Employee', sortValue: (r) => fullName(r.employee), render: (r) => <Person employee={r.employee} /> },
    {
      key: 'extra', header: 'Overtime', align: 'right', wide: true, sortValue: (r) => r.slip.overtimeHours,
      render: (r) => (r.slip.overtimeHours ? `${r.slip.overtimeHours} hr` : <span className="muted">None</span>),
    },
    { key: 'gross', header: 'Gross pay', align: 'right', wide: true, sortValue: (r) => r.slip.grossPay, render: (r) => money(r.slip.grossPay) },
    { key: 'ded', header: 'Deductions', align: 'right', wide: true, sortValue: (r) => r.slip.totalDeductions, render: (r) => money(r.slip.totalDeductions) },
    { key: 'net', header: 'Take-home', align: 'right', sortValue: (r) => r.slip.netPay, render: (r) => <strong>{money(r.slip.netPay)}</strong> },
    {
      key: 'change', header: 'Change', align: 'right', sortValue: (r) => Math.abs(r.diff),
      render: (r) => <span className={classNames(r.diff > 0 && 'pos', r.diff < 0 && 'neg', isBig(r) && 'strong')}>{r.before ? signedMoney(r.diff) : 'New'}</span>,
    },
    { key: 'why', header: 'Main reason', wide: 'desktop', render: (r) => <span className="small muted">{r.reason}</span> },
  ];

  return (
    <>
      <section className="card">
        <div className="filter-bar">
          <Search label="Find someone" placeholder="Name, job or number" value={query} onChange={setQuery} />
          <Field label="Department">
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="all">All departments</option>
              {[...new Set(db.employees.map((e) => e.department))].sort().map((d) => <option key={d}>{d}</option>)}
            </select>
          </Field>
          <Field label="Show">
            <select value={show} onChange={(e) => setShow(e.target.value as Show)}>
              <option value="all">Everyone</option>
              <option value="big">Changed by {BIG}% or more ({rows.filter(isBig).length})</option>
              <option value="fixed">Changed by your fixes ({fixed.size})</option>
            </select>
          </Field>
        </div>
        <DataTable
          columns={columns}
          rows={shown}
          rowKey={(r) => r.employee.id}
          rowLabel={(r) => `See pay for ${fullName(r.employee)}`}
          onRowClick={(r) => setOpen(r.employee.id)}
          initialSort={{ key: 'change', direction: 'desc' }}
          empty={<EmptyState icon="search" title="Nobody matches" message="Clear the search or choose another department." action={<button type="button" className="btn" onClick={() => { setQuery(''); setDepartment('all'); setShow('all'); }}>Show everyone</button>} />}
          footer={(
            <tr>
              <td>{shown.length} people</td>
              <td className="num wide">{totals.overtimeHours} hr</td>
              <td className="num wide">{money(totals.gross)}</td>
              <td className="num wide">{money(totals.deductions)}</td>
              <td className="num">{money(totals.net)}</td>
              <td className="num">{signedMoney(change)}</td>
              <td className="wide desktop" />
            </tr>
          )}
        />
      </section>
      <div className="bar">
        <span className="muted">
          {before ? `Change is against ${formatPeriod(before.periodStart, before.periodEnd, false)}. ` : ''}Choose a person to see every line.
        </span>
        <button type="button" className="btn primary" onClick={onNext}>
          {run.status === 'computed' ? 'Continue to approval' : 'Go to payslips'} <Icon name="arrowRight" size={16} />
        </button>
      </div>

      {detail && (
        <Modal
          open
          size="lg"
          title={fullName(detail.employee)}
          subtitle={`${detail.employee.position}, ${detail.employee.department}`}
          onClose={() => setOpen(null)}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => void payslipPDF(detail.employee, detail.slip, run, db.settings)}>
                {run.status === 'paid' ? 'Download payslip' : 'Download draft payslip'}
              </button>
              <button type="button" className="btn primary" onClick={() => setOpen(null)}>Done</button>
            </>
          )}
        >
          <CompareTable row={detail} />
        </Modal>
      )}
    </>
  );
}

function CompareTable({ row }: { row: Row }) {
  const block = (side: 'earning' | 'deduction', label: string, now: number, was?: number) => (
    <>
      <tr><td colSpan={4} className="strong" style={{ paddingTop: 18 }}>{label}</td></tr>
      {row.lines.filter((l) => l.side === side && (l.now || l.before)).map((l) => {
        const item = (side === 'earning' ? row.slip.earnings : row.slip.deductions).find((x) => x.code === l.code);
        return (
          <tr key={l.code}>
            <td>{l.label}{item?.detail && <div className="small muted">{item.detail}</div>}</td>
            <td className="num muted wide">{row.before ? money(l.before) : ''}</td>
            <td className="num">{money(l.now)}</td>
            <td className={classNames('num', l.effect > 0 && 'pos', l.effect < 0 && 'neg')}>
              {l.now === l.before ? <span className="muted">Same</span> : signedMoney(round2(l.now - l.before))}
            </td>
          </tr>
        );
      })}
      <tr>
        <td className="strong">Total {label.toLowerCase()}</td>
        <td className="num muted wide">{was !== undefined ? money(was) : ''}</td>
        <td className="num strong">{money(now)}</td>
        <td className="num">{was !== undefined ? signedMoney(round2(now - was)) : ''}</td>
      </tr>
    </>
  );
  return (
    <div className="table-wrap" style={{ margin: '-20px -4px 0' }}>
      <table className="data">
        <thead><tr><th>Line</th><th className="num wide">Last run</th><th className="num">This run</th><th className="num">Change</th></tr></thead>
        <tbody>
          {block('earning', 'Earnings', row.slip.grossPay, row.before?.grossPay)}
          {block('deduction', 'Deductions', row.slip.totalDeductions, row.before?.totalDeductions)}
        </tbody>
        <tfoot>
          <tr>
            <td>Take-home pay</td>
            <td className="num wide">{row.before ? money(row.before.netPay) : ''}</td>
            <td className="num">{money(row.slip.netPay)}</td>
            <td className="num">{row.before ? signedMoney(row.diff) : ''}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
