import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, safeDetail, type MarkStatus } from '@school/core';
import { SendError } from '../src/notify/senders';
import { recordingSender, setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let principal: string;
let teacher: string;
let office: string;
let accounts: string;
let parent: string;
let today: string;
let sec7B: string;
const sms = recordingSender();
const email = recordingSender();

beforeAll(async () => {
  t = await setup({ senders: { SMS: sms, EMAIL: email } });
  [principal, teacher, office, accounts, parent] = await Promise.all([
    t.login('principal@demo.school'),
    t.login('teacher@demo.school'),
    t.login('office@demo.school'),
    t.login('accounts@demo.school'),
    t.login('parent@demo.school'),
  ]);
  today = (await t.call(principal, 'GET', '/api/leave')).body.today;
  sec7B = await t.sectionId(teacher, '7-B');
});

/** Today's 7-B register with everyone present except `absent` (roll numbers). */
async function saveRegister(absent: number[], date = today, token = teacher) {
  const view = await t.call(token, 'GET', `/api/attendance?sectionId=${sec7B}&date=${date}`);
  const marks: Record<string, MarkStatus> = {};
  for (const s of view.body.roster as { id: string; rollNo: number; leave: string | null }[]) {
    marks[s.id] = absent.includes(s.rollNo) ? 'A' : s.leave === 'APPROVED' ? 'LV' : 'P';
  }
  return t.call(token, 'PUT', '/api/attendance', { sectionId: sec7B, date, marks });
}

const student = async (roll: number) => (await t.store.all('students')).find((s) => s.sectionId === sec7B && s.rollNo === roll)!;
const messagesFor = async (studentId: string, kind: string) =>
  (await t.store.all('messages')).filter((m) => m.studentId === studentId && m.kind === kind);
/** Make every waiting message due now (instead of waiting out the delay). */
async function makeDue() {
  for (const m of await t.store.all('messages')) if (m.status === 'QUEUED') await t.store.update('messages', m.id, { sendAfter: new Date(0).toISOString() });
}

describe('absence messages', () => {
  it('are off until the school turns them on', async () => {
    const res = await saveRegister([10]);
    expect(res.status).toBe(200);
    expect(res.body.messages.queued).toBe(0);
    expect(await t.store.all('messages')).toHaveLength(0);
  });

  it('wait, so a corrected mark cancels the message; a re-save sends nothing twice', async () => {
    expect((await t.call(teacher, 'PUT', '/api/settings', { absenceMessages: true })).status).toBe(403);
    expect((await t.call(principal, 'PUT', '/api/settings', { absenceMessages: true, absenceDelayMinutes: 30 })).status).toBe(200);

    const first = await saveRegister([10, 11]);
    expect(first.body.messages).toMatchObject({ queued: 2, cancelled: 0 });
    const wait = Date.parse(first.body.messages.sendAt) - Date.now();
    expect(wait).toBeGreaterThan(29 * 60_000);
    expect((await t.notifier.deliverDue()).sent).toBe(0); // not due yet

    const second = await saveRegister([10]);
    expect(second.body.messages).toMatchObject({ queued: 0, cancelled: 1 });
    const eleven = await messagesFor((await student(11)).id, 'ABSENT');
    expect(eleven.map((m) => m.status)).toEqual(['CANCELLED']);

    await makeDue();
    expect(await t.notifier.deliverDue()).toMatchObject({ sent: 1, cancelled: 0 });
    const kid = await student(10);
    const msg = sms.sent.at(-1)!;
    expect(msg.kind).toBe('ABSENT');
    expect(msg.to).toMatch(/^\+91\d{10}$/);
    expect(msg.text).toContain(`${kid.firstName} (7-B) is absent from school today`);
    expect(msg.text).toContain('Sunrise');

    // Saving again (or marking absent again after the message went) sends nothing more.
    expect((await saveRegister([10])).body.messages.queued).toBe(0);
    expect(await messagesFor(kid.id, 'ABSENT')).toHaveLength(1);
  });

  it('a child put on approved leave, or marked present later, is not messaged', async () => {
    const res = await saveRegister([10, 6, 7]);
    expect(res.body.messages.queued).toBe(2);
    const twelve = await student(6);
    const thirteen = await student(7);
    await t.store.insert('leave_requests', [
      {
        id: 'lv_test', kind: 'STUDENT', userId: '', studentId: twelve.id, fromDate: today, toDate: today, type: 'Sick',
        reason: '', status: 'APPROVED', requestedBy: '', requestedAt: '', decidedBy: '', decidedAt: '', decisionNote: '',
      },
    ]);
    // Changed straight in the register row (as if by another route): checked again just before sending.
    const row = (await t.store.all('attendance')).find((a) => a.sectionId === sec7B && a.date === today)!;
    await t.store.update('attendance', row.id, { marks: { ...row.marks!, [thirteen.id]: 'P' } });

    await makeDue();
    expect(await t.notifier.deliverDue()).toMatchObject({ sent: 0, cancelled: 2 });
    expect((await messagesFor(twelve.id, 'ABSENT'))[0]!.error).toBe('On approved leave.');
    expect((await messagesFor(thirteen.id, 'ABSENT'))[0]!.error).toBe('No longer marked absent.');
  });

  it("only today's register sends them", async () => {
    let past = addDays(today, -1);
    while (new Date(`${past}T00:00:00Z`).getUTCDay() === 0) past = addDays(past, -1);
    const res = await saveRegister([8], past);
    expect(res.status).toBe(200);
    expect(res.body.messages.queued).toBe(0);
  });

  it('turning them off stops the ones still waiting', async () => {
    const res = await saveRegister([10, 9]);
    expect(res.body.messages.queued).toBe(1);
    expect((await t.call(principal, 'PUT', '/api/settings', { absenceMessages: false })).status).toBe(200);
    await makeDue();
    expect(await t.notifier.deliverDue()).toMatchObject({ sent: 0, cancelled: 1 });
  });
});

describe('fee reminders', () => {
  it('go to every overdue student once a week, by whoever may send them', async () => {
    expect((await t.call(teacher, 'POST', '/api/fees/reminders', {})).status).toBe(403);
    expect((await t.call(parent, 'POST', '/api/fees/reminders', {})).status).toBe(403);
    expect((await t.call(office, 'POST', '/api/fees/reminders', { studentIds: ['x'] })).status).toBe(400);

    const overdue = await t.call(accounts, 'GET', `/api/fees/overdue?sectionId=${sec7B}`);
    expect(overdue.body.reminders).toMatchObject({ channel: 'SMS', skipDays: 7 });
    const count = overdue.body.students.length;
    expect(count).toBeGreaterThan(0);

    const sent = await t.call(accounts, 'POST', '/api/fees/reminders', { sectionId: sec7B });
    expect(sent.status).toBe(200);
    expect(sent.body.queued + sent.body.noPhone).toBe(count);
    expect(sent.body.channel).toBe('SMS');

    const again = await t.call(office, 'POST', '/api/fees/reminders', { sectionId: sec7B });
    expect(again.body).toMatchObject({ queued: 0, recent: sent.body.queued });

    const before = sms.sent.length;
    expect((await t.notifier.deliverDue()).sent).toBe(sent.body.queued);
    const msg = sms.sent[before]!;
    expect(msg.kind).toBe('FEES_DUE');
    expect(msg.text).toMatch(/^Dear .+, fees of Rs [\d,]+ for .+ \(7-B\) are overdue since \d{1,2} \w{3} \d{4}\. Please pay at the school office\. - /);

    const after = await t.call(accounts, 'GET', `/api/fees/overdue?sectionId=${sec7B}`);
    expect(after.body.students.every((s: { lastReminder: string | null }) => s.lastReminder)).toBe(true);
    // A class teacher sees their overdue list, but not the reminder controls.
    expect((await t.call(teacher, 'GET', '/api/fees/overdue')).body.reminders).toBeNull();
  });

  it('need an SMS or WhatsApp provider', async () => {
    const bare = await setup();
    const token = await bare.login('office@demo.school');
    const res = await bare.call(token, 'POST', '/api/fees/reminders', {});
    expect(res.status).toBe(409);
    expect((await bare.call(token, 'GET', '/api/messages/channels')).body.channels).toEqual({ SMS: 'off', WHATSAPP: 'off', EMAIL: 'off' });
  });
});

describe('the message log', () => {
  it('is for the office and principal; phone numbers are masked', async () => {
    expect((await t.call(teacher, 'GET', '/api/messages')).status).toBe(403);
    expect((await t.call(accounts, 'GET', '/api/messages')).status).toBe(403);
    const res = await t.call(office, 'GET', '/api/messages');
    expect(res.status).toBe(200);
    expect(res.body.channels).toEqual({ SMS: 'on', WHATSAPP: 'off', EMAIL: 'on' });
    expect(res.body.counts.SENT).toBeGreaterThan(0);
    const one = res.body.messages.find((m: { kind: string }) => m.kind === 'FEES_DUE');
    expect(one.to).toMatch(/^•+\d{3}$/);
    expect(one.text).toContain('Rs');
    expect(JSON.stringify(res.body)).not.toMatch(/\+91\d{10}/);
  });

  it('retries what the provider could not take, and gives up on what it refused', async () => {
    const flaky = recordingSender((m) => {
      if (m.text.includes('Fail-for-good')) throw new SendError('SMS provider refused it (400): invalid number', true);
      if (flaky.calls++ === 0) throw new SendError('Could not reach the provider (timed out).', false);
    }) as ReturnType<typeof recordingSender> & { calls: number };
    flaky.calls = 0;
    const local = await setup({ senders: { SMS: flaky } });
    const token = await local.login('office@demo.school');
    const sec = await local.sectionId(token, '7-B');
    await local.call(token, 'POST', '/api/fees/reminders', { sectionId: sec });
    const queued = (await local.store.all('messages')).filter((m) => m.status === 'QUEUED');
    // One guardian's name makes the provider refuse that message for good.
    await local.store.update('messages', queued[1]!.id, { params: { ...queued[1]!.params!, name: 'Fail-for-good' } });

    const pass1 = await local.notifier.deliverDue();
    expect(pass1.retrying).toBe(1);
    expect(pass1.failed).toBe(1);
    const retried = (await local.store.all('messages')).find((m) => m.id === queued[0]!.id)!;
    expect(retried).toMatchObject({ status: 'QUEUED', attempts: 1 });
    expect(Date.parse(retried.sendAfter) - Date.now()).toBeGreaterThan(50_000);

    const failed = (await local.store.all('messages')).find((m) => m.id === queued[1]!.id)!;
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toContain('invalid number');

    // Fix the cause, then send it again from the log.
    await local.store.update('messages', failed.id, { params: { ...failed.params!, name: 'Sunita' } });
    expect((await local.call(token, 'POST', `/api/messages/${failed.id}/retry`, {})).status).toBe(200);
    expect((await local.call(token, 'POST', `/api/messages/${failed.id}/retry`, {})).status).toBe(409);
    await local.store.update('messages', retried.id, { sendAfter: new Date(0).toISOString() });
    expect((await local.notifier.deliverDue()).sent).toBeGreaterThanOrEqual(2);

    const waiting = (await local.store.all('messages')).find((m) => m.status === 'QUEUED');
    if (waiting) {
      expect((await local.call(token, 'POST', `/api/messages/${waiting.id}/cancel`, {})).status).toBe(200);
      expect((await local.call(token, 'POST', `/api/messages/${waiting.id}/cancel`, {})).status).toBe(409);
    }
    expect((await local.call(token, 'POST', '/api/messages/nope/retry', {})).status).toBe(404);
    expect((await local.call(token, 'POST', `/api/messages/${failed.id}/retry`, { force: true })).status).toBe(400);
  });
});

describe('invite links by message', () => {
  it('a parent login can be sent by SMS; the link is made at sending and works', async () => {
    const kid = await student(3);
    const gd = (await t.store.all('guardians')).find((g) => g.studentId === kid.id)!;
    const wa = await t.call(office, 'POST', `/api/guardians/${gd.id}/login`, { email: 'sms.parent@example.org', sendBy: 'WHATSAPP' });
    expect(wa.status).toBe(409); // WhatsApp isn't set up here
    expect(await t.store.all('users').then((u) => u.some((x) => x.email === 'sms.parent@example.org'))).toBe(false);

    const res = await t.call(office, 'POST', `/api/guardians/${gd.id}/login`, { email: 'sms.parent@example.org', sendBy: 'SMS' });
    expect(res.status).toBe(201);
    expect(res.body.sent).toMatchObject({ channel: 'SMS' });
    expect(res.body.sent.to).toMatch(/^•+\d{3}$/);
    const stored = (await t.store.all('messages')).find((m) => m.kind === 'INVITE')!;
    expect(JSON.stringify(stored)).not.toContain('token');

    await t.notifier.deliverDue();
    const msg = sms.sent.at(-1)!;
    expect(msg.kind).toBe('INVITE');
    const token = new URL(msg.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token');
    expect((await t.call(null, 'POST', '/api/auth/accept-invite', { token, password: 'a-good-password' })).status).toBe(200);

    // A link queued after they had already set a password is not sent.
    await t.store.insert('messages', [{ ...stored, id: 'msg_late', status: 'QUEUED', sendAfter: new Date(0).toISOString() }]);
    expect(await t.notifier.deliverDue()).toMatchObject({ sent: 0, cancelled: 1 });
  });

  it('a guardian with no phone number cannot be sent an SMS', async () => {
    const kid = await student(4);
    const gd = (await t.store.all('guardians')).find((g) => g.studentId === kid.id)!;
    await t.store.update('guardians', gd.id, { phone: '' });
    const res = await t.call(office, 'POST', `/api/guardians/${gd.id}/login`, { email: 'nophone@example.org', sendBy: 'SMS' });
    expect(res.status).toBe(400);
    expect((await t.store.all('users')).some((u) => u.email === 'nophone@example.org')).toBe(false);
  });

  it('staff invites can go by email, and a new link replaces a waiting one', async () => {
    const res = await t.call(office, 'POST', '/api/staff', {
      name: 'Asha Verma', email: 'asha@example.org', phone: '', roles: ['SUBJECT_TEACHER'], sendBy: 'EMAIL',
    });
    expect(res.status).toBe(201);
    expect(res.body.sent).toEqual({ channel: 'EMAIL', to: 'asha@example.org' });
    const again = await t.call(office, 'POST', `/api/staff/${res.body.id}/invite`, { sendBy: 'EMAIL' });
    expect(again.status).toBe(200);
    const invites = (await t.store.all('messages')).filter((m) => m.userId === res.body.id);
    expect(invites.map((m) => m.status).sort()).toEqual(['CANCELLED', 'QUEUED']);

    await t.notifier.deliverDue();
    const msg = email.sent.at(-1)!;
    expect(msg).toMatchObject({ to: 'asha@example.org', subject: 'Your login for Sunrise Public School (demo)' });
    expect(msg.text).toContain('/accept-invite?token=');

    expect((await t.call(office, 'POST', `/api/staff/${res.body.id}/invite`, { sendBy: 'SMS' })).status).toBe(400); // no phone
    expect((await t.call(office, 'POST', `/api/staff/${res.body.id}/invite`, {})).body.sent).toBeNull();
  });
});

describe('privacy', () => {
  it('audit details leave the school without phone numbers, emails or names', async () => {
    const rows = (await t.store.all('audit')).filter((a) => /^(fees\.remind|attendance|message|staff\.invite|parent\.login)/.test(a.action));
    expect(rows.length).toBeGreaterThan(0);
    for (const a of rows) {
      const out = JSON.stringify(safeDetail(a.before, a.after));
      expect(out).not.toMatch(/\+91|@|Asha|Dear/);
    }
    const remind = rows.find((a) => a.action === 'fees.remind')!;
    expect(safeDetail(remind.before, remind.after).after).toMatchObject({ kind: 'FEES_DUE', channel: 'SMS' });
  });
});
