import { academicYearLabel, addDays, newId, type ClassRow, type ExamPaperRow, type ExamRow, type MarkValue, type MarksRow, type SectionRow, type StudentRow } from '@school/core';
import type { Store } from '../store';

const SUBJECTS = ['English', 'Hindi', 'Mathematics', 'Science', 'Social Science'];

/**
 * Two exams for the demo: Unit test 1 (marked and published, so parents see results) and
 * the Half-yearly (a draft: 7-B has every subject but Mathematics, which is Pradeep's to
 * enter; 8-A Science is half done).
 */
export async function seedDemoExams(d: {
  store: Store;
  random: () => number;
  today: string;
  academicYearStart: string;
  classes: ClassRow[];
  sections: (SectionRow & { label: string })[];
  students: StudentRow[];
  userId: (email: string) => string;
}): Promise<void> {
  const now = new Date().toISOString();
  const principal = d.userId('principal@demo.school');
  const office = d.userId('office@demo.school');
  // Each child's usual level, so their marks agree from one subject and exam to the next.
  const level = new Map(d.students.map((s) => [s.id, 0.4 + d.random() * 0.55]));

  const exam = (name: string, start: number, end: number, status: ExamRow['status']): ExamRow => ({
    id: newId('exm'),
    name,
    academicYear: academicYearLabel(addDays(d.today, start), d.academicYearStart),
    classIds: d.classes.map((c) => c.id),
    startDate: addDays(d.today, start),
    endDate: addDays(d.today, end),
    status,
    publishedAt: status === 'PUBLISHED' ? now : '',
    publishedBy: status === 'PUBLISHED' ? principal : '',
    createdBy: office,
    createdAt: now,
    updatedAt: now,
  });
  const ut1 = exam('Unit test 1', -78, -74, 'PUBLISHED');
  const hy = exam('Half-yearly', -12, -3, 'DRAFT');

  const papers: ExamPaperRow[] = [];
  for (const [e, max] of [[ut1, 20], [hy, 80]] as const) {
    for (const cls of d.classes) {
      SUBJECTS.forEach((subject, i) => {
        papers.push({ id: newId('ppr'), examId: e.id, classId: cls.id, subject, maxMarks: max, date: addDays(e.startDate, i), sortOrder: i });
      });
    }
  }

  const sheet = (paper: ExamPaperRow, section: SectionRow, share = 1): MarksRow => {
    const marks: Record<string, MarkValue> = {};
    const kids = d.students.filter((s) => s.sectionId === section.id && s.status === 'ACTIVE');
    for (const kid of kids.slice(0, Math.round(kids.length * share))) {
      if (d.random() < 0.015) {
        marks[kid.id] = 'AB';
        continue;
      }
      const max = paper.maxMarks ?? 0;
      const got = Math.min(1, Math.max(0.1, level.get(kid.id)! + (d.random() - 0.5) * 0.25)) * max;
      marks[kid.id] = Math.round(got * 2) / 2;
    }
    return { id: newId('mrk'), examId: paper.examId, paperId: paper.id, sectionId: section.id, marks, enteredBy: office, enteredAt: now, updatedBy: '', updatedAt: '' };
  };

  const marks: MarksRow[] = [];
  for (const section of d.sections) {
    for (const paper of papers.filter((p) => p.classId === section.classId)) {
      if (paper.examId === ut1.id) marks.push(sheet(paper, section));
      else if (section.label === '7-B' && paper.subject !== 'Mathematics') marks.push(sheet(paper, section));
      else if (section.label === '8-A' && paper.subject === 'Science') marks.push(sheet(paper, section, 0.5));
    }
  }

  await d.store.insert('exams', [ut1, hy]);
  await d.store.insert('exam_papers', papers);
  await d.store.insert('marks', marks);
}
