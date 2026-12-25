/**
 * Philippine statutory contribution and withholding-tax rules.
 *
 * Figures follow the schedules in force for 2024–2025:
 *  - SSS  : 15% total rate, MSC ₱5,000–₱35,000 (employee share 5%), MPF above ₱20,000.
 *  - PhilHealth : 5% premium, floor ₱10,000 / ceiling ₱100,000, split 50-50.
 *  - Pag-IBIG   : 2% employee share capped at a ₱10,000 fund salary.
 *  - BIR        : TRAIN Law revised table effective January 2023 onwards.
 *
 * Every rate lives in this file so a rules change is a single-file edit.
 */

import { round2 } from '../lib/utils';

export type TaxPeriod = 'monthly' | 'semi_monthly';

export interface StatutoryResult {
  sssEmployee: number;
  sssEmployer: number;
  sssEC: number;
  sssMSC: number;
  philhealthEmployee: number;
  philhealthEmployer: number;
  pagibigEmployee: number;
  pagibigEmployer: number;
  totalEmployee: number;
  totalEmployer: number;
}

/* --------------------------------------------------------------------- SSS */

export const SSS = {
  totalRate: 0.15,
  employeeRate: 0.05,
  employerRate: 0.10,
  minMSC: 5_000,
  maxMSC: 35_000,
  /** Contributions above this MSC go to the Mandatory Provident Fund. */
  regularMSCCeiling: 20_000,
  bracketWidth: 500,
  ecLowAmount: 10,
  ecHighAmount: 30,
  ecThresholdMSC: 15_000,
};

/** Resolve the Monthly Salary Credit bracket for a compensation amount. */
export function sssMonthlySalaryCredit(monthlyCompensation: number): number {
  const comp = Math.max(0, monthlyCompensation);
  if (comp < SSS.minMSC + SSS.bracketWidth / 2) return SSS.minMSC;
  if (comp >= SSS.maxMSC - SSS.bracketWidth / 2) return SSS.maxMSC;
  const bracket = Math.round(comp / SSS.bracketWidth) * SSS.bracketWidth;
  return Math.min(SSS.maxMSC, Math.max(SSS.minMSC, bracket));
}

export function computeSSS(monthlyCompensation: number) {
  const msc = sssMonthlySalaryCredit(monthlyCompensation);
  const employee = round2(msc * SSS.employeeRate);
  const employer = round2(msc * SSS.employerRate);
  const ec = msc < SSS.ecThresholdMSC ? SSS.ecLowAmount : SSS.ecHighAmount;
  const regularPortion = Math.min(msc, SSS.regularMSCCeiling);
  const mpfPortion = Math.max(0, msc - SSS.regularMSCCeiling);
  return {
    msc,
    employee,
    employer,
    ec,
    /** Split shown on the payslip breakdown for transparency. */
    regularEmployee: round2(regularPortion * SSS.employeeRate),
    mpfEmployee: round2(mpfPortion * SSS.employeeRate),
  };
}

/* -------------------------------------------------------------- PhilHealth */

export const PHILHEALTH = {
  premiumRate: 0.05,
  incomeFloor: 10_000,
  incomeCeiling: 100_000,
  employeeShare: 0.5,
};

export function computePhilHealth(monthlyBasic: number) {
  const base = Math.min(PHILHEALTH.incomeCeiling, Math.max(PHILHEALTH.incomeFloor, monthlyBasic));
  const premium = round2(base * PHILHEALTH.premiumRate);
  const employee = round2(premium * PHILHEALTH.employeeShare);
  return { base, premium, employee, employer: round2(premium - employee) };
}

/* ---------------------------------------------------------------- Pag-IBIG */

export const PAGIBIG = {
  lowRate: 0.01,
  highRate: 0.02,
  employerRate: 0.02,
  lowThreshold: 1_500,
  maxFundSalary: 10_000,
};

export function computePagIBIG(monthlyCompensation: number) {
  const base = Math.min(PAGIBIG.maxFundSalary, Math.max(0, monthlyCompensation));
  const rate = monthlyCompensation <= PAGIBIG.lowThreshold ? PAGIBIG.lowRate : PAGIBIG.highRate;
  return {
    base,
    employee: round2(base * rate),
    employer: round2(base * PAGIBIG.employerRate),
  };
}

/* --------------------------------------------------------- All statutories */

export function computeStatutory(monthlyBasic: number, monthlyCompensation: number): StatutoryResult {
  const sss = computeSSS(monthlyCompensation);
  const ph = computePhilHealth(monthlyBasic);
  const pi = computePagIBIG(monthlyCompensation);
  return {
    sssEmployee: sss.employee,
    sssEmployer: sss.employer,
    sssEC: sss.ec,
    sssMSC: sss.msc,
    philhealthEmployee: ph.employee,
    philhealthEmployer: ph.employer,
    pagibigEmployee: pi.employee,
    pagibigEmployer: pi.employer,
    totalEmployee: round2(sss.employee + ph.employee + pi.employee),
    totalEmployer: round2(sss.employer + sss.ec + ph.employer + pi.employer),
  };
}

/* ------------------------------------------------------ Withholding tax */

interface TaxBracket {
  /** Lower bound of taxable compensation for this bracket. */
  over: number;
  baseTax: number;
  rate: number;
}

/** TRAIN Law revised withholding tax table, effective 1 January 2023. */
export const TAX_TABLES: Record<TaxPeriod, TaxBracket[]> = {
  monthly: [
    { over: 0, baseTax: 0, rate: 0 },
    { over: 20_833, baseTax: 0, rate: 0.15 },
    { over: 33_333, baseTax: 1_875, rate: 0.20 },
    { over: 66_667, baseTax: 8_541.8, rate: 0.25 },
    { over: 166_667, baseTax: 33_541.8, rate: 0.30 },
    { over: 666_667, baseTax: 183_541.8, rate: 0.35 },
  ],
  semi_monthly: [
    { over: 0, baseTax: 0, rate: 0 },
    { over: 10_417, baseTax: 0, rate: 0.15 },
    { over: 16_667, baseTax: 937.5, rate: 0.20 },
    { over: 33_333, baseTax: 4_270.7, rate: 0.25 },
    { over: 83_333, baseTax: 16_770.7, rate: 0.30 },
    { over: 333_333, baseTax: 91_770.7, rate: 0.35 },
  ],
};

export interface TaxResult {
  tax: number;
  bracketIndex: number;
  bracketLabel: string;
  taxableIncome: number;
}

/**
 * Withholding tax on the taxable compensation for one pay period.
 * `taxableIncome` must already be net of statutory contributions and
 * non-taxable allowances / de minimis benefits.
 */
export function computeWithholdingTax(taxableIncome: number, period: TaxPeriod): TaxResult {
  const table = TAX_TABLES[period];
  const income = Math.max(0, taxableIncome);
  let index = 0;
  for (let i = table.length - 1; i >= 0; i -= 1) {
    if (income > table[i].over) { index = i; break; }
  }
  const bracket = table[index];
  const tax = round2(bracket.baseTax + (income - bracket.over) * bracket.rate);
  const next = table[index + 1];
  const label =
    index === 0
      ? 'Exempt'
      : `${Math.round(bracket.rate * 100)}% over ₱${bracket.over.toLocaleString()}${
          next ? ` up to ₱${next.over.toLocaleString()}` : ' and above'
        }`;
  return { tax: Math.max(0, tax), bracketIndex: index, bracketLabel: label, taxableIncome: income };
}

/** Annual tax due, used for the year-end alphalist / annualisation preview. */
export function computeAnnualTax(annualTaxableIncome: number): number {
  const brackets: TaxBracket[] = [
    { over: 0, baseTax: 0, rate: 0 },
    { over: 250_000, baseTax: 0, rate: 0.15 },
    { over: 400_000, baseTax: 22_500, rate: 0.20 },
    { over: 800_000, baseTax: 102_500, rate: 0.25 },
    { over: 2_000_000, baseTax: 402_500, rate: 0.30 },
    { over: 8_000_000, baseTax: 2_202_500, rate: 0.35 },
  ];
  const income = Math.max(0, annualTaxableIncome);
  let bracket = brackets[0];
  for (let i = brackets.length - 1; i >= 0; i -= 1) {
    if (income > brackets[i].over) { bracket = brackets[i]; break; }
  }
  return round2(bracket.baseTax + (income - bracket.over) * bracket.rate);
}

/** 13th-month pay and other benefits are tax-exempt up to this ceiling. */
export const THIRTEENTH_MONTH_TAX_EXEMPT_CAP = 90_000;
