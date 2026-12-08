import { CAPABILITY_IDS, type CapabilityId } from './capabilities';
import type { Grant } from './permissions';
import type { Reach } from './reach';
import type { RoleKey } from './roles';

/**
 * The starting permission matrix for a new school. The principal can change it on the
 * Roles & access screen; this is only what a fresh install gets.
 */
const DEFAULTS: Record<RoleKey, Partial<Record<CapabilityId, Reach>>> = {
  PRINCIPAL: {
    ...Object.fromEntries(CAPABILITY_IDS.map((c) => [c, 'SCHOOL'])),
    'staff_attendance.mark': 'SELF',
    'leave.apply': 'SELF',
  },
  OFFICE_ADMIN: {
    'students.view': 'SCHOOL',
    'students.edit': 'SCHOOL',
    'attendance.view': 'SCHOOL',
    'attendance.mark': 'SCHOOL',
    'staff_attendance.mark': 'SELF',
    'staff_attendance.view': 'SCHOOL',
    'geofences.manage': 'SCHOOL',
    'staff.view': 'SCHOOL',
    'staff.manage': 'SCHOOL',
    'classes.manage': 'SCHOOL',
    'settings.manage': 'SCHOOL',
    'fees.view': 'SCHOOL',
    'fees.collect': 'SCHOOL',
    'leave.apply': 'SELF',
    'leave.student': 'SCHOOL',
    'parents.manage': 'SCHOOL',
    'fees.remind': 'SCHOOL',
    'messages.view': 'SCHOOL',
    'exams.view': 'SCHOOL',
    'exams.manage': 'SCHOOL',
  },
  ACCOUNTANT: {
    'students.view': 'SCHOOL',
    'fees.view': 'SCHOOL',
    'fees.collect': 'SCHOOL',
    'fees.manage': 'SCHOOL',
    'fees.remind': 'SCHOOL',
    'leave.apply': 'SELF',
    'staff_attendance.mark': 'SELF',
    'staff_attendance.view': 'SELF',
    'staff.view': 'SELF',
  },
  CLASS_TEACHER: {
    'students.view': 'OWN_CLASS',
    'students.edit': 'OWN_CLASS',
    'attendance.view': 'OWN_CLASS',
    'attendance.mark': 'OWN_CLASS',
    'attendance.amend': 'OWN_CLASS',
    'fees.view': 'OWN_CLASS',
    'leave.apply': 'SELF',
    'leave.student': 'OWN_CLASS',
    'leave.approve_student': 'OWN_CLASS',
    'exams.view': 'OWN_CLASS',
    'exams.marks': 'OWN_CLASS',
    'staff_attendance.mark': 'SELF',
    'staff_attendance.view': 'SELF',
    'staff.view': 'SELF',
  },
  SUBJECT_TEACHER: {
    'leave.apply': 'SELF',
    'students.view': 'OWN_SECTIONS',
    'attendance.view': 'OWN_SECTIONS',
    'exams.view': 'OWN_SECTIONS',
    'exams.marks': 'OWN_SECTIONS',
    'staff_attendance.mark': 'SELF',
    'staff_attendance.view': 'SELF',
    'staff.view': 'SELF',
  },
  PARENT: {
    'students.view': 'OWN_CHILD',
    'attendance.view': 'OWN_CHILD',
    'fees.view': 'OWN_CHILD',
    'leave.student': 'OWN_CHILD',
    'exams.view': 'OWN_CHILD',
  },
};

export function defaultGrants(only?: readonly CapabilityId[]): Grant[] {
  const out: Grant[] = [];
  for (const [role, caps] of Object.entries(DEFAULTS) as [RoleKey, Partial<Record<CapabilityId, Reach>>][]) {
    for (const [capability, reach] of Object.entries(caps) as [CapabilityId, Reach][]) {
      if (!only || only.includes(capability)) out.push({ role, capability, reach });
    }
  }
  return out;
}

/** Settings row holding the capability ids the saved roles matrix has decided on. */
export const KNOWN_CAPABILITIES_KEY = 'roles.knownCapabilities';

/**
 * Grants that can never be removed, so a school cannot lock itself out of its own roles
 * screen.
 */
export const PROTECTED_GRANTS: Grant[] = [{ role: 'PRINCIPAL', capability: 'roles.manage', reach: 'SCHOOL' }];
