import mongoose, { Schema, Document, Types } from 'mongoose';

/** Sign-in security: the 24-hour lock, the approved systems of the CRM staff, and the record of every login. */

export type LoginKind = 'super' | 'staff' | 'student' | 'university' | 'agent' | 'agent_staff' | 'unknown';

/** Wrong attempts of one login ID. `key` is the account, or what was typed when there is no such account. */
export interface ILoginGuard extends Document {
  key: string; n: number; locked_until?: Date; kind: LoginKind; account_id?: Types.ObjectId; name?: string; identifier: string; app: string; ip?: string; user_agent?: string; createdAt: Date; updatedAt: Date;
}
export const LoginGuard = mongoose.model<ILoginGuard>('LoginGuard', new Schema<ILoginGuard>({
  key: { type: String, required: true, unique: true }, n: { type: Number, default: 0 }, locked_until: { type: Date, index: true }, kind: { type: String, default: 'unknown' }, account_id: { type: Schema.Types.ObjectId, index: true },
  name: String, identifier: String, app: String, ip: String, user_agent: String,
}, { timestamps: true }).index({ updatedAt: 1 }, { expireAfterSeconds: 30 * 86_400 }));

export const DEVICE_STATUS = ['Pending', 'Approved', 'Blocked'] as const;
export const DEVICE_KINDS = ['computer', 'phone'] as const;
/** One system (browser) of one staff member. Only the hash of its key is stored. At most one computer and one phone are Approved. */
export interface ILoginDevice extends Document {
  account_id: Types.ObjectId; key_hash: string; status: (typeof DEVICE_STATUS)[number]; device_kind: (typeof DEVICE_KINDS)[number]; label: string; ip?: string; last_ip?: string; user_agent?: string; last_at?: Date; decided_by?: Types.ObjectId; decided_at?: Date; createdAt: Date;
}
export const LoginDevice = mongoose.model<ILoginDevice>('LoginDevice', new Schema<ILoginDevice>({
  account_id: { type: Schema.Types.ObjectId, required: true, index: true }, key_hash: { type: String, required: true, unique: true }, status: { type: String, enum: DEVICE_STATUS, default: 'Pending', index: true },
  device_kind: { type: String, enum: DEVICE_KINDS, default: 'computer' }, label: String, ip: String, last_ip: String, user_agent: String, last_at: Date, decided_by: { type: Schema.Types.ObjectId, ref: 'User' }, decided_at: Date,
}, { timestamps: true }));

export const LOGIN_RESULTS = ['ok', 'wrong', 'locked', 'new_device', 'blocked_device', 'code_sent', 'wrong_code'] as const;
/** Every login and every refused login, of everybody. Kept three years. */
export interface ILoginRecord extends Document {
  kind: LoginKind; app: string; account_id?: Types.ObjectId; name?: string; role?: string; identifier?: string; result: (typeof LOGIN_RESULTS)[number]; device?: string; ip?: string; user_agent?: string; createdAt: Date;
}
export const LoginRecord = mongoose.model<ILoginRecord>('LoginRecord', new Schema<ILoginRecord>({
  kind: { type: String, default: 'unknown', index: true }, app: String, account_id: { type: Schema.Types.ObjectId, index: true }, name: String, role: String, identifier: String, result: { type: String, enum: LOGIN_RESULTS, required: true },
  device: String, ip: { type: String, index: true }, user_agent: String,
}, { timestamps: { createdAt: true, updatedAt: false } }).index({ createdAt: -1 }, { expireAfterSeconds: 3 * 366 * 86_400 }));

/** Answers of the bot check that were used once (middleware/human.ts). */
export const HumanPass = mongoose.model<{ _id: string; at: Date }>('HumanPass', new Schema<{ _id: string; at: Date }>({ _id: String, at: { type: Date, expires: 900 } }, { versionKey: false }));
