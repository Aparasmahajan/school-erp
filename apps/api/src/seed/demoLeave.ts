import { addDays, newId, type LeaveRow, type SectionRow, type StudentRow } from '@school/core';
import type { Store } from '../store';

/**
 * A few leave requests for the demo: a 7-B student on approved leave today (so the register
 * pre-fills "Leave"), one waiting for the class teacher, and staff leave in each state.
 */
export async function seedDemoLeave(d: {
  store: Store;
  today: string;
  students: StudentRow[];
  section7B: SectionRow;
  userId: (email: string) => string;
}): Promise<void> {
  const { today } = d;
  const now = new Date().toISOString();
  const kids = d.students.filter((s) => s.sectionId === d.section7B.id).sort((a, b) => (a.rollNo ?? 0) - (b.rollNo ?? 0));
  const principal = d.userId('principal@demo.school');
  const teacher = d.userId('teacher@demo.school');
  const office = d.userId('office@demo.school');
  const base = { userId: '', studentId: '', type: '', decidedBy: '', decidedAt: '', decisionNote: '', requestedAt: now };

  const rows: LeaveRow[] = [
    { ...base, id: newId('lv'), kind: 'STUDENT', studentId: kids[4]!.id, fromDate: addDays(today, -1), toDate: addDays(today, 2), reason: 'Fever; doctor advised rest (note from mother)', status: 'APPROVED', requestedBy: teacher, decidedBy: teacher, decidedAt: now },
    { ...base, id: newId('lv'), kind: 'STUDENT', studentId: kids[9]!.id, fromDate: addDays(today, 3), toDate: addDays(today, 5), reason: "Cousin's wedding in Udaipur (letter handed in at the office)", status: 'PENDING', requestedBy: office },
    { ...base, id: newId('lv'), kind: 'STAFF', userId: d.userId('arun@demo.school'), fromDate: today, toDate: today, type: 'CASUAL', reason: 'Bank and property registration work', status: 'APPROVED', requestedBy: d.userId('arun@demo.school'), decidedBy: principal, decidedAt: now },
    { ...base, id: newId('lv'), kind: 'STAFF', userId: teacher, fromDate: addDays(today, 7), toDate: addDays(today, 8), type: 'SICK', reason: 'Minor surgery scheduled; will share the medical certificate', status: 'PENDING', requestedBy: teacher },
    { ...base, id: newId('lv'), kind: 'STAFF', userId: d.userId('imran@demo.school'), fromDate: addDays(today, -9), toDate: addDays(today, -8), type: 'CASUAL', reason: 'Personal work', status: 'REJECTED', requestedBy: d.userId('imran@demo.school'), decidedBy: principal, decidedAt: now, decisionNote: 'Unit tests that week; please pick other dates.' },
  ];
  await d.store.insert('leave_requests', rows);
}
