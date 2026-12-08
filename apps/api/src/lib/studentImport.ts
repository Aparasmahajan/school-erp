import {
  createStudentInput,
  parseDayFirstDate,
  parseGender,
  sectionKey,
  splitSection,
  type CreateStudentInput,
  type ImportRow,
  type StudentRow,
} from '@school/core';

export interface ImportSection {
  id: string;
  label: string;
  className: string;
  name: string;
}

export interface ImportContext {
  sections: ImportSection[];
  existing: StudentRow[];
  /** Whether the signed-in person may add students to this section. */
  canAdd: (sectionId: string) => boolean;
}

export interface CheckedRow {
  line: number;
  admissionNo: string;
  name: string;
  sectionLabel: string;
  rollNo: number | null;
  gender: string;
  dob: string;
  joinedOn: string;
  guardian: string;
  guardianPhone: string;
  guardianCount: number;
  errors: string[];
}

export interface CheckedImport {
  rows: CheckedRow[];
  /** Ready-to-save input per row (same order), or null where the row has problems. */
  inputs: ((CreateStudentInput & { joinedOn: string }) | null)[];
}

type GuardianDraft = { label: string; name: string; relation: string; phone: string; email: string; isPrimary: boolean };

function guardiansOf(v: ImportRow['values'], errors: string[]): GuardianDraft[] {
  const list: GuardianDraft[] = [];
  const add = (label: string, name = '', relation: string, phone = '', email = '') => {
    if (name) list.push({ label, name, relation, phone, email, isPrimary: false });
    else if (phone || email) errors.push(`${label} is given but there is no name to go with it.`);
  };
  add("Father's phone", v.fatherName, 'Father', v.fatherPhone);
  add("Mother's phone", v.motherName, 'Mother', v.motherPhone);

  if (v.guardianName) {
    add('Guardian', v.guardianName, v.guardianRelation || 'Guardian', v.guardianPhone, v.guardianEmail);
  } else if (v.guardianPhone || v.guardianEmail) {
    // A single "Phone"/"Email" column next to a father's or mother's name belongs to them.
    const first = list[0];
    if (!first) errors.push('A phone number or email is given but no guardian name.');
    else {
      if (v.guardianPhone && !first.phone) first.phone = v.guardianPhone;
      if (v.guardianEmail) first.email = v.guardianEmail;
    }
  }
  if (list.length > 0) (list.find((g) => g.phone) ?? list[0]!).isPrimary = true;
  return list;
}

function nameOf(v: ImportRow['values']): { firstName: string; lastName: string } {
  if (v.firstName || v.lastName) return { firstName: v.firstName ?? '', lastName: v.lastName ?? '' };
  // One "Name" column: the last word is the surname. The full name reads the same either way.
  const words = (v.name ?? '').split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { firstName: words[0] ?? '', lastName: '' };
  return { firstName: words.slice(0, -1).join(' '), lastName: words.at(-1)! };
}

/**
 * Check every row and say what is wrong with each, in words the office can act on. Rows
 * are checked against existing students AND earlier rows of the same file.
 */
export function checkImport(rows: ImportRow[], ctx: ImportContext, today: string): CheckedImport {
  const byKey = new Map<string, ImportSection[]>();
  for (const s of ctx.sections) {
    const k = sectionKey(s.className, s.name);
    byKey.set(k, [...(byKey.get(k) ?? []), s]);
  }
  const takenAdmission = new Map<string, string>();
  for (const s of ctx.existing) takenAdmission.set(s.admissionNo.toLowerCase(), 'another student');
  const takenRoll = new Map<string, string>();
  for (const s of ctx.existing) if (s.status === 'ACTIVE' && s.rollNo != null) takenRoll.set(`${s.sectionId}|${s.rollNo}`, 'another student');

  const out: CheckedImport = { rows: [], inputs: [] };
  for (const { line, values: v } of rows) {
    const errors: string[] = [];
    const admissionNo = (v.admissionNo ?? '').trim();

    // Section: one "7-B" column, or separate class and section columns.
    let section: ImportSection | undefined;
    const sectionText = v.section ?? (v.className && v.sectionName ? `${v.className}-${v.sectionName}` : v.className ?? '');
    if (!sectionText) errors.push('Class and section are missing.');
    else {
      const parts = splitSection(sectionText);
      const matches = parts ? byKey.get(sectionKey(parts.className, parts.sectionName)) ?? [] : [];
      if (matches.length === 0) errors.push(`No section "${sectionText}". Add it under Classes & sections, or write it like 7-B.`);
      else if (matches.length > 1) errors.push(`"${sectionText}" matches more than one section (${matches.map((m) => m.label).join(', ')}).`);
      else if (!ctx.canAdd(matches[0]!.id)) errors.push(`You can't add students to ${matches[0]!.label}.`);
      else section = matches[0];
    }

    let rollNo: number | null = null;
    if (v.rollNo) {
      if (/^\d{1,3}$/.test(v.rollNo) && Number(v.rollNo) >= 1) rollNo = Number(v.rollNo);
      else errors.push(`Roll number "${v.rollNo}" should be a whole number from 1 to 999.`);
    }

    const gender = parseGender(v.gender ?? '');
    if (gender === null) errors.push(`Gender "${v.gender}" is not M, F or O (or Male, Female, Other).`);

    const date = (raw: string | undefined, label: string) => {
      if (!raw) return '';
      const iso = parseDayFirstDate(raw);
      if (!iso) errors.push(`${label} "${raw}" is not a date. Write it day first, like 25/03/2014.`);
      return iso ?? '';
    };
    const dob = date(v.dob, 'Date of birth');
    const joinedOn = date(v.joinedOn, 'Admission date');
    if (dob && dob >= today) errors.push('Date of birth is not in the past.');
    if (joinedOn && joinedOn > today) errors.push('Admission date is in the future.');

    const guardianDrafts = guardiansOf(v, errors);
    if (guardianDrafts.length > 4) errors.push('At most 4 guardians per student.');
    const { firstName, lastName } = nameOf(v);

    const candidate = {
      admissionNo,
      firstName,
      lastName,
      gender: gender ?? '',
      dob,
      sectionId: section?.id ?? 'pending',
      rollNo,
      guardians: guardianDrafts.slice(0, 4).map(({ label: _l, ...g }) => g),
    };
    const parsed = createStudentInput.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const [field, index] = issue.path;
        const where = field === 'guardians' && typeof index === 'number' ? `${guardianDrafts[index]?.name ?? 'Guardian'}: ` : '';
        errors.push(`${where}${issue.message}`);
      }
    }

    if (admissionNo) {
      const key = admissionNo.toLowerCase();
      const clash = takenAdmission.get(key);
      if (clash) errors.push(`Admission number ${admissionNo} is already used by ${clash}.`);
      else takenAdmission.set(key, `line ${line} of this file`);
    }
    if (section && rollNo != null) {
      const key = `${section.id}|${rollNo}`;
      const clash = takenRoll.get(key);
      if (clash) errors.push(`Roll number ${rollNo} in ${section.label} is already taken by ${clash}.`);
      else takenRoll.set(key, `line ${line} of this file`);
    }

    const unique = [...new Set(errors)];
    const primary = guardianDrafts.find((g) => g.isPrimary);
    out.rows.push({
      line,
      admissionNo,
      name: `${firstName} ${lastName}`.trim(),
      sectionLabel: section?.label ?? sectionText,
      rollNo,
      gender: gender ?? '',
      dob,
      joinedOn: joinedOn || today,
      guardian: primary?.name ?? '',
      guardianPhone: primary?.phone ?? '',
      guardianCount: guardianDrafts.length,
      errors: unique,
    });
    out.inputs.push(unique.length === 0 && parsed.success ? { ...parsed.data, joinedOn: joinedOn || today } : null);
  }
  return out;
}
