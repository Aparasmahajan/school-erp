import { Hono } from 'hono';
import {
  addDays,
  attendanceStats,
  dueTotals,
  emptyStats,
  leaveDays,
  paymentModeLabel,
  studentDues,
  todayIn,
  type MarkStatus,
  type StudentRow,
  type Target,
} from '@school/core';
import { getSettings, guard, sectionLabels, type AppEnv, type Deps } from '../context';

const studentTarget = (s: Pick<StudentRow, 'id' | 'sectionId'>): Target => ({ kind: 'student', studentId: s.id, sectionId: s.sectionId });

/** School days of attendance shown on a parent's home screen. */
const RECENT_DAYS = 15;

/**
 * A parent's home: their own children only, from the guardian rows linked to this login
 * (never from anything in the request). Each part is checked separately against the
 * school's matrix, so a school that turns off, say, fees for parents hides just that part.
 */
export function familyRoutes({ store, config }: Deps) {
  const r = new Hono<AppEnv>();

  r.get('/', async (c) => {
    const g = guard(c);
    const [settings, students, sections, classes, users, records, leave, heads, items, concessions, receipts] = await Promise.all([
      getSettings(store, config),
      store.all('students'),
      store.all('sections'),
      store.all('classes'),
      store.all('users'),
      store.all('attendance'),
      store.all('leave_requests'),
      store.all('fee_heads'),
      store.all('fee_items'),
      store.all('fee_concessions'),
      store.all('fee_receipts'),
    ]);
    const today = todayIn(settings.timezone);
    const labels = sectionLabels(sections, classes);
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    const sectionOf = new Map(sections.map((s) => [s.id, s]));
    const fees = { heads, items, concessions, receipts };
    const mine = new Set(g.actor.children);

    const children = students
      .filter((s) => mine.has(s.id) && g.can('students.view', studentTarget(s)))
      .sort((a, b) => Number(b.status === 'ACTIVE') - Number(a.status === 'ACTIVE') || a.firstName.localeCompare(b.firstName))
      .map((s) => {
        const t = studentTarget(s);
        const section = sectionOf.get(s.sectionId);

        let attendance = null;
        if (g.can('attendance.view', t)) {
          const marked = records
            .filter((x) => x.date <= today && x.marks && x.marks[s.id] !== undefined)
            .sort((a, b) => b.date.localeCompare(a.date));
          attendance = {
            year: attendanceStats(marked, settings.academicYearStart).get(s.id) ?? emptyStats(),
            today: (marked[0]?.date === today ? marked[0].marks![s.id] : null) as MarkStatus | null,
            recent: marked.slice(0, RECENT_DAYS).map((x) => ({ date: x.date, mark: x.marks![s.id]! })),
          };
        }

        let feeView = null;
        if (g.can('fees.view', t)) {
          const dues = studentDues({ id: s.id, classId: section?.classId ?? '' }, fees, today);
          feeView = {
            totals: dueTotals(dues),
            due: dues
              .filter((d) => d.outstanding > 0)
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
              .map((d) => ({ itemId: d.itemId, label: d.headName && !d.label.startsWith(d.headName) ? `${d.headName} · ${d.label}` : d.label, dueDate: d.dueDate, outstanding: d.outstanding, status: d.status })),
            receipts: receipts
              .filter((rc) => rc.studentId === s.id)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .slice(0, 5)
              .map((rc) => ({ id: rc.id, receiptNo: rc.receiptNo, date: rc.date, amount: rc.amount ?? 0, modeLabel: paymentModeLabel(rc.mode), cancelled: !!rc.cancelledAt })),
          };
        }

        let leaveView = null;
        if (g.can('leave.student', t)) {
          leaveView = {
            canRequest: s.status === 'ACTIVE',
            items: leave
              .filter((l) => l.kind === 'STUDENT' && l.studentId === s.id && (l.toDate >= addDays(today, -30) || l.status === 'PENDING'))
              .sort((a, b) => b.fromDate.localeCompare(a.fromDate))
              .slice(0, 5)
              .map((l) => ({ id: l.id, status: l.status, fromDate: l.fromDate, toDate: l.toDate, days: leaveDays(l.fromDate, l.toDate), reason: l.reason, decisionNote: l.decisionNote })),
          };
        }

        return {
          id: s.id,
          name: `${s.firstName} ${s.lastName}`.trim(),
          firstName: s.firstName,
          admissionNo: s.admissionNo,
          sectionLabel: labels.get(s.sectionId) ?? '',
          rollNo: s.rollNo,
          status: s.status,
          classTeacherName: section?.classTeacherId ? nameOf.get(section.classTeacherId) ?? '' : '',
          attendance,
          fees: feeView,
          leave: leaveView,
        };
      });

    return c.json({ today, children });
  });

  return r;
}
