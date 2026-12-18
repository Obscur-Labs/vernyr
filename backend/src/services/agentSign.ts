import crypto from 'crypto';
import type { Types } from 'mongoose';
import QRCode from 'qrcode';
import { rgb } from 'pdf-lib';
import Agent, { AgentSignedDocument, type IAgent, type IAgentSignedDocument } from '../models/Agent';
import { ConsentDocument } from '../models/Privacy';
import { nextCode } from '../models/Timeline';
import { env } from '../config/env';
import { uploadBuffer, signedFileUrl } from '../config/cloudinary';
import { HttpError, bad, fieldErr, clean, fmtDateTime, hmac } from './crm';
import { issueCode, checkCode, maskEmail } from './authCodes';
import { current, hash, seedDocs, signText } from './consent';
import { toHtml } from './legalMd';
import * as PDF from './legalPdf';
import { agent as deviceOf, drawAuditTrail, type AuditEvent } from './auditTrailPdf';
import { plainCode } from './agentNotify';

/** Signing the Agent Declaration & Consent, which accepts the public Agent Constitution: typed name of the authorised person + an email code, one locked PDF
 *  (the student flow of services/signing.ts). Signed once, and again only when a new version is published (Constitution, Clause 17.1). */

export const DOC_NAME = 'Agent Declaration & Consent';
export const BOOK_NAME = 'Agent Constitution (Agent Partner Agreement)';
export const MIN_READ_SEC = 30;
// shown above the signature in agent/src/le/Gate.tsx and quoted in the audit trail: keep both the same
const STATEMENT = 'By typing my full name below and entering the one-time password (OTP) sent to the registered email address of the Agent, I sign this Agent Declaration & Consent electronically for the Agent named in it and accept the Agent Constitution in full. I am authorised to sign for the Agent.';
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const ist = (d: Date | string) => `${fmtDateTime(d)} IST`;
export type Seen = { at: Date; ip: string | null; user_agent: string | null };
export const verifyKey = (code: string) => hmac(`agent-verify|${code}`).slice(0, 20);
const verifyUrl = (code: string) => `${env.agentUrl}/verify?id=${code}`;

export const details = (a: IAgent) => ({ company: a.company_name, registration: a.registration_no ?? '', address: a.address ?? '', email: a.email ?? '', phone: `${a.country_code} ${a.phone ?? ''}`.trim(), signatory: a.signatory_name ?? '', designation: a.designation ?? '', code: plainCode(a.agent_code) });
export type Details = ReturnType<typeof details>;
// the rows of the table at the top of the Declaration, which the Portal fills in
const ROWS: Record<string, keyof Details> = { 'Company name': 'company', 'Registration number / GSTIN': 'registration', 'Company email address': 'email', 'Phone number': 'phone', "Authorised person's name": 'signatory', Designation: 'designation' };
const texts = async () => {
  const [d, k] = await Promise.all([current('agent_consent'), current('agent_agreement')]);
  if (!d || !k) throw new HttpError(503, 'The document is not available. Please try again later.');
  return { d, k };
};
/** The exact text this agent signs: the Declaration with the agent's own details, and one fingerprint over it, the Constitution it accepts and the details. */
export async function pack(a: IAgent) {
  const { d, k } = await texts();
  const v = details(a);
  const body = signText(d.body).replace(/^\|[ \t]*\*\*(.+?)\*\*[ \t]*\|[ \t]*\|[ \t]*$/gm, (row, label: string) => (ROWS[label] ? `| **${label}** | ${(v[ROWS[label]] || '-').replace(/[|*\n]/g, ' ')} |` : row));
  return { version: d.version, title: d.title, body, body_hash: d.body_hash, constitution: k, details: v, hash: hash(`${d.body_hash}|${k.body_hash}|${JSON.stringify(v)}`) };
}
export async function publicPack(a: IAgent) {
  const p = await pack(a);
  const { html } = toHtml(p.body, { idPrefix: 'a-' });
  return { version: p.version, title: p.title, hash: p.hash, html, statement: STATEMENT, details: p.details, constitution_version: p.constitution.version, email_masked: maskEmail(String(a.email)) };
}
const base = (v: unknown) => String(v ?? '').split(' ')[0]; // "1.1 (rev. 2)" corrects the text of 1.1 and needs no new signature
/** What this agent must still sign: null when the current versions are signed. `by` = the last day for a new version. */
export async function due(a: IAgent) {
  await seedDocs();
  const docs = await ConsentDocument.find({ doc_type: { $in: ['agent_consent', 'agent_agreement'] }, is_current: true }).select('doc_type version published_at').lean(); // asked with every /me: without the long texts
  const d = docs.find((x) => x.doc_type === 'agent_consent'), k = docs.find((x) => x.doc_type === 'agent_agreement');
  if (!d || !k) throw new HttpError(503, 'The document is not available. Please try again later.');
  const s = await AgentSignedDocument.findOne({ agent_id: a._id }).sort({ signed_at: -1 }).select('version data.constitution_version').lean();
  if (s && base(s.version) === base(d.version) && base((s.data as Partial<Rec>)?.constitution_version) === base(k.version)) return null;
  const from = Math.max(+(d.published_at ?? 0), +(k.published_at ?? 0)) || Date.now();
  return { again: !!s, version: d.version, constitution_version: k.version, by: new Date(from + 30 * 864e5) };
}
const complete = (a: IAgent) => { for (const [k, v] of Object.entries(details(a))) if (k !== 'code' && !v) throw bad('Please complete the details of your company first.', { code: 'details' }); };

export async function sendCode(a: IAgent, ip?: string) {
  complete(a);
  const p = await pack(a);
  const otp_id = await issueCode({ accountId: a._id as Types.ObjectId, email: String(a.email), purpose: 'agent_sign', app: 'agent', payload: { hash: p.hash, ip }, mail: { subject: `Your code to sign the ${DOC_NAME}`,
    text: (c) => `Your one-time code to sign the ${DOC_NAME}, version ${p.version}, electronically is ${c}.\nWith it you accept the ${BOOK_NAME}, version ${p.constitution.version}.\n\nIt is valid for 10 minutes. Entering this code together with the typed full name is your electronic signature.\nIf you did not ask for this code, ignore this email and tell Vernyr.` } });
  return { otp_id, masked: maskEmail(String(a.email)) };
}

type Rec = { doc_code: string; agent_id: string; version: string; body_hash: string; constitution_version: string; constitution_hash: string; content_hash: string; typed_name: string; details: Details; otp_destination: string; otp_sent_at: Date; otp_ip: string | null; ip: string | null; user_agent: string | null;
  timezone: string | null; locale: string | null; reading_sec: number; signed_at: Date; opened: Seen | null };
const sealOf = (r: Rec & { pdf_sha256: string }) => hmac(['agent-v1', r.doc_code, r.agent_id, r.content_hash, r.typed_name, JSON.stringify(r.details), r.otp_destination, r.ip ?? '', r.pdf_sha256, new Date(r.signed_at).toISOString()].join('|'));

export async function sign(req: { ip?: string; headers: Record<string, unknown> }, a: IAgent, b: Record<string, unknown>, readSec: number, opened?: Seen) {
  complete(a);
  if (!(await due(a))) throw bad('You have already signed the current version.', { code: 'signed' });
  const p = await pack(a);
  if (b.document_hash !== p.hash) throw bad('The document or your details changed. Please read it again.', { code: 'stale' });
  if (!b.scrolled_to_end) throw bad('Please read the document to the end before signing.');
  if (readSec < MIN_READ_SEC) throw bad('Please take a moment to read the document before signing.');
  const typed = clean(b.typed_name, 100) ?? '';
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (norm(typed) !== norm(p.details.signatory)) throw fieldErr('typed_name', `Please type the name of the authorised person exactly: ${p.details.signatory}`);
  const o = await checkCode(b.otp_id, String(b.code ?? '').replace(/\s/g, ''), 'agent_sign');
  const pl = (o.payload ?? {}) as { hash?: string; ip?: string };
  if (String(o.accountId) !== String(a._id) || pl.hash !== p.hash) throw bad('This code is not valid for this document. Please ask for a new code.');
  const c = (b.client ?? {}) as Record<string, unknown>;
  const rec: Rec = { doc_code: plainCode(await nextCode('AC')), agent_id: String(a._id), version: p.version, body_hash: p.body_hash, constitution_version: p.constitution.version, constitution_hash: p.constitution.body_hash, content_hash: p.hash, typed_name: typed, details: p.details, otp_destination: String(o.destination), otp_sent_at: o.lastSentAt ?? o.createdAt,
    otp_ip: pl.ip ?? null, ip: req.ip ?? null, user_agent: String(req.headers['user-agent'] ?? '').slice(0, 300) || null, timezone: String(c.timezone ?? '').slice(0, 60) || null, locale: String(c.locale ?? '').slice(0, 20) || null,
    reading_sec: readSec, signed_at: new Date(), opened: opened ?? null };
  const pdf = await buildPdf(rec, p.body);
  const up = await uploadBuffer({ buffer: pdf.bytes, originalname: `${rec.doc_code}.pdf`, mimetype: 'application/pdf', size: pdf.bytes.length } as Express.Multer.File, `agents/${a._id}/signed`);
  const pdf_sha256 = sha(pdf.bytes);
  const row = await AgentSignedDocument.create({ doc_code: rec.doc_code, agent_id: a._id, version: p.version, content_hash: p.hash, typed_name: typed, file_key: up.publicId, pdf_sha256, signed_at: rec.signed_at,
    data: { ...rec, body: p.body, url: up.url, resource_type: up.resourceType, pdf_pages: pdf.pages, seal: sealOf({ ...rec, pdf_sha256 }) } });
  // the first signature activates the account; signed_at stays the Activation Date
  await Agent.updateOne({ _id: a._id, signed_at: null }, { signed_at: rec.signed_at });
  return { row, pdf: pdf.bytes, constitution: p.constitution };
}

function trail(r: Rec) {
  const vernyr = { name: 'Vernyr', contact: ['Agent portal'], role: 'Sender (automatic)' };
  const signer = { name: r.typed_name, contact: [r.otp_destination, r.details.phone], role: r.details.designation || 'Authorised signatory' };
  const ip = (v: string | null): [string, string][] => [['IP', v || '-']];
  const events: AuditEvent[] = [
    ...(r.opened ? [{ ...signer, at: new Date(r.opened.at), details: [ip(r.opened.ip), [['Activity', 'Opened the document']] as [string, string][], deviceOf(r.opened.user_agent)] }] : []),
    { ...vernyr, at: r.otp_sent_at, details: [[['Activity', 'Signing code (OTP) sent by email']], [['Notification', `${r.typed_name} (${r.otp_destination})`]], [['Requested from IP', r.otp_ip || '-']]] },
    { ...signer, at: r.signed_at, details: [ip(r.ip), [['Activity', 'eSigned with typed full name and email OTP']], [['Authentication type', 'One Time Password (email)']], deviceOf(r.user_agent)], consent: STATEMENT,
      box: { title: 'Signature details', rows: [['Typed name', r.typed_name], ['OTP sent to', r.otp_destination], ['OTP verified at (UTC)', r.signed_at.toISOString()], ['Reading time', `${r.reading_sec} s`], ['Read to the end', 'Yes'],
        ['Time zone / language', `${r.timezone ?? '-'} / ${r.locale ?? '-'}`]] } },
    { ...vernyr, at: r.signed_at, details: [[['Activity', 'Completed: signed PDF made and locked']], [['Copy addressed to', `${r.typed_name} (${r.otp_destination})`]]] },
  ];
  return { events, verifyUrl: verifyUrl(r.doc_code), brand: 'Vernyr', documents: [{ name: DOC_NAME, id: r.doc_code, hash: r.content_hash, completed: r.signed_at }],
    facts: [['Agent', r.details.company], ['Agent ID', r.details.code], ['Registration number / GSTIN', r.details.registration], ['Versions accepted', `${DOC_NAME} v${r.version}; ${BOOK_NAME} v${r.constitution_version}`],
      ['Text of the Declaration (SHA-256)', r.body_hash], ['Text of the Constitution (SHA-256)', r.constitution_hash]] as [string, string][] };
}
async function buildPdf(r: Rec, body: string) {
  const w = await PDF.create({ title: `${DOC_NAME} - signed - ${r.doc_code}`, subject: `Signed by ${r.typed_name} on ${ist(r.signed_at)}`, band: `Signed document ${r.doc_code}`, watermark: 'SIGNED AND LOCKED', keywords: [r.doc_code, r.content_hash],
    date: r.signed_at, bottom: 124, brand: 'Vernyr' });
  await PDF.sigFont(w);
  PDF.box(w, [['Document ID', { bold: r.doc_code }], ['Status', 'Signed electronically and locked. This file was made once at signing; any change breaks its fingerprint. It is valid without a physical signature (Information Technology Act 2000, section 10A).'], ['Agent', `${r.details.company} (Agent ID ${r.details.code})`], ['Address', r.details.address],
    ['Signed for the agent by', `${r.typed_name}, ${r.details.designation}`], ['Signed on', `${ist(r.signed_at)} / ${r.signed_at.toISOString()} (UTC)`], ['Document', `${DOC_NAME}, version ${r.version}`], ['Accepted with it', `${BOOK_NAME}, version ${r.constitution_version}, published at ${env.agentUrl}/constitution. SHA-256 ${r.constitution_hash}`],
    ['Check this document', `Scan the QR code at the bottom of any page, or open ${verifyUrl(r.doc_code)}`]], { title: 'Signed record' });
  PDF.markdown(w, body);
  const H = 82;
  w.need(H + 14);
  PDF.signatureCard(w.page, w, { x: PDF.M, y: w.y - H, width: 280, height: H }, { label: `FOR ${r.details.company.toUpperCase().slice(0, 48)}  ·  e-Signed by`, name: r.typed_name, nameSize: 28,
    lines: [ist(r.signed_at), `${r.details.designation}  ·  typed name + email OTP (${maskEmail(r.otp_destination)})`, `IP ${r.ip ?? '-'}`] });
  drawAuditTrail(w, trail(r));
  const all = w.doc.getPages();
  const qr = await w.doc.embedPng(await QRCode.toBuffer(`${verifyUrl(r.doc_code)}&k=${verifyKey(r.doc_code)}`, { errorCorrectionLevel: 'M', margin: 1, width: 480, color: { dark: '#0B1020', light: '#FFFFFF' } }));
  all.forEach((pg, i) => {
    pg.drawImage(qr, { x: PDF.M, y: 46, width: 72, height: 72 });
    ['Scan to verify', 'Check this document', 'on the Vernyr agent portal'].forEach((l, k) => pg.drawText(l, { x: PDF.M + 80, y: 88 - k * 10, size: k ? 7 : 8.5, font: k ? w.font : w.bold, color: k ? PDF.GREY : rgb(0.043, 0.063, 0.125) }));
    PDF.signatureCard(pg, w, { x: PDF.PW - PDF.M - 250, y: 48, width: 250, height: 66 }, { label: 'e-Signed by', name: r.typed_name, nameSize: 20, lines: [`${ist(r.signed_at)}  ·  Email OTP verified`, `IP ${r.ip ?? '-'}  ·  ${r.doc_code}  ·  Page ${i + 1} of ${all.length}`] });
  });
  const doc = PDF.finishDoc(w, `${r.doc_code} | Signed and locked | Fingerprint ${r.content_hash.slice(0, 20)}... | Verify: ${verifyUrl(r.doc_code)}`);
  return { bytes: Buffer.from(await doc.save({ useObjectStreams: true })), pages: doc.getPageCount() };
}

/** The stored file, after checking that neither the file nor its record changed. */
export async function readLocked(row: IAgentSignedDocument) {
  const d = row.data as unknown as Rec & { url?: string; resource_type?: string; seal?: string };
  const url = d.url ? signedFileUrl(d.url, row.file_key, (d.resource_type ?? 'raw') as never) : null;
  const r = url ? await fetch(url).catch(() => null) : null;
  if (!r?.ok) throw new HttpError(410, 'The signed file is missing from storage. Please contact Vernyr.');
  const bytes = Buffer.from(await r.arrayBuffer());
  if (sha(bytes) !== row.pdf_sha256 || sealOf({ ...d, pdf_sha256: row.pdf_sha256 }) !== d.seal) throw new HttpError(409, 'Integrity check failed: the signed document was changed after signing.');
  return bytes;
}
/** The QR code page: who signed and whether it is intact, never the document itself. A Document ID without the QR key tells nothing. */
export async function verify(code: unknown, key: unknown) {
  const id = String(code ?? '').trim().toUpperCase().slice(0, 40), k = String(key ?? '');
  const want = verifyKey(id);
  const ok = /^[0-9a-f]{20}$/.test(k) && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(want));
  const row = ok ? await AgentSignedDocument.findOne({ doc_code: id }) : null;
  if (!row) throw new HttpError(404, 'This document could not be found. Please scan the QR code on the signed document.');
  let intact: boolean | null = null;
  try { await readLocked(row); intact = true; } catch (e) { if (e instanceof HttpError && e.status === 409) intact = false; }
  const d = row.data as unknown as Rec;
  return { doc_code: row.doc_code, document: DOC_NAME, version: row.version, constitution_version: d.constitution_version, company: d.details.company, signer: row.typed_name, signed_on: ist(row.signed_at), intact, fingerprint: row.pdf_sha256 };
}
