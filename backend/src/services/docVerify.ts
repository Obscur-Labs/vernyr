import crypto from 'crypto';
import type { Request } from 'express';
import type { Types } from 'mongoose';
import { SignedDocument, DocumentVerification } from '../models/Privacy';
import { Timeline } from '../models/Timeline';
import { HttpError, bad, clean, fieldErr, isEmail, notFound } from './crm';
import { issueCode, checkCode, maskEmail } from './authCodes';
import { SIGNED_NAME } from './consent';
import { inspect, readLocked, verifyKey } from './signing';

/** Public check of a signed document: scan the QR code, say who you are, confirm a code sent to your email, then see the original.
 *  Only the QR code carries the key that opens the document. A typed Document ID (older PDFs) gives the result with initials only. */

const VIEW_MIN = 30, PER_EMAIL_HOUR = 5;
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
  const x = await inspect(row);
  const view = v.from_qr && x.file_intact ? crypto.randomBytes(32).toString('hex') : null;
  v.verified_at = new Date(); v.drop_at = undefined;
  if (view) { v.view_hash = sha(view); v.view_until = new Date(Date.now() + VIEW_MIN * 60e3); }
  await v.save();
  await Timeline.create({ student_id: row.student_id, lead_id: row.student_id ? undefined : row.lead_id, type: 'profile', data: { actor_type: 'system', verification_id: String(v._id) },
    description: `Signed document ${v.doc_code} was verified online by ${v.name}, ${v.designation}, ${v.organisation} (${v.email}, ${v.mobile}). Purpose: ${v.purpose}` });
  return { doc_code: row.doc_code, document: SIGNED_NAME, version: x.version, signed_ist: x.signed_ist, signer: v.from_qr ? row.typed_name : x.initials, from_qr: v.from_qr,
    file_intact: x.file_intact, record_intact: x.record_intact, pdf_sha256: row.pdf_sha256, view, view_minutes: VIEW_MIN };
}

export async function openDocument(view: unknown) {
  const v = typeof view === 'string' && /^[0-9a-f]{64}$/.test(view) ? await DocumentVerification.findOne({ view_hash: sha(view), view_until: { $gt: new Date() } }) : null;
  const row = v && await SignedDocument.findOne({ doc_code: v.doc_code });
  if (!v || !row) throw new HttpError(410, 'This view has expired. Please scan the QR code again.');
  const bytes = await readLocked(row);
  await DocumentVerification.updateOne({ _id: v._id }, { $inc: { opened: 1 } });
  return { bytes, doc_code: row.doc_code };
}
