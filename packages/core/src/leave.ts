import { addDays, weekday } from './dates';
import type { LeaveRow, LeaveStatus } from './tables';

/** Kinds of staff leave. Student leave has no type; the reason says enough. */
export const STAFF_LEAVE_TYPES = [
  { key: 'CASUAL', label: 'Casual leave' },
  { key: 'SICK', label: 'Sick leave' },
  { key: 'EARNED', label: 'Earned leave' },
  { key: 'DUTY', label: 'On duty (school work elsewhere)' },
  { key: 'UNPAID', label: 'Leave without pay' },
] as const;

export type StaffLeaveType = (typeof STAFF_LEAVE_TYPES)[number]['key'];
export const STAFF_LEAVE_TYPE_KEYS = STAFF_LEAVE_TYPES.map((t) => t.key) as unknown as readonly [StaffLeaveType, ...StaffLeaveType[]];

export function leaveTypeLabel(key: string): string {
  return STAFF_LEAVE_TYPES.find((t) => t.key === key)?.label ?? (key ? key : 'Leave');
}

export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  PENDING: 'Waiting',
  APPROVED: 'Approved',
  REJECTED: 'Not approved',
  CANCELLED: 'Withdrawn',
};

/** Longest single request, and how far back leave can be applied for (e.g. sick days). */
export const MAX_LEAVE_DAYS = 120;
export const LEAVE_BACKDATE_DAYS = 30;

/** School days in a range, inclusive. Sundays don't count; there is no holiday calendar yet. */
export function leaveDays(fromDate: string, toDate: string): number {
  let n = 0;
  for (let d = fromDate; d <= toDate; d = addDays(d, 1)) if (weekday(d) !== 0) n += 1;
  return n;
}

/** Still in force: waiting for a decision or approved. */
export const isLive = (l: Pick<LeaveRow, 'status'>) => l.status === 'PENDING' || l.status === 'APPROVED';

export const coversDate = (l: Pick<LeaveRow, 'fromDate' | 'toDate'>, date: string) => l.fromDate <= date && date <= l.toDate;

export const overlaps = (a: Pick<LeaveRow, 'fromDate' | 'toDate'>, b: Pick<LeaveRow, 'fromDate' | 'toDate'>) =>
  a.fromDate <= b.toDate && b.fromDate <= a.toDate;
