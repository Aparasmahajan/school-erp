import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatInr } from '@school/core/browser';
import { api } from '../lib/api';
import { initials, longDate } from '../lib/format';
import { useAccess } from '../lib/session';
import type { FeeReceipt } from '../lib/types';
import { Icon } from './Icon';
import { Modal, Notice, Spinner } from './ui';

/** The printed receipt. Only this part of the page prints (see `.print-area` in styles.css). */
export function Receipt({ r }: { r: FeeReceipt }) {
  return (
    <article className="receipt print-area" aria-label={`Fee receipt ${r.receiptNo}`}>
      <header className="receipt-head">
        <div className="crest" aria-hidden="true">{initials(r.school.name.replace(/\(.*?\)/g, '')) || 'S'}</div>
        <div>
          <p className="strong" style={{ fontSize: 17 }}>{r.school.name}</p>
          <p className="small muted">Fee receipt</p>
        </div>
      </header>
      {r.cancelled && (
        <p className="receipt-void">
          CANCELLED by {r.cancelled.by || 'staff'}: {r.cancelled.reason}
        </p>
      )}
      <div className="receipt-meta">
        <span>Receipt <strong className="num">{r.receiptNo}</strong></span>
        <span>Date <strong>{longDate(r.date)}</strong></span>
      </div>
      <div className="receipt-meta">
        <span>
          <strong>{r.student.name}</strong> · {r.student.sectionLabel}
          {r.student.rollNo != null && ` · Roll ${r.student.rollNo}`} · Adm <span className="num">{r.student.admissionNo}</span>
        </span>
        <span>Paid by {r.paidBy}</span>
      </div>
      <table>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.itemId}>
              <td>{l.label}</td>
              <td className="num">{formatInr(l.amount)}</td>
            </tr>
          ))}
          <tr className="total">
            <td>Total</td>
            <td className="num">{formatInr(r.amount)}</td>
          </tr>
        </tbody>
      </table>
      <p className="small strong">{r.amountInWords}</p>
      <p className="small">
        Mode: {r.modeLabel}
        {r.reference && <> · ref <span className="num">{r.reference}</span></>}
      </p>
      <p className="tiny muted">
        Received by {r.receivedBy || 'the office'}. Computer-generated receipt; no signature needed.
      </p>
    </article>
  );
}

/** A receipt in a dialog, with Print and (for those allowed) Cancel. */
export function ReceiptModal({ id, initial, onClose }: { id: string; initial?: FeeReceipt; onClose: () => void }) {
  const qc = useQueryClient();
  const access = useAccess();
  const q = useQuery({
    queryKey: ['receipt', id],
    queryFn: () => api<{ receipt: FeeReceipt }>(`/api/fees/receipts/${id}`),
    initialData: initial ? { receipt: initial } : undefined,
  });
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api(`/api/fees/receipts/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      setCancelling(false);
      void qc.invalidateQueries({ queryKey: ['receipt', id] });
      void qc.invalidateQueries({ queryKey: ['fees'] });
    },
  });
  const r = q.data?.receipt;

  return (
    <Modal title={r ? `Receipt ${r.receiptNo}` : 'Receipt'} onClose={onClose}>
      {q.isPending && <Spinner />}
      {q.error && <Notice tone="bad">{q.error.message}</Notice>}
      {r && <Receipt r={r} />}
      {cancelling && (
        <form
          className="stack no-print"
          onSubmit={(e) => {
            e.preventDefault();
            cancel.mutate();
          }}
        >
          <Notice tone="warn">
            Cancelling keeps the receipt on record, marks it void and makes the {r ? formatInr(r.amount) : ''} due again. It can't be undone.
          </Notice>
          {cancel.error && <Notice tone="bad">{cancel.error.message}</Notice>}
          <label className="field">
            Reason
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={200} placeholder="e.g. Entered against the wrong student" />
          </label>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={() => setCancelling(false)}>Keep it</button>
            <button className="btn btn-danger" disabled={cancel.isPending || !reason.trim()}>{cancel.isPending ? 'Cancelling…' : 'Cancel this receipt'}</button>
          </div>
        </form>
      )}
      {!cancelling && r && (
        <div className="modal-actions no-print">
          {access.can('fees.cancel') && !r.cancelled && (
            <button type="button" className="btn btn-danger" onClick={() => setCancelling(true)}>Cancel receipt…</button>
          )}
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            <Icon name="printer" size={18} /> Print
          </button>
        </div>
      )}
    </Modal>
  );
}
