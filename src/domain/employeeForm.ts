/** Checks shared by the add and edit employee forms. Values are trimmed before they are judged. */

import type { Employee } from '../types';
import { money } from '../lib/utils';
import { checkBank, type BankAccount } from './payout';

export interface EmployeeFields {
  firstName: string;
  lastName: string;
  email: string;
  department: string;
  position: string;
  dateHired: string;
  baseRate: number;
  allowance: number;
  taxableAllowance: number;
  timeIn: string;
  timeOut: string;
  breakMinutes: number;
  graceMinutes: number;
  workdays: number[];
  biometricId: string;
  rfid: string;
  bank: BankAccount;
}

export type EmployeeProblems = Partial<Record<keyof EmployeeFields | 'bankName' | 'accountNo', string>>;

const MOST = 5_000_000;
const PAY_FIELDS = ['baseRate', 'allowance', 'taxableAllowance'] as const;

export const validEmail = (value: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value.trim());

export function checkEmployee(f: EmployeeFields, others: Employee[]): EmployeeProblems {
  const found: EmployeeProblems = {};
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

  if (!f.firstName.trim()) found.firstName = 'Enter a first name.';
  if (!f.lastName.trim()) found.lastName = 'Enter a last name.';
  if (!validEmail(f.email)) found.email = 'Enter a work email, such as name@company.com.';
  else if (others.some((e) => same(e.email, f.email))) found.email = 'Someone else already uses this email.';
  if (!f.department.trim()) found.department = 'Enter a department.';
  if (!f.position.trim()) found.position = 'Enter a position.';
  if (!f.dateHired) found.dateHired = 'Choose a date.';

  if (!(f.baseRate > 0)) found.baseRate = 'Enter a rate above zero.';
  if (!(f.allowance >= 0)) found.allowance = 'Enter zero or more.';
  if (!(f.taxableAllowance >= 0)) found.taxableAllowance = 'Enter zero or more.';
  for (const key of PAY_FIELDS) if (f[key] > MOST) found[key] = `Enter ${money(MOST)} or less.`;

  if (!f.timeIn) found.timeIn = 'Enter a time.';
  if (!f.timeOut) found.timeOut = 'Enter a time.';
  else if (f.timeIn === f.timeOut) found.timeOut = 'Must differ from time in.';
  if (!(f.breakMinutes >= 0 && f.breakMinutes <= 180)) found.breakMinutes = 'Enter 0 to 180.';
  if (!(f.graceMinutes >= 0 && f.graceMinutes <= 60)) found.graceMinutes = 'Enter 0 to 60.';
  if (f.workdays.length === 0) found.workdays = 'Choose at least one workday.';

  if (f.biometricId.trim() && others.some((e) => same(e.biometricId, f.biometricId))) found.biometricId = 'Someone else already has this ID.';
  if (f.rfid.trim() && others.some((e) => same(e.rfid, f.rfid))) found.rfid = 'Someone else already has this card.';
  return { ...found, ...checkBank(f.bank) };
}

/** Wrong pay amounts are pointed out while typing; everything else waits for the save button. */
export function visibleProblems(all: EmployeeProblems, tried: boolean): EmployeeProblems {
  if (tried) return all;
  return Object.fromEntries(PAY_FIELDS.filter((k) => all[k]).map((k) => [k, all[k]]));
}

export const payIsValid = (all: EmployeeProblems) => PAY_FIELDS.every((k) => !all[k]);
