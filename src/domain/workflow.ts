/**
 * Leave and overtime request workflow.
 *
 * Every request runs a two-level approval chain: the employee's direct manager
 * signs first, then HR countersigns. Requests filed by a manager skip level 1
 * (nobody approves their own filing) and go straight to HR.
 */

import type {
  ApprovalStep,
  Employee,
  LeaveRequest,
  LeaveType,
  OvertimeRequest,
  RequestStatus,
  Role,
  WorkflowRequest,
} from '../types';
import { dateRange, dayOfWeek, uid } from '../lib/utils';

export const LEAVE_TYPES: { value: LeaveType; label: string; paid: boolean; note: string }[] = [
  { value: 'vacation', label: 'Vacation leave', paid: true, note: 'File at least 3 days ahead' },
  { value: 'sick', label: 'Sick leave', paid: true, note: 'Medical certificate required beyond 2 days' },
  { value: 'emergency', label: 'Emergency leave', paid: true, note: 'Charged against vacation credits' },
  { value: 'bereavement', label: 'Bereavement leave', paid: true, note: 'Immediate family only' },
  { value: 'maternity', label: 'Maternity leave', paid: true, note: '105 days under RA 11210' },
  { value: 'paternity', label: 'Paternity leave', paid: true, note: '7 days for married employees' },
  { value: 'solo_parent', label: 'Solo parent leave', paid: true, note: '7 days under RA 8972' },
  { value: 'unpaid', label: 'Leave without pay', paid: false, note: 'No credit deduction, unpaid' },
];

export const LEAVE_LABELS: Record<LeaveType, string> = LEAVE_TYPES.reduce(
  (acc, t) => ({ ...acc, [t.value]: t.label }),
  {} as Record<LeaveType, string>,
);

/** Credits everyone uses. The rest are given when the situation applies. */
export const YEARLY_LEAVE: LeaveType[] = ['vacation', 'sick', 'emergency'];

export const STATUS_LABELS: Record<RequestStatus, string> = {
  draft: 'Draft',
  pending_manager: 'With manager',
  pending_hr: 'With HR',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const STATUS_TONES: Record<RequestStatus, 'ok' | 'warn' | 'danger' | 'info' | 'muted'> = {
  draft: 'muted',
  pending_manager: 'warn',
  pending_hr: 'info',
  approved: 'ok',
  rejected: 'danger',
  cancelled: 'muted',
};

/** Working days in a range, honouring the employee's schedule. */
export function countWorkingDays(employee: Employee, startDate: string, endDate: string): number {
  return dateRange(startDate, endDate).filter((d) => employee.schedule.workdays.includes(dayOfWeek(d))).length;
}

function buildApprovalChain(employee: Employee, manager: Employee | undefined): ApprovalStep[] {
  const steps: ApprovalStep[] = [];
  if (manager && employee.role === 'employee') {
    steps.push({
      level: 1,
      role: 'manager',
      approverId: manager.id,
      approverName: `${manager.firstName} ${manager.lastName}`,
      decision: 'pending',
      decidedAt: null,
      remarks: '',
    });
  }
  steps.push({
    level: 2,
    role: 'hr',
    approverId: null,
    approverName: null,
    decision: 'pending',
    decidedAt: null,
    remarks: '',
  });
  return steps;
}

export function initialStatus(steps: ApprovalStep[]): RequestStatus {
  return steps[0]?.role === 'manager' ? 'pending_manager' : 'pending_hr';
}

export interface NewLeaveInput {
  employee: Employee;
  manager?: Employee;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  halfDay: boolean;
  reason: string;
  attachmentKey?: string;
}

export function createLeaveRequest(input: NewLeaveInput): LeaveRequest {
  const approvals = buildApprovalChain(input.employee, input.manager);
  const workingDays = countWorkingDays(input.employee, input.startDate, input.endDate);
  return {
    id: uid('lv'),
    kind: 'leave',
    employeeId: input.employee.id,
    leaveType: input.leaveType,
    startDate: input.startDate,
    endDate: input.endDate,
    days: input.halfDay ? 0.5 : Math.max(1, workingDays),
    halfDay: input.halfDay,
    reason: input.reason,
    status: initialStatus(approvals),
    filedAt: new Date().toISOString(),
    approvals,
    attachmentKey: input.attachmentKey,
  };
}

export interface NewOvertimeInput {
  employee: Employee;
  manager?: Employee;
  date: string;
  startTime: string;
  endTime: string;
  hours: number;
  reason: string;
}

export function createOvertimeRequest(input: NewOvertimeInput): OvertimeRequest {
  const approvals = buildApprovalChain(input.employee, input.manager);
  return {
    id: uid('ot'),
    kind: 'overtime',
    employeeId: input.employee.id,
    date: input.date,
    hours: input.hours,
    startTime: input.startTime,
    endTime: input.endTime,
    reason: input.reason,
    status: initialStatus(approvals),
    filedAt: new Date().toISOString(),
    approvals,
  };
}

/** Which approval step, if any, the given actor may act on right now. */
export function pendingStepFor(request: WorkflowRequest, actor: Employee, subject: Employee | undefined): ApprovalStep | null {
  if (request.status === 'pending_manager') {
    const step = request.approvals.find((s) => s.role === 'manager' && s.decision === 'pending');
    if (!step) return null;
    const isAssigned = step.approverId === actor.id;
    const isSubjectsManager = subject?.managerId === actor.id;
    return isAssigned || isSubjectsManager ? step : null;
  }
  if (request.status === 'pending_hr' && actor.role === 'hr') {
    return request.approvals.find((s) => s.role === 'hr' && s.decision === 'pending') ?? null;
  }
  return null;
}

export function canActOn(request: WorkflowRequest, actor: Employee, subject: Employee | undefined): boolean {
  if (request.employeeId === actor.id) return false; // never self-approve
  return pendingStepFor(request, actor, subject) !== null;
}

export interface DecisionResult {
  request: WorkflowRequest;
  changed: boolean;
  message: string;
}

/** Apply an approve/reject decision and advance the chain. */
export function applyDecision(
  request: WorkflowRequest,
  actor: Employee,
  subject: Employee | undefined,
  decision: 'approved' | 'rejected',
  remarks: string,
): DecisionResult {
  const step = pendingStepFor(request, actor, subject);
  if (!step) {
    return { request, changed: false, message: 'You are not the current approver for this request.' };
  }

  const approvals = request.approvals.map((s) =>
    s.level === step.level
      ? {
          ...s,
          approverId: actor.id,
          approverName: `${actor.firstName} ${actor.lastName}`,
          decision,
          decidedAt: new Date().toISOString(),
          remarks,
        }
      : s,
  );

  let status: RequestStatus;
  if (decision === 'rejected') {
    status = 'rejected';
  } else {
    const nextPending = approvals.find((s) => s.decision === 'pending');
    status = nextPending ? (nextPending.role === 'manager' ? 'pending_manager' : 'pending_hr') : 'approved';
  }

  const updated = { ...request, approvals, status } as WorkflowRequest;
  const label = request.kind === 'leave' ? 'Leave request' : 'Overtime request';
  const message =
    decision === 'rejected'
      ? `${label} rejected.`
      : status === 'approved'
        ? `${label} fully approved.`
        : `${label} approved and sent to HR.`;
  return { request: updated, changed: true, message };
}

export function cancelRequest(request: WorkflowRequest): WorkflowRequest {
  return { ...request, status: 'cancelled' } as WorkflowRequest;
}

/** Requests the actor is expected to act on. */
export function inboxFor(requests: WorkflowRequest[], actor: Employee, employees: Employee[]): WorkflowRequest[] {
  const byId = new Map(employees.map((e) => [e.id, e]));
  return requests
    .filter((r) => canActOn(r, actor, byId.get(r.employeeId)))
    .sort((a, b) => a.filedAt.localeCompare(b.filedAt));
}

/** Leave credits left once pending filings are set aside. Approved leave is already deducted from the balance. */
export function projectedBalance(employee: Employee, requests: WorkflowRequest[], type: LeaveType): number {
  const year = new Date().getFullYear();
  const used = requests
    .filter(
      (r): r is LeaveRequest =>
        r.kind === 'leave' &&
        r.employeeId === employee.id &&
        r.leaveType === type &&
        (r.status === 'pending_manager' || r.status === 'pending_hr') &&
        r.startDate.startsWith(String(year)),
    )
    .reduce((acc, r) => acc + r.days, 0);
  return Math.round(((employee.leaveBalances[type] ?? 0) - used) * 10) / 10;
}

export function requestTitle(request: WorkflowRequest): string {
  return request.kind === 'leave'
    ? LEAVE_LABELS[request.leaveType]
    : `Overtime, ${request.hours} hours`;
}

export function requestWhen(request: WorkflowRequest): string {
  return request.kind === 'leave'
    ? request.startDate === request.endDate
      ? request.startDate
      : `${request.startDate} → ${request.endDate}`
    : request.date;
}

export function roleLabel(role: Role): string {
  return role === 'hr' ? 'HR Administrator' : role === 'manager' ? 'Manager' : 'Employee';
}
