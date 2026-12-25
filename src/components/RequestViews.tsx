/** Shared rendering for leave and overtime requests and who has decided. */

import React from 'react';
import type { Employee, WorkflowRequest } from '../types';
import { Badge, Person } from './ui';
import { LEAVE_LABELS, STATUS_LABELS, STATUS_TONES, requestTitle } from '../domain/workflow';
import { formatDate, formatDay, formatTime, plural } from '../lib/utils';
import { Icon } from './icons';

export function requestDates(r: WorkflowRequest): string {
  if (r.kind === 'overtime') return `${formatDay(r.date)}, ${formatTime(r.startTime)} to ${formatTime(r.endTime)}`;
  const range = r.startDate === r.endDate ? formatDay(r.startDate) : `${formatDay(r.startDate)} to ${formatDay(r.endDate)}`;
  return `${range}, ${r.halfDay ? 'half day' : plural(r.days, 'day')}`;
}

export function RequestRow({ request, employee, note, actions }: { request: WorkflowRequest; employee?: Employee; note?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <article className="request">
      <div style={{ display: 'grid', gap: 8, minWidth: 0 }}>
        {employee && <Person employee={employee} />}
        <div className="row row-wrap" style={{ gap: '2px 10px' }}>
          <strong>{requestTitle(request)}</strong>
          <span>{requestDates(request)}</span>
          {!actions && <Badge tone={STATUS_TONES[request.status]}>{STATUS_LABELS[request.status]}</Badge>}
        </div>
        {request.reason && <p className="quote">“{request.reason}”</p>}
        {note}
        <div className="chain">
          <span>Filed {formatDate(request.filedAt.slice(0, 10), 'short')}</span>
          {request.approvals.map((s) => (
            <span key={s.level} className={s.decision}>
              {s.decision !== 'pending' && <Icon name={s.decision === 'approved' ? 'check' : 'close'} size={15} strokeWidth={2.4} />}
              {s.decision === 'pending'
                ? request.status === 'cancelled' || request.status === 'rejected' ? null : `Waiting for ${s.approverName ?? 'HR'}`
                : `${s.approverName} ${s.decision}${s.remarks ? `: ${s.remarks}` : ''}`}
            </span>
          ))}
        </div>
      </div>
      {actions && <div className="row" style={{ alignSelf: 'center' }}>{actions}</div>}
    </article>
  );
}

export function requestSearchText(request: WorkflowRequest, employee?: Employee): string {
  return [
    employee ? `${employee.firstName} ${employee.lastName} ${employee.employeeNo} ${employee.department}` : '',
    request.kind === 'leave' ? LEAVE_LABELS[request.leaveType] : 'overtime',
    request.reason,
    requestDates(request),
  ].join(' ').toLowerCase();
}
