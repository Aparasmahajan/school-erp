import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toE164 } from '@school/core/browser';
import { api, errorText } from '../lib/api';
import { CHANNEL_LABEL, sentText, useChannels } from '../lib/messages';
import type { MessageChannel, SentTo } from '../lib/types';
import { Modal, Notice } from './ui';

/**
 * Send someone a password reset link to their own email or phone. The link is never shown
 * here: whoever sends it can't use it to sign in as that person.
 */
export function SendReset({
  name,
  email,
  phone,
  path,
  onClose,
}: {
  name: string;
  email: string;
  phone: string;
  /** The API route that sends it, e.g. /api/staff/usr_1/reset. */
  path: string;
  onClose: () => void;
}) {
  const channels = useChannels();
  const to: Record<MessageChannel, string> = { EMAIL: email, SMS: toE164(phone) ? phone : '', WHATSAPP: toE164(phone) ? phone : '' };
  const usable = (['EMAIL', 'SMS', 'WHATSAPP'] as const).filter((ch) => channels.data && channels.data[ch] !== 'off');
  const [picked, setPicked] = useState<MessageChannel | ''>('');
  const sendBy = picked || usable.find((ch) => to[ch]) || '';
  const send = useMutation({
    mutationFn: () => api<{ sent: SentTo }>(path, { method: 'POST', body: { sendBy } }),
  });

  return (
    <Modal title={`Reset link for ${name}`} onClose={onClose}>
      {send.data ? (
        <div className="stack">
          <Notice tone="ok">
            {sentText(send.data.sent, channels.data?.[send.data.sent.channel] === 'test')} It works for 1 hour and only once. Their
            current password keeps working until they set a new one.
          </Notice>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
          </div>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (sendBy) send.mutate(); }}>
          {send.error && <Notice tone="bad">{errorText(send.error)}</Notice>}
          <p className="small">
            {name} gets a link to set a new password. It goes only to their own email or phone, and you won't see it.
          </p>
          {channels.data && usable.length === 0 && (
            <Notice tone="warn">No email or SMS is set up on the server, so a reset link can't be sent.</Notice>
          )}
          {usable.length > 0 && (
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="small strong" style={{ marginBottom: 4 }}>Send by</legend>
              {usable.map((ch) => (
                <label key={ch} className="check" style={!to[ch] ? { color: 'var(--muted)', cursor: 'default' } : undefined}>
                  <input type="radio" name="reset-by" checked={sendBy === ch} disabled={!to[ch]} onChange={() => setPicked(ch)} />
                  {CHANNEL_LABEL[ch]}{' '}
                  {to[ch] ? <>to <span className="num">{to[ch]}</span></> : <span className="small" style={{ fontWeight: 400 }}>(no {ch === 'EMAIL' ? 'email' : 'phone number'})</span>}
                  {channels.data?.[ch] === 'test' && <span className="tiny muted" style={{ fontWeight: 400 }}>test mode</span>}
                </label>
              ))}
            </fieldset>
          )}
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={send.isPending || !sendBy}>{send.isPending ? 'Sending…' : 'Send reset link'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
