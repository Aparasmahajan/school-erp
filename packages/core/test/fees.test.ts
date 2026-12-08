import { describe, expect, it } from 'vitest';
import {
  academicYearLabel,
  dueTotals,
  formatInr,
  nextReceiptNo,
  rupeesInWords,
  schoolInitials,
  studentDues,
  type FeeData,
} from '../src/fees';
import type { FeeItemRow, FeeReceiptRow } from '../src/tables';

const item = (id: string, over: Partial<FeeItemRow> = {}): FeeItemRow => ({
  id, headId: 'h1', label: id, classId: '', studentId: '', amount: 1000, dueDate: '2026-10-10', active: true, createdBy: '', createdAt: '', ...over,
});
const receipt = (studentId: string, lines: [string, number][], cancelled = false): FeeReceiptRow => ({
  id: 'r', receiptNo: '', studentId, date: '2026-10-01', amount: 0, mode: 'cash', reference: '', paidBy: '', receivedBy: '', createdAt: '',
  lines: lines.map(([itemId, amount]) => ({ itemId, label: itemId, amount })), cancelledAt: cancelled ? 'x' : '', cancelledBy: '', cancelReason: '',
});

describe('studentDues', () => {
  const kid = { id: 's1', classId: 'c7' };
  const data: FeeData = {
    heads: [{ id: 'h1', name: 'Tuition', sortOrder: 1, active: true }],
    items: [
      item('school'),
      item('own-class', { classId: 'c7', dueDate: '2027-01-10' }),
      item('other-class', { classId: 'c8' }),
      item('just-me', { studentId: 's1', amount: 200 }),
      item('someone-else', { studentId: 's2' }),
      item('switched-off', { active: false }),
      item('waived', { classId: 'c7' }),
    ],
    concessions: [{ id: 'k', itemId: 'waived', studentId: 's1', amount: 1000, reason: 'RTE', grantedBy: '', grantedAt: '' }],
    receipts: [receipt('s1', [['school', 400]]), receipt('s1', [['just-me', 200]], true), receipt('s2', [['school', 1000]])],
  };

  it('applies charges by scope and works out what is left', () => {
    const dues = studentDues(kid, data, '2026-12-08');
    expect(dues.map((d) => [d.itemId, d.status, d.outstanding])).toEqual([
      ['just-me', 'overdue', 200], // the cancelled receipt doesn't count
      ['school', 'overdue', 600],
      ['waived', 'waived', 0],
      ['own-class', 'due', 1000],
    ]);
    expect(dueTotals(dues)).toEqual({ outstanding: 1800, overdue: 800, oldestOverdue: '2026-10-10' });
  });

  it("keeps a charge from a class the student left once something was paid against it", () => {
    const moved = studentDues({ id: 's1', classId: 'c9' }, data, '2026-12-08');
    expect(moved.map((d) => d.itemId)).toContain('school');
    expect(moved.map((d) => d.itemId)).toContain('waived');
    expect(moved.map((d) => d.itemId)).not.toContain('own-class');
  });
});

describe('receipt helpers', () => {
  it('writes amounts in Indian words and digits', () => {
    expect(rupeesInWords(11600)).toBe('Rupees Eleven Thousand Six Hundred only');
    expect(rupeesInWords(142300)).toBe('Rupees One Lakh Forty Two Thousand Three Hundred only');
    expect(rupeesInWords(12_000_005)).toBe('Rupees One Crore Twenty Lakh Five only');
    expect(formatInr(142300)).toBe('₹1,42,300');
  });

  it('numbers receipts per academic year without reusing numbers', () => {
    expect(academicYearLabel('2026-11-24', '2026-04-01')).toBe('26-27');
    expect(academicYearLabel('2027-03-31', '2026-04-01')).toBe('26-27');
    expect(academicYearLabel('2027-04-01', '2026-04-01')).toBe('27-28');
    expect(schoolInitials('Sunrise Public School (demo)')).toBe('SPS');
    expect(nextReceiptNo([], 'SPS', '26-27')).toBe('SPS/26-27/00001');
    expect(nextReceiptNo(['SPS/26-27/00007', 'OLD/26-27/00009', 'SPS/25-26/00950'], 'SPS', '26-27')).toBe('SPS/26-27/00010');
  });
});
