import { useDeferredValue, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { PAYMENT_MODES, formatInr, paymentModeLabel, type PaymentMode } from '@school/core/browser';
import { api } from '../lib/api';
import { longDate, shortDate } from '../lib/format';
import { useAccess } from '../lib/session';
import type { DayBook, FeeAccount, FeeDue, FeeHead, FeeReceipt, StudentListItem } from '../lib/types';
import { Icon } from '../components/Icon';
import { ReceiptModal } from '../components/Receipt';
import { Avatar, Empty, Modal, Notice, Page, Spinner } from '../components/ui';

/** Status is colour + shape + word, never colour alone. */
export function DueBadge({ d }: { d: Pick<FeeDue, 'status'> }) {
  switch (d.status) {
    case 'overdue':
      return <span className="badge badge-bad"><Icon name="alert" size={14} /> Overdue</span>;
    case 'due':
      return <span className="badge badge-muted"><Icon name="clock" size={14} /> Not yet due</span>;
    case 'paid':
      return <span className="badge badge-ok"><Icon name="check" size={14} /> Paid</span>;
    case 'waived':
      return <span className="badge badge-info"><Icon name="check" size={14} /> Waived</span>;
  }
}

const dueLabel = (d: FeeDue) => (d.headName && !d.label.startsWith(d.headName) ? `${d.headName} · ${d.label}` : d.label);

export function Fees() {
  const access = useAccess();
  const [params, setParams] = useSearchParams();
  const studentId = params.get('student') ?? '';
  const [receipt, setReceipt] = useState<{ id: string; initial?: FeeReceipt } | null>(null);
  const canBook = access.schoolWide('fees.view') || access.schoolWide('fees.collect');

  const today = useQuery({
    queryKey: ['fees', 'day-book', 'today'],
    queryFn: () => api<DayBook>('/api/fees/day-book'),
    enabled: canBook,
  });

  const pick = (id: string) => {
    const next = new URLSearchParams(params);
    if (id) next.set('student', id);
    else next.delete('student');
    setParams(next, { replace: true });
  };

  const t = today.data;
  return (
    <Page
      eyebrow={t ? `Fees · ${longDate(t.today)}` : 'Fees'}
      title="Collect a payment"
      actions={
        canBook && (
          <Link className="btn" to="/fees/day-book">
            <Icon name="ledger" size={18} /> Day book
          </Link>
        )
      }
    >
      {t && (
        <div className="grid-kpi">
          <section className="card kpi">
            <h2 className="label">Collected today</h2>
            <p className="value">{formatInr(t.total)}</p>
            <p className="small muted">{t.count} {t.count === 1 ? 'receipt' : 'receipts'}</p>
          </section>
          <section className="card kpi">
            <h2 className="label">By payment mode</h2>
            <div className="row-center" style={{ gap: 8 }}>
              {PAYMENT_MODES.filter((m) => t.byMode[m.key]).map((m) => (
                <span key={m.key} className="badge badge-muted num">{m.label} {formatInr(t.byMode[m.key]!)}</span>
              ))}
              {t.count === 0 && <span className="small muted">Nothing collected yet today.</span>}
            </div>
          </section>
        </div>
      )}

      {studentId ? (
        <Counter key={studentId} studentId={studentId} onClear={() => pick('')} onReceipt={setReceipt} />
      ) : (
        <StudentPicker onPick={pick} />
      )}

      {receipt && <ReceiptModal id={receipt.id} initial={receipt.initial} onClose={() => setReceipt(null)} />}
    </Page>
  );
}

function StudentPicker({ onPick }: { onPick: (id: string) => void }) {
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const results = useQuery({
    queryKey: ['students', search, '', 'ALL'],
    queryFn: () => api<{ students: StudentListItem[] }>(`/api/students?${new URLSearchParams({ q: search, status: 'ALL' }).toString()}`),
    enabled: search.length >= 2,
  });
  const list = (results.data?.students ?? []).slice(0, 8);
  return (
    <section className="card stack" aria-labelledby="pick-h">
      <h2 id="pick-h">Student</h2>
      <label className="field">
        Find the student
        <input className="input" type="search" autoFocus placeholder="Name, admission number, guardian or phone" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      {search.length >= 2 && results.isPending && <Spinner />}
      {results.data && list.length === 0 && <Empty>No student matches “{search}”.</Empty>}
      {list.length > 0 && (
        <ul className="pick-list">
          {list.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onPick(s.id)}>
                <Avatar name={s.name} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="small strong" style={{ display: 'block' }}>{s.name}{s.status === 'LEFT' && <span className="muted"> · left</span>}</span>
                  <span className="tiny muted num">{s.sectionLabel} · Roll {s.rollNo ?? '–'} · Adm {s.admissionNo} · {s.guardianName}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Counter({ studentId, onClear, onReceipt }: { studentId: string; onClear: () => void; onReceipt: (r: { id: string; initial?: FeeReceipt }) => void }) {
  const qc = useQueryClient();
  const account = useQuery({ queryKey: ['fees', 'student', studentId], queryFn: () => api<FeeAccount>(`/api/fees/students/${studentId}`) });
  const a = account.data;

  const open = useMemo(() => (a?.dues ?? []).filter((d) => d.outstanding > 0), [a]);
  const settled = (a?.dues ?? []).filter((d) => d.outstanding === 0);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<PaymentMode>('upi');
  const [reference, setReference] = useState('');
  const [payer, setPayer] = useState('');
  const [otherPayer, setOtherPayer] = useState('');
  const [showSettled, setShowSettled] = useState(false);
  const [concessionFor, setConcessionFor] = useState<FeeDue | null>(null);
  const [charging, setCharging] = useState(false);

  // Start with everything overdue ticked, as at a real counter.
  useEffect(() => {
    if (!a) return;
    setSel(Object.fromEntries(a.dues.filter((d) => d.status === 'overdue').map((d) => [d.itemId, d.outstanding])));
    setPayer((p) => p || (a.guardians[0] ? `${a.guardians[0].name} (${a.guardians[0].relation.toLowerCase()})` : ''));
  }, [a]);

  const lines = Object.entries(sel)
    .filter(([itemId]) => open.some((d) => d.itemId === itemId))
    .map(([itemId, amount]) => ({ itemId, amount }));
  const total = lines.reduce((s, l) => s + (Number.isFinite(l.amount) ? l.amount : 0), 0);
  const paidBy = payer === '__other' ? otherPayer.trim() : payer;
  const badLine = lines.find((l) => {
    const d = open.find((x) => x.itemId === l.itemId)!;
    return !Number.isInteger(l.amount) || l.amount < 1 || l.amount > d.outstanding;
  });

  const collect = useMutation({
    mutationFn: () =>
      api<{ receipt: FeeReceipt }>('/api/fees/receipts', { method: 'POST', body: { studentId, lines, mode, reference: reference.trim(), paidBy } }),
    onSuccess: ({ receipt }) => {
      setReference('');
      void qc.invalidateQueries({ queryKey: ['fees'] });
      onReceipt({ id: receipt.id, initial: receipt });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    collect.mutate();
  };

  if (account.isPending) return <section className="card"><Spinner /></section>;
  if (account.error) return <Notice tone="bad">{account.error.message}</Notice>;
  if (!a) return null;
  const modeInfo = PAYMENT_MODES.find((m) => m.key === mode)!;

  return (
    <div className="split">
      <form className="wide stack" onSubmit={submit} style={{ gap: 20 }}>
        <section className="card" aria-label="Student">
          <div className="row-center" style={{ alignItems: 'flex-start' }}>
            <Avatar name={a.student.name} large />
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 style={{ fontSize: 18, fontWeight: 800 }}>{a.student.name}</h2>
              <p className="small muted num">{a.student.sectionLabel} · Roll {a.student.rollNo ?? '–'} · Adm {a.student.admissionNo}{a.student.status === 'LEFT' && ' · left school'}</p>
              {a.guardians[0] && <p className="small muted num">{a.guardians[0].relation}: {a.guardians[0].name} · {a.guardians[0].phone || 'no phone'}</p>}
            </div>
            <button type="button" className="btn" onClick={onClear}>Change student</button>
          </div>
        </section>

        <section className="card card-flush" aria-labelledby="dues-h">
          <div className="card-head" style={{ padding: '18px 20px 0' }}>
            <h2 id="dues-h">What to collect</h2>
            <div className="row-center">
              {a.totals.overdue > 0 && <span className="badge badge-bad num"><Icon name="alert" size={14} /> {formatInr(a.totals.overdue)} overdue</span>}
              <span className="small muted num">{formatInr(a.totals.outstanding)} outstanding in all</span>
            </div>
          </div>
          {open.length === 0 && <Empty>Nothing is due. All fees are paid.</Empty>}
          {open.map((d) => {
            const on = d.itemId in sel;
            return (
              <div key={d.itemId} className={`due-row${on ? ' on' : ''}`}>
                <label className="check what" style={{ minHeight: 44 }}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!a.can.collect}
                    onChange={() =>
                      setSel((s) => {
                        const next = { ...s };
                        if (on) delete next[d.itemId];
                        else next[d.itemId] = d.outstanding;
                        return next;
                      })
                    }
                  />
                  <span>
                    <span style={{ display: 'block' }}>{dueLabel(d)}</span>
                    <span className="tiny muted" style={{ fontWeight: 500 }}>
                      {d.status === 'overdue' ? 'Was due' : 'Due'} {shortDate(d.dueDate)}
                      {d.paid > 0 && ` · ${formatInr(d.paid)} paid`}
                      {d.concession > 0 && ` · ${formatInr(d.concession)} concession`}
                    </span>
                  </span>
                </label>
                <DueBadge d={d} />
                {a.can.concession && (
                  <button type="button" className="link-btn" onClick={() => setConcessionFor(d)}>Concession</button>
                )}
                <div className="amt">
                  {on ? (
                    <input
                      className="input num"
                      type="number"
                      min={1}
                      max={d.outstanding}
                      step={1}
                      aria-label={`Amount for ${dueLabel(d)}`}
                      value={Number.isFinite(sel[d.itemId]) ? sel[d.itemId] : ''}
                      onChange={(e) => setSel((s) => ({ ...s, [d.itemId]: e.target.value === '' ? NaN : Number(e.target.value) }))}
                    />
                  ) : (
                    <span className="num strong">{formatInr(d.outstanding)}</span>
                  )}
                </div>
              </div>
            );
          })}
          {open.length > 0 && (
            <div className="due-total">
              <span>Total</span>
              <span className="num">{formatInr(total)}</span>
            </div>
          )}
          {settled.length > 0 && (
            <div style={{ padding: '0 16px 12px' }}>
              <button type="button" className="link-btn" onClick={() => setShowSettled((v) => !v)} aria-expanded={showSettled}>
                {showSettled ? 'Hide' : 'Show'} paid and waived ({settled.length})
              </button>
              {showSettled &&
                settled.map((d) => (
                  <div key={d.itemId} className="row-center small" style={{ padding: '6px 0', justifyContent: 'space-between' }}>
                    <span>{dueLabel(d)} <span className="muted">· {shortDate(d.dueDate)}{d.concessionReason && ` · ${d.concessionReason}`}</span></span>
                    <span className="row-center"><DueBadge d={d} /><span className="num">{formatInr(d.amount)}</span></span>
                  </div>
                ))}
            </div>
          )}
          {a.can.charge && (
            <div className="table-foot">
              <span className="small muted">A fee only this student pays, such as a bus route or a late fee.</span>
              <button type="button" className="btn" onClick={() => setCharging(true)}>
                <Icon name="plus" size={18} /> Add a charge
              </button>
            </div>
          )}
        </section>

        {a.can.collect && open.length > 0 && (
          <section className="card stack" aria-labelledby="pay-h">
            <h2 id="pay-h">Payment</h2>
            <div className="seg" role="group" aria-label="Payment mode">
              {PAYMENT_MODES.map((m) => (
                <button key={m.key} type="button" className="pick" aria-pressed={mode === m.key} onClick={() => setMode(m.key)}>
                  {m.label}
                </button>
              ))}
            </div>
            <div className="form-grid">
              <label className="field">
                {modeInfo.refLabel}
                <input className="input num" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} required={mode !== 'cash'} />
              </label>
              <label className="field">
                Received from
                <select className="select" value={payer} onChange={(e) => setPayer(e.target.value)} required>
                  {a.guardians.map((gd) => {
                    const v = `${gd.name} (${gd.relation.toLowerCase()})`;
                    return <option key={v} value={v}>{v}</option>;
                  })}
                  <option value="__other">Someone else…</option>
                </select>
              </label>
              {payer === '__other' && (
                <label className="field">
                  Name of the person paying
                  <input className="input" value={otherPayer} onChange={(e) => setOtherPayer(e.target.value)} required maxLength={120} />
                </label>
              )}
            </div>
            {badLine && <Notice tone="warn">Each amount must be whole rupees, at least ₹1 and no more than what is due.</Notice>}
            {collect.error && <Notice tone="bad">{collect.error.message}</Notice>}
            <button className="btn btn-primary btn-big" disabled={total === 0 || !!badLine || !paidBy || collect.isPending}>
              {collect.isPending ? 'Saving…' : total === 0 ? 'Tick something to collect' : `Collect ${formatInr(total)} by ${paymentModeLabel(mode)}`}
            </button>
          </section>
        )}
      </form>

      <aside className="narrow">
        <section className="card stack" aria-labelledby="past-h">
          <h2 id="past-h">Receipts</h2>
          {a.receipts.length === 0 && <p className="small muted">No receipts yet.</p>}
          {a.receipts.slice(0, 12).map((r) => (
            <button key={r.id} type="button" className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onReceipt({ id: r.id })}>
              <span className="small num" style={{ textDecoration: r.cancelled ? 'line-through' : undefined }}>{r.receiptNo}</span>
              <span className="small muted num">{shortDate(r.date)} · {r.cancelled ? 'cancelled' : formatInr(r.amount)}</span>
            </button>
          ))}
        </section>
      </aside>

      {concessionFor && <ConcessionForm studentId={studentId} due={concessionFor} onClose={() => setConcessionFor(null)} />}
      {charging && <ChargeForm studentId={studentId} today={a.today} onClose={() => setCharging(false)} />}
    </div>
  );
}

function ConcessionForm({ studentId, due, onClose }: { studentId: string; due: FeeDue; onClose: () => void }) {
  const qc = useQueryClient();
  const max = due.amount - due.paid;
  const [amount, setAmount] = useState(String(due.concession || ''));
  const [reason, setReason] = useState(due.concessionReason);
  const save = useMutation({
    mutationFn: (value: number) => api('/api/fees/concessions', { method: 'PUT', body: { studentId, itemId: due.itemId, amount: value, reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['fees'] });
      onClose();
    },
  });
  return (
    <Modal title={`Concession · ${dueLabel(due)}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(Number(amount || 0));
        }}
      >
        <p className="small muted">
          Charge {formatInr(due.amount)}{due.paid > 0 && `, ${formatInr(due.paid)} already paid`}. The concession can be up to {formatInr(max)}; the full amount waives it.
        </p>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
        <div className="form-grid">
          <label className="field">
            Concession (₹)
            <input className="input num" type="number" min={0} max={max} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className="field">
            Reason
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Sibling discount, RTE seat" />
          </label>
        </div>
        <div className="modal-actions">
          {due.concession > 0 && (
            <button type="button" className="btn btn-danger" disabled={save.isPending} onClick={() => save.mutate(0)}>Remove concession</button>
          )}
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn" disabled={save.isPending || !reason.trim()} onClick={() => { setAmount(String(max)); save.mutate(max); }}>Waive fully</button>
          <button className="btn btn-primary" disabled={save.isPending}>Save</button>
        </div>
      </form>
    </Modal>
  );
}

function ChargeForm({ studentId, today, onClose }: { studentId: string; today: string; onClose: () => void }) {
  const qc = useQueryClient();
  const heads = useQuery({ queryKey: ['fees', 'heads'], queryFn: () => api<{ heads: FeeHead[] }>('/api/fees/heads') });
  const active = (heads.data?.heads ?? []).filter((h) => h.active);
  const [form, setForm] = useState({ headId: '', label: '', amount: '', dueDate: today });
  const headId = form.headId || active[0]?.id || '';
  const save = useMutation({
    mutationFn: () => api('/api/fees/items', { method: 'POST', body: { headId, label: form.label, studentId, amount: Number(form.amount), dueDate: form.dueDate } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['fees'] });
      onClose();
    },
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Modal title="Add a charge for this student" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
        <div className="form-grid">
          <label className="field">
            Fee head
            <select className="select" value={headId} onChange={set('headId')} required>
              {active.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </label>
          <label className="field">Label<input className="input" value={form.label} onChange={set('label')} required maxLength={80} placeholder="e.g. Route 4 · December" /></label>
          <label className="field">Amount (₹)<input className="input num" type="number" min={1} step={1} value={form.amount} onChange={set('amount')} required /></label>
          <label className="field">Due date<input className="input" type="date" value={form.dueDate} onChange={set('dueDate')} required /></label>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending || !headId}>Add charge</button>
        </div>
      </form>
    </Modal>
  );
}
