/** Domain model for the HRMS. All dates are ISO `YYYY-MM-DD`, times are `HH:mm`. */

export type Role = 'employee' | 'manager' | 'hr';

export type EmploymentType = 'regular' | 'probationary' | 'contractual' | 'part_time';
export type EmployeeStatus = 'active' | 'on_leave' | 'suspended' | 'resigned';
export type PayBasis = 'monthly' | 'daily' | 'hourly';

export interface WorkSchedule {
  /** Day indices that are workdays (0 = Sunday). */
  workdays: number[];
  timeIn: string;
  timeOut: string;
  breakMinutes: number;
  /** Minutes of lateness forgiven before a `late` flag is raised. */
  graceMinutes: number;
}

export interface GovernmentIds {
  sss: string;
  philhealth: string;
  pagibig: string;
  tin: string;
}

export interface Compensation {
  basis: PayBasis;
  /** Monthly rate when basis = monthly, daily rate when daily, hourly rate when hourly. */
  baseRate: number;
  /** Non-taxable de minimis allowance per month. */
  allowance: number;
  /** Taxable monthly allowance (e.g. transportation over de minimis cap). */
  taxableAllowance: number;
}

export interface EmploymentEvent {
  id: string;
  date: string;
  type: 'hired' | 'regularized' | 'promotion' | 'transfer' | 'salary_adjustment' | 'disciplinary' | 'separation';
  title: string;
  details?: string;
  previousValue?: string;
  newValue?: string;
}

export interface EmployeeDocument {
  id: string;
  name: string;
  category: 'contract' | 'government_id' | 'certificate' | 'medical' | 'clearance' | 'other';
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
  expiresOn?: string;
  /** Data URL. Kept in a separate blob store so the main DB stays small. */
  blobKey: string;
}

export type LeaveType =
  | 'vacation'
  | 'sick'
  | 'emergency'
  | 'bereavement'
  | 'maternity'
  | 'paternity'
  | 'solo_parent'
  | 'unpaid';

export interface Employee {
  id: string;
  employeeNo: string;
  /** Enrollment ID on the biometric terminal. */
  biometricId: string;
  rfid: string;
  firstName: string;
  middleName: string;
  lastName: string;
  email: string;
  phone: string;
  role: Role;
  /** Level-1 approver. HR acts as level 2. */
  managerId: string | null;
  department: string;
  position: string;
  employmentType: EmploymentType;
  status: EmployeeStatus;
  dateHired: string;
  dateRegularized?: string;
  dateSeparated?: string;
  birthDate: string;
  civilStatus: 'single' | 'married' | 'widowed' | 'separated';
  dependents: number;
  address: string;
  compensation: Compensation;
  schedule: WorkSchedule;
  govIds: GovernmentIds;
  bank: { name: string; accountNo: string };
  leaveBalances: Record<LeaveType, number>;
  loans: LoanDeduction[];
  employmentHistory: EmploymentEvent[];
  documents: EmployeeDocument[];
  avatarColor: string;
}

export interface LoanDeduction {
  id: string;
  type: 'sss_salary' | 'sss_calamity' | 'pagibig_multi' | 'company' | 'other';
  label: string;
  principal: number;
  amortization: number;
  remaining: number;
  startDate: string;
}

/** A single raw punch as read off the device. */
export interface RawPunch {
  id: string;
  deviceId: string;
  /** Terminal enrollment ID or RFID card number. */
  credential: string;
  timestamp: string; // ISO datetime
  direction: 'in' | 'out' | 'unknown';
  verifyMode: 'fingerprint' | 'face' | 'rfid' | 'password' | 'manual';
  batchId: string;
}

export type AttendanceFlag =
  | 'late'
  | 'undertime'
  | 'absent'
  | 'no_time_out'
  | 'no_time_in'
  | 'overtime_rendered'
  | 'night_differential'
  | 'rest_day_work'
  | 'holiday_work'
  | 'on_leave'
  | 'manual_edit'
  | 'duplicate_punch';

export type DayType = 'regular' | 'rest_day' | 'regular_holiday' | 'special_holiday';

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  date: string;
  dayType: DayType;
  scheduledIn: string | null;
  scheduledOut: string | null;
  timeIn: string | null;
  timeOut: string | null;
  /** Minutes actually inside the clock, break already deducted. */
  workedMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  nightDiffMinutes: number;
  lateMinutes: number;
  undertimeMinutes: number;
  flags: AttendanceFlag[];
  source: 'biometric' | 'rfid' | 'manual' | 'seed';
  punchIds: string[];
  note?: string;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  deviceId: string;
  format: string;
  importedAt: string;
  importedBy: string;
  rowsRead: number;
  punchesAccepted: number;
  duplicates: number;
  unmatched: number;
  daysGenerated: number;
  errors: string[];
  /** Credentials present in the file with no matching employee. */
  unmatchedCredentials: string[];
}

export type RequestStatus =
  | 'draft'
  | 'pending_manager'
  | 'pending_hr'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export interface ApprovalStep {
  level: 1 | 2;
  role: 'manager' | 'hr';
  approverId: string | null;
  approverName: string | null;
  decision: 'pending' | 'approved' | 'rejected';
  decidedAt: string | null;
  remarks: string;
}

export interface LeaveRequest {
  id: string;
  kind: 'leave';
  employeeId: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  /** Supports 0.5 for half-day filings. */
  days: number;
  halfDay: boolean;
  reason: string;
  status: RequestStatus;
  filedAt: string;
  approvals: ApprovalStep[];
  attachmentKey?: string;
}

export interface OvertimeRequest {
  id: string;
  kind: 'overtime';
  employeeId: string;
  date: string;
  hours: number;
  startTime: string;
  endTime: string;
  reason: string;
  status: RequestStatus;
  filedAt: string;
  approvals: ApprovalStep[];
}

export type WorkflowRequest = LeaveRequest | OvertimeRequest;

export interface Holiday {
  id: string;
  date: string;
  name: string;
  type: 'regular_holiday' | 'special_holiday';
}

export interface PayrollLineItem {
  code: string;
  label: string;
  detail?: string;
  amount: number;
}

export interface PayslipComputation {
  employeeId: string;
  /** Rates resolved for this run. */
  monthlyRate: number;
  dailyRate: number;
  hourlyRate: number;
  daysPresent: number;
  daysAbsent: number;
  hoursWorked: number;
  overtimeHours: number;
  nightDiffHours: number;
  lateMinutes: number;
  undertimeMinutes: number;
  leaveDaysPaid: number;
  earnings: PayrollLineItem[];
  deductions: PayrollLineItem[];
  grossPay: number;
  taxableIncome: number;
  totalDeductions: number;
  netPay: number;
  /** Set at release: the account paid into, or null when paid another way. */
  paidInto?: { name: string; accountNo: string } | null;
  employerCost: PayrollLineItem[];
  thirteenthMonthAccrual: number;
}

export type PayrollRunStatus = 'draft' | 'computed' | 'approved' | 'paid';

export interface PayrollRun {
  id: string;
  reference: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  cycle: 'semi_monthly_1' | 'semi_monthly_2' | 'monthly';
  status: PayrollRunStatus;
  createdAt: string;
  createdBy: string;
  approvedAt?: string;
  approvedBy?: string;
  payslips: PayslipComputation[];
  notes: string;
  /** Exceptions HR looked at and chose to leave as they are. */
  cleared?: string[];
  /** What was fixed while checking hours, with the effect on net pay. */
  fixes?: RunFix[];
  releasedAt?: string;
}

export interface RunFix {
  key: string;
  employeeId: string;
  date: string;
  text: string;
  delta: number;
}

export interface CompanySettings {
  companyName: string;
  address: string;
  tin: string;
  logoText: string;
  payCycle: 'semi_monthly' | 'monthly';
  workingDaysPerYear: number;
  standardHoursPerDay: number;
  nightDiffStart: string;
  nightDiffEnd: string;
  nightDiffRate: number;
  overtimeMultipliers: {
    regular: number;
    restDay: number;
    regularHoliday: number;
    specialHoliday: number;
    regularHolidayRestDay: number;
    specialHolidayRestDay: number;
  };
  dayMultipliers: {
    restDay: number;
    regularHoliday: number;
    specialHoliday: number;
    regularHolidayRestDay: number;
    specialHolidayRestDay: number;
  };
  lateDeductionEnabled: boolean;
  minimumOvertimeMinutes: number;
  /** Overtime is only paid when a matching approved request exists. */
  requireApprovedOvertime: boolean;
}

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string;
  actorName: string;
  action: string;
  target: string;
  details?: string;
}

export interface Database {
  /** Day the demo data was generated, so stale demos are rebuilt. */
  seededOn?: string;
  version: number;
  employees: Employee[];
  punches: RawPunch[];
  attendance: AttendanceRecord[];
  batches: ImportBatch[];
  requests: WorkflowRequest[];
  payrollRuns: PayrollRun[];
  holidays: Holiday[];
  settings: CompanySettings;
  audit: AuditEntry[];
}
