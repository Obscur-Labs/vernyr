import crypto from 'crypto';
import type { Types } from 'mongoose';
import QRCode from 'qrcode';
import { rgb } from 'pdf-lib';
import Agent, { AgentSignedDocument, type IAgent, type IAgentSignedDocument } from '../models/Agent';
import { nextCode } from '../models/Timeline';
import { env } from '../config/env';
import { uploadBuffer, signedFileUrl } from '../config/cloudinary';
import { HttpError, bad, fieldErr, clean, fmtDateTime, hmac } from './crm';
import { issueCode, checkCode, maskEmail } from './authCodes';
import { current, hash } from './consent';
import { toHtml } from './legalMd';
import * as PDF from './legalPdf';
import { agent as deviceOf, drawAuditTrail, type AuditEvent } from './auditTrailPdf';
import { plainCode } from './agentNotify';

/** Signing the Agent Constitution, once: typed name of the authorised signatory + an email code, one locked PDF (the student flow of services/signing.ts). */

export const DOC_NAME = 'Agent Constitution (Terms & Conditions)';
export const MIN_READ_SEC = 30;
// shown above the signature in agent/src/le/Gate.tsx and quoted in the audit trail: keep both the same
const STATEMENT = 'By typing my full name below and entering the one-time code sent to the email address of the company, I sign this whole document, the Agent Constitution, electronically for the company named in the Agent Details. I am authorised to sign for it.';
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const ist = (d: Date | string) => `${fmtDateTime(d)} IST`;
export type Seen = { at: Date; ip: string | null; user_agent: string | null };
export const verifyKey = (code: string) => hmac(`agent-verify|${code}`).slice(0, 20);
const verifyUrl = (code: string) => `${env.agentUrl}/verify?id=${code}`;

export const details = (a: IAgent) => ({ company: a.company_name, registration: a.registration_no ?? '', address: a.address ?? '', email: a.email ?? '', phone: `${a.country_code} ${a.phone ?? ''}`.trim(), signatory: a.signatory_name ?? '', code: a.agent_code ?? '' });
export type Details = ReturnType<typeof details>;
/** The exact text this agent signs: the published version with the agent's own details, and one fingerprint over both. */
export async function pack(a: IAgent) {
  const d = await current('agent_agreement');
  if (!d) throw new HttpError(503, 'The document is not available. Please try again later.');
  const v = details(a);
  const body = d.body.replace(/\{agent_(\w+)\}/g, (_m, k: keyof Details) => (v[k] || '-').replace(/[|*\n]/g, ' '));
  return { id: String(d._id), version: d.version, title: d.title, body, details: v, hash: hash(`${d.body_hash}|${JSON.stringify(v)}`) };
}
export async function publicPack(a: IAgent) {
  const p = await pack(a);
  const { html, toc } = toHtml(p.body, { idPrefix: 'a-' });
  return { version: p.version, title: p.title, hash: p.hash, html, toc, statement: STATEMENT, details: p.details, email_masked: maskEmail(String(a.email)) };
}
const complete = (a: IAgent) => { for (const [k, v] of Object.entries(details(a))) if (k !== 'code' && !v) throw bad('Please complete the details of your company first.', { code: 'details' }); };

export async function sendCode(a: IAgent, ip?: string) {
  complete(a);
  const p = await pack(a);
  const otp_id = await issueCode({ accountId: a._id as Types.ObjectId, email: String(a.email), purpose: 'agent_sign', app: 'agent', payload: { hash: p.hash, ip }, mail: { subject: 'Your code to sign the Agent Constitution',
    text: (c) => `Your one-time code to sign the ${DOC_NAME}, version ${p.version}, electronically is ${c}.\n\nIt is valid for 10 minutes. Entering this code together with the typed full name is your electronic signature.\nIf you did not ask for this code, ignore this email and tell Vernyr.` } });
  return { otp_id, masked: maskEmail(String(a.email)) };
}

type Rec = { doc_code: string; agent_id: string; version: string; content_hash: string; typed_name: string; details: Details; otp_destination: string; otp_sent_at: Date; otp_ip: string | null; ip: string | null; user_agent: string | null;
  timezone: string | null; locale: string | null; reading_sec: number; signed_at: Date; opened: Seen | null };
const sealOf = (r: Rec & { pdf_sha256: string }) => hmac(['agent-v1', r.doc_code, r.agent_id, r.content_hash, r.typed_name, JSON.stringify(r.details), r.otp_destination, r.ip ?? '', r.pdf_sha256, new Date(r.signed_at).toISOString()].join('|'));

export async function sign(req: { ip?: string; headers: Record<string, unknown> }, a: IAgent, b: Record<string, unknown>, readSec: number, opened?: Seen) {
  complete(a);
  if (await AgentSignedDocument.exists({ agent_id: a._id })) throw bad('You have already signed the Agent Constitution.', { code: 'signed' });
  const p = await pack(a);
  if (b.document_hash !== p.hash) throw bad('The document or your details changed. Please read it again.', { code: 'stale' });
  if (!b.scrolled_to_end) throw bad('Please read the document to the end before signing.');
  if (readSec < MIN_READ_SEC) throw bad('Please take a moment to read the document before signing.');
  const typed = clean(b.typed_name, 100) ?? '';
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (norm(typed) !== norm(p.details.signatory)) throw fieldErr('typed_name', `Please type the name of the authorised signatory exactly: ${p.details.signatory}`);
  const o = await checkCode(b.otp_id, String(b.code ?? '').replace(/\s/g, ''), 'agent_sign');
  const pl = (o.payload ?? {}) as { hash?: string; ip?: string };
  if (String(o.accountId) !== String(a._id) || pl.hash !== p.hash) throw bad('This code is not valid for this document. Please ask for a new code.');
  const c = (b.client ?? {}) as Record<string, unknown>;
  const rec: Rec = { doc_code: plainCode(await nextCode('AC')), agent_id: String(a._id), version: p.version, content_hash: p.hash, typed_name: typed, details: p.details, otp_destination: String(o.destination), otp_sent_at: o.lastSentAt ?? o.createdAt,
    otp_ip: pl.ip ?? null, ip: req.ip ?? null, user_agent: String(req.headers['user-agent'] ?? '').slice(0, 300) || null, timezone: String(c.timezone ?? '').slice(0, 60) || null, locale: String(c.locale ?? '').slice(0, 20) || null,
    reading_sec: readSec, signed_at: new Date(), opened: opened ?? null };
  const pdf = await buildPdf(rec, p.body);
  const up = await uploadBuffer({ buffer: pdf.bytes, originalname: `${rec.doc_code}.pdf`, mimetype: 'application/pdf', size: pdf.bytes.length } as Express.Multer.File, `agents/${a._id}/signed`);
  const pdf_sha256 = sha(pdf.bytes);
  const row = await AgentSignedDocument.create({ doc_code: rec.doc_code, agent_id: a._id, version: p.version, content_hash: p.hash, typed_name: typed, file_key: up.publicId, pdf_sha256, signed_at: rec.signed_at,
    data: { ...rec, body: p.body, url: up.url, resource_type: up.resourceType, pdf_pages: pdf.pages, seal: sealOf({ ...rec, pdf_sha256 }) } });
  await Agent.updateOne({ _id: a._id }, { signed_at: rec.signed_at });
  return { row, pdf: pdf.bytes, pages: pdf.pages };
}

function trail(r: Rec) {
  const vernyr = { name: 'Vernyr', contact: ['Agent portal'], role: 'Sender (automatic)' };
  const signer = { name: r.typed_name, contact: [r.otp_destination, r.details.phone], role: 'Authorised signatory' };
  const ip = (v: string | null): [string, string][] => [['IP', v || '-']];
  const events: AuditEvent[] = [
    ...(r.opened ? [{ ...signer, at: new Date(r.opened.at), details: [ip(r.opened.ip), [['Activity', 'Opened the document']] as [string, string][], deviceOf(r.opened.user_agent)] }] : []),
    { ...vernyr, at: r.otp_sent_at, details: [[['Activity', 'Signing code (OTP) sent by email']], [['Notification', `${r.typed_name} (${r.otp_destination})`]], [['Requested from IP', r.otp_ip || '-']]] },
    { ...signer, at: r.signed_at, details: [ip(r.ip), [['Activity', 'eSigned with typed full name and email OTP']], [['Authentication type', 'One Time Password (email)']], deviceOf(r.user_agent)], consent: STATEMENT,
      box: { title: 'Signature details', rows: [['Typed name', r.typed_name], ['OTP sent to', r.otp_destination], ['OTP verified at (UTC)', r.signed_at.toISOString()], ['Reading time', `${r.reading_sec} s`], ['Read to the end', 'Yes'],
        ['Time zone / language', `${r.timezone ?? '-'} / ${r.locale ?? '-'}`]] } },
    { ...vernyr, at: r.signed_at, details: [[['Activity', 'Completed: signed PDF made and locked']], [['Copy addressed to', `${r.typed_name} (${r.otp_destination})`]]] },
  ];
  return { events, verifyUrl: verifyUrl(r.doc_code), brand: 'Vernyr', document: { name: DOC_NAME, id: r.doc_code, hash: r.content_hash, completed: r.signed_at },
    facts: [['Agent', `${r.details.company} (${r.details.code})`], ['Company registration number', r.details.registration], ['Document version', r.version]] as [string, string][] };
}
async function buildPdf(r: Rec, body: string) {
  const w = await PDF.create({ title: `${DOC_NAME} - signed - ${r.doc_code}`, subject: `Signed by ${r.typed_name} on ${ist(r.signed_at)}`, band: `Signed document ${r.doc_code}`, watermark: 'SIGNED AND LOCKED', keywords: [r.doc_code, r.content_hash],
    date: r.signed_at, bottom: 124, brand: 'Vernyr' });
  await PDF.sigFont(w);
  PDF.box(w, [['Document ID', { bold: r.doc_code }], ['Status', 'Signed electronically and locked. This file was made once at signing and cannot be changed. Any change breaks its fingerprint.'], ['Agent', `${r.details.company} (${r.details.code})`],
    ['Signed for the agent by', `${r.typed_name}, authorised signatory`], ['Signed on', `${ist(r.signed_at)} / ${r.signed_at.toISOString()} (UTC)`], ['Document', `${DOC_NAME}, version ${r.version}`],
    ['Check this document', `Scan the QR code at the bottom of any page, or open ${verifyUrl(r.doc_code)}`]], { title: 'Signed record' });
  PDF.markdown(w, body);
  const H = 100;
  w.need(H + 14);
  PDF.signatureCard(w.page, w, { x: PDF.M, y: w.y - H, width: 280, height: H }, { label: `FOR ${r.details.company.toUpperCase().slice(0, 48)}  ·  e-Signed by`, name: r.typed_name, nameSize: 28,
    lines: [ist(r.signed_at), `Authorised signatory  ·  typed name + email OTP (${maskEmail(r.otp_destination)})`, `IP ${r.ip ?? '-'}`] });
  w.y -= H + 14;
  PDF.rich(w, 'This record is created electronically and is valid without a physical signature (Information Technology Act 2000, section 10A). A copy is emailed to the agent and can be downloaded at any time from the agent portal.', { size: 8.4, color: rgb(0.35, 0.39, 0.47) });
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
  const ok = k.length === want.length && crypto.timingSafeEqual(Buffer.from(k.padEnd(20).slice(0, 20)), Buffer.from(want));
  const row = ok ? await AgentSignedDocument.findOne({ doc_code: id }) : null;
  if (!row) throw new HttpError(404, 'This document could not be found. Please scan the QR code on the signed document.');
  let intact: boolean | null = null;
  try { await readLocked(row); intact = true; } catch (e) { if (e instanceof HttpError && e.status === 409) intact = false; }
  const d = row.data as unknown as Rec;
  return { doc_code: row.doc_code, document: DOC_NAME, version: row.version, company: d.details.company, signer: row.typed_name, signed_on: ist(row.signed_at), intact, fingerprint: row.pdf_sha256 };
}
