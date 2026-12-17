import mongoose, { Schema, Document, Types } from 'mongoose';
import { accountFields, applyAccountBehaviour, type AccountBase } from './accountFields';

/** Recruitment agents: their own collection and token, so an agent login is nobody on the staff, student and university routes. */

const ref = (model: string) => ({ type: Schema.Types.ObjectId, ref: model });
const locked = (what: string) => () => { throw new Error(`${what} cannot be changed`); };
function appendOnly<T>(schema: Schema<T>, what: string) {
  for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'replaceOne'] as const) schema.pre(op, locked(what));
  schema.pre('save', function (next) { if (!this.isNew) return next(new Error(`${what} are locked and cannot be changed`)); next(); });
  return schema;
}

export const AGENT_STATUS = ['Requested', 'Invited', 'Active', 'Suspended', 'Rejected'] as const;
export interface IAgent extends Document, Omit<AccountBase, 'password'> {
  password?: string; agent_code?: string; status: (typeof AGENT_STATUS)[number]; company_name: string; country_code: string; registration_no?: string; address?: string; signatory_name?: string; designation?: string;
  city?: string; request_message?: string; requested_at?: Date; reject_reason?: string; suspend_reason?: string; counsellor_id?: Types.ObjectId; signed_at?: Date; lastLoginAt?: Date;
  inviteTokenHash?: string; inviteExpiresAt?: Date; inviteSentAt?: Date; approved_by?: Types.ObjectId; updatedAt: Date;
  /** Where the commission is paid. `data` is the encrypted record (services/agents.ts), only the last 4 digits are readable. */
  bank?: { data: string; last4: string; updated_at: Date; changed: boolean };
}
const AgentSchema = new Schema<IAgent>({
  ...(accountFields as object), password: String,
  agent_code: { type: String, unique: true, sparse: true }, status: { type: String, enum: AGENT_STATUS, default: 'Requested', index: true }, company_name: { type: String, required: true, trim: true },
  country_code: { type: String, default: '+91' }, registration_no: String, address: String, signatory_name: String, designation: String, city: String, request_message: String, requested_at: Date, reject_reason: String,
  suspend_reason: String, counsellor_id: { ...ref('User'), index: true }, signed_at: Date, lastLoginAt: Date, inviteTokenHash: { type: String, index: true }, inviteExpiresAt: Date, inviteSentAt: Date, approved_by: ref('User'),
  bank: { type: new Schema({ data: String, last4: String, updated_at: Date, changed: Boolean }, { _id: false }), default: undefined },
}, { timestamps: true });
applyAccountBehaviour(AgentSchema as unknown as Schema);
const Agent = mongoose.model<IAgent>('Agent', AgentSchema);
export default Agent;

/** People of the agent's own office, at most two (`slot`). The agent creates them and decides what they may do; commission, bank account and agreement are never among it. */
export const STAFF_RIGHTS = ['students', 'documents', 'applications', 'chat', 'invoices'] as const;
export type StaffRight = (typeof STAFF_RIGHTS)[number];
export const MAX_STAFF = 2;
export interface IAgentStaff extends Document {
  agent_id: Types.ObjectId; slot: number; name: string; country_code: string; phone: string; email: string; password: string; rights: StaffRight[]; isActive: boolean;
  lockedUntil?: Date; lastLoginAt?: Date; passwordChangedAt?: Date; sessionsEndedAt?: Date; /** notifications up to here were read */ newsSeenAt?: Date; createdAt: Date; comparePassword(candidate: string): Promise<boolean>;
}
const StaffSchema = new Schema<IAgentStaff>({
  agent_id: { ...ref('Agent'), required: true }, slot: { type: Number, required: true, min: 1, max: MAX_STAFF }, name: { type: String, required: true, trim: true }, country_code: { type: String, default: '+91' }, phone: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true }, password: { type: String, required: true }, rights: { type: [String], enum: STAFF_RIGHTS, default: [] }, isActive: { type: Boolean, default: true },
  lockedUntil: Date, lastLoginAt: Date, passwordChangedAt: Date, sessionsEndedAt: Date, newsSeenAt: Date,
}, { timestamps: true });
StaffSchema.index({ agent_id: 1, slot: 1 }, { unique: true });
applyAccountBehaviour(StaffSchema as unknown as Schema);
export const AgentStaff = mongoose.model<IAgentStaff>('AgentStaff', StaffSchema);

/** The signed Agent Declaration & Consent. One PDF, made at signing; the record is never changed. `version` is the Declaration, `data.constitution_version` the Constitution accepted with it. */
export interface IAgentSignedDocument extends Document {
  doc_code: string; agent_id: Types.ObjectId; version: string; content_hash: string; typed_name: string; file_key: string; pdf_sha256: string; signed_at: Date; data: Record<string, unknown>;
}
export const AgentSignedDocument = mongoose.model<IAgentSignedDocument>('AgentSignedDocument', appendOnly(new Schema<IAgentSignedDocument>({
  doc_code: { type: String, required: true, unique: true }, agent_id: { ...ref('Agent'), required: true, index: true }, version: String, content_hash: { type: String, required: true },
  typed_name: { type: String, required: true }, file_key: String, pdf_sha256: String, signed_at: { type: Date, default: Date.now }, data: Schema.Types.Mixed,
}), 'signed documents'));

/** What the agent declared with one application: the documents are original and the student agreed. */
export interface IAgentConsent extends Document {
  agent_id: Types.ObjectId; student_id: Types.ObjectId; request_id?: Types.ObjectId; request_code?: string; application_code?: string; agent_name: string; signatory_name?: string; student_name: string; university?: string; course?: string; intake?: string;
  statements: string[]; documents: { document_id: Types.ObjectId; version_id?: Types.ObjectId; name: string; version_no?: number; file_name?: string; status?: string }[];
  sent_by?: string; ip?: string; user_agent?: string; timezone?: string; seal: string; createdAt: Date;
}
export const AgentConsent = mongoose.model<IAgentConsent>('AgentConsent', appendOnly(new Schema<IAgentConsent>({
  agent_id: { ...ref('Agent'), required: true, index: true }, student_id: { ...ref('Student'), required: true, index: true }, request_id: { ...ref('ApplicationRequest'), index: true }, request_code: String, application_code: String,
  agent_name: String, signatory_name: String, student_name: String, university: String, course: String, intake: String, statements: [String],
  documents: [{ _id: false, document_id: ref('StudentDocument'), version_id: Schema.Types.ObjectId, name: String, version_no: Number, file_name: String, status: String }],
  sent_by: String, ip: String, user_agent: String, timezone: String, seal: String,
}, { timestamps: { createdAt: true, updatedAt: false } }), 'consent records'));

export const COMMISSION_STATUS = ['Pending', 'Approved', 'Paid'] as const;
export interface IAgentCommission extends Document {
  agent_id: Types.ObjectId; student_id?: Types.ObjectId; title: string; university?: string; amount: number; currency: string; status: (typeof COMMISSION_STATUS)[number]; date?: string; note?: string;
  file?: { url: string; public_id?: string; resource_type?: string; name: string; mime?: string }; is_deleted: boolean; created_by?: Types.ObjectId; updated_by?: Types.ObjectId; createdAt: Date; updatedAt: Date;
}
export const AgentCommission = mongoose.model<IAgentCommission>('AgentCommission', new Schema<IAgentCommission>({
  agent_id: { ...ref('Agent'), required: true, index: true }, student_id: ref('Student'), title: { type: String, required: true }, university: String, amount: { type: Number, required: true }, currency: { type: String, default: 'INR' },
  status: { type: String, enum: COMMISSION_STATUS, default: 'Pending' }, date: String, note: String, file: { type: new Schema({ url: String, public_id: String, resource_type: String, name: String, mime: String }, { _id: false }) },
  is_deleted: { type: Boolean, default: false }, created_by: ref('User'), updated_by: ref('User'),
}, { timestamps: true }));

/** Commission structure: one list for every agent. `percent` = % of the first-year tuition fee the student paid, `fixed` = an amount (Agent Constitution, Clause 8.5). `note` = special terms, such as a later study year (Clause 8.16). */
export interface Rate { kind: 'percent' | 'fixed'; value: number; currency?: string }
export interface ICommissionRate extends Document { university: string; country: string; bachelor?: Rate | null; master?: Rate | null; note?: string; is_deleted: boolean; updated_by?: Types.ObjectId; updatedAt: Date }
const rate = { type: new Schema<Rate>({ kind: { type: String, enum: ['percent', 'fixed'] }, value: Number, currency: String }, { _id: false }), default: null };
export const CommissionRate = mongoose.model<ICommissionRate>('CommissionRate', new Schema<ICommissionRate>({
  university: { type: String, required: true }, country: { type: String, required: true }, bachelor: rate, master: rate, note: String, is_deleted: { type: Boolean, default: false }, updated_by: ref('User'),
}, { timestamps: true }));

/** Chat between the agent and the counsellor: one thread per student, and one without a student for general questions. A message can name one application (its App ID). */
export interface AgentFile { _id: Types.ObjectId; url: string; public_id?: string; resource_type?: string; name: string; mime?: string; size?: number }
export interface IAgentMessage extends Document {
  agent_id: Types.ObjectId; sender: 'agent' | 'staff'; sender_user_id?: Types.ObjectId; sender_name: string; body?: string; student_id?: Types.ObjectId; application_code?: string; attachments: AgentFile[]; sent_at: Date; read_at?: Date;
}
export const AgentMessage = mongoose.model<IAgentMessage>('AgentMessage', new Schema<IAgentMessage>({
  agent_id: { ...ref('Agent'), required: true }, sender: { type: String, enum: ['agent', 'staff'], required: true }, sender_user_id: ref('User'), sender_name: String, body: String, student_id: ref('Student'), application_code: String,
  attachments: [new Schema({ url: String, public_id: String, resource_type: String, name: String, mime: String, size: Number })], sent_at: { type: Date, default: Date.now }, read_at: Date,
}).index({ agent_id: 1, student_id: 1, sent_at: 1 }));
