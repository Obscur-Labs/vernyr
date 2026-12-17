import mongoose, { Schema, Document, Types } from 'mongoose';

interface IInvoiceBase extends Document {
  invoice_no: string; fy: string; kind: 'service' | 'uni_app_fee'; service_code?: string; application_id?: Types.ObjectId;
  description: string; sac?: string; entered_amount: number; amount_includes_gst: boolean; taxable: number; gst_rate: number; cgst: number; sgst: number; igst: number;
  round_off: number; total: number; supply_type: 'intra' | 'inter' | 'none'; place_of_supply?: string; pos_code?: string; bill_name?: string; bill_address?: string;
  bill_gstin?: string; invoice_date: string; due_date: string; status: 'Unpaid' | 'Proof submitted' | 'Paid' | 'Cancelled'; receipt_no?: string;
  paid_at?: Date; cancel_reason?: string; is_deleted: boolean; created_by?: Types.ObjectId; updated_by?: Types.ObjectId; createdAt: Date; updatedAt: Date;
}
const base = {
  invoice_no: { type: String, required: true, unique: true }, fy: String, kind: { type: String, default: 'service' as const }, service_code: String, application_id: { type: Schema.Types.ObjectId, ref: 'Application' },
  description: String, sac: String, entered_amount: Number,
  amount_includes_gst: { type: Boolean, default: false }, taxable: Number, gst_rate: Number, cgst: { type: Number, default: 0 }, sgst: { type: Number, default: 0 }, igst: { type: Number, default: 0 },
  round_off: { type: Number, default: 0 }, total: Number, supply_type: String, place_of_supply: String, pos_code: String, bill_name: String, bill_address: String, bill_gstin: String,
  invoice_date: String, due_date: String, status: { type: String, default: 'Unpaid' as const }, receipt_no: String, paid_at: Date,
  cancel_reason: String, is_deleted: { type: Boolean, default: false }, created_by: { type: Schema.Types.ObjectId, ref: 'User' }, updated_by: { type: Schema.Types.ObjectId, ref: 'User' },
};

/** Student GST invoices and no-GST payment requests (legacy/server/svcinvoice.js). */
export interface IServiceInvoice extends IInvoiceBase { student_id: Types.ObjectId; student_code: string; payment_id?: Types.ObjectId }
export const ServiceInvoice = mongoose.model<IServiceInvoice>('ServiceInvoice', new Schema<IServiceInvoice>({
  ...base, student_id: { type: Schema.Types.ObjectId, ref: 'Student', required: true, index: true }, student_code: String, payment_id: { type: Schema.Types.ObjectId, ref: 'Payment' },
}, { timestamps: true }));

/** The same invoices for agents (Agent Constitution, Clause 9). Their own collection, so they never appear among the invoices and payments of students. */
export interface AgentProof {
  _id: Types.ObjectId; utr: string; payment_date: string; mode: string; note?: string; status: 'Submitted' | 'Recorded' | 'Rejected'; reject_reason?: string; at: Date;
  file: { url: string; public_id?: string; resource_type?: string; name: string; mime?: string };
}
export interface IAgentInvoice extends IInvoiceBase {
  agent_id: Types.ObjectId; agent_code: string; /** The student it is for: on every invoice since the Student ID became required. */ student_id?: Types.ObjectId; student_code?: string; student_name?: string; proofs: AgentProof[];
  payment?: { amount: number; payment_date: string; mode: string; reference_no?: string; remarks?: string; by?: Types.ObjectId };
}
export const AgentInvoice = mongoose.model<IAgentInvoice>('AgentInvoice', new Schema<IAgentInvoice>({
  ...base, agent_id: { type: Schema.Types.ObjectId, ref: 'Agent', required: true, index: true }, agent_code: String,
  student_id: { type: Schema.Types.ObjectId, ref: 'Student' }, student_code: String, student_name: String,
  proofs: [new Schema({ utr: String, payment_date: String, mode: String, note: String, status: { type: String, default: 'Submitted' }, reject_reason: String, at: Date,
    file: new Schema({ url: String, public_id: String, resource_type: String, name: String, mime: String }, { _id: false }) })],
  payment: { type: new Schema({ amount: Number, payment_date: String, mode: String, reference_no: String, remarks: String, by: { type: Schema.Types.ObjectId, ref: 'User' } }, { _id: false }), default: undefined },
}, { timestamps: true }));
