import type { MessageKind } from '@school/core';

/**
 * The fixed wording of every message. SMS in India must match a DLT-registered template
 * word for word, and WhatsApp business messages must use a template Meta has approved, so
 * schools register exactly these texts (see docs/NOTIFICATIONS.md) and the variables are
 * filled in, in this order, when a message is sent.
 */
export interface Template {
  /** The WhatsApp template's name in the school's WhatsApp Business account. */
  whatsapp: string;
  /** Named parameters, in the order of {{1}}, {{2}}… */
  keys: readonly string[];
  subject: string;
  text: string;
}

export const TEMPLATES: Record<MessageKind, Template> = {
  ABSENT: {
    whatsapp: 'school_absent',
    keys: ['name', 'student', 'section', 'date', 'school'],
    subject: '{{2}} is absent today',
    text: 'Dear {{1}}, {{2}} ({{3}}) is absent from school today, {{4}}. If you did not expect this, please call the school. - {{5}}',
  },
  FEES_DUE: {
    whatsapp: 'school_fees_due',
    keys: ['name', 'amount', 'student', 'section', 'since', 'school'],
    subject: 'Fees overdue for {{3}}',
    text: 'Dear {{1}}, fees of Rs {{2}} for {{3}} ({{4}}) are overdue since {{5}}. Please pay at the school office. - {{6}}',
  },
  INVITE: {
    whatsapp: 'school_invite',
    keys: ['name', 'school', 'link'],
    subject: 'Your login for {{2}}',
    text: 'Dear {{1}}, {{2}} has made you a login for its school app. Set your password within 7 days: {{3}}',
  },
  RESET: {
    whatsapp: 'school_password_reset',
    keys: ['name', 'school', 'link'],
    subject: 'Reset your password for {{2}}',
    text: 'Dear {{1}}, use this link within 1 hour to set a new password for the {{2}} school app: {{3}} If you did not ask for this, ignore this message.',
  },
};

export interface Rendered {
  subject: string;
  text: string;
  /** The values for {{1}}, {{2}}… (WhatsApp template parameters). */
  values: string[];
}

/**
 * Variables are single-line (providers refuse newlines in template values) and names are
 * kept short. A link is never shortened: a cut link doesn't work.
 */
const clean = (v: string | undefined, key: string) => {
  const line = (v ?? '').replace(/\s+/g, ' ').trim();
  return key === 'link' ? line : line.slice(0, 120);
};

export function render(kind: MessageKind, params: Record<string, string>): Rendered {
  const t = TEMPLATES[kind];
  const values = t.keys.map((k) => clean(params[k], k));
  const fill = (s: string) => s.replace(/\{\{(\d+)\}\}/g, (_, n: string) => values[Number(n) - 1] ?? '');
  return { subject: fill(t.subject), text: fill(t.text), values };
}

/** "2026-12-08" -> "8 Dec 2026". */
export function longDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

/** 12500 -> "12,500" (Indian grouping). */
export function rupees(amount: number): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(amount);
}
