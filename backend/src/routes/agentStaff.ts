import { Router } from 'express';
import type { Types } from 'mongoose';
import { authenticate, type AuthRequest } from '../middleware/auth';
import { upload, requireCloudinary } from '../middleware/upload';
import Agent, { AgentCommission, AgentMessage, AgentSignedDocument, COMMISSION_STATUS, CommissionRate, type IAgent } from '../models/Agent';
import Student from '../models/Student';
import User from '../models/User';
import { Application, StudentDocument } from '../models/Work';
import { ApplicationRequest, ConsentRecord, REQUEST_OPEN } from '../models/Portal';
import { audit } from '../models/Audit';
import { bad, clean, escRx, fieldErr, forbidden, fullName, handle, isAdmin, isEmail, istDate, nameIn, need, notFound, num, oid, seesAll, userNames } from '../services/crm';
import { ALLOWED, checkFile, fileUrl } from '../services/files';
import { uploadBuffer } from '../config/cloudinary';
import { notify } from '../services/tasks';
import * as A from '../services/agents';
import * as SIGN from '../services/agentSign';
import { agentMail, notifyAgent, plainCode } from '../services/agentNotify';
import * as INV from '../services/agentInvoices';
import { GST_RATE, STATES, bank as companyBank, companyGstin, sendPdf } from './invoices';
import { AgentInvoice } from '../models/Invoice';
import { can } from '../config/clientPerms';
import { canSeeStudent, loadStudent, studentScope } from '../services/students';
import { workNames } from './work';

/** The CRM's Agents screens. Admin and Manager see every agent, a counsellor only the agents assigned to them. Approving, pausing and the commission structure are the Admin's. */
const router = Router();
router.use(['/agents', '/agent-commissions', '/agent-invoices', '/commission-structure'], authenticate, (req: AuthRequest, _res, next) => next(['admin', 'manager', 'counsellor'].includes(String(req.user?.role)) ? undefined : forbidden()));

const scope = (req: AuthRequest) => (seesAll(req) ? {} : { counsellor_id: oid(req.user!.id), status: { $in: ['Invited', 'Active', 'Suspended'] } });
async function load(req: AuthRequest, id: unknown = req.params.id): Promise<IAgent> {
  const a = await Agent.findOne({ $and: [{ _id: oid(id) }, scope(req)] });
  if (!a) throw notFound('Agent');
  return a;
}
const adminOnly = (req: AuthRequest) => { if (!isAdmin(req)) throw forbidden(); };
const officeOnly = (req: AuthRequest) => { if (!seesAll(req)) throw forbidden(); };
const row = (a: IAgent, names: Map<string, string>) => ({ id: String(a._id), code: a.agent_code ?? null, company_name: a.company_name, signatory_name: a.signatory_name ?? null, designation: a.designation ?? null, email: a.email, country_code: a.country_code, phone: a.phone ?? null, city: a.city ?? null,
  registration_no: a.registration_no ?? null, address: a.address ?? null, status: a.status, counsellor_id: a.counsellor_id ? String(a.counsellor_id) : null, counsellor: nameIn(names, a.counsellor_id), message: a.request_message ?? null,
  requested_at: a.requested_at ?? a.createdAt, invite_sent_at: a.inviteSentAt ?? null, invite_expires_at: a.inviteExpiresAt ?? null, signed_at: a.signed_at ?? null, last_seen_at: a.lastSeenAt ?? null, reason: a.status === 'Suspended' ? a.suspend_reason : a.reject_reason });

router.get('/agents', handle(async (req, res) => {
  const q = typeof req.query.q === 'string' ? clean(req.query.q, 60) : undefined, rx = q ? new RegExp(escRx(q), 'i') : null;
  const list = await Agent.find({ $and: [scope(req), ...(rx ? [{ $or: [{ company_name: rx }, { signatory_name: rx }, { email: rx }, { phone: rx }, { agent_code: rx }] }] : [])] }).sort({ createdAt: -1 }).limit(1000);
  const ids = list.map((a) => a._id);
  const [names, students, unread] = await Promise.all([userNames(), Student.find({ agent_id: { $in: ids }, is_deleted: false }).select('agent_id primary_counsellor_id').lean(), AgentMessage.find({ agent_id: { $in: ids }, sender: 'agent', read_at: null }).select('agent_id student_id').lean()]);
  const open = new Set(students.filter((s) => canSeeStudent(req, s)).map((s) => String(s._id)));
  const mineUnread = unread.filter((m) => !m.student_id || open.has(String(m.student_id))); // a counsellor counts only the threads they can open
  const count = (l: { agent_id?: unknown }[], id: unknown) => l.filter((x) => String(x.agent_id) === String(id)).length;
  res.json({ rows: list.map((a) => ({ ...row(a, names), students: count(students, a._id), unread: count(mineUnread, a._id) })), can: { approve: isAdmin(req), commission: seesAll(req), structure: isAdmin(req) } });
}));
router.get('/agents/:id', handle(async (req, res) => {
  const a = await load(req);
  const [proofs, names, students, signed, commissions, unread, due, agreed] = await Promise.all([AgentInvoice.countDocuments({ agent_id: a._id, is_deleted: false, status: 'Proof submitted' }), userNames(), Student.find({ agent_id: a._id, is_deleted: false }).sort({ createdAt: -1 }).lean(), AgentSignedDocument.findOne({ agent_id: a._id }).sort({ signed_at: -1 }).lean(),
    AgentCommission.find({ agent_id: a._id, is_deleted: false }).sort({ createdAt: -1 }), AgentMessage.find({ agent_id: a._id, sender: 'agent', read_at: null }).select('student_id').lean(), SIGN.due(a),
    ConsentRecord.findOne({ consent_type: 'agent_agreement', method: 'agent_registration', 'extra.agent_id': String(a._id) }).sort({ createdAt: -1 }).lean()]);
  const ids = students.map((s) => s._id);
  const [apps, reqs, docs] = await Promise.all([Application.find({ student_id: { $in: ids }, is_deleted: false }).select('student_id').lean(), ApplicationRequest.find({ student_id: { $in: ids }, is_deleted: false, status: { $in: REQUEST_OPEN } }).select('student_id').lean(),
    StudentDocument.find({ student_id: { $in: ids }, is_deleted: false, status: 'Uploaded' }).select('student_id').lean()]);
  const count = (l: { student_id?: unknown }[], id: unknown) => l.filter((x) => String(x.student_id) === String(id)).length;
  const open = new Set(students.filter((s) => canSeeStudent(req, s)).map((s) => String(s._id)));
  res.json({ ...row(a, names), bank: A.bankInfo(a), proofs_to_check: proofs, unread: unread.filter((m) => !m.student_id || open.has(String(m.student_id))).length,
    students: students.map((s) => ({ id: String(s._id), code: s.student_code, name: fullName(s), email: s.email ?? null, phone: s.phone ?? null, status: s.status, counsellor: nameIn(names, s.primary_counsellor_id),
      applications: count(apps, s._id), open_requests: count(reqs, s._id), documents_to_check: count(docs, s._id), created_at: (s as unknown as { createdAt: Date }).createdAt, can_open: seesAll(req) || String(s.primary_counsellor_id) === req.user!.id })),
    agreement: signed ? { doc_code: signed.doc_code, version: signed.version, constitution_version: (signed.data as { constitution_version?: string }).constitution_version ?? null, typed_name: signed.typed_name, signed_at: signed.signed_at, sha256: signed.pdf_sha256, ip: (signed.data as { ip?: string }).ip ?? null, details: (signed.data as { details?: unknown }).details } : null, new_version: due?.again ? due : null,
    agreed: agreed ? { version: agreed.document_version, at: agreed.createdAt, ip: agreed.ip ?? null } : null,
    commissions: await A.commissionOut(commissions), totals: A.totals(commissions), can: { approve: isAdmin(req), commission: seesAll(req), chat: true, counsellor: seesAll(req) } });
}));

// ---------- requests, invite, details, status ----------
const pickCounsellor = async (v: unknown) => {
  const u = oid(v) && (await User.findOne({ _id: oid(v), isActive: true }).select('_id').lean());
  if (!u) throw fieldErr('counsellor_id', 'Choose the counsellor who will look after this agent');
  return u._id as Types.ObjectId;
};
router.post('/agents', handle(async (req, res) => {
  adminOnly(req);
  const b = req.body ?? {};
  const email = A.readEmail(b.email), d = A.readDetails(b, false), counsellor_id = await pickCounsellor(b.counsellor_id);
  if (await Agent.exists({ email })) throw fieldErr('email', 'There is already an agent or a request with this email');
  const a = new Agent({ ...d, name: d.signatory_name, email, city: clean(b.city, 80), counsellor_id, approved_by: req.user!.id, requested_at: new Date() });
  await A.issueInvite(a);
  await audit(req, 'Create', 'Agent', a._id, a.company_name);
  if (String(counsellor_id) !== req.user!.id) await notify(counsellor_id, 'agent', `You are the counsellor of agent ${a.company_name}`, `/agents/${a._id}`);
  res.json({ id: String(a._id) });
}));
router.post('/agents/:id/approve', handle(async (req, res) => {
  adminOnly(req);
  const a = await load(req);
  if (!['Requested', 'Rejected'].includes(a.status)) throw bad('This request was already approved');
  a.set({ counsellor_id: await pickCounsellor(req.body?.counsellor_id), approved_by: req.user!.id, reject_reason: undefined });
  await A.issueInvite(a);
  await audit(req, 'Update', 'Agent', a._id, a.company_name, { status: 'Requested' }, { status: 'Invited' });
  if (String(a.counsellor_id) !== req.user!.id) await notify(a.counsellor_id, 'agent', `You are the counsellor of agent ${a.company_name}`, `/agents/${a._id}`);
  res.json({ ok: true });
}));
router.post('/agents/:id/reject', handle(async (req, res) => {
  adminOnly(req);
  const a = await load(req);
  if (!['Requested', 'Invited'].includes(a.status)) throw bad('Only a request can be declined');
  const reason = clean(req.body?.reason, 300);
  if (!reason) throw fieldErr('reason', 'Please write the reason');
  a.set({ status: 'Rejected', reject_reason: reason, inviteTokenHash: undefined, inviteExpiresAt: undefined }); await a.save();
  if (req.body?.send_email !== false) await agentMail({ to: String(a.email), subject: 'Your request to become a Vernyr agent', title: 'Your request', greeting: a.signatory_name, lines: [`Thank you for your interest. We cannot approve the request of ${a.company_name} at this time.`, `Reason: ${reason}`] }).catch(() => {});
  await audit(req, 'Update', 'Agent', a._id, a.company_name, null, { status: 'Rejected', reason });
  res.json({ ok: true });
}));
router.post('/agents/:id/invite', handle(async (req, res) => {
  adminOnly(req);
  const a = await load(req);
  if (a.status !== 'Invited') throw bad('A new link is only for an agent who has not registered yet');
  if (a.inviteSentAt && Date.now() - +a.inviteSentAt < 60e3) throw bad('A link was sent a moment ago. Please wait one minute.');
  await A.issueInvite(a);
  await audit(req, 'Update', 'Agent', a._id, 'Registration link sent again');
  res.json({ ok: true });
}));
router.put('/agents/:id', handle(async (req, res) => {
  officeOnly(req);
  const a = await load(req), before = SIGN.details(a);
  const b = req.body ?? {}, d = A.readDetails(b, a.status === 'Active');
  const email = String(b.email ?? a.email).trim().toLowerCase();
  if (email !== a.email) {
    if (!isAdmin(req)) throw fieldErr('email', 'Only an Admin can change the login email');
    if (!isEmail(email)) throw fieldErr('email', 'A valid email is required');
    if (await Agent.exists({ email, _id: { $ne: a._id } })) throw fieldErr('email', 'Another agent uses this email');
    a.set({ email, sessionsEndedAt: new Date() });
    // an open link was sent to the old address, so it must stop working
    if (a.status === 'Invited') { a.set({ ...d, name: d.signatory_name }); await A.issueInvite(a); }
  }
  a.set({ ...d, name: d.signatory_name, city: clean(b.city, 80) ?? a.city }); await a.save();
  await audit(req, 'Update', 'Agent', a._id, a.company_name, before, SIGN.details(a));
  res.json({ ok: true });
}));
router.post('/agents/:id/counsellor', handle(async (req, res) => {
  officeOnly(req);
  const a = await load(req), to = await pickCounsellor(req.body?.counsellor_id);
  const from = a.counsellor_id;
  const moved = await A.setCounsellor(a, to, { id: req.user!.id, reason: clean(req.body?.reason, 300) || `New counsellor of agent ${a.company_name}` });
  await audit(req, 'Update', 'Agent', a._id, a.company_name, { counsellor_id: from }, { counsellor_id: to });
  if (String(to) !== req.user!.id) await notify(to, 'assigned', `You are now the counsellor of agent ${a.company_name} (${moved} student(s))`, `/agents/${a._id}`);
  await notifyAgent(a._id, 'You have a new counsellor at Vernyr', '/chat', { agent: a });
  res.json({ ok: true, moved });
}));
router.post('/agents/:id/suspend', handle(async (req, res) => {
  adminOnly(req);
  const a = await load(req), reason = clean(req.body?.reason, 300);
  if (a.status !== 'Active') throw bad('Only an active agent can be paused');
  if (!reason) throw fieldErr('reason', 'Please write the reason');
  a.set({ status: 'Suspended', suspend_reason: reason, sessionsEndedAt: new Date() }); await a.save();
  await audit(req, 'Update', 'Agent', a._id, a.company_name, { status: 'Active' }, { status: 'Suspended', reason });
  res.json({ ok: true });
}));
router.post('/agents/:id/activate', handle(async (req, res) => {
  adminOnly(req);
  const a = await load(req);
  if (a.status !== 'Suspended') throw bad('This agent is not paused');
  a.set({ status: 'Active', suspend_reason: undefined }); await a.save();
  await audit(req, 'Update', 'Agent', a._id, a.company_name, { status: 'Suspended' }, { status: 'Active' });
  res.json({ ok: true });
}));
router.get('/agents/:id/agreement.pdf', handle(async (req, res) => {
  const a = await load(req);
  const doc = await AgentSignedDocument.findOne({ agent_id: a._id }).sort({ signed_at: -1 });
  if (!doc) throw notFound('Signed document');
  const pdf = await SIGN.readLocked(doc);
  await audit(req, 'View sensitive', 'AgentSignedDocument', doc._id, doc.doc_code);
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `inline; filename="${doc.doc_code}.pdf"`);
  res.send(pdf);
}));

// ---------- chat ----------
// A thread about a student belongs to the counsellor of that student, the general one to the counsellor of the agent.
async function loadThread(req: AuthRequest, student: unknown) {
  if (!student || student === 'general') { const a = await load(req); return { a, s: null, counsellor: a.counsellor_id }; }
  const s = await loadStudent(req, String(student));
  const a = s.agent_id && String(s.agent_id) === req.params.id ? await Agent.findById(s.agent_id) : null;
  if (!a) throw notFound('Chat');
  return { a, s, counsellor: s.primary_counsellor_id };
}
router.get('/agents/:id/chat', handle(async (req, res) => {
  const a = await load(req);
  const students = await Student.find({ agent_id: a._id, is_deleted: false, ...studentScope(req) }).select('first_name middle_name last_name student_code').lean();
  res.json({ threads: await A.chatThreads(a._id, 'staff', students) });
}));
router.get('/agents/:id/chat/:student', handle(async (req, res) => {
  const { a, s, counsellor } = await loadThread(req, req.params.student);
  const [messages, apps] = await Promise.all([A.chatList(a._id, 'staff', s?._id, req.query.before), s ? A.chatApps(s._id, await workNames()) : []]);
  // only the responsible counsellor marks messages as read; an Admin looking in does not
  if (String(counsellor) === req.user!.id) await A.chatRead(a._id, 'staff', s?._id);
  res.json({ agent: a.company_name, active: a.status === 'Active', student: s ? { id: String(s._id), name: fullName(s), code: s.student_code } : null, messages, apps });
}));
router.post('/agents/:id/chat', upload.array('files', 5), handle(async (req, res) => {
  const { a, s } = await loadThread(req, req.body?.student_id);
  if (a.status !== 'Active') throw bad('This agent has no active login');
  const first = !(await A.chatUnread(a._id, 'agent', s?._id ?? null));
  const m = await A.chatSend(a, { sender: 'staff', userId: req.user!.id, name: req.user!.name }, req.body ?? {}, (req.files as Express.Multer.File[]) ?? []);
  if (isAdmin(req)) await A.chatRead(a._id, 'staff', s?._id);
  if (first) await notifyAgent(a._id, `New message from ${req.user!.name}${s ? ` about ${fullName(s)}` : ''}`, `/chat?student=${s?._id ?? 'general'}`, { agent: a });
  res.json({ id: String(m._id) });
}));
router.get('/agents/:id/chat/files/:fid/open', handle(async (req, res) => {
  const f = await A.chatFile(req.params.fid);
  if (!f || f.agentId !== req.params.id) throw notFound('File');
  await loadThread(req, f.studentId);
  res.json({ url: fileUrl(f.file) });
}));

// ---------- bank account: the full number only for those who pay the commission, and every look is recorded ----------
router.get('/agents/:id/bank', handle(async (req, res) => {
  officeOnly(req);
  const a = await load(req), bank = A.openBank(a);
  if (!bank) throw notFound('Bank details');
  await audit(req, 'View sensitive', 'Agent', a._id, `Bank details of ${a.company_name}`);
  res.json({ ...bank, ...A.bankInfo(a) });
}));

// ---------- commission entries ----------
async function readCommission(a: IAgent, b: Record<string, unknown>) {
  const errors: Record<string, string> = {};
  const amount = num(b.amount), status = COMMISSION_STATUS.find((s) => s === b.status) ?? 'Pending', student_id = oid(b.student_id);
  if (!clean(b.title)) errors.title = 'Write what this commission is for';
  if (amount === undefined || amount <= 0 || amount > 1e9) errors.amount = 'Enter the amount';
  if (!/^[A-Z]{3}$/.test(String(b.currency ?? ''))) errors.currency = 'Choose the currency';
  if (b.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.date))) errors.date = 'Enter a valid date';
  if (student_id && !(await Student.exists({ _id: student_id, agent_id: a._id, is_deleted: false }))) errors.student_id = 'Choose a student of this agent';
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields', { errors });
  return { title: clean(b.title, 150), university: clean(b.university, 150), amount, currency: String(b.currency), status, student_id: student_id ?? undefined, date: b.date ? String(b.date) : istDate(), note: clean(b.note, 500) };
}
async function storeFile(a: IAgent, f?: Express.Multer.File) {
  if (!f) return {};
  const { mime } = checkFile(f, ALLOWED, 10);
  const up = await uploadBuffer(f, `agents/${a._id}/commission`);
  return { file: { url: up.url, public_id: up.publicId, resource_type: up.resourceType, name: f.originalname.slice(0, 150), mime } };
}
const money = (c: { currency: string; amount: number }) => `${c.currency} ${c.amount.toLocaleString('en-IN')}`;
router.post('/agents/:id/commissions', requireCloudinary, upload.single('file'), handle(async (req, res) => {
  officeOnly(req);
  const a = await load(req), d = await readCommission(a, req.body ?? {});
  const c = await new AgentCommission({ ...d, ...(await storeFile(a, req.file)), agent_id: a._id, created_by: req.user!.id }).save();
  await audit(req, 'Create', 'AgentCommission', c._id, `${a.company_name}: ${money(c)}`, null, d);
  await notifyAgent(a._id, `Commission added: ${c.title}, ${money(c)} (${c.status})`, '/commission', { agent: a });
  res.json({ id: String(c._id) });
}));
async function loadCommission(req: AuthRequest) {
  const c = await AgentCommission.findOne({ _id: oid(req.params.cid), is_deleted: false });
  const a = c && (await Agent.findOne({ $and: [{ _id: c.agent_id }, scope(req)] }));
  if (!c || !a) throw notFound('Commission');
  return { c, a };
}
router.put('/agent-commissions/:cid', requireCloudinary, upload.single('file'), handle(async (req, res) => {
  officeOnly(req);
  const { c, a } = await loadCommission(req);
  const before = { status: c.status, amount: c.amount, currency: c.currency };
  const d = await readCommission(a, req.body ?? {});
  c.set({ ...d, student_id: d.student_id, ...(await storeFile(a, req.file)), updated_by: req.user!.id }); await c.save();
  await audit(req, 'Update', 'AgentCommission', c._id, `${a.company_name}: ${money(c)}`, before, d);
  if (before.status !== c.status || before.amount !== c.amount || before.currency !== c.currency) await notifyAgent(a._id, `Commission updated: ${c.title}, ${money(c)} (${c.status})`, '/commission', { agent: a });
  res.json({ ok: true });
}));
router.delete('/agent-commissions/:cid', handle(async (req, res) => {
  officeOnly(req);
  const { c, a } = await loadCommission(req);
  if (c.status === 'Paid' && !isAdmin(req)) throw bad('Only an Admin can delete a paid commission');
  c.set({ is_deleted: true, updated_by: req.user!.id }); await c.save();
  await audit(req, 'Delete', 'AgentCommission', c._id, `${a.company_name}: ${money(c)}`);
  res.json({ ok: true });
}));
router.get('/agent-commissions/:cid/open', handle(async (req, res) => {
  const { c } = await loadCommission(req);
  if (!c.file) throw notFound('File');
  res.json({ url: fileUrl(c.file) });
}));

// ---------- invoices: the permissions of the student invoices ("fees") ----------
router.get('/agents/:id/invoices', handle(async (req, res) => {
  need(req, 'fees', 'view');
  const a = await load(req);
  const students = await Student.find({ agent_id: a._id, is_deleted: false }).select('first_name middle_name last_name').lean();
  const [rows, apps, names, N] = await Promise.all([AgentInvoice.find({ agent_id: a._id, is_deleted: false }).sort({ createdAt: -1 }),
    Application.find({ student_id: { $in: students.map((s) => s._id) }, is_deleted: false }).sort({ createdAt: -1 }).select('application_code university_id student_id').lean(), userNames(), workNames()]);
  res.json({ rows: rows.map((i) => INV.staffOut(i, (id) => nameIn(names, id))), can_add: can(req.user!.role, 'fees', 'add'), ready: a.status === 'Active' && !!a.signed_at, gst_rate: GST_RATE, gstin_set: !!(await companyGstin()), bank_set: !!(await companyBank()),
    kinds: INV.KIND_LABEL, states: STATES, pos: INV.posOf(a), gstin: INV.gstinOf(a),
    applications: apps.map((x) => ({ id: String(x._id), label: `${fullName(students.find((s) => String(s._id) === String(x.student_id))!)}: ${N.name(x.university_id) || 'University'} (${x.application_code})` })) });
}));
router.post('/agents/:id/invoices', handle(async (req, res) => {
  need(req, 'fees', 'add');
  const a = await load(req);
  const inv = await INV.create(a, req.body ?? {}, req.user!.id, async (id) => {
    const x = await Application.findOne({ _id: id, is_deleted: false }).lean(), s = x && (await Student.findOne({ _id: x.student_id, agent_id: a._id, is_deleted: false }).lean());
    return x && s ? { ...x, label: `${plainCode(x.application_code)}, ${fullName(s)}` } : null;
  });
  await audit(req, 'Create', 'AgentInvoice', inv._id, `${a.company_name}: ${inv.invoice_no} ${inv.total}`);
  res.json({ id: String(inv._id), invoice_no: inv.invoice_no, total: inv.total });
}));
async function loadInvoice(req: AuthRequest, action: string) {
  need(req, 'fees', action);
  const inv = await AgentInvoice.findOne({ _id: oid(req.params.iid), is_deleted: false });
  if (!inv) throw notFound('Invoice');
  return { inv, a: await load(req, inv.agent_id) };
}
router.post('/agent-invoices/:iid/:action(paid|reject|cancel)', handle(async (req, res) => {
  const { inv, a } = await loadInvoice(req, 'add'), b = req.body ?? {}, by = req.user!.id, before = { status: inv.status };
  const row = req.params.action === 'paid' ? await INV.markPaid(inv, b, by) : inv;
  if (req.params.action === 'reject') await INV.rejectProof(inv, clean(b.reason, 300), by);
  if (req.params.action === 'cancel') await INV.cancel(inv, clean(b.reason, 300), by);
  await audit(req, 'Update', 'AgentInvoice', inv._id, `${a.company_name}: ${inv.invoice_no}`, before, { status: row.status, receipt_no: row.receipt_no, reason: clean(b.reason, 300) });
  res.json({ ok: true, receipt_no: row.receipt_no ?? null });
}));
router.get('/agent-invoices/:iid/:doc(invoice|receipt).pdf', handle(async (req, res) => {
  const { inv } = await loadInvoice(req, 'view');
  if (req.params.doc === 'invoice') sendPdf(res, await INV.pdf(inv), inv.invoice_no); else sendPdf(res, await INV.receipt(inv), String(inv.receipt_no));
}));
router.get('/agent-invoices/:iid/proofs/:pid/open', handle(async (req, res) => {
  const { inv } = await loadInvoice(req, 'view');
  const p = inv.proofs.find((x) => String(x._id) === req.params.pid);
  if (!p) throw notFound('File');
  res.json({ url: fileUrl(p.file) });
}));

// ---------- commission structure ----------
function readRates(b: Record<string, unknown>) {
  const errors: Record<string, string> = {};
  const university = clean(b.university, 200), country = clean(b.country, 80);
  if (!university) errors.university = 'University / institution is required';
  if (!country) errors.country = 'Country is required';
  const bachelor = A.readRate(b.bachelor, 'bachelor_value'), master = A.readRate(b.master, 'master_value');
  if (!bachelor && !master) errors.bachelor_value = 'Enter the commission';
  if (Object.keys(errors).length) throw bad('Please fix the highlighted fields', { errors });
  return { university, country, bachelor, master, note: clean(b.note, 500) };
}
router.get('/commission-structure', handle(async (req, res) => res.json({ rows: (await CommissionRate.find({ is_deleted: false }).sort({ country: 1, university: 1 })).map(A.rateOut), can_edit: isAdmin(req) })));
const same = (d: { university?: string; country?: string }, not?: unknown) => CommissionRate.exists({ is_deleted: false, university: new RegExp(`^${escRx(d.university!)}$`, 'i'), country: new RegExp(`^${escRx(d.country!)}$`, 'i'), ...(not ? { _id: { $ne: not } } : {}) });
router.post('/commission-structure', handle(async (req, res) => {
  adminOnly(req);
  const d = readRates(req.body ?? {});
  if (await same(d)) throw fieldErr('university', 'This university is already in the list. Change the existing row.');
  const r = await new CommissionRate({ ...d, updated_by: req.user!.id }).save();
  await audit(req, 'Create', 'CommissionRate', r._id, d.university, null, d);
  res.json({ id: String(r._id) });
}));
router.put('/commission-structure/:rid', handle(async (req, res) => {
  adminOnly(req);
  const r = await CommissionRate.findOne({ _id: oid(req.params.rid), is_deleted: false });
  if (!r) throw notFound('Row');
  const d = readRates(req.body ?? {}), before = A.rateOut(r);
  if (await same(d, r._id)) throw fieldErr('university', 'This university is already in the list. Change the existing row.');
  r.set({ ...d, updated_by: req.user!.id }); await r.save();
  await audit(req, 'Update', 'CommissionRate', r._id, d.university, before, d);
  res.json({ ok: true });
}));
router.delete('/commission-structure/:rid', handle(async (req, res) => {
  adminOnly(req);
  const r = await CommissionRate.findOne({ _id: oid(req.params.rid), is_deleted: false });
  if (!r) throw notFound('Row');
  r.set({ is_deleted: true, updated_by: req.user!.id }); await r.save();
  await audit(req, 'Delete', 'CommissionRate', r._id, r.university);
  res.json({ ok: true });
}));

export default router;
