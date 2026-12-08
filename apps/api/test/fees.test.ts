import { beforeAll, describe, expect, it } from 'vitest';
import { KNOWN_CAPABILITIES_KEY, safeDetail } from '@school/core';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let principal: string;
let accounts: string;
let teacher: string;
let office: string;

beforeAll(async () => {
  t = await setup();
  [principal, accounts, teacher, office] = await Promise.all([
    t.login('principal@demo.school'),
    t.login('accounts@demo.school'),
    t.login('teacher@demo.school'),
    t.login('office@demo.school'),
  ]);
});

type Due = { itemId: string; label: string; outstanding: number; paid: number; concession: number; amount: number; status: string };

async function account(token: string, studentId: string) {
  return t.call(token, 'GET', `/api/fees/students/${studentId}`);
}

/** A current student in the section with something outstanding. */
async function studentWithDues(label: string) {
  const sec = await t.sectionId(principal, label);
  for (const s of (await t.store.all('students')).filter((x) => x.sectionId === sec && x.status === 'ACTIVE')) {
    const res = await account(principal, s.id);
    const due = (res.body.dues as Due[]).find((d) => d.outstanding > 0 && d.paid === 0 && d.concession === 0);
    if (due) return { student: s, due };
  }
  throw new Error(`no student with dues in ${label}`);
}

const collect = (token: string, studentId: string, lines: { itemId: string; amount: number }[], extra: Record<string, unknown> = {}) =>
  t.call(token, 'POST', '/api/fees/receipts', { studentId, lines, mode: 'upi', reference: '4302', paidBy: 'Hetal Patel', ...extra });

describe('fees: who can do what', () => {
  it('a class teacher sees only their own class, and can collect nothing', async () => {
    const overdue = await t.call(teacher, 'GET', '/api/fees/overdue');
    expect(overdue.status).toBe(200);
    expect(overdue.body.students.length).toBeGreaterThan(0);
    expect(new Set(overdue.body.students.map((s: { sectionLabel: string }) => s.sectionLabel))).toEqual(new Set(['7-B']));

    const other = await studentWithDues('8-A');
    expect((await account(teacher, other.student.id)).status).toBe(404);
    const own = await studentWithDues('7-B');
    expect((await account(teacher, own.student.id)).status).toBe(200);
    expect((await collect(teacher, own.student.id, [{ itemId: own.due.itemId, amount: 100 }])).status).toBe(403);
    expect((await t.call(teacher, 'GET', '/api/fees/day-book')).status).toBe(403);
  });

  it('the accountant collects and sets charges but cannot give concessions or cancel receipts', async () => {
    const { student, due } = await studentWithDues('9-A');
    expect((await t.call(accounts, 'PUT', '/api/fees/concessions', { studentId: student.id, itemId: due.itemId, amount: 100, reason: 'x' })).status).toBe(403);
    const r = await collect(accounts, student.id, [{ itemId: due.itemId, amount: 100 }]);
    expect(r.status).toBe(201);
    expect((await t.call(accounts, 'POST', `/api/fees/receipts/${r.body.receipt.id}/cancel`, { reason: 'oops' })).status).toBe(403);
  });

  it('a saved roles matrix from before fees still gets the fee defaults, until the principal decides', async () => {
    const settings = await t.store.all('settings');
    const known = settings.find((s) => s.id === KNOWN_CAPABILITIES_KEY)!;
    const grants = await t.store.all('role_grants');
    // Simulate an older school: no fee grants stored and no known-capabilities record.
    await t.store.replaceAll('role_grants', grants.filter((g) => !g.capability.startsWith('fees.')));
    await t.store.remove('settings', known.id);
    expect((await t.call(accounts, 'GET', '/api/fees/day-book')).status).toBe(200);

    // The principal saves a matrix that leaves the accountant out of fees: that decision sticks.
    const matrix = (await t.call(principal, 'GET', '/api/roles')).body.grants as { role: string; capability: string; reach: string }[];
    const save = await t.call(principal, 'PUT', '/api/roles', { grants: matrix.filter((g) => !(g.role === 'ACCOUNTANT' && g.capability.startsWith('fees.'))) });
    expect(save.status).toBe(200);
    expect((await t.call(accounts, 'GET', '/api/fees/day-book')).status).toBe(403);

    await t.store.replaceAll('role_grants', grants);
    expect((await t.call(accounts, 'GET', '/api/fees/day-book')).status).toBe(200);
  });
});

describe('fees: collecting', () => {
  it('records a receipt from the session, with a running number and the amount in words', async () => {
    const { student, due } = await studentWithDues('6-B');
    const res = await collect(accounts, student.id, [{ itemId: due.itemId, amount: 1500 }]);
    expect(res.status).toBe(201);
    const rc = res.body.receipt;
    expect(rc.receiptNo).toMatch(/^SPS\/\d\d-\d\d\/\d{5}$/);
    expect(rc).toMatchObject({ amount: 1500, amountInWords: 'Rupees One Thousand Five Hundred only', receivedBy: 'Rohit Joshi', paidBy: 'Hetal Patel', modeLabel: 'UPI' });

    const after = (await account(accounts, student.id)).body.dues.find((d: Due) => d.itemId === due.itemId);
    expect(after.outstanding).toBe(due.outstanding - 1500);
    expect(after.paid).toBe(1500);

    const audit = (await t.store.all('audit')).find((a) => a.entityId === rc.id)!;
    expect(audit.action).toBe('fee.collect');
    // Only ids and counts would leave the school; never who paid or what for.
    expect(JSON.stringify(safeDetail(audit.before, audit.after))).not.toMatch(/Hetal|Tuition|4302/);
  });

  it('refuses to collect more than is due, unknown fields, and a receivedBy in the body', async () => {
    const { student, due } = await studentWithDues('6-C');
    const over = await collect(accounts, student.id, [{ itemId: due.itemId, amount: due.outstanding + 1 }]);
    expect(over.status).toBe(409);
    expect(over.body.error).toMatch(/more than/);
    expect((await collect(accounts, student.id, [{ itemId: due.itemId, amount: 10 }], { receivedBy: 'usr_x' })).status).toBe(400);
    expect((await collect(accounts, student.id, [{ itemId: due.itemId, amount: 10.5 }])).status).toBe(400);
    expect((await collect(accounts, student.id, [])).status).toBe(400);
  });

  it('two people collecting the same due at once: one receipt, not two', async () => {
    const { student, due } = await studentWithDues('10-B');
    const [a, b] = await Promise.all([
      collect(accounts, student.id, [{ itemId: due.itemId, amount: due.outstanding }]),
      collect(principal, student.id, [{ itemId: due.itemId, amount: due.outstanding }]),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((await account(accounts, student.id)).body.dues.find((d: Due) => d.itemId === due.itemId).status).toBe('paid');
  });

  it('cancelling a receipt makes the money due again and never reuses its number', async () => {
    const { student, due } = await studentWithDues('10-C');
    const first = (await collect(accounts, student.id, [{ itemId: due.itemId, amount: 500 }])).body.receipt;
    expect((await t.call(principal, 'POST', `/api/fees/receipts/${first.id}/cancel`, {})).status).toBe(400);
    expect((await t.call(principal, 'POST', `/api/fees/receipts/${first.id}/cancel`, { reason: 'Wrong student' })).status).toBe(200);
    expect((await t.call(principal, 'POST', `/api/fees/receipts/${first.id}/cancel`, { reason: 'Again' })).status).toBe(409);

    const dues = (await account(accounts, student.id)).body.dues as Due[];
    expect(dues.find((d) => d.itemId === due.itemId)!.outstanding).toBe(due.outstanding);

    const second = (await collect(accounts, student.id, [{ itemId: due.itemId, amount: 500 }])).body.receipt;
    const seq = (no: string) => Number(no.split('/').at(-1));
    expect(seq(second.receiptNo)).toBeGreaterThan(seq(first.receiptNo));

    const book = await t.call(accounts, 'GET', `/api/fees/day-book?date=${first.date}`);
    const listed = book.body.receipts.find((r: { id: string }) => r.id === first.id);
    expect(listed.cancelled).toMatchObject({ reason: 'Wrong student', by: 'Anita Kapoor' });
    const counted = book.body.receipts.filter((r: { cancelled: unknown }) => !r.cancelled).reduce((s: number, r: { amount: number }) => s + r.amount, 0);
    expect(book.body.total).toBe(counted);
  });
});

describe('fees: concessions and charges', () => {
  it('a concession reduces the due, a full one shows as waived, and it cannot exceed what is unpaid', async () => {
    const { student, due } = await studentWithDues('8-B');
    const put = (amount: number, reason = 'Sibling discount') =>
      t.call(principal, 'PUT', '/api/fees/concessions', { studentId: student.id, itemId: due.itemId, amount, reason });
    expect((await put(500, '')).status).toBe(400);
    expect((await put(due.amount + 1)).status).toBe(400);
    expect((await put(500)).status).toBe(200);
    const line = async () => ((await account(principal, student.id)).body.dues as Due[]).find((d) => d.itemId === due.itemId)!;
    expect((await line()).outstanding).toBe(due.amount - 500);
    expect((await put(due.amount)).status).toBe(200);
    expect((await line()).status).toBe('waived');
    expect((await put(0)).status).toBe(200);
    expect((await line()).outstanding).toBe(due.amount);
  });

  it('a new class charge reaches that class; its amount is fixed once someone pays', async () => {
    const heads = (await t.call(accounts, 'GET', '/api/fees/heads')).body.heads;
    const classes = (await t.call(principal, 'GET', '/api/classes')).body.classes;
    const class7 = classes.find((c: { name: string }) => c.name === 'Class 7');
    const add = await t.call(accounts, 'POST', '/api/fees/items', { headId: heads[0].id, label: 'Science lab', classId: class7.id, amount: 750, dueDate: '2027-02-01' });
    expect(add.status).toBe(201);
    expect((await t.call(office, 'POST', '/api/fees/items', { headId: heads[0].id, label: 'X', amount: 1, dueDate: '2027-02-01' })).status).toBe(403);

    const { student } = await studentWithDues('7-A');
    const dues = (await account(accounts, student.id)).body.dues as Due[];
    expect(dues.find((d) => d.itemId === add.body.item.id)).toMatchObject({ outstanding: 750, status: 'due' });
    const other = await studentWithDues('8-C');
    expect(((await account(accounts, other.student.id)).body.dues as Due[]).some((d) => d.itemId === add.body.item.id)).toBe(false);

    expect((await t.call(accounts, 'PATCH', `/api/fees/items/${add.body.item.id}`, { amount: 800 })).status).toBe(200);
    await collect(accounts, student.id, [{ itemId: add.body.item.id, amount: 800 }]);
    expect((await t.call(accounts, 'PATCH', `/api/fees/items/${add.body.item.id}`, { amount: 900 })).status).toBe(409);
    expect((await t.call(accounts, 'PATCH', `/api/fees/items/${add.body.item.id}`, { dueDate: '2027-02-15' })).status).toBe(200);
  });
});
