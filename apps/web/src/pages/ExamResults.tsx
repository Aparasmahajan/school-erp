import { useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { ExamResult } from '@school/core/browser';
import { api, errorText } from '../lib/api';
import { pct } from '../lib/format';
import { markText, RESULT_LABEL, type SectionResults } from '../lib/exams';
import { Icon } from '../components/Icon';
import { Empty, Notice, Page, Spinner } from '../components/ui';

/** Colour + shape + word for an overall result. */
export function ResultBadge({ result }: { result: ExamResult }) {
  if (result.result === 'PASS') return <span className="badge badge-ok"><Icon name="check" size={12} /> {RESULT_LABEL.PASS}</span>;
  if (result.result === 'NEEDS_IMPROVEMENT') return <span className="badge badge-bad"><Icon name="alert" size={12} /> {RESULT_LABEL.NEEDS_IMPROVEMENT}</span>;
  return <span className="badge badge-muted"><Icon name="clock" size={12} /> {result.missing} {result.missing === 1 ? 'mark' : 'marks'} to come</span>;
}

/** A section's results in one exam: every subject, the total, percentage and grade. */
export function ExamResults() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const sectionId = params.get('section') ?? '';
  const q = useQuery({ queryKey: ['results', id, sectionId], queryFn: () => api<SectionResults>(`/api/exams/${id}/results?sectionId=${sectionId}`) });
  const d = q.data;

  return (
    <Page
      eyebrow={d ? <Link to={`/exams/${d.exam.id}`}>{d.exam.name}</Link> : 'Results'}
      title={d ? `Results · ${d.section.label}` : 'Results'}
      actions={d && <button type="button" className="btn no-print" onClick={() => window.print()}><Icon name="printer" size={18} /> Print</button>}
    >
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{errorText(q.error)}</Notice>}
      {d && (
        <>
          <div className="grid-kpi no-print">
            <section className="card kpi"><p className="label">Students</p><p className="value">{d.summary.students}</p></section>
            <section className="card kpi"><p className="label">All marks in</p><p className="value">{d.summary.complete}</p></section>
            <section className="card kpi"><p className="label">Passed</p><p className="value">{d.summary.passed}</p></section>
            <section className="card kpi"><p className="label">Class average</p><p className="value">{pct(d.summary.average)}</p></section>
          </div>
          {d.rows.length === 0 && <Empty>No students in this section.</Empty>}
          {d.rows.length > 0 && (
            <section className="card card-flush print-area">
              <div className="print-only" style={{ padding: '0 0 12px' }}>
                <h2>{d.exam.name} · {d.section.label}</h2>
              </div>
              <div className="table-wrap">
                <table className="table result-table">
                  <thead>
                    <tr>
                      <th scope="col">Roll</th>
                      <th scope="col">Student</th>
                      {d.papers.map((p) => <th key={p.id} scope="col" className="num-col">{p.subject}<span className="tiny"> /{p.maxMarks}</span></th>)}
                      <th scope="col" className="num-col">Total</th>
                      <th scope="col" className="num-col">%</th>
                      <th scope="col">Grade</th>
                      <th scope="col">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.rows.map((r) => (
                      <tr key={r.id}>
                        <td className="num">{r.rollNo ?? '–'}</td>
                        <td><Link to={`/report-card/${r.id}`} className="small strong">{r.name}</Link></td>
                        {r.result.subjects.map((s) => (
                          <td key={s.paperId} className={`num num-col${s.passed === false ? ' fail' : ''}`}>
                            {markText(s.mark)}
                            {s.grade && <span className="tiny muted"> {s.grade}</span>}
                          </td>
                        ))}
                        <td className="num num-col strong">{r.result.max ? `${r.result.obtained}/${r.result.max}` : '–'}</td>
                        <td className="num num-col">{pct(r.result.percent)}</td>
                        <td className="strong">{r.result.grade || '–'}</td>
                        <td><ResultBadge result={r.result} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <p className="small muted no-print">
            Grades: {d.grading.bands.map((b) => `${b.grade} from ${b.min}%`).join(' · ')}. Pass mark {d.grading.passPercent}% in each subject; AB counts as 0, EX is left out.
          </p>
        </>
      )}
    </Page>
  );
}
