import type { Types } from 'mongoose';
import { AgentInvoice, type IAgentInvoice } from '../models/Invoice';
import type { IAgent } from '../models/Agent';
import Agent from '../models/Agent';
import { env } from '../config/env';
import { getSetting } from '../models/Audit';
import type { IStudent } from '../models/Student';
import { addDays, bad, clean, fieldErr, fullName, istDate, num } from './crm';
import { fmtDate, invoicePdf, receiptPdf, type InvoiceHelpers, type InvoiceRow } from './invoicePdf';
import { notify } from './tasks';
import { agentText, notifyAgent, plainCode } from './agentNotify';
import { GSTIN, H, bank, bankOut, fyOf, gstLabel, invoiceFields, invoiceOut, nextNo, upiLink } from '../routes/invoices';

/** Invoices for agents: the student invoice (same GST, PDF, bank details and receipt) with an agent as the customer. */

/** The GSTIN, when the agent gave it as the registration number. */
export const gstinOf = (a: Pick<IAgent, 'registration_no'>) => String(a.registration_no ?? '').toUpperCase().split(/[^A-Z0-9]+/).find((x) => GSTIN.test(x)) ?? null;
export const posOf = (a: IAgent) => gstinOf(a)?.slice(0, 2) ?? (a.country_code === '+91' ? null : '96');
export const inr = (n: number) => `INR ${n.toLocaleString('en-IN')}`;

// Numbers without the `LE-` prefix: the agent portal shows the same number as the PDF and the payment reference.
/** An agent is charged for Service A, B, C or the complete package, and for nothing else. Every invoice is for one student of this agent. */
export async function create(a: IAgent, s: IStudent | null, b: Record<string, unknown>, by: string) {
  if (a.status !== 'Active' || !a.signed_at) throw bad('An invoice can be made after the agent has signed and while the account is active, because the agent sees it in the portal.');
  if (!s || String(s.agent_id) !== String(a._id)) throw fieldErr('student_id', 'Choose the student (Student ID) this invoice is for');
  const { fields } = await invoiceFields({ ...b, kind: 'service', description: undefined }, { pos: posOf(a), posError: 'Choose the state of the agent (place of supply)', name: a.company_name, address: a.address,
    series: async () => ['AGT', 'AGINV'] });
  const inv = await AgentInvoice.create({ ...fields, agent_id: a._id, agent_code: plainCode(a.agent_code), student_id: s._id, student_code: s.student_code, student_name: fullName(s), created_by: by as unknown as Types.ObjectId });
  await notifyAgent(a._id, `New invoice ${inv.invoice_no} for ${inv.student_name} (${plainCode(inv.student_code)}): ${inr(inv.total)}, please pay by ${fmtDate(inv.due_date)}`, '/invoices', { agent: a });
  return inv;
}

/** Paid: from the agent's proof, or recorded by the office (money seen in the bank, or set off against commission). The receipt is made at once. */
export async function markPaid(inv: IAgentInvoice, b: Record<string, unknown>, by: string) {
  if (!['Unpaid', 'Proof submitted'].includes(inv.status)) throw bad(inv.status === 'Paid' ? 'This invoice is already paid.' : 'This invoice was cancelled.');
  const proof = inv.proofs.find((p) => p.status === 'Submitted');
  const errors: Record<string, string> = {};
  const amount = num(b.amount) ?? inv.total, payment_date = clean(b.payment_date, 10) ?? proof?.payment_date, mode = clean(b.mode, 60) ?? proof?.mode;
  if (amount <= 0 || amount > inv.total) errors.amount = `The amount received, up to ${inr(inv.total)}`;
  if (!payment_date || !/^\d{4}-\d{2}-\d{2}$/.test(payment_date)) errors.payment_date = 'Payment date is required'; else if (payment_date > istDate()) errors.payment_date = 'Payment date cannot be in the future';
  if (!mode) errors.mode = 'Payment mode is required';
  if (amount < inv.total && !clean(b.remarks, 300)) errors.remarks = 'Write why less was received, for example TDS';
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields', { errors });
  const fy = fyOf(payment_date!);
  const receipt_no = await nextNo('ARC', `AGRCPT-${fy}`, fy);
  // the status in the filter: two clicks, or a proof that arrives now, cannot both win
  const row = await AgentInvoice.findOneAndUpdate({ _id: inv._id, status: inv.status }, { status: 'Paid', receipt_no, paid_at: new Date(), updated_by: by,
    payment: { amount, payment_date, mode, reference_no: clean(b.reference_no, 100) ?? proof?.utr, remarks: clean(b.remarks, 300), by } }, { new: true });
  if (!row) throw bad('This invoice was changed a moment ago. Please open it again.');
  for (const p of row.proofs) if (p.status === 'Submitted') p.status = 'Recorded';
  await row.save();
  await notifyAgent(row.agent_id, `Payment received for ${row.invoice_no}. Your receipt ${receipt_no} is ready.`, '/invoices');
  return row;
}
export async function rejectProof(inv: IAgentInvoice, reason: string | undefined, by: string) {
  if (!reason) throw fieldErr('reason', 'Reason is required (shown to the agent)');
  if (inv.status !== 'Proof submitted') throw bad('There is no payment proof to check.');
  for (const p of inv.proofs) if (p.status === 'Submitted') { p.status = 'Rejected'; p.reject_reason = reason; }
  inv.set({ status: 'Unpaid', updated_by: by }); await inv.save();
  await notifyAgent(inv.agent_id, `Payment proof for ${inv.invoice_no} not accepted: ${reason}`, '/invoices');
}
export async function cancel(inv: IAgentInvoice, reason: string | undefined, by: string) {
  if (!reason) throw fieldErr('reason', 'Reason is required');
  if (inv.status !== 'Unpaid') throw bad(inv.status === 'Paid' ? 'A paid invoice cannot be cancelled. It needs a refund / credit note.' : inv.status === 'Cancelled' ? 'This invoice is already cancelled.' : 'Check the payment proof first: accept it or reject it.');
  inv.set({ status: 'Cancelled', cancel_reason: reason, updated_by: by }); await inv.save();
  await notifyAgent(inv.agent_id, `Invoice ${inv.invoice_no} was cancelled. You do not need to pay it.`, '/invoices');
}

const helpers: InvoiceHelpers = { ...H, appUrl: () => env.agentUrl, proofDate: async (inv) => (inv as unknown as IAgentInvoice).proofs.find((p) => p.status === 'Recorded')?.at ?? null };
const row = (inv: IAgentInvoice) => ({ ...inv.toObject(), student_code: plainCode(inv.student_code) }) as unknown as InvoiceRow;
export const pdf = (inv: IAgentInvoice) => invoicePdf(row(inv), helpers);
export function receipt(inv: IAgentInvoice) {
  if (!inv.payment || !inv.receipt_no) throw bad('The receipt is made after the payment is confirmed.');
  return receiptPdf(row(inv), inv.payment, helpers);
}

const overdue = (inv: IAgentInvoice) => inv.status === 'Unpaid' && inv.due_date < istDate();
export const staffOut = (inv: IAgentInvoice, name: (id: unknown) => string) => ({ ...invoiceOut(inv), overdue: overdue(inv), created_by_name: name(inv.created_by), payment: inv.payment ? { ...(inv.toObject().payment as object), by: name(inv.payment.by) } : null,
  proofs: inv.proofs.map((p) => ({ id: String(p._id), utr: p.utr, payment_date: p.payment_date, mode: p.mode, note: p.note ?? null, status: p.status, reject_reason: p.reject_reason ?? null, at: p.at, file_name: p.file.name })) });

/** For the agent: no names of staff and no internal remarks. The bank account keeps the holder's name as it is, or the transfer would fail. */
export async function agentOut(a: IAgent, qr: (link: string) => Promise<string>) {
  const rows = [];
  for (const inv of await AgentInvoice.find({ agent_id: a._id, is_deleted: false, status: { $ne: 'Cancelled' } }).sort({ createdAt: -1 })) {
    const last = inv.proofs[inv.proofs.length - 1], link = inv.status === 'Unpaid' ? await upiLink(inv as unknown as InvoiceRow) : null;
    rows.push({ id: String(inv._id), invoice_no: inv.invoice_no, student: inv.student_code ? { id: String(inv.student_id), name: inv.student_name, code: plainCode(inv.student_code) } : null, description: agentText(inv.description), invoice_date: inv.invoice_date, due_date: inv.due_date, taxable: inv.taxable, cgst: inv.cgst, sgst: inv.sgst, igst: inv.igst, round_off: inv.round_off,
      total: inv.total, gst_label: gstLabel(inv), status: inv.status, overdue: overdue(inv), receipt_no: inv.receipt_no ?? null,
      paid: inv.payment ? { amount: inv.payment.amount, date: inv.payment.payment_date, mode: agentText(inv.payment.mode) } : null,
      last_proof: last ? { status: last.status, utr: last.utr, reject_reason: last.reject_reason ? agentText(last.reject_reason) : null } : null, upi_link: link, upi_qr: link ? await qr(link) : null });
  }
  return { rows, bank: bankOut(await bank()) };
}

/** Once a day: before the due date (the days of the payment reminders), the day after it and every week from then. The counsellor is told once. */
export async function reminders(once: (key: string) => Promise<boolean>) {
  const today = istDate();
  const days = String((await getSetting('payment_reminder_days')) || '7,3,1').split(',').map(Number).filter((n) => n > 0);
  for (const inv of await AgentInvoice.find({ status: 'Unpaid', is_deleted: false, due_date: { $lte: addDays(today, Math.max(...days, 1)) } })) {
    const left = Math.round((+new Date(inv.due_date) - +new Date(today)) / 864e5);
    if (inv.invoice_date === today || !(days.includes(left) || left === 0 || left === -1 || (left < 0 && left % 7 === 0)) || !(await once(`aginv:${inv._id}:${left}`))) continue;
    await notifyAgent(inv.agent_id, left < 0 ? `Overdue: ${inv.invoice_no}, ${inr(inv.total)}, was due on ${fmtDate(inv.due_date)}. Please pay it now.` : `Reminder: please pay ${inv.invoice_no}, ${inr(inv.total)}, by ${fmtDate(inv.due_date)}`, '/invoices');
    if (left !== -1) continue;
    const a = await Agent.findById(inv.agent_id).select('company_name counsellor_id').lean();
    if (a?.counsellor_id) await notify(a.counsellor_id, 'payment', `Agent ${a.company_name} has not paid ${inv.invoice_no} (${inr(inv.total)})`, `/agents/${a._id}?tab=invoices`);
  }
}
