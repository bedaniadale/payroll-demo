/**
 * What one worked day adds to gross pay, for monthly and daily staff on the same rate,
 * plus unworked regular holidays, night differential and pay days.
 * Run with: npm run check:pay
 *
 * A 261-day factor counts workdays, regular holidays and special days as paid and leaves
 * out Saturdays, Sundays and rest days (DOLE-BWC, FAQs on Labor Standards, EEMR table).
 */
import { buildDayContext, evaluateDay } from '../src/domain/attendance';
import { buildPeriods, computePayslip, hoursAreIn, payDayFor, periodAfter, type PayrollPeriod } from '../src/domain/payroll';
import { buildEmployees, DEFAULT_SETTINGS } from '../src/lib/seed';
import type { Employee, Holiday, WorkflowRequest } from '../src/types';

const holidays: Holiday[] = [
  { id: 'sp', date: '2026-12-08', name: 'Special, on a Tuesday', type: 'special_holiday' },
  { id: 'rh', date: '2026-12-10', name: 'Regular, on a Thursday', type: 'regular_holiday' },
  { id: 'spr', date: '2026-12-12', name: 'Special, on a Saturday', type: 'special_holiday' },
  { id: 'rhr', date: '2026-12-13', name: 'Regular, on a Sunday', type: 'regular_holiday' },
];
const period: PayrollPeriod = { periodStart: '2026-12-01', periodEnd: '2026-12-15', payDate: '2026-12-31', cycle: 'semi_monthly_1' };

// Both work out to ₱1,200 a day and ₱150 an hour.
const base = buildEmployees()[0];
type Basis = 'monthly' | 'daily';
type Shift = [from: string, to: string];
const staff = (basis: Basis, [timeIn, timeOut]: Shift): Employee => ({
  ...base, dateHired: '2025-01-06', loans: [],
  schedule: { ...base.schedule, timeIn, timeOut, breakMinutes: 60, workdays: [1, 2, 3, 4, 5] },
  compensation: { basis, baseRate: basis === 'monthly' ? 26100 : 1200, allowance: 0, taxableAllowance: 0 },
});

interface Day { date: string; in?: string; out?: string }
function slip(basis: Basis, days: Day[], opts: { shift?: Shift; requests?: WorkflowRequest[]; needsApproval?: boolean } = {}) {
  const { shift = ['08:00', '17:00'], requests = [], needsApproval = false } = opts;
  const settings = { ...DEFAULT_SETTINGS, requireApprovedOvertime: needsApproval };
  const employee = staff(basis, shift);
  const ctx = buildDayContext(settings, holidays, requests);
  const attendance = days.map(({ date, in: from = shift[0], out }) => evaluateDay({
    employee, date, ctx,
    punches: out ? [{ time: from, direction: 'in', id: 'i' }, { time: out, direction: 'out', id: 'o' }] : [],
  }));
  return computePayslip({ employee, attendance, requests, settings, holidays, period });
}
type Slip = ReturnType<typeof slip>;
const cents = (n: number) => Math.round(n * 100) / 100;
/** Gross pay less attendance deductions. */
const value = (s: Slip) =>
  s.grossPay - s.deductions.filter((d) => ['ABS', 'LATE', 'UT', 'LWOP'].includes(d.code)).reduce((t, d) => t + d.amount, 0);
const amount = (s: Slip, code: string) => s.earnings.find((e) => e.code === code)?.amount ?? 0;
const text = (s: Slip, code: string) => { const e = s.earnings.find((x) => x.code === code); return `${e?.label}: ${e?.detail}`; };

let failed = 0;
function check(name: string, got: unknown[], want: unknown[]) {
  const ok = got.every((g, i) => g === want[i]);
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(46)} ${got.join('  |  ')}${ok ? '' : `   expected ${want.join('  |  ')}`}`);
}
const both = (get: (basis: Basis) => number) => [cents(get('monthly')), cents(get('daily'))];

console.log('\nWhat one day adds to pay: monthly | daily');
const DONE = '17:00';
const LATE = '19:00'; // two hours of overtime
const oneDay: [string, string, string | undefined, number, number][] = [
  ['Regular day, worked', '2026-12-02', DONE, 0, 1200],
  ['Regular day, absent', '2026-12-02', undefined, -1200, 0],
  ['Rest day, worked', '2026-12-05', DONE, 1560, 1560],
  ['Special holiday, not worked', '2026-12-08', undefined, 0, 0],
  ['Special holiday, worked', '2026-12-08', DONE, 360, 1560],
  ['Special holiday, 2 hours over', '2026-12-08', LATE, 360 + 507, 1560 + 507],
  ['Special holiday on a rest day', '2026-12-12', DONE, 1800, 1800],
  ['Special holiday on a rest day, 2 hours over', '2026-12-12', LATE, 1800 + 585, 1800 + 585],
  ['Regular holiday, worked', '2026-12-10', DONE, 1200, 2400],
  ['Regular holiday, 2 hours over', '2026-12-10', LATE, 1200 + 780, 2400 + 780],
  ['Regular holiday on a rest day', '2026-12-13', DONE, 3120, 3120],
  ['Regular holiday on a rest day, 2 hours over', '2026-12-13', LATE, 3120 + 1014, 3120 + 1014],
];
for (const [name, date, out, monthly, daily] of oneDay) {
  check(name, both((b) => value(slip(b, [{ date, out }])) - value(slip(b, []))), [monthly, daily]);
}

console.log('\nRegular holiday not worked, its own line: monthly | daily');
const leave = (type: string, startDate: string, endDate = startDate) => ({
  id: type, kind: 'leave', employeeId: base.id, leaveType: type, startDate, endDate, days: 1, halfDay: false, status: 'approved', approvals: [],
}) as unknown as WorkflowRequest;
const WED = '2026-12-09';
const FRI = '2026-12-11';
const unworked: [string, Day[], WorkflowRequest[], number][] = [
  ['Present the working day before', [{ date: WED, out: DONE }], [], 1200],
  ['Paid leave the working day before', [{ date: WED }], [leave('vacation', WED)], 1200],
  ['Unpaid leave the working day before', [{ date: WED }], [leave('unpaid', WED)], 0],
  ['Absent the working day before', [{ date: WED }], [], 0],
  ['Holiday on Sunday, present on Friday', [{ date: WED }, { date: FRI, out: DONE }], [], 1200],
  ['Holiday on Sunday, absent on Friday', [{ date: WED }, { date: FRI }, { date: '2026-12-12', out: DONE }], [], 0],
  ['Both holidays earned', [{ date: WED, out: DONE }, { date: FRI, out: DONE }], [], 2400],
  ['Holiday worked instead', [{ date: WED, out: DONE }, { date: '2026-12-10', out: DONE }, { date: FRI }], [], 0],
  ['Holiday inside paid leave, not paid twice', [{ date: WED }, { date: FRI }], [leave('vacation', WED, '2026-12-10')], 0],
];
for (const [name, days, requests, daily] of unworked) {
  check(name, both((b) => amount(slip(b, days, { requests }), 'RHU')), [0, daily]);
}

console.log('\nNight differential: monthly | daily');
const NIGHT: Shift = ['21:00', '06:00']; // seven night hours once the unpaid break is out
const MID: Shift = ['13:00', '22:00'];
const night: [string, Shift, string, string, number][] = [
  ['Regular night', NIGHT, '2026-12-02', '06:00', 105],
  ['Regular day, 2 night hours of overtime', MID, '2026-12-02', '00:00', 37.5],
  ['Rest day night', NIGHT, '2026-12-05', '06:00', 136.5],
  ['Special holiday night', NIGHT, '2026-12-08', '06:00', 136.5],
  ['Special holiday on a rest day night', NIGHT, '2026-12-12', '06:00', 157.5],
  ['Regular holiday night', NIGHT, '2026-12-10', '06:00', 210],
  ['Regular holiday, 2 night hours of overtime', MID, '2026-12-10', '00:00', 78],
  ['Regular holiday on a rest day night', NIGHT, '2026-12-13', '06:00', 273],
];
for (const [name, shift, date, out, want] of night) {
  check(name, both((b) => amount(slip(b, [{ date, out }], { shift }), 'ND')), [want, want]);
}
check('Overtime that was not approved', both((b) => amount(slip(b, [{ date: '2026-12-02', out: '00:00' }], { shift: MID, needsApproval: true }), 'ND')), [0, 0]);

console.log('\nHired during the cut-off');
const joiner = computePayslip({ employee: { ...staff('monthly', ['08:00', '17:00']), dateHired: '2026-12-07' }, attendance: [], requests: [], settings: DEFAULT_SETTINGS, holidays, period });
check('Monthly staff from 7 Dec, 7 of 11 workdays', [amount(joiner, 'BASIC'), text(joiner, 'BASIC')], [8304.55, 'Basic pay: Half the monthly rate, 7 of 11 workdays']);

console.log('\nWording');
const special = [{ date: '2026-12-08', out: DONE }];
check('Special holiday', [text(slip('monthly', special), 'SH'), text(slip('daily', special), 'SH')],
  ['Special holiday premium: 8 hr × 30%, on top of salary', 'Special holiday pay: 8 hr × 130%']);
const restHoliday = [{ date: '2026-12-13', out: DONE }];
check('Regular holiday on a rest day', [text(slip('monthly', restHoliday), 'RH'), text(slip('daily', restHoliday), 'RH')],
  ['Regular holiday pay: 8 hr × 260%', 'Regular holiday pay: 8 hr × 260%']);
check('Regular holiday not worked', [text(slip('daily', [{ date: WED, out: DONE }]), 'RHU')], ['Regular holiday, not worked: 1 day × ₱1,200.00']);
check('Night differential', [text(slip('daily', [{ date: '2026-12-02', out: '00:00' }], { shift: MID }), 'ND')], ['Night differential: 2 hr × 10% of the 125% rate']);

console.log('\nPay days');
const yearEnd: Holiday[] = [
  ['2026-11-30', 'regular_holiday'], ['2026-12-30', 'regular_holiday'], ['2026-12-31', 'special_holiday'], ['2027-01-01', 'regular_holiday'],
].map(([date, type]) => ({ id: date, date, name: date, type }) as Holiday);
const [first, second] = buildPeriods(2026, 12, 'semi_monthly', yearEnd);
check('1 to 15 Dec, both 30 and 31 Dec are holidays', [first.payDate], ['2026-12-29']);
check('16 to 31 Dec, 15 Jan is a Friday', [second.payDate], ['2027-01-15']);
check('1 to 15 Nov, 30 Nov is a Monday holiday', [buildPeriods(2026, 11, 'semi_monthly', yearEnd)[0].payDate], ['2026-11-27']);
check('16 to 31 Oct, 15 Nov is a Sunday', [buildPeriods(2026, 10, 'semi_monthly', yearEnd)[1].payDate], ['2026-11-13']);
check('Released late, on 30 Dec', [payDayFor(first, yearEnd, '2026-12-30')], ['2027-01-04']);
check('Hours in on the last day, and the day after', [hoursAreIn(second, '2026-12-31'), hoursAreIn(second, '2027-01-01')], [false, true]);
const after = periodAfter(first, 'monthly', yearEnd);
check('Switch to monthly pay in mid-month', [after.periodStart, after.periodEnd, periodAfter(after, 'monthly', yearEnd).periodEnd], ['2026-12-16', '2026-12-31', '2027-01-31']);

if (failed) throw new Error(`${failed} pay rule checks failed`);
