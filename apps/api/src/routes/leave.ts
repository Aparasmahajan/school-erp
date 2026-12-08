import { Hono } from 'hono';
import {
  LEAVE_BACKDATE_DAYS,
  MAX_LEAVE_DAYS,
  addDays,
  decideLeaveInput,
  emptyInput,
  isLive,
  leaveDays,
  leaveTypeLabel,
  newId,
  overlaps,
  staffLeaveInput,
  studentLeaveInput,
  todayIn,
  type LeaveRow,
  type StudentRow,
  type Target,
} from '@school/core';
import { SCHOOL, audit, getSettings, guard, sectionLabels, type AppEnv, type Deps } from '../context';
import { HttpError, badRequest, conflict, notFound } from '../lib/errors';
import { readBody } from '../lib/http';
import type { Store } from '../store';

const studentTarget = (s: Pick<StudentRow, 'id' | 'sectionId'>): Target => ({ kind: 'student', studentId: s.id, sectionId: s.sectionId });

async function loadPeople(store: Store) {
  const [students, sections, classes, users] = await Promise.all([
    store.all('students'),
    store.all('sections'),
    store.all('classes'),
    store.all('users'),
  ]);
  const labels = sectionLabels(sections, classes);
  return {
    student: new Map(students.map((s) => [s.id, s])),
    userName: new Map(users.map((u) => [u.id, u.name])),
    label: (s: StudentRow) => labels.get(s.sectionId) ?? '',
  };
}

type People = Awaited<ReturnType<typeof loadPeople>>;

/**
 * Leave for staff and students.
 *
 *   staff     apply for their own (leave.apply, SELF); approved by leave.approve_staff,
 *             never by the person on leave
 *   students  recorded by leave.student (a class teacher, the office, later a parent);
 *             approved by leave.approve_student. When the person recording it may also
 *             approve it, it is approved straight away.
 *
 * Approved student leave pre-fills "Leave" in the register (see routes/attendance.ts).
 */
export function leaveRoutes({ store, config }: Deps) {
  const r = new Hono<AppEnv>();

  /** What this person may do with one request. Null when they may not see it at all. */
  function access(g: ReturnType<typeof guard>, l: LeaveRow, people: People, today: string) {
    const me = g.actor.userId;
    let see: boolean;
    let decide: boolean;
    if (l.kind === 'STAFF') {
      const approver = g.can('leave.approve_staff', SCHOOL);
      see = l.userId === me || approver;
      decide = approver && l.userId !== me;
    } else {
      const s = people.student.get(l.studentId);
      if (!s) return null;
      const t = studentTarget(s);
      decide = g.can('leave.approve_student', t);
      see = decide || g.can('leave.student', t);
    }
    if (!see) return null;
    const own = l.requestedBy === me || (l.kind === 'STAFF' && l.userId === me);
    const notStarted = l.status === 'PENDING' || l.fromDate > today;
    return { decide: decide && l.status === 'PENDING', cancel: isLive(l) && notStarted && (own || decide), mine: l.kind === 'STAFF' && l.userId === me };
  }

  function view(l: LeaveRow, people: People, can: NonNullable<ReturnType<typeof access>>) {
    const s = l.kind === 'STUDENT' ? people.student.get(l.studentId) : undefined;
    return {
      id: l.id,
      kind: l.kind,
      status: l.status,
      fromDate: l.fromDate,
      toDate: l.toDate,
      days: leaveDays(l.fromDate, l.toDate),
      type: l.type,
      typeLabel: l.kind === 'STAFF' ? leaveTypeLabel(l.type) : 'Student leave',
      reason: l.reason,
      name: s ? `${s.firstName} ${s.lastName}`.trim() : people.userName.get(l.userId) ?? '',
      sectionLabel: s ? people.label(s) : '',
      requestedBy: people.userName.get(l.requestedBy) ?? '',
      requestedAt: l.requestedAt,
      decidedBy: people.userName.get(l.decidedBy) ?? '',
      decidedAt: l.decidedAt,
      decisionNote: l.decisionNote,
      canDecide: can.decide,
      canCancel: can.cancel,
    };
  }

  r.get('/', async (c) => {
    const g = guard(c);
    const [rows, people, settings] = await Promise.all([store.all('leave_requests'), loadPeople(store), getSettings(store, config)]);
    const today = todayIn(settings.timezone);
    const out = { mine: [] as ReturnType<typeof view>[], staff: [] as ReturnType<typeof view>[], students: [] as ReturnType<typeof view>[] };
    const sorted = rows
      .filter((l) => l.toDate >= settings.academicYearStart || l.status === 'PENDING')
      .sort((a, b) => b.fromDate.localeCompare(a.fromDate) || b.requestedAt.localeCompare(a.requestedAt));
    for (const l of sorted) {
      const can = access(g, l, people, today);
      if (!can) continue;
      const v = view(l, people, can);
      if (can.mine) out.mine.push(v);
      else if (l.kind === 'STAFF') out.staff.push(v);
      else out.students.push(v);
    }
    const waiting = [...out.staff, ...out.students].filter((v) => v.canDecide).sort((a, b) => a.fromDate.localeCompare(b.fromDate));
    return c.json({ today, waiting, ...out });
  });

  function checkDates(body: { fromDate: string; toDate: string }, today: string) {
    if (body.fromDate < addDays(today, -LEAVE_BACKDATE_DAYS)) throw badRequest(`Leave can be recorded up to ${LEAVE_BACKDATE_DAYS} days back.`);
    if (addDays(body.fromDate, MAX_LEAVE_DAYS - 1) < body.toDate) throw badRequest(`One request can cover at most ${MAX_LEAVE_DAYS} days.`);
    if (leaveDays(body.fromDate, body.toDate) === 0) throw badRequest('Those dates are all Sundays.');
  }

  r.post('/staff', async (c) => {
    const g = guard(c);
    const me = g.actor.userId;
    g.require('leave.apply', { kind: 'user', userId: me }, "Your role doesn't apply for leave here.");
    const body = await readBody(c, staffLeaveInput);
    const today = todayIn((await getSettings(store, config)).timezone);
    checkDates(body, today);

    const row = await store.exclusive(async () => {
      const clash = (await store.all('leave_requests')).find((l) => l.kind === 'STAFF' && l.userId === me && isLive(l) && overlaps(l, body));
      if (clash) throw conflict(`You already have leave ${clash.status === 'PENDING' ? 'waiting for approval' : 'approved'} from ${clash.fromDate} to ${clash.toDate}.`);
      const created: LeaveRow = {
        id: newId('lv'), kind: 'STAFF', userId: me, studentId: '', fromDate: body.fromDate, toDate: body.toDate,
        type: body.type, reason: body.reason, status: 'PENDING', requestedBy: me, requestedAt: new Date().toISOString(),
        decidedBy: '', decidedAt: '', decisionNote: '',
      };
      await store.insert('leave_requests', [created]);
      return created;
    });
    await audit(store, { actorId: me, action: 'leave.request', entity: 'leave', entityId: row.id, before: null, after: { status: row.status, date: row.fromDate, kind: row.kind } });
    return c.json({ id: row.id, status: row.status }, 201);
  });

  r.post('/students', async (c) => {
    const g = guard(c);
    const me = g.actor.userId;
    const body = await readBody(c, studentLeaveInput);
    const today = todayIn((await getSettings(store, config)).timezone);
    checkDates(body, today);

    const row = await store.exclusive(async () => {
      const [students, rows] = await Promise.all([store.all('students'), store.all('leave_requests')]);
      const s = students.find((x) => x.id === body.studentId);
      const t = s && studentTarget(s);
      if (!s || !t || !(g.can('leave.student', t) || g.can('leave.approve_student', t))) throw notFound('No such student.');
      g.require('leave.student', t, "You can't record leave for this student.");
      if (s.status !== 'ACTIVE') throw badRequest(`${s.firstName} has left the school.`);
      const clash = rows.find((l) => l.kind === 'STUDENT' && l.studentId === s.id && isLive(l) && overlaps(l, body));
      if (clash) throw conflict(`${s.firstName} already has leave ${clash.status === 'PENDING' ? 'waiting for approval' : 'approved'} from ${clash.fromDate} to ${clash.toDate}.`);
      const now = new Date().toISOString();
      const approve = g.can('leave.approve_student', t);
      const created: LeaveRow = {
        id: newId('lv'), kind: 'STUDENT', userId: '', studentId: s.id, fromDate: body.fromDate, toDate: body.toDate,
        type: '', reason: body.reason, status: approve ? 'APPROVED' : 'PENDING', requestedBy: me, requestedAt: now,
        decidedBy: approve ? me : '', decidedAt: approve ? now : '', decisionNote: '',
      };
      await store.insert('leave_requests', [created]);
      return created;
    });
    await audit(store, { actorId: me, action: 'leave.request', entity: 'leave', entityId: row.id, before: null, after: { status: row.status, date: row.fromDate, kind: row.kind } });
    return c.json({ id: row.id, status: row.status }, 201);
  });

  r.post('/:id/decide', async (c) => {
    const g = guard(c);
    const body = await readBody(c, decideLeaveInput);
    const today = todayIn((await getSettings(store, config)).timezone);
    const { before, after } = await store.exclusive(async () => {
      const [rows, people] = await Promise.all([store.all('leave_requests'), loadPeople(store)]);
      const current = rows.find((l) => l.id === c.req.param('id'));
      const can = current && access(g, current, people, today);
      if (!current || !can) throw notFound('No such leave request.');
      if (current.kind === 'STAFF' && current.userId === g.actor.userId) throw new HttpError(403, "You can't decide on your own leave.");
      if (current.status !== 'PENDING') throw conflict('This request has already been decided or withdrawn.');
      if (!can.decide) throw new HttpError(403, "You can't decide on this request.");
      const patch = { status: body.decision, decidedBy: g.actor.userId, decidedAt: new Date().toISOString(), decisionNote: body.note };
      return { before: current, after: (await store.update('leave_requests', current.id, patch))! };
    });
    await audit(store, {
      actorId: g.actor.userId,
      action: after.status === 'APPROVED' ? 'leave.approve' : 'leave.reject',
      entity: 'leave',
      entityId: after.id,
      before: { status: before.status },
      after: { status: after.status, note: after.decisionNote },
    });
    return c.json({ status: after.status });
  });

  /** Withdraw a request that is waiting, or approved leave that hasn't started. */
  r.post('/:id/cancel', async (c) => {
    const g = guard(c);
    await readBody(c, emptyInput);
    const today = todayIn((await getSettings(store, config)).timezone);
    const { before, after } = await store.exclusive(async () => {
      const [rows, people] = await Promise.all([store.all('leave_requests'), loadPeople(store)]);
      const current = rows.find((l) => l.id === c.req.param('id'));
      const can = current && access(g, current, people, today);
      if (!current || !can) throw notFound('No such leave request.');
      if (!isLive(current)) throw conflict('This request is already closed.');
      if (!can.cancel) throw new HttpError(403, current.status === 'APPROVED' ? 'Approved leave that has already started stays on record.' : "You can't withdraw this request.");
      // Withdrawing approved leave keeps who approved it; the audit log says who withdrew it.
      const patch =
        current.status === 'PENDING'
          ? { status: 'CANCELLED' as const, decidedBy: g.actor.userId, decidedAt: new Date().toISOString() }
          : { status: 'CANCELLED' as const };
      return { before: current, after: (await store.update('leave_requests', current.id, patch))! };
    });
    await audit(store, { actorId: g.actor.userId, action: 'leave.cancel', entity: 'leave', entityId: after.id, before: { status: before.status }, after: { status: after.status } });
    return c.json({ status: after.status });
  });

  return r;
}
