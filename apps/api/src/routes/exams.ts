import { Hono } from 'hono';
import {
  GRADE_BANDS_KEY,
  PASS_PERCENT_KEY,
  academicYearLabel,
  covers,
  examInput,
  examResult,
  gradingFromRows,
  gradingInput,
  markProblem,
  newId,
  publishExamInput,
  round1,
  saveMarksInput,
  sheetProgress,
  sortBands,
  type ExamPaperRow,
  type ExamRow,
  type MarkValue,
  type MarksRow,
  type SectionRow,
  type StudentRow,
  type Target,
} from '@school/core';
import { SCHOOL, audit, getSettings, guard, sectionLabels, type AppEnv, type Deps } from '../context';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { readBody } from '../lib/http';
import type { Store } from '../store';

type Guard = ReturnType<typeof guard>;

const sectionTarget = (sectionId: string): Target => ({ kind: 'section', sectionId });
const subjectTarget = (sectionId: string, subject: string): Target => ({ kind: 'subject', sectionId, subject });
const studentTarget = (s: Pick<StudentRow, 'id' | 'sectionId'>): Target => ({ kind: 'student', studentId: s.id, sectionId: s.sectionId });

/** Covered by `exams.view` through a staff reach (anything but OWN_CHILD): may see drafts. */
function staffSees(g: Guard, target: Target): boolean {
  return g.reaches('exams.view').some((r) => r !== 'OWN_CHILD' && covers(g.actor, r, target));
}

/** Holds some staff reach in exams at all: sees the list of exams, drafts included. */
function isExamStaff(g: Guard): boolean {
  return (
    g.has('exams.manage') ||
    g.has('exams.marks') ||
    g.reaches('exams.view').some((r) => r !== 'OWN_CHILD')
  );
}

/** Students on a sheet: the section's current students, plus anyone already marked there. */
function roster(students: StudentRow[], sectionId: string, row: MarksRow | undefined): StudentRow[] {
  const marked = new Set(Object.keys(row?.marks ?? {}));
  return students
    .filter((s) => (s.sectionId === sectionId && s.status === 'ACTIVE') || marked.has(s.id))
    .sort((a, b) => (a.rollNo ?? 9999) - (b.rollNo ?? 9999) || a.firstName.localeCompare(b.firstName));
}

async function loadGrading(store: Store) {
  return gradingFromRows(await store.all('settings'));
}

/**
 * Exams, marks and results.
 *
 *   GET  /                      exams the person can see
 *   POST /                      set up an exam (exams.manage)
 *   GET  /grading, PUT          grade bands and pass mark (PUT: exams.manage)
 *   GET  /students/:id          one student's results for a year (report cards)
 *   GET  /:id                   an exam: papers per class, marks progress per section
 *   PUT  /:id, DELETE /:id      change it; delete a draft with no marks (exams.manage)
 *   GET  /:id/sheet, PUT        one section's marks for one paper (exams.marks on that subject)
 *   GET  /:id/results           a section's results (staff)
 *   POST /:id/publish, /unpublish   show results to parents, or hide them again (exams.publish)
 *
 * Marks of a PUBLISHED exam are locked: changing them needs `exams.amend` and is recorded
 * with the old and new marks.
 */
export function examsRoutes({ store, config }: Deps) {
  const r = new Hono<AppEnv>();

  r.get('/', async (c) => {
    const g = guard(c);
    const [exams, classes, sections, students] = await Promise.all([
      store.all('exams'),
      store.all('classes'),
      store.all('sections'),
      store.all('students'),
    ]);
    const staff = isExamStaff(g);
    // A parent sees published exams of their children's classes.
    const childClasses = new Set(
      students
        .filter((s) => g.actor.children.includes(s.id) && g.can('exams.view', studentTarget(s)))
        .map((s) => sections.find((x) => x.id === s.sectionId)?.classId ?? '')
    );
    const className = new Map(classes.map((x) => [x.id, x.name]));
    const visible = exams.filter((e) => staff || (e.status === 'PUBLISHED' && (e.classIds ?? []).some((id) => childClasses.has(id))));
    return c.json({
      exams: visible
        .sort((a, b) => b.startDate.localeCompare(a.startDate) || a.name.localeCompare(b.name))
        .map((e) => ({
          id: e.id,
          name: e.name,
          academicYear: e.academicYear,
          startDate: e.startDate,
          endDate: e.endDate,
          status: e.status,
          publishedAt: e.publishedAt,
          classes: (e.classIds ?? []).map((id) => ({ id, name: className.get(id) ?? '?' })),
        })),
      canManage: g.has('exams.manage'),
      canPublish: g.can('exams.publish', SCHOOL),
      isStaff: staff,
    });
  });

  r.post('/', async (c) => {
    const g = guard(c);
    g.require('exams.manage', SCHOOL, "You can't set up exams.");
    const body = await readBody(c, examInput);
    const settings = await getSettings(store, config);
    const now = new Date().toISOString();
    const exam = await store.exclusive(async () => {
      const classes = await store.all('classes');
      const papers = checkPapers(body, classes.map((x) => x.id));
      const row: ExamRow = {
        id: newId('exm'),
        name: body.name,
        academicYear: academicYearLabel(body.startDate, settings.academicYearStart),
        classIds: body.classIds,
        startDate: body.startDate,
        endDate: body.endDate,
        status: 'DRAFT',
        publishedAt: '',
        publishedBy: '',
        createdBy: g.actor.userId,
        createdAt: now,
        updatedAt: now,
      };
      await store.insert('exams', [row]);
      await store.insert(
        'exam_papers',
        papers.map((p, i) => ({ id: newId('ppr'), examId: row.id, classId: p.classId, subject: p.subject, maxMarks: p.maxMarks, date: p.date, sortOrder: i }))
      );
      return row;
    });
    await audit(store, {
      actorId: g.actor.userId,
      action: 'exam.create',
      entity: 'exam',
      entityId: exam.id,
      before: null,
      after: { name: exam.name, classes: body.classIds.length, papers: body.papers.length },
    });
    return c.json({ id: exam.id }, 201);
  });

  r.get('/grading', async (c) => c.json({ grading: await loadGrading(store), canManage: guard(c).has('exams.manage') }));

  r.put('/grading', async (c) => {
    const g = guard(c);
    g.require('exams.manage', SCHOOL, "You can't change grade bands.");
    const body = await readBody(c, gradingInput);
    const bands = sortBands(body.bands.map((b) => ({ min: b.min, grade: b.grade })));
    const before = await loadGrading(store);
    await store.exclusive(async () => {
      const rows = await store.all('settings');
      const now = new Date().toISOString();
      for (const [id, value] of [
        [GRADE_BANDS_KEY, JSON.stringify(bands)],
        [PASS_PERCENT_KEY, String(body.passPercent)],
      ] as const) {
        const patch = { value, updatedAt: now, updatedBy: g.actor.userId };
        if (rows.some((x) => x.id === id)) await store.update('settings', id, patch);
        else await store.insert('settings', [{ id, ...patch }]);
      }
    });
    const after = { bands, passPercent: body.passPercent };
    await audit(store, { actorId: g.actor.userId, action: 'exam.grading', entity: 'settings', entityId: 'grading', before: { ...before }, after });
    return c.json({ grading: after });
  });

  /** One student's exams for an academic year (default: the latest they have). */
  r.get('/students/:studentId', async (c) => {
    const g = guard(c);
    const [students, sections, classes, exams, papers, marks, settings, grading] = await Promise.all([
      store.all('students'),
      store.all('sections'),
      store.all('classes'),
      store.all('exams'),
      store.all('exam_papers'),
      store.all('marks'),
      getSettings(store, config),
      loadGrading(store),
    ]);
    const s = students.find((x) => x.id === c.req.param('studentId'));
    if (!s || !g.can('exams.view', studentTarget(s))) throw notFound('No such student.');
    const section = sections.find((x) => x.id === s.sectionId);
    const classId = section?.classId ?? '';
    const drafts = staffSees(g, studentTarget(s));

    const mine = exams.filter((e) => (e.classIds ?? []).includes(classId) && (drafts || e.status === 'PUBLISHED'));
    const years = [...new Set(mine.map((e) => e.academicYear))].sort().reverse();
    const year = c.req.query('year') || years[0] || academicYearLabel(new Date().toISOString().slice(0, 10), settings.academicYearStart);
    const list = mine
      .filter((e) => e.academicYear === year)
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((e) => {
        const own = papers.filter((p) => p.examId === e.id && p.classId === classId);
        const result = examResult(s.id, s.sectionId, own, marks.filter((m) => m.examId === e.id), grading);
        return { id: e.id, name: e.name, startDate: e.startDate, endDate: e.endDate, status: e.status, publishedAt: e.publishedAt, result };
      });
    const labels = sectionLabels(sections, classes);
    return c.json({
      student: {
        id: s.id,
        name: `${s.firstName} ${s.lastName}`.trim(),
        admissionNo: s.admissionNo,
        rollNo: s.rollNo,
        dob: s.dob,
        sectionLabel: labels.get(s.sectionId) ?? '',
      },
      school: { name: settings.schoolName },
      year,
      years,
      grading,
      exams: list,
    });
  });

  /** The exam, its papers per class, and how far marks entry has got in each section. */
  r.get('/:id', async (c) => {
    const g = guard(c);
    if (!isExamStaff(g)) throw notFound('No such exam.');
    const [exams, papers, marks, sections, classes, students] = await Promise.all([
      store.all('exams'),
      store.all('exam_papers'),
      store.all('marks'),
      store.all('sections'),
      store.all('classes'),
      store.all('students'),
    ]);
    const exam = exams.find((e) => e.id === c.req.param('id'));
    if (!exam) throw notFound('No such exam.');
    const own = papers.filter((p) => p.examId === exam.id);
    const sheets = marks.filter((m) => m.examId === exam.id);
    const labels = sectionLabels(sections, classes);
    const amend = exam.status === 'DRAFT' || g.can('exams.amend', SCHOOL);

    const classView = (exam.classIds ?? []).map((classId) => {
      const cls = classes.find((x) => x.id === classId);
      const classPapers = own.filter((p) => p.classId === classId).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      const classSections = sections
        .filter((sec) => sec.classId === classId)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((sec) => {
          const canView = staffSees(g, sectionTarget(sec.id));
          const papersView = classPapers.map((p) => {
            const row = sheets.find((m) => m.paperId === p.id && m.sectionId === sec.id);
            const progress = sheetProgress(roster(students, sec.id, row).map((s) => s.id), row);
            const canEdit = amend && g.can('exams.marks', subjectTarget(sec.id, p.subject));
            return { paperId: p.id, ...progress, canEdit, canView: canView || g.can('exams.marks', subjectTarget(sec.id, p.subject)) };
          });
          return { id: sec.id, label: labels.get(sec.id) ?? sec.name, canView, papers: papersView };
        })
        .filter((sec) => sec.canView || sec.papers.some((p) => p.canView));
      return {
        id: classId,
        name: cls?.name ?? '?',
        papers: classPapers.map((p) => ({ id: p.id, subject: p.subject, maxMarks: p.maxMarks ?? 0, date: p.date })),
        sections: classSections,
      };
    });

    return c.json({
      exam: {
        id: exam.id,
        name: exam.name,
        academicYear: exam.academicYear,
        startDate: exam.startDate,
        endDate: exam.endDate,
        status: exam.status,
        publishedAt: exam.publishedAt,
        classIds: exam.classIds ?? [],
      },
      classes: classView,
      hasMarks: sheets.some((m) => Object.keys(m.marks ?? {}).length > 0),
      canManage: g.has('exams.manage'),
      canPublish: g.can('exams.publish', SCHOOL),
    });
  });

  r.put('/:id', async (c) => {
    const g = guard(c);
    g.require('exams.manage', SCHOOL, "You can't change exams.");
    const body = await readBody(c, examInput);
    const settings = await getSettings(store, config);
    const result = await store.exclusive(async () => {
      const [exams, allPapers, marks, classes] = await Promise.all([
        store.all('exams'),
        store.all('exam_papers'),
        store.all('marks'),
        store.all('classes'),
      ]);
      const exam = exams.find((e) => e.id === c.req.param('id'));
      if (!exam) throw notFound('No such exam.');
      const papers = checkPapers(body, classes.map((x) => x.id));
      const current = allPapers.filter((p) => p.examId === exam.id);
      const entered = (paperId: string) => marks.filter((m) => m.paperId === paperId).flatMap((m) => Object.values(m.marks ?? {}));

      if (exam.status === 'PUBLISHED') {
        const same =
          papers.length === current.length &&
          papers.every((p) => {
            const was = current.find((x) => x.id === p.id);
            return was && was.classId === p.classId && was.subject === p.subject && was.maxMarks === p.maxMarks;
          }) &&
          body.classIds.length === (exam.classIds ?? []).length &&
          body.classIds.every((id) => (exam.classIds ?? []).includes(id));
        if (!same) throw conflict('Results are published. Unpublish the exam before changing its classes or papers.');
      }

      for (const p of papers) {
        if (p.id && !current.some((x) => x.id === p.id)) throw badRequest('One of those papers belongs to another exam. Reload and try again.');
      }
      for (const was of current) {
        const now = papers.find((p) => p.id === was.id);
        const given = entered(was.id);
        if (!now && given.length) throw conflict(`${was.subject} already has marks. Clear them before removing the paper.`);
        if (now && now.classId !== was.classId && given.length) throw conflict(`${was.subject} already has marks, so it can't move to another class.`);
        if (now) {
          const over = given.filter((v): v is number => typeof v === 'number' && v > now.maxMarks);
          if (over.length) throw conflict(`${was.subject} has marks above ${now.maxMarks} (${over.length} students). Change those first.`);
        }
      }

      const nowIso = new Date().toISOString();
      for (const was of current) if (!papers.some((p) => p.id === was.id)) await store.remove('exam_papers', was.id);
      for (const [i, p] of papers.entries()) {
        const fields = { classId: p.classId, subject: p.subject, maxMarks: p.maxMarks, date: p.date, sortOrder: i };
        if (p.id) await store.update('exam_papers', p.id, fields);
        else await store.insert('exam_papers', [{ id: newId('ppr'), examId: exam.id, ...fields }]);
      }
      const updated = await store.update('exams', exam.id, {
        name: body.name,
        startDate: body.startDate,
        endDate: body.endDate,
        academicYear: academicYearLabel(body.startDate, settings.academicYearStart),
        classIds: body.classIds,
        updatedAt: nowIso,
      });
      return { before: exam, after: updated!, papers: papers.length, was: current.length };
    });
    await audit(store, {
      actorId: g.actor.userId,
      action: 'exam.update',
      entity: 'exam',
      entityId: result.after.id,
      before: { name: result.before.name, startDate: result.before.startDate, endDate: result.before.endDate, classes: (result.before.classIds ?? []).length, papers: result.was },
      after: { name: result.after.name, startDate: result.after.startDate, endDate: result.after.endDate, classes: (result.after.classIds ?? []).length, papers: result.papers },
    });
    return c.json({ ok: true });
  });

  r.delete('/:id', async (c) => {
    const g = guard(c);
    g.require('exams.manage', SCHOOL, "You can't delete exams.");
    const exam = await store.exclusive(async () => {
      const [exams, papers, marks] = await Promise.all([store.all('exams'), store.all('exam_papers'), store.all('marks')]);
      const exam = exams.find((e) => e.id === c.req.param('id'));
      if (!exam) throw notFound('No such exam.');
      if (exam.status === 'PUBLISHED') throw conflict('Results are published. Unpublish the exam first.');
      const sheets = marks.filter((m) => m.examId === exam.id);
      if (sheets.some((m) => Object.keys(m.marks ?? {}).length)) throw conflict('Marks have been entered for this exam, so it can’t be deleted.');
      for (const m of sheets) await store.remove('marks', m.id);
      for (const p of papers.filter((x) => x.examId === exam.id)) await store.remove('exam_papers', p.id);
      await store.remove('exams', exam.id);
      return exam;
    });
    await audit(store, { actorId: g.actor.userId, action: 'exam.delete', entity: 'exam', entityId: exam.id, before: { name: exam.name }, after: null });
    return c.json({ ok: true });
  });

  /** Find the exam, paper and section for a sheet, checking they belong together. */
  async function sheetParts(examId: string, paperId: string, sectionId: string) {
    const [exams, papers, sections] = await Promise.all([store.all('exams'), store.all('exam_papers'), store.all('sections')]);
    const exam = exams.find((e) => e.id === examId);
    const paper = papers.find((p) => p.id === paperId && p.examId === examId);
    const section = sections.find((s) => s.id === sectionId);
    if (!exam || !paper || !section || section.classId !== paper.classId) throw notFound('No such marks sheet.');
    return { exam, paper, section };
  }

  function sheetAccess(g: Guard, exam: ExamRow, paper: ExamPaperRow, section: SectionRow) {
    const t = subjectTarget(section.id, paper.subject);
    const enters = g.can('exams.marks', t);
    const canEdit = enters && (exam.status === 'DRAFT' || g.can('exams.amend', t));
    const canView = enters || staffSees(g, sectionTarget(section.id));
    return { canEdit, canView, locked: exam.status === 'PUBLISHED' };
  }

  r.get('/:id/sheet', async (c) => {
    const g = guard(c);
    const { exam, paper, section } = await sheetParts(c.req.param('id'), c.req.query('paperId') ?? '', c.req.query('sectionId') ?? '');
    const access = sheetAccess(g, exam, paper, section);
    if (!access.canView) throw notFound('No such marks sheet.');
    const [students, marks, users, sections, classes] = await Promise.all([
      store.all('students'),
      store.all('marks'),
      store.all('users'),
      store.all('sections'),
      store.all('classes'),
    ]);
    const row = marks.find((m) => m.paperId === paper.id && m.sectionId === section.id);
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    return c.json({
      exam: { id: exam.id, name: exam.name, status: exam.status },
      paper: { id: paper.id, subject: paper.subject, maxMarks: paper.maxMarks ?? 0, date: paper.date },
      section: { id: section.id, label: sectionLabels(sections, classes).get(section.id) ?? section.name },
      roster: roster(students, section.id, row).map((s) => ({
        id: s.id,
        name: `${s.firstName} ${s.lastName}`.trim(),
        rollNo: s.rollNo,
        admissionNo: s.admissionNo,
        left: s.status !== 'ACTIVE' || s.sectionId !== section.id,
      })),
      marks: row?.marks ?? {},
      savedBy: row ? nameOf.get(row.updatedBy || row.enteredBy) ?? '' : '',
      savedAt: row ? row.updatedAt || row.enteredAt : '',
      ...access,
    });
  });

  r.put('/:id/sheet', async (c) => {
    const g = guard(c);
    const body = await readBody(c, saveMarksInput);
    const { exam, paper, section } = await sheetParts(c.req.param('id'), body.paperId, body.sectionId);
    const t = subjectTarget(section.id, paper.subject);
    if (!g.can('exams.marks', t)) {
      throw staffSees(g, sectionTarget(section.id)) ? forbidden("You can't enter marks for this subject.") : notFound('No such marks sheet.');
    }
    const max = paper.maxMarks ?? 0;
    const problems = Object.entries(body.marks)
      .map(([id, v]) => ({ id, problem: markProblem(v, max) }))
      .filter((p) => p.problem);
    if (problems.length) throw badRequest(problems[0]!.problem!, { students: problems.map((p) => p.id) });

    const nowIso = new Date().toISOString();
    const result = await store.exclusive(async () => {
      // Re-read inside the lock: the exam may have been published a moment ago.
      const freshExam = (await store.all('exams')).find((e) => e.id === exam.id);
      if (!freshExam) throw notFound('No such marks sheet.');
      const published = freshExam.status === 'PUBLISHED';
      if (published) g.require('exams.amend', t, 'Results are published, so these marks are locked. Ask the principal to change them.');

      const [students, marks] = await Promise.all([store.all('students'), store.all('marks')]);
      const existing = marks.find((m) => m.paperId === paper.id && m.sectionId === section.id);
      const allowed = new Set(roster(students, section.id, existing).map((s) => s.id));
      const unknown = Object.keys(body.marks).filter((id) => !allowed.has(id));
      if (unknown.length) throw badRequest(`${unknown.length} of those students aren't in ${section.name}. Reload and try again.`);

      const before = existing?.marks ?? {};
      const changed = [...new Set([...Object.keys(before), ...Object.keys(body.marks)])].filter((id) => before[id] !== body.marks[id]);
      if (existing) {
        await store.update('marks', existing.id, { marks: body.marks, updatedBy: g.actor.userId, updatedAt: nowIso });
      } else {
        await store.insert('marks', [
          {
            id: newId('mrk'),
            examId: exam.id,
            paperId: paper.id,
            sectionId: section.id,
            marks: body.marks,
            enteredBy: g.actor.userId,
            enteredAt: nowIso,
            updatedBy: '',
            updatedAt: '',
          },
        ]);
      }
      return { published, changed, before, id: existing?.id ?? '' };
    });

    // After publishing, the school's own trail keeps each change (marks never go to telemetry).
    const changes: Record<string, [MarkValue | null, MarkValue | null]> = {};
    if (result.published) for (const id of result.changed) changes[id] = [result.before[id] ?? null, body.marks[id] ?? null];
    await audit(store, {
      actorId: g.actor.userId,
      action: result.published ? 'marks.amend' : 'marks.enter',
      entity: 'marks',
      entityId: `${paper.id}:${section.id}`,
      before: null,
      after: {
        examId: exam.id,
        paperId: paper.id,
        sectionId: section.id,
        entered: Object.keys(body.marks).length,
        changed: result.changed.length,
        ...(result.published ? { changes } : {}),
      },
    });
    return c.json({ savedAt: nowIso, entered: Object.keys(body.marks).length, changed: result.changed.length });
  });

  r.get('/:id/results', async (c) => {
    const g = guard(c);
    const [exams, papers, marks, sections, classes, students, grading] = await Promise.all([
      store.all('exams'),
      store.all('exam_papers'),
      store.all('marks'),
      store.all('sections'),
      store.all('classes'),
      store.all('students'),
      loadGrading(store),
    ]);
    const exam = exams.find((e) => e.id === c.req.param('id'));
    const section = sections.find((s) => s.id === c.req.query('sectionId'));
    if (!exam || !section || !(exam.classIds ?? []).includes(section.classId) || !staffSees(g, sectionTarget(section.id))) {
      throw notFound('No such results.');
    }
    const own = papers.filter((p) => p.examId === exam.id && p.classId === section.classId).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const sheets = marks.filter((m) => m.examId === exam.id && m.sectionId === section.id);
    const marked = new Set(sheets.flatMap((m) => Object.keys(m.marks ?? {})));
    const people = students
      .filter((s) => (s.sectionId === section.id && s.status === 'ACTIVE') || marked.has(s.id))
      .sort((a, b) => (a.rollNo ?? 9999) - (b.rollNo ?? 9999) || a.firstName.localeCompare(b.firstName));
    const rows = people.map((s) => ({
      id: s.id,
      name: `${s.firstName} ${s.lastName}`.trim(),
      rollNo: s.rollNo,
      result: examResult(s.id, section.id, own, sheets, grading),
    }));
    const done = rows.filter((x) => x.result.percent !== null);
    const percents = done.map((x) => x.result.percent!);
    return c.json({
      exam: { id: exam.id, name: exam.name, status: exam.status },
      section: { id: section.id, label: sectionLabels(sections, classes).get(section.id) ?? section.name },
      papers: own.map((p) => ({ id: p.id, subject: p.subject, maxMarks: p.maxMarks ?? 0 })),
      rows,
      summary: {
        students: rows.length,
        complete: rows.filter((x) => x.result.missing === 0).length,
        passed: rows.filter((x) => x.result.result === 'PASS').length,
        average: percents.length ? round1(percents.reduce((a, b) => a + b, 0) / percents.length) : null,
        highest: percents.length ? Math.max(...percents) : null,
      },
      grading,
    });
  });

  r.post('/:id/publish', async (c) => {
    const g = guard(c);
    g.require('exams.publish', SCHOOL, "You can't publish results.");
    const { confirmIncomplete } = await readBody(c, publishExamInput);
    const outcome = await store.exclusive(async () => {
      const [exams, papers, marks, sections, students] = await Promise.all([
        store.all('exams'),
        store.all('exam_papers'),
        store.all('marks'),
        store.all('sections'),
        store.all('students'),
      ]);
      const exam = exams.find((e) => e.id === c.req.param('id'));
      if (!exam) throw notFound('No such exam.');
      if (exam.status === 'PUBLISHED') throw conflict('These results are already published.');
      let missing = 0;
      let sheetsLeft = 0;
      for (const p of papers.filter((x) => x.examId === exam.id)) {
        for (const sec of sections.filter((x) => x.classId === p.classId)) {
          const row = marks.find((m) => m.paperId === p.id && m.sectionId === sec.id);
          const { entered, total } = sheetProgress(roster(students, sec.id, row).map((s) => s.id), row);
          if (entered < total) {
            missing += total - entered;
            sheetsLeft += 1;
          }
        }
      }
      if (missing && !confirmIncomplete) {
        throw conflict(`${missing} marks are still missing on ${sheetsLeft} sheets. Publish anyway, or wait until they are entered.`, { missing, sheets: sheetsLeft });
      }
      const nowIso = new Date().toISOString();
      await store.update('exams', exam.id, { status: 'PUBLISHED', publishedAt: nowIso, publishedBy: g.actor.userId, updatedAt: nowIso });
      return { exam, missing };
    });
    await audit(store, {
      actorId: g.actor.userId,
      action: 'exam.publish',
      entity: 'exam',
      entityId: outcome.exam.id,
      before: { status: 'DRAFT' },
      after: { status: 'PUBLISHED', missing: outcome.missing },
    });
    return c.json({ ok: true });
  });

  r.post('/:id/unpublish', async (c) => {
    const g = guard(c);
    g.require('exams.publish', SCHOOL, "You can't unpublish results.");
    const exam = await store.exclusive(async () => {
      const exam = (await store.all('exams')).find((e) => e.id === c.req.param('id'));
      if (!exam) throw notFound('No such exam.');
      if (exam.status !== 'PUBLISHED') throw conflict('These results are not published.');
      await store.update('exams', exam.id, { status: 'DRAFT', updatedAt: new Date().toISOString() });
      return exam;
    });
    await audit(store, { actorId: g.actor.userId, action: 'exam.unpublish', entity: 'exam', entityId: exam.id, before: { status: 'PUBLISHED' }, after: { status: 'DRAFT' } });
    return c.json({ ok: true });
  });

  return r;
}

/** Papers must be for the exam's classes, each subject once per class. */
function checkPapers(body: { classIds: string[]; papers: { id?: string; classId: string; subject: string; maxMarks: number; date: string }[] }, known: string[]) {
  const unknown = body.classIds.filter((id) => !known.includes(id));
  if (unknown.length) throw badRequest('One of those classes no longer exists. Reload and try again.');
  const seen = new Set<string>();
  for (const p of body.papers) {
    if (!body.classIds.includes(p.classId)) throw badRequest(`${p.subject} is for a class that isn't in this exam.`);
    const key = `${p.classId}:${p.subject.toLowerCase()}`;
    if (seen.has(key)) throw badRequest(`${p.subject} is listed twice for the same class.`);
    seen.add(key);
  }
  for (const classId of body.classIds) {
    if (!body.papers.some((p) => p.classId === classId)) throw badRequest('Every class in the exam needs at least one subject.');
  }
  return body.papers;
}
