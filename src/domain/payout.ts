/** Who is paid by bank transfer, who is paid another way, and the files that say so. */

import type { Employee, PayrollRun, PayslipComputation } from '../types';
import { round2, sum } from '../lib/utils';

export interface BankAccount { name: string; accountNo: string }

/* -------------------------------------------------------- bank accounts */

/** People type account numbers with spaces and dashes. Banks want the digits. */
export const cleanBank = (bank: BankAccount): BankAccount => ({
  name: bank.name.trim(),
  accountNo: bank.accountNo.replace(/[\s-]/g, ''),
});

/** Optional as a pair. The same rules hold for HR and for people changing their own details. */
export function checkBank(bank: BankAccount): { bankName?: string; accountNo?: string } {
  const { name, accountNo } = cleanBank(bank);
  if (!name && !accountNo) return {};
  return {
    ...(!name && { bankName: 'Enter the name of the bank.' }),
    ...(!accountNo ? { accountNo: 'Enter the account number, or clear the bank name.' }
      : !/^\d+$/.test(accountNo) ? { accountNo: 'Use digits only.' }
        : accountNo.length < 10 || accountNo.length > 16 ? { accountNo: 'Enter 10 to 16 digits.' }
          : /^0+$/.test(accountNo) ? { accountNo: 'This cannot be all zeros.' } : {}),
  };
}

/** The account a payslip goes to. A released payslip keeps the one it was paid into. */
export function accountFor(slip: PayslipComputation, employee?: Employee): BankAccount | null {
  const bank = slip.paidInto === undefined ? employee?.bank : slip.paidInto;
  return bank?.accountNo ? bank : null;
}

export function paidInto(slip: PayslipComputation, employee?: Employee): string {
  if (slip.netPay <= 0) return 'Nothing to pay out';
  const account = accountFor(slip, employee);
  return account ? `${account.name} ending ${account.accountNo.slice(-4)}` : 'Cash or cheque';
}

/** Payslips with their account fixed, so a later change of bank does not rewrite a released run. */
export const lockAccounts = (payslips: PayslipComputation[], employees: Employee[]): PayslipComputation[] =>
  payslips.map((slip) => ({ ...slip, paidInto: accountFor(slip, employees.find((e) => e.id === slip.employeeId)) }));

/* --------------------------------------------------------------- payout */

export interface Payout { slip: PayslipComputation; employee?: Employee; account: BankAccount | null }

export interface PayoutSplit {
  bank: Payout[];
  /** Has pay coming but no bank account. */
  other: Payout[];
  /** Deductions came to more than pay, so nothing goes out. */
  owing: Payout[];
  bankTotal: number;
  otherTotal: number;
  owingTotal: number;
}

/** The three totals always add up to the take-home pay of the run. */
export function splitPayout(payslips: PayslipComputation[], employees: Employee[]): PayoutSplit {
  const all = payslips.map((slip) => {
    const employee = employees.find((e) => e.id === slip.employeeId);
    return { slip, employee, account: accountFor(slip, employee) };
  });
  const bank = all.filter((p) => p.slip.netPay > 0 && p.account);
  const other = all.filter((p) => p.slip.netPay > 0 && !p.account);
  const owing = all.filter((p) => p.slip.netPay < 0);
  const total = (list: Payout[]) => round2(sum(list, (p) => p.slip.netPay));
  return { bank, other, owing, bankTotal: total(bank), otherTotal: total(other), owingTotal: total(owing) };
}

export function bankFileRows(run: PayrollRun, employees: Employee[]): (string | number)[][] {
  return [
    ['Employee no.', 'Account name', 'Bank', 'Account number', 'Amount (PHP)', 'Pay date', 'Reference'],
    ...splitPayout(run.payslips, employees).bank.map(({ slip, employee, account }) => [
      employee?.employeeNo ?? slip.employeeId,
      employee ? `${employee.firstName} ${employee.lastName}` : '',
      account!.name, account!.accountNo, slip.netPay.toFixed(2), run.payDate, run.reference,
    ]),
  ];
}

/* ------------------------------------------------------------- register */

const taken = (...codes: string[]) => (slip: PayslipComputation) =>
  round2(sum(slip.deductions.filter((d) => codes.some((c) => d.code === c || (c.endsWith('_') && d.code.startsWith(c)))), (d) => d.amount));

/** Every deduction has a column, so gross less the columns is the net pay of the row. */
export const REGISTER_DEDUCTIONS: { header: string; amount: (slip: PayslipComputation) => number }[] = [
  { header: 'Absences, unpaid leave', amount: taken('ABS', 'LWOP') },
  { header: 'Late, undertime', amount: taken('LATE', 'UT') },
  { header: 'SSS', amount: taken('SSS') },
  { header: 'PhilHealth', amount: taken('PHIC') },
  { header: 'Pag-IBIG', amount: taken('HDMF') },
  { header: 'Tax', amount: taken('WTAX') },
  { header: 'Loans', amount: taken('LOAN_') },
];
