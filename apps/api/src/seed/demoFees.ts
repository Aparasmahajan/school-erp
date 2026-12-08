import {
  academicYearLabel,
  addDays,
  newId,
  nextReceiptNo,
  schoolInitials,
  type ClassRow,
  type FeeConcessionRow,
  type FeeHeadRow,
  type FeeItemRow,
  type FeeReceiptRow,
  type GuardianRow,
  type PaymentMode,
  type StudentRow,
} from '@school/core';
import type { Store } from '../store';

interface DemoFeeInput {
  store: Store;
  random: () => number;
  today: string;
  academicYearStart: string;
  schoolName: string;
  classes: (ClassRow & { sortOrder: number })[];
  classOfSection: Map<string, string>;
  students: StudentRow[];
  guardians: GuardianRow[];
  collectorId: string;
}

/**
 * A year of fees for the demo school: tuition by term, annual charges, transport for some
 * students, mostly paid with a tail of overdue accounts, a staff-ward concession and a few
 * receipts today so the day book isn't empty.
 */
export async function seedDemoFees(d: DemoFeeInput): Promise<void> {
  const { random, today } = d;
  const now = new Date().toISOString();
  const year = Number(d.academicYearStart.slice(0, 4));
  const on = (month: number, day: number) => `${month >= 4 ? year : year + 1}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const head = (name: string, sortOrder: number): FeeHeadRow => ({ id: newId('fh'), name, sortOrder, active: true });
  const heads = { tuition: head('Tuition', 1), transport: head('Transport', 2), annual: head('Annual charges', 3), late: head('Late fee', 4) };
  await d.store.insert('fee_heads', Object.values(heads));

  const item = (headId: string, label: string, amount: number, dueDate: string, scope: { classId?: string; studentId?: string } = {}): FeeItemRow => ({
    id: newId('fi'), headId, label, classId: scope.classId ?? '', studentId: scope.studentId ?? '', amount, dueDate, active: true, createdBy: 'demo', createdAt: now,
  });
  const terms: [string, string][] = [['Term 1 (Apr–Jun)', on(4, 10)], ['Term 2 (Jul–Sep)', on(7, 10)], ['Term 3 (Oct–Dec)', on(10, 10)], ['Term 4 (Jan–Mar)', on(1, 10)]];
  const items: FeeItemRow[] = [item(heads.annual.id, 'Annual charges', 6500, on(4, 15))];
  for (const cls of d.classes) {
    for (const [label, due] of terms) items.push(item(heads.tuition.id, label, 7000 + cls.sortOrder * 500, due, { classId: cls.id }));
  }
  // Every fifth student takes the bus, billed per half-year.
  const riders = d.students.filter((_, i) => i % 5 === 2);
  for (const [i, s] of riders.entries()) {
    const route = 1 + (i % 6);
    items.push(item(heads.transport.id, `Route ${route} · Apr–Sep`, 9600, on(4, 10), { studentId: s.id }));
    items.push(item(heads.transport.id, `Route ${route} · Oct–Mar`, 9600, on(10, 10), { studentId: s.id }));
  }

  // One staff ward pays half tuition from Term 3.
  const ward = d.students[7]!;
  const wardClass = d.classOfSection.get(ward.sectionId);
  const concessions: FeeConcessionRow[] = items
    .filter((it) => it.classId === wardClass && it.headId === heads.tuition.id && it.dueDate >= on(10, 1))
    .map((it) => ({ id: newId('fc'), itemId: it.id, studentId: ward.id, amount: Math.round((it.amount ?? 0) / 2), reason: 'Staff ward: 50% of tuition', grantedBy: 'demo', grantedAt: now }));

  const primary = new Map(d.guardians.filter((g) => g.isPrimary).map((g) => [g.studentId, g]));
  const modes: PaymentMode[] = ['upi', 'upi', 'upi', 'cash', 'cash', 'bank', 'cheque', 'card'];
  const drafts: Omit<FeeReceiptRow, 'receiptNo'>[] = [];
  const lateFees: FeeItemRow[] = [];
  const todayPayers = new Set(d.students.filter((_, i) => i % 23 === 4).map((s) => s.id));

  for (const s of d.students) {
    const classId = d.classOfSection.get(s.sectionId);
    const mine = items.filter((it) => (it.studentId ? it.studentId === s.id : !it.classId || it.classId === classId));
    // Pay each due period together, most families on time, fewer for later terms.
    const periods = new Map<string, FeeItemRow[]>();
    for (const it of mine) {
      if (it.dueDate > today) continue;
      const period = it.dueDate.slice(0, 7);
      periods.set(period, [...(periods.get(period) ?? []), it]);
    }
    const sortedPeriods = [...periods.entries()].sort(([a], [b]) => a.localeCompare(b));
    sortedPeriods.forEach(([, group], index) => {
      const latest = index === sortedPeriods.length - 1;
      const payToday = latest && todayPayers.has(s.id);
      const chance = [0.97, 0.9, 0.72, 0.6][index] ?? 0.6;
      if (!payToday && random() > chance) {
        if (latest) lateFees.push(item(heads.late.id, `Late fee · ${group[0]!.label.split(' (')[0]}`, 200, addDays(group[0]!.dueDate, 15), { studentId: s.id }));
        return;
      }
      const due = group.reduce((min, it) => (it.dueDate < min ? it.dueDate : min), group[0]!.dueDate);
      let date = payToday ? today : addDays(due, Math.floor(random() * 14) - 5);
      if (date >= today && !payToday) date = addDays(today, -1);
      const lines = group.map((it) => {
        const conc = concessions.find((c) => c.itemId === it.id && c.studentId === s.id)?.amount ?? 0;
        const headName = Object.values(heads).find((h) => h.id === it.headId)!.name;
        return { itemId: it.id, label: it.label.startsWith(headName) ? it.label : `${headName} · ${it.label}`, amount: (it.amount ?? 0) - conc };
      });
      const mode = modes[Math.floor(random() * modes.length)]!;
      const hour = 3 + Math.floor(random() * 6);
      // Today's receipts are spread over the last few hours, never after the current time.
      const todayAt = new Date(Date.now() - (1 + Math.floor(random() * 180)) * 60_000).toISOString();
      drafts.push({
        id: newId('rct'), studentId: s.id, date, amount: lines.reduce((sum, l) => sum + l.amount, 0), mode,
        reference: mode === 'cash' ? '' : mode === 'cheque' ? `${100000 + Math.floor(random() * 899999)} · SBI` : String(Math.floor(random() * 1e12)).padStart(12, '4'),
        paidBy: primary.get(s.id)?.name ?? 'Parent', lines, receivedBy: d.collectorId,
        createdAt: payToday ? todayAt : `${date}T${String(hour).padStart(2, '0')}:${String(Math.floor(random() * 60)).padStart(2, '0')}:00.000Z`,
        cancelledAt: '', cancelledBy: '', cancelReason: '',
      });
    });
  }

  drafts.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const prefix = schoolInitials(d.schoolName);
  const receipts: FeeReceiptRow[] = [];
  for (const r of drafts) {
    receipts.push({ ...r, receiptNo: nextReceiptNo(receipts.map((x) => x.receiptNo), prefix, academicYearLabel(r.date, d.academicYearStart)) });
  }
  // A mistake from last week, cancelled the same day.
  const wrong = receipts.find((r) => r.date < addDays(today, -3) && r.date > addDays(today, -15));
  if (wrong) Object.assign(wrong, { cancelledAt: `${wrong.date}T10:00:00.000Z`, cancelledBy: d.collectorId, cancelReason: 'Entered against the wrong student' });

  await d.store.insert('fee_items', [...items, ...lateFees]);
  await d.store.insert('fee_concessions', concessions);
  await d.store.insert('fee_receipts', receipts);
}
