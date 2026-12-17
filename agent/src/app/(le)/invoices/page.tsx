'use client';

import Link from 'next/link';
import { GET, SEND } from '@/le/api';
import { Loaded, openFile, refreshMe, useLoad, useMe, type Any } from '@/le/a';
import { fmtDate, istToday, money } from '@/le/format';
import { formModal, toFormData } from '@/le/form';
import { toast } from '@/le/ui';

const copy = async (v: string) => { try { await navigator.clipboard.writeText(v); toast('Copied', 'ok'); } catch { /* clipboard blocked */ } };
const Row = ({ k, children }: { k: string; children: React.ReactNode }) => <div className="money-row"><span>{k}</span><b>{children}</b></div>;
const COL: Record<string, string> = { Unpaid: 'orange', 'Proof submitted': 'blue', Paid: 'green' };
const LABEL: Record<string, string> = { Unpaid: 'To pay', 'Proof submitted': 'Proof sent: waiting for confirmation' };

function Pay({ i, bank, proof }: { i: Any; bank: Any | null; proof: () => void }) {
  const line = (k: string, v?: string | null, cp?: boolean) => (v ? <Row k={k}><span className="mono">{v}</span>{cp ? <> <button className="btn xs" type="button" onClick={() => copy(v)}>Copy</button></> : null}</Row> : null);
  return (
    <>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 16, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
        <div style={{ flex: 1, minWidth: 'min(100%, 240px)' }}><h4 style={{ margin: '0 0 8px' }}>Pay by bank transfer or UPI</h4>
          <div className="p-banner warn" style={{ margin: '0 0 8px' }}><span>Write <b className="mono">{i.invoice_no}</b> in the remarks / reference of your payment.</span></div>
          {bank ? <>{line('Account holder', bank.account_name)}{line('Bank', bank.bank_name)}{line('Account number', bank.account_no, true)}{line('IFSC', bank.ifsc, true)}{line('Account type', bank.account_type)}{line('Branch', bank.branch)}{line('UPI ID', bank.upi_id, true)}</>
            : <p className="muted small">Ask your counsellor for the bank details.</p>}</div>
        {i.upi_qr ? <div style={{ textAlign: 'center', width: 200 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={i.upi_qr} alt="UPI QR code" width={180} height={180} style={{ border: '1px solid var(--line)', borderRadius: 12 }} /><div className="small muted">Scan with any UPI app: the amount and invoice number are filled in</div>
          <a className="btn sm" href={i.upi_link} style={{ marginTop: 8 }}>Open UPI app</a></div> : null}
      </div>
      {i.last_proof?.status === 'Rejected' ? <div className="p-banner warn" style={{ margin: '12px 0 0' }}><span>Your last payment proof was not accepted: {i.last_proof.reject_reason}</span></div> : null}
      <div style={{ marginTop: 12 }}><button className="btn primary" onClick={proof}>Upload payment proof</button> <span className="small muted">After paying, upload the screenshot or bank receipt here.</span></div>
    </>
  );
}

export default function Invoices() {
  const st = useLoad(() => GET('/invoices'), []), staff = useMe((s) => s.me?.staff);
  const proof = async (i: Any) => {
    const r = await formModal({
      title: `Upload payment proof: ${i.invoice_no}`, saveLabel: 'Send proof', values: { payment_date: istToday(), mode: 'UPI' },
      intro: <p className="small" style={{ marginTop: 0 }}>Amount: <b>{money(i.total, 'INR')}</b></p>,
      fields: [{ k: 'utr', label: 'UTR / transaction number', req: true, maxlength: 60, col: 6, placeholder: 'From your bank or UPI app' }, { k: 'payment_date', label: 'Payment date', type: 'date', req: true, max: istToday(), col: 3 },
        { k: 'mode', label: 'Paid by', type: 'select', req: true, noBlank: true, opts: ['UPI', 'Bank transfer (NEFT / RTGS / IMPS)', 'Other'], col: 3 },
        { k: 'receipt', label: 'Payment screenshot / bank receipt (PDF, JPG or PNG, 10 MB)', type: 'file', req: true, accept: '.pdf,.jpg,.jpeg,.png', col: 6 }, { k: 'note', label: 'Note', type: 'textarea', rows: 2, col: 6, maxlength: 500 }],
      save: (v) => SEND('post', `/invoices/${i.id}/proof`, toFormData(v)),
    });
    if (r) { toast('Payment proof sent. Your receipt appears here after Vernyr confirms the payment.', 'ok'); st.reload(); refreshMe(); }
  };
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Invoices</h1><div className="sub">{staff ? 'What your agency pays to Vernyr for services.' : 'What you pay to Vernyr for services. Your commission is on its own page.'}</div></div></div>
      <Loaded state={st}>{(d) => (d.rows.length ? d.rows.map((i: Any) => (
        <div key={i.id} className="p-card" style={{ marginBottom: 16 }}>
          <div className="hd"><h3 className="mono">{i.invoice_no}</h3><span className="small muted">{fmtDate(i.invoice_date)} · due {fmtDate(i.due_date)}</span><span className="grow" />
            <span className={`badge ${i.overdue ? 'red' : COL[i.status]}`}>{i.overdue ? 'Overdue' : LABEL[i.status] ?? i.status}</span></div>
          <div className="bd">
            <p style={{ margin: '0 0 8px' }}>{i.description}</p>
            {i.student ? <Row k="Student"><Link href={`/students/${i.student.id}`}>{i.student.name}</Link> <span className="mono">{i.student.code}</span></Row> : null}
            <Row k="Taxable value">{money(i.taxable, 'INR')}</Row>{i.igst ? <Row k="IGST 18%">{money(i.igst, 'INR')}</Row> : <><Row k="CGST 9%">{money(i.cgst, 'INR')}</Row><Row k="SGST 9%">{money(i.sgst, 'INR')}</Row></>}
            {i.round_off ? <Row k="Round off">{money(i.round_off, 'INR')}</Row> : null}
            <Row k={i.paid ? 'Total' : 'Total to pay'}>{money(i.total, 'INR')}</Row>
            {i.paid ? <Row k={`Paid on ${fmtDate(i.paid.date)} (${i.paid.mode})`}>{money(i.paid.amount, 'INR')}</Row> : null}
            <div className="row" style={{ marginTop: 12, gap: 8 }}><button className="btn sm" onClick={() => openFile(`/invoices/${i.id}/invoice.pdf`)}>Open invoice (PDF)</button>
              {i.receipt_no ? <button className="btn sm primary" onClick={() => openFile(`/invoices/${i.id}/receipt.pdf`)}>Open receipt {i.receipt_no}</button> : null}</div>
            {i.status === 'Unpaid' ? <Pay i={i} bank={d.bank} proof={() => proof(i)} /> : null}
          </div>
        </div>
      )) : <div className="card"><div className="empty">No invoices. When Vernyr charges you for a service, the invoice appears here.</div></div>)}</Loaded>
    </>
  );
}
