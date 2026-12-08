import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { acceptInviteInput, changePasswordInput, forgotPasswordInput, loginInput, resetPasswordInput } from '@school/core';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../auth/passwords';
import { RateLimiter } from '../auth/rateLimit';
import { SESSION_COOKIE, setSessionCookie } from '../auth/middleware';
import { passwordVersion, sessionFor, verifyInvite, verifyReset } from '../auth/tokens';
import { audit, getSettings, publicUser, type AppEnv, type Deps } from '../context';
import { HttpError, badRequest } from '../lib/errors';
import { readBody } from '../lib/http';
import { queueReset } from '../notify/notifier';

const INVITE_GONE = 'This invite link has expired or was already used. Ask the school office for a new one.';
const RESET_GONE = 'This reset link has expired or was already used. Ask for a new one from the sign-in page.';
const NO_CHANNEL = "This school can't send reset links yet (no email or SMS is set up). Ask the school office to send you one.";

/**
 *   POST /login, /logout                  sign in and out on this device
 *   GET  /invite, POST /accept-invite     first password, from an invite link
 *   POST /forgot                          send a reset link to the account's own email/phone
 *   GET  /reset, POST /reset              new password, from a reset link
 *   POST /password                        change my password (signed in)
 *   POST /sign-out-everywhere             end every session of mine, on every device
 */
export function authRoutes({ store, config, notifier }: Deps) {
  const r = new Hono<AppEnv>();
  const limiter = new RateLimiter(10, 15 * 60_000);
  // Per email, and for the whole server: each reset can cost the school an SMS.
  const forgotPerEmail = new RateLimiter(5, 60 * 60_000);
  const forgotOverall = new RateLimiter(60, 15 * 60_000);
  const changeLimiter = new RateLimiter(10, 15 * 60_000);

  r.post('/login', async (c) => {
    const { email, password } = await readBody(c, loginInput);
    const key = email.trim().toLowerCase();
    if (!limiter.allow(key)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.');

    const user = (await store.all('users')).find((u) => u.email.toLowerCase() === key);
    // Always run bcrypt, so the response time doesn't reveal whether the email exists.
    const matches = await verifyPassword(password, user?.passwordHash || DUMMY_HASH);
    if (!user || !user.passwordHash || !matches) throw new HttpError(401, 'Email or password is incorrect.');
    if (user.status !== 'ACTIVE') throw new HttpError(403, 'This account is not active. Contact the school office.');

    limiter.reset(key);
    await store.update('users', user.id, { lastLoginAt: new Date().toISOString() });
    const token = await sessionFor(user, config.sessionSecret);
    setSessionCookie(c, token, config);
    // The token is also returned for the Windows app, which sends it as a Bearer header.
    return c.json({ user: publicUser(user), token });
  });

  r.post('/logout', (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  r.get('/invite', async (c) => {
    const userId = await verifyInvite(c.req.query('token') ?? '', config.sessionSecret);
    const user = userId ? (await store.all('users')).find((u) => u.id === userId) : undefined;
    if (!user || user.passwordHash || user.status !== 'INVITED') throw new HttpError(410, INVITE_GONE);
    const settings = await getSettings(store, config);
    return c.json({ name: user.name, email: user.email, schoolName: settings.schoolName });
  });

  r.post('/accept-invite', async (c) => {
    const { token, password } = await readBody(c, acceptInviteInput);
    const userId = await verifyInvite(token, config.sessionSecret);
    if (!userId) throw new HttpError(410, INVITE_GONE);

    const passwordHash = await hashPassword(password);
    // Exclusive, and refuses if a password is already set: a leaked invite link can't be
    // replayed later to take over an account.
    const user = await store.exclusive(async () => {
      const u = (await store.all('users')).find((x) => x.id === userId);
      if (!u || u.passwordHash || u.status !== 'INVITED') throw new HttpError(410, INVITE_GONE);
      return store.update('users', u.id, { passwordHash, status: 'ACTIVE' });
    });
    if (!user) throw new HttpError(410, INVITE_GONE);

    await audit(store, {
      actorId: user.id,
      action: 'user.accept_invite',
      entity: 'user',
      entityId: user.id,
      before: { status: 'INVITED' },
      after: { status: 'ACTIVE' },
    });

    const session = await sessionFor(user, config.sessionSecret);
    setSessionCookie(c, session, config);
    return c.json({ user: publicUser(user), token: session });
  });

  r.post('/forgot', async (c) => {
    const { email } = await readBody(c, forgotPasswordInput);
    const key = email.toLowerCase();
    if (!notifier.has('EMAIL') && !notifier.has('SMS') && !notifier.has('WHATSAPP')) {
      throw new HttpError(409, NO_CHANNEL);
    }
    if (!forgotOverall.allow('all') || !forgotPerEmail.allow(key)) {
      throw new HttpError(429, 'Too many reset requests. Wait a while and try again.');
    }
    // The answer is the same whether or not the email has an account, and it comes before
    // the lookup and the saving, so the time taken doesn't tell either.
    void sendReset(key).catch((err) => console.error('[auth] reset request failed:', err));
    return c.json({ ok: true });
  });

  async function sendReset(email: string): Promise<void> {
    const { schoolName } = await getSettings(store, config);
    const sent = await store.exclusive(async () => {
      const user = (await store.all('users')).find((u) => u.email.toLowerCase() === email);
      if (!user || user.status !== 'ACTIVE' || !user.passwordHash) return null;
      const where = notifier.resetAddress(user);
      if (!where) return null;
      const row = await queueReset(store, { user, ...where, schoolName, actorId: user.id, now: new Date() });
      return row ? { user, row } : null;
    });
    if (!sent) return;
    await audit(store, {
      actorId: sent.user.id,
      action: 'user.reset_requested',
      entity: 'user',
      entityId: sent.user.id,
      before: null,
      after: { kind: 'RESET', channel: sent.row.channel },
    });
    notifier.poke();
  }

  r.get('/reset', async (c) => {
    const claims = await verifyReset(c.req.query('token') ?? '', config.sessionSecret);
    const user = claims ? (await store.all('users')).find((u) => u.id === claims.userId) : undefined;
    if (!claims || !user || user.status !== 'ACTIVE' || !user.passwordHash || passwordVersion(user.passwordHash) !== claims.pv) {
      throw new HttpError(410, RESET_GONE);
    }
    const settings = await getSettings(store, config);
    return c.json({ name: user.name, email: user.email, schoolName: settings.schoolName });
  });

  r.post('/reset', async (c) => {
    const { token, password } = await readBody(c, resetPasswordInput);
    const claims = await verifyReset(token, config.sessionSecret);
    if (!claims) throw new HttpError(410, RESET_GONE);

    const passwordHash = await hashPassword(password);
    // The token names the password it replaces, so once used (or after any other change of
    // password) it no longer matches and can't be replayed.
    const user = await store.exclusive(async () => {
      const u = (await store.all('users')).find((x) => x.id === claims.userId);
      if (!u || u.status !== 'ACTIVE' || !u.passwordHash || passwordVersion(u.passwordHash) !== claims.pv) throw new HttpError(410, RESET_GONE);
      return store.update('users', u.id, { passwordHash });
    });
    if (!user) throw new HttpError(410, RESET_GONE);

    await audit(store, { actorId: user.id, action: 'user.reset_password', entity: 'user', entityId: user.id, before: null, after: null });
    limiter.reset(user.email.toLowerCase());
    const session = await sessionFor(user, config.sessionSecret);
    setSessionCookie(c, session, config);
    return c.json({ user: publicUser(user), token: session });
  });

  // ── signed in ──

  r.post('/password', async (c) => {
    const me = c.get('user');
    const { currentPassword, newPassword } = await readBody(c, changePasswordInput);
    if (!changeLimiter.allow(me.id)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.');
    if (currentPassword === newPassword) throw badRequest('The new password is the same as the current one.');
    if (!(await verifyPassword(currentPassword, me.passwordHash))) throw badRequest('Your current password is not right.');

    const passwordHash = await hashPassword(newPassword);
    const user = await store.exclusive(async () => {
      const u = (await store.all('users')).find((x) => x.id === me.id);
      // Changed by another session in the meantime: make them sign in again.
      if (!u || u.passwordHash !== me.passwordHash) throw new HttpError(401, 'Your session has ended. Please sign in again.');
      return store.update('users', u.id, { passwordHash });
    });
    if (!user) throw new HttpError(401, 'Your session has ended. Please sign in again.');

    await audit(store, { actorId: user.id, action: 'user.change_password', entity: 'user', entityId: user.id, before: null, after: null });
    changeLimiter.reset(me.id);
    // Every other session ends with the old password; this one carries on with a new token.
    const session = await sessionFor(user, config.sessionSecret);
    setSessionCookie(c, session, config);
    return c.json({ token: session });
  });

  r.post('/sign-out-everywhere', async (c) => {
    const me = c.get('user');
    const result = await store.exclusive(async () => {
      const u = (await store.all('users')).find((x) => x.id === me.id);
      if (!u) throw new HttpError(401, 'Your session has ended. Please sign in again.');
      const before = u.sessionVersion ?? 0;
      await store.update('users', u.id, { sessionVersion: before + 1 });
      return { before, after: before + 1 };
    });
    await audit(store, {
      actorId: me.id,
      action: 'user.sign_out_everywhere',
      entity: 'user',
      entityId: me.id,
      before: { sessionVersion: result.before },
      after: { sessionVersion: result.after },
    });
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  return r;
}
