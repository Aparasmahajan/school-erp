import { beforeAll, describe, expect, it } from 'vitest';
import { signReset } from '../src/auth/tokens';
import { DEMO_PASSWORD } from '../src/seed/demo';
import { recordingSender, setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let principal: string;
let office: string;
const email = recordingSender();
const sms = recordingSender();

beforeAll(async () => {
  t = await setup({ senders: { EMAIL: email, SMS: sms } });
  [principal, office] = await Promise.all([t.login('principal@demo.school'), t.login('office@demo.school')]);
});

const userBy = async (address: string) => (await t.store.all('users')).find((u) => u.email === address)!;
const resetsFor = async (userId: string) => (await t.store.all('messages')).filter((m) => m.kind === 'RESET' && m.userId === userId);
const linkToken = (text: string) => new URL(text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;

/** /forgot answers before it saves; wait for the message row to appear. */
async function waitForReset(userId: string, count: number) {
  for (let i = 0; i < 100; i++) {
    if ((await resetsFor(userId)).length >= count) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('no reset message was queued');
}

describe('forgot password', () => {
  it('gives the same answer for an unknown email and queues nothing', async () => {
    const res = await t.call(null, 'POST', '/api/auth/forgot', { email: 'nobody@nowhere.example' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 50));
    expect((await t.store.all('messages')).filter((m) => m.kind === 'RESET')).toHaveLength(0);
  });

  it('emails a one-time link that changes the password and ends old sessions', async () => {
    const kavita = await userBy('kavita@demo.school');
    const oldSession = await t.login('kavita@demo.school');

    expect((await t.call(null, 'POST', '/api/auth/forgot', { email: 'Kavita@Demo.School ' })).status).toBe(200);
    await waitForReset(kavita.id, 1);
    const [row] = await resetsFor(kavita.id);
    expect(row).toMatchObject({ channel: 'EMAIL', to: 'kavita@demo.school', status: 'QUEUED' });
    // The log never holds a working link: it is made when the message goes.
    expect(JSON.stringify(row)).not.toMatch(/token=/);

    expect(await t.notifier.deliverDue()).toMatchObject({ sent: 1 });
    const sent = email.sent.at(-1)!;
    expect(sent.kind).toBe('RESET');
    expect(sent.text).toContain('/reset-password?token=');
    const token = linkToken(sent.text);

    const info = await t.call(null, 'GET', `/api/auth/reset?token=${encodeURIComponent(token)}`);
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ name: 'Kavita Fernandes', email: 'kavita@demo.school' });

    const done = await t.call(null, 'POST', '/api/auth/reset', { token, password: 'a-new-password' });
    expect(done.status).toBe(200);
    expect((await t.call(done.body.token, 'GET', '/api/me')).status).toBe(200);
    expect((await t.call(oldSession, 'GET', '/api/me')).status).toBe(401);
    expect((await t.call(null, 'POST', '/api/auth/login', { email: 'kavita@demo.school', password: DEMO_PASSWORD })).status).toBe(401);
    expect((await t.call(null, 'POST', '/api/auth/login', { email: 'kavita@demo.school', password: 'a-new-password' })).status).toBe(200);

    // Used once: the link names the password it replaces, which is gone.
    expect((await t.call(null, 'POST', '/api/auth/reset', { token, password: 'yet-another-one' })).status).toBe(410);
    expect((await t.call(null, 'GET', `/api/auth/reset?token=${encodeURIComponent(token)}`)).status).toBe(410);
    const audit = (await t.store.all('audit')).filter((a) => a.entityId === kavita.id).map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['user.reset_requested', 'user.reset_password']));
  });

  it('does not flood someone: a second request within minutes queues nothing', async () => {
    const neha = await userBy('neha@demo.school');
    await t.call(null, 'POST', '/api/auth/forgot', { email: 'neha@demo.school' });
    await waitForReset(neha.id, 1);
    await t.call(null, 'POST', '/api/auth/forgot', { email: 'neha@demo.school' });
    await new Promise((r) => setTimeout(r, 50));
    expect(await resetsFor(neha.id)).toHaveLength(1);
  });

  it('sends nothing for a suspended account', async () => {
    const imran = await userBy('imran@demo.school');
    await t.store.update('users', imran.id, { status: 'SUSPENDED' });
    await t.call(null, 'POST', '/api/auth/forgot', { email: 'imran@demo.school' });
    await new Promise((r) => setTimeout(r, 50));
    expect(await resetsFor(imran.id)).toHaveLength(0);
    await t.store.update('users', imran.id, { status: 'ACTIVE' });
  });

  it('refuses a link from another kind of token, and a reset of a suspended account', async () => {
    const pradeep = await userBy('pradeep@demo.school');
    const session = await t.login('pradeep@demo.school');
    expect((await t.call(null, 'POST', '/api/auth/reset', { token: session, password: 'a-new-password' })).status).toBe(410);

    const token = await signReset(pradeep, t.config.sessionSecret);
    await t.store.update('users', pradeep.id, { status: 'SUSPENDED' });
    expect((await t.call(null, 'POST', '/api/auth/reset', { token, password: 'a-new-password' })).status).toBe(410);
    await t.store.update('users', pradeep.id, { status: 'ACTIVE' });
  });

  it('a waiting message is not sent to an address the account no longer has', async () => {
    const arun = await userBy('arun@demo.school');
    await t.call(null, 'POST', '/api/auth/forgot', { email: 'arun@demo.school' });
    await waitForReset(arun.id, 1);
    await t.store.update('users', arun.id, { email: 'arun.thomas@demo.school' });
    await t.notifier.deliverDue();
    const [row] = await resetsFor(arun.id);
    expect(row).toMatchObject({ status: 'CANCELLED', error: 'Their email or phone number has changed since this was asked for.' });
    await t.store.update('users', arun.id, { email: 'arun@demo.school' });
  });

  it('says so when the server has no way to send', async () => {
    const bare = await setup();
    expect((await bare.call(null, 'POST', '/api/auth/forgot', { email: 'principal@demo.school' })).status).toBe(409);
  });
});

describe('change password', () => {
  it('needs the current password, keeps this session and ends the others', async () => {
    const here = await t.login('teacher@demo.school');
    const there = await t.login('teacher@demo.school');

    const wrong = await t.call(here, 'POST', '/api/auth/password', { currentPassword: 'not-it', newPassword: 'teacher-new-pass' });
    expect(wrong.status).toBe(400);
    const short = await t.call(here, 'POST', '/api/auth/password', { currentPassword: DEMO_PASSWORD, newPassword: 'short' });
    expect(short.status).toBe(400);

    const ok = await t.call(here, 'POST', '/api/auth/password', { currentPassword: DEMO_PASSWORD, newPassword: 'teacher-new-pass' });
    expect(ok.status).toBe(200);
    expect((await t.call(ok.body.token, 'GET', '/api/me')).status).toBe(200);
    expect((await t.call(there, 'GET', '/api/me')).status).toBe(401);
    expect((await t.call(here, 'GET', '/api/me')).status).toBe(401);
    const audit = (await t.store.all('audit')).filter((a) => a.action === 'user.change_password');
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toMatch(/\$2[aby]\$/); // no password hash in the trail
  });

  it('needs a session', async () => {
    expect((await t.call(null, 'POST', '/api/auth/password', { currentPassword: 'x', newPassword: 'whatever-1' })).status).toBe(401);
  });
});

describe('sign out everywhere', () => {
  it('ends every session of that person, and only theirs', async () => {
    const a = await t.login('accounts@demo.school');
    const b = await t.login('accounts@demo.school');
    const other = await t.login('office@demo.school');
    expect((await t.call(a, 'POST', '/api/auth/sign-out-everywhere', {})).status).toBe(200);
    expect((await t.call(a, 'GET', '/api/me')).status).toBe(401);
    expect((await t.call(b, 'GET', '/api/me')).status).toBe(401);
    expect((await t.call(other, 'GET', '/api/me')).status).toBe(200);
    // Signing in again works as before.
    expect((await t.call(await t.login('accounts@demo.school'), 'GET', '/api/me')).status).toBe(200);
  });
});

describe('reset links sent by the school', () => {
  it('go to the person’s own address and the sender never sees the link', async () => {
    const staff = (await t.call(office, 'GET', '/api/staff')).body.staff as { id: string; email: string }[];
    const pradeep = staff.find((s) => s.email === 'pradeep@demo.school')!;
    const res = await t.call(office, 'POST', `/api/staff/${pradeep.id}/reset`, { sendBy: 'SMS' });
    expect(res.status).toBe(200);
    expect(res.body.sent.channel).toBe('SMS');
    expect(res.body.sent.to).toMatch(/^•+\d{3}$/); // masked
    expect(JSON.stringify(res.body)).not.toMatch(/token/);
    expect((await t.call(office, 'POST', `/api/staff/${pradeep.id}/reset`, { sendBy: 'SMS' })).status).toBe(409); // just sent
  });

  it('only someone who can manage roles may send one to a principal; nobody to themselves', async () => {
    const staff = (await t.call(office, 'GET', '/api/staff')).body.staff as { id: string; email: string }[];
    const anita = staff.find((s) => s.email === 'principal@demo.school')!;
    const sunita = staff.find((s) => s.email === 'office@demo.school')!;
    expect((await t.call(office, 'POST', `/api/staff/${anita.id}/reset`, { sendBy: 'EMAIL' })).status).toBe(403);
    expect((await t.call(office, 'POST', `/api/staff/${sunita.id}/reset`, { sendBy: 'EMAIL' })).status).toBe(400);
    const teacher = await t.login('neha@demo.school');
    expect((await t.call(teacher, 'POST', `/api/staff/${sunita.id}/reset`, { sendBy: 'EMAIL' })).status).toBe(403);
  });

  it('go to a parent login from the student’s guardian', async () => {
    const parent = await userBy('parent@demo.school');
    const gd = (await t.store.all('guardians')).find((g) => g.userId === parent.id)!;
    const res = await t.call(office, 'POST', `/api/guardians/${gd.id}/login/reset`, { sendBy: 'EMAIL' });
    expect(res.status).toBe(200);
    expect(res.body.sent).toEqual({ channel: 'EMAIL', to: 'parent@demo.school' });
    const teacher = await t.login('neha@demo.school');
    expect((await t.call(teacher, 'POST', `/api/guardians/${gd.id}/login/reset`, { sendBy: 'EMAIL' })).status).toBe(403);
    expect((await t.call(principal, 'POST', `/api/guardians/${gd.id}/login/reset`, { sendBy: 'WHATSAPP' })).status).toBe(409); // not set up
  });
});
