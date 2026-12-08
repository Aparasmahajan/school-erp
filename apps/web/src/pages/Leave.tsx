import { useDeferredValue, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LEAVE_STATUS_LABELS, STAFF_LEAVE_TYPES, leaveDays } from '@school/core/browser';
import { api } from '../lib/api';
import { shortDate } from '../lib/format';
import { useAccess } from '../lib/session';
import type { LeaveData, LeaveItem, StudentListItem } from '../lib/types';
import { Icon } from '../components/Icon';
import { Avatar, Empty, Modal, Notice, Page, Spinner } from '../components/ui';

/** Colour + shape + word. */
export function StatusBadge({ l }: { l: Pick<LeaveItem, 'status'> }) {
  const label = LEAVE_STATUS_LABELS[l.status];
  switch (l.status) {
    case 'PENDING':
      return <span className="badge badge-warn"><Icon name="clock" size={14} /> {label}</span>;
    case 'APPROVED':
      return <span className="badge badge-ok"><Icon name="check" size={14} /> {label}</span>;
    case 'REJECTED':
      return <span className="badge badge-bad"><Icon name="close" size={14} /> {label}</span>;
    case 'CANCELLED':
      return <span className="badge badge-muted"><Icon name="close" size={14} /> {label}</span>;
  }
}

const range = (l: Pick<LeaveItem, 'fromDate' | 'toDate'>) =>
  l.fromDate === l.toDate ? shortDate(l.fromDate) : `${shortDate(l.fromDate)} – ${shortDate(l.toDate)}`;

export function Leave() {
  const access = useAccess();
  const q = useQuery({ queryKey: ['leave'], queryFn: () => api<LeaveData>('/api/leave') });
  const [form, setForm] = useState<'staff' | 'student' | null>(null);
  const [deciding, setDeciding] = useState<{ l: LeaveItem; decision: 'APPROVED' | 'REJECTED' } | null>(null);
  const [done, setDone] = useState('');
  const d = q.data;

  const canApply = access.can('leave.apply');
  const canRecord = access.can('leave.student');
  const parentOnly = canRecord && !access.wider('leave.student');

  return (
    <Page
      eyebrow={d && d.waiting.length > 0 ? `${d.waiting.length} waiting for your decision` : ''}
      title="Leave"
      actions={
        <div className="row-center">
          {canRecord && (
            <button type="button" className="btn" onClick={() => setForm('student')}>
              <Icon name="students" size={18} /> {parentOnly ? 'Ask for leave for my child' : 'Record student leave'}
            </button>
          )}
          {canApply && (
            <button type="button" className="btn btn-primary" onClick={() => setForm('staff')}>
              <Icon name="plus" size={18} /> Apply for leave
            </button>
          )}
        </div>
      }
    >
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{q.error.message}</Notice>}
      {done && <Notice tone="ok">{done}</Notice>}

      {d && d.waiting.length > 0 && (
        <LeaveTable title="Waiting for your decision" rows={d.waiting} showKind onDecide={(l, decision) => setDeciding({ l, decision })} />
      )}
      {d && canApply && <LeaveTable title="My leave" rows={d.mine} empty="You haven't applied for leave this year." mine />}
      {d && (canRecord || d.students.length > 0) && (
        <LeaveTable title="Student leave" rows={d.students.filter((l) => !(l.canDecide && l.status === 'PENDING'))} empty="No student leave this year." onDecide={(l, decision) => setDeciding({ l, decision })} />
      )}
      {d && d.staff.length > 0 && (
        <LeaveTable title="Staff leave" rows={d.staff.filter((l) => !(l.canDecide && l.status === 'PENDING'))} onDecide={(l, decision) => setDeciding({ l, decision })} />
      )}

      {form === 'staff' && <StaffForm today={d?.today ?? ''} onClose={() => setForm(null)} onDone={(m) => { setDone(m); setForm(null); }} />}
      {form === 'student' && <StudentForm today={d?.today ?? ''} onClose={() => setForm(null)} onDone={(m) => { setDone(m); setForm(null); }} />}
      {deciding && <Decide {...deciding} onClose={() => setDeciding(null)} />}
    </Page>
  );
}

function LeaveTable({
  title,
  rows,
  empty,
  mine,
  showKind,
  onDecide,
}: {
  title: string;
  rows: LeaveItem[];
  empty?: string;
  mine?: boolean;
  showKind?: boolean;
  onDecide?: (l: LeaveItem, decision: 'APPROVED' | 'REJECTED') => void;
}) {
  const qc = useQueryClient();
  const withdraw = useMutation({
    mutationFn: (id: string) => api(`/api/leave/${id}/cancel`, { method: 'POST', body: {} }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['leave'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
    },
  });
  if (rows.length === 0 && !empty) return null;
  return (
    <section className="card card-flush" aria-label={title}>
      <div className="card-head" style={{ padding: '18px 20px 0' }}>
        <h2>{title}</h2>
        {rows.length > 0 && <span className="small muted">{rows.length}</span>}
      </div>
      {withdraw.error && <div style={{ padding: '0 20px 12px' }}><Notice tone="bad">{withdraw.error.message}</Notice></div>}
      {rows.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                {!mine && <th scope="col">Who</th>}
                <th scope="col">When</th>
                <th scope="col">Reason</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id}>
                  {!mine && (
                    <td>
                      <div className="name-cell">
                        <Avatar name={l.name} />
                        <div>
                          <p className="small strong">{l.name}</p>
                          <p className="tiny muted">{l.kind === 'STUDENT' ? `Student · ${l.sectionLabel}` : showKind ? `Staff · ${l.typeLabel}` : l.typeLabel}</p>
                        </div>
                      </div>
                    </td>
                  )}
                  <td>
                    <p className="small strong num">{range(l)}</p>
                    <p className="tiny muted">{l.days} school {l.days === 1 ? 'day' : 'days'}{mine && ` · ${l.typeLabel}`}</p>
                  </td>
                  <td style={{ maxWidth: 320 }}>
                    <p className="small">{l.reason}</p>
                    {l.kind === 'STUDENT' && l.requestedBy && <p className="tiny muted">Recorded by {l.requestedBy}</p>}
                  </td>
                  <td>
                    <StatusBadge l={l} />
                    {(l.status === 'APPROVED' || l.status === 'REJECTED') && l.decidedBy && (
                      <p className="tiny muted">by {l.decidedBy}{l.decisionNote && `: ${l.decisionNote}`}</p>
                    )}
                  </td>
                  <td>
                    <div className="row-center" style={{ justifyContent: 'flex-end' }}>
                      {l.canDecide && onDecide && (
                        <>
                          <button type="button" className="btn" onClick={() => onDecide(l, 'REJECTED')}>Don't approve</button>
                          <button type="button" className="btn btn-primary" onClick={() => onDecide(l, 'APPROVED')}>Approve</button>
                        </>
                      )}
                      {l.canCancel && !l.canDecide && (
                        <button type="button" className="btn" disabled={withdraw.isPending} onClick={() => withdraw.mutate(l.id)}>Withdraw</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Decide({ l, decision, onClose }: { l: LeaveItem; decision: 'APPROVED' | 'REJECTED'; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => api(`/api/leave/${l.id}/decide`, { method: 'POST', body: { decision, note } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['leave'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['staff-attendance'] });
      onClose();
    },
  });
  const approve = decision === 'APPROVED';
  return (
    <Modal title={`${approve ? 'Approve' : "Don't approve"} leave for ${l.name}`} onClose={onClose}>
      <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
        <p className="small">
          <strong className="num">{range(l)}</strong> · {l.days} school {l.days === 1 ? 'day' : 'days'} · {l.kind === 'STUDENT' ? l.sectionLabel : l.typeLabel}
        </p>
        <p className="small muted">{l.reason}</p>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
        <label className="field">
          {approve ? 'Note (optional)' : 'Why not? (shown to the person who asked)'}
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} required={!approve} />
        </label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className={`btn ${approve ? 'btn-primary' : 'btn-danger'}`} disabled={save.isPending || (!approve && !note.trim())}>
            {approve ? 'Approve' : "Don't approve"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function Dates({ from, to, setFrom, setTo }: { from: string; to: string; setFrom: (v: string) => void; setTo: (v: string) => void }) {
  const days = from && to && from <= to ? leaveDays(from, to) : 0;
  return (
    <>
      <label className="field">First day<input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); if (!to || e.target.value > to) setTo(e.target.value); }} required /></label>
      <label className="field">
        Last day
        <input className="input" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required />
        {days > 0 && <span className="hint">{days} school {days === 1 ? 'day' : 'days'} (Sundays not counted)</span>}
      </label>
    </>
  );
}

function StaffForm({ today, onClose, onDone }: { today: string; onClose: () => void; onDone: (message: string) => void }) {
  const qc = useQueryClient();
  const [type, setType] = useState<string>(STAFF_LEAVE_TYPES[0].key);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api('/api/leave/staff', { method: 'POST', body: { type, fromDate: from, toDate: to, reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['leave'] });
      onDone('Leave applied for. You will see the decision here.');
    },
  });
  return (
    <Modal title="Apply for leave" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
        <div className="form-grid">
          <label className="field">
            Kind of leave
            <select className="select" value={type} onChange={(e) => setType(e.target.value)}>
              {STAFF_LEAVE_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </label>
          <Dates from={from} to={to} setFrom={setFrom} setTo={setTo} />
        </div>
        <label className="field">Reason<input className="input" value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={300} /></label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending}>Apply</button>
        </div>
      </form>
    </Modal>
  );
}

type PickedStudent = Pick<StudentListItem, 'id' | 'name' | 'sectionLabel' | 'rollNo'>;

export function StudentForm({
  today,
  student: preset,
  onClose,
  onDone,
}: {
  today: string;
  /** Set when the form opens for one child (a parent's home screen). */
  student?: PickedStudent;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const search = useDeferredValue(q.trim());
  const [student, setStudent] = useState<PickedStudent | null>(preset ?? null);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');
  const results = useQuery({
    queryKey: ['students', search, '', 'ACTIVE'],
    queryFn: () => api<{ students: StudentListItem[] }>(`/api/students?${new URLSearchParams({ q: search }).toString()}`),
    enabled: !student && search.length >= 2,
  });
  const save = useMutation({
    mutationFn: () => api<{ status: string }>('/api/leave/students', { method: 'POST', body: { studentId: student!.id, fromDate: from, toDate: to, reason } }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['leave'] });
      void qc.invalidateQueries({ queryKey: ['attendance'] });
      void qc.invalidateQueries({ queryKey: ['family'] });
      onDone(res.status === 'APPROVED' ? `Leave recorded and approved for ${student!.name}.` : `Leave recorded for ${student!.name}. It is waiting for the class teacher to approve.`);
    },
  });
  return (
    <Modal title={preset ? `Ask for leave for ${preset.name}` : 'Record student leave'} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.error && <Notice tone="bad">{save.error.message}</Notice>}
        {student ? (
          <div className="row-center">
            <Avatar name={student.name} />
            <div style={{ flex: 1 }}>
              <p className="small strong">{student.name}</p>
              <p className="tiny muted num">{student.sectionLabel} · Roll {student.rollNo ?? '–'}</p>
            </div>
            {!preset && <button type="button" className="btn" onClick={() => setStudent(null)}>Change</button>}
          </div>
        ) : (
          <>
            <label className="field">
              Student
              <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or admission number" autoFocus />
            </label>
            {results.data && (
              <ul className="pick-list">
                {results.data.students.slice(0, 6).map((s) => (
                  <li key={s.id}>
                    <button type="button" onClick={() => setStudent(s)}>
                      <Avatar name={s.name} />
                      <span>
                        <span className="small strong" style={{ display: 'block' }}>{s.name}</span>
                        <span className="tiny muted num">{s.sectionLabel} · Roll {s.rollNo ?? '–'} · Adm {s.admissionNo}</span>
                      </span>
                    </button>
                  </li>
                ))}
                {results.data.students.length === 0 && <li className="empty">No student matches.</li>}
              </ul>
            )}
          </>
        )}
        <div className="form-grid">
          <Dates from={from} to={to} setFrom={setFrom} setTo={setTo} />
        </div>
        <label className="field">Reason<input className="input" value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={300} placeholder="e.g. Fever, note from mother" /></label>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending || !student}>Record leave</button>
        </div>
      </form>
    </Modal>
  );
}
