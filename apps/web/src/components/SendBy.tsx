import type { ChannelStates, MessageChannel } from '../lib/types';
import { CHANNEL_LABEL } from '../lib/messages';

/**
 * "Send the link by": none (copy it), or a channel the server has set up. A channel that
 * can't reach this person (no phone number) is shown but can't be picked, with the reason.
 */
export function SendBy({
  channels,
  value,
  onChange,
  to,
}: {
  channels: ChannelStates | undefined;
  value: MessageChannel | '';
  onChange: (v: MessageChannel | '') => void;
  /** Where each channel would go, or '' when it can't (shown as the reason). */
  to: Record<MessageChannel, string>;
}) {
  const usable = (['EMAIL', 'SMS', 'WHATSAPP'] as const).filter((ch) => channels && channels[ch] !== 'off');
  if (!usable.length) return <p className="hint">No email or SMS is set up on the server, so copy the link and send it yourself.</p>;
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="small strong" style={{ marginBottom: 4 }}>Send the link</legend>
      <label className="check">
        <input type="radio" name="send-by" checked={value === ''} onChange={() => onChange('')} /> Don't send: I'll copy it
      </label>
      {usable.map((ch) => (
        <label key={ch} className="check" style={!to[ch] ? { color: 'var(--muted)', cursor: 'default' } : undefined}>
          <input type="radio" name="send-by" checked={value === ch} disabled={!to[ch]} onChange={() => onChange(ch)} />
          {CHANNEL_LABEL[ch]} {to[ch] ? <>to <span className="num">{to[ch]}</span></> : <span className="small" style={{ fontWeight: 400 }}>(no {ch === 'EMAIL' ? 'email' : 'phone number'})</span>}
          {channels?.[ch] === 'test' && <span className="tiny muted" style={{ fontWeight: 400 }}>test mode</span>}
        </label>
      ))}
    </fieldset>
  );
}
