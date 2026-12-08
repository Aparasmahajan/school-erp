import type { CapabilityDef, CapabilityId, Grant, MarkStatus, Reach, RoleKey, SchoolSettings, Zone } from '@school/core/browser';

/** Shapes of API responses. Kept next to the screens that read them. */

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED';
  lastLoginAt: string;
}

export interface Me {
  user: PublicUser;
  roles: RoleKey[];
  classTeacherOf: string[];
  /** Children linked to this login as a parent. */
  children: number;
  access: Partial<Record<CapabilityId, Reach[]>>;
  school: SchoolSettings;
  today: string;
  storage: 'sheets' | 'file' | 'memory';
}

export interface SectionInfo {
  id: string;
  name: string;
  label: string;
  room: string;
  classTeacherId: string;
  classTeacherName: string;
  studentCount: number;
  canViewStudents: boolean;
  canEditStudents: boolean;
  canViewAttendance: boolean;
  canMarkAttendance: boolean;
  canAmendAttendance: boolean;
  teachers: { id: string; userId: string; name: string; subject: string }[];
}

export interface ClassInfo {
  id: string;
  name: string;
  sortOrder: number | null;
  sections: SectionInfo[];
}

export interface StudentListItem {
  id: string;
  admissionNo: string;
  name: string;
  sectionId: string;
  sectionLabel: string;
  rollNo: number | null;
  status: 'ACTIVE' | 'LEFT';
  guardianName: string;
  guardianPhone: string;
  attendancePct: number | null;
}

export interface Guardian {
  id?: string;
  name: string;
  relation: string;
  phone: string;
  email: string;
  isPrimary: boolean;
}

export interface StudentDetail {
  id: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  name: string;
  gender: string;
  dob: string;
  sectionId: string;
  sectionLabel: string;
  rollNo: number | null;
  status: 'ACTIVE' | 'LEFT';
  joinedOn: string;
  guardians: Guardian[];
  attendance: { days: number; present: number; absent: number; late: number; leave: number; pct: number | null };
  canEdit: boolean;
  canManageLogins: boolean;
  parentLogins: ParentLogin[];
}

export interface ParentLogin {
  guardianId: string;
  email: string;
  status: 'INVITED' | 'ACTIVE' | 'SUSPENDED';
  lastLoginAt: string;
}

export interface AttendanceView {
  section: { id: string; label: string };
  date: string;
  today: string;
  mode: 'mark' | 'amend' | 'view' | 'future';
  roster: { id: string; name: string; rollNo: number | null; admissionNo: string; attendancePct: number | null; leave: 'APPROVED' | 'PENDING' | null }[];
  record: { marks: Record<string, MarkStatus>; markedBy: string; markedAt: string; updatedBy: string; updatedAt: string } | null;
}

export interface DashboardData {
  today: string;
  students: {
    enrolled: number;
    present: number;
    absent: number;
    leave: number;
    pct: number | null;
    sectionsTotal: number;
    sectionsMarked: number;
    unmarked: { sectionId: string; label: string; classTeacherName: string }[];
  };
  trend: { date: string; pct: number | null }[];
  streaks: { studentId: string; name: string; sectionLabel: string; days: number }[];
  staff: { total: number; checkedIn: number; late: number } | null;
  me: { checkInTime: string; checkOutTime: string } | null;
}

export interface StaffMember extends PublicUser {
  roles: RoleKey[];
  classTeacherOf: string[];
}

export interface StaffRecord {
  date: string;
  checkInAt: string;
  checkInTime: string;
  checkInZone: string;
  checkInDistanceM: number | null;
  checkInAccuracyM: number | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkOutAt: string;
  checkOutTime: string;
  checkOutZone: string;
  checkOutDistanceM: number | null;
  checkOutAccuracyM: number | null;
  late: boolean;
}

export interface StaffMe {
  today: string;
  record: StaffRecord | null;
  zones: Zone[];
  maxAccuracyM: number;
  staffStartTime: string;
}

export interface ZoneRow {
  id: string;
  name: string;
  lat: number | null;
  lng: number | null;
  radiusM: number | null;
  active: boolean;
  updatedAt: string;
}

export interface RolesData {
  roles: { key: RoleKey; label: string; staff: boolean; holders: number }[];
  capabilities: CapabilityDef[];
  grants: Grant[];
  protected: Grant[];
}

// ── fees ──

export interface FeeDue {
  itemId: string;
  headId: string;
  headName: string;
  label: string;
  dueDate: string;
  individual: boolean;
  amount: number;
  concession: number;
  concessionReason: string;
  paid: number;
  outstanding: number;
  status: 'overdue' | 'due' | 'paid' | 'waived';
}

export interface FeeAccount {
  student: { id: string; name: string; admissionNo: string; sectionLabel: string; rollNo: number | null; status: 'ACTIVE' | 'LEFT' };
  guardians: { name: string; relation: string; phone: string }[];
  dues: FeeDue[];
  totals: { outstanding: number; overdue: number; oldestOverdue: string };
  receipts: { id: string; receiptNo: string; date: string; amount: number; modeLabel: string; cancelled: boolean }[];
  today: string;
  can: { collect: boolean; concession: boolean; charge: boolean };
}

export interface FeeReceipt {
  id: string;
  receiptNo: string;
  date: string;
  createdAt: string;
  amount: number;
  amountInWords: string;
  mode: string;
  modeLabel: string;
  reference: string;
  paidBy: string;
  lines: { itemId: string; label: string; amount: number }[];
  receivedBy: string;
  student: { id: string; name: string; admissionNo: string; sectionLabel: string; rollNo: number | null };
  school: { name: string };
  cancelled: { at: string; by: string; reason: string } | null;
}

export interface DayBook {
  date: string;
  today: string;
  total: number;
  count: number;
  byMode: Record<string, number>;
  receipts: FeeReceipt[];
}

export interface OverdueRow {
  studentId: string;
  name: string;
  admissionNo: string;
  sectionLabel: string;
  rollNo: number | null;
  overdue: number;
  outstanding: number;
  oldestOverdue: string;
  items: number;
  guardianName: string;
  guardianPhone: string;
  /** When the last fee reminder went; only for people who can send them. */
  lastReminder: string | null;
}

export interface OverdueData {
  today: string;
  students: OverdueRow[];
  total: number;
  /** Null when the caller can't send reminders. Channel null: no SMS or WhatsApp set up. */
  reminders: { channel: 'SMS' | 'WHATSAPP' | null; skipDays: number } | null;
}

export interface FeeHead {
  id: string;
  name: string;
  sortOrder: number | null;
  active: boolean;
}

export interface FeeItem {
  id: string;
  headId: string;
  headName: string;
  label: string;
  classId: string;
  className: string;
  amount: number;
  dueDate: string;
  active: boolean;
  hasPayments: boolean;
  students: number;
  collected: number;
  outstanding: number;
}

// ── leave ──

export interface LeaveItem {
  id: string;
  kind: 'STAFF' | 'STUDENT';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  fromDate: string;
  toDate: string;
  days: number;
  type: string;
  typeLabel: string;
  reason: string;
  name: string;
  sectionLabel: string;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string;
  decidedAt: string;
  decisionNote: string;
  canDecide: boolean;
  canCancel: boolean;
}

export interface LeaveData {
  today: string;
  waiting: LeaveItem[];
  mine: LeaveItem[];
  staff: LeaveItem[];
  students: LeaveItem[];
}

export interface FamilyChild {
  id: string;
  name: string;
  firstName: string;
  admissionNo: string;
  sectionLabel: string;
  rollNo: number | null;
  status: 'ACTIVE' | 'LEFT';
  classTeacherName: string;
  attendance: {
    year: { days: number; present: number; absent: number; late: number; leave: number; pct: number | null };
    today: MarkStatus | null;
    recent: { date: string; mark: MarkStatus }[];
  } | null;
  fees: {
    totals: { outstanding: number; overdue: number; oldestOverdue: string };
    due: { itemId: string; label: string; dueDate: string; outstanding: number; status: FeeDue['status'] }[];
    receipts: { id: string; receiptNo: string; date: string; amount: number; modeLabel: string; cancelled: boolean }[];
  } | null;
  leave: {
    canRequest: boolean;
    items: { id: string; status: LeaveItem['status']; fromDate: string; toDate: string; days: number; reason: string; decisionNote: string }[];
  } | null;
}

export interface FamilyData {
  today: string;
  children: FamilyChild[];
}

// ── messages ──
export type MessageChannel = 'SMS' | 'WHATSAPP' | 'EMAIL';
/** on = sends for real; test = printed in the server's console (demo); off = not set up. */
export type ChannelStates = Record<MessageChannel, 'on' | 'test' | 'off'>;
export type MessageStatus = 'QUEUED' | 'SENT' | 'FAILED' | 'CANCELLED';
export type MessageKind = 'ABSENT' | 'FEES_DUE' | 'INVITE' | 'RESET';

export interface MessageItem {
  id: string;
  kind: MessageKind;
  channel: MessageChannel;
  to: string;
  toName: string;
  student: { id: string; name: string; sectionLabel: string } | null;
  text: string;
  status: MessageStatus;
  attempts: number;
  error: string;
  sendAfter: string;
  sentAt: string;
  createdAt: string;
}

export interface MessageLog {
  channels: ChannelStates;
  counts: Record<MessageStatus, number>;
  total: number;
  messages: MessageItem[];
}

/** Where an invite link was sent, besides being shown to copy. */
export interface SentTo {
  channel: MessageChannel;
  to: string;
}
