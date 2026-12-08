import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, safeDetail } from '@school/core';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let principal: string;
let teacher: string;
let office: string;
let parent: string;
let today: string;

beforeAll(async () => {
  t = await setup();
  [principal, teacher, office, parent] = await Promise.all([
    t.login('principal@demo.school'),
    t.login('teacher@demo.school'),
    t.login('office@demo.school'),
    t.login('parent@demo.school'),
  ]);
  today = (await t.call(principal, 'GET', '/api/leave')).body.today;
});

async function studentIn(label: string, roll: number) {
  const sec = await t.sectionId(principal, label);
  return (await t.store.all('students')).find((s) => s.sectionId === sec && s.rollNo === roll)!;
}
const guardianOf = async (studentId: string) => (await t.store.all('guardians')).find((g) => g.studentId === studentId)!;
const userByEmail = async (email: string) => (await t.store.all('users')).find((u) => u.email === email);
const giveLogin = (token: string, guardianId: string, email: string, extra: Record<string, unknown> = {}) =>
  t.call(token, 'POST', `/api/guardians/${guardianId}/login`, { email, ...extra });

/** Monday at least a week out, so leave ranges never start on a Sunday. */
const monday = () => {
  let d = addDays(today, 7);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
  return d;
};

describe('a parent sees only their own children', () => {
  it('family home lists both children with attendance, fees and leave', async () => {
    const res = await t.call(parent, 'GET', '/api/family');
    expect(res.status).toBe(200);
    const labels = res.body.children.map((c: { sectionLabel: string }) => c.sectionLabel).sort();
    expect(labels).toEqual(['6-A', '7-B']);
    const elder = res.body.children.find((c: { sectionLabel: string }) => c.sectionLabel === '7-B');
    expect(elder.attendance.recent.length).toBeGreaterThan(0);
    expect(elder.fees.totals).toBeDefined();
    expect(elder.leave.items.some((l: { status: string }) => l.status === 'APPROVED')).toBe(true);
    expect(elder.classTeacherName).toBe('Meera Iyer');

    const me = await t.call(parent, 'GET', '/api/me');
    expect(me.body.roles).toEqual(['PARENT']);
    expect(me.body.children).toBe(2);
  });

  it("students, fees and leave stop at the parent's own children", async () => {
    const mine = await studentIn('7-B', 5);
    const classmate = await studentIn('7-B', 6);

    const list = await t.call(parent, 'GET', '/api/students');
    expect(list.body.students.map((s: { id: string }) => s.id)).toContain(mine.id);
    expect(list.body.total).toBe(2);

    expect((await t.call(parent, 'GET', `/api/students/${mine.id}`)).status).toBe(200);
    expect((await t.call(parent, 'GET', `/api/students/${classmate.id}`)).status).toBe(404);
    expect((await t.call(parent, 'GET', `/api/fees/students/${mine.id}`)).status).toBe(200);
    expect((await t.call(parent, 'GET', `/api/fees/students/${classmate.id}`)).status).toBe(404);

    // A classmate's receipt is as good as missing.
    const theirs = (await t.store.all('fee_receipts')).find((r) => r.studentId === classmate.id);
    if (theirs) expect((await t.call(parent, 'GET', `/api/fees/receipts/${theirs.id}`)).status).toBe(404);

    // The class register and the overdue list are not theirs to open.
    const sec = await t.sectionId(principal, '7-B');
    expect((await t.call(parent, 'GET', `/api/attendance?sectionId=${sec}`)).status).toBe(404);
    const overdue = await t.call(parent, 'GET', '/api/fees/overdue');
    for (const row of overdue.body.students ?? []) expect([mine.id, (await studentIn('6-A', 2)).id]).toContain(row.studentId);

    // Leave: their child's requests only, asked for and not approved by the parent.
    const leave = await t.call(parent, 'GET', '/api/leave');
    for (const l of leave.body.students) expect(l.sectionLabel === '7-B' || l.sectionLabel === '6-A').toBe(true);
    expect(leave.body.students.every((l: { name: string }) => l.name.endsWith(mine.lastName))).toBe(true);
    const asked = await t.call(parent, 'POST', '/api/leave/students', { studentId: mine.id, fromDate: monday(), toDate: monday(), reason: 'Dentist' });
    expect(asked.status).toBe(201);
    expect(asked.body.status).toBe('PENDING');
    expect((await t.call(parent, 'POST', `/api/leave/${asked.body.id}/decide`, { decision: 'APPROVED' })).status).toBe(403);
    expect((await t.call(parent, 'POST', '/api/leave/students', { studentId: classmate.id, fromDate: monday(), toDate: monday(), reason: 'x' })).status).toBe(404);
  });

  it("can't give logins or see who has one", async () => {
    const mine = await studentIn('7-B', 5);
    const detail = await t.call(parent, 'GET', `/api/students/${mine.id}`);
    expect(detail.body.student.canManageLogins).toBe(false);
    expect(detail.body.student.parentLogins).toEqual([]);
    const gd = await guardianOf(mine.id);
    expect((await giveLogin(parent, gd.id, 'someone@example.com')).status).toBe(403);
  });
});

describe('giving and removing parent logins', () => {
  it('the office gives a guardian a login; the parent sets a password and sees the child', async () => {
    const kid = await studentIn('8-A', 4);
    const gd = await guardianOf(kid.id);
    const res = await giveLogin(office, gd.id, 'New.Parent@Example.com');
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('INVITED');
    expect(res.body.email).toBe('new.parent@example.com');
    const user = (await userByEmail('new.parent@example.com'))!;
    expect(user.status).toBe('INVITED');
    expect((await guardianOf(kid.id)).userId).toBe(user.id);

    // Asking again gives a fresh link for the same login, not a second account.
    const again = await giveLogin(office, gd.id, 'new.parent@example.com');
    expect(again.status).toBe(200);
    expect(again.body.inviteUrl).toBeTruthy();
    expect((await t.store.all('users')).filter((u) => u.email === 'new.parent@example.com')).toHaveLength(1);
    expect((await giveLogin(office, gd.id, 'other@example.com')).status).toBe(409);

    const token = new URL(res.body.inviteUrl).searchParams.get('token');
    const accepted = await t.call(null, 'POST', '/api/auth/accept-invite', { token, password: 'a-good-password' });
    expect(accepted.status).toBe(200);
    const session = accepted.body.token;
    const family = await t.call(session, 'GET', '/api/family');
    expect(family.body.children.map((c: { id: string }) => c.id)).toEqual([kid.id]);
    expect((await t.call(session, 'GET', '/api/staff')).status).toBe(403);

    // Not on the staff list, and the principal sees the login on the profile.
    const staff = await t.call(principal, 'GET', '/api/staff');
    expect(staff.body.staff.some((s: { email: string }) => s.email === 'new.parent@example.com')).toBe(false);
    const detail = await t.call(principal, 'GET', `/api/students/${kid.id}`);
    expect(detail.body.student.parentLogins).toEqual([expect.objectContaining({ guardianId: gd.id, status: 'ACTIVE', email: 'new.parent@example.com' })]);

    // A second child with the same email joins the same login: no new account, no invite.
    const sibling = await studentIn('9-C', 7);
    const linked = await giveLogin(office, (await guardianOf(sibling.id)).id, 'new.parent@example.com');
    expect(linked.status).toBe(200);
    expect(linked.body.linkedExisting).toBe(true);
    expect(linked.body.inviteUrl).toBeNull();
    const both = await t.call(session, 'GET', '/api/family');
    expect(both.body.children.map((c: { id: string }) => c.id).sort()).toEqual([kid.id, sibling.id].sort());

    // Removing one link takes that child away at once; removing the last ends the role.
    expect((await t.call(office, 'POST', `/api/guardians/${gd.id}/login/remove`, {})).status).toBe(200);
    expect((await t.call(session, 'GET', `/api/students/${kid.id}`)).status).toBe(404);
    expect((await t.call(session, 'GET', '/api/family')).body.children.map((c: { id: string }) => c.id)).toEqual([sibling.id]);
    expect((await t.call(office, 'POST', `/api/guardians/${(await guardianOf(sibling.id)).id}/login/remove`, {})).status).toBe(200);
    const after = await t.call(session, 'GET', '/api/me');
    expect(after.body.roles).toEqual([]);
    expect(after.body.access).toEqual({});
    expect((await t.call(session, 'GET', '/api/family')).body.children).toEqual([]);
    // Still not counted as staff once the role has gone.
    const staffAfter = await t.call(principal, 'GET', '/api/staff');
    expect(staffAfter.body.staff.some((s: { email: string }) => s.email === 'new.parent@example.com')).toBe(false);
  });

  it('a teacher who is also a parent keeps both, and editing staff roles keeps the parent role', async () => {
    const kid = await studentIn('10-A', 3);
    const res = await giveLogin(principal, (await guardianOf(kid.id)).id, 'pradeep@demo.school');
    expect(res.body.linkedExisting).toBe(true);
    const pradeep = (await userByEmail('pradeep@demo.school'))!;
    expect((await t.call(principal, 'PATCH', `/api/staff/${pradeep.id}`, { roles: ['SUBJECT_TEACHER', 'CLASS_TEACHER'] })).status).toBe(200);
    const session = await t.login('pradeep@demo.school');
    const me = await t.call(session, 'GET', '/api/me');
    expect(me.body.roles.sort()).toEqual(['CLASS_TEACHER', 'PARENT', 'SUBJECT_TEACHER']);
    expect((await t.call(session, 'GET', `/api/students/${kid.id}`)).status).toBe(200);
    // The staff screen can't hand out the Parent role itself.
    expect((await t.call(principal, 'PATCH', `/api/staff/${pradeep.id}`, { roles: ['PARENT'] })).status).toBe(400);
    expect((await t.call(principal, 'POST', '/api/staff', { name: 'X', email: 'x@example.com', roles: ['PARENT'] })).status).toBe(400);
  });

  it('only parents.manage may give or remove logins, and the body names nothing but the email', async () => {
    const kid = await studentIn('7-B', 8);
    const gd = await guardianOf(kid.id);
    // The class teacher can see the student but not hand out logins.
    expect((await giveLogin(teacher, gd.id, 'p@example.com')).status).toBe(403);
    expect((await giveLogin(office, gd.id, 'p@example.com', { userId: 'usr_x' })).status).toBe(400);
    expect((await giveLogin(office, gd.id, 'not-an-email')).status).toBe(400);
    expect((await giveLogin(office, 'grd_missing', 'p@example.com')).status).toBe(404);
    expect((await t.call(office, 'POST', `/api/guardians/${gd.id}/login/remove`, {})).status).toBe(409);
  });

  it("a class teacher can't drop a guardian who has a login by editing the student", async () => {
    const kid = await studentIn('7-B', 5);
    const replacement = [{ name: 'Someone Else', relation: 'Guardian', phone: '', email: '', isPrimary: true }];
    const res = await t.call(teacher, 'PATCH', `/api/students/${kid.id}`, { guardians: replacement });
    expect(res.status).toBe(403);
    expect((await guardianOf(kid.id)).userId).not.toBe('');
    // Editing the guardian's other details is fine.
    const gd = await guardianOf(kid.id);
    const keep = [{ id: gd.id, name: gd.name, relation: gd.relation, phone: gd.phone, email: gd.email, isPrimary: true }];
    expect((await t.call(teacher, 'PATCH', `/api/students/${kid.id}`, { guardians: keep })).status).toBe(200);
  });

  it('refuses suspended accounts and a second guardian of the same child on one login', async () => {
    const arun = (await userByEmail('arun@demo.school'))!;
    expect((await t.call(principal, 'PATCH', `/api/staff/${arun.id}`, { status: 'SUSPENDED' })).status).toBe(200);
    const kid = await studentIn('6-B', 1);
    expect((await giveLogin(office, (await guardianOf(kid.id)).id, 'arun@demo.school')).status).toBe(409);

    const elder = await studentIn('7-B', 5);
    const added = await t.call(principal, 'PATCH', `/api/students/${elder.id}`, {
      guardians: [
        ...(await t.store.all('guardians')).filter((g) => g.studentId === elder.id).map(({ id, name, relation, phone, email, isPrimary }) => ({ id, name, relation, phone, email, isPrimary })),
        { name: 'Second Guardian', relation: 'Mother', phone: '', email: '', isPrimary: false },
      ],
    });
    expect(added.status).toBe(200);
    const second = (await t.store.all('guardians')).find((g) => g.studentId === elder.id && g.name === 'Second Guardian')!;
    expect((await giveLogin(office, second.id, 'parent@demo.school')).status).toBe(409);
  });

  it('audit rows leave the school without emails or names', async () => {
    const rows = (await t.store.all('audit')).filter((a) => a.action.startsWith('parent.'));
    expect(rows.length).toBeGreaterThan(0);
    for (const a of rows) expect(JSON.stringify(safeDetail(a.before, a.after))).not.toMatch(/@|example|demo\.school/);
  });
});
