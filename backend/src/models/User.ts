import mongoose, { Schema, Document } from 'mongoose';
import {
  accountFields,
  applyAccountBehaviour,
  USERNAME_RE,
  blankToUndefined,
  type AccountBase,
} from './accountFields';

/** `users` — the people who work here. */

export type StaffRole = 'admin' | 'counsellor' | 'manager';
/** Kept as the union of both collections' roles, for code that spans them. */
export type UserRole = 'admin' | 'counsellor' | 'manager' | 'student' | 'university';

export const STAFF_ROLES: StaffRole[] = ['admin', 'counsellor', 'manager'];

/** Staff sign in with a username (or their email); only a Super Admin signs in with the email alone, plus two codes. */
export const EMAIL_LOGIN_ROLES: UserRole[] = [];
export const usesEmailLogin = (role: UserRole) => EMAIL_LOGIN_ROLES.includes(role);

export { USERNAME_RE, blankToUndefined };

export interface IUser extends AccountBase, Document {
  role: StaffRole;
  /** Counsellor ID LE-CS-0001 / staff ID LE-ST-0001: never changes. */
  staff_code?: string;
  designation?: string;
  signature_html?: string;
  /** notification types this person also gets by email */
  notify_email?: Record<string, boolean>;
  reports_to?: mongoose.Types.ObjectId;
  /** Admin console (legacy admin5): Super Admin, flags, branch / team, routing data for the assignment engine. */
  is_super_admin?: boolean; finance?: boolean; signing_authority?: boolean; discount_approver?: boolean;
  /** Google Authenticator of a Super Admin: the secret is encrypted, `totp_step` is the last code used. */
  totp_enc?: string; totp_on?: boolean; totp_step?: number;
  branch_id?: mongoose.Types.ObjectId; team_id?: mongoose.Types.ObjectId; countries?: string[]; languages?: string[]; capacity?: number; leave?: { from: string; to: string; note?: string }[];
}

const UserSchema = new Schema<IUser>(
  {
    ...accountFields,
    role: { type: String, enum: STAFF_ROLES, default: 'counsellor' },
    staff_code: { type: String, unique: true, sparse: true },
    designation: String,
    signature_html: String,
    notify_email: { type: Schema.Types.Mixed },
    reports_to: { type: Schema.Types.ObjectId, ref: 'User' },
    is_super_admin: { type: Boolean, default: false }, finance: { type: Boolean, default: false }, signing_authority: { type: Boolean, default: false }, discount_approver: { type: Boolean, default: false },
    totp_enc: { type: String, select: false }, totp_on: { type: Boolean, default: false }, totp_step: { type: Number, select: false },
    branch_id: { type: Schema.Types.ObjectId, ref: 'Branch' }, team_id: { type: Schema.Types.ObjectId, ref: 'Team' }, countries: { type: [String], default: undefined }, languages: { type: [String], default: undefined },
    capacity: { type: Number, default: 0 }, leave: { type: [{ _id: false, from: String, to: String, note: String }], default: undefined },
  },
  { timestamps: true },
);

UserSchema.pre('validate', function (next) {
  if (this.is_super_admin) {
    if (!this.email) return next(new Error('A Super Admin signs in with an email address'));
  } else if (!this.username) {
    return next(new Error('A username is required for this role'));
  }
  next();
});

applyAccountBehaviour(UserSchema);

export default mongoose.model<IUser>('User', UserSchema);
