import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { markProblem, type MarkValue } from '@school/core/browser';
import { api, errorText } from '../lib/api';
import { dateTime, shortDate } from '../lib/format';
import { markText, type MarksSheet as Sheet } from '../lib/exams';
import { Icon } from '../components/Icon';
import { Empty, Notice, Page, Spinner } from '../components/ui';

/** What a typed cell means: '' not entered, a mark, or a problem to show. */
function parse(text: string, max: number): { value: MarkValue | null; problem: string | null } {
  const t = text.trim().toUpperCase();
  if (!t) return { value: null, problem: null };
  if (t === 'AB' || t === 'A') return { value: 'AB', problem: null };
  if (t === 'EX' || t === 'E') return { value: 'EX', problem: null };
  const n = Number(t);
  if (!Number.isFinite(n) || !/^\d+(\.\d+)?$/.test(t)) return { value: null, problem: 'Type a number, AB or EX.' };
  return { value: n, problem: markProblem(n, max) };
}

/** One paper's marks for one section. Type a mark and press Enter to move down. */
export function MarksSheet() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const sectionId = params.get('section') ?? '';
  const paperId = params.get('paper') ?? '';
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['marks', id, sectionId, paperId],
    queryFn: () => api<Sheet>(`/api/exams/${id}/sheet?sectionId=${sectionId}&paperId=${paperId}`),
  });
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<{ savedAt: string; changed: number } | null>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const d = q.data;

  useEffect(() => {
    if (d) setTexts(Object.fromEntries(d.roster.map((s) => [s.id, d.marks[s.id] === undefined ? '' : markText(d.marks[s.id])])));
  }, [d]);

  const parsed = useMemo(() => {
    const out: Record<string, ReturnType<typeof parse>> = {};
    if (d) for (const s of d.roster) out[s.id] = parse(texts[s.id] ?? '', d.paper.maxMarks);
    return out;
  }, [texts, d]);

  const save = useMutation({
    mutationFn: () => {
      const marks: Record<string, MarkValue> = {};
      for (const [sid, p] of Object.entries(parsed)) if (p.value !== null) marks[sid] = p.value;
      return api<{ savedAt: string; changed: number }>(`/api/exams/${id}/sheet`, { method: 'PUT', body: { sectionId, paperId, marks } });
    },
    onSuccess: (r) => {
      setSaved(r);
      void qc.invalidateQueries({ queryKey: ['marks', id, sectionId, paperId] });
      void qc.invalidateQueries({ queryKey: ['exam', id] });
    },
  });

  if (q.isPending) return <Page title="Marks"><Spinner /></Page>;
  if (q.error || !d) return <Page title="Marks"><Notice tone="bad">{errorText(q.error)}</Notice></Page>;

  const problems = Object.values(parsed).filter((p) => p.problem).length;
  const entered = Object.values(parsed).filter((p) => p.value !== null).length;
  const dirty = d.roster.some((s) => {
    const was = d.marks[s.id];
    return (parsed[s.id]?.value ?? null) !== (was === undefined ? null : was);
  });
  const numbers = Object.values(parsed).map((p) => p.value).filter((v): v is number => typeof v === 'number');
  const average = numbers.length ? Math.round((numbers.reduce((a, b) => a + b, 0) / numbers.length) * 10) / 10 : null;

  const move = (i: number, by: number) => inputs.current[i + by]?.focus();

  return (
    <Page
      eyebrow={<Link to={`/exams/${d.exam.id}`}>{d.exam.name}</Link>}
      title={`${d.paper.subject} · ${d.section.label}`}
    >
      <div className="split">
        <section className="card card-flush wide" aria-label={`${d.paper.subject} marks for ${d.section.label}`}>
          {d.roster.length === 0 && <Empty>No students in this section.</Empty>}
          {d.roster.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Roll</th>
                    <th scope="col">Student</th>
                    <th scope="col">Marks (out of {d.paper.maxMarks})</th>
                  </tr>
                </thead>
                <tbody>
                  {d.roster.map((s, i) => {
                    const p = parsed[s.id];
                    return (
                      <tr key={s.id} className={p?.problem ? 'has-problem' : undefined}>
                        <td className="num">{s.rollNo ?? '–'}</td>
                        <td>
                          <p className="small strong">{s.name}</p>
                          <p className="tiny muted">Adm {s.admissionNo}{s.left && ' · no longer in this section'}</p>
                        </td>
                        <td>
                          {d.canEdit ? (
                            <>
                              <input
                                ref={(el) => { inputs.current[i] = el; }}
                                className="input num"
                                style={{ width: 110 }}
                                inputMode="decimal"
                                autoComplete="off"
                                aria-label={`Marks for ${s.name}`}
                                aria-invalid={!!p?.problem}
                                value={texts[s.id] ?? ''}
                                onChange={(e) => { setSaved(null); setTexts((t) => ({ ...t, [s.id]: e.target.value })); }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); move(i, 1); }
                                  if (e.key === 'ArrowUp') { e.preventDefault(); move(i, -1); }
                                }}
                              />
                              {p?.problem && <p className="tiny" style={{ color: 'var(--bad-text)', marginTop: 4 }}><Icon name="alert" size={12} /> {p.problem}</p>}
                            </>
                          ) : (
                            <span className="num strong">{d.marks[s.id] === undefined ? '–' : markText(d.marks[s.id])}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <aside className="narrow">
          <section className="card stack">
            <h2>{d.paper.subject}</h2>
            <p className="small muted">Out of {d.paper.maxMarks}{d.paper.date && ` · ${shortDate(d.paper.date)}`}</p>
            <div className="tally">
              <div>
                <p>Entered</p>
                <p>{entered} / {d.roster.length}</p>
              </div>
              <div>
                <p>Average</p>
                <p>{average ?? '–'}</p>
              </div>
            </div>
            {d.savedAt && <p className="tiny muted">Last saved by {d.savedBy || 'someone'}, {dateTime(d.savedAt)}.</p>}
          </section>
          {d.canEdit && (
            <Notice tone="info">
              Type the marks and press Enter to go down the list. Half marks are fine. Type <strong>AB</strong> for absent (counts as 0) or <strong>EX</strong> for exempt (left out of the total). Leave a box empty if the mark isn't ready.
            </Notice>
          )}
          {d.locked && d.canEdit && <Notice tone="warn">Results are published. Any change is recorded with the old and new marks.</Notice>}
          {d.locked && !d.canEdit && <Notice tone="info">Results are published, so these marks are locked.</Notice>}
          {!d.locked && !d.canEdit && <Notice tone="info">You can see these marks but not change them.</Notice>}
          {save.error && <Notice tone="bad">{errorText(save.error)}</Notice>}
          {saved && !dirty && <Notice tone="ok">Saved at {dateTime(saved.savedAt)}.</Notice>}
          {d.canEdit && (
            <>
              <button type="button" className="btn btn-primary btn-big" disabled={save.isPending || !dirty || problems > 0} onClick={() => save.mutate()}>
                {save.isPending ? 'Saving…' : problems ? `Fix ${problems} ${problems === 1 ? 'mark' : 'marks'} first` : 'Save marks'}
              </button>
              {dirty && <p className="tiny muted" style={{ textAlign: 'center' }}>Unsaved changes.</p>}
            </>
          )}
        </aside>
      </div>
    </Page>
  );
}
