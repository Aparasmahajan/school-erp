import {
  newId,
  todayIn,
  toE164,
  type GuardianRow,
  type MarkStatus,
  type MessageChannel,
  type MessageKind,
  type MessageRow,
  type SchoolSettings,
  type StudentRow,
  type UserRow,
} from '@school/core';
import { RESET_TTL_MINUTES, signInvite, signReset } from '../auth/tokens';
import type { Config } from '../config';
import { getSettings } from '../context';
import type { Store } from '../store';
import { SendError, type Senders } from './senders';
import { longDate, render } from './templates';

export type ChannelState = 'on' | 'test' | 'off';
export type ChannelStates = Record<MessageChannel, ChannelState>;

/** Waits before the 2nd, 3rd, 4th and 5th try. After the 5th the message is FAILED. */
const RETRY_MINUTES = [1, 5, 30, 120];
const MAX_ATTEMPTS = RETRY_MINUTES.length + 1;
/**
 * Messages handled per pass. Each result is one row update, which on Google Sheets is a
 * read and a write; Sheets allows about 60 requests a minute, shared with everyone using
 * the app. So on Sheets a pass sends 10 and the next waits for the timer (about 20 a
 * minute); elsewhere passes follow each other until nothing is due.
 */
const BATCH = { sheets: 10, other: 20 };

export const CHANNEL_LABEL: Record<MessageChannel, string> = { SMS: 'SMS', WHATSAPP: 'WhatsApp', EMAIL: 'Email' };

export interface DeliveryResult {
  sent: number;
  failed: number;
  retrying: number;
  cancelled: number;
}

/**
 * The outbox. Routes add QUEUED rows to the `messages` table (inside their own
 * `store.exclusive`), and this sends the ones that are due, one pass at a time, retrying
 * what the provider couldn't take yet. One API process per school, so one sender.
 *
 * Just before sending it checks the message is still wanted: an absence that was
 * corrected, a child put on approved leave, or an invite already used is cancelled.
 */
export class Notifier {
  private running = false;
  private again = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: Store,
    private readonly config: Config,
    readonly senders: Senders,
    private readonly opts: { intervalMs?: number; now?: () => Date } = {}
  ) {}

  private now(): Date {
    return this.opts.now ? this.opts.now() : new Date();
  }

  channels(): ChannelStates {
    const state = (ch: MessageChannel): ChannelState => (!this.senders[ch] ? 'off' : this.senders[ch]!.test ? 'test' : 'on');
    return { SMS: state('SMS'), WHATSAPP: state('WHATSAPP'), EMAIL: state('EMAIL') };
  }

  has(channel: MessageChannel): boolean {
    return Boolean(this.senders[channel]);
  }

  /** How parents are messaged: the school's choice when it is set up, otherwise the other phone channel. */
  parentChannel(settings: Pick<SchoolSettings, 'parentChannel'>): 'SMS' | 'WHATSAPP' | null {
    const other = settings.parentChannel === 'SMS' ? 'WHATSAPP' : 'SMS';
    if (this.has(settings.parentChannel)) return settings.parentChannel;
    return this.has(other) ? other : null;
  }

  phone(raw: string): string | null {
    return toE164(raw, this.config.notify.countryCode);
  }

  /** Where a reset link for this person can go: their email first, then their phone. */
  resetAddress(user: Pick<UserRow, 'email' | 'phone'>, only?: MessageChannel): { channel: MessageChannel; to: string } | null {
    const phone = this.phone(user.phone);
    const options: { channel: MessageChannel; to: string | null }[] = [
      { channel: 'EMAIL', to: user.email || null },
      { channel: 'SMS', to: phone },
      { channel: 'WHATSAPP', to: phone },
    ];
    const pick = options.find((o) => (!only || o.channel === only) && o.to && this.has(o.channel));
    return pick ? { channel: pick.channel, to: pick.to! } : null;
  }

  /** Send due messages every `intervalMs` (30 s by default) until stopped. */
  start(): void {
    this.timer = setInterval(() => this.poke(), this.opts.intervalMs ?? 30_000);
    this.timer.unref();
    this.poke();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Start a pass now, if the sender is running (not in tests, which call deliverDue). */
  poke(): void {
    if (!this.timer) return;
    void this.deliverDue().catch((err) => console.error('[messages] delivery pass failed:', err));
  }

  /** One pass: send what is due. Returns what happened, for tests and logs. */
  async deliverDue(): Promise<DeliveryResult> {
    const result: DeliveryResult = { sent: 0, failed: 0, retrying: 0, cancelled: 0 };
    if (this.running) {
      this.again = true;
      return result;
    }
    this.running = true;
    try {
      const nowIso = this.now().toISOString();
      const due = (await this.store.all('messages'))
        .filter((m) => m.status === 'QUEUED' && m.sendAfter <= nowIso)
        .sort((a, b) => a.sendAfter.localeCompare(b.sendAfter))
        .slice(0, this.store.kind === 'sheets' ? BATCH.sheets : BATCH.other);
      if (!due.length) return result;

      const [settings, users, attendance, leave] = await Promise.all([
        getSettings(this.store, this.config),
        this.store.all('users'),
        this.store.all('attendance'),
        this.store.all('leave_requests'),
      ]);
      const today = todayIn(settings.timezone, this.now());

      for (const m of due) {
        const patch = await this.attempt(m, { settings, users, attendance, leave, today });
        if (patch.status === 'SENT') result.sent += 1;
        else if (patch.status === 'FAILED') result.failed += 1;
        else if (patch.status === 'CANCELLED') result.cancelled += 1;
        else result.retrying += 1;
        await this.store.exclusive(async () => {
          const current = (await this.store.all('messages')).find((x) => x.id === m.id);
          // A message cancelled while it was being sent still went: record that it did.
          if (current && (current.status === 'QUEUED' || patch.status === 'SENT')) await this.store.update('messages', m.id, patch);
        });
      }
      if (this.store.kind !== 'sheets' && due.length === BATCH.other) this.again = true;
      return result;
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        this.poke();
      }
    }
  }

  private async attempt(
    m: MessageRow,
    ctx: {
      settings: SchoolSettings;
      users: UserRow[];
      attendance: { date: string; marks: Record<string, MarkStatus> | null }[];
      leave: { studentId: string; status: string; fromDate: string; toDate: string }[];
      today: string;
    }
  ): Promise<Partial<MessageRow>> {
    const now = this.now();
    const updatedAt = now.toISOString();
    const cancel = (error: string): Partial<MessageRow> => ({ status: 'CANCELLED', error, updatedAt });
    const params = { ...(m.params ?? {}) };

    if (m.kind === 'ABSENT') {
      const date = m.refKey.split(':')[2] ?? '';
      if (date !== ctx.today) return cancel('Not sent on the day of the absence.');
      if (!ctx.settings.absenceMessages) return cancel('Absence messages were turned off.');
      const mark = ctx.attendance.find((a) => a.date === date && a.marks && m.studentId in a.marks)?.marks?.[m.studentId];
      if (mark !== 'A') return cancel('No longer marked absent.');
      if (ctx.leave.some((l) => l.studentId === m.studentId && l.status === 'APPROVED' && l.fromDate <= date && date <= l.toDate)) {
        return cancel('On approved leave.');
      }
    }
    if (m.kind === 'INVITE') {
      const user = ctx.users.find((u) => u.id === m.userId);
      if (!user || user.status !== 'INVITED' || user.passwordHash) return cancel('They have already set a password.');
      params.link = `${this.config.publicUrl}/accept-invite?token=${encodeURIComponent(await signInvite(user.id, this.config.sessionSecret))}`;
    }
    if (m.kind === 'RESET') {
      const user = ctx.users.find((u) => u.id === m.userId);
      if (!user || user.status !== 'ACTIVE' || !user.passwordHash) return cancel('This account is not active.');
      // Only ever to the person's own address as it is now, not one it was changed from.
      const own = m.channel === 'EMAIL' ? m.to.toLowerCase() === user.email.toLowerCase() : m.to === this.phone(user.phone);
      if (!own) return cancel('Their email or phone number has changed since this was asked for.');
      if (now.getTime() - Date.parse(m.createdAt) > RESET_TTL_MINUTES * 60_000) return cancel('Asked for over an hour ago. Ask for a new link.');
      // Made now, not stored: the message log never holds a working link.
      params.link = `${this.config.publicUrl}/reset-password?token=${encodeURIComponent(await signReset(user, this.config.sessionSecret))}`;
    }

    const attempts = (m.attempts ?? 0) + 1;
    const sender = this.senders[m.channel];
    if (!sender) return { status: 'FAILED', attempts, error: `${CHANNEL_LABEL[m.channel]} is not set up on this server.`, updatedAt };

    try {
      const ref = await sender.send({ id: m.id, kind: m.kind, channel: m.channel, to: m.to, ...render(m.kind, params) });
      return { status: 'SENT', attempts, sentAt: updatedAt, providerRef: ref, error: '', updatedAt };
    } catch (err) {
      const permanent = err instanceof SendError && err.permanent;
      const error = (err instanceof SendError ? err.message : 'Unexpected error while sending.').slice(0, 240);
      if (permanent || attempts >= MAX_ATTEMPTS) return { status: 'FAILED', attempts, error, updatedAt };
      const wait = RETRY_MINUTES[attempts - 1]!;
      return { status: 'QUEUED', attempts, error, sendAfter: new Date(now.getTime() + wait * 60_000).toISOString(), updatedAt };
    }
  }
}

export function newMessage(f: {
  kind: MessageKind;
  channel: MessageChannel;
  to: string;
  toName: string;
  studentId?: string;
  userId?: string;
  refKey: string;
  params: Record<string, string>;
  sendAfter: string;
  createdBy: string;
  createdAt: string;
}): MessageRow {
  return {
    id: newId('msg'),
    kind: f.kind,
    channel: f.channel,
    to: f.to,
    toName: f.toName,
    studentId: f.studentId ?? '',
    userId: f.userId ?? '',
    refKey: f.refKey,
    params: f.params,
    status: 'QUEUED',
    attempts: 0,
    sendAfter: f.sendAfter,
    sentAt: '',
    providerRef: '',
    error: '',
    createdBy: f.createdBy,
    createdAt: f.createdAt,
    updatedAt: f.createdAt,
  };
}

/** Who gets a message about a student: the primary guardian, else the first with a usable phone number. */
export function guardianToMessage(guardians: GuardianRow[], studentId: string, phone: (raw: string) => string | null) {
  const own = guardians.filter((g) => g.studentId === studentId).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  for (const gd of own) {
    const to = phone(gd.phone);
    if (to) return { gd, to };
  }
  return null;
}

/**
 * After a register is saved: queue a message for each newly absent student, and cancel the
 * waiting ones for students no longer marked absent. Call inside `store.exclusive`.
 * Absence messages are only for today's register; a past register changes nothing.
 */
export async function syncAbsences(
  store: Store,
  notifier: Notifier,
  a: {
    date: string;
    today: string;
    sectionLabel: string;
    marks: Record<string, MarkStatus>;
    students: StudentRow[];
    guardians: GuardianRow[];
    settings: SchoolSettings;
    actorId: string;
    now: Date;
  }
): Promise<{ queued: number; cancelled: number; noPhone: number; sendAt: string | null }> {
  const out = { queued: 0, cancelled: 0, noPhone: 0, sendAt: null as string | null };
  if (a.date !== a.today) return out;
  const nowIso = a.now.toISOString();
  const key = (studentId: string) => `ABSENT:${studentId}:${a.date}`;
  const ids = new Set(Object.keys(a.marks).map(key));
  const existing = new Map<string, MessageRow>();
  for (const m of await store.all('messages')) {
    if (m.kind === 'ABSENT' && ids.has(m.refKey) && m.status !== 'CANCELLED') existing.set(m.refKey, m);
  }

  for (const [studentId, mark] of Object.entries(a.marks)) {
    const m = existing.get(key(studentId));
    if (mark !== 'A' && m?.status === 'QUEUED') {
      await store.update('messages', m.id, { status: 'CANCELLED', error: 'Marked present before it was sent.', updatedAt: nowIso });
      out.cancelled += 1;
    }
  }

  const channel = notifier.parentChannel(a.settings);
  if (!a.settings.absenceMessages || !channel) return out;
  const sendAfter = new Date(a.now.getTime() + a.settings.absenceDelayMinutes * 60_000).toISOString();
  const rows: MessageRow[] = [];
  for (const [studentId, mark] of Object.entries(a.marks)) {
    if (mark !== 'A' || existing.has(key(studentId))) continue;
    const s = a.students.find((x) => x.id === studentId);
    if (!s) continue;
    const contact = guardianToMessage(a.guardians, studentId, (p) => notifier.phone(p));
    if (!contact) {
      out.noPhone += 1;
      continue;
    }
    rows.push(
      newMessage({
        kind: 'ABSENT',
        channel,
        to: contact.to,
        toName: contact.gd.name,
        studentId,
        refKey: key(studentId),
        params: { name: contact.gd.name, student: s.firstName, section: a.sectionLabel, date: longDate(a.date), school: a.settings.schoolName },
        sendAfter,
        createdBy: a.actorId,
        createdAt: nowIso,
      })
    );
  }
  if (rows.length) {
    await store.insert('messages', rows);
    out.queued = rows.length;
    out.sendAt = sendAfter;
  }
  return out;
}

/**
 * Queue an invite link for an account that hasn't set a password. A waiting invite for the
 * same person is replaced. The link itself is made when the message is sent. Call inside
 * `store.exclusive`.
 */
export async function queueInvite(
  store: Store,
  a: { user: UserRow; channel: MessageChannel; to: string; toName: string; schoolName: string; actorId: string; now: Date; studentId?: string }
): Promise<MessageRow> {
  const nowIso = a.now.toISOString();
  const refKey = `INVITE:${a.user.id}`;
  for (const m of await store.all('messages')) {
    if (m.refKey === refKey && m.status === 'QUEUED') {
      await store.update('messages', m.id, { status: 'CANCELLED', error: 'Replaced by a newer invite.', updatedAt: nowIso });
    }
  }
  const row = newMessage({
    kind: 'INVITE',
    channel: a.channel,
    to: a.to,
    toName: a.toName,
    userId: a.user.id,
    studentId: a.studentId,
    refKey,
    params: { name: a.toName, school: a.schoolName },
    sendAfter: nowIso,
    createdBy: a.actorId,
    createdAt: nowIso,
  });
  await store.insert('messages', [row]);
  return row;
}

/** How long after one reset message another can be asked for the same person. */
export const RESET_GAP_MINUTES = 5;

/**
 * Queue a password reset link to the person's own email or phone, unless one was asked for
 * in the last few minutes (returns null then: a stranger typing someone's email can't flood
 * them). The link itself is made when the message is sent. Call inside `store.exclusive`.
 */
export async function queueReset(
  store: Store,
  a: { user: UserRow; channel: MessageChannel; to: string; schoolName: string; actorId: string; now: Date }
): Promise<MessageRow | null> {
  const nowIso = a.now.toISOString();
  const refKey = `RESET:${a.user.id}`;
  const recent = new Date(a.now.getTime() - RESET_GAP_MINUTES * 60_000).toISOString();
  const earlier = (await store.all('messages')).filter((m) => m.refKey === refKey);
  if (earlier.some((m) => m.createdAt > recent && m.status !== 'CANCELLED' && m.status !== 'FAILED')) return null;
  for (const m of earlier) {
    if (m.status === 'QUEUED') await store.update('messages', m.id, { status: 'CANCELLED', error: 'Replaced by a newer reset link.', updatedAt: nowIso });
  }
  const row = newMessage({
    kind: 'RESET',
    channel: a.channel,
    to: a.to,
    toName: a.user.name,
    userId: a.user.id,
    refKey,
    params: { name: a.user.name, school: a.schoolName },
    sendAfter: nowIso,
    createdBy: a.actorId,
    createdAt: nowIso,
  });
  await store.insert('messages', [row]);
  return row;
}
