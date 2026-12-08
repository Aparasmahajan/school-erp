import type { FeeConcessionRow, FeeHeadRow, FeeItemRow, FeeReceiptRow } from './tables';

/**
 * Fee maths, shared by the API (which decides) and the web app (which shows). Amounts are
 * whole rupees. What a student owes is worked out from the charges, concessions and
 * receipts every time; no running balance is stored, so it can't drift.
 */

export const PAYMENT_MODES = [
  { key: 'cash', label: 'Cash', refLabel: 'Reference (optional)' },
  { key: 'upi', label: 'UPI', refLabel: 'UPI transaction ID' },
  { key: 'card', label: 'Card', refLabel: 'Card slip number' },
  { key: 'cheque', label: 'Cheque', refLabel: 'Cheque number and bank' },
  { key: 'bank', label: 'Bank transfer', refLabel: 'UTR number' },
] as const;

export type PaymentMode = (typeof PAYMENT_MODES)[number]['key'];
export const PAYMENT_MODE_KEYS = PAYMENT_MODES.map((m) => m.key) as unknown as readonly [PaymentMode, ...PaymentMode[]];

export function paymentModeLabel(key: string): string {
  return PAYMENT_MODES.find((m) => m.key === key)?.label ?? key;
}

/** Upper limit for one charge or receipt, as a guard against typing errors. */
export const MAX_FEE_AMOUNT = 10_000_000;

export type DueStatus = 'overdue' | 'due' | 'paid' | 'waived';

export interface Due {
  itemId: string;
  headId: string;
  headName: string;
  label: string;
  dueDate: string;
  /** Charged to this student only (a transport month, a late fee). */
  individual: boolean;
  amount: number;
  concession: number;
  concessionReason: string;
  paid: number;
  outstanding: number;
  status: DueStatus;
}

export interface FeeData {
  heads: FeeHeadRow[];
  items: FeeItemRow[];
  concessions: FeeConcessionRow[];
  receipts: FeeReceiptRow[];
}

/** Amounts paid per student per charge, from receipts that are not cancelled. */
export function paidByStudentItem(receipts: FeeReceiptRow[]): Map<string, number> {
  const paid = new Map<string, number>();
  for (const r of receipts) {
    if (r.cancelledAt || !r.lines) continue;
    for (const line of r.lines) {
      const key = `${r.studentId}|${line.itemId}`;
      paid.set(key, (paid.get(key) ?? 0) + line.amount);
    }
  }
  return paid;
}

/** Does a charge apply to this student by its scope (whole school, their class, or them)? */
export function itemAppliesTo(item: FeeItemRow, student: { id: string; classId: string }): boolean {
  if (item.studentId) return item.studentId === student.id;
  return !item.classId || item.classId === student.classId;
}

/**
 * Every charge on one student, oldest due first. Includes charges from a class the student
 * has since left if anything was paid or waived against them, so the history stays whole.
 */
export function studentDues(
  student: { id: string; classId: string },
  data: FeeData,
  today: string,
  paid: Map<string, number> = paidByStudentItem(data.receipts.filter((r) => r.studentId === student.id))
): Due[] {
  const headName = new Map(data.heads.map((h) => [h.id, h.name]));
  const concession = new Map(data.concessions.filter((c) => c.studentId === student.id).map((c) => [c.itemId, c]));
  const out: Due[] = [];
  for (const item of data.items) {
    const key = `${student.id}|${item.id}`;
    const paidAmount = paid.get(key) ?? 0;
    const conc = concession.get(item.id);
    const touched = paidAmount > 0 || !!conc;
    if (!touched && (!item.active || !itemAppliesTo(item, student))) continue;
    const amount = item.amount ?? 0;
    const concessionAmount = Math.min(conc?.amount ?? 0, amount);
    const outstanding = Math.max(0, amount - concessionAmount - paidAmount);
    out.push({
      itemId: item.id,
      headId: item.headId,
      headName: headName.get(item.headId) ?? '',
      label: item.label,
      dueDate: item.dueDate,
      individual: !!item.studentId,
      amount,
      concession: concessionAmount,
      concessionReason: conc?.reason ?? '',
      paid: paidAmount,
      outstanding,
      status:
        outstanding > 0 ? (item.dueDate < today ? 'overdue' : 'due') : paidAmount === 0 && concessionAmount > 0 ? 'waived' : 'paid',
    });
  }
  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.label.localeCompare(b.label));
}

export function dueTotals(dues: Due[]) {
  let outstanding = 0;
  let overdue = 0;
  let oldestOverdue = '';
  for (const d of dues) {
    outstanding += d.outstanding;
    if (d.status === 'overdue') {
      overdue += d.outstanding;
      if (!oldestOverdue || d.dueDate < oldestOverdue) oldestOverdue = d.dueDate;
    }
  }
  return { outstanding, overdue, oldestOverdue };
}

/** 142300 -> "₹1,42,300" (Indian digit grouping). */
export function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n: number) => (n < 20 ? ONES[n]! : TENS[Math.floor(n / 10)]! + (n % 10 ? ` ${ONES[n % 10]}` : ''));
const three = (n: number) => {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return (h ? `${ONES[h]} Hundred${r ? ' ' : ''}` : '') + (r ? two(r) : '');
};

/** 12300 -> "Rupees Twelve Thousand Three Hundred only", in lakh and crore as on a receipt. */
export function rupeesInWords(amount: number): string {
  let n = Math.floor(Math.abs(amount));
  if (n === 0) return 'Rupees Zero only';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  n %= 10_000_000;
  if (crore) parts.push(`${crore >= 100 ? three(crore) : two(crore)} Crore`);
  const lakh = Math.floor(n / 100_000);
  n %= 100_000;
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (n) parts.push(three(n));
  return `Rupees ${parts.join(' ')} only`;
}

/** "Sunrise Public School (demo)" -> "SPS". Used to start receipt numbers. */
export function schoolInitials(name: string): string {
  const letters = name
    .replace(/\(.*?\)/g, ' ')
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .map((w) => w[0]!.toUpperCase())
    .join('')
    .slice(0, 5);
  return letters || 'RCPT';
}

/** The academic year a date falls in, as "26-27", given the year's start date (e.g. 2026-04-01). */
export function academicYearLabel(date: string, academicYearStart: string): string {
  const startMonthDay = academicYearStart.slice(5);
  const year = Number(date.slice(0, 4));
  const first = date.slice(5) >= startMonthDay ? year : year - 1;
  return `${String(first % 100).padStart(2, '0')}-${String((first + 1) % 100).padStart(2, '0')}`;
}

/**
 * The next receipt number: "SPS/26-27/00042". Numbers run per academic year and are never
 * reused, cancelled receipts included.
 */
export function nextReceiptNo(existing: string[], prefix: string, yearLabel: string): string {
  const marker = `/${yearLabel}/`;
  let max = 0;
  for (const no of existing) {
    const at = no.indexOf(marker);
    if (at < 0) continue;
    const seq = Number(no.slice(at + marker.length));
    if (Number.isInteger(seq) && seq > max) max = seq;
  }
  return `${prefix}${marker}${String(max + 1).padStart(5, '0')}`;
}
