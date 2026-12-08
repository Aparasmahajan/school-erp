import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';
import { TEST_ENV } from './helpers';

describe('old ERP #5: no fallback secret', () => {
  it('refuses to start without SESSION_SECRET', () => {
    const { SESSION_SECRET: _omit, ...env } = TEST_ENV;
    expect(() => loadConfig(env)).toThrow(ConfigError);
    expect(() => loadConfig({ ...env, SESSION_SECRET: '' })).toThrow(ConfigError);
  });

  it('refuses a short or placeholder secret', () => {
    expect(() => loadConfig({ ...TEST_ENV, SESSION_SECRET: 'short' })).toThrow(/32 characters/);
    expect(() => loadConfig({ ...TEST_ENV, SESSION_SECRET: 'change-me-in-production-please-0123456789' })).toThrow(/placeholder/);
  });

  it('refuses demo logins in production', () => {
    expect(() => loadConfig({ ...TEST_ENV, NODE_ENV: 'production', DEMO_SEED: 'true' })).toThrow(/production/);
  });

  it('needs Google credentials when storage is sheets', () => {
    expect(() => loadConfig({ ...TEST_ENV, STORAGE: 'sheets' })).toThrow(/GOOGLE_SHEETS_SPREADSHEET_ID/);
  });

  it('turns secure cookies on in production', () => {
    expect(loadConfig({ ...TEST_ENV, NODE_ENV: 'production' }).cookieSecure).toBe(true);
    expect(loadConfig(TEST_ENV).cookieSecure).toBe(false);
  });
});

describe('message providers', () => {
  it('are off unless set up; the demo school prints messages instead', () => {
    expect(loadConfig(TEST_ENV).notify).toMatchObject({ sms: undefined, whatsapp: undefined, email: undefined, countryCode: '91' });
    expect(loadConfig({ ...TEST_ENV, DEMO_SEED: 'true' }).notify.sms).toEqual({ provider: 'log' });
  });

  it('refuse to print messages instead of sending them in production', () => {
    expect(() => loadConfig({ ...TEST_ENV, NODE_ENV: 'production', SMS_PROVIDER: 'log' })).toThrow(/production/);
  });

  it('need their keys', () => {
    expect(() => loadConfig({ ...TEST_ENV, SMS_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'AC1' })).toThrow(/TWILIO_AUTH_TOKEN, TWILIO_FROM/);
    expect(() => loadConfig({ ...TEST_ENV, WHATSAPP_PROVIDER: 'meta' })).toThrow(/WHATSAPP_TOKEN/);
    expect(() => loadConfig({ ...TEST_ENV, EMAIL_PROVIDER: 'smtp', SMTP_URL: 'mail.example.org', EMAIL_FROM: 'a@b.c' })).toThrow(/smtps:\/\//);
    const ok = loadConfig({ ...TEST_ENV, EMAIL_PROVIDER: 'smtp', SMTP_URL: 'smtps://u:p@smtp.example.org:465', EMAIL_FROM: 'School <office@example.org>' });
    expect(ok.notify.email).toMatchObject({ provider: 'smtp' });
  });
});
