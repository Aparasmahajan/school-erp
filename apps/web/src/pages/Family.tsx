import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatInr, type MarkStatus } from '@school/core/browser';
import { api } from '../lib/api';
import { longDate, pct, shortDate } from '../lib/format';
import { useAccess, useMe } from '../lib/session';
import type { StudentResults } from '../lib/exams';
import type { FamilyChild, FamilyData } from '../lib/types';
import { Icon, type IconName } from '../components/Icon';
import { ReceiptModal } from '../components/Receipt';
import { Avatar, Empty, Notice, Page, Spinner } from '../components/ui';
import { StatusBadge, StudentForm } from './Leave';
import { ResultBadge } from './ExamResults';

/** Colour + shape + word, the same four marks as the register. */
const MARKS: Record<MarkStatus, { label: string; tone: string; icon: IconName }> = {
  P: { label: 'Present', tone: 'badge-ok', icon: 'check' },
  L: { label: 'Late', tone: 'badge-warn', icon: 'clock' },
  A: { label: 'Absent', tone: 'badge-bad', icon: 'close' },
  LV: { label: 'Leave', tone: 'badge-info', icon: 'leave' },
};

function Mark({ m }: { m: MarkStatus }) {
  const x = MARKS[m];
  return (
    <span className={`badge ${x.tone}`}>
      <Icon name={x.icon} size={14} /> {x.label}
    </span>
  );
}

const range = (from: string, to: string) => (from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`);

/** A parent's home: each of their children at this school, nothing else. */
export function Family() {
  const { data: me } = useMe();
  const q = useQuery({ queryKey: ['family'], queryFn: () => api<FamilyData>('/api/family') });
  const [receiptId, setReceiptId] = useState('');
  const [leaveFor, setLeaveFor] = useState<FamilyChild | null>(null);
  const [done, setDone] = useState('');
  const kids = q.data?.children ?? [];

  return (
    <Page eyebrow={me ? longDate(me.today) : ''} title={kids.length === 1 ? kids[0]!.firstName : 'My children'}>
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{q.error.message}</Notice>}
      {done && <Notice tone="ok">{done}</Notice>}
      {q.data && kids.length === 0 && (
        <Empty>Your login isn't linked to any student at the moment. If that's a mistake, contact the school office.</Empty>
      )}
      {kids.map((c) => (
        <Child key={c.id} c={c} onReceipt={setReceiptId} onLeave={() => setLeaveFor(c)} />
      ))}
      {receiptId && <ReceiptModal id={receiptId} onClose={() => setReceiptId('')} />}
      {leaveFor && q.data && (
        <StudentForm
          today={q.data.today}
          student={{ id: leaveFor.id, name: leaveFor.name, sectionLabel: leaveFor.sectionLabel, rollNo: leaveFor.rollNo }}
          onClose={() => setLeaveFor(null)}
          onDone={(m) => {
            setDone(m);
            setLeaveFor(null);
          }}
        />
      )}
    </Page>
  );
}

/** Published exam results: percentage, grade and a link to the report card. */
function Results({ studentId }: { studentId: string }) {
  const q = useQuery({ queryKey: ['report-card', studentId, ''], queryFn: () => api<StudentResults>(`/api/exams/students/${studentId}`) });
  if (q.isPending) return <Spinner />;
  if (q.error) return <p className="small muted">{q.error.message}</p>;
  const exams = q.data?.exams ?? [];
  return (
    <div className="stack" style={{ gap: 12 }}>
      <h3 className="family-h">Exam results</h3>
      {exams.length === 0 && <p className="small muted">No results published yet.</p>}
      {exams.length > 0 && (
        <ul className="day-list one-col" aria-label="Exam results">
          {exams.map((e) => (
            <li key={e.id}>
              <span>
                <span className="small strong" style={{ display: 'block' }}>{e.name}</span>
                <span className="tiny muted num">{pct(e.result.percent)}{e.result.grade && ` · Grade ${e.result.grade}`}</span>
              </span>
              <ResultBadge result={e.result} />
            </li>
          ))}
        </ul>
      )}
      {exams.length > 0 && (
        <Link to={`/report-card/${studentId}`} className="btn" style={{ alignSelf: 'flex-start' }}>
          <Icon name="exam" size={18} /> Report card
        </Link>
      )}
    </div>
  );
}

function Child({ c, onReceipt, onLeave }: { c: FamilyChild; onReceipt: (id: string) => void; onLeave: () => void }) {
  const access = useAccess();
  const a = c.attendance;
  const f = c.fees;
  return (
    <section className="card stack" aria-labelledby={`child-${c.id}`}>
      <div className="row-center" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Avatar name={c.name} large />
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <h2 id={`child-${c.id}`} style={{ fontSize: 20, fontWeight: 800 }}>{c.name}</h2>
          <p className="small muted num">
            {c.sectionLabel} · Roll {c.rollNo ?? '–'} · Adm {c.admissionNo}
            {c.classTeacherName && ` · Class teacher ${c.classTeacherName}`}
          </p>
          {c.status === 'LEFT' && <span className="badge badge-muted" style={{ marginTop: 8 }}>Left school</span>}
        </div>
        {c.leave?.canRequest && (
          <button type="button" className="btn" onClick={onLeave}>
            <Icon name="leave" size={18} /> Ask for leave
          </button>
        )}
      </div>

      <div className="grid-3">
        {a && (
          <div className="stack" style={{ gap: 12 }}>
            <h3 className="family-h">Attendance</h3>
            <div className="tally">
              <div>
                <p>This year</p>
                <p>{pct(a.year.pct)}</p>
              </div>
              <div className={a.year.absent > 5 ? 'bad' : ''}>
                <p>Days absent</p>
                <p>{a.year.absent}</p>
              </div>
            </div>
            <p className="small">
              Today: {a.today ? <Mark m={a.today} /> : <span className="muted">not marked yet</span>}
            </p>
            {a.recent.length > 0 && (
              <ul className="day-list" aria-label="Recent school days">
                {a.recent.map((d) => (
                  <li key={d.date}>
                    <span className="num">{shortDate(d.date)}</span>
                    <Mark m={d.mark} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {f && (
          <div className="stack" style={{ gap: 12 }}>
            <h3 className="family-h">Fees</h3>
            {f.totals.overdue > 0 ? (
              <span className="badge badge-bad num"><Icon name="alert" size={14} /> {formatInr(f.totals.overdue)} overdue</span>
            ) : f.totals.outstanding > 0 ? (
              <span className="badge badge-muted num"><Icon name="clock" size={14} /> {formatInr(f.totals.outstanding)} due later</span>
            ) : (
              <span className="badge badge-ok"><Icon name="check" size={14} /> All paid</span>
            )}
            {f.due.length > 0 && (
              <ul className="day-list one-col" aria-label="Fees still to pay">
                {f.due.map((d) => (
                  <li key={d.itemId}>
                    <span>
                      <span className="small strong" style={{ display: 'block' }}>{d.label}</span>
                      <span className={`tiny ${d.status === 'overdue' ? 'strong' : 'muted'}`} style={d.status === 'overdue' ? { color: 'var(--bad-text)' } : undefined}>
                        {d.status === 'overdue' ? 'Overdue since' : 'Due'} {shortDate(d.dueDate)}
                      </span>
                    </span>
                    <span className="num strong">{formatInr(d.outstanding)}</span>
                  </li>
                ))}
              </ul>
            )}
            {f.receipts.length > 0 && (
              <>
                <p className="tiny strong muted">Receipts</p>
                {f.receipts.map((r) => (
                  <button key={r.id} type="button" className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onReceipt(r.id)}>
                    <span className="small num" style={{ textDecoration: r.cancelled ? 'line-through' : undefined }}>{r.receiptNo}</span>
                    <span className="small muted num">{shortDate(r.date)} · {r.cancelled ? 'cancelled' : formatInr(r.amount)}</span>
                  </button>
                ))}
              </>
            )}
            <p className="tiny muted">Pay at the school office. Online payment isn't available yet.</p>
          </div>
        )}

        {access.can('exams.view') && <Results studentId={c.id} />}

        {c.leave && (
          <div className="stack" style={{ gap: 12 }}>
            <h3 className="family-h">Leave</h3>
            {c.leave.items.length === 0 && <p className="small muted">No leave in the last month.</p>}
            {c.leave.items.map((l) => (
              <div key={l.id} className="stack" style={{ gap: 4, paddingBottom: 10, borderBottom: '1px solid var(--line-soft)' }}>
                <div className="row-center" style={{ justifyContent: 'space-between' }}>
                  <span className="small strong num">{range(l.fromDate, l.toDate)}</span>
                  <StatusBadge l={l} />
                </div>
                <p className="small muted">{l.reason}</p>
                {l.decisionNote && <p className="small">School: {l.decisionNote}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
