import { afterEach, describe, expect, it, vi } from 'vitest';
import { SendError, metaWhatsApp, twilioSms, type Outgoing } from '../src/notify/senders';
import { render } from '../src/notify/templates';

const message: Outgoing = {
  id: 'msg_1',
  kind: 'ABSENT',
  channel: 'SMS',
  to: '+919829041962',
  ...render('ABSENT', { name: 'Sunita\nRao', student: 'Nikhil', section: '7-B', date: '8 Dec 2026', school: 'Sunrise' }),
};

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}
afterEach(() => vi.unstubAllGlobals());

describe('message wording', () => {
  it('fills the template in order, on one line', () => {
    expect(message.text).toBe('Dear Sunita Rao, Nikhil (7-B) is absent from school today, 8 Dec 2026. If you did not expect this, please call the school. - Sunrise');
    expect(message.values).toEqual(['Sunita Rao', 'Nikhil', '7-B', '8 Dec 2026', 'Sunrise']);
  });
});

describe('Twilio SMS', () => {
  const sender = twilioSms({ provider: 'twilio', accountSid: 'AC123', authToken: 'tok', from: 'SUNRSE' });

  it('posts the text with basic auth', async () => {
    const fetch = stubFetch(201, { sid: 'SM1' });
    expect(await sender.send(message)).toBe('SM1');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from('AC123:tok').toString('base64')}`);
    const form = new URLSearchParams(init.body as URLSearchParams);
    expect(Object.fromEntries(form)).toEqual({ To: '+919829041962', From: 'SUNRSE', Body: message.text });
  });

  it('a bad number is final; a busy provider is tried again', async () => {
    stubFetch(400, { code: 21211, message: 'Invalid To number' });
    await expect(sender.send(message)).rejects.toMatchObject({ permanent: true, message: expect.stringContaining('21211') });
    stubFetch(429, { message: 'Too many requests' });
    await expect(sender.send(message)).rejects.toMatchObject({ permanent: false });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    await expect(sender.send(message)).rejects.toBeInstanceOf(SendError);
  });
});

describe('WhatsApp Cloud API', () => {
  const sender = metaWhatsApp({ provider: 'meta', token: 'EAAB', phoneNumberId: '1055', language: 'en' });

  it('sends the approved template with the values in order', async () => {
    const fetch = stubFetch(200, { messages: [{ id: 'wamid.1' }] });
    expect(await sender.send({ ...message, channel: 'WHATSAPP' })).toBe('wamid.1');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://graph.facebook.com/v21.0/1055/messages');
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      to: '919829041962',
      type: 'template',
      template: {
        name: 'school_absent',
        language: { code: 'en' },
        components: [{ type: 'body', parameters: message.values.map((text) => ({ type: 'text', text })) }],
      },
    });
  });

  it('an unapproved template is final', async () => {
    stubFetch(404, { error: { code: 132001, message: 'Template name does not exist in the translation' } });
    await expect(sender.send(message)).rejects.toMatchObject({ permanent: true });
  });
});
