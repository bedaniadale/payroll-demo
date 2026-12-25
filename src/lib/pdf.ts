/** PDF code is heavy, so it loads the first time someone asks for a file. */
import type { CompanySettings, Employee, PayrollRun, PayslipComputation } from '../types';

export async function payslipPDF(
  employee: Employee, slip: PayslipComputation, run: PayrollRun, settings: CompanySettings,
): Promise<void> {
  const { generatePayslipPDF } = await import('../pdf/payslip');
  generatePayslipPDF(employee, slip, run, settings);
}

export async function registerPDF(run: PayrollRun, employees: Employee[], settings: CompanySettings): Promise<void> {
  const { generatePayrollRegisterPDF } = await import('../pdf/payslip');
  generatePayrollRegisterPDF(run, employees, settings);
}

/** Stable short code printed on the payslip so a printed copy can be traced. */
export function verificationCode(runId: string, employeeId: string): string {
  let hash = 0;
  const input = `${runId}:${employeeId}`;
  for (let i = 0; i < input.length; i += 1) hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  return hash.toString(36).toUpperCase().padStart(7, '0').slice(0, 7);
}
