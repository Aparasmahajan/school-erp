import { Hono } from 'hono';
import {
  academicYearLabel,
  cancelReceiptInput,
  collectFeeInput,
  concessionInput,
  dueTotals,
  feeHeadInput,
  feeItemInput,
  isIsoDate,
  maskPhone,
  newId,
  nextReceiptNo,
  paidByStudentItem,
  paymentModeLabel,
  rupeesInWords,
  schoolInitials,
  studentDues,
  todayIn,
  updateFeeHeadInput,
  updateFeeItemInput,
  feeRemindersInput,
  type FeeData,
  type FeeReceiptRow,
  type SchoolSettings,
  type StudentRow,
  type Target,
} from '@school/core';
import { SCHOOL, audit, getSettings, guard, sectionLabels, type AppEnv, type Ctx, type Deps } from '../context';
import { HttpError, badRequest, conflict, notFound } from '../lib/errors';
import { readBody } from '../lib/http';
import { guardianToMessage, newMessage } from '../notify/notifier';
import { longDate, rupees } from '../notify/templates';
import type { Store } from '../store';

/** A student is reminded about fees at most once in this many days. */
const REMIND_GAP_DAYS = 7;

const studentTarget = (s: Pick<StudentRow, 'id' | 'sectionId'>): Target => ({ kind: 'student', studentId: s.id, sectionId: s.sectionId });
const fullName = (s: Pick<StudentRow, 'firstName' | 'lastName'>) => `${s.firstName} ${s.lastName}`.trim();

async function loadFees(store: Store): Promise<FeeData> {
  const [heads, items, concessions, receipts] = await Promise.all([
    store.all('fee_heads'),
    store.all('fee_items'),
    store.all('fee_concessions'),
    store.all('fee_receipts'),
  ]);
  return { heads, items, concessions, receipts };
}

/** Students with their class id and "7-B" label. */
async function loadSchool(store: Store) {
  const [students, sections, classes, users] = await Promise.all([
    store.all('students'),
    store.all('sections'),
    store.all('classes'),
    store.all('users'),
  ]);
  const labels = sectionLabels(sections, classes);
  const classOfSection = new Map(sections.map((s) => [s.id, s.classId]));
  return {
    students,
    classes,
    sections,
    classId: (s: StudentRow) => classOfSection.get(s.sectionId) ?? '',
    label: (s: StudentRow) => labels.get(s.sectionId) ?? '',
    userName: new Map(users.map((u) => [u.id, u.name])),
  };
}

type School = Awaited<ReturnType<typeof loadSchool>>;

function receiptView(r: FeeReceiptRow, school: School, settings: SchoolSettings) {
  const s = school.students.find((x) => x.id === r.studentId);
  return {
    id: r.id,
    receiptNo: r.receiptNo,
    date: r.date,
    createdAt: r.createdAt,
    amount: r.amount ?? 0,
    amountInWords: rupeesInWords(r.amount ?? 0),
    mode: r.mode,
    modeLabel: paymentModeLabel(r.mode),
    reference: r.reference,
    paidBy: r.paidBy,
    lines: r.lines ?? [],
    receivedBy: school.userName.get(r.receivedBy) ?? '',
    student: s
      ? { id: s.id, name: fullName(s), admissionNo: s.admissionNo, sectionLabel: school.label(s), rollNo: s.rollNo }
      : { id: r.studentId, name: '', admissionNo: '', sectionLabel: '', rollNo: null },
    school: { name: settings.schoolName },
    cancelled: r.cancelledAt
      ? { at: r.cancelledAt, by: school.userName.get(r.cancelledBy) ?? '', reason: r.cancelReason }
      : null,
  };
}

/** The student, if the caller may see their fees; otherwise 404 so the response doesn't confirm they exist. */
function reachableStudent(c: Ctx, school: School, id: string): StudentRow {
  const s = school.students.find((x) => x.id === id);
  if (!s || !guard(c).can('fees.view', studentTarget(s))) throw notFound('No such student.');
  return s;
}

export function feesRoutes({ store, config, notifier }: Deps) {
  const r = new Hono<AppEnv>();
  const today = async () => todayIn((await getSettings(store, config)).timezone);

  // ── fee heads ──

  r.get('/heads', async (c) => {
    const g = guard(c);
    if (!g.has('fees.view') && !g.has('fees.manage')) throw new HttpError(403, "You don't have access to fees.");
    const heads = await store.all('fee_heads');
    return c.json({ heads: heads.sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name)) });
  });

  r.post('/heads', async (c) => {
    const g = guard(c);
    g.require('fees.manage', SCHOOL, "You can't change fee heads.");
    const body = await readBody(c, feeHeadInput);
    const head = await store.exclusive(async () => {
      const heads = await store.all('fee_heads');
      if (heads.some((h) => h.name.toLowerCase() === body.name.toLowerCase())) throw conflict(`There is already a fee head called ${body.name}.`);
      const row = { id: newId('fh'), name: body.name, sortOrder: body.sortOrder, active: true };
      await store.insert('fee_heads', [row]);
      return row;
    });
    await audit(store, { actorId: g.actor.userId, action: 'fee_head.create', entity: 'fee_head', entityId: head.id, before: null, after: head });
    return c.json({ head }, 201);
  });

  r.patch('/heads/:id', async (c) => {
    const g = guard(c);
    g.require('fees.manage', SCHOOL, "You can't change fee heads.");
    const body = await readBody(c, updateFeeHeadInput);
    const { before, after } = await store.exclusive(async () => {
      const heads = await store.all('fee_heads');
      const current = heads.find((h) => h.id === c.req.param('id'));
      if (!current) throw notFound('No such fee head.');
      if (body.name && heads.some((h) => h.id !== current.id && h.name.toLowerCase() === body.name!.toLowerCase())) {
        throw conflict(`There is already a fee head called ${body.name}.`);
      }
      return { before: current, after: (await store.update('fee_heads', current.id, body))! };
    });
    await audit(store, { actorId: g.actor.userId, action: 'fee_head.update', entity: 'fee_head', entityId: after.id, before, after });
    return c.json({ head: after });
  });

  // ── charges (the fee structure) ──

  /** Every charge with how many students it applies to and how much is collected and still due. */
  r.get('/items', async (c) => {
    const g = guard(c);
    if (!g.can('fees.manage', SCHOOL) && !g.can('fees.view', SCHOOL)) throw new HttpError(403, "You can't see the fee structure.");
    const [fees, school, day] = await Promise.all([loadFees(store), loadSchool(store), today()]);
    const paid = paidByStudentItem(fees.receipts);
    const stats = new Map<string, { students: number; collected: number; outstanding: number }>();
    for (const s of school.students) {
      if (s.status !== 'ACTIVE') continue;
      for (const d of studentDues({ id: s.id, classId: school.classId(s) }, fees, day, paid)) {
        const st = stats.get(d.itemId) ?? { students: 0, collected: 0, outstanding: 0 };
        st.students += 1;
        st.collected += d.paid;
        st.outstanding += d.outstanding;
        stats.set(d.itemId, st);
      }
    }
    const className = new Map(school.classes.map((cl) => [cl.id, cl.name]));
    const headName = new Map(fees.heads.map((h) => [h.id, h.name]));
    const items = fees.items
      .filter((i) => !i.studentId)
      .map((i) => ({
        id: i.id,
        headId: i.headId,
        headName: headName.get(i.headId) ?? '',
        label: i.label,
        classId: i.classId,
        className: i.classId ? className.get(i.classId) ?? '' : 'Whole school',
        amount: i.amount ?? 0,
        dueDate: i.dueDate,
        active: i.active,
        hasPayments: fees.receipts.some((rc) => !rc.cancelledAt && rc.lines?.some((l) => l.itemId === i.id)),
        ...(stats.get(i.id) ?? { students: 0, collected: 0, outstanding: 0 }),
      }))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.className.localeCompare(b.className, undefined, { numeric: true }));
    return c.json({ items });
  });

  r.post('/items', async (c) => {
    const g = guard(c);
    g.require('fees.manage', SCHOOL, "You can't add fee charges.");
    const body = await readBody(c, feeItemInput);
    const item = await store.exclusive(async () => {
      const [heads, classes, students] = await Promise.all([store.all('fee_heads'), store.all('classes'), store.all('students')]);
      if (!heads.some((h) => h.id === body.headId && h.active)) throw notFound('Choose a fee head that is in use.');
      if (body.classId && !classes.some((cl) => cl.id === body.classId)) throw notFound('That class does not exist.');
      if (body.studentId && !students.some((s) => s.id === body.studentId)) throw notFound('No such student.');
      const row = { id: newId('fi'), ...body, active: true, createdBy: g.actor.userId, createdAt: new Date().toISOString() };
      await store.insert('fee_items', [row]);
      return row;
    });
    await audit(store, { actorId: g.actor.userId, action: 'fee_item.create', entity: 'fee_item', entityId: item.id, before: null, after: item });
    return c.json({ item }, 201);
  });

  /** Label, due date and on/off can always change; the amount only while nothing has been paid against it. */
  r.patch('/items/:id', async (c) => {
    const g = guard(c);
    g.require('fees.manage', SCHOOL, "You can't change fee charges.");
    const body = await readBody(c, updateFeeItemInput);
    const { before, after } = await store.exclusive(async () => {
      const [items, receipts] = await Promise.all([store.all('fee_items'), store.all('fee_receipts')]);
      const current = items.find((i) => i.id === c.req.param('id'));
      if (!current) throw notFound('No such charge.');
      if (body.amount !== undefined && body.amount !== current.amount) {
        const paidAgainst = receipts.some((rc) => !rc.cancelledAt && rc.lines?.some((l) => l.itemId === current.id));
        if (paidAgainst) throw conflict('Some students have already paid this charge, so its amount is fixed. Add a separate charge for the difference.');
      }
      return { before: current, after: (await store.update('fee_items', current.id, body))! };
    });
    await audit(store, { actorId: g.actor.userId, action: 'fee_item.update', entity: 'fee_item', entityId: after.id, before, after });
    return c.json({ item: after });
  });

  // ── one student's account ──

  r.get('/students/:id', async (c) => {
    const g = guard(c);
    const [fees, school, settings, guardians] = await Promise.all([loadFees(store), loadSchool(store), getSettings(store, config), store.all('guardians')]);
    const s = reachableStudent(c, school, c.req.param('id'));
    const day = todayIn(settings.timezone);
    const dues = studentDues({ id: s.id, classId: school.classId(s) }, fees, day);
    const target = studentTarget(s);
    return c.json({
      student: {
        id: s.id,
        name: fullName(s),
        admissionNo: s.admissionNo,
        sectionLabel: school.label(s),
        rollNo: s.rollNo,
        status: s.status,
      },
      guardians: guardians
        .filter((gd) => gd.studentId === s.id)
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
        .map((gd) => ({ name: gd.name, relation: gd.relation, phone: maskPhone(gd.phone) })),
      dues,
      totals: dueTotals(dues),
      receipts: fees.receipts
        .filter((rc) => rc.studentId === s.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((rc) => ({ id: rc.id, receiptNo: rc.receiptNo, date: rc.date, amount: rc.amount ?? 0, modeLabel: paymentModeLabel(rc.mode), cancelled: !!rc.cancelledAt })),
      today: day,
      can: {
        collect: g.can('fees.collect', target),
        concession: g.can('fees.concession', target),
        charge: g.can('fees.manage', SCHOOL),
      },
    });
  });

  // ── receipts ──

  r.post('/receipts', async (c) => {
    const g = guard(c);
    const body = await readBody(c, collectFeeInput);
    const settings = await getSettings(store, config);
    const day = todayIn(settings.timezone);

    const receipt = await store.exclusive(async () => {
      const [fees, school] = await Promise.all([loadFees(store), loadSchool(store)]);
      const s = reachableStudent(c, school, body.studentId);
      g.require('fees.collect', studentTarget(s), "You can't collect fees.");
      const dues = new Map(studentDues({ id: s.id, classId: school.classId(s) }, fees, day).map((d) => [d.itemId, d]));
      const lines = body.lines.map((line) => {
        const due = dues.get(line.itemId);
        if (!due || due.outstanding === 0) throw conflict('One of the items is no longer due. Reload the student and try again.');
        if (line.amount > due.outstanding) {
          throw conflict(`₹${line.amount} is more than the ₹${due.outstanding} still due for ${due.label}.`);
        }
        return { itemId: due.itemId, label: due.headName && !due.label.startsWith(due.headName) ? `${due.headName} · ${due.label}` : due.label, amount: line.amount };
      });
      const row: FeeReceiptRow = {
        id: newId('rct'),
        receiptNo: nextReceiptNo(fees.receipts.map((x) => x.receiptNo), schoolInitials(settings.schoolName), academicYearLabel(day, settings.academicYearStart)),
        studentId: s.id,
        date: day,
        amount: lines.reduce((sum, l) => sum + l.amount, 0),
        mode: body.mode,
        reference: body.reference,
        paidBy: body.paidBy,
        lines,
        receivedBy: g.actor.userId,
        createdAt: new Date().toISOString(),
        cancelledAt: '',
        cancelledBy: '',
        cancelReason: '',
      };
      await store.insert('fee_receipts', [row]);
      return receiptView(row, school, settings);
    });

    await audit(store, {
      actorId: g.actor.userId,
      action: 'fee.collect',
      entity: 'fee_receipt',
      entityId: receipt.id,
      before: null,
      after: { receiptNo: receipt.receiptNo, studentId: receipt.student.id, amount: receipt.amount, mode: receipt.mode, lines: receipt.lines },
    });
    return c.json({ receipt }, 201);
  });

  r.get('/receipts/:id', async (c) => {
    const [receipts, school, settings] = await Promise.all([store.all('fee_receipts'), loadSchool(store), getSettings(store, config)]);
    const rc = receipts.find((x) => x.id === c.req.param('id'));
    if (!rc) throw notFound('No such receipt.');
    try {
      reachableStudent(c, school, rc.studentId);
    } catch {
      throw notFound('No such receipt.');
    }
    return c.json({ receipt: receiptView(rc, school, settings) });
  });

  /** Receipts are never deleted or edited; a wrong one is cancelled and the money is due again. */
  r.post('/receipts/:id/cancel', async (c) => {
    const g = guard(c);
    g.require('fees.cancel', SCHOOL, "You can't cancel receipts.");
    const body = await readBody(c, cancelReceiptInput);
    const { before, after } = await store.exclusive(async () => {
      const current = (await store.all('fee_receipts')).find((x) => x.id === c.req.param('id'));
      if (!current) throw notFound('No such receipt.');
      if (current.cancelledAt) throw conflict(`Receipt ${current.receiptNo} is already cancelled.`);
      const patch = { cancelledAt: new Date().toISOString(), cancelledBy: g.actor.userId, cancelReason: body.reason };
      return { before: current, after: (await store.update('fee_receipts', current.id, patch))! };
    });
    await audit(store, {
      actorId: g.actor.userId,
      action: 'fee.cancel',
      entity: 'fee_receipt',
      entityId: after.id,
      before: { status: 'ACTIVE', receiptNo: before.receiptNo, amount: before.amount },
      after: { status: 'CANCELLED', receiptNo: after.receiptNo, amount: after.amount, reason: after.cancelReason },
    });
    return c.json({ ok: true });
  });

  // ── concessions ──

  r.put('/concessions', async (c) => {
    const g = guard(c);
    const body = await readBody(c, concessionInput);
    const { before, after } = await store.exclusive(async () => {
      const [fees, school, day] = await Promise.all([loadFees(store), loadSchool(store), today()]);
      const s = reachableStudent(c, school, body.studentId);
      g.require('fees.concession', studentTarget(s), "You can't give concessions.");
      const due = studentDues({ id: s.id, classId: school.classId(s) }, fees, day).find((d) => d.itemId === body.itemId);
      if (!due) throw notFound('That charge does not apply to this student.');
      const max = due.amount - due.paid;
      if (body.amount > max) throw badRequest(`The concession can be at most ₹${max}: ₹${due.paid} of ₹${due.amount} is already paid.`);
      const existing = fees.concessions.find((x) => x.studentId === s.id && x.itemId === body.itemId) ?? null;
      if (body.amount === 0) {
        if (existing) await store.remove('fee_concessions', existing.id);
        return { before: existing, after: null };
      }
      const fields = { amount: body.amount, reason: body.reason, grantedBy: g.actor.userId, grantedAt: new Date().toISOString() };
      if (existing) return { before: existing, after: (await store.update('fee_concessions', existing.id, fields))! };
      const row = { id: newId('fc'), studentId: s.id, itemId: body.itemId, ...fields };
      await store.insert('fee_concessions', [row]);
      return { before: null, after: row };
    });
    await audit(store, {
      actorId: g.actor.userId,
      action: 'fee.concession',
      entity: 'fee_concession',
      entityId: after?.id ?? before?.id ?? '',
      before,
      after,
    });
    return c.json({ ok: true });
  });

  // ── reports ──

  /** One day's receipts and totals by payment mode. The fee counter shows today's. */
  r.get('/day-book', async (c) => {
    const g = guard(c);
    if (!g.can('fees.view', SCHOOL) && !g.can('fees.collect', SCHOOL)) throw new HttpError(403, "You can't see the day book.");
    const [receipts, school, settings] = await Promise.all([store.all('fee_receipts'), loadSchool(store), getSettings(store, config)]);
    const day = todayIn(settings.timezone);
    const date = c.req.query('date') || day;
    if (!isIsoDate(date)) throw badRequest('Use a date like 2026-11-24.');
    const rows = receipts
      .filter((rc) => rc.date === date)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((rc) => receiptView(rc, school, settings));
    const byMode: Record<string, number> = {};
    let total = 0;
    let count = 0;
    for (const rc of rows) {
      if (rc.cancelled) continue;
      byMode[rc.mode] = (byMode[rc.mode] ?? 0) + rc.amount;
      total += rc.amount;
      count += 1;
    }
    return c.json({ date, today: day, total, count, byMode, receipts: rows });
  });

  /** Students with overdue fees that the caller may see, most owed first. Guardians unmasked: callers mask. */
  async function overdueStudents(g: ReturnType<typeof guard>, sectionId: string) {
    const [fees, school, guardians, day] = await Promise.all([loadFees(store), loadSchool(store), store.all('guardians'), today()]);
    const paid = paidByStudentItem(fees.receipts);
    const primary = new Map<string, (typeof guardians)[number]>();
    for (const gd of guardians) if (gd.isPrimary || !primary.has(gd.studentId)) primary.set(gd.studentId, gd);
    const rows = school.students
      .filter((s) => s.status === 'ACTIVE' && (!sectionId || s.sectionId === sectionId))
      .filter((s) => g.can('fees.view', studentTarget(s)))
      .map((s) => {
        const dues = studentDues({ id: s.id, classId: school.classId(s) }, fees, day, paid);
        const items = dues.filter((d) => d.status === 'overdue').length;
        return { s, totals: dueTotals(dues), items, sectionLabel: school.label(s), guardian: primary.get(s.id) };
      })
      .filter((row) => row.totals.overdue > 0)
      .sort((a, b) => b.totals.overdue - a.totals.overdue || a.sectionLabel.localeCompare(b.sectionLabel, undefined, { numeric: true }));
    return { rows, guardians, day };
  }

  /** When each student was last sent a fee reminder that wasn't stopped or refused. */
  async function lastReminders(): Promise<Map<string, string>> {
    const last = new Map<string, string>();
    for (const m of await store.all('messages')) {
      if (m.kind !== 'FEES_DUE' || m.status === 'CANCELLED' || m.status === 'FAILED') continue;
      if ((last.get(m.studentId) ?? '') < m.createdAt) last.set(m.studentId, m.createdAt);
    }
    return last;
  }

  /** Students with overdue fees, filtered to those the caller may see. */
  r.get('/overdue', async (c) => {
    const g = guard(c);
    if (!g.has('fees.view')) throw new HttpError(403, "You don't have access to fees.");
    const [{ rows: list, day }, settings] = await Promise.all([overdueStudents(g, c.req.query('sectionId') ?? ''), getSettings(store, config)]);
    const canRemind = g.can('fees.remind', SCHOOL);
    const reminded = canRemind ? await lastReminders() : new Map<string, string>();
    const rows = list.map(({ s, totals, items, sectionLabel, guardian }) => ({
      studentId: s.id,
      name: fullName(s),
      admissionNo: s.admissionNo,
      sectionLabel,
      rollNo: s.rollNo,
      overdue: totals.overdue,
      outstanding: totals.outstanding,
      oldestOverdue: totals.oldestOverdue,
      items,
      guardianName: guardian?.name ?? '',
      guardianPhone: maskPhone(guardian?.phone ?? ''),
      lastReminder: reminded.get(s.id) ?? null,
    }));
    return c.json({
      today: day,
      students: rows,
      total: rows.reduce((sum, row) => sum + row.overdue, 0),
      reminders: canRemind ? { channel: notifier.parentChannel(settings), skipDays: REMIND_GAP_DAYS } : null,
    });
  });

  /**
   * Queue a fee reminder for every overdue student the caller can see (or one section's).
   * A student reminded in the last week is skipped, so a second click sends nothing twice.
   */
  r.post('/reminders', async (c) => {
    const g = guard(c);
    g.require('fees.remind', SCHOOL, "You can't send fee reminders.");
    const body = await readBody(c, feeRemindersInput);
    const settings = await getSettings(store, config);
    const channel = notifier.parentChannel(settings);
    if (!channel) throw conflict('No SMS or WhatsApp provider is set up on this server, so reminders cannot be sent.');

    const result = await store.exclusive(async () => {
      const [{ rows, guardians }, reminded] = await Promise.all([overdueStudents(g, body.sectionId ?? ''), lastReminders()]);
      const now = new Date();
      const nowIso = now.toISOString();
      const cutoff = new Date(now.getTime() - REMIND_GAP_DAYS * 86_400_000).toISOString();
      const out = { queued: 0, recent: 0, noPhone: 0 };
      const messages = [];
      for (const { s, totals, sectionLabel } of rows) {
        if ((reminded.get(s.id) ?? '') > cutoff) {
          out.recent += 1;
          continue;
        }
        const contact = guardianToMessage(guardians, s.id, (p) => notifier.phone(p));
        if (!contact) {
          out.noPhone += 1;
          continue;
        }
        messages.push(
          newMessage({
            kind: 'FEES_DUE',
            channel,
            to: contact.to,
            toName: contact.gd.name,
            studentId: s.id,
            refKey: `FEES_DUE:${s.id}:${nowIso.slice(0, 10)}`,
            params: {
              name: contact.gd.name,
              amount: rupees(totals.overdue),
              student: s.firstName,
              section: sectionLabel,
              since: longDate(totals.oldestOverdue),
              school: settings.schoolName,
            },
            sendAfter: nowIso,
            createdBy: g.actor.userId,
            createdAt: nowIso,
          })
        );
      }
      if (messages.length) await store.insert('messages', messages);
      out.queued = messages.length;
      return out;
    });

    await audit(store, {
      actorId: g.actor.userId,
      action: 'fees.remind',
      entity: 'fees',
      entityId: body.sectionId ?? 'school',
      before: null,
      after: { sectionId: body.sectionId, kind: 'FEES_DUE', channel, queued: result.queued, skipped: result.recent + result.noPhone },
    });
    if (result.queued) notifier.poke();
    return c.json({ ...result, channel });
  });

  return r;
}
