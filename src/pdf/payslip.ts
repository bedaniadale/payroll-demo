/**
 * Digital payslip generation.
 *
 * Produces a downloadable A4 PDF per employee plus a landscape payroll
 * register for the whole run. Each payslip carries a verification code derived
 * from the run and employee ids so a printed copy can be traced back.
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CompanySettings, Employee, PayrollRun, PayslipComputation } from '../types';
import { cycleLabel } from '../domain/payroll';
import { REGISTER_DEDUCTIONS, paidInto, splitPayout } from '../domain/payout';
import { formatDate, formatPeriod, moneyPlain, round2 } from '../lib/utils';
import { verificationCode } from '../lib/pdf';

const INK = { text: [28, 27, 32] as [number, number, number], muted: [85, 84, 93] as [number, number, number], brand: [109, 36, 87] as [number, number, number] };

/** The built-in PDF font has no peso sign. */
const line = (item: { label: string; detail?: string }) =>
  (item.detail ? `${item.label}\n${item.detail}` : item.label).replace(/₱/g, 'PHP ').replace(/×/g, 'x');

/** One line that ends in dots when the text is wider than its space. */
function fit(doc: jsPDF, text: string, width: number): string {
  if (doc.getTextWidth(text) <= width) return text;
  let cut = text;
  while (cut && doc.getTextWidth(`${cut}...`) > width) cut = cut.slice(0, -1);
  return `${cut}...`;
}

/** Headings and totals line up with the amounts under them. */
const alignMoney = ({ cell, column, section }: { cell: { styles: { halign?: string } }; column: { index: number }; section: string }) => {
  if (section !== 'body' && column.index === 1) cell.styles.halign = 'right';
};

export function payslipFileName(employee: Employee, run: PayrollRun): string {
  return `Payslip_${employee.employeeNo}_${run.periodStart}_${run.periodEnd}.pdf`;
}

function header(doc: jsPDF, settings: CompanySettings, run: PayrollRun, employee: Employee): number {
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(...INK.brand);
  doc.roundedRect(15, 14, 11, 11, 1, 1, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(settings.logoText, 20.5, 21.2, { align: 'center' });

  doc.setTextColor(...INK.text);
  doc.setFontSize(12);
  doc.text(fit(doc, settings.companyName, 110), 30, 19);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...INK.muted);
  doc.text(fit(doc, settings.address, 110), 30, 23.5);
  doc.text(fit(doc, `TIN ${settings.tin}`, 110), 30, 27);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...INK.text);
  doc.text('Payslip', pageWidth - 15, 19, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...INK.muted);
  doc.text(`${run.reference}, ${cycleLabel(run.cycle)}`, pageWidth - 15, 23.5, { align: 'right' });
  doc.text(`Ref ${verificationCode(run.id, employee.id)}`, pageWidth - 15, 27, { align: 'right' });

  doc.setDrawColor(223, 224, 228);
  doc.setLineWidth(0.4);
  doc.line(15, 31, pageWidth - 15, 31);
  return 37;
}

function infoBlock(doc: jsPDF, employee: Employee, run: PayrollRun, slip: PayslipComputation, startY: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const colWidth = (pageWidth - 30) / 2;
  const rows: [string, string][][] = [
    [
      ['Employee', `${employee.lastName}, ${employee.firstName} ${employee.middleName.charAt(0)}.`],
      ['Employee no.', employee.employeeNo],
      ['Position', employee.position],
      ['Department', employee.department],
    ],
    [
      ['Pay period', formatPeriod(run.periodStart, run.periodEnd)],
      ['Pay day', formatDate(run.payDate)],
      ['TIN', employee.govIds.tin],
      ['Paid into', paidInto(slip, employee)],
    ],
  ];

  let maxY = startY;
  rows.forEach((col, ci) => {
    let y = startY;
    const x = 15 + ci * colWidth;
    col.forEach(([label, value]) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...INK.muted);
      doc.text(label, x, y);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...INK.text);
      const lines = doc.splitTextToSize(value, colWidth - 6) as string[];
      doc.text(lines, x, y + 4);
      y += 10 + (lines.length - 1) * 3.6;
    });
    maxY = Math.max(maxY, y);
  });
  return maxY + 1;
}

/** Build (and download) the PDF payslip for one employee. */
export function generatePayslipPDF(
  employee: Employee,
  slip: PayslipComputation,
  run: PayrollRun,
  settings: CompanySettings,
  action: 'download' | 'open' = 'download',
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  let y = header(doc, settings, run, employee);
  y = infoBlock(doc, employee, run, slip, y);

  // Attendance summary strip.
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, textColor: INK.text, lineColor: [223, 224, 228] },
    headStyles: { fillColor: [245, 246, 247], textColor: INK.muted, fontStyle: 'bold', fontSize: 6.8 },
    head: [['Days present', 'Days absent', 'Hours worked', 'OT hours', 'Night diff hrs', 'Late (min)', 'Undertime (min)', 'Paid leave']],
    body: [[
      String(slip.daysPresent),
      String(slip.daysAbsent),
      String(slip.hoursWorked),
      String(slip.overtimeHours),
      String(slip.nightDiffHours),
      String(slip.lateMinutes),
      String(slip.undertimeMinutes),
      String(slip.leaveDaysPaid),
    ]],
    margin: { left: 15, right: 15 },
  });
  y = (doc as any).lastAutoTable.finalY + 6;

  const half = (pageWidth - 30 - 6) / 2;

  autoTable(doc, {
    startY: y,
    theme: 'plain',
    tableWidth: half,
    margin: { left: 15 },
    styles: { fontSize: 8, cellPadding: 1.6, textColor: INK.text },
    headStyles: { fillColor: [248, 239, 245], textColor: INK.brand, fontStyle: 'bold', fontSize: 7.5 },
    columnStyles: { 1: { halign: 'right', cellWidth: 26 } },
    head: [['Earnings', 'Amount']],
    body: slip.earnings.map((e) => [line(e), moneyPlain(e.amount)]),
    foot: [['Gross pay', moneyPlain(slip.grossPay)]],
    footStyles: { fillColor: [245, 246, 247], textColor: INK.text, fontStyle: 'bold', fontSize: 8 },
    didParseCell: (data) => {
      alignMoney(data);
      if (data.section === 'body' && data.column.index === 0 && String(data.cell.raw).includes('\n')) {
        data.cell.styles.fontSize = 7.5;
      }
    },
  });
  const earningsEnd = (doc as any).lastAutoTable.finalY;

  autoTable(doc, {
    startY: y,
    theme: 'plain',
    tableWidth: half,
    margin: { left: 15 + half + 6 },
    styles: { fontSize: 8, cellPadding: 1.6, textColor: INK.text },
    headStyles: { fillColor: [248, 239, 245], textColor: INK.brand, fontStyle: 'bold', fontSize: 7.5 },
    columnStyles: { 1: { halign: 'right', cellWidth: 26 } },
    head: [['Deductions', 'Amount']],
    body: slip.deductions.map((d) => [line(d), moneyPlain(d.amount)]),
    foot: [['Total deductions', moneyPlain(slip.totalDeductions)]],
    footStyles: { fillColor: [245, 246, 247], textColor: INK.text, fontStyle: 'bold', fontSize: 8 },
    didParseCell: (data) => {
      alignMoney(data);
      if (data.section === 'body' && data.column.index === 0 && String(data.cell.raw).includes('\n')) {
        data.cell.styles.fontSize = 7.5;
      }
    },
  });
  const deductionsEnd = (doc as any).lastAutoTable.finalY;

  y = Math.max(earningsEnd, deductionsEnd) + 8;

  // Net pay banner.
  doc.setFillColor(248, 239, 245);
  doc.setDrawColor(226, 200, 217);
  doc.roundedRect(15, y, pageWidth - 30, 16, 1, 1, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...INK.brand);
  doc.text('Take-home pay', 21, y + 6.5);
  doc.setFontSize(15);
  doc.text(`PHP ${moneyPlain(slip.netPay)}`, pageWidth - 21, y + 10.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(...INK.muted);
  doc.text(`Taxable income this period: PHP ${moneyPlain(slip.taxableIncome)}`, 21, y + 11.5);
  y += 22;

  // Employer contributions — informational.
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 1.5, textColor: INK.muted, lineColor: [223, 224, 228] },
    headStyles: { fillColor: [245, 246, 247], textColor: INK.muted, fontStyle: 'bold', fontSize: 6.8 },
    columnStyles: { 1: { halign: 'right' } },
    didParseCell: alignMoney,
    head: [['Paid by the company on top (not taken from your pay)', 'Amount']],
    body: [
      ...slip.employerCost.map((e) => [e.label, moneyPlain(e.amount)]),
      ['13th month pay set aside', moneyPlain(slip.thirteenthMonthAccrual)],
    ],
    margin: { left: 15, right: 15 },
  });
  y = (doc as any).lastAutoTable.finalY + 8;

  doc.setFontSize(6.5);
  doc.setTextColor(...INK.muted);
  const footerLines = [
    `Rates used: PHP ${moneyPlain(slip.monthlyRate)} a month, PHP ${moneyPlain(slip.dailyRate)} a day, PHP ${moneyPlain(slip.hourlyRate)} an hour.`,
    'Made by the payroll system, no signature needed. Tell HR within 5 working days of pay day if anything looks wrong.',
    `${run.status === 'paid' ? '' : 'Draft, not yet released. '}Code ${verificationCode(run.id, employee.id)}. Demo document for a made-up company.`,
  ];
  footerLines.forEach((line, i) => doc.text(line, 15, y + i * 3.4));

  if (action === 'open') {
    doc.output('dataurlnewwindow', { filename: payslipFileName(employee, run) });
  } else {
    doc.save(payslipFileName(employee, run));
  }
}

/** Landscape payroll register covering every payslip in a run. */
export function generatePayrollRegisterPDF(
  run: PayrollRun,
  employees: Employee[],
  settings: CompanySettings,
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const byId = new Map(employees.map((e) => [e.id, e]));
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...INK.text);
  doc.text(fit(doc, `${settings.companyName} payroll register`, pageWidth - 24), 12, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...INK.muted);
  doc.text(
    `${run.reference}, ${formatPeriod(run.periodStart, run.periodEnd)}, pay day ${formatDate(run.payDate)}`,
    12,
    20.5,
  );
  doc.text(run.status === 'paid' ? 'Released' : run.status === 'approved' ? 'Approved' : 'Draft', pageWidth - 12, 20.5, { align: 'right' });

  const body = run.payslips.map((slip) => {
    const e = byId.get(slip.employeeId);
    return [
      e?.employeeNo ?? '',
      e ? `${e.lastName}, ${e.firstName}` : slip.employeeId,
      e?.department ?? '',
      moneyPlain(slip.grossPay),
      ...REGISTER_DEDUCTIONS.map((c) => moneyPlain(c.amount(slip))),
      moneyPlain(slip.totalDeductions),
      moneyPlain(slip.netPay),
    ];
  });

  const total = (fn: (s: PayslipComputation) => number) =>
    moneyPlain(round2(run.payslips.reduce((a, s) => a + fn(s), 0)));

  autoTable(doc, {
    startY: 25,
    theme: 'plain',
    styles: { fontSize: 7.2, cellPadding: 1.5, textColor: INK.text },
    headStyles: { fillColor: [109, 36, 87], textColor: [255, 255, 255], fontSize: 7 },
    didParseCell: ({ cell, column, section }) => { if (section !== 'body' && column.index > 2) cell.styles.halign = 'right'; },
    columnStyles: Object.fromEntries(
      ['Gross', ...REGISTER_DEDUCTIONS, 'Total', 'Net'].map((_, i, all) => [i + 3, { halign: 'right' as const, ...(i === all.length - 1 && { fontStyle: 'bold' as const }) }]),
    ),
    head: [['Number', 'Employee', 'Department', 'Gross pay', ...REGISTER_DEDUCTIONS.map((c) => c.header), 'Total deductions', 'Take-home']],
    body,
    foot: [[
      '', `${run.payslips.length} employees`, '',
      total((s) => s.grossPay),
      ...REGISTER_DEDUCTIONS.map((c) => total(c.amount)),
      total((s) => s.totalDeductions),
      total((s) => s.netPay),
    ]],
    footStyles: { fillColor: [245, 246, 247], textColor: INK.text, fontStyle: 'bold', fontSize: 7.4 },
    margin: { left: 12, right: 12 },
  });

  // How the take-home pay goes out, so the register agrees with the bank transfer file.
  const split = splitPayout(run.payslips, employees);
  const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const names = (list: typeof split.other) => list.map((p) => `${p.employee ? `${p.employee.firstName} ${p.employee.lastName}` : p.slip.employeeId} ${moneyPlain(p.slip.netPay)}`).join('; ');
  const ways = [
    `Bank transfer file: ${people(split.bank.length)}, PHP ${moneyPlain(split.bankTotal)}.`,
    ...(split.other.length ? [`Cash or cheque: ${people(split.other.length)}, PHP ${moneyPlain(split.otherTotal)}. ${names(split.other)}.`] : []),
    ...(split.owing.length ? [`Not paid out, deductions higher than pay: ${people(split.owing.length)}, PHP ${moneyPlain(split.owingTotal)}. ${names(split.owing)}.`] : []),
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...INK.text);
  const wayLines = ways.flatMap((w) => doc.splitTextToSize(w, pageWidth - 24) as string[]);
  let endY = (doc as any).lastAutoTable.finalY + 7;
  if (endY + wayLines.length * 4 + 14 > doc.internal.pageSize.getHeight()) { doc.addPage(); endY = 18; }
  doc.text(wayLines, 12, endY);
  endY += wayLines.length * 4 + 8;
  doc.setFontSize(7);
  doc.setTextColor(...INK.muted);
  doc.text('Prepared by: ______________________', 12, endY);
  doc.text('Reviewed by: ______________________', 90, endY);
  doc.text('Approved by: ______________________', 168, endY);

  doc.save(`PayrollRegister_${run.reference}.pdf`);
}
