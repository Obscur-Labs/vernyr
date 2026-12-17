import QRCode from 'qrcode';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Types } from 'mongoose';
import { agentSigned, agentToken, type AgentRequest } from '../middleware/agent';
import { upload, requireCloudinary } from '../middleware/upload';
import Agent, { AgentCommission, AgentConsent, AgentMessage, AgentSignedDocument, AgentStaff, CommissionRate, MAX_STAFF, STAFF_RIGHTS, type IAgent, type IAgentStaff, type StaffRight } from '../models/Agent';
import Student from '../models/Student';
import User from '../models/User';
import Course from '../models/Course';
import University from '../models/University';
import Notification from '../models/Notification';
import { Country, Intake, MasterItem } from '../models/Master';
import { Application, Shortlist, StudentDocument, type IStudentDocument } from '../models/Work';
import { ApplicationRequest, REQUEST_OPEN, type IApplicationRequest } from '../models/Portal';
import { nextCode } from '../models/Timeline';
import { getSetting } from '../models/Audit';
import { HttpError, bad, clean, escRx, fieldErr, fmtDateTime, fullName, handle, hmac, isEmail, istDate, normPhone, notFound, oid, timeline } from '../services/crm';
import { CodeError } from '../services/authCodes';
import { ctxForStudent, journey, type Ctx } from '../services/portalCtx';
import { addVersion, checkFile, docFor, mergeToPdf, ALLOWED } from '../services/files';
import { closeSystemTask, createTask, notify, notifyAdmins } from '../services/tasks';
import * as CAT from '../services/catalogue';
import * as CONSENT from '../services/consent';
import * as INFO from '../services/infoForm';
import * as SIGN from '../services/agentSign';
import { fmtDate } from '../services/invoicePdf';
import { documentPdf } from '../services/legalPdf';
import * as A from '../services/agents';
import { courseDetail, searchCourses, searchFilters } from '../services/courseSearch';
import { agentMail, agentText } from '../services/agentNotify';
import * as INV from '../services/agentInvoices';
import { AgentInvoice } from '../models/Invoice';
import { uploadBuffer } from '../config/cloudinary';
import { readProof, sendPdf } from './invoices';
import { send as sendMailWithFile } from '../services/mailer';
import { NO_UPLOAD, appOut, docReason, hit, typeInfo } from './portal';
import { checkPassword } from './agentAuth';
import { loginId } from '../services/loginGuard';
import { managerFor } from '../services/students';
import { checklistFor, workNames, CLOSED, type Names } from './work';

/** The agent portal API. Every student is loaded by `agent_id`, so another agent's or Vernyr's own student answers 404. */
const router = Router();
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;

// White label: no answer may carry the company's name, its `LE-` code prefix or a storage address.
const HIDE = new Set(['view_url', 'download_url', 'file_url']);
const neutral = (body: unknown) => JSON.parse(JSON.stringify(body), (k, v) => (HIDE.has(k) ? undefined : typeof v === 'string' && !/^https?:/.test(v) ? agentText(v) : v));
router.use((_req, res, next) => { const json = res.json.bind(res); res.json = (b: unknown) => json(b === undefined || res.locals.legal ? b : neutral(b)); next(); }); // `legal`: a legal text is shown word for word

const h = (fn: (req: AgentRequest, res: Response) => Promise<unknown>) => handle(async (req, res) => {
  try { await fn(req as AgentRequest, res); } catch (e) { if (e instanceof CodeError) throw new HttpError(e.status, e.message, { errors: { code: e.message } }); throw e; }
});
const own = <T>(row: T): NonNullable<T> => { if (!row) throw notFound('Record'); return row as NonNullable<T>; };
const mine = (req: AgentRequest) => ({ agent_id: req.agent._id, is_deleted: false });
const loadStudent = async (req: AgentRequest, id: unknown = req.params.id) => own(await Student.findOne({ _id: oid(id), ...mine(req) }));
const writable = (s: { status?: string }) => { if (['Dropped', 'Archived'].includes(String(s.status))) throw bad('This student file is closed. Please contact your counsellor.'); };
async function tell(a: IAgent, type: string, title: string, link: string, to: unknown = a.counsellor_id) { if (to) await notify(to, type, title, link); else await notifyAdmins(type, title, link); }
const studentName = (s: Any) => fullName(s as { first_name?: string });

// ---------- me ----------
/** Which right opens a notification. Commission, bank, agreement and the general chat have none: they are only the agent's. */
const newsRight = (link = ''): StaffRight | null => (link.startsWith('/invoices') ? 'invoices' : link.startsWith('/chat?student=') && !link.includes('student=general') ? 'chat'
  : link.startsWith('/students/') ? (link.includes('tab=documents') ? 'documents' : link.includes('tab=applications') ? 'applications' : 'students') : link.startsWith('/applications') ? 'applications' : null);
async function newsOf(a: IAgent, p?: IAgentStaff) {
  const rows = await Notification.find({ userId: a._id }).sort({ createdAt: -1 }).limit(p ? 300 : 60).lean();
  if (!p) return rows;
  const seen = p.newsSeenAt ?? p.createdAt;
  return rows.filter((n) => { const r = newsRight(n.link); return r && p.rights.includes(r); }).slice(0, 60).map((n) => ({ ...n, read: n.createdAt <= seen }));
}
const studentChats = { student_id: { $ne: null }, sender: 'staff', read_at: null };
async function staffOut(a: IAgent, p: IAgentStaff) {
  const may = (r: StaffRight) => p.rights.includes(r);
  const [c, chat, invoices, news] = await Promise.all([a.counsellor_id ? User.findById(a.counsellor_id).select('name').lean() : null, may('chat') ? AgentMessage.countDocuments({ agent_id: a._id, ...studentChats }) : 0,
    may('invoices') ? AgentInvoice.countDocuments({ agent_id: a._id, is_deleted: false, status: 'Unpaid' }) : 0, newsOf(a, p)]);
  return { id: String(p._id), staff: true, rights: p.rights, code: a.agent_code, name: p.name, company: a.company_name, email: p.email, country_code: p.country_code, phone: p.phone, signed: !!a.signed_at, signed_at: null, new_version: null, details: null, bank: false,
    counsellor: c ? { name: c.name } : null, unread_chat: chat, invoices_due: invoices, unread_news: news.filter((n) => !n.read).length, idle_min: Number(await getSetting('portal_idle_min')) || 60 };
}
async function meOut(a: IAgent) {
  const [invoices, c, unread, news, due] = await Promise.all([AgentInvoice.countDocuments({ agent_id: a._id, is_deleted: false, status: 'Unpaid' }), a.counsellor_id ? User.findById(a.counsellor_id).select('name').lean() : null, A.chatUnread(a._id, 'agent'), Notification.countDocuments({ userId: a._id, read: false }), SIGN.due(a)]);
  return { id: String(a._id), code: a.agent_code, name: a.signatory_name, company: a.company_name, email: a.email, signed: !!a.signed_at, signed_at: a.signed_at ?? null, new_version: due?.again ? due : null, details: SIGN.details(a), country_code: a.country_code, phone: a.phone, bank: !!a.bank,
    counsellor: c ? { name: c.name } : null, unread_chat: unread, invoices_due: invoices, unread_news: news, idle_min: Number(await getSetting('portal_idle_min')) || 60 };
}
router.get('/me', h(async (req, res) => res.json(await (req.staff ? staffOut(req.agent, req.staff) : meOut(req.agent)))));
router.post('/password', h(async (req, res) => {
  const a = req.agent, p = req.staff, me = p ?? a, b = req.body ?? {};
  hit(`pw:${me._id}`, 10, 3600e3);
  if (!(await me.comparePassword(String(b.current ?? '').slice(0, 200)))) throw fieldErr('current', 'The current password is not correct');
  checkPassword(b, p ? { email: p.email, signatory_name: p.name, company_name: a.company_name } : a);
  me.set({ password: String(b.password), passwordChangedAt: new Date() });
  await me.save();
  await A.agentAudit(req, a, 'Update', p ? 'AgentStaff' : 'Agent', me._id, 'Password changed');
  res.json({ ok: true, token: agentToken(a, p) });
}));

// ---------- the Agent Declaration & Consent, which accepts the public Agent Constitution ----------
const views = new Map<string, SIGN.Seen>(); // `${agent}:${hash}` -> first opened (server-side reading time)
setInterval(() => { const t = Date.now(); for (const [k, v] of views) if (t - +v.at > 6 * 3600e3) views.delete(k); }, 3600e3).unref();
const ua = (req: Request) => String(req.headers['user-agent'] ?? '').slice(0, 300);
router.get('/agreement', h(async (req, res) => {
  const a = req.agent;
  const signed = await AgentSignedDocument.findOne({ agent_id: a._id }).sort({ signed_at: -1 }).lean();
  // ?sign=1: the text to sign, also for an agent who signed an older version
  if (signed && !(req.query.sign === '1' && (await SIGN.due(a)))) {
    res.json({ signed: true, doc_code: signed.doc_code, version: signed.version, constitution_version: (signed.data as Any).constitution_version ?? null, signed_at: signed.signed_at, typed_name: signed.typed_name, sha256: signed.pdf_sha256, details: (signed.data as Any).details }); return;
  }
  const p = await SIGN.publicPack(a);
  const k = `${a._id}:${p.hash}`;
  if (!views.has(k)) views.set(k, { at: new Date(), ip: req.ip ?? null, user_agent: ua(req) || null });
  res.locals.legal = true;
  res.json({ signed: false, ...p });
}));
router.put('/details', h(async (req, res) => {
  const a = req.agent;
  if (!(await SIGN.due(a))) throw bad('Your details are part of the signed document. Please ask your counsellor to change them.');
  const d = A.readDetails(req.body ?? {}, true);
  a.set({ ...d, name: d.signatory_name }); await a.save();
  await A.agentAudit(req, a, 'Update', 'Agent', a._id, 'Details changed before signing');
  res.json(await meOut(a));
}));
router.post('/agreement/code', h(async (req, res) => {
  hit(`agent-otp:${req.ip}`, 20, 864e5);
  if (!(await SIGN.due(req.agent))) throw bad('You have already signed.');
  res.json(await SIGN.sendCode(req.agent, req.ip));
}));
router.post('/agreement/sign', requireCloudinary, h(async (req, res) => {
  const a = req.agent;
  hit(`agent-sign:${a._id}`, 10, 3600e3);
  const k = `${a._id}:${(await SIGN.pack(a)).hash}`;
  const seen = views.get(k);
  const first = !a.signed_at;
  const { row, pdf, constitution } = await SIGN.sign(req, a, req.body ?? {}, seen ? Math.round((Date.now() - +seen.at) / 1000) : 0, seen);
  views.delete(k);
  await A.agentAudit(req, a, 'Create', 'AgentSignedDocument', row._id, row.doc_code);
  await tell(a, 'agent', `${a.company_name} signed the ${SIGN.DOC_NAME} (${row.doc_code})${first ? '. The account is active.' : ''}`, `/agents/${a._id}?tab=agreement`);
  // the activation confirmation of Clause 1.7: Agent ID and the version signed
  const text = `${first ? `Your Vernyr agent account is active from ${fmtDateTime(row.signed_at)} IST. You can now add students and send applications.` : `Thank you. The new version is signed on ${fmtDateTime(row.signed_at)} IST.`}

Agent: ${a.company_name}
Agent ID: ${SIGN.details(a).code}
Signed: ${SIGN.DOC_NAME}, version ${row.version}
Accepted: ${SIGN.BOOK_NAME}, version ${constitution.version}
Signed by: ${row.typed_name}
Document ID: ${row.doc_code}

Both documents are attached. You can download them again at any time in the agent portal (Account).

Vernyr`;
  await sendMailWithFile({ to: String(a.email), subject: first ? `Your Vernyr agent account is active (${row.doc_code})` : `Your signed ${SIGN.DOC_NAME} (${row.doc_code})`, text,
    attachments: [{ filename: `Vernyr-Agent-Declaration-${row.doc_code}.pdf`, content: pdf, contentType: 'application/pdf' }, { filename: `Vernyr-Agent-Constitution-v${constitution.version}.pdf`, content: await documentPdf(constitution, 'Vernyr'), contentType: 'application/pdf' }] })
    .catch((e) => console.error('[agent agreement mail]', e));
  res.json({ ok: true, first, doc_code: row.doc_code, signed_at: row.signed_at, sha256: row.pdf_sha256 });
}));
router.get('/agreement.pdf', h(async (req, res) => {
  const row = own(await AgentSignedDocument.findOne({ agent_id: req.agent._id }).sort({ signed_at: -1 }));
  const pdf = await SIGN.readLocked(row);
  await A.agentAudit(req, req.agent, 'Download', 'AgentSignedDocument', row._id, row.doc_code);
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `attachment; filename="Vernyr-Agent-Declaration-${row.doc_code}.pdf"`);
  res.send(pdf);
}));

router.use(agentSigned);

// ---------- the agent's own staff: at most two, made by the agent, signing in with email and password ----------
const teamOut = (p: IAgentStaff) => ({ id: String(p._id), name: p.name, country_code: p.country_code, phone: p.phone, email: p.email, rights: p.rights, active: p.isActive, locked: !!p.lockedUntil && p.lockedUntil > new Date(), last_login_at: p.lastLoginAt ?? null });
function readStaff(b: Any) {
  const errors: Record<string, string> = {};
  const d = { name: clean(b.name, 100) ?? '', country_code: /^\+\d{1,4}$/.test(String(b.country_code ?? '')) ? String(b.country_code) : '+91', phone: clean(String(b.phone ?? '').replace(/[^\d ]/g, ''), 20) ?? '',
    email: loginId(b.email, 'email') ?? '', rights: STAFF_RIGHTS.filter((r) => Array.isArray(b.rights) && b.rights.includes(r)) };
  if (!d.name) errors.name = 'Full name is required';
  if (d.phone.replace(/\D/g, '').length < 7) errors.phone = 'A valid mobile number is required';
  if (!d.email) errors.email = 'A valid email is required';
  if (!d.rights.length) errors.rights = 'Choose at least one';
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields', { errors });
  return d;
}
const emailFree = async (email: string, self?: unknown) => { if ((await Agent.exists({ email })) || (await AgentStaff.exists({ email, _id: { $ne: self ?? null } }))) throw fieldErr('email', 'This email is already used. Please choose another one.'); };
const loadStaff = async (req: AgentRequest) => own(await AgentStaff.findOne({ _id: oid(req.params.sid), agent_id: req.agent._id }));
router.get('/team', h(async (req, res) => res.json({ max: MAX_STAFF, rows: (await AgentStaff.find({ agent_id: req.agent._id }).sort({ slot: 1 })).map(teamOut) })));
router.post('/team', h(async (req, res) => {
  const a = req.agent, b = req.body ?? {};
  hit(`agent-team:${a._id}`, 30, 3600e3);
  const full = `You can add at most ${MAX_STAFF} staff members.`;
  const taken = (await AgentStaff.find({ agent_id: a._id }).select('slot').lean()).map((x) => x.slot);
  const slot = Array.from({ length: MAX_STAFF }, (_x, i) => i + 1).find((n) => !taken.includes(n));
  if (!slot) throw bad(full);
  const d = readStaff(b);
  await emailFree(d.email);
  checkPassword(b, { email: d.email, signatory_name: d.name, company_name: a.company_name });
  let p: IAgentStaff;
  try { p = await new AgentStaff({ ...d, agent_id: a._id, slot, password: String(b.password) }).save(); } // the unique slot also stops two requests at the same moment
  catch (e) { if ((e as { code?: number }).code === 11000) throw bad('This email is already used, or two staff members were added already.'); throw e; }
  await A.agentAudit(req, a, 'Create', 'AgentStaff', p._id, `${p.name} (${p.email})`);
  await tell(a, 'agent', `Agent ${a.company_name} added a staff member: ${p.name}`, `/agents/${a._id}`);
  res.json(teamOut(p));
}));
router.put('/team/:sid', h(async (req, res) => {
  const p = await loadStaff(req), d = readStaff(req.body ?? {});
  await emailFree(d.email, p._id);
  const active = req.body?.active !== false;
  p.set({ ...d, isActive: active, ...(d.email !== p.email || !active ? { sessionsEndedAt: new Date() } : {}) }); await p.save();
  await A.agentAudit(req, req.agent, 'Update', 'AgentStaff', p._id, `${p.name}: ${active ? p.rights.join(', ') : 'switched off'}`);
  res.json(teamOut(p));
}));
router.post('/team/:sid/password', h(async (req, res) => {
  const p = await loadStaff(req), b = req.body ?? {};
  checkPassword(b, { email: p.email, signatory_name: p.name, company_name: req.agent.company_name });
  p.set({ password: String(b.password), passwordChangedAt: new Date() }); await p.save();
  await A.agentAudit(req, req.agent, 'Update', 'AgentStaff', p._id, `${p.name}: new password`);
  res.json({ ok: true });
}));
router.delete('/team/:sid', h(async (req, res) => {
  const p = await loadStaff(req);
  await AgentStaff.deleteOne({ _id: p._id });
  await A.agentAudit(req, req.agent, 'Delete', 'AgentStaff', p._id, `${p.name} (${p.email})`);
  res.json({ ok: true });
}));

// ---------- dashboard, notifications ----------
const OFFER = ['conditional_offer', 'unconditional_offer', 'offer_accepted'];
const newsOut = (n: Any) => ({ id: String(n._id), title: n.title, link: n.link, read: n.read, at: n.createdAt });
router.get('/dashboard', h(async (req, res) => {
  const students = await Student.find(mine(req)).select('first_name middle_name last_name').lean();
  const ids = students.map((s) => s._id);
  const nm = new Map(students.map((s) => [String(s._id), studentName(s)]));
  const [unpaid, apps, requests, rejected, comm, news, N] = await Promise.all([
    AgentInvoice.find({ agent_id: req.agent._id, is_deleted: false, status: 'Unpaid' }).sort({ due_date: 1 }).select('invoice_no total due_date').lean(),
    Application.find({ student_id: { $in: ids }, is_deleted: false }).select('stage').lean(),
    ApplicationRequest.find({ student_id: { $in: ids }, is_deleted: false, status: { $in: REQUEST_OPEN } }).select('status student_id request_code application_code').lean(),
    StudentDocument.find({ student_id: { $in: ids }, is_deleted: false, status: 'Rejected' }).select('student_id document_type_id title rejection_reason rejection_text status').limit(30).lean(),
    AgentCommission.find({ agent_id: req.agent._id, is_deleted: false }).select('currency status amount').lean(),
    newsOf(req.agent, req.staff), workNames()]);
  const may = (r: StaffRight) => !req.staff || req.staff.rights.includes(r);
  const todo = [
    ...(req.agent.bank || req.staff ? [] : [{ text: 'Add your bank details, so that Vernyr can pay your commission', link: '/account' }]),
    ...(may('invoices') ? unpaid : []).map((i) => ({ text: `${i.due_date < istDate() ? 'Overdue: pay' : 'Pay'} ${i.invoice_no}, ${INV.inr(i.total)}, due ${fmtDate(i.due_date)}`, link: '/invoices' })),
    ...(may('chat') ? requests : []).filter((r) => r.status === 'Info needed').map((r) => ({ text: `${nm.get(String(r.student_id))}: your counsellor needs more information for ${A.appCode(r)}`, link: `/chat?student=${r.student_id}&app=${r._id}` })),
    ...(may('documents') ? rejected : []).map((d) => ({ text: `${nm.get(String(d.student_id))}: ${d.title || N.name(d.document_type_id)} was not accepted${docReason(d) ? ` (${docReason(d)})` : ''}`, link: `/students/${d.student_id}?tab=documents` })),
  ];
  res.json({ students: students.length, in_progress: apps.filter((a) => !CLOSED.includes(a.stage) && a.stage !== 'enrolment_confirmed').length + requests.length, offers: apps.filter((a) => OFFER.includes(a.stage)).length,
    enrolled: apps.filter((a) => a.stage === 'enrolment_confirmed').length, commission: req.staff ? null : A.totals(comm as never), todo, news: news.slice(0, 8).map(newsOut) });
}));
router.get('/notifications', h(async (req, res) => res.json((await newsOf(req.agent, req.staff)).map(newsOut))));
router.post('/notifications/read', h(async (req, res) => {
  // staff have their own mark, so the agent still sees what is new
  if (req.staff) { await AgentStaff.updateOne({ _id: req.staff._id }, { newsSeenAt: new Date() }); res.json({ ok: true }); return; }
  const id = oid(req.body?.id);
  await Notification.updateMany({ userId: req.agent._id, read: false, ...(id ? { _id: id } : {}) }, { read: true });
  res.json({ ok: true });
}));

// ---------- students ----------
const LEVELS = ['Bachelor', 'Master', 'Diploma', 'PhD', 'Other'];
router.get('/lists', h(async (_req, res) => {
  const [countries, intakes] = await Promise.all([Country.find({ active: true }).sort({ sort: 1, name: 1 }).select('name').lean(), Intake.find({ active: true }).sort({ year: 1, month: 1 }).select('name').lean()]);
  const list = (r: { _id: unknown; name?: string }[]) => r.map((x) => ({ id: String(x._id), name: x.name }));
  res.json({ countries: list(countries), intakes: list(intakes), levels: LEVELS });
}));
router.get('/students', h(async (req, res) => {
  const q = typeof req.query.q === 'string' ? clean(req.query.q, 60) : undefined;
  const rx = q ? new RegExp(escRx(q), 'i') : null;
  const rows = await Student.find({ ...mine(req), ...(rx ? { $or: [{ first_name: rx }, { last_name: rx }, { email: rx }, { phone: rx }, { student_code: rx }] } : {}) }).sort({ createdAt: -1 }).limit(500);
  const ids = rows.map((s) => s._id);
  const [apps, reqs, docs, N] = await Promise.all([Application.find({ student_id: { $in: ids }, is_deleted: false }).select('student_id').lean(),
    ApplicationRequest.find({ student_id: { $in: ids }, is_deleted: false, status: { $in: REQUEST_OPEN } }).select('student_id').lean(),
    StudentDocument.find({ student_id: { $in: ids }, is_deleted: false, current_version_id: { $ne: null } }).select('student_id status').lean(), workNames()]);
  const of = <T extends { student_id?: unknown }>(list: T[], id: unknown) => list.filter((x) => String(x.student_id) === String(id));
  res.json(rows.map((s) => ({ id: String(s._id), code: s.student_code, name: studentName(s), email: s.email ?? null, phone: s.phone ? `${s.country_code ?? ''} ${s.phone}`.trim() : null, status: s.status, level: s.prefs?.level ?? null,
    countries: (s.prefs?.country_ids ?? []).map((c) => N.name(c)).filter(Boolean).join(', '), applications: of(apps, s._id).length + of(reqs, s._id).length, documents: of(docs, s._id).length,
    rejected_documents: of(docs, s._id).filter((d) => d.status === 'Rejected').length, created_at: (s as unknown as { createdAt: Date }).createdAt })));
}));
router.post('/students', h(async (req, res) => {
  const a = req.agent, b = req.body ?? {};
  hit(`agent-add:${a._id}`, 60, 3600e3);
  if (await SIGN.due(a)) throw bad('There is a new version of the agreement. Please read and sign it first, then you can add new students.', { code: 'new_version' }); // Clause 17.1
  const errors: Record<string, string> = {};
  const email = String(b.email ?? '').trim().toLowerCase().slice(0, 120), phone = clean(String(b.phone ?? '').replace(/[^\d ]/g, ''), 20);
  if (!clean(b.first_name)) errors.first_name = 'First name is required';
  if (!clean(b.last_name) && !b.no_surname) errors.last_name = 'Last name is required';
  if (!isEmail(email)) errors.email = 'A valid email is required';
  else if (email === a.email) errors.email = 'Use the email of the student, not yours';
  if (!phone || phone.replace(/\D/g, '').length < 7) errors.phone = 'A valid mobile number is required';
  if (!b.consent) errors.consent = 'Please confirm the consent of the student';
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields', { errors });
  const name = [clean(b.first_name, 80), clean(b.last_name, 80)].filter(Boolean).join(' ');
  const dup = await A.findDuplicate(phone, email);
  if (dup) {
    if (String(dup.agent_id ?? '') === String(a._id)) throw bad('You have already added this student.', { errors: { email: 'Already in your list' } });
    await tell(a, 'duplicate', `Agent ${a.company_name} tried to add ${name}, who is already registered as ${dup.code}`, dup.kind === 'student' ? `/students/${dup.id}` : `/leads/${dup.id}`);
    throw bad('This student is already registered with Vernyr. Please contact your counsellor.');
  }
  const country = oid(b.country_id) && (await Country.exists({ _id: oid(b.country_id), active: true })) ? [oid(b.country_id)!] : [];
  const s = await new Student({ student_code: await nextCode('S'), first_name: clean(b.first_name, 80), last_name: b.no_surname ? undefined : clean(b.last_name, 80), no_surname: !!b.no_surname, email,
    country_code: /^\+\d{1,4}$/.test(String(b.country_code ?? '')) ? b.country_code : '+91', phone, phone_normalised: normPhone(phone), city: clean(b.city, 80), agent_id: a._id, primary_counsellor_id: a.counsellor_id, manager_id: await managerFor(a.counsellor_id), status: 'Active',
    prefs: { country_ids: country, course: clean(b.course, 150), level: LEVELS.includes(b.level) ? b.level : undefined, intake_id: oid(b.intake_id) ?? undefined, languages: [], aps_needed: null },
    assignment_history: [{ role_type: 'primary', to_user_id: a.counsellor_id, reason: `Added by agent ${a.company_name}` }] }).save();
  await timeline({ student_id: s._id, type: 'stage', description: `Student added by agent ${a.company_name} (${a.agent_code}). The agent confirmed the consent of the student.`, data: { actor_type: 'agent', agent_id: String(a._id), ip: req.ip } });
  await tell(a, 'assigned', `Agent ${a.company_name} added a student: ${name} (${s.student_code})`, `/students/${s._id}`);
  await A.agentAudit(req, a, 'Create', 'Student', s._id, s.student_code);
  res.json({ id: String(s._id), code: s.student_code });
}));
router.get('/students/:id', h(async (req, res) => {
  const s = await loadStudent(req);
  const c = await ctxForStudent(s);
  const [j, info, rejected] = await Promise.all([journey(c), INFO.out(c, 'staff'), StudentDocument.countDocuments({ student_id: s._id, is_deleted: false, status: 'Rejected' })]);
  res.json({ id: String(s._id), code: s.student_code, name: studentName(s), email: s.email ?? null, phone: s.phone ? `${s.country_code ?? ''} ${s.phone}`.trim() : null, status: s.status,
    created_at: (s as unknown as { createdAt: Date }).createdAt, journey: { steps: j.steps, current: j.current }, information: (info as Any).completion, rejected_documents: rejected });
}));
router.get('/students/:id/information', h(async (req, res) => res.json(await INFO.out(await ctxForStudent(await loadStudent(req)), 'staff'))));
router.put('/students/:id/information/:section', h(async (req, res) => {
  const s = await loadStudent(req); writable(s);
  const out = await INFO.save(await ctxForStudent(s), req.params.section, req.body ?? {}, { type: 'staff', name: `agent ${req.agent.company_name}`, outsider: true, req });
  await A.agentAudit(req, req.agent, 'Update', 'Student', s._id, `Information: ${req.params.section}`);
  res.json(out);
}));

// ---------- documents ----------
const curVer = (d: Any) => (d.versions as Any[]).find((v) => String(v._id) === String(d.current_version_id));
const DOC_LABEL: Record<string, string> = { Pending: 'Not uploaded', Uploaded: 'Waiting for check', Verified: 'Accepted', Rejected: 'Not accepted' };
const isAgentFile = (v?: Any) => v?.uploaded_by_type === 'agent';
// what the agent may open: own uploads, files shared with the student, and the student's study documents; never internal fee papers
const canOpen = (d: Any, N: Names) => !!d.shared_with_student || isAgentFile(curVer(d)) || !NO_UPLOAD.includes(N.name(d.document_type_id));
async function docOut(d: Any) {
  const v = curVer(d), ti = await typeInfo(d.document_type_id);
  return { id: String(d._id), type_id: String(d.document_type_id), name: ti.name === 'Others' && d.title ? d.title : ti.name, status: d.status, status_label: DOC_LABEL[d.status] ?? d.status, reason: docReason(d), version_no: v?.version_no ?? null,
    file_name: v?.stored_name ?? null, uploaded_at: v?.uploaded_at ?? null, uploaded_by: v ? (isAgentFile(v) ? 'You' : v.uploaded_by_type === 'student' ? 'Student' : 'Vernyr') : null,
    can_remove: isAgentFile(v) && d.status === 'Uploaded' && !d.staff_opened_at, is_new: !!(d.shared_with_student && !d.student_seen_at), expiry_date: d.expiry_date ?? null };
}
router.get('/students/:id/documents', h(async (req, res) => {
  const s = await loadStudent(req);
  const N = await workNames();
  const list = await checklistFor(s, N);
  const all = await StudentDocument.find({ student_id: s._id, is_deleted: false, current_version_id: { $ne: null } }).sort({ updatedAt: -1 }).lean();
  const inList = new Set(list.map((i) => i.doc && String(i.doc._id)).filter(Boolean));
  const checklist = await Promise.all(list.map(async (i) => ({ type_id: i.document_type_id, name: i.name, required: i.required === 'Yes', help: (await typeInfo(i.document_type_id)).help,
    doc: i.doc?.current_version_id ? await docOut(i.doc.toObject()) : null })));
  const rest = all.filter((d) => !inList.has(String(d._id)) && canOpen(d, N));
  const types = await MasterItem.find({ type: 'document_type', active: true }).sort({ sort: 1 }).select('name').lean();
  res.json({ checklist, shared: await Promise.all(rest.filter((d) => d.shared_with_student).map(docOut)), others: await Promise.all(rest.filter((d) => !d.shared_with_student).map(docOut)),
    upload_types: types.filter((t) => !NO_UPLOAD.includes(t.name)).map((t) => ({ id: String(t._id), name: t.name })), max_mb: 10 });
}));
router.post('/students/:id/documents', requireCloudinary, upload.array('files', 20), h(async (req, res) => {
  const a = req.agent, s = await loadStudent(req); writable(s);
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw fieldErr('files', 'Choose a file');
  hit(`agent-upload:${a._id}`, 200, 3600e3);
  const t = await MasterItem.findOne({ _id: oid(req.body?.document_type_id), type: 'document_type', active: true }).lean();
  if (!t || NO_UPLOAD.includes(t.name)) throw fieldErr('document_type_id', 'Choose a document type');
  const title = t.name === 'Others' ? clean(req.body?.title, 150) : undefined;
  if (t.name === 'Others' && !title) throw fieldErr('title', 'Please give a title');
  if (files.some((f) => /\.heic$/i.test(f.originalname))) throw bad('iPhone HEIC photos cannot be read. Please upload JPG, PNG or PDF.');
  const checked = files.map((f) => ({ f, ...checkFile(f, ALLOWED, 10) }));
  const doc = await docFor(s._id as Types.ObjectId, t._id as Types.ObjectId, { title });
  if (doc.status === 'Verified') throw bad('This document is already accepted. Your counsellor will ask you if a new copy is needed.');
  const note = clean(req.body?.note, 300);
  let v: { stored_name: string; version_no: number };
  if (checked.length > 1) { const pdf = await mergeToPdf(files); v = await addVersion(doc, { buffer: pdf, originalname: `merged_${files.length}_files.pdf`, mimetype: 'application/pdf', size: pdf.length }, 'pdf', String(a._id), 'agent', note); }
  else v = await addVersion(doc, checked[0].f, checked[0].ext, String(a._id), 'agent', note);
  if (note) await StudentDocument.updateOne({ _id: doc._id }, { student_note: note });
  const label = title || t.name;
  await timeline({ student_id: s._id, type: 'document', description: `Agent ${a.company_name} uploaded ${label} (v${v.version_no}) as ${v.stored_name}`, data: { actor_type: 'agent' } });
  await tell(a, 'doc_uploaded', `Agent ${a.company_name} uploaded ${label} for ${studentName(s)}`, `/students/${s._id}/documents`, s.primary_counsellor_id);
  await A.agentAudit(req, a, 'Create', 'Document', doc._id, v.stored_name);
  res.json({ id: String(doc._id), message: 'Uploaded. Your counsellor will check it.' });
}));
async function loadDoc(req: AgentRequest): Promise<IStudentDocument> {
  const s = await loadStudent(req);
  const d = own(await StudentDocument.findOne({ _id: oid(req.params.did), student_id: s._id, is_deleted: false }));
  if (!canOpen(d, await workNames())) throw notFound('Document');
  // without the right to the documents, staff open only what the university sent for an application
  if (req.staff && !req.staff.rights.includes('documents') && !(d.shared_with_student && d.application_id)) throw notFound('Document');
  return d;
}
router.get('/students/:id/documents/:did/file', h(async (req, res) => {
  const d = await loadDoc(req);
  const v = own(curVer(d));
  if (d.shared_with_student && !d.student_seen_at) await StudentDocument.updateOne({ _id: d._id }, { student_seen_at: new Date() });
  await A.streamFile(res, v, v.stored_name || 'document', v.mime_type);
}));
router.delete('/students/:id/documents/:did', h(async (req, res) => {
  const d = await loadDoc(req);
  const v = curVer(d);
  if (!isAgentFile(v) || d.status !== 'Uploaded' || d.staff_opened_at) throw bad('This file is already being checked and cannot be removed.');
  v!.removed_at = new Date();
  const prev = [...d.versions].filter((x) => String(x._id) !== String(v!._id) && !x.removed_at).sort((x, y) => y.version_no - x.version_no)[0];
  d.current_version_id = prev?._id;
  d.status = prev ? (['Verified', 'Rejected'].includes(prev.version_status ?? '') ? prev.version_status! : 'Uploaded') : 'Pending';
  await d.save();
  await timeline({ student_id: d.student_id, type: 'document', description: `Agent ${req.agent.company_name} removed the unchecked upload ${v!.stored_name}`, data: { actor_type: 'agent' } });
  await A.agentAudit(req, req.agent, 'Delete', 'DocumentVersion', v!._id, v!.stored_name ?? '');
  res.json({ ok: true });
}));

// ---------- courses ----------
// the CRM's course search, for this agent's students
const chosen = async (req: AgentRequest) => (req.query.student ? loadStudent(req, req.query.student) : null);
const published = async (id: unknown) => own(await Course.findOne({ _id: oid(id), is_deleted: false, status: 'Published' }));
// the counsellor's shortlist is internal until it is shared
const noShortlist = (c: Any) => { delete c.in_shortlist; return c; };
router.get('/courses/filters', h(async (req, res) => res.json(await searchFilters(await chosen(req)))));
router.get('/courses', h(async (req, res) => {
  hit(`agent-search:${req.agent._id}`, 90, 60e3);
  const d = await searchCourses(await chosen(req), { ...req.query });
  d.rows.forEach(noShortlist);
  res.json(d);
}));
router.get('/courses/:cid', h(async (req, res) => res.json(noShortlist(await courseDetail(await published(req.params.cid), await chosen(req))))));

// ---------- apply: the agent declares the documents and the student's consent every time ----------
// shown with a tick each on the apply screen, stored word for word with the application
const STATEMENTS = [
  'I take full responsibility for all documents of this student: those uploaded now and those added later. If a document is wrong, incomplete, changed or false, my company is responsible for it and for what follows from it, not Vernyr.',
  'Every document I uploaded for this student, and every document I add later for this application, is a true copy of the genuine original. I checked them: they are correct, complete and unchanged.',
  'The student has seen the information in this application and has given consent that I share it with Vernyr, that Vernyr submits this application, and that Vernyr shares it with the university and, where needed, with visa authorities. If the student is under 18, a parent or lawful guardian has given this consent too. I keep the proof and give it within 2 working days when it is asked for.',
  'I understand that false documents or missing consent can lead to rejection, to the end of our agreement and to legal responsibility of my company.',
];
type Opening = { id: string; intake_id?: unknown; label: string; deadline?: string | null; open: boolean };
const heldDocs = (id: unknown) => StudentDocument.find({ student_id: id, is_deleted: false, current_version_id: { $ne: null } }).sort({ createdAt: 1 }).lean();
router.get('/students/:id/apply/:cid', h(async (req, res) => {
  const s = await loadStudent(req); writable(s);
  const course = await published(req.params.cid);
  const co = (await CAT.courseOut(course, await ctxForStudent(s), { detail: true })) as Any;
  const N = await workNames();
  const uploaded = (await heldDocs(s._id)).filter((d) => canOpen(d, N));
  res.json({ course: co, intakes: (co.intakes as Opening[]).filter((i) => i.open), student: { id: String(s._id), name: studentName(s) }, statements: STATEMENTS, uploaded: await Promise.all(uploaded.map(docOut)),
    missing: (await checklistFor(s, N, co.country?.id)).filter((i) => i.required === 'Yes' && (!i.doc?.current_version_id || i.doc.status === 'Rejected')).map((i) => i.name) });
}));
router.post('/students/:id/applications', h(async (req, res) => {
  const a = req.agent, s = await loadStudent(req), b = req.body ?? {}; writable(s);
  hit(`agent-apply:${a._id}`, 60, 3600e3);
  const key = b.idempotency_key ? `agent:${a._id}:${String(b.idempotency_key).slice(0, 80)}` : undefined;
  if (key) { const ex = await ApplicationRequest.findOne({ idempotency_key: key }).lean(); if (ex) { res.json({ id: String(ex._id), code: A.appCode(ex), duplicate: true }); return; } }
  const ticks = Array.isArray(b.agreed) ? b.agreed : [];
  if (STATEMENTS.some((_x, i) => ticks[i] !== true)) throw fieldErr('agreed', 'Please read and tick every statement');
  const course = await published(b.course_id);
  const ci = (await CAT.intakesOf(course) as Opening[]).find((i) => i.id === String(b.course_intake_id));
  if (!ci || !ci.open || (ci.deadline && ci.deadline < istDate())) throw fieldErr('course_intake_id', 'Please choose an open intake');
  const N = await workNames();
  const docs = (await heldDocs(s._id)).filter((d) => canOpen(d, N));
  if (!docs.length) throw bad('Please upload the documents of this student before you apply.', { code: 'documents' });
  const intake_id = oid(String(ci.intake_id ?? '')) ?? undefined;
  const already = `You have already applied to this course for ${ci.label}.`;
  if (await ApplicationRequest.exists({ student_id: s._id, course_id: course._id, 'eligibility_snapshot.course_intake_id': ci.id, status: { $in: REQUEST_OPEN }, is_deleted: false })) throw bad(already);
  if (await Application.exists({ student_id: s._id, course_id: course._id, ...(intake_id ? { intake_id } : {}), is_deleted: false, stage: { $nin: CLOSED } })) throw bad(already);
  const uni = own(await University.findById(course.university_id).lean());
  const elig = (await CAT.eligibility(await ctxForStudent(s), course)) as Any;
  const missing = (await checklistFor(s, N, uni.country_id)).filter((i) => i.required === 'Yes' && (!i.doc || ['Pending', 'Rejected'].includes(i.doc.status))).map((i) => i.name);
  const request_code = await nextCode('R'), code = await nextCode('A'); // `code` is the App ID: the application keeps it after the counsellor accepts
  const base = { student_id: s._id, agent_id: a._id };
  const consent = { ...base, request_code, application_code: code, agent_name: a.company_name, signatory_name: a.signatory_name, student_name: studentName(s), university: uni.name, course: course.name, intake: ci.label, statements: STATEMENTS,
    documents: docs.map((d) => { const v = curVer(d); return { document_id: d._id, version_id: v?._id, name: d.title || N.name(d.document_type_id), version_no: v?.version_no, file_name: v?.stored_name, status: d.status }; }),
    sent_by: req.staff ? `${req.staff.name} (${req.staff.email}), staff of the agent` : undefined, ip: req.ip, user_agent: ua(req), timezone: clean(b.client?.timezone, 60) };
  const row = await new AgentConsent({ ...consent, seal: hmac(`agent-consent|${JSON.stringify(consent)}`) }).save();
  let q: IApplicationRequest;
  try {
    q = await new ApplicationRequest({ ...base, request_code, application_code: code, agent_consent_id: row._id, course_id: course._id, course_name: course.name, intake_id, university_id: course.university_id, country_id: uni.country_id, level: course.level,
      deadline: ci.deadline ?? undefined, source_screen: 'Agent portal', message_to_counsellor: clean(b.message, 500), missing_documents: missing,
      eligibility_snapshot: { label: elig.label ?? elig.overall, course_intake_id: ci.id }, status: 'Requested by student', idempotency_key: key }).save();
  } catch (e) { if ((e as { code?: number }).code === 11000) throw bad(already); throw e; }
  // the university's own consent check reads this record (routes/uniStaff.ts consentFor)
  await CONSENT.record(req, { type: 'share_with_university', value: true, method: `agent_declaration (${a.company_name})`, universityId: course.university_id,
    extra: { student_id: String(s._id), agent_id: String(a._id), agent_consent_id: String(row._id), request_code, application_code: code } });
  const what = `${uni.name}, ${course.name} (${ci.label})`;
  const assignee = s.primary_counsellor_id ?? (await User.findOne({ role: 'admin', isActive: true }).select('_id').lean())?._id;
  if (assignee) await createTask({ title: `Review application from agent ${a.company_name}: ${uni.name} ${course.name}`, type: 'Application submission', student_id: s._id, assigned_to: assignee,
    due_at: new Date(Date.now() + (Number(await getSetting('request_review_days')) || 2) * 864e5), priority: 'High', is_system: true, system_key: `request:${q._id}` } as never, String(assignee));
  await tell(a, 'request', `Agent ${a.company_name} applied for ${studentName(s)}: ${what}, App ID ${code}`, '/requests', s.primary_counsellor_id);
  await timeline({ student_id: s._id, type: 'stage', description: `Application ${code} sent by agent ${a.company_name}: ${what}. The agent declared the documents original and confirmed the consent of the student.`,
    data: { actor_type: 'agent', agent_consent_id: String(row._id) } });
  await A.agentAudit(req, a, 'Create', 'ApplicationRequest', q._id, code);
  res.json({ id: String(q._id), code, message: `The application for ${what} was sent. App ID: ${code}. Your counsellor will check it and submit it to the university.` });
}));

// ---------- applications ----------
const REQ_LABEL: Record<string, string> = { 'Requested by student': 'Sent to Vernyr', 'In review': 'Being checked', 'Info needed': 'More information needed', Accepted: 'Accepted', Declined: 'Not taken forward', 'Cancelled by student': 'Cancelled', Expired: 'Deadline passed' };
const reqOut = (q: IApplicationRequest, N: Names) => ({ id: String(q._id), code: A.appCode(q), student_id: String(q.student_id), university: N.name(q.university_id), course: q.course_name || N.name(q.course_id), country: N.name(q.country_id), level: q.level,
  intake: N.name(q.intake_id), status: q.status, status_label: REQ_LABEL[q.status] ?? q.status, requested_at: q.createdAt, can_cancel: q.status === 'Requested by student' && !!q.agent_id,
  decline_reason: q.status === 'Declined' ? [q.decline_reason_code, q.decline_reason_text].filter(Boolean).join(': ') : null });
async function applicationsOf(students: Any[], N: Names) {
  const ids = students.map((s) => s._id);
  const nm = new Map(students.map((s) => [String(s._id), studentName(s)]));
  const [apps, reqs] = await Promise.all([Application.find({ student_id: { $in: ids }, is_deleted: false }).sort({ updatedAt: -1 }).limit(500),
    ApplicationRequest.find({ student_id: { $in: ids }, is_deleted: false, status: { $ne: 'Accepted' } }).sort({ createdAt: -1 }).limit(300)]);
  return { applications: await Promise.all(apps.map(async (x) => ({ ...(await appOut(x, {} as Ctx, N)), student_id: String(x.student_id), student: nm.get(String(x.student_id)) }))),
    requests: reqs.map((q) => ({ ...reqOut(q, N), student: nm.get(String(q.student_id)) })) };
}
router.get('/applications', h(async (req, res) => res.json(await applicationsOf(await Student.find(mine(req)).select('first_name middle_name last_name').lean(), await workNames()))));
router.get('/students/:id/applications', h(async (req, res) => {
  const s = await loadStudent(req);
  const N = await workNames();
  const sl = await Shortlist.find({ student_id: s._id, is_deleted: false, status: { $in: ['Shared with student', 'Student agreed'] } }).sort({ createdAt: -1 }).lean();
  const live = new Set((await Course.find({ _id: { $in: sl.map((x) => x.course_id).filter(Boolean) }, is_deleted: false, status: 'Published' }).select('_id').lean()).map((x) => String(x._id)));
  res.json({ ...(await applicationsOf([s], N)), suggested: sl.map((x) => ({ id: String(x._id), course_id: x.course_id && live.has(String(x.course_id)) ? String(x.course_id) : null, university: N.name(x.university_id), country: N.name(x.country_id),
    course: x.course_name_text || N.name(x.course_id), level: x.level, intake: N.name(x.intake_id), deadline: x.deadline ?? null, remark: x.remark_for_student ?? null })) });
}));
async function loadApp(req: AgentRequest) {
  const x = own(await Application.findOne({ _id: oid(req.params.aid), is_deleted: false }));
  const s = await loadStudent(req, String(x.student_id));
  return { x, s, out: (await appOut(x, await ctxForStudent(s), await workNames(), true)) as Any };
}
router.get('/applications/:aid', h(async (req, res) => {
  const { s, out } = await loadApp(req);
  res.json({ ...out, updates: undefined, student_id: String(s._id), student: studentName(s) });
}));
/** The student's answer to an offer, passed on by the agent. The counsellor records it with the university. */
router.post('/applications/:aid/offer', h(async (req, res) => {
  const a = req.agent, { x, s, out } = await loadApp(req);
  const accept = req.body?.answer === 'accept';
  if (req.body?.answer === 'undo') {
    if (!out.can_undo_accept) throw bad('The answer is already being processed. Please write to your counsellor.');
    x.set({ student_offer_response: 'Undone', student_offer_response_at: new Date() }); await x.save();
    await closeSystemTask(`offer-accept:${x._id}`);
    const undone = `took back the acceptance of the offer from ${out.university} (${x.application_code})`;
    await timeline({ student_id: s._id, type: 'stage', description: `Agent ${a.company_name} ${undone}`, data: { actor_type: 'agent', ip: req.ip } });
    await tell(a, 'portal', `Agent ${a.company_name}, ${studentName(s)}: ${undone}`, `/students/${s._id}/applications`, s.primary_counsellor_id);
    await A.agentAudit(req, a, 'Update', 'Application', x._id, 'Offer acceptance undone');
    res.json({ ok: true, message: 'The acceptance is taken back. Your counsellor has been told.' });
    return;
  }
  if (!req.body?.confirm) throw fieldErr('confirm', 'Please confirm that this is the decision of the student');
  if (accept ? !out.can_accept : !['conditional_offer', 'unconditional_offer'].includes(x.stage)) throw bad(out.accepted_elsewhere ? `An offer from ${out.accepted_elsewhere} is already accepted. Please write to your counsellor.` : 'This offer cannot be answered now. Please write to your counsellor.');
  if (accept) { x.set({ student_offer_response: 'Accepted', student_offer_response_at: new Date(), student_offer_response_ip: req.ip }); await x.save(); } else if (x.student_offer_response === 'Accepted') { x.set({ student_offer_response: 'Undone', student_offer_response_at: new Date() }); await x.save(); }
  const line = `${accept ? 'accepts' : 'does not want'} the offer from ${out.university} (${x.application_code})`;
  if (s.primary_counsellor_id) await createTask({ title: `Process the answer to an offer: ${studentName(s)} ${line}`, type: 'Application submission', student_id: s._id, application_id: x._id, assigned_to: s.primary_counsellor_id,
    due_at: new Date(Date.now() + 864e5), priority: 'High', is_system: true, system_key: `offer-accept:${x._id}` } as never, String(s.primary_counsellor_id));
  const why = clean(req.body?.reason, 300);
  await timeline({ student_id: s._id, type: 'stage', description: `Agent ${a.company_name}: the student ${line}${why ? `. Reason: ${why}` : ''}`, data: { actor_type: 'agent', ip: req.ip } });
  await tell(a, 'portal', `Agent ${a.company_name}: ${studentName(s)} ${line}`, `/students/${s._id}/applications`, s.primary_counsellor_id);
  await A.agentAudit(req, a, 'Update', 'Application', x._id, accept ? 'Offer accepted' : 'Offer not wanted');
  res.json({ ok: true, message: 'Your counsellor has been told.' });
}));
router.post('/requests/:rid/cancel', h(async (req, res) => {
  const q = own(await ApplicationRequest.findOne({ _id: oid(req.params.rid), agent_id: req.agent._id, is_deleted: false }));
  if (q.status !== 'Requested by student') throw bad('Your counsellor is already working on it. Please write in the chat to cancel it.');
  q.set({ status: 'Cancelled by student', cancelled_at: new Date(), cancel_reason: 'Cancelled by the agent' }); await q.save();
  await closeSystemTask(`request:${q._id}`);
  const s = await Student.findById(q.student_id).select('primary_counsellor_id').lean();
  await tell(req.agent, 'request', `Agent ${req.agent.company_name} cancelled application ${A.appCode(q)}`, '/requests', s?.primary_counsellor_id);
  await A.agentAudit(req, req.agent, 'Update', 'ApplicationRequest', q._id, 'Cancelled');
  res.json({ ok: true });
}));

// ---------- bank account for the commission ----------
router.get('/bank', h(async (req, res) => {
  const b = A.openBank(req.agent);
  res.json({ bank: b && { ...b, account_no: `•••• ${req.agent.bank!.last4}`, updated_at: req.agent.bank!.updated_at } });
}));
// a stolen session must not be enough to send the commission to another account: password, and an email to the agent
router.put('/bank', h(async (req, res) => {
  const a = req.agent, b = req.body ?? {};
  hit(`pw:${a._id}`, 10, 3600e3);
  const d = A.readBank(b), before = a.bank?.last4;
  if (!(await a.comparePassword(String(b.password ?? '').slice(0, 200)))) throw fieldErr('password', 'The password is not correct');
  a.bank = A.sealBank(d, !!before); await a.save();
  const line = before ? `changed from •••• ${before} to •••• ${a.bank.last4}` : `added (•••• ${a.bank.last4})`;
  await A.agentAudit(req, a, 'Update', 'Agent', a._id, `Bank details ${line}`);
  await notifyAdmins('agent', `Agent ${a.company_name}: bank details ${line}.${before ? ' Confirm it with the agent by phone before you pay.' : ''}`, `/agents/${a._id}?tab=commission`);
  await agentMail({ to: String(a.email), subject: `Your bank details were ${before ? 'changed' : 'added'}`, title: before ? 'Bank details changed' : 'Bank details added', greeting: a.signatory_name,
    lines: [`Vernyr will pay your commission to the account ending in ${a.bank.last4}.`, 'If this was not you, change your password and tell Vernyr immediately.'] }).catch((e) => console.error('[agent bank mail]', e));
  res.json({ ok: true });
}));

// ---------- commission ----------
router.get('/commission', h(async (req, res) => {
  const rows = await AgentCommission.find({ agent_id: req.agent._id, is_deleted: false }).sort({ createdAt: -1 });
  res.json({ rows: await A.commissionOut(rows), totals: A.totals(rows) });
}));
router.get('/commission/:id/file', h(async (req, res) => {
  const f = own(own(await AgentCommission.findOne({ _id: oid(req.params.id), agent_id: req.agent._id, is_deleted: false }).lean()).file);
  await A.streamFile(res, f, f.name, f.mime);
}));
router.get('/commission-structure', h(async (_req, res) => res.json((await CommissionRate.find({ is_deleted: false }).sort({ country: 1, university: 1 })).map(A.rateOut))));

// ---------- invoices ----------
router.get('/invoices', h(async (req, res) => {
  res.locals.legal = true; // the payee must be the real name on the bank account; agentOut() cleans the rest
  const d = await INV.agentOut(req.agent, (link) => QRCode.toDataURL(link, { margin: 1, width: 220 }));
  // an invoice can be settled from the commission: the staff only see that it is paid
  if (req.staff) for (const r of d.rows) if (r.paid && /commission/i.test(String(r.paid.mode))) { r.paid.mode = 'Adjusted'; r.receipt_no = null; }
  res.json(d);
}));
const myInvoice = async (req: AgentRequest) => own(await AgentInvoice.findOne({ _id: oid(req.params.id), agent_id: req.agent._id, is_deleted: false, status: { $ne: 'Cancelled' } }));
router.get('/invoices/:id/:doc(invoice|receipt).pdf', h(async (req, res) => {
  const inv = await myInvoice(req);
  if (req.staff && req.params.doc === 'receipt' && /commission/i.test(String(inv.payment?.mode))) throw new HttpError(403, 'Please ask your agency for this receipt.');
  if (req.params.doc === 'invoice') sendPdf(res, await INV.pdf(inv), inv.invoice_no); else sendPdf(res, await INV.receipt(inv), String(inv.receipt_no));
}));
router.post('/invoices/:id/proof', requireCloudinary, upload.single('receipt'), h(async (req, res) => {
  const a = req.agent, inv = await myInvoice(req);
  hit(`agent-upload:${a._id}`, 200, 3600e3);
  const p = await readProof(inv, req.body ?? {}, req.file), { mime } = checkFile(req.file!, ALLOWED, 10);
  const up = await uploadBuffer(req.file!, `agents/${a._id}/invoices`);
  const ok = await AgentInvoice.updateOne({ _id: inv._id, status: 'Unpaid' }, { status: 'Proof submitted',
    $push: { proofs: { ...p, status: 'Submitted', at: new Date(), file: { url: up.url, public_id: up.publicId, resource_type: up.resourceType, name: req.file!.originalname.slice(0, 150), mime } } } });
  if (!ok.modifiedCount) throw bad('This invoice was changed a moment ago. Please open it again.');
  await tell(a, 'payment_proof', `Payment proof for ${inv.invoice_no} from agent ${a.company_name} (${INV.inr(inv.total)})`, `/agents/${a._id}?tab=invoices`);
  await A.agentAudit(req, a, 'Update', 'AgentInvoice', inv._id, `${inv.invoice_no}: payment proof, UTR ${p.utr}`);
  res.json({ ok: true });
}));

// ---------- chat with the counsellor ----------
const filesNeedStorage = (req: Request, res: Response, next: NextFunction) => (String(req.headers['content-type']).startsWith('multipart/') ? requireCloudinary(req, res, next) : next());
router.get('/chat', h(async (req, res) => {
  const [students, c] = await Promise.all([Student.find(mine(req)).select('first_name middle_name last_name student_code').lean(), req.agent.counsellor_id ? User.findById(req.agent.counsellor_id).select('name').lean() : null]);
  res.json({ counsellor: c?.name ?? null, threads: await A.chatThreads(req.agent._id, 'agent', students, !req.staff) });
}));
// one thread: a student, or `general`
router.get('/chat/:student', h(async (req, res) => {
  if (req.staff && req.params.student === 'general') throw notFound('Chat'); // the general thread is where commission is talked about
  const s = req.params.student === 'general' ? null : await loadStudent(req, req.params.student);
  const c = s?.primary_counsellor_id ?? req.agent.counsellor_id;
  const [messages, apps, u] = await Promise.all([A.chatList(req.agent._id, 'agent', s?._id, req.query.before), s ? A.chatApps(s._id, await workNames()) : [], c ? User.findById(c).select('name').lean() : null]);
  await A.chatRead(req.agent._id, 'agent', s?._id);
  res.json({ student: s ? { id: String(s._id), name: studentName(s), code: s.student_code } : null, counsellor: u?.name ?? null, messages, apps });
}));
router.post('/chat', filesNeedStorage, upload.array('files', 5), h(async (req, res) => {
  const a = req.agent, b = req.body ?? {};
  hit(`agent-chat:${a._id}`, 60, 60e3);
  const s = b.student_id ? await loadStudent(req, b.student_id) : null;
  if (req.staff && !s) throw fieldErr('student_id', 'Choose a student');
  const first = !(await A.chatUnread(a._id, 'staff', s?._id ?? null));
  const m = await A.chatSend(a, { sender: 'agent', name: req.staff?.name || a.signatory_name || a.company_name }, b, (req.files as Express.Multer.File[]) ?? []);
  if (first) await tell(a, 'chat', `Agent ${a.company_name}${s ? ` about ${studentName(s)}` : ''}: ${(m.body || 'File').slice(0, 60)}`, s ? `/students/${s._id}/chat` : `/agents/${a._id}?tab=chat`, s?.primary_counsellor_id ?? a.counsellor_id);
  res.json({ id: String(m._id) });
}));
router.get('/chat/files/:fid', h(async (req, res) => {
  const f = own(await A.chatFile(req.params.fid));
  if (f.agentId !== String(req.agent._id) || (req.staff && !f.studentId)) throw notFound('File');
  await A.streamFile(res, f.file, f.file.name, f.file.mime);
}));

export default router;
