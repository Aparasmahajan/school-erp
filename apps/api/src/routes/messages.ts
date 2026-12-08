import { Hono } from 'hono';
import { emptyInput, maskPhone, type MessageRow } from '@school/core';
import { SCHOOL, audit, guard, sectionLabels, type AppEnv, type Deps } from '../context';
import { conflict, notFound } from '../lib/errors';
import { readBody } from '../lib/http';
import { render } from '../notify/templates';

const STATUSES = ['QUEUED', 'SENT', 'FAILED', 'CANCELLED'] as const;
const LIMIT = 300;

/**
 * The message log (outbox and history).
 *
 *   GET  /channels      which of SMS, WhatsApp and email this server can send
 *   GET  /              the latest messages, newest first (?status=&kind=)
 *   POST /:id/retry     send a FAILED message again
 *   POST /:id/cancel    stop a QUEUED message
 */
export function messagesRoutes({ store, notifier }: Deps) {
  const r = new Hono<AppEnv>();

  // Not personal data: lets screens offer only the channels that work.
  r.get('/channels', (c) => c.json({ channels: notifier.channels() }));

  r.get('/', async (c) => {
    const g = guard(c);
    g.require('messages.view', SCHOOL, "You can't see the message log.");
    const status = c.req.query('status') ?? '';
    const kind = c.req.query('kind') ?? '';
    const [messages, students, sections, classes] = await Promise.all([
      store.all('messages'),
      store.all('students'),
      store.all('sections'),
      store.all('classes'),
    ]);
    const labels = sectionLabels(sections, classes);
    const studentById = new Map(students.map((s) => [s.id, s]));
    const matching = messages
      .filter((m) => (!status || m.status === status) && (!kind || m.kind === kind))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<(typeof STATUSES)[number], number>;
    for (const m of messages) if (!kind || m.kind === kind) counts[m.status] += 1;

    return c.json({
      channels: notifier.channels(),
      counts,
      total: matching.length,
      messages: matching.slice(0, LIMIT).map((m) => {
        const s = m.studentId ? studentById.get(m.studentId) : undefined;
        return {
          id: m.id,
          kind: m.kind,
          channel: m.channel,
          // Phone numbers are masked here, as in every list; the profile has the full number.
          to: m.channel === 'EMAIL' ? m.to : maskPhone(m.to),
          toName: m.toName,
          student: s ? { id: s.id, name: `${s.firstName} ${s.lastName}`.trim(), sectionLabel: labels.get(s.sectionId) ?? '' } : null,
          text: render(m.kind, { ...(m.params ?? {}), link: '(sign-in link)' }).text,
          status: m.status,
          attempts: m.attempts ?? 0,
          error: m.error,
          sendAfter: m.sendAfter,
          sentAt: m.sentAt,
          createdAt: m.createdAt,
        };
      }),
    });
  });

  async function change(c: Parameters<typeof guard>[0], action: 'retry' | 'cancel') {
    const g = guard(c);
    g.require('messages.view', SCHOOL, "You can't change messages.");
    await readBody(c, emptyInput);
    const id = c.req.param('id') ?? '';
    const before = await store.exclusive(async () => {
      const m = (await store.all('messages')).find((x) => x.id === id);
      if (!m) throw notFound('No such message.');
      const now = new Date().toISOString();
      let patch: Partial<MessageRow>;
      if (action === 'retry') {
        if (m.status !== 'FAILED') throw conflict('Only a message that failed can be sent again.');
        if (m.kind === 'ABSENT') throw conflict("An absence message is only for the day it's about; it isn't sent again.");
        patch = { status: 'QUEUED', attempts: 0, error: '', sendAfter: now, updatedAt: now };
      } else {
        if (m.status !== 'QUEUED') throw conflict('Only a message that is waiting can be stopped.');
        patch = { status: 'CANCELLED', error: 'Stopped by the school.', updatedAt: now };
      }
      await store.update('messages', id, patch);
      return m;
    });
    await audit(store, {
      actorId: g.actor.userId,
      action: `message.${action}`,
      entity: 'message',
      entityId: id,
      before: { status: before.status },
      after: { status: action === 'retry' ? 'QUEUED' : 'CANCELLED', kind: before.kind, channel: before.channel },
    });
    if (action === 'retry') notifier.poke();
    return c.json({ ok: true });
  }

  r.post('/:id/retry', (c) => change(c, 'retry'));
  r.post('/:id/cancel', (c) => change(c, 'cancel'));

  return r;
}
