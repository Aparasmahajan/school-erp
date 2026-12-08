import type { CapabilityId } from './capabilities';
import type { Reach } from './reach';
import type { RoleKey } from './roles';

/**
 * The storage schema. One spreadsheet per school, one tab per table, row 1 = column names.
 * The same column lists drive the Google Sheets store, the local file store and, later,
 * the database migration, so they cannot drift apart.
 *
 * Rules:
 *   - `id` is always the FIRST column (stores find rows by it).
 *   - Add new columns at the END of a table; the Sheets store extends a header row that is
 *     a prefix of the expected one, and refuses anything else.
 *   - No tenantId: one install serves one school, so another school's rows can't exist here.
 */

export type ColType = 'string' | 'number' | 'boolean' | 'json';

export type UserStatus = 'INVITED' | 'ACTIVE' | 'SUSPENDED';
export type StudentStatus = 'ACTIVE' | 'LEFT';
/** P = present, A = absent, L = late (counts as present), LV = approved leave. */
export type MarkStatus = 'P' | 'A' | 'L' | 'LV';

export interface SettingRow {
  id: string;
  value: string;
  updatedAt: string;
  updatedBy: string;
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  phone: string;
  passwordHash: string;
  status: UserStatus;
  createdAt: string;
  createdBy: string;
  lastLoginAt: string;
  /** Raised by "sign out everywhere": sessions carrying an older number stop working. Empty = 0. */
  sessionVersion: number;
}

export interface UserRoleRow {
  id: string;
  userId: string;
  role: RoleKey;
  validFrom: string;
  validTo: string;
  assignedBy: string;
  assignedAt: string;
}

export interface RoleGrantRow {
  id: string;
  role: RoleKey;
  capability: CapabilityId;
  reach: Reach;
}

export interface ClassRow {
  id: string;
  name: string;
  sortOrder: number | null;
}

export interface SectionRow {
  id: string;
  classId: string;
  name: string;
  classTeacherId: string;
  room: string;
}

export interface TeachingRow {
  id: string;
  userId: string;
  sectionId: string;
  subject: string;
}

export interface StudentRow {
  id: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  gender: string;
  dob: string;
  sectionId: string;
  rollNo: number | null;
  status: StudentStatus;
  joinedOn: string;
  createdAt: string;
  createdBy: string;
}

export interface GuardianRow {
  id: string;
  studentId: string;
  name: string;
  relation: string;
  phone: string;
  email: string;
  isPrimary: boolean;
  /** Set when the guardian has a parent login. */
  userId: string;
}

/** One row per section per school day, not per student: keeps the tab small. */
export interface AttendanceRow {
  id: string;
  sectionId: string;
  date: string;
  marks: Record<string, MarkStatus> | null;
  present: number | null;
  absent: number | null;
  late: number | null;
  leave: number | null;
  markedBy: string;
  markedAt: string;
  updatedBy: string;
  updatedAt: string;
}

/** An attendance zone: a circle staff must be inside to check in or out. */
export interface GeofenceRow {
  id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  radiusM: number | null;
  active: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface StaffAttendanceRow {
  id: string;
  userId: string;
  date: string;
  checkInAt: string;
  checkInLat: number | null;
  checkInLng: number | null;
  checkInAccuracyM: number | null;
  checkInDistanceM: number | null;
  checkInZoneId: string;
  checkOutAt: string;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkOutAccuracyM: number | null;
  checkOutDistanceM: number | null;
  checkOutZoneId: string;
}

/** A kind of fee: Tuition, Transport, Annual charges, Late fee… */
export interface FeeHeadRow {
  id: string;
  name: string;
  sortOrder: number | null;
  active: boolean;
}

/**
 * One charge. For a whole class (`classId`), the whole school (both empty) or one student
 * (`studentId`, e.g. a transport month or a late fee). Amounts are whole rupees.
 */
export interface FeeItemRow {
  id: string;
  headId: string;
  label: string;
  classId: string;
  studentId: string;
  amount: number | null;
  dueDate: string;
  active: boolean;
  createdBy: string;
  createdAt: string;
}

/** Reduces what one student owes for one charge. A full waiver is a concession of the whole amount. */
export interface FeeConcessionRow {
  id: string;
  itemId: string;
  studentId: string;
  amount: number | null;
  reason: string;
  grantedBy: string;
  grantedAt: string;
}

export interface ReceiptLine {
  itemId: string;
  label: string;
  amount: number;
}

/** Never deleted: a mistake is cancelled with a reason, and the number is not reused. */
export interface FeeReceiptRow {
  id: string;
  receiptNo: string;
  studentId: string;
  date: string;
  amount: number | null;
  mode: string;
  reference: string;
  paidBy: string;
  lines: ReceiptLine[] | null;
  receivedBy: string;
  createdAt: string;
  cancelledAt: string;
  cancelledBy: string;
  cancelReason: string;
}

export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

/** A leave request for a member of staff (`userId`) or a student (`studentId`). Dates inclusive. */
export interface LeaveRow {
  id: string;
  kind: 'STAFF' | 'STUDENT';
  userId: string;
  studentId: string;
  fromDate: string;
  toDate: string;
  type: string;
  reason: string;
  status: LeaveStatus;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string;
  decidedAt: string;
  decisionNote: string;
}

export type MessageKind = 'ABSENT' | 'FEES_DUE' | 'INVITE' | 'RESET';
export type MessageChannel = 'SMS' | 'WHATSAPP' | 'EMAIL';
/** QUEUED waits for `sendAfter`; FAILED was refused or ran out of tries; CANCELLED was no longer needed. */
export type MessageStatus = 'QUEUED' | 'SENT' | 'FAILED' | 'CANCELLED';

/**
 * One message to a parent or member of staff (the outbox and its history). The text is
 * built from `kind` + `params` when it is sent, so an invite link is minted fresh at that
 * moment and never stored.
 */
export interface MessageRow {
  id: string;
  kind: MessageKind;
  channel: MessageChannel;
  /** Phone number in +91… form, or an email address. */
  to: string;
  toName: string;
  studentId: string;
  userId: string;
  /** What the message is about, e.g. `ABSENT:stu_x:2026-12-08`. Finds earlier messages for it. */
  refKey: string;
  params: Record<string, string> | null;
  status: MessageStatus;
  attempts: number | null;
  sendAfter: string;
  sentAt: string;
  providerRef: string;
  error: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type ExamStatus = 'DRAFT' | 'PUBLISHED';

/**
 * An exam (Unit test 1, Half-yearly, Annual…) for some classes. While DRAFT only staff see
 * it; PUBLISHED shows results to parents and locks marks (changing them then needs
 * `exams.amend`).
 */
export interface ExamRow {
  id: string;
  name: string;
  /** The academic year it belongs to, e.g. 2026-27 (from the start date). */
  academicYear: string;
  classIds: string[] | null;
  startDate: string;
  endDate: string;
  status: ExamStatus;
  publishedAt: string;
  publishedBy: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** One subject of an exam for one class: its maximum marks and (optionally) its date. */
export interface ExamPaperRow {
  id: string;
  examId: string;
  classId: string;
  subject: string;
  maxMarks: number | null;
  date: string;
  sortOrder: number | null;
}

/** A mark: a number from 0 to the paper's maximum, AB (absent) or EX (exempt, left out of totals). */
export type MarkValue = number | 'AB' | 'EX';

/**
 * The marks of one paper for one section: one row, like an attendance register, so a
 * section's sheet is one read and one write.
 */
export interface MarksRow {
  id: string;
  examId: string;
  paperId: string;
  sectionId: string;
  marks: Record<string, MarkValue> | null;
  enteredBy: string;
  enteredAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface AuditRow {
  id: string;
  at: string;
  actorId: string;
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
}

export interface Tables {
  settings: SettingRow;
  users: UserRow;
  user_roles: UserRoleRow;
  role_grants: RoleGrantRow;
  classes: ClassRow;
  sections: SectionRow;
  teaching: TeachingRow;
  students: StudentRow;
  guardians: GuardianRow;
  attendance: AttendanceRow;
  geofences: GeofenceRow;
  staff_attendance: StaffAttendanceRow;
  audit: AuditRow;
  fee_heads: FeeHeadRow;
  fee_items: FeeItemRow;
  fee_concessions: FeeConcessionRow;
  fee_receipts: FeeReceiptRow;
  leave_requests: LeaveRow;
  messages: MessageRow;
  exams: ExamRow;
  exam_papers: ExamPaperRow;
  marks: MarksRow;
}

export type TableName = keyof Tables;

/** Column types for one table; every field must have one, and nothing else may. */
export type TableSpec<T> = { [K in keyof T]-?: ColType };
/** A whole storage schema: table name -> its columns. Used by the school app and the Control console. */
export type SchemaSpec<M> = { [K in keyof M]: TableSpec<M[K]> };

/** Column order per table. Object key order IS the on-sheet column order. */
export const TABLES: SchemaSpec<Tables> = {
  settings: { id: 'string', value: 'string', updatedAt: 'string', updatedBy: 'string' },
  users: {
    id: 'string', email: 'string', name: 'string', phone: 'string', passwordHash: 'string',
    status: 'string', createdAt: 'string', createdBy: 'string', lastLoginAt: 'string',
    sessionVersion: 'number',
  },
  user_roles: {
    id: 'string', userId: 'string', role: 'string', validFrom: 'string', validTo: 'string',
    assignedBy: 'string', assignedAt: 'string',
  },
  role_grants: { id: 'string', role: 'string', capability: 'string', reach: 'string' },
  classes: { id: 'string', name: 'string', sortOrder: 'number' },
  sections: { id: 'string', classId: 'string', name: 'string', classTeacherId: 'string', room: 'string' },
  teaching: { id: 'string', userId: 'string', sectionId: 'string', subject: 'string' },
  students: {
    id: 'string', admissionNo: 'string', firstName: 'string', lastName: 'string', gender: 'string',
    dob: 'string', sectionId: 'string', rollNo: 'number', status: 'string', joinedOn: 'string',
    createdAt: 'string', createdBy: 'string',
  },
  guardians: {
    id: 'string', studentId: 'string', name: 'string', relation: 'string', phone: 'string',
    email: 'string', isPrimary: 'boolean', userId: 'string',
  },
  attendance: {
    id: 'string', sectionId: 'string', date: 'string', marks: 'json', present: 'number',
    absent: 'number', late: 'number', leave: 'number', markedBy: 'string', markedAt: 'string',
    updatedBy: 'string', updatedAt: 'string',
  },
  geofences: {
    id: 'string', name: 'string', lat: 'number', lng: 'number', radiusM: 'number',
    active: 'boolean', updatedBy: 'string', updatedAt: 'string',
  },
  staff_attendance: {
    id: 'string', userId: 'string', date: 'string',
    checkInAt: 'string', checkInLat: 'number', checkInLng: 'number', checkInAccuracyM: 'number',
    checkInDistanceM: 'number', checkInZoneId: 'string',
    checkOutAt: 'string', checkOutLat: 'number', checkOutLng: 'number', checkOutAccuracyM: 'number',
    checkOutDistanceM: 'number', checkOutZoneId: 'string',
  },
  audit: {
    id: 'string', at: 'string', actorId: 'string', action: 'string', entity: 'string',
    entityId: 'string', before: 'json', after: 'json',
  },
  // New tables go after the existing ones, like new columns.
  fee_heads: { id: 'string', name: 'string', sortOrder: 'number', active: 'boolean' },
  fee_items: {
    id: 'string', headId: 'string', label: 'string', classId: 'string', studentId: 'string',
    amount: 'number', dueDate: 'string', active: 'boolean', createdBy: 'string', createdAt: 'string',
  },
  fee_concessions: {
    id: 'string', itemId: 'string', studentId: 'string', amount: 'number', reason: 'string',
    grantedBy: 'string', grantedAt: 'string',
  },
  fee_receipts: {
    id: 'string', receiptNo: 'string', studentId: 'string', date: 'string', amount: 'number',
    mode: 'string', reference: 'string', paidBy: 'string', lines: 'json', receivedBy: 'string',
    createdAt: 'string', cancelledAt: 'string', cancelledBy: 'string', cancelReason: 'string',
  },
  leave_requests: {
    id: 'string', kind: 'string', userId: 'string', studentId: 'string', fromDate: 'string',
    toDate: 'string', type: 'string', reason: 'string', status: 'string', requestedBy: 'string',
    requestedAt: 'string', decidedBy: 'string', decidedAt: 'string', decisionNote: 'string',
  },
  messages: {
    id: 'string', kind: 'string', channel: 'string', to: 'string', toName: 'string',
    studentId: 'string', userId: 'string', refKey: 'string', params: 'json', status: 'string',
    attempts: 'number', sendAfter: 'string', sentAt: 'string', providerRef: 'string',
    error: 'string', createdBy: 'string', createdAt: 'string', updatedAt: 'string',
  },
  exams: {
    id: 'string', name: 'string', academicYear: 'string', classIds: 'json', startDate: 'string',
    endDate: 'string', status: 'string', publishedAt: 'string', publishedBy: 'string',
    createdBy: 'string', createdAt: 'string', updatedAt: 'string',
  },
  exam_papers: {
    id: 'string', examId: 'string', classId: 'string', subject: 'string', maxMarks: 'number',
    date: 'string', sortOrder: 'number',
  },
  marks: {
    id: 'string', examId: 'string', paperId: 'string', sectionId: 'string', marks: 'json',
    enteredBy: 'string', enteredAt: 'string', updatedBy: 'string', updatedAt: 'string',
  },
};

export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

export function columnsOf(table: TableName): string[] {
  return Object.keys(TABLES[table]);
}
