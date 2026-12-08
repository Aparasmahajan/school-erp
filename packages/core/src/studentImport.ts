import { isIsoDate } from './dates';

/**
 * Bulk import of students from a CSV file or rows pasted from Google Sheets / Excel.
 *
 * Browser-safe (no zod): the web app parses the file and matches columns; the server
 * re-checks every value and decides. Nothing here trusts the file.
 */

/** Most rows one import may send. Larger schools split the file (e.g. one per class). */
export const IMPORT_MAX_ROWS = 1000;

export const IMPORT_FIELDS = [
  { key: 'admissionNo', label: 'Admission number', required: true, aliases: ['admission no', 'adm no', 'admission number', 'admn no', 'sr no', 'scholar no', 'enrolment no', 'enrollment no'] },
  { key: 'name', label: 'Full name', required: false, aliases: ['name', 'student name', 'full name', 'name of student'] },
  { key: 'firstName', label: 'First name', required: false, aliases: ['first name', 'given name'] },
  { key: 'lastName', label: 'Last name', required: false, aliases: ['last name', 'surname', 'family name'] },
  { key: 'section', label: 'Class-section (e.g. 7-B)', required: false, aliases: ['section', 'class section', 'class-section', 'class & section', 'class and section'] },
  { key: 'className', label: 'Class', required: false, aliases: ['class', 'standard', 'std', 'grade'] },
  { key: 'sectionName', label: 'Section letter', required: false, aliases: ['section name', 'section letter', 'div', 'division'] },
  { key: 'rollNo', label: 'Roll number', required: false, aliases: ['roll no', 'roll number', 'roll'] },
  { key: 'gender', label: 'Gender', required: false, aliases: ['gender', 'sex'] },
  { key: 'dob', label: 'Date of birth', required: false, aliases: ['dob', 'date of birth', 'birth date', 'birthday'] },
  { key: 'joinedOn', label: 'Admission date', required: false, aliases: ['admission date', 'date of admission', 'joined on', 'joining date', 'doa'] },
  { key: 'fatherName', label: "Father's name", required: false, aliases: ["father's name", 'father name', 'father'] },
  { key: 'fatherPhone', label: "Father's phone", required: false, aliases: ["father's phone", 'father phone', 'father mobile', "father's mobile", 'father contact'] },
  { key: 'motherName', label: "Mother's name", required: false, aliases: ["mother's name", 'mother name', 'mother'] },
  { key: 'motherPhone', label: "Mother's phone", required: false, aliases: ["mother's phone", 'mother phone', 'mother mobile', "mother's mobile", 'mother contact'] },
  { key: 'guardianName', label: 'Guardian name', required: false, aliases: ['guardian', 'guardian name', 'parent name', 'parent'] },
  { key: 'guardianRelation', label: 'Guardian relation', required: false, aliases: ['relation', 'guardian relation', 'relationship'] },
  { key: 'guardianPhone', label: 'Guardian phone', required: false, aliases: ['phone', 'mobile', 'contact', 'contact no', 'phone no', 'mobile no', 'guardian phone', 'guardian mobile', 'parent phone', 'parent mobile'] },
  { key: 'guardianEmail', label: 'Guardian email', required: false, aliases: ['email', 'e-mail', 'guardian email', 'parent email'] },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]['key'];
export const IMPORT_FIELD_KEYS = IMPORT_FIELDS.map((f) => f.key) as unknown as readonly [ImportField, ...ImportField[]];

/** One data row as sent to the server: its line in the file, and the values by field. */
export interface ImportRow {
  line: number;
  values: Partial<Record<ImportField, string>>;
}

const headerKey = (h: string) =>
  h
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[_.:#*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The field a column heading most likely means, or null to ignore the column. */
export function guessField(header: string): ImportField | null {
  const h = headerKey(header);
  if (!h) return null;
  for (const f of IMPORT_FIELDS) if (headerKey(f.label) === h || f.key.toLowerCase() === h.replace(/ /g, '')) return f.key;
  for (const f of IMPORT_FIELDS) if ((f.aliases as readonly string[]).includes(h)) return f.key;
  return null;
}

/** Field for each column; a field claimed by an earlier column is not given to a later one. */
export function guessMapping(headers: string[]): (ImportField | null)[] {
  const used = new Set<ImportField>();
  return headers.map((h) => {
    const f = guessField(h);
    if (!f || used.has(f)) return null;
    used.add(f);
    return f;
  });
}

/**
 * Parse CSV (comma or semicolon) or TSV (what Google Sheets and Excel put on the clipboard).
 * Handles quoted cells with commas, quotes and line breaks, a BOM, and CRLF. Drops blank rows
 * but keeps each row's 1-based line number in the file so errors point at the right row.
 */
export function parseDelimited(text: string): { rows: string[][]; lines: number[] } {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const delimiter = firstLine.includes('\t') ? '\t' : (firstLine.split(';').length > firstLine.split(',').length ? ';' : ',');

  const rows: string[][] = [];
  const lines: number[] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowStart = 1;

  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) {
      rows.push(row.map((c) => c.trim()));
      lines.push(rowStart);
    }
    row = [];
    cell = '';
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n') line++;
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRow();
      line++;
      rowStart = line;
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) endRow();
  return { rows, lines };
}

/** Turn parsed rows into import rows, using `mapping[i]` for column i. The first row is the header. */
export function toImportRows(parsed: { rows: string[][]; lines: number[] }, mapping: (ImportField | null)[]): ImportRow[] {
  return parsed.rows.slice(1).map((cells, i) => {
    const values: Partial<Record<ImportField, string>> = {};
    mapping.forEach((field, col) => {
      const v = (cells[col] ?? '').trim();
      if (field && v) values[field] = v.slice(0, 200);
    });
    return { line: parsed.lines[i + 1]!, values };
  });
}

const ROMAN: Record<string, string> = {
  i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12',
};

function classKey(name: string): string {
  const k = name
    .toLowerCase()
    .replace(/\b(class|std|standard|grade)\b\.?/g, '')
    .replace(/[\s.\-/]+/g, '');
  return ROMAN[k] ?? k;
}

/** A comparable key for a class + section, so "Class VII", "B" and "7-B" match. */
export function sectionKey(className: string, sectionName: string): string {
  return `${classKey(className)}|${sectionName.toLowerCase().replace(/\s+/g, '')}`;
}

/**
 * Split "7-B", "7 B", "VII/B", "Class 7 - B" or "7B" into class and section, or null.
 * The section is the last part; it may not contain spaces or dashes.
 */
export function splitSection(text: string): { className: string; sectionName: string } | null {
  const t = text.trim();
  const sep = t.match(/^(.*?\S)\s*[-/\s]\s*([A-Za-z0-9]+)$/);
  if (sep) return { className: sep[1]!, sectionName: sep[2]! };
  const joined = t.match(/^(\d+)([A-Za-z]+)$/);
  if (joined) return { className: joined[1]!, sectionName: joined[2]! };
  return null;
}

/**
 * A date as written in an Indian school register: day first. Accepts 2014-03-25, 25/03/2014,
 * 25-03-2014, 25.3.2014. Two-digit years and month-first dates are not guessed at.
 */
export function parseDayFirstDate(text: string): string | null {
  const t = text.trim();
  if (isIsoDate(t)) return t;
  const m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}

/** 'M' | 'F' | 'O', '' for blank, or null when the value isn't recognised. */
export function parseGender(text: string): 'M' | 'F' | 'O' | '' | null {
  const t = text.trim().toLowerCase();
  if (!t) return '';
  if (['m', 'male', 'boy', 'b'].includes(t)) return 'M';
  if (['f', 'female', 'girl', 'g'].includes(t)) return 'F';
  if (['o', 'other', 'others'].includes(t)) return 'O';
  return null;
}

/** A starting file for the office, with every column the import understands. */
export const IMPORT_TEMPLATE_CSV = [
  'Admission number,First name,Last name,Class-section (e.g. 7-B),Roll number,Gender,Date of birth,Admission date,Father\'s name,Father\'s phone,Mother\'s name,Mother\'s phone,Guardian email',
  '2026/101,Aarav,Sharma,7-B,1,M,25/03/2014,01/04/2026,Rakesh Sharma,+91 98290 41962,Pooja Sharma,,',
].join('\r\n') + '\r\n';
