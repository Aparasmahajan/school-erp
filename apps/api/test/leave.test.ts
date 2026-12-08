import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, safeDetail } from '@school/core';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let principal: string;
let teacher: string;
let office: string;
let accounts: string;
let today: string;

beforeAll(async () => {
  t = await setup();
  [principal, teacher, office, accounts] = await Promise.all([
    t.login('principal@demo.school'),
    t.login('teacher@demo.school'),
    t.login('office@demo.school'),
    t.login('accounts@demo.school'),
  ]);
  today = (await t.call(principal, 'GET', '/api/leave')).body.today;
});

/** The next Monday after today, so ranges never start on a Sunday. */
const monday = (weeksAhead = 1) => {
  let d = addDays(today, 1);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  return addDays(d, 7 * (weeksAhead - 1));
};

async function studentIn(label: string, index = 0) {
  const sec = await t.sectionId(principal, label);
  return (await t.store.all('students')).filter((s) => s.sectionId === sec && s.status === 'ACTIVE').sort((a, b) => (a.rollNo ?? 0) - (b.rollNo ?? 0))[index]!;
}

const applyStaff = (token: string, from: string, to = from, extra: Record<string, unknown> = {}) =>
  t.call(token, 'POST', '/api/leave/staff', { fromDate: from, toDate: to, type: 'CASUAL', reason: 'Family function', ...extra });
const recordStudent = (token: string, studentId: string, from: string, to = from) =>
  t.call(token, 'POST', '/api/leave/students', { studentId, fromDate: from, toDate: to, reason: 'Note from parent' });

describe('staff leave', () => {
  it('is for the signed-in person only, waits for approval, and nobody approves their own', async () => {
    const res = await applyStaff(accounts, monday(3));
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING');
    expect((await applyStaff(accounts, monday(4), monday(4), { userId: 'usr_principal' })).status).toBe(400);

    const own = await applyStaff(principal, monday(3));
    expect((await t.call(principal, 'POST', `/api/leave/${own.body.id}/decide`, { decision: 'APPROVED' })).status).toBe(403);

    // The accountant can't see or decide anyone else's leave.
    expect((await t.call(accounts, 'POST', `/api/leave/${own.body.id}/decide`, { decision: 'APPROVED' })).status).toBe(404);
    const list = (await t.call(accounts, 'GET', '/api/leave')).body;
    expect(list.mine.some((l: { id: string }) => l.id === res.body.id)).toBe(true);
    expect(list.staff).toEqual([]);
    expect(list.waiting).toEqual([]);

    const waiting = (await t.call(principal, 'GET', '/api/leave')).body.waiting.map((l: { id: string }) => l.id);
    expect(waiting).toContain(res.body.id);
    expect(waiting).not.toContain(own.body.id);
  });

  it('refuses overlapping requests, reversed dates and long-past dates', async () => {
    expect((await applyStaff(office, monday(5), addDays(monday(5), 2))).status).toBe(201);
    expect((await applyStaff(office, addDays(monday(5), 1))).status).toBe(409);
    expect((await applyStaff(office, monday(6), addDays(monday(6), -1))).status).toBe(400);
    expect((await applyStaff(office, addDays(today, -40))).status).toBe(400);
  });

  it('rejecting needs a reason; a decided request cannot be decided again', async () => {
    const req = await applyStaff(office, monday(7));
    expect((await t.call(principal, 'POST', `/api/leave/${req.body.id}/decide`, { decision: 'REJECTED' })).status).toBe(400);
    expect((await t.call(principal, 'POST', `/api/leave/${req.body.id}/decide`, { decision: 'REJECTED', note: 'Exams that week' })).status).toBe(200);
    expect((await t.call(principal, 'POST', `/api/leave/${req.body.id}/decide`, { decision: 'APPROVED' })).status).toBe(409);
    const mine = (await t.call(office, 'GET', '/api/leave')).body.mine.find((l: { id: string }) => l.id === req.body.id);
    expect(mine).toMatchObject({ status: 'REJECTED', decisionNote: 'Exams that week', decidedBy: 'Anita Kapoor' });
  });

  it('approved leave shows on staff attendance and can be withdrawn only before it starts', async () => {
    const req = await applyStaff(office, monday(8));
    await t.call(principal, 'POST', `/api/leave/${req.body.id}/decide`, { decision: 'APPROVED' });
    const day = await t.call(principal, 'GET', `/api/staff-attendance?date=${monday(8)}`);
    expect(day.body.staff.find((s: { name: string }) => s.name === 'Sunita Rao').leave).toBe('Casual leave');
    expect((await t.call(office, 'POST', `/api/leave/${req.body.id}/cancel`, {})).status).toBe(200);
    expect((await t.call(office, 'POST', `/api/leave/${req.body.id}/cancel`, {})).status).toBe(409);

    // Arun's approved leave in the demo started today: it stays on record.
    const arun = (await t.call(principal, 'GET', '/api/leave')).body.staff.find((l: { name: string; status: string }) => l.name === 'Arun Thomas' && l.status === 'APPROVED');
    expect(arun.canCancel).toBe(false);
    expect((await t.call(principal, 'POST', `/api/leave/${arun.id}/cancel`, {})).status).toBe(403);
  });
});

describe('student leave', () => {
  it("a class teacher's record for their own class is approved at once; other classes are out of reach", async () => {
    const own = await studentIn('7-B', 1);
    const res = await recordStudent(teacher, own.id, monday(2));
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('APPROVED');
    const other = await studentIn('8-A', 1);
    expect((await recordStudent(teacher, other.id, monday(2))).status).toBe(404);
    expect((await recordStudent(accounts, own.id, monday(9))).status).toBe(404);
  });

  it('the office records it as waiting; only the class teacher or principal approves', async () => {
    const kid = await studentIn('7-B', 2);
    const res = await recordStudent(office, kid.id, monday(2));
    expect(res.body.status).toBe('PENDING');
    expect((await t.call(office, 'POST', `/api/leave/${res.body.id}/decide`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await t.call(teacher, 'GET', '/api/leave')).body.waiting.map((l: { id: string }) => l.id)).toContain(res.body.id);
    expect((await t.call(teacher, 'POST', `/api/leave/${res.body.id}/decide`, { decision: 'APPROVED' })).status).toBe(200);
  });

  it('approved leave reaches the register; waiting leave is only flagged; reasons are not shown there', async () => {
    const sec = await t.sectionId(teacher, '7-B');
    const view = await t.call(teacher, 'GET', `/api/attendance?sectionId=${sec}&date=${today}`);
    const flagged = view.body.roster.filter((s: { leave: string | null }) => s.leave);
    expect(flagged.map((s: { leave: string }) => s.leave)).toContain('APPROVED');
    expect(JSON.stringify(view.body)).not.toMatch(/Fever/);

    const kid = await studentIn('7-B', 6);
    const pending = await recordStudent(office, kid.id, today);
    expect(pending.body.status).toBe('PENDING');
    const again = await t.call(teacher, 'GET', `/api/attendance?sectionId=${sec}&date=${today}`);
    expect(again.body.roster.find((s: { id: string }) => s.id === kid.id).leave).toBe('PENDING');
  });

  it('audit rows leave the school without names or reasons', async () => {
    const rows = (await t.store.all('audit')).filter((a) => a.action.startsWith('leave.'));
    expect(rows.length).toBeGreaterThan(0);
    for (const a of rows) expect(JSON.stringify(safeDetail(a.before, a.after))).not.toMatch(/Exams|parent|Family/);
  });
});
