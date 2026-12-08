import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PAYMENT_MODES, addDays, formatInr } from '@school/core/browser';
import { api } from '../lib/api';
import { dateTime, longDate, shortDate } from '../lib/format';
import { useAccess } from '../lib/session';
import { CHANNEL_LABEL, useChannels } from '../lib/messages';
import type { ClassInfo, DayBook, OverdueData } from '../lib/types';
import { Icon } from '../components/Icon';
import { ReceiptModal } from '../components/Receipt';
import { Empty, Modal, Notice, Page, Spinner } from '../components/ui';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/** Every receipt on one day, with totals by payment mode: what the cash drawer should match. */
export function FeeDayBook() {
  const [date, setDate] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['fees', 'day-book', date || 'today'],
    queryFn: () => api<DayBook>(`/api/fees/day-book${date ? `?date=${date}` : ''}`),
    placeholderData: (prev) => prev,
  });
  const d = q.data;
  const shown = date || d?.today || '';
  const cancelled = (d?.receipts ?? []).filter((r) => r.cancelled).length;

  return (
    <Page
      eyebrow={<Link to="/fees">Fees</Link>}
      title="Day book"
      actions={
        <div className="row-center">
          <button type="button" className="btn btn-icon" disabled={!shown} onClick={() => setDate(addDays(shown, -1))}>
            <Icon name="chevronLeft" label="Previous day" />
          </button>
          <input className="input" style={{ width: 170 }} type="date" aria-label="Day" value={shown} max={d?.today} onChange={(e) => setDate(e.target.value)} />
          <button type="button" className="btn btn-icon" disabled={!shown || shown >= (d?.today ?? '')} onClick={() => setDate(addDays(shown, 1))}>
            <Icon name="chevronRight" label="Next day" />
          </button>
        </div>
      }
    >
      {q.error && <Notice tone="bad">{q.error.message}</Notice>}
      {d && (
        <div className="grid-kpi">
          <section className="card kpi">
            <h2 className="label">{longDate(d.date)}</h2>
            <p className="value">{formatInr(d.total)}</p>
            <p className="small muted">{d.count} {d.count === 1 ? 'receipt' : 'receipts'}{cancelled > 0 && ` · ${cancelled} cancelled, not counted`}</p>
          </section>
          {PAYMENT_MODES.filter((m) => d.byMode[m.key]).map((m) => (
            <section key={m.key} className="card kpi">
              <h2 className="label">{m.label}</h2>
              <p className="value">{formatInr(d.byMode[m.key]!)}</p>
            </section>
          ))}
        </div>
      )}

      <section className="card card-flush" aria-label="Receipts">
        {q.isPending && <div style={{ padding: 16 }}><Spinner /></div>}
        {d && d.receipts.length === 0 && <Empty>No receipts on this day.</Empty>}
        {d && d.receipts.length > 0 && (
          <div className="table-wrap">
            <table className="table" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Receipt</th>
                  <th scope="col">Student</th>
                  <th scope="col">Mode</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Amount</th>
                  <th scope="col">Received by</th>
                </tr>
              </thead>
              <tbody>
                {d.receipts.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => setOpen(r.id)}>
                    <td className="num muted">{time(r.createdAt)}</td>
                    <td>
                      <button type="button" className="link-btn num" style={{ minHeight: 0 }} onClick={(e) => { e.stopPropagation(); setOpen(r.id); }}>
                        {r.receiptNo}
                      </button>
                      {r.cancelled && <p><span className="badge badge-bad"><Icon name="close" size={12} /> Cancelled</span></p>}
                    </td>
                    <td>
                      <p className="small strong">{r.student.name}</p>
                      <p className="tiny muted num">{r.student.sectionLabel} · Adm {r.student.admissionNo}</p>
                    </td>
                    <td>
                      <p className="small">{r.modeLabel}</p>
                      {r.reference && <p className="tiny muted num">{r.reference}</p>}
                    </td>
                    <td className="num strong" style={{ textAlign: 'right', textDecoration: r.cancelled ? 'line-through' : undefined }}>{formatInr(r.amount)}</td>
                    <td className="small">{r.receivedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {open && <ReceiptModal id={open} initial={d?.receipts.find((r) => r.id === open)} onClose={() => setOpen(null)} />}
    </Page>
  );
}

/** Students whose fees are past due, largest first. Class teachers see their own class. */
export function FeeOverdue() {
  const access = useAccess();
  const [sectionId, setSectionId] = useState('');
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api<{ classes: ClassInfo[] }>('/api/classes') });
  const sections = useMemo(() => (classes.data?.classes ?? []).flatMap((c) => c.sections).filter((s) => s.canViewStudents), [classes.data]);
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<ReminderResult | null>(null);
  const q = useQuery({
    queryKey: ['fees', 'overdue', sectionId],
    queryFn: () => api<OverdueData>(`/api/fees/overdue?${new URLSearchParams({ sectionId }).toString()}`),
    placeholderData: (prev) => prev,
  });
  const d = q.data;
  const sectionLabel = sections.find((s) => s.id === sectionId)?.label;

  return (
    <Page eyebrow={d ? `${d.students.length} students · ${formatInr(d.total)} overdue` : ''} title="Overdue fees">
      <div className="row">
        <label className="field">
          Section
          <select className="select" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            <option value="">All I can see</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        {d?.reminders && d.students.length > 0 && (
          <div className="field" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => { setResult(null); setAsking(true); }} disabled={!d.reminders.channel}>
              <Icon name="message" size={18} /> Send reminders
            </button>
          </div>
        )}
      </div>
      {d?.reminders && !d.reminders.channel && d.students.length > 0 && (
        <p className="hint">Reminders need SMS or WhatsApp to be set up on the server.</p>
      )}
      {result && <ReminderNotice r={result} />}
      {asking && d?.reminders?.channel && (
        <ConfirmReminders data={d} sectionId={sectionId} sectionLabel={sectionLabel} onClose={() => setAsking(false)} onSent={(r) => { setAsking(false); setResult(r); }} />
      )}
      <section className="card card-flush" aria-label="Students with overdue fees">
        {q.isPending && <div style={{ padding: 16 }}><Spinner /></div>}
        {q.error && <div style={{ padding: 16 }}><Notice tone="bad">{q.error.message}</Notice></div>}
        {d && d.students.length === 0 && <Empty>No overdue fees. Everyone is paid up.</Empty>}
        {d && d.students.length > 0 && (
          <div className="table-wrap">
            <table className="table" style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th scope="col">Student</th>
                  <th scope="col">Class · Roll</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Overdue</th>
                  <th scope="col">Oldest</th>
                  <th scope="col">Main contact</th>
                  {d.reminders && <th scope="col">Reminded</th>}
                  {access.can('fees.collect') && <th scope="col"><span className="sr-only">Collect</span></th>}
                </tr>
              </thead>
              <tbody>
                {d.students.map((s) => (
                  <tr key={s.studentId}>
                    <td>
                      <p className="small strong">{s.name}</p>
                      <p className="tiny muted num">Adm {s.admissionNo}</p>
                    </td>
                    <td className="num">{s.sectionLabel} · {s.rollNo ?? '–'}</td>
                    <td style={{ textAlign: 'right' }}>
                      <p className="num strong" style={{ color: 'var(--bad-text)' }}>{formatInr(s.overdue)}</p>
                      <p className="tiny muted">{s.items} {s.items === 1 ? 'item' : 'items'}{s.outstanding > s.overdue && ` · ${formatInr(s.outstanding)} in all`}</p>
                    </td>
                    <td className="small num">Since {shortDate(s.oldestOverdue)}</td>
                    <td>
                      <p className="small">{s.guardianName || '—'}</p>
                      <p className="tiny muted num">{s.guardianPhone}</p>
                    </td>
                    {d.reminders && <td className="small num">{s.lastReminder ? dateTime(s.lastReminder) : <span className="muted">Not yet</span>}</td>}
                    {access.can('fees.collect') && (
                      <td>
                        <Link className="btn" to={`/fees?student=${s.studentId}`}>Collect</Link>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Page>
  );
}

interface ReminderResult {
  queued: number;
  recent: number;
  noPhone: number;
  channel: 'SMS' | 'WHATSAPP';
}

function ConfirmReminders({
  data,
  sectionId,
  sectionLabel,
  onClose,
  onSent,
}: {
  data: OverdueData;
  sectionId: string;
  sectionLabel?: string;
  onClose: () => void;
  onSent: (r: ReminderResult) => void;
}) {
  const qc = useQueryClient();
  const channels = useChannels();
  const r = data.reminders!;
  const cutoff = new Date(Date.now() - r.skipDays * 86_400_000).toISOString();
  const recent = data.students.filter((s) => s.lastReminder && s.lastReminder > cutoff).length;
  const due = data.students.length - recent;
  const channel = r.channel!;
  const send = useMutation({
    mutationFn: () => api<ReminderResult>('/api/fees/reminders', { method: 'POST', body: sectionId ? { sectionId } : {} }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['fees', 'overdue'] });
      onSent(res);
    },
  });
  return (
    <Modal title="Send fee reminders" onClose={onClose}>
      <div className="stack">
        {send.error && <Notice tone="bad">{send.error.message}</Notice>}
        {due > 0 ? (
          <p>
            {channel === 'SMS' ? 'An SMS' : 'A WhatsApp message'} to the main contact of <strong className="num">{due}</strong> {due === 1 ? 'student' : 'students'}
            {sectionLabel ? ` in ${sectionLabel}` : ''} with overdue fees.
          </p>
        ) : (
          <p>Everyone here with overdue fees was reminded in the last {r.skipDays} days, so there is no one to send to now.</p>
        )}
        {recent > 0 && due > 0 && (
          <p className="small muted">
            {recent} {recent === 1 ? 'was' : 'were'} reminded in the last {r.skipDays} days and will be skipped.
          </p>
        )}
        {due > 0 && <p className="small muted">They read: "Dear …, fees of Rs … for … are overdue since …. Please pay at the school office."</p>}
        {channels.data?.[channel] === 'test' && <Notice tone="info">Test mode: the messages are printed in the server's window, not sent.</Notice>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={send.isPending || due === 0} onClick={() => send.mutate()}>
            {send.isPending ? 'Sending…' : `Send ${due} ${due === 1 ? 'reminder' : 'reminders'}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function ReminderNotice({ r }: { r: ReminderResult }) {
  const access = useAccess();
  const skipped = [
    r.recent > 0 && `${r.recent} reminded in the last week`,
    r.noPhone > 0 && `${r.noPhone} with no phone number on file`,
  ].filter(Boolean);
  return (
    <Notice tone={r.queued > 0 ? 'ok' : 'warn'}>
      {r.queued > 0 ? `Sending ${r.queued} ${r.queued === 1 ? 'reminder' : 'reminders'} by ${CHANNEL_LABEL[r.channel]}.` : 'No reminders were sent.'}
      {skipped.length > 0 && ` Skipped: ${skipped.join(', ')}.`}
      {access.can('messages.view') && <> <Link to="/messages">See the message log</Link></>}
    </Notice>
  );
}
