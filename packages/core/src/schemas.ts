import { z } from 'zod';
import { CAPABILITY_IDS } from './capabilities';
import { REACHES } from './reach';
import { ROLE_KEYS, STAFF_ROLE_KEYS } from './roles';
import { isIsoDate } from './dates';
import { IMPORT_FIELD_KEYS, IMPORT_MAX_ROWS } from './studentImport';
import { MAX_FEE_AMOUNT, PAYMENT_MODE_KEYS } from './fees';
import { STAFF_LEAVE_TYPE_KEYS } from './leave';

/**
 * Request bodies. Every schema is STRICT: an unknown field (say `actorId` or `markedBy`)
 * is rejected, not ignored. Who is acting always comes from the session, never the body.
 */

export const isoDate = z.string().refine(isIsoDate, 'Use a date like 2026-11-24.');
const trimmed = (max: number) => z.string().trim().max(max);
const required = (max: number, label: string) => z.string().trim().min(1, `${label} is required.`).max(max);
const email = z.string().trim().toLowerCase().max(200).pipe(z.email('That email address does not look right.'));
const phone = z.string().trim().max(30).regex(/^[+\d\s()-]*$/, 'Phone numbers can only contain digits, spaces, +, - and brackets.');

// ── auth ──
export const loginInput = z.strictObject({
  email: z.string().trim().min(3).max(200),
  password: z.string().min(1).max(200),
});

const newPassword = z.string().min(8, 'Use at least 8 characters.').max(200);

export const acceptInviteInput = z.strictObject({
  token: z.string().min(10).max(4000),
  password: newPassword,
});

/** Same shape as accepting an invite: the token from the reset link and the new password. */
export const resetPasswordInput = acceptInviteInput;

export const forgotPasswordInput = z.strictObject({
  email: z.string().trim().min(3).max(200),
});

export const changePasswordInput = z.strictObject({
  currentPassword: z.string().min(1).max(200),
  newPassword,
});

// ── attendance ──
export const markStatus = z.enum(['P', 'A', 'L', 'LV']);

export const saveAttendanceInput = z.strictObject({
  sectionId: z.string().min(1).max(40),
  date: isoDate,
  marks: z.record(z.string().min(1).max(40), markStatus),
});

// ── students ──
const guardianInput = z.strictObject({
  id: z.string().max(40).optional(),
  name: required(120, 'Guardian name'),
  relation: required(40, 'Relation'),
  phone: phone.default(''),
  email: z.union([email, z.literal('')]).default(''),
  isPrimary: z.boolean().default(false),
});

const studentFields = {
  admissionNo: required(40, 'Admission number'),
  firstName: required(80, 'First name'),
  lastName: trimmed(80),
  gender: z.enum(['M', 'F', 'O', '']),
  dob: z.union([isoDate, z.literal('')]),
  sectionId: z.string().min(1, 'Choose a section.').max(40),
  rollNo: z.number().int().min(1).max(999).nullable(),
};

export const createStudentInput = z.strictObject({
  ...studentFields,
  lastName: studentFields.lastName.default(''),
  gender: studentFields.gender.default(''),
  dob: studentFields.dob.default(''),
  rollNo: studentFields.rollNo.default(null),
  guardians: z.array(guardianInput).max(4).default([]),
});

/** No defaults here: a field left out of a PATCH must stay as it is. */
export const updateStudentInput = z.strictObject({
  admissionNo: studentFields.admissionNo.optional(),
  firstName: studentFields.firstName.optional(),
  lastName: studentFields.lastName.optional(),
  gender: studentFields.gender.optional(),
  dob: studentFields.dob.optional(),
  sectionId: studentFields.sectionId.optional(),
  rollNo: studentFields.rollNo.optional(),
  status: z.enum(['ACTIVE', 'LEFT']).optional(),
  guardians: z.array(guardianInput).max(4).optional(),
});

/**
 * Bulk import. Values are raw text from the file; the server normalises and checks each
 * row (dates, gender, section) and reports problems per row instead of failing on the first.
 * `dryRun` checks without saving; a real run saves all rows or none.
 */
export const importStudentsInput = z.strictObject({
  dryRun: z.boolean(),
  rows: z
    .array(
      z.strictObject({
        line: z.number().int().min(1).max(1_000_000),
        values: z.partialRecord(z.enum(IMPORT_FIELD_KEYS), z.string().max(200)),
      })
    )
    .min(1, 'The file has no student rows.')
    .max(IMPORT_MAX_ROWS, `Import at most ${IMPORT_MAX_ROWS} students at a time; split the file (one per class works well).`),
});

// ── staff ──
/** Staff roles only: a parent login is given from the student's profile, tied to a guardian. */
const staffRoles = z
  .array(z.enum(ROLE_KEYS))
  .min(1, 'Choose at least one role.')
  .refine((roles) => roles.every((r) => STAFF_ROLE_KEYS.includes(r)), "Parent logins are given from the student's profile.");

/** Send an invite link for the person, besides showing it to copy. */
const sendBy = z.enum(['EMAIL', 'SMS', 'WHATSAPP']).optional();

export const createStaffInput = z.strictObject({
  name: required(120, 'Name'),
  email,
  phone: phone.default(''),
  roles: staffRoles,
  sendBy,
});

export const staffInviteInput = z.strictObject({ sendBy });

/** A reset link always goes to the person's own email or phone; nobody else sees it. */
export const sendResetInput = z.strictObject({ sendBy: z.enum(['EMAIL', 'SMS', 'WHATSAPP']) });

export const updateStaffInput = z.strictObject({
  name: required(120, 'Name').optional(),
  phone: phone.optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  roles: staffRoles.optional(),
});

// ── parent logins ──
/** The email the parent signs in with. Which guardian it is for comes from the URL. */
export const parentLoginInput = z.strictObject({ email, sendBy });

// ── messages ──
/** Fee reminders for every overdue student the sender can see, or one section's. */
export const feeRemindersInput = z.strictObject({ sectionId: z.string().min(1).max(60).optional() });

// ── classes ──
export const createClassInput = z.strictObject({
  name: required(40, 'Class name'),
  sortOrder: z.number().int().min(0).max(999).nullable().default(null),
});

export const createSectionInput = z.strictObject({
  classId: z.string().min(1).max(40),
  name: required(20, 'Section name'),
  classTeacherId: z.string().max(40).default(''),
  room: trimmed(40).default(''),
});

export const updateSectionInput = z.strictObject({
  name: required(20, 'Section name').optional(),
  classTeacherId: z.string().max(40).optional(),
  room: trimmed(40).optional(),
});

export const teachingInput = z.strictObject({
  userId: z.string().min(1).max(40),
  sectionId: z.string().min(1).max(40),
  subject: required(60, 'Subject'),
});

// ── roles ──
export const grantsInput = z.strictObject({
  grants: z
    .array(
      z.strictObject({
        role: z.enum(ROLE_KEYS),
        capability: z.enum(CAPABILITY_IDS),
        reach: z.enum(REACHES),
      })
    )
    .max(1000),
});

// ── geofenced staff attendance ──
const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

export const zoneInput = z.strictObject({
  name: required(80, 'Zone name'),
  lat,
  lng,
  radiusM: z.number().int().min(20, 'Use a radius of at least 20 m.').max(5000, 'Use a radius of at most 5,000 m.'),
  active: z.boolean().default(true),
});

export const updateZoneInput = z.strictObject({
  name: required(80, 'Zone name').optional(),
  lat: lat.optional(),
  lng: lng.optional(),
  radiusM: z.number().int().min(20).max(5000).optional(),
  active: z.boolean().optional(),
});

export const checkInput = z.strictObject({
  action: z.enum(['in', 'out']),
  lat,
  lng,
  accuracyM: z.number().min(0).max(100_000),
});

// ── fees ──
const rupees = z
  .number()
  .int('Use whole rupees.')
  .min(1, 'The amount must be at least ₹1.')
  .max(MAX_FEE_AMOUNT, 'That amount is too large; check it.');
const id = z.string().min(1).max(40);

export const feeHeadInput = z.strictObject({
  name: required(60, 'Name'),
  sortOrder: z.number().int().min(0).max(999).nullable().default(null),
});

export const updateFeeHeadInput = z.strictObject({
  name: required(60, 'Name').optional(),
  sortOrder: z.number().int().min(0).max(999).nullable().optional(),
  active: z.boolean().optional(),
});

/** A charge for one class, the whole school (no classId, no studentId) or one student. */
export const feeItemInput = z
  .strictObject({
    headId: id,
    label: required(80, 'Label'),
    classId: z.string().max(40).default(''),
    studentId: z.string().max(40).default(''),
    amount: rupees,
    dueDate: isoDate,
  })
  .refine((v) => !(v.classId && v.studentId), 'Charge a class or one student, not both.');

export const updateFeeItemInput = z.strictObject({
  label: required(80, 'Label').optional(),
  amount: rupees.optional(),
  dueDate: isoDate.optional(),
  active: z.boolean().optional(),
});

export const collectFeeInput = z.strictObject({
  studentId: id,
  lines: z
    .array(z.strictObject({ itemId: id, amount: rupees }))
    .min(1, 'Tick at least one item to collect.')
    .max(50)
    .refine((ls) => new Set(ls.map((l) => l.itemId)).size === ls.length, 'Each item can appear only once on a receipt.'),
  mode: z.enum(PAYMENT_MODE_KEYS),
  reference: trimmed(80).default(''),
  paidBy: required(120, 'Who paid'),
});

export const cancelReceiptInput = z.strictObject({
  reason: required(200, 'A reason'),
});

/** Sets the concession on one charge for one student. 0 removes it. */
export const concessionInput = z
  .strictObject({
    studentId: id,
    itemId: id,
    amount: z.number().int('Use whole rupees.').min(0).max(MAX_FEE_AMOUNT),
    reason: trimmed(200).default(''),
  })
  .refine((v) => v.amount === 0 || v.reason.length > 0, { message: 'Give a reason for the concession.', path: ['reason'] });

// ── leave ──
const leaveDates = {
  fromDate: isoDate,
  toDate: isoDate,
};
const datesInOrder = (v: { fromDate: string; toDate: string }) => v.fromDate <= v.toDate;
const datesMessage = { message: 'The last day must be on or after the first day.', path: ['toDate'] };

/** A member of staff applying for their own leave. Who it is for comes from the session. */
export const staffLeaveInput = z
  .strictObject({
    ...leaveDates,
    type: z.enum(STAFF_LEAVE_TYPE_KEYS),
    reason: required(300, 'A reason'),
  })
  .refine(datesInOrder, datesMessage);

export const studentLeaveInput = z
  .strictObject({
    studentId: z.string().min(1).max(40),
    ...leaveDates,
    reason: required(300, 'A reason'),
  })
  .refine(datesInOrder, datesMessage);

export const decideLeaveInput = z
  .strictObject({
    decision: z.enum(['APPROVED', 'REJECTED']),
    note: trimmed(300).default(''),
  })
  .refine((v) => v.decision === 'APPROVED' || v.note.length > 0, { message: 'Say why the leave is not approved.', path: ['note'] });

export const emptyInput = z.strictObject({});

// ── exams ──
const examPaper = z.strictObject({
  /** Present when changing a paper that already exists. */
  id: z.string().min(1).max(40).optional(),
  classId: z.string().min(1).max(40),
  subject: required(60, 'Subject'),
  maxMarks: z.number().int('Use whole numbers for maximum marks.').min(1, 'Maximum marks must be at least 1.').max(1000),
  date: z.union([isoDate, z.literal('')]).default(''),
});

export const examInput = z
  .strictObject({
    name: required(80, 'Exam name'),
    startDate: isoDate,
    endDate: isoDate,
    classIds: z.array(z.string().min(1).max(40)).min(1, 'Pick at least one class.').max(40),
    papers: z.array(examPaper).max(400),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'The exam ends before it starts.', path: ['endDate'] });

const markValue = z.union([z.number().finite(), z.literal('AB'), z.literal('EX')]);

/** The whole sheet: a student left out has no mark yet. */
export const saveMarksInput = z.strictObject({
  sectionId: z.string().min(1).max(40),
  paperId: z.string().min(1).max(40),
  marks: z.record(z.string().min(1).max(40), markValue),
});

export const gradingInput = z.strictObject({
  bands: z
    .array(z.strictObject({ min: z.number().min(0).max(100), grade: required(20, 'Grade') }))
    .min(1)
    .max(20)
    .refine((b) => b.some((x) => x.min === 0), 'One grade must start at 0%.')
    .refine((b) => new Set(b.map((x) => x.min)).size === b.length, 'Two grades start at the same percentage.'),
  passPercent: z.number().min(0).max(100),
});

export const publishExamInput = z.strictObject({ confirmIncomplete: z.boolean().default(false) });

// ── settings ──
export const settingsInput = z.strictObject({
  schoolName: required(120, 'School name').optional(),
  timezone: z.string().min(1).max(60).optional(),
  academicYearStart: isoDate.optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #13795B.').optional(),
  staffStartTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 08:00.').optional(),
  geoMaxAccuracyM: z.number().int().min(10).max(1000).optional(),
  absenceMessages: z.boolean().optional(),
  absenceDelayMinutes: z.number().int().min(0, 'Use 0 to 240 minutes.').max(240, 'Use 0 to 240 minutes.').optional(),
  parentChannel: z.enum(['SMS', 'WHATSAPP']).optional(),
});

export type CreateStudentInput = z.infer<typeof createStudentInput>;
export type ImportStudentsInput = z.infer<typeof importStudentsInput>;
export type UpdateStudentInput = z.infer<typeof updateStudentInput>;
export type SettingsInput = z.infer<typeof settingsInput>;
export type ExamInput = z.infer<typeof examInput>;
