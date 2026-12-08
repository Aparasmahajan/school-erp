import nodemailer from 'nodemailer';
import type { MessageChannel, MessageKind } from '@school/core';
import type { Config, EmailConfig, SmsConfig, WhatsAppConfig } from '../config';
import { TEMPLATES, type Rendered } from './templates';

export interface Outgoing extends Rendered {
  id: string;
  kind: MessageKind;
  channel: MessageChannel;
  /** "+919829041962" or an email address. */
  to: string;
}

export interface Sender {
  /** True when messages only go to the server's console (development). */
  readonly test: boolean;
  /** Resolves with the provider's id for the message. Throws SendError. */
  send(m: Outgoing): Promise<string>;
}

export type Senders = Partial<Record<MessageChannel, Sender>>;

/** `permanent`: trying again won't help (bad number, template not approved, wrong key). */
export class SendError extends Error {
  constructor(message: string, readonly permanent: boolean) {
    super(message);
    this.name = 'SendError';
  }
}

const TIMEOUT_MS = 15_000;

/** HTTP status → whether a retry could work. 429 and 5xx are worth retrying; other 4xx aren't. */
const permanentStatus = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;

async function post(url: string, init: RequestInit): Promise<{ status: number; body: any }> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new SendError(`Could not reach the provider (${(err as Error).name === 'TimeoutError' ? 'timed out' : 'network error'}).`, false);
  }
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

/** Twilio's Messages API (works for India with a DLT-registered sender and templates). */
export function twilioSms(cfg: Extract<SmsConfig, { provider: 'twilio' }>): Sender {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`;
  const auth = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString('base64');
  return {
    test: false,
    async send(m) {
      const { status, body } = await post(url, {
        headers: { authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: m.to, From: cfg.from, Body: m.text }),
      });
      if (status >= 200 && status < 300 && body?.sid) return String(body.sid);
      throw new SendError(`SMS provider refused it (${status}${body?.code ? `, code ${body.code}` : ''}): ${String(body?.message ?? 'no reason given').slice(0, 160)}`, permanentStatus(status));
    },
  };
}

/** WhatsApp Cloud API. Business-started chats must use an approved template. */
export function metaWhatsApp(cfg: Extract<WhatsAppConfig, { provider: 'meta' }>): Sender {
  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`;
  return {
    test: false,
    async send(m) {
      const { status, body } = await post(url, {
        headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: m.to.replace(/^\+/, ''),
          type: 'template',
          template: {
            name: TEMPLATES[m.kind].whatsapp,
            language: { code: cfg.language },
            components: [{ type: 'body', parameters: m.values.map((text) => ({ type: 'text', text })) }],
          },
        }),
      });
      const id = body?.messages?.[0]?.id;
      if (status >= 200 && status < 300 && id) return String(id);
      const e = body?.error;
      throw new SendError(`WhatsApp refused it (${status}${e?.code ? `, code ${e.code}` : ''}): ${String(e?.message ?? 'no reason given').slice(0, 160)}`, permanentStatus(status));
    },
  };
}

export function smtpEmail(cfg: Extract<EmailConfig, { provider: 'smtp' }>): Sender {
  const transport = nodemailer.createTransport(cfg.url);
  return {
    test: false,
    async send(m) {
      try {
        const info = await transport.sendMail({ from: cfg.from, to: m.to, subject: m.subject, text: m.text });
        return String(info.messageId ?? '');
      } catch (err) {
        const code = (err as { responseCode?: number }).responseCode;
        // SMTP 5xx replies are final (no such mailbox, refused); 4xx and connection errors pass.
        throw new SendError(`Email server refused it${code ? ` (${code})` : ''}: ${(err as Error).message.slice(0, 160)}`, typeof code === 'number' && code >= 500);
      }
    },
  };
}

/** Development only: print the message instead of sending it. */
export function logSender(channel: MessageChannel): Sender {
  return {
    test: true,
    async send(m) {
      console.log(`[messages] ${channel} to ${m.to}: ${m.text}`);
      return `log_${m.id}`;
    },
  };
}

export function sendersFromConfig(config: Config): Senders {
  const { sms, whatsapp, email } = config.notify;
  const out: Senders = {};
  if (sms) out.SMS = sms.provider === 'twilio' ? twilioSms(sms) : logSender('SMS');
  if (whatsapp) out.WHATSAPP = whatsapp.provider === 'meta' ? metaWhatsApp(whatsapp) : logSender('WHATSAPP');
  if (email) out.EMAIL = email.provider === 'smtp' ? smtpEmail(email) : logSender('EMAIL');
  return out;
}
