/**
 * Deterministic demo dataset: employees, device punches, evaluated attendance,
 * in-flight requests and one completed payroll run.
 *
 * A fixed RNG seed keeps the data stable across reloads so screenshots, totals
 * and payslips do not drift between sessions.
 */

import type {
  AttendanceRecord,
  CompanySettings,
  Database,
  Employee,
  EmploymentEvent,
  Holiday,
  LeaveType,
  PayrollRun,
  RawPunch,
  WorkflowRequest,
} from '../types';
import {
  addDays,
  dateRange,
  dayOfWeek,
  makeRng,
  minutesToTime,
  plainLetters,
  round2,
  timeToMinutes,
  todayISO,
  uid,
} from './utils';
import { buildDayContext, rebuildAttendance } from '../domain/attendance';
import { closedPeriods, computeRun, payDayFor, runReference, type PayrollPeriod } from '../domain/payroll';
import { lockAccounts } from '../domain/payout';
import { createLeaveRequest, createOvertimeRequest, applyDecision } from '../domain/workflow';

/** Raise this when seeded data or pay rules change, so saved demos start fresh. */
export const DATA_VERSION = 5;

export const DEFAULT_SETTINGS: CompanySettings = {
  companyName: 'Northwind Solutions Inc.',
  address: '5F Northwind Sample Building, 100 Sample Street, Makati City',
  tin: '000-000-000-000',
  logoText: 'NS',
  payCycle: 'semi_monthly',
  workingDaysPerYear: 261,
  standardHoursPerDay: 8,
  nightDiffStart: '22:00',
  nightDiffEnd: '06:00',
  nightDiffRate: 0.1,
  overtimeMultipliers: {
    regular: 1.25,
    restDay: 1.69,
    regularHoliday: 2.6,
    specialHoliday: 1.69,
    regularHolidayRestDay: 3.38,
    specialHolidayRestDay: 1.95,
  },
  dayMultipliers: {
    restDay: 1.3,
    regularHoliday: 2.0,
    specialHoliday: 1.3,
    regularHolidayRestDay: 2.6,
    specialHolidayRestDay: 1.5,
  },
  lateDeductionEnabled: true,
  minimumOvertimeMinutes: 30,
  requireApprovedOvertime: true,
};

const AVATAR_COLORS = ['#4f46e5', '#0891b2', '#c026d3', '#ea580c', '#16a34a', '#dc2626', '#7c3aed', '#0284c7', '#b45309', '#059669'];

const DAY_SHIFT = { workdays: [1, 2, 3, 4, 5], timeIn: '08:00', timeOut: '17:00', breakMinutes: 60, graceMinutes: 15 };
const MID_SHIFT = { workdays: [1, 2, 3, 4, 5], timeIn: '13:00', timeOut: '22:00', breakMinutes: 60, graceMinutes: 15 };
const NIGHT_SHIFT = { workdays: [0, 1, 2, 3, 4], timeIn: '21:00', timeOut: '06:00', breakMinutes: 60, graceMinutes: 10 };

const ZERO_BALANCES: Record<LeaveType, number> = {
  vacation: 0, sick: 0, emergency: 0, bereavement: 0,
  maternity: 0, paternity: 0, solo_parent: 0, unpaid: 0,
};

interface SeedPerson {
  first: string;
  middle: string;
  last: string;
  role: Employee['role'];
  dept: string;
  position: string;
  rate: number;
  basis: Employee['compensation']['basis'];
  type: Employee['employmentType'];
  hired: string;
  shift: typeof DAY_SHIFT;
  managerIdx: number | null;
  allowance: number;
  taxableAllowance: number;
  birth: string;
  civil: Employee['civilStatus'];
  dependents: number;
}

const PEOPLE: SeedPerson[] = [
  { first: 'Maria', middle: 'Reyes', last: 'Santos', role: 'hr', dept: 'Human Resources', position: 'HR Director', rate: 110000, basis: 'monthly', type: 'regular', hired: '2016-03-14', shift: DAY_SHIFT, managerIdx: null, allowance: 4000, taxableAllowance: 6000, birth: '1984-07-22', civil: 'married', dependents: 2 },
  { first: 'Antonio', middle: 'Cruz', last: 'Delgado', role: 'manager', dept: 'Engineering', position: 'Engineering Manager', rate: 135000, basis: 'monthly', type: 'regular', hired: '2017-08-01', shift: DAY_SHIFT, managerIdx: null, allowance: 4000, taxableAllowance: 8000, birth: '1986-01-09', civil: 'married', dependents: 3 },
  { first: 'Grace', middle: 'Lim', last: 'Villanueva', role: 'manager', dept: 'Operations', position: 'Operations Manager', rate: 98000, basis: 'monthly', type: 'regular', hired: '2018-02-19', shift: DAY_SHIFT, managerIdx: null, allowance: 4000, taxableAllowance: 5000, birth: '1988-11-30', civil: 'single', dependents: 0 },
  { first: 'Ramon', middle: 'Bautista', last: 'Ocampo', role: 'manager', dept: 'Customer Support', position: 'Support Manager', rate: 86000, basis: 'monthly', type: 'regular', hired: '2019-06-03', shift: NIGHT_SHIFT, managerIdx: null, allowance: 4000, taxableAllowance: 4000, birth: '1990-04-17', civil: 'married', dependents: 1 },

  { first: 'Jerome', middle: 'Dela', last: 'Peña', role: 'employee', dept: 'Engineering', position: 'Senior Software Engineer', rate: 92000, basis: 'monthly', type: 'regular', hired: '2019-09-16', shift: DAY_SHIFT, managerIdx: 1, allowance: 2500, taxableAllowance: 3000, birth: '1992-02-11', civil: 'single', dependents: 0 },
  { first: 'Katrina', middle: 'Uy', last: 'Mendoza', role: 'employee', dept: 'Engineering', position: 'Software Engineer', rate: 68000, basis: 'monthly', type: 'regular', hired: '2021-01-11', shift: DAY_SHIFT, managerIdx: 1, allowance: 2500, taxableAllowance: 2000, birth: '1995-06-28', civil: 'single', dependents: 0 },
  { first: 'Paolo', middle: 'Garcia', last: 'Rivera', role: 'employee', dept: 'Engineering', position: 'QA Engineer', rate: 52000, basis: 'monthly', type: 'regular', hired: '2022-04-04', shift: DAY_SHIFT, managerIdx: 1, allowance: 2500, taxableAllowance: 1500, birth: '1996-12-02', civil: 'single', dependents: 0 },
  { first: 'Bianca', middle: 'Tan', last: 'Salazar', role: 'employee', dept: 'Engineering', position: 'Junior Developer', rate: 38000, basis: 'monthly', type: 'probationary', hired: addDays(todayISO(), -95), shift: DAY_SHIFT, managerIdx: 1, allowance: 2000, taxableAllowance: 0, birth: '2000-03-19', civil: 'single', dependents: 0 },

  { first: 'Miguel', middle: 'Torres', last: 'Aquino', role: 'employee', dept: 'Operations', position: 'Logistics Supervisor', rate: 46000, basis: 'monthly', type: 'regular', hired: '2020-07-13', shift: DAY_SHIFT, managerIdx: 2, allowance: 2500, taxableAllowance: 2500, birth: '1993-08-05', civil: 'married', dependents: 2 },
  { first: 'Ana', middle: 'Flores', last: 'Domingo', role: 'employee', dept: 'Operations', position: 'Warehouse Associate', rate: 1100, basis: 'daily', type: 'regular', hired: '2021-10-25', shift: DAY_SHIFT, managerIdx: 2, allowance: 2000, taxableAllowance: 0, birth: '1997-01-14', civil: 'single', dependents: 1 },
  { first: 'Rodel', middle: 'Navarro', last: 'Castillo', role: 'employee', dept: 'Operations', position: 'Warehouse Associate', rate: 1050, basis: 'daily', type: 'regular', hired: '2022-02-07', shift: DAY_SHIFT, managerIdx: 2, allowance: 2000, taxableAllowance: 0, birth: '1994-09-23', civil: 'married', dependents: 3 },
  { first: 'Liza', middle: 'Ramos', last: 'Fernandez', role: 'employee', dept: 'Operations', position: 'Inventory Clerk', rate: 34000, basis: 'monthly', type: 'regular', hired: '2023-03-06', shift: MID_SHIFT, managerIdx: 2, allowance: 2000, taxableAllowance: 0, birth: '1998-05-31', civil: 'single', dependents: 0 },

  { first: 'Diego', middle: 'Morales', last: 'Ignacio', role: 'employee', dept: 'Customer Support', position: 'Support Team Lead', rate: 54000, basis: 'monthly', type: 'regular', hired: '2020-11-09', shift: NIGHT_SHIFT, managerIdx: 3, allowance: 2500, taxableAllowance: 4000, birth: '1993-10-08', civil: 'single', dependents: 0 },
  { first: 'Camille', middle: 'Sy', last: 'Buenaventura', role: 'employee', dept: 'Customer Support', position: 'Support Specialist', rate: 33000, basis: 'monthly', type: 'regular', hired: '2022-08-22', shift: NIGHT_SHIFT, managerIdx: 3, allowance: 2000, taxableAllowance: 3500, birth: '1999-02-26', civil: 'single', dependents: 0 },
  { first: 'Nathan', middle: 'Yu', last: 'Panganiban', role: 'employee', dept: 'Customer Support', position: 'Support Specialist', rate: 31000, basis: 'monthly', type: 'probationary', hired: addDays(todayISO(), -140), shift: NIGHT_SHIFT, managerIdx: 3, allowance: 2000, taxableAllowance: 3500, birth: '2001-07-04', civil: 'single', dependents: 0 },

  { first: 'Erika', middle: 'Gonzales', last: 'Padilla', role: 'employee', dept: 'Finance', position: 'Payroll Officer', rate: 58000, basis: 'monthly', type: 'regular', hired: '2019-05-20', shift: DAY_SHIFT, managerIdx: 0, allowance: 2500, taxableAllowance: 2000, birth: '1991-12-12', civil: 'married', dependents: 1 },
  { first: 'Victor', middle: 'Reyes', last: 'Manalo', role: 'employee', dept: 'Finance', position: 'Accounting Associate', rate: 41000, basis: 'monthly', type: 'regular', hired: '2021-09-01', shift: DAY_SHIFT, managerIdx: 0, allowance: 2000, taxableAllowance: 0, birth: '1996-04-15', civil: 'single', dependents: 0 },
  { first: 'Sofia', middle: 'Alonzo', last: 'Bermudez', role: 'employee', dept: 'Human Resources', position: 'HR Generalist', rate: 39000, basis: 'monthly', type: 'regular', hired: '2022-06-13', shift: DAY_SHIFT, managerIdx: 0, allowance: 2000, taxableAllowance: 0, birth: '1997-08-09', civil: 'single', dependents: 0 },
];

function balancesFor(person: SeedPerson, rng: () => number): Record<LeaveType, number> {
  const tenureYears = Math.max(0, new Date().getFullYear() - Number(person.hired.slice(0, 4)));
  const vacation = person.type === 'probationary' ? 0 : Math.min(20, 10 + tenureYears);
  return {
    ...ZERO_BALANCES,
    vacation: round2(vacation - Math.floor(rng() * 5)),
    sick: person.type === 'probationary' ? 0 : Math.max(2, 15 - Math.floor(rng() * 6)),
    emergency: 3,
    bereavement: 3,
    maternity: person.civil === 'married' ? 105 : 0,
    paternity: person.civil === 'married' ? 7 : 0,
    solo_parent: 0,
    unpaid: 0,
  };
}

function historyFor(person: SeedPerson, id: string): EmploymentEvent[] {
  const events: EmploymentEvent[] = [
    { id: uid('evt'), date: person.hired, type: 'hired', title: `Hired as ${person.position}`, details: `${person.dept}, ${person.type}` },
  ];
  if (person.type === 'regular') {
    const reg = addDays(person.hired, 180);
    events.push({ id: uid('evt'), date: reg, type: 'regularized', title: 'Regularized', details: 'Passed six-month probationary evaluation.' });
    if (person.rate > 50000) {
      events.push({
        id: uid('evt'),
        date: addDays(person.hired, 400),
        type: 'salary_adjustment',
        title: 'Merit increase',
        previousValue: `₱${Math.round(person.rate * 0.88).toLocaleString()}`,
        newValue: `₱${person.rate.toLocaleString()}`,
        details: 'Annual performance review, above expectations.',
      });
    }
  }
  if (person.role === 'manager') {
    events.push({
      id: uid('evt'),
      date: addDays(person.hired, 730),
      type: 'promotion',
      title: `Promoted to ${person.position}`,
      previousValue: 'Senior Specialist',
      newValue: person.position,
    });
  }
  return events.sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Plainly a sample ID: zeros with the person's number in one group, such as 00-0000101-0.
 * It still draws once per group so the rest of the seeded data stays as it was.
 */
function sampleId(rng: () => number, groups: number[], at: number, person: number): string {
  return groups.map((len, g) => { rng(); return String(g === at ? 101 + person : 0).padStart(len, '0'); }).join('-');
}

export function buildEmployees(): Employee[] {
  const rng = makeRng(20260806);
  const employees: Employee[] = PEOPLE.map((p, i) => {
    const id = `emp_${String(i + 1).padStart(3, '0')}`;
    const employeeNo = `NS-${String(1001 + i)}`;
    return {
      id,
      employeeNo,
      biometricId: String(101 + i),
      rfid: `RF${String(45000 + i * 137)}`,
      firstName: p.first,
      middleName: p.middle,
      lastName: p.last,
      email: `${plainLetters(p.first)}.${plainLetters(p.last)}@northwind.example`,
      // A made-up number nobody owns. The unused draw keeps the rest of the seeded data as it was.
      phone: (rng(), `0900 000 ${String(101 + i).padStart(4, '0')}`),
      role: p.role,
      managerId: null,
      department: p.dept,
      position: p.position,
      employmentType: p.type,
      status: 'active',
      dateHired: p.hired,
      dateRegularized: p.type === 'regular' ? addDays(p.hired, 180) : undefined,
      birthDate: p.birth,
      civilStatus: p.civil,
      dependents: p.dependents,
      address: `${Math.floor(rng() * 900 + 10)} Sample Street, ${['Makati', 'Pasig', 'Quezon City', 'Mandaluyong', 'Taguig'][i % 5]}`,
      compensation: {
        basis: p.basis,
        baseRate: p.rate,
        allowance: p.allowance,
        taxableAllowance: p.taxableAllowance,
      },
      schedule: { ...p.shift },
      govIds: {
        sss: sampleId(rng, [2, 7, 1], 1, i),
        philhealth: sampleId(rng, [2, 9, 1], 1, i),
        pagibig: sampleId(rng, [4, 4, 4], 2, i),
        tin: sampleId(rng, [3, 3, 3, 3], 2, i),
      },
      bank: { name: 'Sample Bank', accountNo: (rng(), String(101 + i).padStart(10, '0')) },
      leaveBalances: balancesFor(p, rng),
      loans: [],
      employmentHistory: historyFor(p, id),
      documents: [],
      avatarColor: AVATAR_COLORS[i % AVATAR_COLORS.length],
    };
  });

  // Wire up reporting lines once every id exists.
  PEOPLE.forEach((p, i) => {
    employees[i].managerId = p.managerIdx === null ? null : employees[p.managerIdx].id;
  });

  // A few active loan amortisations for a realistic deduction section.
  employees[4].loans.push({ id: uid('loan'), type: 'sss_salary', label: 'SSS salary loan', principal: 30000, amortization: 1350, remaining: 16200, startDate: addDays(todayISO(), -300) });
  employees[8].loans.push({ id: uid('loan'), type: 'pagibig_multi', label: 'Pag-IBIG multi-purpose loan', principal: 40000, amortization: 1750, remaining: 22750, startDate: addDays(todayISO(), -260) });
  employees[12].loans.push({ id: uid('loan'), type: 'company', label: 'Company salary advance', principal: 15000, amortization: 2500, remaining: 5000, startDate: addDays(todayISO(), -150) });

  return employees;
}

/** Philippine regular and special non-working days for each year the demo touches. */
export function buildHolidays(years: number[]): Holiday[] {
  return years.flatMap((year) => {
    // National Heroes Day is the last Monday of August.
    const augustEnd = `${year}-08-31`;
    const heroesDay = addDays(augustEnd, -((dayOfWeek(augustEnd) + 6) % 7));
    const list: [string, string, Holiday['type']][] = [
      [`${year}-01-01`, "New Year's Day", 'regular_holiday'],
      [`${year}-04-09`, 'Araw ng Kagitingan', 'regular_holiday'],
      [`${year}-05-01`, 'Labor Day', 'regular_holiday'],
      [`${year}-06-12`, 'Independence Day', 'regular_holiday'],
      [`${year}-08-21`, 'Ninoy Aquino Day', 'special_holiday'],
      [heroesDay, 'National Heroes Day', 'regular_holiday'],
      [`${year}-11-01`, "All Saints' Day", 'special_holiday'],
      [`${year}-11-30`, 'Bonifacio Day', 'regular_holiday'],
      [`${year}-12-08`, 'Immaculate Conception', 'special_holiday'],
      [`${year}-12-25`, 'Christmas Day', 'regular_holiday'],
      [`${year}-12-30`, 'Rizal Day', 'regular_holiday'],
      [`${year}-12-31`, 'Last Day of the Year', 'special_holiday'],
    ];
    return list.map(([date, name, type]) => ({ id: uid('hol'), date, name, type }));
  });
}

/**
 * The cut-off being paid now carries a fixed set of real-world problems, so the
 * guided run always has something to check whatever day the demo is opened.
 */
interface DayPlan { absent?: boolean; noOut?: boolean; departure?: number }

/** nth working day from the end of the period for this person, holidays skipped. */
function workdayFromEnd(emp: Employee, period: PayrollPeriod, holidays: Holiday[], n: number): string {
  const off = new Set(holidays.map((h) => h.date));
  const days = dateRange(period.periodStart, period.periodEnd)
    .filter((d) => emp.schedule.workdays.includes(dayOfWeek(d)) && !off.has(d));
  return days[Math.max(0, days.length - n)];
}

interface CurrentPlan {
  days: Map<string, DayPlan>;
  miguelDay: string;
  paoloDay: string;
  jeromeDay: string;
  katrinaDay: string;
  anaDay: string;
  lizaDay: string;
  nathanDay: string;
}

function planCurrentPeriod(employees: Employee[], period: PayrollPeriod, holidays: Holiday[]): CurrentPlan {
  const days = new Map<string, DayPlan>();
  const put = (idx: number, n: number, plan: DayPlan) => {
    const date = workdayFromEnd(employees[idx], period, holidays, n);
    days.set(`${employees[idx].id}|${date}`, plan);
    return date;
  };
  const miguelDay = put(8, 3, { noOut: true });
  put(13, 2, { noOut: true });
  put(16, 5, { noOut: true });
  put(10, 4, { absent: true });
  return {
    days,
    miguelDay,
    paoloDay: put(6, 1, { departure: 158 }),
    jeromeDay: put(4, 3, { departure: 184 }),
    katrinaDay: put(5, 2, { departure: 126 }),
    nathanDay: put(14, 6, { departure: 96 }),
    anaDay: put(9, 6, { departure: 183 }),
    lizaDay: put(11, 7, {}),
  };
}

/** Synthesise device punches over the demo window. */
function buildPunches(
  employees: Employee[],
  holidays: Holiday[],
  days: string[],
  current: PayrollPeriod,
  plan: Map<string, DayPlan>,
): RawPunch[] {
  const rng = makeRng(77341);
  const holidayDates = new Set(holidays.map((h) => h.date));
  const punches: RawPunch[] = [];

  for (const emp of employees) {
    const isNight = emp.schedule.timeIn === NIGHT_SHIFT.timeIn;
    const deviceId = isNight ? 'ZK-GATE-02' : 'ZK-LOBBY-01';
    const verify: RawPunch['verifyMode'] = emp.department === 'Operations' ? 'rfid' : 'fingerprint';
    const credential = verify === 'rfid' ? emp.rfid : emp.biometricId;

    for (const date of days) {
      const dow = dayOfWeek(date);
      const scheduled = emp.schedule.workdays.includes(dow);
      const isHoliday = holidayDates.has(date);
      const roll = rng();
      const planned = plan.get(`${emp.id}|${date}`);
      const inCurrent = date >= current.periodStart && date <= current.periodEnd;

      // Occasional weekend/holiday coverage shift.
      const worksToday = scheduled ? inCurrent || roll > 0.015 : roll > 0.97;
      if (!worksToday || planned?.absent) continue;
      if (isHoliday && rng() > 0.35) continue;

      const [sh, sm] = emp.schedule.timeIn.split(':').map(Number);
      const schedIn = sh * 60 + sm;
      const [eh, em] = emp.schedule.timeOut.split(':').map(Number);
      let schedOut = eh * 60 + em;
      if (schedOut <= schedIn) schedOut += 1440;

      // Arrival: usually a few minutes early, sometimes late.
      const lateRoll = rng();
      const arrivalOffset =
        lateRoll > 0.92 ? Math.floor(rng() * 40) + 16 : -Math.floor(rng() * 18) - 2;
      const inMin = schedIn + arrivalOffset;

      // Departure: undertime, on time, or overtime.
      const outRoll = rng();
      let departureOffset: number;
      if (outRoll > 0.9) departureOffset = Math.floor(rng() * 180) + 35; // overtime
      else if (outRoll < 0.04) departureOffset = -(Math.floor(rng() * 50) + 15); // undertime
      else departureOffset = Math.floor(rng() * 14);
      if (planned) departureOffset = planned.departure ?? 4;
      const outMin = schedOut + departureOffset;

      const mkTimestamp = (minutes: number) => {
        const dayOffset = Math.floor(minutes / 1440);
        const stamp = minutesToTime(minutes);
        return `${addDays(date, dayOffset)}T${stamp}:${String(Math.floor(rng() * 60)).padStart(2, '0')}`;
      };

      punches.push({
        id: uid('pch'), deviceId, credential, timestamp: mkTimestamp(inMin),
        direction: 'in', verifyMode: verify, batchId: 'seed',
      });

      // A small share of days are missing the out-punch — the classic device gap.
      const missedOut = rng() < 0.03 && date > current.periodEnd;
      if (!missedOut && !planned?.noOut) {
        punches.push({
          id: uid('pch'), deviceId, credential, timestamp: mkTimestamp(outMin),
          direction: 'out', verifyMode: verify, batchId: 'seed',
        });
      }
    }
  }
  return punches.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function buildRequests(employees: Employee[], today: string, plan: CurrentPlan): WorkflowRequest[] {
  const hr = employees.find((e) => e.role === 'hr')!;
  const byId = new Map(employees.map((e) => [e.id, e]));
  const mgr = (e: Employee) => (e.managerId ? byId.get(e.managerId) : undefined);
  const stampAt = (req: WorkflowRequest, day: string): WorkflowRequest => {
    const filed = day > today ? addDays(today, -1) : day;
    return {
      ...req,
      filedAt: `${filed}T09:20:00.000Z`,
      approvals: req.approvals.map((a) => (a.decidedAt ? { ...a, decidedAt: `${filed}T1${a.level}:05:00.000Z` } : a)),
    } as WorkflowRequest;
  };
  const sign = (req: WorkflowRequest, emp: Employee, approve: 0 | 1 | 2, notes: [string, string]) => {
    let out = req;
    if (approve >= 1 && mgr(emp)) out = applyDecision(out, mgr(emp)!, emp, 'approved', notes[0]).request;
    if (approve >= 2) out = applyDecision(out, hr, emp, 'approved', notes[1]).request;
    return out;
  };
  const requests: WorkflowRequest[] = [];

  const leaves: { idx: number; type: LeaveType; start: string; len: number; reason: string; approve: 0 | 1 | 2 }[] = [
    { idx: 5, type: 'vacation', start: addDays(today, 9), len: 3, reason: 'Family trip to Baguio.', approve: 0 },
    { idx: 9, type: 'vacation', start: addDays(today, 14), len: 2, reason: 'Wedding of a close friend.', approve: 1 },
    { idx: 16, type: 'vacation', start: addDays(today, 21), len: 5, reason: 'Annual leave, out of the country.', approve: 0 },
    { idx: 8, type: 'vacation', start: addDays(today, 12), len: 2, reason: 'Moving to a new apartment.', approve: 0 },
    { idx: 14, type: 'unpaid', start: addDays(today, 6), len: 2, reason: 'Personal matters, no credits yet.', approve: 1 },
    { idx: 11, type: 'sick', start: plan.lizaDay, len: 1, reason: 'Migraine, advised to rest.', approve: 2 },
  ];
  for (const item of leaves) {
    const emp = employees[item.idx];
    // Leave starts and ends on days the person would have worked.
    const works = (iso: string) => emp.schedule.workdays.includes(dayOfWeek(iso));
    let first = item.start;
    while (!works(first)) first = addDays(first, 1);
    let last = first;
    for (let n = 1; n < item.len || !works(last); last = addDays(last, 1)) if (works(addDays(last, 1))) n += 1;
    const req = createLeaveRequest({
      employee: emp, manager: mgr(emp), leaveType: item.type,
      startDate: first, endDate: last, halfDay: false, reason: item.reason,
    });
    requests.push(stampAt(sign(req, emp, item.approve, ['Coverage arranged.', 'Credits checked.']), item.start));
  }

  const overtime: { idx: number; date: string; hours: number; end: string; reason: string; approve: 0 | 1 | 2 }[] = [
    { idx: 8, date: plan.miguelDay, hours: 4, end: '21:00', reason: 'Quarterly stock count at the warehouse.', approve: 2 },
    { idx: 4, date: plan.jeromeDay, hours: 3, end: '20:00', reason: 'Release fix for the billing service.', approve: 2 },
    { idx: 9, date: plan.anaDay, hours: 3, end: '20:00', reason: 'Container unloading, vessel arrived late.', approve: 2 },
    { idx: 6, date: plan.paoloDay, hours: 2.5, end: '19:30', reason: 'Regression tests for release 4.2.', approve: 1 },
    { idx: 5, date: plan.katrinaDay, hours: 2, end: '19:00', reason: 'Testing before the sprint handover.', approve: 0 },
  ];
  for (const item of overtime) {
    const emp = employees[item.idx];
    const req = createOvertimeRequest({
      employee: emp, manager: mgr(emp), date: item.date,
      startTime: '17:00', endTime: item.end, hours: item.hours, reason: item.reason,
    });
    requests.push(stampAt(sign(req, emp, item.approve, ['Confirmed, please go ahead.', 'Within the overtime budget.']), item.date));
  }
  return requests;
}

/**
 * Back-fill approved overtime for hours the device log shows were actually
 * rendered, so historical payroll runs pay overtime the way a live system would.
 * Only a share of rendered days are approved — unapproved hours stay logged but
 * unpaid, which is the behaviour the engine is meant to demonstrate.
 */
function buildHistoricalOvertime(
  employees: Employee[],
  attendance: AttendanceRecord[],
  hr: Employee,
  current: PayrollPeriod,
  skip: Set<string>,
): WorkflowRequest[] {
  const rng = makeRng(505117);
  const byId = new Map(employees.map((e) => [e.id, e]));
  const out: WorkflowRequest[] = [];

  const candidates = attendance
    .filter((a) => a.overtimeMinutes >= 30 && a.timeOut && !skip.has(`${a.employeeId}|${a.date}`))
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const rec of candidates) {
    const employee = byId.get(rec.employeeId);
    if (!employee) continue;
    // Roughly three in four rendered overtime days were filed and approved.
    const inCurrent = rec.date >= current.periodStart && rec.date <= current.periodEnd;
    if (rng() > 0.76 && !inCurrent) continue;

    const hours = Math.max(0.5, Math.floor((rec.overtimeMinutes / 60) * 2) / 2);
    const startMin = timeToMinutes(rec.scheduledOut ?? employee.schedule.timeOut) ?? 0;
    const manager = employee.managerId ? byId.get(employee.managerId) : undefined;

    let req: WorkflowRequest = createOvertimeRequest({
      employee,
      manager,
      date: rec.date,
      startTime: minutesToTime(startMin),
      endTime: minutesToTime(startMin + hours * 60),
      hours,
      reason: OT_REASONS[Math.floor(rng() * OT_REASONS.length)],
    });
    if (manager) req = applyDecision(req, manager, employee, 'approved', 'Rendered work confirmed.').request;
    req = applyDecision(req, hr, employee, 'approved', 'Within the department OT budget.').request;
    out.push({
      ...req,
      filedAt: `${rec.date}T10:00:00.000Z`,
      approvals: req.approvals.map((a) => ({ ...a, decidedAt: `${addDays(rec.date, 1)}T0${a.level}:30:00.000Z` })),
    } as WorkflowRequest);
  }
  return out;
}

const OT_REASONS = [
  'Month-end closing activities.',
  'Client escalation required extended coverage.',
  'Release cut-over and post-deployment checks.',
  'Backlog clearing ahead of the cut-off.',
  'Delayed delivery, extended receiving hours.',
  'Coverage for an absent teammate.',
];

/** Build the complete starting database. */
export function buildSeedDatabase(): Database {
  const today = todayISO();
  const settings = DEFAULT_SETTINGS;
  const employees = buildEmployees();

  // Two released cut-offs to compare against, then the one being paid now.
  const windowStart = closedPeriods(today, 3, settings.payCycle, [])[0].periodStart;
  const days = dateRange(windowStart, addDays(today, -1));
  const years = [...new Set([windowStart, today, addDays(today, 60)].map((d) => Number(d.slice(0, 4))))];
  const holidays = buildHolidays(years);
  const periods = closedPeriods(today, 3, settings.payCycle, holidays);
  const current = periods[2];

  const plan = planCurrentPeriod(employees, current, holidays);
  const punches = buildPunches(employees, holidays, days, current, plan.days);
  const requests = buildRequests(employees, today, plan);
  const ctx = buildDayContext(settings, holidays, requests);
  const attendance: AttendanceRecord[] = rebuildAttendance(employees, punches, ctx, days)
    .sort((a, b) => b.date.localeCompare(a.date) || a.employeeId.localeCompare(b.employeeId));

  // Approved overtime only affects pay, not the attendance evaluation, so it can
  // be back-filled once the daily records exist.
  requests.push(...buildHistoricalOvertime(employees, attendance, employees[0], current, new Set(plan.days.keys())));

  const runs: PayrollRun[] = periods.map((period, i) => {
    const released = i < 2;
    return {
      id: uid('run'),
      reference: runReference(period),
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      payDate: released ? period.payDate : payDayFor(period, holidays, today),
      cycle: period.cycle,
      status: released ? ('paid' as const) : ('computed' as const),
      createdAt: `${addDays(period.periodEnd, 1)}T01:00:00.000Z`,
      createdBy: employees[15].id,
      approvedAt: released ? `${addDays(period.periodEnd, 4)}T06:30:00.000Z` : undefined,
      approvedBy: released ? employees[0].id : undefined,
      releasedAt: released ? `${period.payDate}T01:00:00.000Z` : undefined,
      payslips: released ? lockAccounts(computeRun(employees, attendance, requests, settings, holidays, period), employees)
        : computeRun(employees, attendance, requests, settings, holidays, period),
      notes: '',
    };
  }).reverse();

  return {
    version: DATA_VERSION,
    seededOn: today,
    employees,
    punches,
    attendance,
    batches: [
      {
        id: uid('bat'),
        fileName: 'lobby-terminal-export.dat',
        deviceId: 'ZK-LOBBY-01',
        format: 'ZKTeco attendance export',
        importedAt: `${today}T00:15:00.000Z`,
        importedBy: employees[15].id,
        rowsRead: punches.length,
        punchesAccepted: punches.length,
        duplicates: 0,
        unmatched: 0,
        daysGenerated: attendance.length,
        errors: [],
        unmatchedCredentials: [],
      },
    ],
    requests,
    payrollRuns: runs,
    holidays,
    settings,
    audit: [
      {
        id: uid('aud'),
        at: new Date().toISOString(),
        actorId: employees[0].id,
        actorName: 'System',
        action: 'Demo data created',
        target: 'All records',
        details: `${employees.length} employees, ${punches.length} punches, ${attendance.length} attendance days.`,
      },
    ],
  };
}

/** A sample device export the user can download and re-import to try the flow. */
export function sampleImportCSV(employees: Employee[], forDate: string): string {
  const rows = ['AC-No,Name,Date/Time,State,Verify Mode'];
  employees.filter((e) => e.status === 'active' && e.schedule.timeIn === DAY_SHIFT.timeIn).slice(0, 8).forEach((e, i) => {
    const inTime = `0${8 + (i % 2)}:${String(2 + i * 3).padStart(2, '0')}:11`;
    const outTime = `1${7 + (i % 2)}:${String(5 + i * 2).padStart(2, '0')}:47`;
    rows.push(`${e.biometricId},${e.firstName} ${e.lastName},${forDate} ${inTime},C/In,Fingerprint`);
    rows.push(`${e.biometricId},${e.firstName} ${e.lastName},${forDate} ${outTime},C/Out,Fingerprint`);
  });
  return rows.join('\r\n');
}
