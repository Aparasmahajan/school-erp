import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { DEMO_PASSWORD, seedDemo } from '../src/seed/demo';
import { Notifier } from '../src/notify/notifier';
import type { Outgoing, Sender, Senders } from '../src/notify/senders';
import { MemoryStore } from '../src/store/memory';

export const TEST_ENV = {
  NODE_ENV: 'test',
  SESSION_SECRET: 'test-session-secret-0123456789abcdef0123456789',
  STORAGE: 'memory',
  PUBLIC_URL: 'http://localhost:5173',
};

/** A sender that keeps what it is given. `fail` can throw to act out a provider's refusal. */
export function recordingSender(fail?: (m: Outgoing) => void): Sender & { sent: Outgoing[] } {
  const sent: Outgoing[] = [];
  return {
    test: false,
    sent,
    async send(m) {
      fail?.(m);
      sent.push(m);
      return `ref_${m.id}`;
    },
  };
}

/**
 * A fresh demo school in memory, plus helpers that talk to it over HTTP. Messages go to
 * `senders` (none by default: no channel is set up) and are only sent when a test calls
 * `notifier.deliverDue()`.
 */
export async function setup(opts: { senders?: Senders } = {}) {
  const config = loadConfig(TEST_ENV);
  const store = new MemoryStore();
  await store.ensureSchema();
  await seedDemo(store);
  const notifier = new Notifier(store, config, opts.senders ?? {});
  const app = createApp({ store, config, notifier });

  async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await app.request(path, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = (await res.json().catch(() => null)) as any;
    return { status: res.status, body: json, headers: res.headers };
  }

  async function login(email: string, password = DEMO_PASSWORD): Promise<string> {
    const res = await call(null, 'POST', '/api/auth/login', { email, password });
    if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.token;
  }

  async function sectionId(token: string, label: string): Promise<string> {
    const res = await call(token, 'GET', '/api/classes');
    for (const cls of res.body.classes) for (const s of cls.sections) if (s.label === label) return s.id;
    throw new Error(`section ${label} not visible`);
  }

  return { app, store, config, notifier, call, login, sectionId };
}
