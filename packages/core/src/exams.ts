import type { ExamPaperRow, MarkValue, MarksRow } from './tables';

/**
 * Exams: marks become a percentage, the percentage a grade from the school's bands. Results
 * are always worked out from the stored marks (never stored themselves), like fee dues.
 */

export interface GradeBand {
  /** Lowest percentage (inclusive) that earns this grade. */
  min: number;
  grade: string;
}

export interface Grading {
  /** Highest band first. The last band should start at 0. */
  bands: GradeBand[];
  /** A subject below this percentage is not passed. */
  passPercent: number;
}

/** CBSE's eight-point scale (classes 6 to 10) and its 33% pass mark. */
export const DEFAULT_GRADING: Grading = {
  bands: [
    { min: 91, grade: 'A1' },
    { min: 81, grade: 'A2' },
    { min: 71, grade: 'B1' },
    { min: 61, grade: 'B2' },
    { min: 51, grade: 'C1' },
    { min: 41, grade: 'C2' },
    { min: 33, grade: 'D' },
    { min: 0, grade: 'E' },
  ],
  passPercent: 33,
};

/** Settings rows that hold the grading (written by whoever manages exams). */
export const GRADE_BANDS_KEY = 'exams.gradeBands';
export const PASS_PERCENT_KEY = 'exams.passPercent';

export function gradingFromRows(rows: { id: string; value: string }[]): Grading {
  const map = new Map(rows.map((r) => [r.id, r.value]));
  let bands = DEFAULT_GRADING.bands;
  try {
    const parsed = JSON.parse(map.get(GRADE_BANDS_KEY) ?? 'null') as unknown;
    if (Array.isArray(parsed) && parsed.length && parsed.every((b) => b && typeof b.min === 'number' && typeof b.grade === 'string')) {
      bands = sortBands(parsed as GradeBand[]);
    }
  } catch {
    /* a hand-edited cell that isn't JSON: keep the default */
  }
  const pass = Number(map.get(PASS_PERCENT_KEY));
  return { bands, passPercent: map.has(PASS_PERCENT_KEY) && Number.isFinite(pass) && pass >= 0 && pass <= 100 ? pass : DEFAULT_GRADING.passPercent };
}

export function sortBands(bands: GradeBand[]): GradeBand[] {
  return [...bands].sort((a, b) => b.min - a.min);
}

/** The grade for a percentage; '' when no band reaches down that far. */
export function gradeFor(percent: number, bands: GradeBand[]): string {
  return sortBands(bands).find((b) => percent >= b.min)?.grade ?? '';
}

/** 45.25 → 45.3; percentages and totals are shown to one decimal place. */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function isMarkValue(v: unknown): v is MarkValue {
  return v === 'AB' || v === 'EX' || (typeof v === 'number' && Number.isFinite(v));
}

/** "Half marks are fine": 0 to max in steps of 0.5. */
export function markProblem(v: MarkValue, maxMarks: number): string | null {
  if (v === 'AB' || v === 'EX') return null;
  if (v < 0 || v > maxMarks) return `Marks must be between 0 and ${maxMarks}.`;
  if (Math.round(v * 2) !== v * 2) return 'Use whole or half marks.';
  return null;
}

export interface SubjectResult {
  paperId: string;
  subject: string;
  maxMarks: number;
  /** null: not entered yet. */
  mark: MarkValue | null;
  percent: number | null;
  grade: string;
  passed: boolean | null;
}

export interface ExamResult {
  subjects: SubjectResult[];
  /** Marks obtained and the maximum, over papers that count (entered, not EX). */
  obtained: number;
  max: number;
  percent: number | null;
  grade: string;
  /** Papers with no mark yet. */
  missing: number;
  /** Subjects below the pass mark (absent counts as 0). */
  failed: string[];
  /** PASS when every paper is entered and passed; null while marks are missing. */
  result: 'PASS' | 'NEEDS_IMPROVEMENT' | null;
}

/** One student's result in one exam, from the papers of their class and the stored marks. */
export function examResult(studentId: string, sectionId: string, papers: ExamPaperRow[], marks: MarksRow[], grading: Grading): ExamResult {
  const subjects: SubjectResult[] = [...papers]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.subject.localeCompare(b.subject))
    .map((p) => {
      const max = p.maxMarks ?? 0;
      const row = marks.find((m) => m.paperId === p.id && m.sectionId === sectionId);
      const mark = row?.marks?.[studentId] ?? null;
      if (mark === null || mark === 'EX' || max <= 0) {
        return { paperId: p.id, subject: p.subject, maxMarks: max, mark, percent: null, grade: '', passed: null };
      }
      const got = mark === 'AB' ? 0 : mark;
      const percent = round1((got / max) * 100);
      return { paperId: p.id, subject: p.subject, maxMarks: max, mark, percent, grade: gradeFor(percent, grading.bands), passed: percent >= grading.passPercent };
    });

  const counted = subjects.filter((s) => s.percent !== null);
  const obtained = counted.reduce((sum, s) => sum + (s.mark === 'AB' ? 0 : (s.mark as number)), 0);
  const max = counted.reduce((sum, s) => sum + s.maxMarks, 0);
  const percent = max > 0 ? round1((obtained / max) * 100) : null;
  const missing = subjects.filter((s) => s.mark === null).length;
  const failed = subjects.filter((s) => s.passed === false).map((s) => s.subject);
  return {
    subjects,
    obtained: round1(obtained),
    max,
    percent,
    grade: percent === null ? '' : gradeFor(percent, grading.bands),
    missing,
    failed,
    result: missing > 0 || percent === null ? null : failed.length ? 'NEEDS_IMPROVEMENT' : 'PASS',
  };
}

/** How many marks are entered on a sheet, out of how many students. */
export function sheetProgress(studentIds: string[], row: Pick<MarksRow, 'marks'> | undefined): { entered: number; total: number } {
  const marks = row?.marks ?? {};
  return { entered: studentIds.filter((id) => marks[id] !== undefined).length, total: studentIds.length };
}
