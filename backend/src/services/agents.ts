import crypto from 'crypto';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';
import Agent, { AgentMessage, type AgentFile, type IAgent, type IAgentCommission, type IAgentMessage, type ICommissionRate, type Rate } from '../models/Agent';
import Student from '../models/Student';
import Lead from '../models/Lead';
import User from '../models/User';
import { Application } from '../models/Work';
import { ApplicationRequest, REQUEST_OPEN } from '../models/Portal';
import { AuditLog } from '../models/Audit';
import { nextCode } from '../models/Timeline';
import { signedFileUrl, uploadBuffer, type MediaResourceType } from '../config/cloudinary';
import { env } from '../config/env';
import { HttpError, bad, clean, decrypt, encrypt, fieldErr, fullName, isEmail, normPhone, num, oid, timeline } from './crm';
import { ALLOWED, checkFile } from './files';
import { agentMail, plainCode } from './agentNotify';
import type { AgentRequest } from '../middleware/agent';
import { managerFor } from './students';

/** What the agent portal (routes/agent.ts) and the CRM's Agents screens (routes/agentStaff.ts) share. */

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const INVITE_DAYS = 7;

type Body = Record<string, unknown>;
/** The details an agent gives: company, mobile, registration number, address, authorised signatory and designation. `full` = all of them are needed. */
export function readDetails(b: Body, full: boolean) {
  const d = { company_name: clean(b.company_name, 150), country_code: /^\+\d{1,4}$/.test(String(b.country_code ?? '')) ? String(b.country_code) : '+91', phone: clean(String(b.phone ?? '').replace(/[^\d ]/g, ''), 20),
    registration_no: clean(b.registration_no, 80), address: clean(b.address, 400), signatory_name: clean(b.signatory_name, 100), designation: clean(b.designation, 80) };
  const errors: Record<string, string> = {};
  if (!d.company_name) errors.company_name = 'Company name is required';
  if (!d.signatory_name || d.signatory_name.replace(/[^\p{L}]/gu, '').length < 3) errors.signatory_name = 'Full name is required';
  if (!d.phone || d.phone.replace(/\D/g, '').length < 7) errors.phone = 'A valid mobile number is required';
  if (full && !d.registration_no) errors.registration_no = 'Company registration number is required';
  if (full && !d.address) errors.address = 'Address is required';
  if (full && !d.designation) errors.designation = 'Designation is required';
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields', { errors });
  return d;
}
export const readEmail = (v: unknown) => { const e = String(v ?? '').trim().toLowerCase().slice(0, 120); if (!isEmail(e)) throw fieldErr('email', 'A valid email is required'); return e; };

export const byInvite = (token: unknown) => Agent.findOne({ inviteTokenHash: sha(String(token)), status: 'Invited' });
/** Approve (or resend): the registration link goes to the agent's email and works once, for seven days. */
export async function issueInvite(a: IAgent) {
  if (!env.agentUrl) throw bad('The address of the agent portal is not set on the server (LIVE_CLIENT_AGENT_URL), so the link cannot be sent.');
  const token = crypto.randomBytes(32).toString('base64url');
  a.agent_code ??= await nextCode('AG');
  a.set({ status: 'Invited', inviteTokenHash: sha(token), inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 864e5), inviteSentAt: new Date() });
  await a.save();
  await agentMail({ to: String(a.email), subject: 'Your Vernyr agent registration link', title: 'Your request is approved', greeting: a.signatory_name || a.company_name,
    lines: [`Your request to become a Vernyr agent for ${a.company_name} is approved.`, 'Please open the link below to complete your registration and choose a password. After that you log in with your email address and password.'],
    cta: { path: `/invite/${token}`, label: 'Complete registration' }, after: [`The link works once and is valid for ${INVITE_DAYS} days.`] });
  return `${env.agentUrl}/invite/${token}`;
}

/** A new counsellor takes over the agent, all of the agent's students and their applications. */
export async function setCounsellor(a: IAgent, to: Types.ObjectId, by: { id: string; reason: string }) {
  const u = await User.findOne({ _id: to, isActive: true }).select('name').lean();
  if (!u) throw fieldErr('counsellor_id', 'Select an active counsellor');
  const from = a.counsellor_id;
  a.counsellor_id = to; await a.save();
  if (String(from ?? '') === String(to)) return 0;
  const students = await Student.find({ agent_id: a._id, is_deleted: false, primary_counsellor_id: { $ne: to } }).select('primary_counsellor_id manager_id');
  for (const s of students) {
    await Student.updateOne({ _id: s._id }, { primary_counsellor_id: to, ...(s.manager_id ? {} : { manager_id: await managerFor(to) }), $push: { assignment_history: { role_type: 'primary', from_user_id: s.primary_counsellor_id, to_user_id: to, reason: by.reason, changed_by: by.id } } });
    await Application.updateMany({ student_id: s._id, is_deleted: false }, { handled_by: to });
    await timeline({ student_id: s._id, type: 'profile', description: `Counsellor changed to ${u.name} (${by.reason})`, user_id: by.id });
  }
  return students.length;
}

/** The same person already on file, as a student or an open lead. */
export async function findDuplicate(phone?: string, email?: string) {
  const or = [...(phone ? [{ phone_normalised: normPhone(phone) }] : []), ...(email ? [{ email }] : [])];
  if (!or.length) return null;
  const s = await Student.findOne({ is_deleted: false, $or: or });
  if (s) return { kind: 'student' as const, id: String(s._id), code: s.student_code, agent_id: s.agent_id };
  const l = await Lead.findOne({ is_deleted: false, merged_into: null, status: { $ne: 'Converted' }, $or: or });
  return l ? { kind: 'lead' as const, id: String(l._id), code: l.lead_code, agent_id: undefined } : null;
}

export const agentAudit = (req: Request, a: IAgent, action: string, type: string, id: unknown, label: string) =>
  AuditLog.create({ user_id: a._id, action, entity_type: type, entity_id: id ? String(id) : undefined, entity_label: label + ((req as Partial<AgentRequest>).staff ? ` (by ${(req as Partial<AgentRequest>).staff!.name}, agent staff)` : ''), ip: req.ip, user_agent: String(req.headers['user-agent'] ?? '').slice(0, 200), actor_type: 'agent' }).catch(() => {});

// ---------- bank account for the commission ----------
const BANK_FIELDS = ['country', 'account_name', 'bank_name', 'branch', 'account_no', 'ifsc', 'account_type', 'swift'] as const;
export type Bank = Partial<Record<(typeof BANK_FIELDS)[number], string>>;
export function readBank(b: Body): Bank {
  const code = (v: unknown) => String(v ?? '').replace(/[\s-]/g, '').toUpperCase().slice(0, 40) || undefined;
  const india = b.country !== 'Other';
  const d: Bank = { country: india ? 'India' : 'Other', account_name: clean(b.account_name, 120), bank_name: clean(b.bank_name, 120), branch: clean(b.branch, 150), account_no: code(b.account_no), swift: code(b.swift),
    ...(india ? { ifsc: code(b.ifsc), account_type: b.account_type === 'Savings' ? 'Savings' : 'Current' } : {}) };
  const errors: Record<string, string> = {};
  if (!d.account_name) errors.account_name = 'Enter the name on the account';
  if (!d.bank_name) errors.bank_name = 'Enter the name of the bank';
  if (!(india ? /^\d{6,18}$/ : /^[A-Z0-9]{5,34}$/).test(d.account_no ?? '')) errors.account_no = 'Enter a valid account number';
  else if (code(b.account_no_again) !== d.account_no) errors.account_no_again = 'The account numbers are not the same';
  if (india && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(d.ifsc ?? '')) errors.ifsc = 'Enter a valid IFSC, for example HDFC0001234';
  if ((d.swift || !india) && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(d.swift ?? '')) errors.swift = 'Enter a valid SWIFT / BIC code';
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields', { errors });
  return d;
}
export const sealBank = (d: Bank, changed: boolean) => ({ data: encrypt(JSON.stringify(d)), last4: d.account_no!.slice(-4), updated_at: new Date(), changed });
export function openBank(a: IAgent): Bank | null {
  if (!a.bank) return null;
  const s = decrypt(a.bank.data);
  if (!s) throw new HttpError(410, 'The bank details cannot be read any more. Please ask the agent to enter them again.');
  return JSON.parse(s) as Bank;
}
/** What may be shown without the full number. */
export const bankInfo = (a: IAgent) => (a.bank ? { last4: a.bank.last4, updated_at: a.bank.updated_at, changed: a.bank.changed } : null);

// ---------- commission ----------
export function readRate(v: unknown, field: string): Rate | null {
  const r = (v ?? {}) as Body;
  const value = num(r.value);
  if (value === undefined) return null;
  const kind = r.kind === 'fixed' ? 'fixed' : 'percent';
  if (value < 0 || (kind === 'percent' && value > 100)) throw fieldErr(field, kind === 'percent' ? 'A percentage is between 0 and 100' : 'The amount cannot be negative');
  return { kind, value, ...(kind === 'fixed' ? { currency: /^[A-Z]{3}$/.test(String(r.currency)) ? String(r.currency) : 'EUR' } : {}) };
}
export const rateOut = (r: ICommissionRate) => ({ id: String(r._id), university: r.university, country: r.country, bachelor: r.bachelor ?? null, master: r.master ?? null, note: r.note ?? null, updated_at: r.updatedAt });
export async function commissionOut(rows: IAgentCommission[]) {
  const st = await Student.find({ _id: { $in: rows.map((r) => r.student_id).filter(Boolean) } }).select('first_name middle_name last_name student_code').lean();
  return rows.map((r) => { const s = st.find((x) => String(x._id) === String(r.student_id));
    return { id: String(r._id), title: r.title, student_id: r.student_id ? String(r.student_id) : null, student: s ? fullName(s) : null, student_code: s?.student_code ?? null, university: r.university ?? null, amount: r.amount, currency: r.currency,
      status: r.status, date: r.date ?? null, note: r.note ?? null, file_name: r.file?.name ?? null, created_at: r.createdAt }; });
}
/** Totals per currency and status: amounts of different currencies are never added together. */
export function totals(rows: Pick<IAgentCommission, 'currency' | 'status' | 'amount'>[]) {
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) { const c = (out[r.currency] ??= { Pending: 0, Approved: 0, Paid: 0 }); c[r.status] = Math.round((c[r.status] + r.amount) * 100) / 100; }
  return Object.entries(out).map(([currency, v]) => ({ currency, pending: v.Pending, approved: v.Approved, paid: v.Paid }));
}

// ---------- chat ----------
type Side = 'agent' | 'staff';
const other = (viewer: Side): Side => (viewer === 'agent' ? 'staff' : 'agent');
const thread = (agentId: unknown, studentId: unknown) => ({ agent_id: agentId, student_id: studentId ?? null });
export const appCode = (q: { application_code?: string; request_code: string }) => q.application_code ?? q.request_code;

/** Every application of a student with its App ID: at a university, and those still with the counsellor. */
export async function chatApps(studentId: unknown, N: { name: (id: unknown) => string }) {
  const [apps, reqs] = await Promise.all([Application.find({ student_id: studentId, is_deleted: false }).sort({ createdAt: -1 }).lean(),
    ApplicationRequest.find({ student_id: studentId, is_deleted: false, status: { $ne: 'Accepted' } }).sort({ createdAt: -1 }).lean()]);
  return [...reqs.map((q) => ({ id: String(q._id), code: appCode(q), university: N.name(q.university_id), course: q.course_name || N.name(q.course_id), application_id: null, open: REQUEST_OPEN.includes(q.status) })),
    ...apps.map((x) => ({ id: String(x._id), code: x.application_code, university: N.name(x.university_id), course: x.course_name_text || N.name(x.course_id), application_id: String(x._id), open: !['rejected', 'withdrawn', 'offer_declined'].includes(x.stage) }))];
}
export async function chatSend(a: IAgent, from: { sender: Side; userId?: string; name: string }, b: Body, files: Express.Multer.File[]) {
  const body = clean(String(b.body ?? '').replace(/<[^>]*>/g, ''), 2000);
  if (!body && !files.length) throw bad('Write a message or attach a file');
  if (files.length > 5) throw bad('Maximum 5 attachments per message');
  const student_id = b.student_id ? oid(b.student_id) : undefined;
  if (b.student_id && !(student_id && (await Student.exists({ _id: student_id, agent_id: a._id, is_deleted: false })))) throw fieldErr('student_id', 'Choose one of the agent\'s students');
  let application_code: string | undefined;
  if (b.app_id) {
    const w = { _id: oid(b.app_id), student_id, is_deleted: false };
    const app = w._id && student_id ? await Application.findOne(w).select('application_code').lean() : null;
    const q = app || !w._id || !student_id ? null : await ApplicationRequest.findOne(w).select('application_code request_code').lean();
    application_code = app?.application_code ?? (q ? appCode(q) : undefined);
    if (!application_code) throw fieldErr('app_id', 'Choose an application of this student');
  }
  const checked = files.map((f) => ({ f, ...checkFile(f, ALLOWED, 10) }));
  const attachments = [];
  for (const { f, mime } of checked) { const up = await uploadBuffer(f, `agents/${a._id}/chat`); attachments.push({ url: up.url, public_id: up.publicId, resource_type: up.resourceType, name: f.originalname.slice(0, 150), mime, size: f.size }); }
  return AgentMessage.create({ agent_id: a._id, sender: from.sender, sender_user_id: from.userId, sender_name: from.name, body, student_id, application_code, attachments, sent_at: new Date() } as Partial<IAgentMessage>);
}
/** One row per student, and the general thread first: last message and what is unread. */
export async function chatThreads(agentId: unknown, viewer: Side, students: { _id: unknown; student_code?: string }[], general = true) {
  const rows = await AgentMessage.find({ agent_id: agentId }).sort({ sent_at: -1 }).limit(5000).select('student_id body sender sent_at read_at').lean();
  const by = new Map<string, typeof rows>();
  for (const m of rows) { const k = String(m.student_id ?? ''); if (!by.has(k)) by.set(k, []); by.get(k)!.push(m); }
  const row = (id: string, name: string, code: string | null) => {
    const l = by.get(id) ?? [];
    return { student_id: id || null, name, code, last: l[0] ? (l[0].body || 'File').slice(0, 80) : null, last_mine: l[0]?.sender === viewer, last_at: l[0]?.sent_at ?? null, unread: l.filter((m) => m.sender !== viewer && !m.read_at).length };
  };
  const list = students.map((s) => row(String(s._id), fullName(s as never), s.student_code ?? null)).sort((x, y) => Number(y.last_at ?? 0) - Number(x.last_at ?? 0) || x.name.localeCompare(y.name));
  return general ? [row('', 'General', null), ...list] : list;
}
export async function chatList(agentId: unknown, viewer: Side, studentId: unknown, before?: unknown) {
  const at = typeof before === 'string' && !isNaN(Date.parse(before)) ? { sent_at: { $lt: new Date(before) } } : {};
  const rows = (await AgentMessage.find({ ...thread(agentId, studentId), ...at }).sort({ sent_at: -1 }).limit(80).lean()).reverse();
  return rows.map((m) => ({ id: String(m._id), mine: m.sender === viewer, sender_name: m.sender_name, body: m.body ?? null, sent_at: m.sent_at, read_at: m.read_at ?? null, app_code: m.application_code ?? null,
    attachments: m.attachments.map((x) => ({ id: String(x._id), name: x.name, mime: x.mime, size: x.size })) }));
}
export const chatRead = (agentId: unknown, viewer: Side, studentId: unknown) => AgentMessage.updateMany({ ...thread(agentId, studentId), sender: other(viewer), read_at: null }, { read_at: new Date() });
/** Unread in one thread, or in all threads of the agent. */
export const chatUnread = (agentId: unknown, viewer: Side, studentId?: unknown) => AgentMessage.countDocuments({ ...(studentId === undefined ? { agent_id: agentId } : thread(agentId, studentId)), sender: other(viewer), read_at: null });
export async function chatFile(aid: unknown): Promise<{ agentId: string; studentId: string | null; file: AgentFile } | null> {
  const id = oid(aid);
  const m = id ? await AgentMessage.findOne({ 'attachments._id': id }).lean() : null;
  const file = m?.attachments.find((x) => String(x._id) === String(id));
  return m && file ? { agentId: String(m.agent_id), studentId: m.student_id ? String(m.student_id) : null, file } : null;
}

/** Sends a stored file from this server, so an agent never sees a storage address. */
export async function streamFile(res: Response, f: { url?: string; public_id?: string; resource_type?: string }, name: string, mime?: string) {
  const url = f.url ? signedFileUrl(f.url, f.public_id, f.resource_type as MediaResourceType) : null;
  const r = url ? await fetch(url).catch(() => null) : null;
  if (!r?.ok) throw new HttpError(410, 'This file is missing from storage. Please contact Vernyr.');
  res.setHeader('Content-Type', mime || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `inline; filename="${plainCode(name).replace(/[^\w .()-]/g, '_')}"`);
  res.send(Buffer.from(await r.arrayBuffer()));
}
