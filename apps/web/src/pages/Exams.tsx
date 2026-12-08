import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { DEFAULT_GRADING, type Grading } from '@school/core/browser';
import { api, errorText } from '../lib/api';
import { shortDate } from '../lib/format';
import type { ExamDetail, ExamList, ExamListItem } from '../lib/exams';
import type { ClassInfo } from '../lib/types';
import { Icon } from '../components/Icon';
import { Empty, Modal, Notice, Page, Spinner } from '../components/ui';

/** Colour + shape + word. */
export function ExamStatusBadge({ status }: { status: ExamListItem['status'] }) {
  return status === 'PUBLISHED' ? (
    <span className="badge badge-ok"><Icon name="check" size={12} /> Published</span>
  ) : (
    <span className="badge badge-warn"><Icon name="clock" size={12} /> Draft: staff only</span>
  );
}

export function Exams() {
  const q = useQuery({ queryKey: ['exams'], queryFn: () => api<ExamList>('/api/exams') });
  const [creating, setCreating] = useState(false);
  const [grading, setGrading] = useState(false);
  const navigate = useNavigate();

  return (
    <Page
      title="Exams"
      eyebrow="Marks, results and report cards"
      actions={
        q.data?.canManage && (
          <div className="row-center">
            <button type="button" className="btn" onClick={() => setGrading(true)}>Grade bands</button>
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size={18} /> New exam
            </button>
          </div>
        )
      }
    >
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{q.error.message}</Notice>}
      {q.data && q.data.exams.length === 0 && (
        <Empty>{q.data.canManage ? 'No exams yet. Set one up with “New exam”.' : 'No exams yet.'}</Empty>
      )}
      {q.data && q.data.exams.length > 0 && (
        <section className="card card-flush">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Exam</th>
                  <th scope="col">Dates</th>
                  <th scope="col">Classes</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {q.data.exams.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <Link to={`/exams/${e.id}`} className="strong">{e.name}</Link>
                      <p className="tiny muted">Year {e.academicYear}</p>
                    </td>
                    <td className="small num">{shortDate(e.startDate)} – {shortDate(e.endDate)}</td>
                    <td className="small">{classRange(e.classes.map((c) => c.name))}</td>
                    <td><ExamStatusBadge status={e.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {creating && <ExamForm onClose={() => setCreating(false)} onSaved={(id) => navigate(`/exams/${id}`)} />}
      {grading && <GradingForm onClose={() => setGrading(false)} />}
    </Page>
  );
}

/** "Class 6 – Class 10" when the classes run on, else a list. */
function classRange(names: string[]): string {
  if (names.length <= 2) return names.join(', ');
  return `${names[0]} – ${names[names.length - 1]} (${names.length} classes)`;
}

const DEFAULT_SUBJECTS = ['English', 'Hindi', 'Mathematics', 'Science', 'Social Science'];

interface PaperDraft {
  id?: string;
  subject: string;
  maxMarks: string;
  date: string;
}

/** Set up an exam, or change one (`existing`). Subjects are per class; "Copy to all classes" helps. */
export function ExamForm({ existing, onClose, onSaved }: { existing?: ExamDetail; onClose: () => void; onSaved: (id: string) => void }) {
  const qc = useQueryClient();
  const classes = useQuery({ queryKey: ['classes'], queryFn: () => api<{ classes: ClassInfo[] }>('/api/classes') });
  const [name, setName] = useState(existing?.exam.name ?? '');
  const [startDate, setStartDate] = useState(existing?.exam.startDate ?? '');
  const [endDate, setEndDate] = useState(existing?.exam.endDate ?? '');
  const [papers, setPapers] = useState<Record<string, PaperDraft[]>>(() =>
    Object.fromEntries(
      (existing?.classes ?? []).map((c) => [c.id, c.papers.map((p) => ({ id: p.id, subject: p.subject, maxMarks: String(p.maxMarks), date: p.date }))])
    )
  );
  const [open, setOpen] = useState<string>(existing?.classes[0]?.id ?? '');
  const locked = existing?.exam.status === 'PUBLISHED';
  const picked = (classes.data?.classes ?? []).filter((c) => c.id in papers);

  const toggleClass = (id: string) => {
    setPapers((all) => {
      const next = { ...all };
      if (id in next) delete next[id];
      else {
        const template = Object.values(all)[0];
        next[id] = template ? template.map((p) => ({ subject: p.subject, maxMarks: p.maxMarks, date: p.date })) : DEFAULT_SUBJECTS.map((subject) => ({ subject, maxMarks: '', date: '' }));
      }
      return next;
    });
    if (!(id in papers)) setOpen(id);
  };
  const editPaper = (classId: string, i: number, patch: Partial<PaperDraft>) =>
    setPapers((all) => ({ ...all, [classId]: all[classId]!.map((p, j) => (j === i ? { ...p, ...patch } : p)) }));
  const copyToAll = (from: string) =>
    setPapers((all) =>
      Object.fromEntries(
        Object.keys(all).map((id) => [
          id,
          id === from
            ? all[id]!
            : all[from]!.map((p) => ({ id: all[id]!.find((x) => x.subject.toLowerCase() === p.subject.toLowerCase())?.id, subject: p.subject, maxMarks: p.maxMarks, date: p.date })),
        ])
      )
    );

  const save = useMutation({
    mutationFn: () => {
      const classIds = (classes.data?.classes ?? []).filter((c) => c.id in papers).map((c) => c.id);
      const body = {
        name,
        startDate,
        endDate,
        classIds,
        papers: classIds.flatMap((classId) =>
          papers[classId]!
            .filter((p) => p.subject.trim())
            .map((p) => ({ ...(p.id ? { id: p.id } : {}), classId, subject: p.subject.trim(), maxMarks: Number(p.maxMarks), date: p.date }))
        ),
      };
      return existing
        ? api(`/api/exams/${existing.exam.id}`, { method: 'PUT', body }).then(() => ({ id: existing.exam.id }))
        : api<{ id: string }>('/api/exams', { method: 'POST', body });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['exams'] });
      void qc.invalidateQueries({ queryKey: ['exam', r.id] });
      onSaved(r.id);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate();
  }

  const current = papers[open];
  return (
    <Modal title={existing ? `Change ${existing.exam.name}` : 'New exam'} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {save.error && <Notice tone="bad">{errorText(save.error)}</Notice>}
        {locked && <Notice tone="info">Results are published, so only the name and dates can change. Unpublish to change classes or subjects.</Notice>}
        <label className="field">
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Unit test 2, Half-yearly, Annual…" required maxLength={80} />
        </label>
        <div className="row">
          <label className="field grow">
            First day
            <input className="input" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          </label>
          <label className="field grow">
            Last day
            <input className="input" type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} required />
          </label>
        </div>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={locked}>
          <legend className="small strong" style={{ marginBottom: 6 }}>Classes</legend>
          {classes.isPending && <Spinner />}
          <div className="row-center" style={{ gap: 6 }}>
            {(classes.data?.classes ?? []).map((c) => (
              <button key={c.id} type="button" className="btn" aria-pressed={c.id in papers} onClick={() => toggleClass(c.id)}>
                {c.id in papers && <Icon name="check" size={16} />} {c.name}
              </button>
            ))}
          </div>
        </fieldset>
        {picked.length > 0 && (
          <fieldset style={{ border: 0, padding: 0, margin: 0 }} disabled={locked}>
            <legend className="small strong" style={{ marginBottom: 6 }}>Subjects and maximum marks</legend>
            <div className="row-center" style={{ gap: 6, marginBottom: 8 }} role="tablist" aria-label="Class">
              {picked.map((c) => (
                <button key={c.id} type="button" role="tab" className={`btn${open === c.id ? ' btn-primary' : ''}`} aria-selected={open === c.id} onClick={() => setOpen(c.id)}>
                  {c.name} <span className="tiny muted">({papers[c.id]!.filter((p) => p.subject.trim()).length})</span>
                </button>
              ))}
            </div>
            {current && (
              <div className="stack" style={{ gap: 8 }}>
                {current.map((p, i) => (
                  <div key={i} className="row" style={{ alignItems: 'center' }}>
                    <label className="field grow">
                      <span className="sr-only">Subject</span>
                      <input className="input" value={p.subject} placeholder="Subject" onChange={(e) => editPaper(open, i, { subject: e.target.value })} maxLength={60} />
                    </label>
                    <label className="field" style={{ width: 110 }}>
                      <span className="sr-only">Maximum marks for {p.subject || 'this subject'}</span>
                      <input className="input num" inputMode="numeric" value={p.maxMarks} placeholder="Max" onChange={(e) => editPaper(open, i, { maxMarks: e.target.value.replace(/\D/g, '') })} required={!!p.subject.trim()} />
                    </label>
                    <label className="field" style={{ width: 170 }}>
                      <span className="sr-only">Date of {p.subject || 'this paper'}</span>
                      <input className="input" type="date" value={p.date} min={startDate} max={endDate} onChange={(e) => editPaper(open, i, { date: e.target.value })} />
                    </label>
                    <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPapers((all) => ({ ...all, [open]: all[open]!.filter((_, j) => j !== i) }))}>
                      <Icon name="close" label={`Remove ${p.subject || 'this row'}`} />
                    </button>
                  </div>
                ))}
                <div className="row-center">
                  <button type="button" className="btn" onClick={() => setPapers((all) => ({ ...all, [open]: [...all[open]!, { subject: '', maxMarks: current[0]?.maxMarks ?? '', date: '' }] }))}>
                    <Icon name="plus" size={16} /> Add a subject
                  </button>
                  {picked.length > 1 && (
                    <button type="button" className="btn btn-ghost" onClick={() => copyToAll(open)}>Use these subjects for every class</button>
                  )}
                </div>
              </div>
            )}
          </fieldset>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={save.isPending || picked.length === 0}>{save.isPending ? 'Saving…' : existing ? 'Save' : 'Create exam'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Grade bands and the pass mark, used for every exam's results. */
function GradingForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['grading'], queryFn: () => api<{ grading: Grading }>('/api/exams/grading') });
  const [draft, setDraft] = useState<{ bands: { min: string; grade: string }[]; pass: string } | null>(null);
  const value = draft ?? (q.data ? { bands: q.data.grading.bands.map((b) => ({ min: String(b.min), grade: b.grade })), pass: String(q.data.grading.passPercent) } : null);
  const save = useMutation({
    mutationFn: () =>
      api('/api/exams/grading', {
        method: 'PUT',
        body: { bands: value!.bands.filter((b) => b.grade.trim()).map((b) => ({ min: Number(b.min), grade: b.grade.trim() })), passPercent: Number(value!.pass) },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['grading'] });
      onClose();
    },
  });
  const set = (next: NonNullable<typeof value>) => setDraft(next);

  return (
    <Modal title="Grade bands" onClose={onClose}>
      {q.isPending && <Spinner />}
      {value && (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {save.error && <Notice tone="bad">{errorText(save.error)}</Notice>}
          <p className="small">A percentage gets the grade of the highest band it reaches. These apply to every exam, including published ones.</p>
          {value.bands.map((b, i) => (
            <div key={i} className="row" style={{ alignItems: 'center' }}>
              <label className="field grow">
                <span className="sr-only">Grade</span>
                <input className="input" value={b.grade} placeholder="Grade" maxLength={20} onChange={(e) => set({ ...value, bands: value.bands.map((x, j) => (j === i ? { ...x, grade: e.target.value } : x)) })} />
              </label>
              <label className="field" style={{ width: 150, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <span className="small">from</span>
                <input className="input num" inputMode="decimal" value={b.min} onChange={(e) => set({ ...value, bands: value.bands.map((x, j) => (j === i ? { ...x, min: e.target.value } : x)) })} aria-label={`Lowest percentage for ${b.grade || 'this grade'}`} />
                <span className="small">%</span>
              </label>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => set({ ...value, bands: value.bands.filter((_, j) => j !== i) })}>
                <Icon name="close" label={`Remove ${b.grade || 'this grade'}`} />
              </button>
            </div>
          ))}
          <div className="row-center">
            <button type="button" className="btn" onClick={() => set({ ...value, bands: [...value.bands, { min: '', grade: '' }] })}>
              <Icon name="plus" size={16} /> Add a grade
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => set({ bands: DEFAULT_GRADING.bands.map((b) => ({ min: String(b.min), grade: b.grade })), pass: String(DEFAULT_GRADING.passPercent) })}>
              Use the CBSE scale
            </button>
          </div>
          <label className="field" style={{ maxWidth: 220 }}>
            Pass mark per subject (%)
            <input className="input num" inputMode="decimal" value={value.pass} onChange={(e) => set({ ...value, pass: e.target.value })} />
          </label>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save grade bands'}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
