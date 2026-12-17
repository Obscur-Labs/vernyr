import crypto from 'crypto';
import mongoose from 'mongoose';
import AuthCode, { type AuthCodePurpose, type IAuthCode } from '../models/AuthCode';
import { sendMail } from './mailer';
import { hmac } from './crm';

/** 6-digit email codes: 10 minutes, 3 wrong tries, 3 resends, 6 sends per account per hour (client rules). */

const TTL_MS = 10 * 60_000;
const TRIES = 3;
const PER_HOUR = 6;
const hashCode = (id: unknown, code: string) => hmac(`code:${id}:${code}`);
/** Stands in for the account of an email that has none, always the same for one email, so every limit counts the same way. */
export const decoyId = (ident: string) => new mongoose.Types.ObjectId(hmac('decoy:' + ident).slice(0, 24));
const later = (p: Promise<unknown>) => { p.catch((e) => console.error('[code email]', e?.message ?? e)); };
const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

export class CodeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type App = 'crm' | 'portal' | 'partner' | 'agent';
const brand = (app: App) => (app === 'crm' ? 'Vernyr CRM' : 'Vernyr');

function text(app: App, purpose: AuthCodePurpose, code: string) {
  if (purpose === 'super_login') return { subject: 'Your Vernyr Super Admin login code', text: `Your Super Admin login code is ${code}.\n\nIt is valid for 10 minutes. After it you enter the code of Google Authenticator.\n\nIf you did not try to log in, somebody knows your password: change it now.` };
  return purpose !== 'reset'
    ? { subject: `Your ${brand(app)} verification code`, text: `Your ${brand(app)} verification code is ${code}.\n\nYou need it only for your first login. It is valid for 10 minutes.` }
    : { subject: `Your ${brand(app)} password reset code`, text: `Your password reset code is ${code}.\n\nIt is valid for 10 minutes. If you did not ask for this, ignore this email.` };
}

export const maskEmail = (email: string) => {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 2)}${'*'.repeat(Math.max(1, user.length - 2))}@${domain}`;
};

async function sentLastHour(accountId: unknown) {
  const since = new Date(Date.now() - 3_600_000);
  const rows = await AuthCode.find({ accountId, lastSentAt: { $gt: since } }).select('resends').lean();
  return rows.reduce((n, r) => n + 1 + (r.resends || 0), 0);
}

export async function issueCode(opts: { accountId: mongoose.Types.ObjectId; email: string; purpose: AuthCodePurpose; app: App; remember?: boolean;
  payload?: Record<string, unknown>; mail?: { subject: string; text: (code: string) => string };
  /** no account: the code is never right, and only `mail` is sent, if given */ decoy?: boolean; /** do not wait for the email, whose time would tell that there is an account */ quiet?: boolean }) {
  const code = newCode();
  const row = new AuthCode({ accountId: opts.accountId, purpose: opts.purpose, remember: !!opts.remember, codeHash: 'x', expiresAt: new Date(Date.now() + TTL_MS), destination: opts.email, payload: opts.payload });
  if (opts.decoy) row.decoy = true; else row.codeHash = hashCode(row._id, code);
  await row.save();
  // counted after saving, so requests that arrive together cannot pass the limit
  if ((await sentLastHour(opts.accountId)) > PER_HOUR) { await AuthCode.deleteOne({ _id: row._id }); throw new CodeError(429, 'Too many codes. Please try again in an hour.'); }
  // a new code cancels the older ones for the same purpose
  await AuthCode.updateMany({ accountId: opts.accountId, purpose: opts.purpose, used: false, _id: { $lt: row._id } }, { used: true });
  if (!opts.decoy || opts.mail) {
    const sent = sendMail({ to: opts.email, ...(opts.mail ? { subject: opts.mail.subject, text: opts.mail.text(code) } : text(opts.app, opts.purpose, code)) });
    if (opts.quiet) later(sent); else await sent;
  }
  return row._id.toString();
}

/** Checks a code. The try is counted before the code is looked at and the code is used in one step, so parallel requests get neither more tries nor a second use. `keep` leaves it unused, for the reset flow that marks it used later. */
export async function checkCode(otpId: unknown, code: unknown, purpose: AuthCodePurpose, keep = false): Promise<IAuthCode> {
  const expired = ['reset', 'doc_verify', 'agent_reset', 'agent_sign'].includes(purpose) ? 'The code has expired. Please request a new one.' : 'The code has expired. Please log in again.';
  if (typeof otpId !== 'string' || !mongoose.isValidObjectId(otpId)) throw new CodeError(400, expired);
  const live = { _id: otpId, used: false, purpose, expiresAt: { $gt: new Date() } };
  const row = await AuthCode.findOneAndUpdate({ ...live, attempts: { $lt: TRIES } }, { $inc: { attempts: 1 } }, { new: true });
  if (!row) throw new CodeError(400, (await AuthCode.exists(live)) ? 'Too many wrong codes. Please request a new one.' : expired);
  const given = Buffer.from(hashCode(row._id, String(code ?? '').trim()));
  const want = Buffer.from(row.codeHash);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) throw new CodeError(400, 'Wrong code. Please check it and enter it again.');
  if (keep) await AuthCode.updateOne({ _id: row._id }, { $inc: { attempts: -1 } });
  else if (!(await useCode(row))) throw new CodeError(400, expired);
  return row;
}

/** Marks a kept code used; false when a parallel request already used it. */
export async function useCode(row: IAuthCode) {
  const r = await AuthCode.updateOne({ _id: row._id, used: false }, { used: true });
  return r.modifiedCount === 1;
}

/** Only the codes of a login are sent again, and only to the address they were made for. Any other code gets one and the same refusal. */
export async function resendCode(otpId: unknown, app: App) {
  if (typeof otpId !== 'string' || !mongoose.isValidObjectId(otpId)) throw new CodeError(400, 'Please start again.');
  const row = await AuthCode.findOne({ _id: otpId, used: false, purpose: { $in: ['login', 'super_login'] } });
  if (!row) throw new CodeError(400, 'Please start again.');
  if (Date.now() - row.lastSentAt.getTime() < 30_000) throw new CodeError(400, 'Please wait 30 seconds before requesting a new code.');
  if (row.resends >= 3 || row.attempts >= TRIES) throw new CodeError(400, 'Too many codes. Please start again.');
  if ((await sentLastHour(row.accountId)) >= PER_HOUR) throw new CodeError(429, 'Too many codes. Please try again in an hour.');
  const code = newCode();
  const r = await AuthCode.updateOne({ _id: row._id, used: false, resends: row.resends, attempts: { $lt: TRIES } },
    { $set: { codeHash: row.decoy ? 'x' : hashCode(row._id, code), lastSentAt: new Date(), expiresAt: new Date(Date.now() + TTL_MS) }, $inc: { resends: 1 } });
  if (r.modifiedCount !== 1) throw new CodeError(400, 'Please wait 30 seconds before requesting a new code.');
  if (!row.decoy && row.destination) later(sendMail({ to: row.destination, ...text(app, row.purpose, code) }));
}

export const cancelCodes = (accountId: unknown, purpose: AuthCodePurpose) =>
  AuthCode.updateMany({ accountId, purpose, used: false }, { used: true });
