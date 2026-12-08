import { useQuery } from '@tanstack/react-query';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, errorText } from '../lib/api';
import { initials, pct } from '../lib/format';
import { markText, RESULT_LABEL, type StudentResults } from '../lib/exams';
import { Icon } from '../components/Icon';
import { Empty, Notice, Page, Spinner } from '../components/ui';
import { ExamStatusBadge } from './Exams';
import { ResultBadge } from './ExamResults';

/** "16 Sept 2014": a date of birth needs its year. */
function fullDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * A student's report card for a year: every exam side by side (no weighting), or one exam
 * with `?exam=`. Parents see published exams only (the server decides); staff also see drafts.
 */
export function ReportCard() {
  const { studentId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const year = params.get('year') ?? '';
  const only = params.get('exam') ?? '';
  const q = useQuery({
    queryKey: ['report-card', studentId, year],
    queryFn: () => api<StudentResults>(`/api/exams/students/${studentId}${year ? `?year=${encodeURIComponent(year)}` : ''}`),
  });
  const d = q.data;
  const exams = (d?.exams ?? []).filter((e) => !only || e.id === only);
  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  // Subjects in the order they first appear, across the exams shown.
  const subjects: string[] = [];
  for (const e of exams) for (const s of e.result.subjects) if (!subjects.includes(s.subject)) subjects.push(s.subject);

  return (
    <Page
      eyebrow={d?.student.sectionLabel ?? 'Report card'}
      title={d ? `Report card · ${d.student.name}` : 'Report card'}
      actions={
        d && exams.length > 0 && (
          <button type="button" className="btn no-print" onClick={() => window.print()}>
            <Icon name="printer" size={18} /> Print
          </button>
        )
      }
    >
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{errorText(q.error)}</Notice>}
      {d && (
        <>
          <div className="row no-print">
            {d.years.length > 1 && (
              <label className="field">
                Year
                <select className="select" value={d.year} onChange={(e) => set('year', e.target.value)}>
                  {d.years.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </label>
            )}
            {d.exams.length > 1 && (
              <label className="field">
                Show
                <select className="select" value={only} onChange={(e) => set('exam', e.target.value)}>
                  <option value="">Every exam this year</option>
                  {d.exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </label>
            )}
          </div>
          {exams.length === 0 && <Empty>No results yet for {d.year}.</Empty>}
          {exams.some((e) => e.status === 'DRAFT') && (
            <Notice tone="warn">Exams marked “Draft” aren't published: parents can't see them yet, and marks may still change.</Notice>
          )}
          {exams.length > 0 && (
            <article className="report-card print-area" aria-label={`Report card for ${d.student.name}`}>
              <header className="receipt-head">
                <div className="crest" aria-hidden="true">{initials(d.school.name) || 'S'}</div>
                <div>
                  <p className="strong" style={{ fontSize: 18 }}>{d.school.name}</p>
                  <p className="small">Report card · Academic year {d.year}{only && exams[0] ? ` · ${exams[0].name}` : ''}</p>
                </div>
              </header>
              <div className="report-meta">
                <p><span className="muted">Name</span> <strong>{d.student.name}</strong></p>
                <p><span className="muted">Class</span> <strong>{d.student.sectionLabel}</strong></p>
                <p><span className="muted">Roll no.</span> <strong className="num">{d.student.rollNo ?? '–'}</strong></p>
                <p><span className="muted">Admission no.</span> <strong className="num">{d.student.admissionNo}</strong></p>
                {d.student.dob && <p><span className="muted">Date of birth</span> <strong className="num">{fullDate(d.student.dob)}</strong></p>}
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Subject</th>
                      {exams.map((e) => (
                        <th key={e.id} scope="col" className="num-col">
                          {e.name}
                          {e.status === 'DRAFT' && <span className="no-print"> <ExamStatusBadge status="DRAFT" /></span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {subjects.map((subject) => (
                      <tr key={subject}>
                        <th scope="row" style={{ textTransform: 'none', letterSpacing: 0, fontSize: 14, background: 'none' }}>{subject}</th>
                        {exams.map((e) => {
                          const s = e.result.subjects.find((x) => x.subject === subject);
                          return (
                            <td key={e.id} className={`num-col${s?.passed === false ? ' fail' : ''}`}>
                              {s ? <>{markText(s.mark)}<span className="muted">/{s.maxMarks}</span>{s.grade && <strong> {s.grade}</strong>}</> : <span className="muted">—</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    <tr className="total-row">
                      <td>Total</td>
                      {exams.map((e) => <td key={e.id} className="num-col">{e.result.max ? `${e.result.obtained}/${e.result.max}` : '–'}</td>)}
                    </tr>
                    <tr>
                      <td>Percentage</td>
                      {exams.map((e) => <td key={e.id} className="num-col strong">{pct(e.result.percent)}</td>)}
                    </tr>
                    <tr>
                      <td>Grade</td>
                      {exams.map((e) => <td key={e.id} className="num-col strong">{e.result.grade || '–'}</td>)}
                    </tr>
                    <tr>
                      <td>Result</td>
                      {exams.map((e) => (
                        <td key={e.id} className="num-col">
                          <span className="no-print"><ResultBadge result={e.result} /></span>
                          <span className="print-only">{e.result.result ? RESULT_LABEL[e.result.result] : 'Incomplete'}</span>
                          {e.result.failed.length > 0 && <p className="tiny fail">Below pass mark: {e.result.failed.join(', ')}</p>}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="tiny muted">
                Grades: {d.grading.bands.map((b) => `${b.grade} ${b.min}%+`).join(' · ')}. Pass mark {d.grading.passPercent}% in each subject. AB: absent (counts as 0). EX: exempt.
              </p>
              <div className="report-sign">
                <span>Class teacher</span>
                <span>Principal</span>
                <span>Parent</span>
              </div>
            </article>
          )}
        </>
      )}
    </Page>
  );
}
