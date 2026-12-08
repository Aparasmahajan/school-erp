import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatInr } from '@school/core/browser';
import { api } from '../lib/api';
import { shortDate } from '../lib/format';
import type { ClassInfo, FeeHead, FeeItem } from '../lib/types';
import { Icon } from '../components/Icon';
import { Empty, Modal, Notice, Page, Spinner } from '../components/ui';

/** Fee heads and the charges each class (or the whole school) pays. */
export function FeeSetup() {
  const qc = useQueryClient();
  const heads = useQuery({ queryKey: ['fees', 'heads'], queryFn: () => api<{ heads: FeeHead[] }>('/api/fees/heads') });
  const items = useQuery({ queryKey: ['fees', 'items'], queryFn: () => api<{ items: FeeItem[] }>('/api/fees/items') });
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api<{ classes: ClassInfo[] }>('/api/classes') });
  const [editing, setEditing] = useState<FeeItem | 'new' | null>(null);
  const [headName, setHeadName] = useState('');
  const [showOff, setShowOff] = useState(false);

  const addHead = useMutation({
    mutationFn: () => api('/api/fees/heads', { method: 'POST', body: { name: headName } }),
    onSuccess: () => {
      setHeadName('');
      void qc.invalidateQueries({ queryKey: ['fees', 'heads'] });
    },
  });
  const toggleHead = useMutation({
    mutationFn: (h: FeeHead) => api(`/api/fees/heads/${h.id}`, { method: 'PATCH', body: { active: !h.active } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['fees', 'heads'] }),
  });

  const list = (items.data?.items ?? []).filter((i) => showOff || i.active);
  const off = (items.data?.items ?? []).filter((i) => !i.active).length;

  return (
    <Page
      eyebrow={<Link to="/fees">Fees</Link>}
      title="Fee structure"
      actions={
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')} disabled={!heads.data?.heads.some((h) => h.active)}>
          <Icon name="plus" size={18} /> Add a charge
        </button>
      }
    >
      <section className="card stack" aria-labelledby="heads-h">
        <div className="card-head" style={{ marginBottom: 0 }}>
          <h2 id="heads-h">Fee heads</h2>
          <span className="small muted">The kinds of fee on a receipt. Turning one off stops new charges under it.</span>
        </div>
        {heads.isPending && <Spinner />}
        {heads.error && <Notice tone="bad">{heads.error.message}</Notice>}
        <div className="row-center">
          {(heads.data?.heads ?? []).map((h) => (
            <button
              key={h.id}
              type="button"
              className="btn"
              aria-pressed={h.active}
              title={h.active ? 'In use. Click to turn off.' : 'Turned off. Click to use again.'}
              onClick={() => toggleHead.mutate(h)}
              style={h.active ? undefined : { color: 'var(--muted)', textDecoration: 'line-through' }}
            >
              <Icon name={h.active ? 'check' : 'close'} size={16} /> {h.name}
            </button>
          ))}
        </div>
        <form
          className="row"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            addHead.mutate();
          }}
        >
          <label className="field grow">
            New fee head
            <input className="input" value={headName} onChange={(e) => setHeadName(e.target.value)} maxLength={60} placeholder="e.g. Computer lab" />
          </label>
          <button className="btn" disabled={!headName.trim() || addHead.isPending}>Add</button>
        </form>
        {(addHead.error || toggleHead.error) && <Notice tone="bad">{(addHead.error ?? toggleHead.error)!.message}</Notice>}
      </section>

      <section className="card card-flush" aria-labelledby="items-h">
        <div className="card-head" style={{ padding: '18px 20px 0' }}>
          <h2 id="items-h">Charges</h2>
          {off > 0 && (
            <label className="check">
              <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show {off} turned off
            </label>
          )}
        </div>
        {items.isPending && <div style={{ padding: 16 }}><Spinner /></div>}
        {items.error && <div style={{ padding: 16 }}><Notice tone="bad">{items.error.message}</Notice></div>}
        {items.data && list.length === 0 && <Empty>No charges yet. Add tuition for each class, or an annual charge for the whole school.</Empty>}
        {list.length > 0 && (
          <div className="table-wrap">
            <table className="table" style={{ minWidth: 820 }}>
              <thead>
                <tr>
                  <th scope="col">Due</th>
                  <th scope="col">Charge</th>
                  <th scope="col">Who pays</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Amount</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Collected</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Still due</th>
                  <th scope="col"><span className="sr-only">Edit</span></th>
                </tr>
              </thead>
              <tbody>
                {list.map((i) => (
                  <tr key={i.id}>
                    <td className="num small">{shortDate(i.dueDate)}</td>
                    <td>
                      <p className="small strong">{i.label.startsWith(i.headName) ? i.label : `${i.headName} · ${i.label}`}</p>
                      {!i.active && <span className="badge badge-muted"><Icon name="close" size={12} /> Turned off</span>}
                    </td>
                    <td className="small">{i.className} <span className="muted num">· {i.students} students</span></td>
                    <td className="num" style={{ textAlign: 'right' }}>{formatInr(i.amount)}</td>
                    <td className="num" style={{ textAlign: 'right' }}>{formatInr(i.collected)}</td>
                    <td className="num" style={{ textAlign: 'right', color: i.outstanding ? 'var(--bad-text)' : undefined }}>{formatInr(i.outstanding)}</td>
                    <td><button type="button" className="btn" onClick={() => setEditing(i)}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <ChargeEditor
          initial={editing === 'new' ? null : editing}
          heads={(heads.data?.heads ?? []).filter((h) => h.active)}
          classes={classes.data?.classes ?? []}
          onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

function ChargeEditor({ initial, heads, classes, onClose }: { initial: FeeItem | null; heads: FeeHead[]; classes: ClassInfo[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    headId: initial?.headId ?? heads[0]?.id ?? '',
    label: initial?.label ?? '',
    classId: initial?.classId ?? '',
    amount: initial ? String(initial.amount) : '',
    dueDate: initial?.dueDate ?? '',
    active: initial?.active ?? true,
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () =>
      initial
        ? api(`/api/fees/items/${initial.id}`, {
            method: 'PATCH',
            body: { label: form.label, dueDate: form.dueDate, active: form.active, ...(initial.hasPayments ? {} : { amount: Number(form.amount) }) },
          })
        : api('/api/fees/items', { method: 'POST', body: { headId: form.headId, label: form.label, classId: form.classId, amount: Number(form.amount), dueDate: form.dueDate } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['fees'] });
      onClose();
    },
  });

  return (
    <Modal title={initial ? `Edit ${initial.label}` : 'Add a charge'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
        <div className="form-grid">
          {!initial && (
            <label className="field">
              Fee head
              <select className="select" value={form.headId} onChange={set('headId')} required>
                {heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">Label<input className="input" value={form.label} onChange={set('label')} required maxLength={80} placeholder="e.g. Term 3 (Oct–Dec)" /></label>
          {!initial && (
            <label className="field">
              Who pays
              <select className="select" value={form.classId} onChange={set('classId')}>
                <option value="">Whole school</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          <label className="field">
            Amount (₹)
            <input className="input num" type="number" min={1} step={1} value={form.amount} onChange={set('amount')} required disabled={initial?.hasPayments} />
            {initial?.hasPayments && <span className="hint">Fixed: some students have paid it.</span>}
          </label>
          <label className="field">Due date<input className="input" type="date" value={form.dueDate} onChange={set('dueDate')} required /></label>
        </div>
        {initial && (
          <label className="check">
            <input type="checkbox" checked={form.active} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
            In use (turn off to stop charging students who haven't paid; payments already made stay on record)
          </label>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending}>{initial ? 'Save' : 'Add charge'}</button>
        </div>
      </form>
    </Modal>
  );
}
