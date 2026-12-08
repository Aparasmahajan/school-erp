import { describe, expect, it } from 'vitest';
import { DEFAULT_GRADING, examResult, gradeFor, gradingFromRows, markProblem, type ExamPaperRow, type MarksRow } from '../src';

const paper = (id: string, subject: string, maxMarks: number, sortOrder = 0): ExamPaperRow => ({ id, examId: 'e1', classId: 'c7', subject, maxMarks, date: '', sortOrder });
const sheet = (paperId: string, marks: MarksRow['marks']): MarksRow => ({
  id: `m_${paperId}`, examId: 'e1', paperId, sectionId: 's7b', marks, enteredBy: '', enteredAt: '', updatedBy: '', updatedAt: '',
});

describe('grades', () => {
  it('follow the CBSE bands, inclusive at the bottom of each', () => {
    const g = (p: number) => gradeFor(p, DEFAULT_GRADING.bands);
    expect([g(100), g(91), g(90.9), g(81), g(33), g(32.9), g(0)]).toEqual(['A1', 'A1', 'A2', 'A2', 'D', 'E', 'E']);
  });

  it('fall back to the default when the stored bands are not usable', () => {
    expect(gradingFromRows([{ id: 'exams.gradeBands', value: 'not json' }])).toEqual(DEFAULT_GRADING);
    const custom = gradingFromRows([
      { id: 'exams.gradeBands', value: JSON.stringify([{ min: 0, grade: 'C' }, { min: 75, grade: 'A' }]) },
      { id: 'exams.passPercent', value: '40' },
    ]);
    expect(custom).toEqual({ bands: [{ min: 75, grade: 'A' }, { min: 0, grade: 'C' }], passPercent: 40 });
  });
});

describe('marks', () => {
  it('are 0 to the maximum, in whole or half marks', () => {
    expect(markProblem(20, 20)).toBeNull();
    expect(markProblem(12.5, 20)).toBeNull();
    expect(markProblem('AB', 20)).toBeNull();
    expect(markProblem(21, 20)).toMatch(/between 0 and 20/);
    expect(markProblem(-1, 20)).toMatch(/between/);
    expect(markProblem(12.25, 20)).toMatch(/half/);
  });
});

describe('a result', () => {
  const papers = [paper('p_en', 'English', 80, 0), paper('p_ma', 'Mathematics', 80, 1), paper('p_hi', 'Hindi', 80, 2)];

  it('adds up, grades the whole and passes when every subject passes', () => {
    const r = examResult('kid', 's7b', papers, [sheet('p_en', { kid: 72 }), sheet('p_ma', { kid: 60.5 }), sheet('p_hi', { kid: 40 })], DEFAULT_GRADING);
    expect(r.obtained).toBe(172.5);
    expect(r.max).toBe(240);
    expect(r.percent).toBe(71.9);
    expect(r.grade).toBe('B1');
    expect(r.subjects.map((s) => s.grade)).toEqual(['A2', 'B1', 'C2']);
    expect(r.result).toBe('PASS');
  });

  it('counts an absence as 0 (and so not passed) and leaves an exemption out', () => {
    const r = examResult('kid', 's7b', papers, [sheet('p_en', { kid: 'AB' }), sheet('p_ma', { kid: 'EX' }), sheet('p_hi', { kid: 60 })], DEFAULT_GRADING);
    expect(r.max).toBe(160);
    expect(r.obtained).toBe(60);
    expect(r.failed).toEqual(['English']);
    expect(r.result).toBe('NEEDS_IMPROVEMENT');
  });

  it('has no overall result while a mark is missing', () => {
    const r = examResult('kid', 's7b', papers, [sheet('p_en', { kid: 70 })], DEFAULT_GRADING);
    expect(r.missing).toBe(2);
    expect(r.result).toBeNull();
    expect(r.percent).toBe(87.5); // over what is entered so far
  });

  it('only reads marks from the student’s own section', () => {
    const r = examResult('kid', 's7a', papers, [sheet('p_en', { kid: 70 })], DEFAULT_GRADING);
    expect(r.missing).toBe(3);
  });
});
