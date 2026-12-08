import type { Reach } from './reach';

/**
 * Every action the system checks. A capability is granted to a ROLE at a REACH (whose
 * records it covers). `allowed` lists the reaches that make sense for it, so the roles
 * screen cannot offer nonsense such as "check in on behalf of the whole school".
 *
 * Adding a module: add its capabilities here, give them defaults in defaults.ts, and
 * check them in the API with guard(c).require(...).
 */
export const CAPABILITY_IDS = [
  'students.view',
  'students.edit',
  'attendance.view',
  'attendance.mark',
  'attendance.amend',
  'staff_attendance.mark',
  'staff_attendance.view',
  'geofences.manage',
  'staff.view',
  'staff.manage',
  'classes.manage',
  'roles.manage',
  'settings.manage',
  'fees.view',
  'fees.collect',
  'fees.manage',
  'fees.concession',
  'fees.cancel',
  'leave.apply',
  'leave.approve_staff',
  'leave.student',
  'leave.approve_student',
  'parents.manage',
  'fees.remind',
  'messages.view',
  'exams.view',
  'exams.manage',
  'exams.marks',
  'exams.publish',
  'exams.amend',
] as const;

export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export interface CapabilityDef {
  id: CapabilityId;
  label: string;
  module: string;
  allowed: Reach[];
  /** Grants authority over other people or changes history. Highlighted in the UI. */
  sensitive?: boolean;
}

const STUDENT_REACHES: Reach[] = ['SCHOOL', 'OWN_CLASS', 'OWN_SECTIONS', 'OWN_CHILD', 'SELF', 'NONE'];
const SCHOOL_ONLY: Reach[] = ['SCHOOL', 'NONE'];

export const CAPABILITIES: CapabilityDef[] = [
  { id: 'students.view', label: 'View student profiles', module: 'Students', allowed: STUDENT_REACHES },
  { id: 'students.edit', label: 'Add and edit students', module: 'Students', allowed: ['SCHOOL', 'OWN_CLASS', 'NONE'] },
  { id: 'attendance.view', label: 'See student attendance', module: 'Attendance', allowed: STUDENT_REACHES },
  { id: 'attendance.mark', label: "Mark today's attendance", module: 'Attendance', allowed: ['SCHOOL', 'OWN_CLASS', 'OWN_SECTIONS', 'NONE'] },
  { id: 'attendance.amend', label: 'Change past attendance', module: 'Attendance', allowed: ['SCHOOL', 'OWN_CLASS', 'NONE'], sensitive: true },
  { id: 'staff_attendance.mark', label: 'Check in and out (location checked)', module: 'Staff attendance', allowed: ['SELF', 'NONE'] },
  { id: 'staff_attendance.view', label: 'See staff check-ins', module: 'Staff attendance', allowed: ['SCHOOL', 'SELF', 'NONE'] },
  { id: 'geofences.manage', label: 'Set attendance zones', module: 'Staff attendance', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'staff.view', label: 'See the staff list', module: 'Staff', allowed: ['SCHOOL', 'SELF', 'NONE'] },
  { id: 'staff.manage', label: 'Invite staff and change their roles', module: 'Staff', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'classes.manage', label: 'Manage classes and class teachers', module: 'Administration', allowed: SCHOOL_ONLY },
  { id: 'roles.manage', label: 'Change roles and access', module: 'Administration', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'settings.manage', label: 'Change school settings', module: 'Administration', allowed: SCHOOL_ONLY },
  { id: 'fees.view', label: 'See fee dues and receipts', module: 'Fees', allowed: ['SCHOOL', 'OWN_CLASS', 'OWN_CHILD', 'NONE'] },
  { id: 'fees.collect', label: 'Collect fees and print receipts', module: 'Fees', allowed: SCHOOL_ONLY },
  { id: 'fees.manage', label: 'Set fee heads and charges', module: 'Fees', allowed: SCHOOL_ONLY },
  { id: 'fees.concession', label: 'Give fee concessions and waivers', module: 'Fees', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'fees.cancel', label: 'Cancel fee receipts', module: 'Fees', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'leave.apply', label: 'Apply for own leave', module: 'Leave', allowed: ['SELF', 'NONE'] },
  { id: 'leave.approve_staff', label: 'Approve staff leave', module: 'Leave', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'leave.student', label: 'Record or request student leave', module: 'Leave', allowed: ['SCHOOL', 'OWN_CLASS', 'OWN_CHILD', 'NONE'] },
  { id: 'leave.approve_student', label: 'Approve student leave', module: 'Leave', allowed: ['SCHOOL', 'OWN_CLASS', 'NONE'] },
  { id: 'parents.manage', label: 'Give parents a login or remove it', module: 'Students', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'fees.remind', label: 'Send fee reminders to parents', module: 'Fees', allowed: SCHOOL_ONLY },
  { id: 'messages.view', label: 'See messages sent to parents and staff, resend failed ones', module: 'Administration', allowed: SCHOOL_ONLY },
  // A parent (OWN_CHILD) sees only published results; staff see drafts too.
  { id: 'exams.view', label: 'See exam marks and results', module: 'Exams', allowed: ['SCHOOL', 'OWN_CLASS', 'OWN_SECTIONS', 'OWN_CHILD', 'NONE'] },
  { id: 'exams.manage', label: 'Set up exams, subjects and grade bands', module: 'Exams', allowed: SCHOOL_ONLY },
  // OWN_SECTIONS here means the subjects the person teaches in a section (any subject in their own class).
  { id: 'exams.marks', label: 'Enter marks', module: 'Exams', allowed: ['SCHOOL', 'OWN_CLASS', 'OWN_SECTIONS', 'NONE'] },
  { id: 'exams.publish', label: 'Publish results to parents', module: 'Exams', allowed: SCHOOL_ONLY, sensitive: true },
  { id: 'exams.amend', label: 'Change marks after results are published', module: 'Exams', allowed: SCHOOL_ONLY, sensitive: true },
];

/**
 * The capabilities that existed before the matrix learned to take in new ones. A school
 * whose saved matrix predates a capability gets that capability's defaults (see
 * `loadGrants`); one the school has since saved a decision about keeps its decision.
 */
export const ORIGINAL_CAPABILITY_IDS: readonly CapabilityId[] = CAPABILITY_IDS.slice(0, 13);

export function capabilityDef(id: string): CapabilityDef | undefined {
  return CAPABILITIES.find((c) => c.id === id);
}

export function isCapabilityId(value: string): value is CapabilityId {
  return (CAPABILITY_IDS as readonly string[]).includes(value);
}
