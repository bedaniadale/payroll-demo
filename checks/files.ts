/**
 * Totals and export files: who is in the bank file, register rows that add up,
 * account number rules, CSV safety and plain letters in emails.
 * Run with: npm run check:files
 */
import { bankFileRows, checkBank, cleanBank, lockAccounts, REGISTER_DEDUCTIONS, splitPayout } from '../src/domain/payout';
import { computeRun, type PayrollPeriod } from '../src/domain/payroll';
import { buildSeedDatabase } from '../src/lib/seed';
import { addDays, plainLetters, round2, sum, toCSV } from '../src/lib/utils';
import type { Employee, PayrollRun, PayslipComputation, WorkflowRequest } from '../src/types';

let failed = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

const db = buildSeedDatabase();
const latest = db.payrollRuns[0];
const month = latest.periodEnd.slice(0, 7);
const monthly: PayrollPeriod = { periodStart: `${month}-01`, periodEnd: latest.periodEnd, payDate: latest.payDate, cycle: 'monthly' };
const unpaidLeave = {
  id: 'lwop', kind: 'leave', employeeId: 'emp_009', leaveType: 'unpaid', startDate: latest.periodStart, endDate: addDays(latest.periodStart, 6), days: 5, halfDay: false, status: 'approved', approvals: [],
} as unknown as WorkflowRequest;
const pay = (employees: Employee[], period: PayrollPeriod = latest, requests = db.requests) =>
  computeRun(employees, db.attendance, requests, db.settings, db.holidays, period);

console.log('Every row adds up: earnings, deductions, register columns, take-home');
const rowsOff = (slips: PayslipComputation[]) => slips.filter((s) =>
  round2(sum(s.earnings, (e) => e.amount)) !== s.grossPay
  || round2(sum(s.deductions, (d) => d.amount)) !== s.totalDeductions
  || round2(sum(REGISTER_DEDUCTIONS, (c) => c.amount(s))) !== s.totalDeductions
  || round2(s.grossPay - s.totalDeductions) !== s.netPay).length;
for (const run of db.payrollRuns) check(`${run.periodStart} to ${run.periodEnd}, ${run.payslips.length} rows`, rowsOff(run.payslips), 0);
check('Full month', rowsOff(pay(db.employees, monthly)), 0);
const onLeave = pay(db.employees, latest, [...db.requests, unpaidLeave]);
check('With unpaid leave', [rowsOff(onLeave), onLeave.some((s) => s.deductions.some((d) => d.code === 'LWOP'))], [0, true]);

console.log('\nBank file and cash add up to the take-home pay');
const newcomer: Employee = { ...db.employees[0], id: 'new', employeeNo: 'NS-1019', firstName: 'Nobank', lastName: 'Testperson', loans: [], bank: { name: '', accountNo: '' } };
const daily: Employee = { ...newcomer, id: 'idle', employeeNo: 'NS-1020', compensation: { basis: 'daily', baseRate: 800, allowance: 0, taxableAllowance: 0 } };
const people = [...db.employees, newcomer, daily];
const run: PayrollRun = { ...latest, payslips: pay(people) };
const split = splitPayout(run.payslips, people);
const net = round2(sum(run.payslips, (s) => s.netPay));
check('People in each group', [split.bank.length, split.other.map((p) => p.slip.employeeId), split.owing.map((p) => p.slip.employeeId)], [18, ['new'], ['idle']]);
check('Three totals make the take-home pay', round2(split.bankTotal + split.otherTotal + split.owingTotal), net);
const file = bankFileRows(run, people);
check('File leaves out people without an account', [file.length - 1, file.some((r) => String(r[0]) === 'NS-1019' || String(r[0]) === 'NS-1020')], [18, false]);
check('File amounts match the bank total', round2(sum(file.slice(1), (r) => Number(r[4]))), split.bankTotal);
check('Account numbers are digits only', file.slice(1).every((r) => /^\d{10,16}$/.test(String(r[3]))), true);
const released = { ...run, payslips: lockAccounts(run.payslips, people) };
const later = people.map((e) => (e.id === 'new' ? { ...e, bank: { name: 'Sample Bank', accountNo: '0000000119' } } : e));
check('An account added after release does not change the file', JSON.stringify(bankFileRows(released, later)), JSON.stringify(file));
check('Before release it does', bankFileRows(run, later).length - 1, 19);

console.log('\nBank account rules');
const problem = (name: string, accountNo: string) => { const p = checkBank({ name, accountNo }); return p.bankName ?? p.accountNo ?? 'fine'; };
check('Left empty', problem(' ', '  '), 'fine');
check('Spaces and dashes are taken out', [problem('Sample Bank', ' 0012-3456 7890 '), cleanBank({ name: ' Sample Bank ', accountNo: ' 0012-3456 7890 ' })], ['fine', { name: 'Sample Bank', accountNo: '001234567890' }]);
check('Number without a bank', problem('', '0012345678'), 'Enter the name of the bank.');
check('Bank without a number', problem('Sample Bank', ''), 'Enter the account number, or clear the bank name.');
check('Letters', problem('Sample Bank', '12345ABC90'), 'Use digits only.');
check('Too short and too long', [problem('Sample Bank', '123456789'), problem('Sample Bank', '12345678901234567')], ['Enter 10 to 16 digits.', 'Enter 10 to 16 digits.']);
check('All zeros', problem('Sample Bank', '0000000000'), 'This cannot be all zeros.');

console.log('\nCSV cells');
check('Formulas are made harmless', toCSV([['=1+1', '+A1', '-A1', '@SUM(A1)', '\t=1']]), "'=1+1,'+A1,'-A1,'@SUM(A1),'\t=1");
check('Numbers stay numbers', toCSV([['-12.50', -12.5, '0000000101']]), '-12.50,-12.5,0000000101');
check('Commas, quotes and line breaks', toCSV([['a,b', 'say "hi"', 'x\ry']]), '"a,b","say ""hi""","x\ry"');

console.log('\nEmails');
check('Accented letters', [plainLetters('Peña'), plainLetters('José'), plainLetters('Dela Cruz')], ['pena', 'jose', 'delacruz']);
check('Sample staff', [db.employees[4].email, db.employees.every((e) => /^[a-z]+\.[a-z]+@northwind\.example$/.test(e.email))], ['jerome.pena@northwind.example', true]);

if (failed) throw new Error(`${failed} checks failed`);
