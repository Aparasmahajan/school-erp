import { z } from 'zod';
import { isValidTimeZone } from '@school/core';

/**
 * Configuration is validated once at start-up and the process refuses to run when anything
 * important is missing. The old ERP fell back to a hard-coded JWT secret when
 * NEXTAUTH_SECRET was unset, which let anyone forge an admin login; there are no such
 * fallbacks here.
 */

const PLACEHOLDER = /change.?me|replace|your[-_ ]|example|placeholder/i;

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  SESSION_SECRET: z
    .string({ error: 'SESSION_SECRET is not set. Run `npm run setup:env` from the repo root to create one.' })
    .min(32, 'SESSION_SECRET must be at least 32 characters. Run `npm run setup:env` to generate one.')
    .refine((s) => !PLACEHOLDER.test(s), 'SESSION_SECRET still looks like a placeholder. Generate a random one.'),
  STORAGE: z.enum(['sheets', 'file', 'memory']).default('file'),
  DATA_FILE: z.string().default('.data/school.json'),
  GOOGLE_SHEETS_SPREADSHEET_ID: z.string().optional(),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().optional(),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: z.string().optional(),
  SHEETS_CACHE_SECONDS: z.coerce.number().min(0).max(3600).default(60),
  PUBLIC_URL: z.url().default('http://localhost:5173'),
  ALLOWED_ORIGINS: z.string().default('tauri://localhost,http://tauri.localhost,https://tauri.localhost'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  WEB_DIST: z.string().optional(),
  DEMO_SEED: z.enum(['true', 'false']).default('false'),
  DEFAULT_TIMEZONE: z.string().default('Asia/Kolkata'),
  // Reporting to the vendor's Control console (optional).
  CONTROL_URL: z.url().optional(),
  CONTROL_SCHOOL_ID: z.string().optional(),
  CONTROL_INSTALL_KEY: z.string().optional(),
  TELEMETRY_HEARTBEAT_SECONDS: z.coerce.number().int().min(30).max(86_400).default(300),
  TELEMETRY_FLUSH_SECONDS: z.coerce.number().int().min(1).max(3600).default(15),
  TELEMETRY_OUTBOX: z.string().default('.data/control-outbox.json'),
  // Messages to parents and staff (all optional; a channel with no provider is off).
  SMS_PROVIDER: z.enum(['twilio', 'log']).optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM: z.string().optional(),
  WHATSAPP_PROVIDER: z.enum(['meta', 'log']).optional(),
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_LANGUAGE: z.string().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, 'WHATSAPP_LANGUAGE looks like en or en_US.').default('en'),
  EMAIL_PROVIDER: z.enum(['smtp', 'log']).optional(),
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  PHONE_COUNTRY_CODE: z.string().regex(/^\d{1,3}$/, 'PHONE_COUNTRY_CODE is digits only, like 91.').default('91'),
});

export type SmsConfig = { provider: 'twilio'; accountSid: string; authToken: string; from: string } | { provider: 'log' };
export type WhatsAppConfig = { provider: 'meta'; token: string; phoneNumberId: string; language: string } | { provider: 'log'; language: string };
export type EmailConfig = { provider: 'smtp'; url: string; from: string } | { provider: 'log' };

export interface Config {
  env: 'development' | 'production' | 'test';
  port: number;
  sessionSecret: string;
  storage: 'sheets' | 'file' | 'memory';
  dataFile: string;
  sheets?: { spreadsheetId: string; clientEmail: string; privateKey: string; cacheSeconds: number };
  publicUrl: string;
  allowedOrigins: string[];
  cookieSecure: boolean;
  webDist?: string;
  demoSeed: boolean;
  defaultTimezone: string;
  /** Set when this school reports to a Control console. */
  control?: {
    url: string;
    schoolId: string;
    installKey: string;
    heartbeatSeconds: number;
    flushSeconds: number;
    outboxPath: string;
  };
  /** Message channels. One left out is not set up. */
  notify: {
    sms?: SmsConfig;
    whatsapp?: WhatsAppConfig;
    email?: EmailConfig;
    /** Added to 10-digit local phone numbers. */
    countryCode: string;
  };
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Treat empty strings as unset so `KEY=` in a .env file means "not provided".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    throw new ConfigError(
      'The API cannot start:\n' + parsed.error.issues.map((i) => `  - ${i.message}`).join('\n')
    );
  }
  const e = parsed.data;

  let sheets: Config['sheets'];
  if (e.STORAGE === 'sheets') {
    const missing = [
      ['GOOGLE_SHEETS_SPREADSHEET_ID', e.GOOGLE_SHEETS_SPREADSHEET_ID],
      ['GOOGLE_SERVICE_ACCOUNT_EMAIL', e.GOOGLE_SERVICE_ACCOUNT_EMAIL],
      ['GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY', e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY],
    ].filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) throw new ConfigError(`STORAGE=sheets needs ${missing.join(', ')}.`);
    sheets = {
      spreadsheetId: e.GOOGLE_SHEETS_SPREADSHEET_ID!,
      clientEmail: e.GOOGLE_SERVICE_ACCOUNT_EMAIL!,
      privateKey: e.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY!,
      cacheSeconds: e.SHEETS_CACHE_SECONDS,
    };
  }

  const demoSeed = e.DEMO_SEED === 'true';
  if (demoSeed && e.NODE_ENV === 'production') {
    throw new ConfigError('DEMO_SEED cannot be on in production: it creates logins with a published password.');
  }
  if (!isValidTimeZone(e.DEFAULT_TIMEZONE)) throw new ConfigError(`DEFAULT_TIMEZONE "${e.DEFAULT_TIMEZONE}" is not a time zone.`);

  let control: Config['control'];
  if (e.CONTROL_URL) {
    if (!e.CONTROL_SCHOOL_ID || !e.CONTROL_INSTALL_KEY) {
      throw new ConfigError('CONTROL_URL is set, so CONTROL_SCHOOL_ID and CONTROL_INSTALL_KEY are needed too (from the Control console).');
    }
    const url = new URL(e.CONTROL_URL);
    const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (e.NODE_ENV === 'production' && url.protocol !== 'https:' && !local) {
      throw new ConfigError('CONTROL_URL must use https:// in production; the install key would otherwise travel in clear text.');
    }
    if (e.NODE_ENV === 'production' && e.CONTROL_INSTALL_KEY.startsWith('ik_demo')) {
      throw new ConfigError('CONTROL_INSTALL_KEY is the published demo key; get a real one from the Control console.');
    }
    control = {
      url: e.CONTROL_URL.replace(/\/$/, ''),
      schoolId: e.CONTROL_SCHOOL_ID,
      installKey: e.CONTROL_INSTALL_KEY,
      heartbeatSeconds: e.TELEMETRY_HEARTBEAT_SECONDS,
      flushSeconds: e.TELEMETRY_FLUSH_SECONDS,
      outboxPath: e.TELEMETRY_OUTBOX,
    };
  }

  const need = (what: string, keys: [string, string | undefined][]) => {
    const missing = keys.filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) throw new ConfigError(`${what} needs ${missing.join(', ')}.`);
  };
  // The log provider writes messages to this console instead of sending them. In the demo
  // school it is the default, so the screens work without an SMS account.
  const fallback = demoSeed ? ('log' as const) : undefined;
  const smsProvider = e.SMS_PROVIDER ?? fallback;
  const waProvider = e.WHATSAPP_PROVIDER ?? fallback;
  const emailProvider = e.EMAIL_PROVIDER ?? fallback;
  if (e.NODE_ENV === 'production' && [smsProvider, waProvider, emailProvider].includes('log')) {
    throw new ConfigError('The "log" message provider only writes messages to the console; it cannot be used in production.');
  }
  let sms: SmsConfig | undefined;
  if (smsProvider === 'twilio') {
    need('SMS_PROVIDER=twilio', [['TWILIO_ACCOUNT_SID', e.TWILIO_ACCOUNT_SID], ['TWILIO_AUTH_TOKEN', e.TWILIO_AUTH_TOKEN], ['TWILIO_FROM', e.TWILIO_FROM]]);
    sms = { provider: 'twilio', accountSid: e.TWILIO_ACCOUNT_SID!, authToken: e.TWILIO_AUTH_TOKEN!, from: e.TWILIO_FROM! };
  } else if (smsProvider === 'log') sms = { provider: 'log' };
  let whatsapp: WhatsAppConfig | undefined;
  if (waProvider === 'meta') {
    need('WHATSAPP_PROVIDER=meta', [['WHATSAPP_TOKEN', e.WHATSAPP_TOKEN], ['WHATSAPP_PHONE_NUMBER_ID', e.WHATSAPP_PHONE_NUMBER_ID]]);
    whatsapp = { provider: 'meta', token: e.WHATSAPP_TOKEN!, phoneNumberId: e.WHATSAPP_PHONE_NUMBER_ID!, language: e.WHATSAPP_LANGUAGE };
  } else if (waProvider === 'log') whatsapp = { provider: 'log', language: e.WHATSAPP_LANGUAGE };
  let email: EmailConfig | undefined;
  if (emailProvider === 'smtp') {
    need('EMAIL_PROVIDER=smtp', [['SMTP_URL', e.SMTP_URL], ['EMAIL_FROM', e.EMAIL_FROM]]);
    let url: URL;
    try {
      url = new URL(e.SMTP_URL!);
    } catch {
      throw new ConfigError('SMTP_URL looks like smtps://user:password@smtp.example.org:465.');
    }
    if (!['smtp:', 'smtps:'].includes(url.protocol)) throw new ConfigError('SMTP_URL must start with smtp:// or smtps://.');
    email = { provider: 'smtp', url: e.SMTP_URL!, from: e.EMAIL_FROM! };
  } else if (emailProvider === 'log') email = { provider: 'log' };

  return {
    notify: { sms, whatsapp, email, countryCode: e.PHONE_COUNTRY_CODE },
    control,
    env: e.NODE_ENV,
    port: e.PORT,
    sessionSecret: e.SESSION_SECRET,
    storage: e.STORAGE,
    dataFile: e.DATA_FILE,
    sheets,
    publicUrl: e.PUBLIC_URL.replace(/\/$/, ''),
    allowedOrigins: e.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    cookieSecure: e.COOKIE_SECURE ? e.COOKIE_SECURE === 'true' : e.NODE_ENV === 'production',
    webDist: e.WEB_DIST,
    demoSeed,
    defaultTimezone: e.DEFAULT_TIMEZONE,
  };
}
