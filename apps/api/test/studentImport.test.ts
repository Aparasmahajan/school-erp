import { beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers';

let t: Awaited<ReturnType<typeof setup>>;
let principal: string;
let office: string;
let teacher: string;
let accounts: string;

beforeAll(async () => {
  t = await setup();
  [principal, office, teacher, accounts] = await Promise.all([
    t.login('principal@demo.school'),
    t.login('office@demo.school'),
    t.login('teacher@demo.school'),
    t.login('accounts@demo.school'),
  ]);
});

const row = (line: number, values: Record<string, string>) => ({ line, values });
const importRows = (token: string, rows: unknown[], dryRun = true) => t.call(token, 'POST', '/api/students/import', { dryRun, rows });

async function existingAdmissionNo(): Promise<string> {
  return (await t.store.all('students'))[0]!.admissionNo;
}

describe('student import', () => {
  it('needs a session and the students.edit capability', async () => {
    expect((await t.call(null, 'POST', '/api/students/import', { dryRun: true, rows: [] })).status).toBe(401);
    const res = await importRows(accounts, [row(2, { admissionNo: 'X1', name: 'A B', section: '7-B' })]);
    expect(res.status).toBe(403);
  });

  it('rejects unknown fields and too many rows', async () => {
    expect((await importRows(office, [{ line: 2, values: { admissionNo: 'X', createdBy: 'usr_x' } }])).status).toBe(400);
    expect((await t.call(office, 'POST', '/api/students/import', { dryRun: true, rows: [row(2, { admissionNo: 'X' })], actorId: 'x' })).status).toBe(400);
    const many = Array.from({ length: 1001 }, (_, i) => row(i + 2, { admissionNo: `M${i}` }));
    expect((await importRows(office, many)).status).toBe(400);
  });

  it('dry run reports every problem per row and saves nothing', async () => {
    const before = (await t.store.all('students')).length;
    const taken = await existingAdmissionNo();
    const res = await importRows(office, [
      row(2, { admissionNo: 'IMP-1', name: 'Aarav Kumar Sharma', section: 'VII-B', gender: 'Male', dob: '25/03/2014', fatherName: 'Rakesh Sharma', guardianPhone: '98290 41962' }),
      row(3, { admissionNo: taken, name: 'Dup Adm', section: '7-B' }),
      row(4, { admissionNo: 'IMP-1', name: 'Dup In File', section: '12-Z', gender: 'q', dob: '03/25/2014' }),
      row(5, { name: 'No Number', className: 'Class 7', sectionName: 'B', rollNo: 'abc', fatherPhone: '123' }),
    ]);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ dryRun: true, total: 4, ready: 1, problems: 3, imported: 0 });

    const [ok, dupAdm, bad, noNumber] = res.body.rows;
    expect(ok).toMatchObject({ line: 2, name: 'Aarav Kumar Sharma', sectionLabel: '7-B', gender: 'M', dob: '2014-03-25', guardian: 'Rakesh Sharma', guardianPhone: '98290 41962', errors: [] });
    expect(dupAdm.errors.join(' ')).toMatch(/already used by another student/);
    expect(bad.errors.join(' ')).toMatch(/already used by line 2 of this file/);
    expect(bad.errors.join(' ')).toMatch(/No section "12-Z"/);
    expect(bad.errors.join(' ')).toMatch(/Gender "q"/);
    expect(bad.errors.join(' ')).toMatch(/day first/);
    expect(noNumber.errors.join(' ')).toMatch(/Admission number is required/);
    expect(noNumber.errors.join(' ')).toMatch(/Roll number "abc"/);
    expect(noNumber.errors.join(' ')).toMatch(/no name to go with it/);
    expect((await t.store.all('students')).length).toBe(before);
  });

  it('a real run with any bad row saves nothing', async () => {
    const before = (await t.store.all('students')).length;
    const res = await importRows(office, [row(2, { admissionNo: 'ALL-1', name: 'Fine Row', section: '6-A' }), row(3, { admissionNo: 'ALL-2', name: 'Bad Row', section: 'nowhere' })], false);
    expect(res.status).toBe(422);
    expect(res.body.problems).toBe(1);
    expect((await t.store.all('students')).length).toBe(before);
  });

  it('saves all rows with guardians, one primary, and one audit entry', async () => {
    const res = await importRows(
      office,
      [
        row(2, { admissionNo: 'NEW-1', firstName: 'Diya', lastName: 'Rao', section: '6-A', rollNo: '40', joinedOn: '01/04/2025', fatherName: 'Vikram Rao', motherName: 'Lata Rao', motherPhone: '+91 99000 11122' }),
        row(3, { admissionNo: 'NEW-2', name: 'Kabir', section: '6 A', rollNo: '41' }),
      ],
      false
    );
    expect(res.status).toBe(201);
    expect(res.body.imported).toBe(2);

    const students = (await t.store.all('students')).filter((s) => s.admissionNo.startsWith('NEW-'));
    expect(students.map((s) => s.rollNo).sort()).toEqual([40, 41]);
    const diya = students.find((s) => s.admissionNo === 'NEW-1')!;
    expect(diya).toMatchObject({ firstName: 'Diya', lastName: 'Rao', status: 'ACTIVE', joinedOn: '2025-04-01' });
    const guardians = (await t.store.all('guardians')).filter((g) => g.studentId === diya.id);
    expect(guardians).toHaveLength(2);
    // The guardian with a phone number is the main contact.
    expect(guardians.filter((g) => g.isPrimary).map((g) => g.name)).toEqual(['Lata Rao']);

    const audit = (await t.store.all('audit')).filter((a) => a.action === 'student.import');
    expect(audit).toHaveLength(1);
    expect(audit[0]!.after).toMatchObject({ created: 2, guardians: 2 });

    // The same file again is now a duplicate, not a second copy.
    const again = await importRows(office, [row(2, { admissionNo: 'new-1', name: 'Diya Rao', section: '6-A' })]);
    expect(again.body.rows[0].errors.join(' ')).toMatch(/already used/);
  });

  it('a class teacher can import only into their own section', async () => {
    const res = await importRows(teacher, [
      row(2, { admissionNo: 'CT-1', name: 'Own Class', section: '7-B' }),
      row(3, { admissionNo: 'CT-2', name: 'Other Class', section: '7-A' }),
    ]);
    expect(res.status).toBe(200);
    expect(res.body.rows[0].errors).toEqual([]);
    expect(res.body.rows[1].errors).toEqual(["You can't add students to 7-A."]);
    expect((await importRows(teacher, [row(3, { admissionNo: 'CT-2', name: 'Other Class', section: '7-A' })], false)).status).toBe(422);
  });

  it('catches roll numbers taken in the section or earlier in the file', async () => {
    const sec = await t.sectionId(principal, '8-A');
    const taken = (await t.store.all('students')).find((s) => s.sectionId === sec && s.status === 'ACTIVE' && s.rollNo != null)!;
    const res = await importRows(principal, [
      row(2, { admissionNo: 'R-1', name: 'Roll Clash', section: '8-A', rollNo: String(taken.rollNo) }),
      row(3, { admissionNo: 'R-2', name: 'Roll One', section: '8-A', rollNo: '90' }),
      row(4, { admissionNo: 'R-3', name: 'Roll Two', section: '8-A', rollNo: '90' }),
    ]);
    expect(res.body.rows.map((r: { errors: string[] }) => r.errors.length)).toEqual([1, 0, 1]);
    expect(res.body.rows[2].errors[0]).toMatch(/line 3 of this file/);
  });
});
