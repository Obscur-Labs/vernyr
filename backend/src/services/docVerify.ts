import crypto from 'crypto';
import type { Request } from 'express';
import type { Types } from 'mongoose';
import PortalAccount from '../models/PortalAccount';
import { SignedDocument, DocumentVerification, type IDocumentVerification, type ISignedDocument } from '../models/Privacy';
import { Timeline } from '../models/Timeline';
import { env } from '../config/env';
import { HttpError, bad, clean, fieldErr, isEmail, notFound } from './crm';
import { issueCode, checkCode, maskEmail } from './authCodes';
import { SIGNED_NAME } from './consent';
import { inspect, readLocked, verifyKey } from './signing';
import { sendMail, mailReady } from './mailer';
import { esc, page } from './emailTheme';
import { loadCtx, notifyStaff } from './portalCtx';
import { notifyAdmins } from './tasks';

/** Public check of a signed document: say who you are and confirm a code sent to your email. Only the QR code carries the key that opens
 *  the document at once. A typed Document ID becomes a request: the counsellor checks it, and approving emails a private link. */

const VIEW_MIN = 30, LINK_DAYS = 7, PER_EMAIL_HOUR = 5;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

async function find(id: unknown, key: unknown) {
  const code = String(id ?? '').trim().toUpperCase().slice(0, 40), k = String(key ?? '').trim();
  const row = code ? await SignedDocument.findOne({ doc_code: code }) : null;
  // a wrong key means a forged or damaged QR code, never a weaker check
  if (!row || (k && !crypto.timingSafeEqual(Buffer.from(sha(k)), Buffer.from(sha(verifyKey(row.doc_code)))))) return null;
  return { row, fromQr: !!k };
}
export async function lookup(id: unknown, key: unknown) {
  const f = await find(id, key);
  return f ? { valid: true, doc_code: f.row.doc_code, document: SIGNED_NAME, from_qr: f.fromQr } : { valid: false };
}

export async function sendCode(req: Request, b: Record<string, unknown>) {
  const f = await find(b.id, b.k);
  if (!f) throw notFound('Document');
  const text = (key: string, label: string, min: number, max: number) => {
    const v = (clean(b[key], max) ?? '').replace(/\s+/g, ' ');
    if (v.length < min) throw fieldErr(key, `Please enter ${label}.`);
    return v;
  };
  const who = { name: text('name', 'your full name', 3, 100), organisation: text('organisation', 'your organisation', 2, 150), designation: text('designation', 'your designation', 2, 100),
    purpose: text('purpose', 'why you are verifying this document', 5, 300) };
  const email = String(b.email ?? '').trim().toLowerCase().slice(0, 120), mobile = String(b.mobile ?? '').trim().slice(0, 20);
  if (!isEmail(email) || /[,;<>"]/.test(email)) throw fieldErr('email', 'Please enter a valid email address.');
  const digits = mobile.replace(/\D/g, '').length;
  if (!/^\+?[\d\s()-]+$/.test(mobile) || digits < 10 || digits > 15) throw fieldErr('mobile', 'Please enter a valid mobile number with the country code.');
  if (b.agree !== true) throw fieldErr('agree', 'Please tick that you agree.');
  if ((await DocumentVerification.countDocuments({ email, createdAt: { $gt: new Date(Date.now() - 3600e3) } })) >= PER_EMAIL_HOUR) throw new HttpError(429, 'Too many codes for this email address. Please try again in an hour.');
  const v = await DocumentVerification.create({ doc_code: f.row.doc_code, from_qr: f.fromQr, ...who, email, mobile, ip: req.ip, user_agent: String(req.headers['user-agent'] ?? '').slice(0, 300), drop_at: new Date(Date.now() + 864e5) });
  const otp_id = await issueCode({ accountId: v._id as Types.ObjectId, email, purpose: 'doc_verify', app: 'portal', mail: { subject: 'Your code to verify a La Europa document',
    text: (code) => `Your one-time code to verify the signed document ${f.row.doc_code} is ${code}.\n\nIt is valid for 10 minutes. If you did not ask for this code, ignore this email.` } });
  return { otp_id, masked: maskEmail(email) };
}

export async function confirm(b: Record<string, unknown>) {
  const o = await checkCode(b.otp_id, b.code, 'doc_verify');
  const v = await DocumentVerification.findById(o.accountId);
  const row = v && await SignedDocument.findOne({ doc_code: v.doc_code });
  if (!v || !row) throw bad('Please start again.');
  v.verified_at = new Date(); v.drop_at = undefined;
  if (!v.from_qr) return askCounsellor(v, row);
  const x = await inspect(row);
  const view = x.file_intact ? crypto.randomBytes(32).toString('hex') : null;
  if (view) { v.view_hash = sha(view); v.view_until = new Date(Date.now() + VIEW_MIN * 60e3); }
  await v.save();
  await history(v, row, `Signed document ${v.doc_code} was verified online by ${person(v)}`);
  return result(row, x, view);
}
const person = (v: IDocumentVerification) => `${v.name}, ${v.designation}, ${v.organisation} (${v.email}, ${v.mobile}). Purpose: ${v.purpose}`;
const history = (v: IDocumentVerification, row: Pick<ISignedDocument, 'student_id' | 'lead_id'>, description: string, user_id?: string) =>
  Timeline.create({ student_id: row.student_id, lead_id: row.student_id ? undefined : row.lead_id, type: 'profile', description, user_id, data: { actor_type: user_id ? 'staff' : 'system', verification_id: String(v._id) } });
const result = (row: ISignedDocument, x: Awaited<ReturnType<typeof inspect>>, view: string | null) =>
  ({ doc_code: row.doc_code, document: SIGNED_NAME, ...x, pdf_sha256: row.pdf_sha256, view });

/** A request made with the Document ID: it goes to the student's counsellor (nobody assigned = the admins). */
async function askCounsellor(v: IDocumentVerification, row: ISignedDocument) {
  const su = await PortalAccount.findById(row.student_user_id);
  const c = su && await loadCtx(su);
  // the student may have been a lead when they signed
  v.set({ status: 'Pending', student_id: c?.student?._id ?? row.student_id, lead_id: c?.lead?._id ?? row.lead_id });
  await v.save();
  await history(v, v, `Verification of signed document ${v.doc_code} was requested by ${person(v)}`);
  const title = `Please check a verification request: ${v.doc_code}, from ${v.name}, ${v.organisation}`;
  if (c) await notifyStaff(c, 'approval', title, '/verification-requests'); else await notifyAdmins('approval', title, '/verification-requests');
  return { pending: true, doc_code: v.doc_code, masked: maskEmail(v.email) };
}

/** The caller has already checked that this staff user may see the student. */
export async function approve(v: IDocumentVerification, by: string) {
  const row = await SignedDocument.findOne({ doc_code: v.doc_code });
  if (!row) throw notFound('Document');
  const x = await inspect(row);
  if (x.file_intact === false || x.record_intact === false) throw bad('The stored document or its record no longer matches what was signed, so it cannot be shared. Please tell the Admin.');
  if (!x.file_intact) throw new HttpError(503, 'The stored document could not be read right now. Please try again later.');
  const view = crypto.randomBytes(32).toString('hex'), until = new Date(Date.now() + LINK_DAYS * 864e5);
  const r = await DocumentVerification.updateOne({ _id: v._id, status: 'Pending' }, { status: 'Approved', decided_by: by, decided_at: new Date(), view_hash: sha(view), view_until: until });
  if (!r.modifiedCount) throw bad('This request is already closed');
  // in the fragment, so the key never reaches a server log
  const url = `${env.portalUrl}/legal/verify#view=${view}`;
  const line = `La Europa Education has approved your request to verify the signed document ${v.doc_code}.`, valid = `The link is valid for ${LINK_DAYS} days. It is meant only for you: please do not forward it.`;
  try {
    await sendMail({ to: v.email, subject: `Approved: verification of document ${v.doc_code}`, text: `Dear ${v.name},\n\n${line}\n\nSee the original document: ${url}\n\n${valid}`,
      html: page({ title: 'Your verification request is approved', greeting: `Dear ${esc(v.name)},`, body: `<p>${esc(line)}</p><p>${esc(valid)}</p>`, cta: { url, label: 'See the original document' } }) });
  } catch (e) {
    console.error('verification email failed:', (e as Error).message);
    await DocumentVerification.updateOne({ _id: v._id }, { $set: { status: 'Pending' }, $unset: { decided_by: 1, decided_at: 1, view_hash: 1, view_until: 1 } });
    throw new HttpError(502, 'The email could not be sent, so the request is still pending. Please try again.');
  }
  await history(v, v, `Verification of signed document ${v.doc_code} approved: link sent to ${v.name}, ${v.organisation} (${v.email})`, by);
  return { emailed: mailReady() };
}
export async function reject(v: IDocumentVerification, by: string, reason: string) {
  const r = await DocumentVerification.updateOne({ _id: v._id, status: 'Pending' }, { status: 'Rejected', decided_by: by, decided_at: new Date(), reject_reason: reason });
  if (!r.modifiedCount) throw bad('This request is already closed');
  await history(v, v, `Verification of signed document ${v.doc_code} for ${v.name}, ${v.organisation} rejected: ${reason}`, by);
}

async function byView(view: unknown) {
  const v = typeof view === 'string' && /^[0-9a-f]{64}$/.test(view) ? await DocumentVerification.findOne({ view_hash: sha(view), view_until: { $gt: new Date() } }) : null;
  const row = v && await SignedDocument.findOne({ doc_code: v.doc_code });
  if (!v || !row) throw new HttpError(410, 'This link has expired. Please verify the document again.');
  return { v, row };
}
/** The result page behind the emailed link. */
export async function openLink(view: unknown) {
  const { row } = await byView(view);
  const x = await inspect(row);
  return result(row, x, x.file_intact ? String(view) : null);
}
export async function openDocument(view: unknown) {
  const { v, row } = await byView(view);
  const bytes = await readLocked(row);
  await DocumentVerification.updateOne({ _id: v._id }, { $inc: { opened: 1 } });
  return { bytes, doc_code: row.doc_code };
}
