/**
 * Automated payroll computation engine.
 *
 * Given an employee, their evaluated attendance for a cut-off and the approved
 * overtime/leave requests, this produces a fully itemised payslip: basic pay,
 * premium and overtime pay, night differential, statutory contributions,
 * withholding tax, loan amortisations and the employer-side cost.
 *
 * Conventions used (documented so the numbers are auditable):
 *  - Daily rate  = monthly rate x 12 / working days per year.
 *  - Hourly rate = daily rate / standard hours per day.
 *  - On a semi-monthly cycle, statutory contributions are split evenly across
 *    the two cut-offs and loan amortisations are taken on the second cut-off.
 *  - Monthly salaries already carry holidays that fall on a workday, so working
 *    one earns only the premium. Holidays on a rest day are paid in full.
 *  - Daily staff get 100% for a regular holiday they did not work when they were
 *    present or on paid leave the working day before.
 *  - Night differential is 10% of the rate that applies to each night hour.
 */

import type {
  AttendanceRecord,
  CompanySettings,
  Employee,
  Holiday,
  PayrollLineItem,
  PayrollRun,
  PayslipComputation,
  WorkflowRequest,
} from '../types';
import { addDays, dateRange, dayOfWeek, hoursFromMinutes, round2, sum, timeToMinutes, toISODate, todayISO } from '../lib/utils';
import { nightDifferentialMinutes, nightMinutesWorked } from './attendance';
import { computeStatutory, computeWithholdingTax, type TaxPeriod } from './statutory';

export interface PayrollPeriod {
  periodStart: string;
  periodEnd: string;
  payDate: string;
  cycle: PayrollRun['cycle'];
}

export interface PayrollInputs {
  employee: Employee;
  attendance: AttendanceRecord[];
  requests: WorkflowRequest[];
  settings: CompanySettings;
  holidays: Holiday[];
  period: PayrollPeriod;
}

export interface Rates {
  monthlyRate: number;
  dailyRate: number;
  hourlyRate: number;
  minuteRate: number;
  periodsPerMonth: number;
}

const PAID_LEAVE_TYPES = new Set(['vacation', 'sick', 'emergency', 'bereavement', 'maternity', 'paternity', 'solo_parent']);

export function resolveRates(employee: Employee, settings: CompanySettings, cycle: PayrollRun['cycle']): Rates {
  const { basis, baseRate } = employee.compensation;
  const daysPerYear = settings.workingDaysPerYear || 261;
  const hoursPerDay = settings.standardHoursPerDay || 8;
  const periodsPerMonth = cycle === 'monthly' ? 1 : 2;

  let monthlyRate: number;
  let dailyRate: number;
  if (basis === 'monthly') {
    monthlyRate = baseRate;
    dailyRate = round2((baseRate * 12) / daysPerYear);
  } else if (basis === 'daily') {
    dailyRate = baseRate;
    monthlyRate = round2((baseRate * daysPerYear) / 12);
  } else {
    dailyRate = round2(baseRate * hoursPerDay);
    monthlyRate = round2((dailyRate * daysPerYear) / 12);
  }
  const hourlyRate = basis === 'hourly' ? baseRate : round2(dailyRate / hoursPerDay);
  return { monthlyRate, dailyRate, hourlyRate, minuteRate: hourlyRate / 60, periodsPerMonth };
}

/** Full rates for one day, before asking whether a salary already covers part of it. */
function dayRates(dayType: AttendanceRecord['dayType'], onRestDay: boolean, settings: CompanySettings) {
  const { dayMultipliers: day, overtimeMultipliers: ot } = settings;
  switch (dayType) {
    case 'rest_day': return { day: day.restDay, overtime: ot.restDay };
    case 'regular_holiday':
      return onRestDay
        ? { day: day.regularHolidayRestDay, overtime: ot.regularHolidayRestDay }
        : { day: day.regularHoliday, overtime: ot.regularHoliday };
    case 'special_holiday':
      return onRestDay
        ? { day: day.specialHolidayRestDay, overtime: ot.specialHolidayRestDay }
        : { day: day.specialHoliday, overtime: ot.specialHoliday };
    default: return { day: 1, overtime: ot.regular };
  }
}

/** Hours grouped by the rate they are paid at, so a payslip line can show its own maths. */
class RateHours {
  private byRate = new Map<number, number>();
  add(rate: number, hours: number) { if (hours > 0) this.byRate.set(rate, (this.byRate.get(rate) ?? 0) + hours); }
  get hours() { return sum([...this.byRate.values()], (h) => h); }
  /** Total of hours times rate, to be multiplied by the hourly rate. */
  get weighted() { return sum([...this.byRate], ([rate, hours]) => rate * hours); }
  /** True when every hour is only a premium added to a salary. */
  get premiumOnly() { return [...this.byRate.keys()].every((rate) => rate <= 1); }
  describe(text: (rate: number) => string) {
    return [...this.byRate].sort((a, b) => a[0] - b[0]).map(([rate, hours]) => `${round2(hours)} hr × ${text(rate)}`).join('; ');
  }
}

/**
 * Regular holidays in the period that a daily-paid person did not work but is still paid for:
 * they were present, or on paid leave, on the last working day before the holiday.
 */
function unworkedHolidays(input: PayrollInputs): Holiday[] {
  const { employee, period } = input;
  const byDate = new Map(input.attendance.filter((a) => a.employeeId === employee.id).map((a) => [a.date, a]));
  const holidayDates = new Set(input.holidays.map((h) => h.date));
  const leaveOn = (date: string) => input.requests.find(
    (r) => r.kind === 'leave' && r.employeeId === employee.id && r.status === 'approved' && r.startDate <= date && r.endDate >= date,
  );
  const onPaidLeave = (date: string) => {
    const leave = leaveOn(date);
    return leave?.kind === 'leave' && PAID_LEAVE_TYPES.has(leave.leaveType);
  };
  const isWorkday = (date: string) => employee.schedule.workdays.includes(dayOfWeek(date));
  const present = (date: string) => { const r = byDate.get(date); return !!r?.timeIn && !r.flags.includes('absent'); };

  return input.holidays.filter((h) => {
    if (h.type !== 'regular_holiday' || h.date < period.periodStart || h.date > period.periodEnd) return false;
    // Still to come, worked, or already paid as a day of leave.
    if (h.date >= todayISO() || present(h.date) || (isWorkday(h.date) && onPaidLeave(h.date))) return false;
    for (let day = addDays(h.date, -1); day >= employee.dateHired; day = addDays(day, -1)) {
      if (!isWorkday(day)) continue;
      if (present(day) || onPaidLeave(day)) return true;
      if (!holidayDates.has(day)) return false;
    }
    return false;
  });
}

/** Approved overtime hours per date, so unapproved hours can be excluded from pay. */
function approvedOvertimeByDate(requests: WorkflowRequest[], employeeId: string): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of requests) {
    if (r.kind !== 'overtime' || r.employeeId !== employeeId || r.status !== 'approved') continue;
    map.set(r.date, (map.get(r.date) || 0) + r.hours);
  }
  return map;
}

function approvedLeaveDays(requests: WorkflowRequest[], employee: Employee, start: string, end: string) {
  const employeeId = employee.id;
  const paid = new Map<string, number>();
  let unpaidDays = 0;
  for (const r of requests) {
    if (r.kind !== 'leave' || r.employeeId !== employeeId || r.status !== 'approved') continue;
    // Rest days inside a leave are not leave days (matches countWorkingDays on filing).
    const days = dateRange(r.startDate, r.endDate).filter(
      (d) => d >= start && d <= end && employee.schedule.workdays.includes(dayOfWeek(d)),
    );
    if (days.length === 0) continue;
    const value = r.halfDay ? 0.5 : days.length;
    if (PAID_LEAVE_TYPES.has(r.leaveType)) {
      paid.set(r.leaveType, (paid.get(r.leaveType) || 0) + value);
    } else {
      unpaidDays += value;
    }
  }
  return { paid, unpaidDays };
}

/** Compute one employee's payslip for the given cut-off. */
export function computePayslip(input: PayrollInputs): PayslipComputation {
  const { employee, settings, period } = input;
  const rates = resolveRates(employee, settings, period.cycle);
  const taxPeriod: TaxPeriod = period.cycle === 'monthly' ? 'monthly' : 'semi_monthly';
  const periodDivisor = rates.periodsPerMonth;
  const isMonthly = employee.compensation.basis === 'monthly';
  const percent = (rate: number) => `${round2(rate * 100)}%`;

  const records = input.attendance
    .filter((a) => a.employeeId === employee.id && a.date >= period.periodStart && a.date <= period.periodEnd)
    .sort((a, b) => a.date.localeCompare(b.date));

  const otApproved = approvedOvertimeByDate(input.requests, employee.id);
  const leave = approvedLeaveDays(input.requests, employee, period.periodStart, period.periodEnd);

  /* ------------------------------------------------------ attendance totals */

  // Workdays count towards basic pay. The totals shown on the payslip include rest days and holidays worked.
  let daysPresent = 0;
  let daysWorked = 0;
  let daysAbsent = 0;
  let lateMinutes = 0;
  let undertimeMinutes = 0;
  let minutesWorked = 0;
  let payableOvertimeHours = 0;
  let renderedOvertimeHours = 0;

  let overtimePay = 0;
  const restDay = new RateHours();
  const regularHoliday = new RateHours();
  const specialHoliday = new RateHours();
  const night = new RateHours();

  for (const rec of records) {
    if (rec.flags.includes('absent')) { daysAbsent += 1; continue; }
    if (rec.flags.includes('on_leave')) continue;
    if (!rec.timeIn) continue;

    daysWorked += 1;
    minutesWorked += rec.regularMinutes;
    if (rec.dayType === 'regular') {
      daysPresent += 1;
      lateMinutes += rec.lateMinutes;
      undertimeMinutes += rec.undertimeMinutes;
    }

    const onRestDay = !employee.schedule.workdays.includes(dayOfWeek(rec.date));
    const rate = dayRates(rec.dayType, onRestDay, settings);
    // A monthly salary already pays holidays that fall on a workday: the 261-day factor counts
    // them and nothing is deducted when nobody works, so only the premium is added.
    // Rest days are outside the salary, so those are paid at the full rate.
    const inSalary = isMonthly && !onRestDay ? 1 : 0;
    const dayHours = hoursFromMinutes(rec.regularMinutes);
    if (rec.dayType === 'rest_day') restDay.add(rate.day, dayHours);
    else if (rec.dayType === 'regular_holiday') regularHoliday.add(rate.day - inSalary, dayHours);
    else if (rec.dayType === 'special_holiday') specialHoliday.add(rate.day - inSalary, dayHours);

    // Overtime: pay the lesser of rendered and approved hours when approval is required.
    const rendered = hoursFromMinutes(rec.overtimeMinutes);
    renderedOvertimeHours += rendered;
    const approved = otApproved.get(rec.date) ?? 0;
    const payable = settings.requireApprovedOvertime ? Math.min(rendered, approved) : rendered;
    if (payable > 0) {
      payableOvertimeHours += payable;
      overtimePay += payable * rates.hourlyRate * rate.overtime;
    }

    // Night hours earn their share of the rate that hour is paid at. Overtime is the end of the shift.
    const start = timeToMinutes(rec.timeIn);
    let end = timeToMinutes(rec.timeOut);
    if (start !== null && end !== null) {
      if (end <= start) end += 1440;
      const worked = nightMinutesWorked(start, end, rec.overtimeMinutes, employee.schedule.breakMinutes, settings);
      night.add(rate.day, hoursFromMinutes(worked.regular));
      night.add(rate.overtime, hoursFromMinutes(nightDifferentialMinutes(worked.overtimeFrom, worked.overtimeFrom + payable * 60, settings)));
    }
  }

  const paidLeaveDays = sum([...leave.paid.values()], (v) => v);
  const nightDiffHours = round2(night.hours);
  const nightDiffPay = night.weighted * rates.hourlyRate * settings.nightDiffRate;

  /* ------------------------------------------------------------- earnings */

  const earnings: PayrollLineItem[] = [];
  let basicPay: number;

  if (employee.compensation.basis === 'monthly') {
    // Someone hired during the cut-off is paid for their workdays from the day they started.
    const workdays = dateRange(period.periodStart, period.periodEnd).filter((d) => employee.schedule.workdays.includes(dayOfWeek(d)));
    const employed = workdays.filter((d) => d >= employee.dateHired).length;
    const joined = employed < workdays.length;
    basicPay = round2((rates.monthlyRate / periodDivisor) * (workdays.length ? employed / workdays.length : 1));
    earnings.push({
      code: 'BASIC',
      label: 'Basic pay',
      detail: `${period.cycle === 'monthly' ? 'Monthly rate' : 'Half the monthly rate'}${joined ? `, ${employed} of ${workdays.length} workdays` : ''}`,
      amount: basicPay,
    });
  } else {
    const payableDays = daysPresent + paidLeaveDays;
    basicPay = round2(payableDays * rates.dailyRate);
    earnings.push({
      code: 'BASIC',
      label: 'Basic pay',
      detail: `${round2(payableDays)} days × ₱${rates.dailyRate.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      amount: basicPay,
    });
  }

  if (employee.compensation.basis === 'monthly' && paidLeaveDays > 0) {
    earnings.push({
      code: 'LEAVE',
      label: 'Paid leave',
      detail: `${paidLeaveDays} ${paidLeaveDays === 1 ? 'day' : 'days'}, already in the monthly rate`,
      amount: 0,
    });
  }

  if (overtimePay > 0) {
    earnings.push({
      code: 'OT',
      label: 'Overtime pay',
      detail: `${round2(payableOvertimeHours)} hours${settings.requireApprovedOvertime && renderedOvertimeHours > payableOvertimeHours ? ` approved, ${round2(renderedOvertimeHours)} worked` : ''}`,
      amount: round2(overtimePay),
    });
  }
  if (nightDiffPay > 0) {
    const share = percent(settings.nightDiffRate);
    earnings.push({
      code: 'ND',
      label: 'Night differential',
      detail: night.describe((rate) => (rate === 1 ? share : `${share} of the ${percent(rate)} rate`)),
      amount: round2(nightDiffPay),
    });
  }
  const premium = (rate: number) => (rate <= 1 ? `${percent(rate)}, on top of salary` : percent(rate));
  if (restDay.hours > 0) {
    earnings.push({ code: 'RD', label: 'Rest day pay', detail: restDay.describe(percent), amount: round2(restDay.weighted * rates.hourlyRate) });
  }
  if (!isMonthly) {
    const days = unworkedHolidays(input).length;
    if (days > 0) {
      earnings.push({
        code: 'RHU',
        label: 'Regular holiday, not worked',
        detail: `${days} ${days === 1 ? 'day' : 'days'} × ₱${rates.dailyRate.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        amount: round2(days * rates.dailyRate),
      });
    }
  }
  if (regularHoliday.hours > 0) {
    earnings.push({
      code: 'RH',
      label: regularHoliday.premiumOnly ? 'Regular holiday premium' : 'Regular holiday pay',
      detail: regularHoliday.describe(premium),
      amount: round2(regularHoliday.weighted * rates.hourlyRate),
    });
  }
  if (specialHoliday.hours > 0) {
    earnings.push({
      code: 'SH',
      label: specialHoliday.premiumOnly ? 'Special holiday premium' : 'Special holiday pay',
      detail: specialHoliday.describe(premium),
      amount: round2(specialHoliday.weighted * rates.hourlyRate),
    });
  }

  const taxableAllowance = round2(employee.compensation.taxableAllowance / periodDivisor);
  const nonTaxableAllowance = round2(employee.compensation.allowance / periodDivisor);
  if (taxableAllowance > 0) {
    earnings.push({ code: 'ALLOW_T', label: 'Taxable allowance', amount: taxableAllowance });
  }
  if (nonTaxableAllowance > 0) {
    earnings.push({ code: 'ALLOW_NT', label: 'Allowance (non-taxable)', detail: 'De minimis', amount: nonTaxableAllowance });
  }

  const grossPay = round2(sum(earnings, (e) => e.amount));

  /* ----------------------------------------------------------- deductions */

  const deductions: PayrollLineItem[] = [];

  const absenceDeduction =
    employee.compensation.basis === 'monthly' ? round2(daysAbsent * rates.dailyRate) : 0;
  // Daily staff are simply not paid for the day, so there is nothing to take off.
  const unpaidLeaveDeduction = isMonthly ? round2(leave.unpaidDays * rates.dailyRate) : 0;
  const lateDeduction = settings.lateDeductionEnabled ? round2(lateMinutes * rates.minuteRate) : 0;
  const undertimeDeduction = settings.lateDeductionEnabled ? round2(undertimeMinutes * rates.minuteRate) : 0;

  if (absenceDeduction > 0) {
    deductions.push({ code: 'ABS', label: 'Absences', detail: `${daysAbsent} ${daysAbsent === 1 ? 'day' : 'days'}`, amount: absenceDeduction });
  }
  if (unpaidLeaveDeduction > 0) {
    deductions.push({ code: 'LWOP', label: 'Leave without pay', detail: `${leave.unpaidDays} ${leave.unpaidDays === 1 ? 'day' : 'days'}`, amount: unpaidLeaveDeduction });
  }
  if (lateDeduction > 0) {
    deductions.push({ code: 'LATE', label: 'Tardiness', detail: `${lateMinutes} min`, amount: lateDeduction });
  }
  if (undertimeDeduction > 0) {
    deductions.push({ code: 'UT', label: 'Undertime', detail: `${undertimeMinutes} min`, amount: undertimeDeduction });
  }

  // Statutory contributions are based on the monthly compensation, then split
  // across the cut-offs of the cycle.
  const monthlyBasic = rates.monthlyRate;
  const monthlyComp = round2(rates.monthlyRate + employee.compensation.taxableAllowance);
  const statutory = computeStatutory(monthlyBasic, monthlyComp);

  const sssEE = round2(statutory.sssEmployee / periodDivisor);
  const phEE = round2(statutory.philhealthEmployee / periodDivisor);
  const piEE = round2(statutory.pagibigEmployee / periodDivisor);

  deductions.push({ code: 'SSS', label: 'SSS contribution', detail: `Salary credit ₱${statutory.sssMSC.toLocaleString()}`, amount: sssEE });
  deductions.push({ code: 'PHIC', label: 'PhilHealth', detail: '2.5% employee share', amount: phEE });
  deductions.push({ code: 'HDMF', label: 'Pag-IBIG', detail: '2% employee share', amount: piEE });

  const attendanceDeductions = round2(absenceDeduction + unpaidLeaveDeduction + lateDeduction + undertimeDeduction);
  const statutoryPeriod = round2(sssEE + phEE + piEE);
  const taxableIncome = round2(
    Math.max(0, grossPay - nonTaxableAllowance - attendanceDeductions - statutoryPeriod),
  );
  const tax = computeWithholdingTax(taxableIncome, taxPeriod);
  if (tax.tax > 0) {
    deductions.push({ code: 'WTAX', label: 'Withholding tax', detail: tax.bracketLabel, amount: tax.tax });
  }

  // Loan amortisations fall on the monthly run or the second semi-monthly cut-off.
  const loansDue = period.cycle === 'semi_monthly_1' ? [] : employee.loans.filter((l) => l.remaining > 0);
  for (const loan of loansDue) {
    const amount = round2(Math.min(loan.amortization, loan.remaining));
    if (amount <= 0) continue;
    deductions.push({
      code: `LOAN_${loan.type.toUpperCase()}`,
      label: loan.label,
      detail: `Balance ₱${loan.remaining.toLocaleString()}`,
      amount,
    });
  }

  const totalDeductions = round2(sum(deductions, (d) => d.amount));
  const netPay = round2(grossPay - totalDeductions);

  /* -------------------------------------------------------- employer cost */

  const employerCost: PayrollLineItem[] = [
    { code: 'SSS_ER', label: 'SSS employer share', amount: round2(statutory.sssEmployer / periodDivisor) },
    { code: 'EC', label: 'Employees compensation', amount: round2(statutory.sssEC / periodDivisor) },
    { code: 'PHIC_ER', label: 'PhilHealth employer share', amount: round2(statutory.philhealthEmployer / periodDivisor) },
    { code: 'HDMF_ER', label: 'Pag-IBIG employer share', amount: round2(statutory.pagibigEmployer / periodDivisor) },
  ];

  const thirteenthMonthAccrual = round2(basicPay / 12);

  return {
    employeeId: employee.id,
    monthlyRate: rates.monthlyRate,
    dailyRate: rates.dailyRate,
    hourlyRate: rates.hourlyRate,
    daysPresent: daysWorked,
    daysAbsent,
    hoursWorked: hoursFromMinutes(minutesWorked),
    overtimeHours: round2(payableOvertimeHours),
    nightDiffHours,
    lateMinutes,
    undertimeMinutes,
    leaveDaysPaid: paidLeaveDays,
    earnings,
    deductions,
    grossPay,
    taxableIncome,
    totalDeductions,
    netPay,
    employerCost,
    thirteenthMonthAccrual,
  };
}

/** Compute every payslip for a run. */
export function computeRun(
  employees: Employee[],
  attendance: AttendanceRecord[],
  requests: WorkflowRequest[],
  settings: CompanySettings,
  holidays: Holiday[],
  period: PayrollPeriod,
): PayslipComputation[] {
  return employees
    .filter((e) => e.status !== 'resigned' && e.dateHired <= period.periodEnd)
    .map((employee) => computePayslip({ employee, attendance, requests, settings, holidays, period }));
}

/** The usual pay day for a cut-off, before weekends and holidays move it. */
export function usualPayDay(period: Pick<PayrollPeriod, 'periodEnd' | 'cycle'>): string {
  // Pay follows one cut-off later, which leaves time to check hours: the 1st to 15th is paid at
  // month end, the 16th onward on the 15th of the next month, and a full month on the 5th after it.
  const [year, month] = period.periodEnd.split('-').map(Number);
  if (period.cycle === 'semi_monthly_1') return toISODate(new Date(year, month, 0));
  return toISODate(new Date(year, month, period.cycle === 'monthly' ? 5 : 15));
}

/** Banks move money on weekdays that are not holidays. */
export function isBankDay(date: string, holidays: Holiday[]): boolean {
  const day = dayOfWeek(date);
  return day !== 0 && day !== 6 && !holidays.some((h) => h.date === date);
}

/**
 * The day pay arrives: the last bank day on or before the usual pay day. With `today`, a run
 * still open after that day pays on the next bank day instead of a date in the past.
 */
export function payDayFor(period: Pick<PayrollPeriod, 'periodEnd' | 'cycle'>, holidays: Holiday[], today?: string): string {
  let date = usualPayDay(period);
  while (!isBankDay(date, holidays)) date = addDays(date, -1);
  if (today && date < today) {
    date = today;
    while (!isBankDay(date, holidays)) date = addDays(date, 1);
  }
  return date;
}

/** Hours keep coming in until the last day of the cut-off is over. */
export const hoursAreIn = (period: Pick<PayrollPeriod, 'periodEnd'>, today = todayISO()) => period.periodEnd < today;

/** Cut-off boundaries for a month under the configured cycle. */
export function buildPeriods(year: number, month: number, cycle: CompanySettings['payCycle'], holidays: Holiday[]): PayrollPeriod[] {
  const p = (n: number) => String(n).padStart(2, '0');
  const lastDay = new Date(year, month, 0).getDate();
  const ym = `${year}-${p(month)}`;
  const make = (from: number, to: number, part: PayrollRun['cycle']): PayrollPeriod => {
    const span = { periodStart: `${ym}-${p(from)}`, periodEnd: `${ym}-${p(to)}`, cycle: part };
    return { ...span, payDate: payDayFor(span, holidays) };
  };
  return cycle === 'monthly'
    ? [make(1, lastDay, 'monthly')]
    : [make(1, 15, 'semi_monthly_1'), make(16, lastDay, 'semi_monthly_2')];
}

/** The cut-off that follows a run. A switch to monthly pay waits for the next full month. */
export function periodAfter(run: Pick<PayrollRun, 'periodEnd'>, cycle: CompanySettings['payCycle'], holidays: Holiday[]): PayrollPeriod {
  const from = addDays(run.periodEnd, 1);
  const [year, month] = from.split('-').map(Number);
  return buildPeriods(year, month, cycle, holidays).find((p) => p.periodStart === from)
    ?? buildPeriods(year, month, 'semi_monthly', holidays).find((p) => p.periodStart <= from && p.periodEnd >= from)!;
}

/** The last `count` cut-offs that ended before `today`, oldest first. */
export function closedPeriods(today: string, count: number, cycle: CompanySettings['payCycle'], holidays: Holiday[]): PayrollPeriod[] {
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  let out: PayrollPeriod[] = [];
  while (out.length < count) {
    out = [...buildPeriods(year, month, cycle, holidays).filter((p) => p.periodEnd < today), ...out];
    month -= 1;
    if (month === 0) { month = 12; year -= 1; }
  }
  return out.slice(-count);
}

export function runReference(period: PayrollPeriod): string {
  return `PR-${period.periodStart.replace(/-/g, '').slice(0, 6)}-${period.cycle === 'semi_monthly_2' ? '02' : '01'}`;
}

export function cycleLabel(cycle: PayrollRun['cycle']): string {
  if (cycle === 'monthly') return 'Monthly';
  return cycle === 'semi_monthly_1' ? '1st cut-off' : '2nd cut-off';
}

export interface RunTotals {
  headcount: number;
  gross: number;
  deductions: number;
  net: number;
  tax: number;
  statutoryEE: number;
  employerCost: number;
  overtimeHours: number;
}

export function runTotals(payslips: PayslipComputation[]): RunTotals {
  const pick = (p: PayslipComputation, codes: string[]) =>
    sum(p.deductions.filter((d) => codes.some((c) => d.code.startsWith(c))), (d) => d.amount);
  return {
    headcount: payslips.length,
    gross: round2(sum(payslips, (p) => p.grossPay)),
    deductions: round2(sum(payslips, (p) => p.totalDeductions)),
    net: round2(sum(payslips, (p) => p.netPay)),
    tax: round2(sum(payslips, (p) => pick(p, ['WTAX']))),
    statutoryEE: round2(sum(payslips, (p) => pick(p, ['SSS', 'PHIC', 'HDMF']))),
    employerCost: round2(sum(payslips, (p) => sum(p.employerCost, (e) => e.amount))),
    overtimeHours: round2(sum(payslips, (p) => p.overtimeHours)),
  };
}
