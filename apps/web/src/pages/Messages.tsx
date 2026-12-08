import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';
import { CHANNEL_LABEL } from '../lib/messages';
import type { ChannelStates, MessageChannel, MessageItem, MessageKind, MessageLog, MessageStatus } from '../lib/types';
import { Icon } from '../components/Icon';
import { Empty, Notice, Page, Spinner } from '../components/ui';

const KIND_LABEL: Record<MessageKind, string> = { ABSENT: 'Absence', FEES_DUE: 'Fee reminder', INVITE: 'Login link', RESET: 'Password reset' };
const STATUS_LABEL: Record<MessageStatus, string> = { QUEUED: 'Waiting', SENT: 'Sent', FAILED: 'Failed', CANCELLED: 'Not sent' };
const FILTERS: (MessageStatus | '')[] = ['', 'QUEUED', 'SENT', 'FAILED', 'CANCELLED'];

/** Colour + shape + word. */
function MessageBadge({ status }: { status: MessageStatus }) {
  switch (status) {
    case 'QUEUED':
      return <span className="badge badge-warn"><Icon name="clock" size={14} /> {STATUS_LABEL[status]}</span>;
    case 'SENT':
      return <span className="badge badge-ok"><Icon name="check" size={14} /> {STATUS_LABEL[status]}</span>;
    case 'FAILED':
      return <span className="badge badge-bad"><Icon name="alert" size={14} /> {STATUS_LABEL[status]}</span>;
    case 'CANCELLED':
      return <span className="badge badge-muted"><Icon name="close" size={14} /> {STATUS_LABEL[status]}</span>;
  }
}

function ChannelState({ channel, state }: { channel: MessageChannel; state: ChannelStates[MessageChannel] }) {
  const label = CHANNEL_LABEL[channel];
  if (state === 'on') return <span className="badge badge-ok"><Icon name="check" size={14} /> {label}: set up</span>;
  if (state === 'test') return <span className="badge badge-info"><Icon name="clock" size={14} /> {label}: test mode</span>;
  return <span className="badge badge-muted"><Icon name="close" size={14} /> {label}: not set up</span>;
}

/** Everything sent to parents and staff: what is waiting, what went, what failed and why. */
export function Messages() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<MessageStatus | ''>('');
  const [kind, setKind] = useState<MessageKind | ''>('');
  const q = useQuery({
    queryKey: ['messages', status, kind],
    queryFn: () => api<MessageLog>(`/api/messages?${new URLSearchParams({ status, kind }).toString()}`),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });
  const act = useMutation({
    mutationFn: ({ m, action }: { m: MessageItem; action: 'retry' | 'cancel' }) => api(`/api/messages/${m.id}/${action}`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['messages'] }),
  });
  const d = q.data;
  const testMode = d && Object.values(d.channels).includes('test');

  return (
    <Page eyebrow="Administration" title="Messages">
      <div className="stack">
        {d && (
          <div className="row-center" aria-label="Message channels">
            {(['SMS', 'WHATSAPP', 'EMAIL'] as const).map((ch) => <ChannelState key={ch} channel={ch} state={d.channels[ch]} />)}
          </div>
        )}
        {testMode && <p className="hint">Test mode: messages are printed in the server's window instead of being sent.</p>}
        <div className="row">
          <div className="field">
            Show
            <div className="seg" role="group" aria-label="Status">
              {FILTERS.map((f) => (
                <button key={f || 'all'} type="button" className="pick" aria-pressed={status === f} onClick={() => setStatus(f)}>
                  {f ? STATUS_LABEL[f] : 'All'}
                  {f && d ? <span className="num"> ({d.counts[f]})</span> : null}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            About
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value as MessageKind | '')}>
              <option value="">Everything</option>
              {(Object.keys(KIND_LABEL) as MessageKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </label>
        </div>
        {act.error && <Notice tone="bad">{act.error.message}</Notice>}
        <section className="card card-flush" aria-label="Messages">
          {q.isPending && <div style={{ padding: 16 }}><Spinner /></div>}
          {q.error && <div style={{ padding: 16 }}><Notice tone="bad">{q.error.message}</Notice></div>}
          {d && d.messages.length === 0 && (
            <Empty>
              {status || kind
                ? 'No messages like that.'
                : 'Nothing sent yet. Absence messages are turned on in School settings; fee reminders are sent from Overdue fees.'}
            </Empty>
          )}
          {d && d.messages.length > 0 && (
            <ul className="msg-list">
              {d.messages.map((m) => (
                <li key={m.id}>
                  <div className="msg-head">
                    <MessageBadge status={m.status} />
                    <span className="small strong">{KIND_LABEL[m.kind]}</span>
                    <span className="small">
                      to {m.toName || '—'} · {CHANNEL_LABEL[m.channel]} <span className="num muted">{m.to}</span>
                    </span>
                    {m.student && (
                      <Link className="small" to={`/students?open=${m.student.id}`}>
                        {m.student.name} ({m.student.sectionLabel})
                      </Link>
                    )}
                    <span className="tiny muted num msg-when">{when(m)}</span>
                  </div>
                  <p className="small muted">{m.text}</p>
                  {m.error && (
                    <p className="small" style={{ color: m.status === 'FAILED' ? 'var(--bad-text)' : 'var(--text-2)' }}>
                      {m.status === 'QUEUED' ? `Trying again: ${m.error}` : m.error}
                    </p>
                  )}
                  {(m.status === 'QUEUED' || (m.status === 'FAILED' && m.kind !== 'ABSENT')) && (
                    <div className="row-center">
                      {m.status === 'FAILED' && (
                        <button type="button" className="btn" disabled={act.isPending} onClick={() => act.mutate({ m, action: 'retry' })}>
                          <Icon name="retry" size={18} /> Send again
                        </button>
                      )}
                      {m.status === 'QUEUED' && (
                        <button type="button" className="btn btn-ghost" disabled={act.isPending} onClick={() => act.mutate({ m, action: 'cancel' })}>
                          Don't send
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {d && d.total > d.messages.length && <p className="tiny muted" style={{ padding: '8px 16px' }}>Showing the latest {d.messages.length} of {d.total}.</p>}
        </section>
      </div>
    </Page>
  );
}

function when(m: MessageItem): string {
  if (m.status === 'SENT') return `Sent ${dateTime(m.sentAt)}`;
  if (m.status === 'QUEUED') return Date.parse(m.sendAfter) > Date.now() ? `Sends ${dateTime(m.sendAfter)}` : 'Sending now';
  return dateTime(m.createdAt);
}
