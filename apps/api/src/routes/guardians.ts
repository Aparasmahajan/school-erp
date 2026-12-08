import { Hono } from 'hono';
import { STAFF_ROLE_KEYS, emptyInput, maskPhone, newId, parentLoginInput, sendResetInput, type StudentRow, type Target, type UserRow } from '@school/core';
import { signInvite } from '../auth/tokens';
import { SCHOOL, activeRolesOf, audit, getSettings, guard, type AppEnv, type Deps } from '../context';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { readBody } from '../lib/http';
import { endParentRoleIfUnlinked } from '../lib/parentLogins';
import { CHANNEL_LABEL, queueInvite, queueReset } from '../notify/notifier';

const studentTarget = (s: Pick<StudentRow, 'id' | 'sectionId'>): Target => ({ kind: 'student', studentId: s.id, sectionId: s.sectionId });

/**
 * Parent logins. A login is tied to a guardian row, never typed in as a role: the guardian
 * row says whose child, the PARENT role says what a parent may see (OWN_CHILD).
 *
 *   POST /:id/login          give the guardian a login (or a fresh invite link)
 *   POST /:id/login/remove   take it away; the PARENT role ends with the last link
 *   POST /:id/login/reset    send a password reset link to the login's own email/phone
 *
 * The same email on two guardian rows (one parent, two children at the school) is one login.
 */
export function guardiansRoutes({ store, config, notifier }: Deps) {
  const r = new Hono<AppEnv>();

  const inviteUrl = async (userId: string) =>
    `${config.publicUrl}/accept-invite?token=${encodeURIComponent(await signInvite(userId, config.sessionSecret))}`;

  /** The guardian and their student, or 404 when either is missing or out of reach. */
  async function load(c: Parameters<typeof guard>[0], id: string) {
    const g = guard(c);
    const [guardians, students] = await Promise.all([store.all('guardians'), store.all('students')]);
    const gd = guardians.find((x) => x.id === id);
    const s = gd && students.find((x) => x.id === gd.studentId);
    if (!gd || !s || !g.can('students.view', studentTarget(s))) throw notFound('No such guardian.');
    return { gd, s, guardians };
  }

  r.post('/:id/login', async (c) => {
    const g = guard(c);
    g.require('parents.manage', SCHOOL, "You can't give parents a login.");
    const { email, sendBy } = await readBody(c, parentLoginInput);
    if (sendBy && !notifier.has(sendBy)) throw conflict(`${CHANNEL_LABEL[sendBy]} is not set up on this server. Copy the link instead.`);
    const settings = await getSettings(store, config);

    const result = await store.exclusive(async () => {
      const { gd, s, guardians } = await load(c, c.req.param('id'));
      // Where the link goes, checked before anything changes.
      const sendTo = !sendBy ? null : sendBy === 'EMAIL' ? email : notifier.phone(gd.phone);
      if (sendBy && !sendTo) throw badRequest(`${gd.name} has no phone number a message can go to. Add one to the student's profile, or copy the link.`);
      const [users, userRoles] = await Promise.all([store.all('users'), store.all('user_roles')]);
      const now = new Date().toISOString();

      const linked = gd.userId ? users.find((u) => u.id === gd.userId) : undefined;
      if (linked) {
        // Only a login that was never used can be sent again; anything else is removed first.
        if (linked.status === 'INVITED' && linked.email.toLowerCase() === email) {
          const sent = sendBy && sendTo ? await queueInvite(store, { user: linked, channel: sendBy, to: sendTo, toName: gd.name, schoolName: settings.schoolName, actorId: g.actor.userId, now: new Date(), studentId: s.id }) : null;
          return { user: linked, gd, s, created: false, linkedExisting: false, sent };
        }
        if (linked.status === 'INVITED') throw conflict(`${gd.name} already has an invite for ${linked.email}. Remove that login first to use another email.`);
        throw conflict(`${gd.name} already has a parent login (${linked.email}).`);
      }

      let user = users.find((u) => u.email.toLowerCase() === email);
      if (user?.status === 'SUSPENDED') throw conflict(`${email} belongs to a suspended account. Whoever manages staff can turn it back on.`);
      if (user && guardians.some((x) => x.studentId === s.id && x.userId === user!.id)) {
        throw conflict(`${email} is already the login of another guardian of ${s.firstName}.`);
      }
      const created = !user;
      if (!user) {
        user = {
          id: newId('usr'),
          email,
          name: gd.name,
          phone: gd.phone,
          passwordHash: '',
          status: 'INVITED',
          createdAt: now,
          createdBy: g.actor.userId,
          lastLoginAt: '',
          sessionVersion: 0,
        } satisfies UserRow;
        await store.insert('users', [user]);
      }
      if (!activeRolesOf(userRoles, user.id).includes('PARENT')) {
        await store.insert('user_roles', [{ id: newId('ur'), userId: user.id, role: 'PARENT', validFrom: now, validTo: '', assignedBy: g.actor.userId, assignedAt: now }]);
      }
      await store.update('guardians', gd.id, { userId: user.id, ...(gd.email ? {} : { email }) });
      // An account that already signs in needs no link.
      const sent =
        sendBy && sendTo && user.status === 'INVITED'
          ? await queueInvite(store, { user, channel: sendBy, to: sendTo, toName: gd.name, schoolName: settings.schoolName, actorId: g.actor.userId, now: new Date(), studentId: s.id })
          : null;
      return { user, gd, s, created, linkedExisting: !created, sent };
    });

    const { user, gd, s } = result;
    await audit(store, {
      actorId: g.actor.userId,
      action: 'parent.login',
      entity: 'guardian',
      entityId: gd.id,
      before: null,
      after: { studentId: s.id, userId: user.id, email: user.email, status: user.status, roles: ['PARENT'], created: result.created, channel: result.sent?.channel },
    });
    if (result.sent) notifier.poke();
    return c.json(
      {
        email: user.email,
        status: user.status,
        // An account that already signs in (a parent of an older child, or a teacher) just gains the child.
        linkedExisting: result.linkedExisting,
        inviteUrl: user.status === 'INVITED' ? await inviteUrl(user.id) : null,
        sent: result.sent ? { channel: result.sent.channel, to: result.sent.channel === 'EMAIL' ? result.sent.to : maskPhone(result.sent.to) } : null,
      },
      result.created ? 201 : 200
    );
  });

  r.post('/:id/login/remove', async (c) => {
    const g = guard(c);
    g.require('parents.manage', SCHOOL, "You can't remove parent logins.");
    await readBody(c, emptyInput);

    const result = await store.exclusive(async () => {
      const { gd, s } = await load(c, c.req.param('id'));
      if (!gd.userId) throw conflict(`${gd.name} has no parent login.`);
      await store.update('guardians', gd.id, { userId: '' });
      const ended = await endParentRoleIfUnlinked(store, [gd.userId]);
      return { gd, s, userId: gd.userId, roleEnded: ended.length > 0 };
    });

    await audit(store, {
      actorId: g.actor.userId,
      action: 'parent.remove',
      entity: 'guardian',
      entityId: result.gd.id,
      before: { studentId: result.s.id, userId: result.userId },
      after: { studentId: result.s.id, roleEnded: result.roleEnded },
    });
    return c.json({ ok: true });
  });

  r.post('/:id/login/reset', async (c) => {
    const g = guard(c);
    g.require('parents.manage', SCHOOL, "You can't send parents a reset link.");
    const { sendBy } = await readBody(c, sendResetInput);
    if (!notifier.has(sendBy)) throw conflict(`${CHANNEL_LABEL[sendBy]} is not set up on this server.`);
    const { schoolName } = await getSettings(store, config);

    const result = await store.exclusive(async () => {
      const { gd, s } = await load(c, c.req.param('id'));
      const [users, userRoles] = await Promise.all([store.all('users'), store.all('user_roles')]);
      const user = gd.userId ? users.find((u) => u.id === gd.userId) : undefined;
      if (!user) throw conflict(`${gd.name} has no parent login.`);
      // A teacher who is also a parent is reset by whoever manages staff, not from here.
      if (activeRolesOf(userRoles, user.id).some((r) => STAFF_ROLE_KEYS.includes(r))) {
        throw forbidden(`${user.email} is also a staff login. Send the reset link from the Staff page.`);
      }
      if (user.status !== 'ACTIVE' || !user.passwordHash) throw conflict(`${gd.name} hasn't set a password yet. Send a new invite instead.`);
      const where = notifier.resetAddress(user, sendBy);
      if (!where) throw badRequest(`${gd.name}'s login has no phone number a message can go to.`);
      const sent = await queueReset(store, { user, ...where, schoolName, actorId: g.actor.userId, now: new Date() });
      if (!sent) throw conflict(`A reset link went to ${gd.name} a few minutes ago. Ask them to check their messages.`);
      return { gd, s, user, sent };
    });

    await audit(store, {
      actorId: g.actor.userId,
      action: 'parent.reset_sent',
      entity: 'guardian',
      entityId: result.gd.id,
      before: null,
      after: { studentId: result.s.id, userId: result.user.id, kind: 'RESET', channel: result.sent.channel },
    });
    notifier.poke();
    const { channel, to } = result.sent;
    return c.json({ sent: { channel, to: channel === 'EMAIL' ? to : maskPhone(to) } });
  });

  return r;
}
