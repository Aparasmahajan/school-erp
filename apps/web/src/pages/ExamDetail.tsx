import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, errorText } from '../lib/api';
import { dateTime, shortDate } from '../lib/format';
import type { ExamDetail as Detail } from '../lib/exams';
import { Icon } from '../components/Icon';
import { Empty, Modal, Notice, Page, Spinner } from '../components/ui';
import { ExamForm, ExamStatusBadge } from './Exams';

/** One exam: how far marks entry has got in each section and subject, and publishing. */
export function ExamDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['exam', id], queryFn: () => api<Detail>(`/api/exams/${id}`) });
  const [editing, setEditing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['exam', id] });
    void qc.invalidateQueries({ queryKey: ['exams'] });
  };
  const unpublish = useMutation({ mutationFn: () => api(`/api/exams/${id}/unpublish`, { method: 'POST', body: {} }), onSuccess: refresh });
  const remove = useMutation({
    mutationFn: () => api(`/api/exams/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['exams'] });
      navigate('/exams', { replace: true });
    },
  });

  const d = q.data;
  return (
    <Page
      eyebrow={<Link to="/exams">Exams</Link>}
      title={d?.exam.name ?? 'Exam'}
      actions={
        d && (
          <div className="row-center">
            {d.canManage && <button type="button" className="btn" onClick={() => setEditing(true)}>Change</button>}
            {d.canManage && !d.hasMarks && d.exam.status === 'DRAFT' && (
              <button type="button" className="btn btn-ghost btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()}>Delete</button>
            )}
            {d.canPublish && d.exam.status === 'DRAFT' && (
              <button type="button" className="btn btn-primary" onClick={() => setPublishing(true)}>Publish results</button>
            )}
            {d.canPublish && d.exam.status === 'PUBLISHED' && (
              <button type="button" className="btn" disabled={unpublish.isPending} onClick={() => unpublish.mutate()}>Unpublish</button>
            )}
          </div>
        )
      }
    >
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{q.error.message}</Notice>}
      {(unpublish.error || remove.error) && <Notice tone="bad">{errorText(unpublish.error ?? remove.error)}</Notice>}
      {d && (
        <>
          <div className="row-center">
            <ExamStatusBadge status={d.exam.status} />
            <span className="small muted num">
              {shortDate(d.exam.startDate)} – {shortDate(d.exam.endDate)} · Year {d.exam.academicYear}
            </span>
          </div>
          {d.exam.status === 'PUBLISHED' && (
            <Notice tone="info">
              Published {dateTime(d.exam.publishedAt)}. Parents can see these results, and marks are locked: only someone allowed to change published marks can edit them.
            </Notice>
          )}
          {d.classes.every((c) => c.sections.length === 0) && <Empty>None of the sections in this exam are yours.</Empty>}
          {d.classes
            .filter((c) => c.sections.length > 0)
            .map((c) => (
              <section key={c.id} className="card card-flush" aria-labelledby={`cls-${c.id}`}>
                <div className="card-head" style={{ padding: '14px 16px', margin: 0 }}>
                  <h2 id={`cls-${c.id}`}>{c.name}</h2>
                  <span className="small muted">{c.papers.map((p) => `${p.subject} (${p.maxMarks})`).join(' · ')}</span>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Section</th>
                        {c.papers.map((p) => <th key={p.id} scope="col">{p.subject}</th>)}
                        <th scope="col"><span className="sr-only">Results</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.sections.map((s) => (
                        <tr key={s.id}>
                          <th scope="row" className="strong" style={{ textTransform: 'none', letterSpacing: 0, fontSize: 14, background: 'none', color: 'var(--text)' }}>{s.label}</th>
                          {s.papers.map((p) => (
                            <td key={p.paperId}>
                              <SheetCell examId={d.exam.id} sectionId={s.id} paper={p} />
                            </td>
                          ))}
                          <td>{s.canView && <Link to={`/exams/${d.exam.id}/results?section=${s.id}`}>Results</Link>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}
          {editing && <ExamForm existing={d} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); refresh(); }} />}
          {publishing && <PublishDialog examId={d.exam.id} name={d.exam.name} onClose={() => setPublishing(false)} onDone={() => { setPublishing(false); refresh(); }} />}
        </>
      )}
    </Page>
  );
}

/** Progress of one marks sheet: colour + shape + word, and a link to open it. */
function SheetCell({ examId, sectionId, paper }: { examId: string; sectionId: string; paper: Detail['classes'][number]['sections'][number]['papers'][number] }) {
  const done = paper.total > 0 && paper.entered >= paper.total;
  const badge = done ? (
    <span className="badge badge-ok"><Icon name="check" size={12} /> Done</span>
  ) : paper.entered > 0 ? (
    <span className="badge badge-warn"><Icon name="clock" size={12} /> {paper.entered} of {paper.total}</span>
  ) : (
    <span className="badge badge-muted">Not started</span>
  );
  if (!paper.canView) return badge;
  return (
    <Link to={`/exams/${examId}/marks?section=${sectionId}&paper=${paper.paperId}`} className="row-center" style={{ gap: 6, textDecoration: 'none', minHeight: 44 }}>
      {badge}
      <span className="small">{paper.canEdit ? (paper.entered ? 'Edit' : 'Enter') : 'View'}</span>
    </Link>
  );
}

function PublishDialog({ examId, name, onClose, onDone }: { examId: string; name: string; onClose: () => void; onDone: () => void }) {
  const [missing, setMissing] = useState<{ missing: number; sheets: number } | null>(null);
  const publish = useMutation({
    mutationFn: (confirmIncomplete: boolean) => api(`/api/exams/${examId}/publish`, { method: 'POST', body: { confirmIncomplete } }),
    onSuccess: onDone,
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409 && typeof (err.data as { missing?: number } | null)?.missing === 'number') {
        setMissing(err.data as unknown as { missing: number; sheets: number });
      }
    },
  });
  return (
    <Modal title={`Publish ${name}`} onClose={onClose}>
      <div className="stack">
        <p className="small">Parents will see these results and report cards in their app. Marks are then locked for teachers.</p>
        {missing ? (
          <Notice tone="warn">
            {missing.missing} marks are still missing on {missing.sheets} {missing.sheets === 1 ? 'sheet' : 'sheets'}. Students with missing marks show no overall result.
          </Notice>
        ) : (
          publish.error && <Notice tone="bad">{errorText(publish.error)}</Notice>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {missing ? (
            <button type="button" className="btn btn-primary" disabled={publish.isPending} onClick={() => publish.mutate(true)}>Publish anyway</button>
          ) : (
            <button type="button" className="btn btn-primary" disabled={publish.isPending} onClick={() => publish.mutate(false)}>{publish.isPending ? 'Publishing…' : 'Publish results'}</button>
          )}
        </div>
      </div>
    </Modal>
  );
}
