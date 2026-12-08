import { beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let principal: string;
let office: string;
let teacher: string; // Meera: class teacher of 7-B, teaches Science in 8-A and 8-C
let pradeep: string; // Mathematics in 7-B and 9-C
let accounts: string;
let parent: string;
let ut1: string;
let hy: string;

beforeAll(async () => {
  t = await setup();
  [principal, office, teacher, pradeep, accounts, parent] = await Promise.all([
    t.login('principal@demo.school'),
    t.login('office@demo.school'),
    t.login('teacher@demo.school'),
    t.login('pradeep@demo.school'),
    t.login('accounts@demo.school'),
    t.login('parent@demo.school'),
  ]);
  const exams = (await t.store.all('exams')) as { id: string; name: string }[];
  ut1 = exams.find((e) => e.name === 'Unit test 1')!.id;
  hy = exams.find((e) => e.name === 'Half-yearly')!.id;
});

const sectionByLabel = async (label: string) => {
  const [classes, sections] = await Promise.all([t.store.all('classes'), t.store.all('sections')]);
  const [n, name] = label.split('-');
  const cls = classes.find((c) => c.name === `Class ${n}`)!;
  return sections.find((s) => s.classId === cls.id && s.name === name)!;
};
const paperOf = async (examId: string, label: string, subject: string) => {
  const sec = await sectionByLabel(label);
  return (await t.store.all('exam_papers')).find((p) => p.examId === examId && p.classId === sec.classId && p.subject === subject)!;
};
const sheetUrl = async (examId: string, label: string, subject: string) =>
  `/api/exams/${examId}/sheet?sectionId=${(await sectionByLabel(label)).id}&paperId=${(await paperOf(examId, label, subject)).id}`;
async function saveSheet(token: string, examId: string, label: string, subject: string, fill: (ids: string[]) => Record<string, unknown>) {
  const view = await t.call(principal, 'GET', await sheetUrl(examId, label, subject));
  const ids = (view.body.roster as { id: string }[]).map((s) => s.id);
  return t.call(token, 'PUT', `/api/exams/${examId}/sheet`, {
    sectionId: (await sectionByLabel(label)).id,
    paperId: (await paperOf(examId, label, subject)).id,
    marks: fill(ids),
  });
}
const all = (v: unknown) => (ids: string[]) => Object.fromEntries(ids.map((id) => [id, v]));

describe('who sees exams', () => {
  it('staff see drafts; someone with no exam access sees none', async () => {
    const list = await t.call(teacher, 'GET', '/api/exams');
    expect(list.body.exams.map((e: { name: string }) => e.name)).toEqual(['Half-yearly', 'Unit test 1']);
    expect((await t.call(accounts, 'GET', '/api/exams')).body.exams).toEqual([]);
    expect((await t.call(accounts, 'GET', `/api/exams/${hy}`)).status).toBe(404);
  });

  it('a parent sees only published exams and only their own children', async () => {
    const list = await t.call(parent, 'GET', '/api/exams');
    expect(list.body.exams.map((e: { name: string }) => e.name)).toEqual(['Unit test 1']);
    expect((await t.call(parent, 'GET', `/api/exams/${ut1}`)).status).toBe(404);

    const childId = (await t.call(parent, 'GET', '/api/family')).body.children[0].id;
    const mine = await t.call(parent, 'GET', `/api/exams/students/${childId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.exams.map((e: { name: string }) => e.name)).toEqual(['Unit test 1']);
    expect(mine.body.exams[0].result.percent).toBeGreaterThan(0);

    const children = new Set((await t.call(parent, 'GET', '/api/family')).body.children.map((c: { id: string }) => c.id));
    const stranger = (await t.store.all('students')).find((s) => !children.has(s.id))!;
    expect((await t.call(parent, 'GET', `/api/exams/students/${stranger.id}`)).status).toBe(404);
    expect((await t.call(parent, 'GET', `/api/exams/${ut1}/results?sectionId=${stranger.sectionId}`)).status).toBe(404);
  });

  it('a class teacher sees the results of their own class, not another', async () => {
    const own = await t.call(teacher, 'GET', `/api/exams/${ut1}/results?sectionId=${(await sectionByLabel('7-B')).id}`);
    expect(own.status).toBe(200);
    expect(own.body.rows).toHaveLength(12);
    expect(own.body.summary.complete).toBe(12);
    expect((await t.call(teacher, 'GET', `/api/exams/${ut1}/results?sectionId=${(await sectionByLabel('9-A')).id}`)).status).toBe(404);
  });
});

describe('entering marks', () => {
  it('the subject teacher enters their subject; not another subject in the same section', async () => {
    expect((await t.call(pradeep, 'GET', await sheetUrl(hy, '7-B', 'Mathematics'))).body.canEdit).toBe(true);
    expect((await saveSheet(pradeep, hy, '7-B', 'Mathematics', all(64))).status).toBe(200);
    expect((await saveSheet(pradeep, hy, '7-B', 'Science', all(50))).status).toBe(403);
    expect((await t.call(pradeep, 'GET', await sheetUrl(hy, '8-A', 'Science'))).status).toBe(404);
    expect((await saveSheet(pradeep, hy, '8-A', 'Science', all(50))).status).toBe(404);
  });

  it('the class teacher enters any subject of their class', async () => {
    expect((await saveSheet(teacher, hy, '7-B', 'Mathematics', all(70))).status).toBe(200);
    expect((await saveSheet(teacher, hy, '9-C', 'Mathematics', all(70))).status).toBe(404);
  });

  it('refuses marks over the maximum, quarter marks and students from elsewhere', async () => {
    expect((await saveSheet(teacher, hy, '7-B', 'English', all(81))).status).toBe(400);
    expect((await saveSheet(teacher, hy, '7-B', 'English', all(40.25))).status).toBe(400);
    const nineA = (await sectionByLabel('9-A')).id;
    const stranger = (await t.store.all('students')).find((s) => s.sectionId === nineA)!;
    const res = await saveSheet(teacher, hy, '7-B', 'English', (ids) => ({ ...all(40)(ids), [stranger.id]: 40 }));
    expect(res.status).toBe(400);
  });

  it('who entered marks comes from the session, never the body', async () => {
    const res = await t.call(teacher, 'PUT', `/api/exams/${hy}/sheet`, {
      sectionId: (await sectionByLabel('7-B')).id,
      paperId: (await paperOf(hy, '7-B', 'English')).id,
      marks: {},
      enteredBy: 'usr_someone_else',
    });
    expect(res.status).toBe(400);
  });

  it('published marks are locked; the principal can change them and the change is recorded', async () => {
    expect((await t.call(teacher, 'GET', await sheetUrl(ut1, '7-B', 'English'))).body.canEdit).toBe(false);
    expect((await saveSheet(teacher, ut1, '7-B', 'English', all(10))).status).toBe(403);

    const view = await t.call(principal, 'GET', await sheetUrl(ut1, '7-B', 'English'));
    const [first] = view.body.roster as { id: string }[];
    const was = view.body.marks[first!.id];
    const marks = { ...view.body.marks, [first!.id]: was === 20 ? 19 : 20 };
    const res = await t.call(principal, 'PUT', `/api/exams/${ut1}/sheet`, {
      sectionId: (await sectionByLabel('7-B')).id,
      paperId: (await paperOf(ut1, '7-B', 'English')).id,
      marks,
    });
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(1);
    const trail = (await t.store.all('audit')).filter((a) => a.action === 'marks.amend');
    expect(trail).toHaveLength(1);
    expect(trail[0]!.after).toMatchObject({ changed: 1, changes: { [first!.id]: [was, marks[first!.id]] } });
  });
});

describe('setting up exams', () => {
  it('only exam managers set them up; every class needs a subject', async () => {
    const classes = await t.store.all('classes');
    const body = {
      name: 'Unit test 2',
      startDate: '2026-12-14',
      endDate: '2026-12-16',
      classIds: [classes[0]!.id, classes[1]!.id],
      papers: [{ classId: classes[0]!.id, subject: 'English', maxMarks: 20 }],
    };
    expect((await t.call(teacher, 'POST', '/api/exams', { ...body, papers: [...body.papers, { classId: classes[1]!.id, subject: 'English', maxMarks: 20 }] })).status).toBe(403);
    expect((await t.call(office, 'POST', '/api/exams', body)).status).toBe(400);
    const made = await t.call(office, 'POST', '/api/exams', { ...body, papers: [...body.papers, { classId: classes[1]!.id, subject: 'English', maxMarks: 20 }] });
    expect(made.status).toBe(201);
    expect((await t.call(office, 'DELETE', `/api/exams/${made.body.id}`)).status).toBe(200);
  });

  it('a paper with marks can’t be removed or have its maximum lowered below them', async () => {
    const detail = (await t.call(office, 'GET', `/api/exams/${hy}`)).body;
    const papers = detail.classes.flatMap((c: { id: string; papers: { id: string; subject: string; maxMarks: number }[] }) =>
      c.papers.map((p) => ({ id: p.id, classId: c.id, subject: p.subject, maxMarks: p.maxMarks }))
    );
    const base = { name: 'Half-yearly', startDate: detail.exam.startDate, endDate: detail.exam.endDate, classIds: detail.exam.classIds };
    // 7-B already has Half-yearly English marks.
    const seven = (await paperOf(hy, '7-B', 'English')).id;
    const without = papers.filter((p: { id: string }) => p.id !== seven);
    expect((await t.call(office, 'PUT', `/api/exams/${hy}`, { ...base, papers: without })).status).toBe(409);
    const lowered = papers.map((p: { id: string; maxMarks: number }) => (p.id === seven ? { ...p, maxMarks: 10 } : p));
    expect((await t.call(office, 'PUT', `/api/exams/${hy}`, { ...base, papers: lowered })).status).toBe(409);
    expect((await t.call(office, 'PUT', `/api/exams/${hy}`, { ...base, name: 'Half-yearly exam', papers })).status).toBe(200);
    expect((await t.call(office, 'DELETE', `/api/exams/${hy}`)).status).toBe(409);
  });

  it('grade bands: changed by exam managers only, and results follow them', async () => {
    const bands = { bands: [{ min: 50, grade: 'Good' }, { min: 0, grade: 'Try again' }], passPercent: 40 };
    expect((await t.call(teacher, 'PUT', '/api/exams/grading', bands)).status).toBe(403);
    expect((await t.call(office, 'PUT', '/api/exams/grading', { ...bands, bands: [{ min: 50, grade: 'Good' }] })).status).toBe(400);
    expect((await t.call(office, 'PUT', '/api/exams/grading', bands)).status).toBe(200);
    const res = await t.call(teacher, 'GET', `/api/exams/${ut1}/results?sectionId=${(await sectionByLabel('7-B')).id}`);
    for (const row of res.body.rows) expect(['Good', 'Try again']).toContain(row.result.grade);
  });
});

describe('publishing', () => {
  it('only the principal publishes; missing marks need confirming; parents then see it', async () => {
    expect((await t.call(office, 'POST', `/api/exams/${hy}/publish`, {})).status).toBe(403);
    const early = await t.call(principal, 'POST', `/api/exams/${hy}/publish`, {});
    expect(early.status).toBe(409);
    expect(early.body.missing).toBeGreaterThan(0);
    expect((await t.call(principal, 'POST', `/api/exams/${hy}/publish`, { confirmIncomplete: true })).status).toBe(200);

    const list = await t.call(parent, 'GET', '/api/exams');
    expect(list.body.exams.map((e: { name: string }) => e.name)).toContain('Half-yearly exam');

    expect((await t.call(principal, 'POST', `/api/exams/${hy}/unpublish`, {})).status).toBe(200);
    expect((await t.call(parent, 'GET', '/api/exams')).body.exams.map((e: { name: string }) => e.name)).toEqual(['Unit test 1']);
  });
});
