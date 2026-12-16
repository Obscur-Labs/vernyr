'use client';

import { useCallback, useEffect, useState } from 'react';
import { GET, POST, download } from './api';
import { M } from './meta';
import { ago, fmtDate, istToday, money } from './format';
import { formModal } from './form';
import { confirmBox, showError, toast } from './ui';
import { openFile } from './portalcrm';
import { GstPreview, INV_COL } from './work/fees';

/** Invoices to an agent: the same as the invoices of a student (work/fees.tsx), with the payment proofs in the same list. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;

export function AgentInvoices({ id, reload }: { id: string; reload: () => void }) {
  const [d, setD] = useState<Any | null>(null);
  const load = useCallback(() => GET(`/agents/${id}/invoices`).then(setD).catch(showError), [id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return <div className="empty">Loading...</div>;
  const done = () => { load(); reload(); };

  const raise = async () => {
    const r = await formModal<Any>({
      title: 'Raise an invoice / payment request', saveLabel: 'Raise invoice', save: (v) => POST(`/agents/${id}/invoices`, v),
      intro: <p className="small muted" style={{ marginTop: 0 }}>The agent sees it in the agent portal at once and gets an email, with the bank details and a UPI QR code. Service charge: GST {d.gst_rate}% (CGST + SGST in Gujarat, IGST outside). University application fee: no GST.</p>,
      values: { kind: 'service', pos_code: d.pos || '', bill_gstin: d.gstin || '', due_date: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) },
      fields: [
        { k: 'kind', label: 'What is this payment for?', type: 'select', req: true, noBlank: true, opts: d.kinds, col: 6 },
        { k: 'description', label: 'Service', req: true, maxlength: 200, col: 6, placeholder: 'Example: Visa file preparation for Ravi Patel', show: (v) => v.kind === 'service' },
        { k: 'application_id', label: 'Application (student and university)', type: 'select', req: true, opts: d.applications.map((a: Any) => [a.id, a.label] as [string, string]), col: 6, show: (v) => v.kind === 'uni_app_fee', help: d.applications.length ? '' : 'This agent has no application yet' },
        { k: 'amount', label: 'Amount (INR)', type: 'number', req: true, min: 1, step: 0.01, col: 2 },
        { k: 'includes_gst', label: 'This amount already includes GST', type: 'checkbox', col: 4, show: (v) => v.kind === 'service' },
        { k: 'pos_code', label: "Place of supply (agent's state)", type: 'select', req: true, opts: d.states.map(([c, n]: [string, string]) => [c, `${n} (${c})`] as [string, string]), col: 3, show: (v) => v.kind === 'service' },
        { k: 'bill_gstin', label: 'GSTIN of the agent (empty if not registered)', maxlength: 15, col: 3, show: (v) => v.kind === 'service' },
        { k: 'due_date', label: 'Due date', type: 'date', col: 3 },
        { k: 'gst_preview', type: 'html', html: (v) => <GstPreview v={v} /> },
      ],
    });
    if (r) { toast(`${r.invoice_no} raised: ${money(r.total, 'INR')}. The agent can see it now.`, 'ok'); done(); }
  };
  const pay = async (i: Any, p?: Any) => {
    const r = await formModal<Any>({
      title: p ? `Accept the payment: ${i.invoice_no}` : `Mark as paid: ${i.invoice_no}`, size: 'sm', saveLabel: 'Save and issue receipt', save: (v) => POST(`/agent-invoices/${i.id}/paid`, v),
      intro: <p className="small muted" style={{ marginTop: 0 }}>Check first that the money is in the bank. The receipt is made at once and the agent is told.</p>,
      values: { amount: i.total, payment_date: p?.payment_date ?? istToday(), mode: p?.mode ?? '', reference_no: p?.utr ?? '' },
      fields: [{ k: 'amount', label: 'Amount received (INR)', type: 'number', req: true, min: 0.01, step: 0.01, col: 3 }, { k: 'payment_date', label: 'Payment date', type: 'date', req: true, col: 3 },
        { k: 'mode', label: 'Payment mode', type: 'select', req: true, col: 6, opts: [...new Set([...(p ? [p.mode] : []), ...M.list('payment_mode').map((x) => x.name), 'Set off against commission'])] },
        { k: 'reference_no', label: 'UTR / reference number', col: 6, maxlength: 100 }, { k: 'remarks', label: 'Remarks (internal; needed if less was received, for example TDS)', type: 'textarea', rows: 2, col: 6, maxlength: 300 }],
    });
    if (r) { toast(`Paid. Receipt ${r.receipt_no} is ready.`, 'ok'); done(); }
  };
  const ask = async (i: Any, action: 'reject' | 'cancel', text: string, label: string, ok: string) => {
    const reason = await confirmBox(text, { reason: true, reasonLabel: label, danger: true, ok });
    if (reason) try { await POST(`/agent-invoices/${i.id}/${action}`, { reason }); toast('Saved. The agent was told.', 'ok'); done(); } catch (e) { showError(e); }
  };
  const pdf = (i: Any, doc: 'invoice' | 'receipt') => download(`/agent-invoices/${i.id}/${doc}.pdf`, `${doc === 'invoice' ? i.invoice_no : i.receipt_no}.pdf`, true).catch(showError);

  const waiting = d.rows.filter((i: Any) => i.status === 'Proof submitted');
  return (
    <div className="stack">
      {waiting.length ? (
        <div className="card"><div className="hd"><h2>Payment proofs to check</h2><span className="muted small">Not paid until accepted</span></div><div className="bd flush"><div className="table-wrap">
          <table className="t cards"><thead><tr><th>Sent</th><th>Invoice</th><th>Amount</th><th>Date / mode / UTR</th><th>File</th><th /></tr></thead><tbody>{waiting.map((i: Any) => { const p = i.proofs.find((x: Any) => x.status === 'Submitted'); return p ? (
            <tr key={i.id}>
              <td data-label="Sent">{ago(p.at)}</td><td data-label="Invoice"><b className="mono">{i.invoice_no}</b><div className="small muted">{i.description}</div></td><td data-label="Amount"><b>{money(i.total, 'INR')}</b></td>
              <td data-label="Payment" className="small">{fmtDate(p.payment_date)} · {p.mode}<div className="mono">{p.utr}</div>{p.note ? <div>{p.note}</div> : null}</td>
              <td data-label="File"><button className="btn xs" onClick={() => openFile(`/agent-invoices/${i.id}/proofs/${p.id}/open`)}>Open</button></td>
              <td className="nowrap">{d.can_add ? <><button className="btn xs primary" onClick={() => pay(i, p)}>Accept & issue receipt</button> <button className="btn xs danger" onClick={() => ask(i, 'reject', 'Reject this payment proof? The agent sees the reason.', 'Reason (e.g. Amount not received, Receipt unclear)', 'Reject')}>Reject</button></> : null}</td>
            </tr>) : null; })}</tbody></table>
        </div></div></div>
      ) : null}
      <div className="card">
        <div className="hd"><h2>Invoices and payment requests</h2><span className="grow" />{d.can_add && d.ready ? <button className="btn sm primary" onClick={raise}>+ Raise invoice</button> : null}</div>
        <div className="bd flush">
          {!d.ready ? <div className="p-banner warn" style={{ margin: 12 }}>An invoice can be made after the agent has signed and while the account is active, because the agent sees it in the portal.</div> : null}
          {!d.gstin_set ? <div className="p-banner warn" style={{ margin: 12 }}>The company GSTIN is not set: a Super Admin must add it in Admin console &gt; Company profile before invoices can be raised.</div> : null}
          {!d.bank_set ? <div className="small muted" style={{ margin: 12 }}>Bank details / UPI ID are not set in Admin console &gt; Company profile: the invoice will not show how to pay.</div> : null}
          {d.rows.length ? <div className="table-wrap"><table className="t cards"><thead><tr><th>Invoice</th><th>For</th><th>Taxable</th><th>GST</th><th>Total</th><th>Status</th><th /></tr></thead><tbody>{d.rows.map((i: Any) => (
            <tr key={i.id}>
              <td data-label="Invoice"><b className="mono">{i.invoice_no}</b><div className="small muted">{fmtDate(i.invoice_date)} · due {fmtDate(i.due_date)}</div></td>
              <td data-label="For" className="small"><span className={`badge ${i.kind === 'service' ? 'blue' : 'grey'}`}>{i.doc_label}</span> {i.description}{i.supply_type !== 'none' ? <div className="muted">Place of supply: {i.place}</div> : null}</td>
              <td data-label="Taxable">{money(i.taxable, 'INR')}</td>
              <td data-label="GST" className="small">{i.supply_type === 'intra' ? <>CGST {money(i.cgst, 'INR')}<br />SGST {money(i.sgst, 'INR')}</> : i.supply_type === 'inter' ? `IGST ${money(i.igst, 'INR')}` : 'No GST'}</td>
              <td data-label="Total"><b>{money(i.total, 'INR')}</b></td>
              <td data-label="Status"><span className={`badge ${i.overdue ? 'red' : INV_COL[i.status] || ''}`}>{i.overdue ? 'Overdue' : i.status}</span>
                {i.payment ? <div className="small">{money(i.payment.amount, 'INR')} · {fmtDate(i.payment.payment_date)} · {i.payment.mode}<div className="mono">{i.receipt_no}</div>{i.payment.remarks ? <div className="muted">{i.payment.remarks}</div> : null}</div> : null}{i.cancel_reason ? <div className="small">{i.cancel_reason}</div> : null}</td>
              <td className="nowrap">
                <button className="btn xs" onClick={() => pdf(i, 'invoice')}>Invoice PDF</button>
                {i.receipt_no ? <> <button className="btn xs" onClick={() => pdf(i, 'receipt')}>Receipt</button></> : null}
                {i.status === 'Unpaid' && d.can_add ? <> <button className="btn xs" onClick={() => pay(i)}>Mark as paid</button> <button className="btn xs danger" onClick={() => ask(i, 'cancel', 'Cancel this invoice? The agent will not see it any more.', 'Reason', 'Cancel invoice')}>Cancel</button></> : null}
              </td>
            </tr>))}</tbody></table></div> : <div className="empty">No invoices yet</div>}
        </div>
      </div>
    </div>
  );
}
