import type { ExamResult, Grading, MarkValue } from '@school/core/browser';

export type ExamStatus = 'DRAFT' | 'PUBLISHED';

export interface ExamListItem {
  id: string;
  name: string;
  academicYear: string;
  startDate: string;
  endDate: string;
  status: ExamStatus;
  publishedAt: string;
  classes: { id: string; name: string }[];
}

export interface ExamList {
  exams: ExamListItem[];
  canManage: boolean;
  canPublish: boolean;
  isStaff: boolean;
}

export interface ExamDetail {
  exam: { id: string; name: string; academicYear: string; startDate: string; endDate: string; status: ExamStatus; publishedAt: string; classIds: string[] };
  classes: {
    id: string;
    name: string;
    papers: { id: string; subject: string; maxMarks: number; date: string }[];
    sections: { id: string; label: string; canView: boolean; papers: { paperId: string; entered: number; total: number; canEdit: boolean; canView: boolean }[] }[];
  }[];
  hasMarks: boolean;
  canManage: boolean;
  canPublish: boolean;
}

export interface MarksSheet {
  exam: { id: string; name: string; status: ExamStatus };
  paper: { id: string; subject: string; maxMarks: number; date: string };
  section: { id: string; label: string };
  roster: { id: string; name: string; rollNo: number | null; admissionNo: string; left: boolean }[];
  marks: Record<string, MarkValue>;
  savedBy: string;
  savedAt: string;
  canEdit: boolean;
  canView: boolean;
  locked: boolean;
}

export interface SectionResults {
  exam: { id: string; name: string; status: ExamStatus };
  section: { id: string; label: string };
  papers: { id: string; subject: string; maxMarks: number }[];
  rows: { id: string; name: string; rollNo: number | null; result: ExamResult }[];
  summary: { students: number; complete: number; passed: number; average: number | null; highest: number | null };
  grading: Grading;
}

export interface StudentResults {
  student: { id: string; name: string; admissionNo: string; rollNo: number | null; dob: string; sectionLabel: string };
  school: { name: string };
  year: string;
  years: string[];
  grading: Grading;
  exams: { id: string; name: string; startDate: string; endDate: string; status: ExamStatus; publishedAt: string; result: ExamResult }[];
}

/** "AB", "EX", "45.5" or "–" for a mark not entered. */
export function markText(v: MarkValue | null | undefined): string {
  if (v === null || v === undefined) return '–';
  return typeof v === 'number' ? String(v) : v;
}

export const RESULT_LABEL = { PASS: 'Passed', NEEDS_IMPROVEMENT: 'Needs improvement' } as const;
