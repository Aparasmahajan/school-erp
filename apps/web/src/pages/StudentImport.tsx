import { useMemo, useState, type ChangeEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  IMPORT_FIELDS,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATE_CSV,
  guessMapping,
  parseDelimited,
  toImportRows,
  type ImportField,
  type ImportRow,
} from '@school/core/browser';
import { api, ApiError } from '../lib/api';
import { useAccess } from '../lib/session';
import { Icon } from '../components/Icon';
import { Empty, Notice, Page } from '../components/ui';

interface CheckedRow {
  line: number;
  admissionNo: string;
  name: string;
  sectionLabel: string;
  rollNo: number | null;
  guardian: string;
  guardianPhone: string;
  guardianCount: number;
  errors: string[];
}

interface Report {
  dryRun: boolean;
  total: number;
  ready: number;
  problems: number;
  imported: number;
  rows: CheckedRow[];
}

type Parsed = ReturnType<typeof parseDelimited>;

const SHOW = 200;

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function StudentImport() {
  const access = useAccess();
  if (!access.can('students.edit')) {
    return (
      <Page title="Import students">
        <Notice tone="info">You can't add students, so there is nothing to import here.</Notice>
      </Page>
    );
  }
  return <ImportFlow />;
}

function ImportFlow() {
  const qc = useQueryClient();
  const [source, setSource] = useState<{ name: string; parsed: Parsed } | null>(null);
  const [paste, setPaste] = useState('');
  const [readError, setReadError] = useState('');
  const [mapping, setMapping] = useState<(ImportField | null)[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [done, setDone] = useState<number | null>(null);

  const load = (name: string, text: string) => {
    const parsed = parseDelimited(text);
    setReport(null);
    setDone(null);
    if (parsed.rows.length < 2) {
      setReadError('Nothing to import: the file needs a heading row and at least one student row.');
      setSource(null);
      return;
    }
    setReadError('');
    setSource({ name, parsed });
    setMapping(guessMapping(parsed.rows[0]!));
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (/\.(xlsx?|ods|numbers)$/i.test(file.name)) {
      setReadError(`${file.name} is a spreadsheet file. Save it as CSV first (File → Download or Save as → CSV), or copy the cells and paste them below.`);
      return;
    }
    if (file.size > 5_000_000) {
      setReadError('That file is larger than 5 MB. Split it into one file per class.');
      return;
    }
    file.text().then((text) => load(file.name, text), () => setReadError("Couldn't read that file."));
  };

  const rows: ImportRow[] = useMemo(() => (source ? toImportRows(source.parsed, mapping) : []), [source, mapping]);
  const mapped = new Set(mapping.filter(Boolean));
  const missing = [
    !mapped.has('admissionNo') && 'admission number',
    !mapped.has('name') && !mapped.has('firstName') && 'student name',
    !mapped.has('section') && !mapped.has('className') && 'class and section',
  ].filter(Boolean) as string[];

  const send = useMutation({
    mutationFn: async ({ dryRun, only }: { dryRun: boolean; only?: Set<number> }) => {
      const body = { dryRun, rows: only ? rows.filter((r) => only.has(r.line)) : rows };
      try {
        return await api<Report>('/api/students/import', { method: 'POST', body });
      } catch (err) {
        // 422: something changed since the check; show the fresh report.
        if (err instanceof ApiError && err.status === 422 && err.data && 'rows' in err.data) {
          setReport(err.data as unknown as Report);
        }
        throw err;
      }
    },
    onSuccess: (res) => {
      if (res.dryRun) {
        setReport(res);
        setOnlyProblems(res.problems > 0);
      } else {
        setDone(res.imported);
        setReport(null);
        setSource(null);
        setPaste('');
        void qc.invalidateQueries({ queryKey: ['students'] });
        void qc.invalidateQueries({ queryKey: ['classes'] });
      }
    },
  });

  const setField = (col: number, value: string) => {
    setReport(null);
    setMapping((m) => m.map((f, i) => (i === col ? ((value || null) as ImportField | null) : value && f === value ? null : f)));
  };

  const readyLines = useMemo(() => new Set(report?.rows.filter((r) => r.errors.length === 0).map((r) => r.line)), [report]);
  const listed = (report?.rows ?? []).filter((r) => !onlyProblems || r.errors.length > 0);

  /** The original cells of the rows with problems, plus a column saying what is wrong. */
  const downloadProblems = () => {
    if (!source || !report) return;
    const problems = new Map(report.rows.filter((r) => r.errors.length).map((r) => [r.line, r.errors.join(' ')]));
    const { rows: cells, lines } = source.parsed;
    const out = [[...cells[0]!, 'Problems']];
    cells.slice(1).forEach((r, i) => {
      const p = problems.get(lines[i + 1]!);
      if (p) out.push([...r, p]);
    });
    download('students-to-fix.csv', out.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  };

  return (
    <Page
      eyebrow={<Link to="/students">Students</Link>}
      title="Import students"
      actions={
        <button type="button" className="btn" onClick={() => download('students-template.csv', IMPORT_TEMPLATE_CSV)}>
          <Icon name="download" size={18} /> Download template
        </button>
      }
    >
      {done !== null && (
        <Notice tone="ok">
          <strong>Imported {done} student{done === 1 ? '' : 's'}.</strong> <Link to="/students">See the student list</Link> or import another file below.
        </Notice>
      )}

      <section className="card stack" aria-labelledby="src-h">
        <h2 id="src-h">1. Choose the list</h2>
        <p className="small muted">
          A CSV file, or cells copied from Google Sheets or Excel, with a heading row on top. Up to {IMPORT_MAX_ROWS} students at a time.
          Write dates day first (25/03/2014) and sections like 7-B. Add the classes and sections under Classes &amp; sections first.
        </p>
        <div className="row-center">
          <label className="btn btn-primary file-pick">
            <Icon name="upload" size={18} /> Choose a CSV file
            <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={onFile} />
          </label>
          {source && <span className="small muted">{source.name}: {source.parsed.rows.length - 1} rows</span>}
        </div>
        <label className="field">
          Or paste here
          <textarea
            className="input textarea"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder={'Admission number\tName\tClass-section\tFather\'s name\tPhone\n2026/101\tAarav Sharma\t7-B\tRakesh Sharma\t98290 41962'}
          />
        </label>
        <div>
          <button type="button" className="btn" disabled={!paste.trim()} onClick={() => load('Pasted cells', paste)}>
            Use pasted cells
          </button>
        </div>
        {readError && <Notice tone="bad">{readError}</Notice>}
      </section>

      {source && (
        <section className="card card-flush" aria-labelledby="map-h">
          <div className="card-head" style={{ padding: '18px 20px 0' }}>
            <h2 id="map-h">2. Match the columns</h2>
            <span className="small muted">Columns set to "Don't import" are left out.</span>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Column in your file</th>
                  <th scope="col">First row</th>
                  <th scope="col">Import as</th>
                </tr>
              </thead>
              <tbody>
                {source.parsed.rows[0]!.map((header, col) => (
                  <tr key={col}>
                    <td className="strong">{header || `Column ${col + 1}`}</td>
                    <td className="small muted">{source.parsed.rows[1]?.[col] || '—'}</td>
                    <td>
                      <select className="select" aria-label={`Import ${header || `column ${col + 1}`} as`} value={mapping[col] ?? ''} onChange={(e) => setField(col, e.target.value)}>
                        <option value="">Don't import</option>
                        {IMPORT_FIELDS.map((f) => (
                          <option key={f.key} value={f.key}>{f.label}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="table-foot">
            {missing.length > 0 ? (
              <span className="small" style={{ color: 'var(--bad-text)' }}>
                <Icon name="alert" size={16} /> No column for {missing.join(', ')}.
              </span>
            ) : (
              <span className="small muted">{rows.length} rows to check</span>
            )}
            <button type="button" className="btn btn-primary" disabled={missing.length > 0 || send.isPending} onClick={() => send.mutate({ dryRun: true })}>
              {send.isPending && send.variables?.dryRun ? 'Checking…' : 'Check the rows'}
            </button>
          </div>
        </section>
      )}

      {send.error && !(send.error instanceof ApiError && send.error.status === 422 && report) && <Notice tone="bad">{send.error.message}</Notice>}

      {report && source && (
        <section className="card card-flush" aria-labelledby="chk-h">
          <div className="card-head" style={{ padding: '18px 20px 0' }}>
            <h2 id="chk-h">3. Check and import</h2>
            <div className="row-center">
              <span className="badge badge-ok"><Icon name="check" size={14} /> {report.ready} ready</span>
              {report.problems > 0 && <span className="badge badge-bad"><Icon name="alert" size={14} /> {report.problems} with problems</span>}
            </div>
          </div>
          {send.error instanceof ApiError && send.error.status === 422 && (
            <div style={{ padding: '0 20px 12px' }}><Notice tone="bad">{send.error.message}</Notice></div>
          )}
          <div className="row-center" style={{ padding: '0 20px 12px' }}>
            <label className="check">
              <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Show only rows with problems
            </label>
            {report.problems > 0 && (
              <button type="button" className="btn" onClick={downloadProblems}>
                <Icon name="download" size={18} /> Download rows to fix
              </button>
            )}
          </div>
          {listed.length === 0 ? (
            <Empty>No rows with problems.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table" style={{ minWidth: 760 }}>
                <thead>
                  <tr>
                    <th scope="col">Line</th>
                    <th scope="col">Status</th>
                    <th scope="col">Student</th>
                    <th scope="col">Class · Roll</th>
                    <th scope="col">Main contact</th>
                  </tr>
                </thead>
                <tbody>
                  {listed.slice(0, SHOW).map((r) => (
                    <tr key={r.line} className={r.errors.length ? 'has-problem' : ''}>
                      <td className="num muted">{r.line}</td>
                      <td>
                        {r.errors.length === 0 ? (
                          <span className="badge badge-ok"><Icon name="check" size={14} /> Ready</span>
                        ) : (
                          <div className="stack" style={{ gap: 6 }}>
                            <span className="badge badge-bad" style={{ alignSelf: 'flex-start' }}><Icon name="alert" size={14} /> Fix</span>
                            <ul className="problems">{r.errors.map((e) => <li key={e}>{e}</li>)}</ul>
                          </div>
                        )}
                      </td>
                      <td>
                        <p className="small strong">{r.name || '—'}</p>
                        <p className="tiny muted num">Adm {r.admissionNo || '—'}</p>
                      </td>
                      <td className="num">{r.sectionLabel || '—'} · {r.rollNo ?? '–'}</td>
                      <td>
                        <p className="small">{r.guardian || '—'}{r.guardianCount > 1 && <span className="muted"> +{r.guardianCount - 1}</span>}</p>
                        <p className="tiny muted num">{r.guardianPhone}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="table-foot">
            <span className="small muted">{listed.length > SHOW ? `Showing the first ${SHOW} of ${listed.length} rows.` : ''}</span>
            <div className="row-center">
              {report.problems === 0 ? (
                <button type="button" className="btn btn-primary" disabled={send.isPending} onClick={() => send.mutate({ dryRun: false })}>
                  {send.isPending ? 'Importing…' : `Import ${report.ready} student${report.ready === 1 ? '' : 's'}`}
                </button>
              ) : (
                report.ready > 0 && (
                  <button type="button" className="btn" disabled={send.isPending} onClick={() => send.mutate({ dryRun: false, only: readyLines })}>
                    {send.isPending ? 'Importing…' : `Leave out ${report.problems} and import ${report.ready}`}
                  </button>
                )
              )}
            </div>
          </div>
        </section>
      )}
    </Page>
  );
}
