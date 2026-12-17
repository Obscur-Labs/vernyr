import { Router } from 'express';
import type { Types } from 'mongoose';
import { authenticate, staffOnly, type AuthRequest } from '../middleware/auth';
import User from '../models/User';
import { DEVICE_STATUS, LOGIN_RESULTS, LoginDevice, LoginGuard, LoginRecord } from '../models/Security';
import { audit } from '../models/Audit';
import { bad, clean, escRx, fieldErr, handle, nameIn, notFound, oid, userNames } from '../services/crm';
import { needSuper } from '../services/console';
import { loginId, unlock } from '../services/loginGuard';
import { passwordProblem } from '../services/passwords';
import { credentialConflict } from '../services/accounts';
import { invalidateUser } from '../services/access';
import { sendSecurity } from '../services/email';

/** Login security, for the Super Admin only: new systems to approve, locked logins, every login, and the Super Admin accounts. */
const router = Router();
router.use(authenticate, staffOnly, (req: AuthRequest, res, next) => handle(async (r) => { await needSuper(r); next(); })(req, res));

router.get('/', handle(async (_req, res) => {
  const now = new Date();
  const [devices, locks, names, users, supers] = await Promise.all([LoginDevice.find().sort({ createdAt: -1 }).limit(500).lean(), LoginGuard.find({ locked_until: { $gt: now } }).sort({ updatedAt: -1 }).limit(300).lean(), userNames(),
    User.find().select('role is_super_admin isActive').lean(), User.find({ is_super_admin: true }).select('name email isActive totp_on createdAt').sort({ createdAt: 1 }).lean()]);
  const role = new Map(users.map((u) => [String(u._id), u.is_super_admin ? 'Super Admin' : u.role]));
  res.json({
    devices: devices.map((d) => ({ id: String(d._id), user_id: String(d.account_id), user: nameIn(names, d.account_id), role: role.get(String(d.account_id)) ?? '', status: d.status, device_kind: d.device_kind ?? 'computer', label: d.label, ip: d.ip ?? null, last_ip: d.last_ip ?? null, created_at: d.createdAt, last_at: d.last_at ?? null, decided_by: nameIn(names, d.decided_by), decided_at: d.decided_at ?? null })),
    locks: locks.map((g) => ({ id: String(g._id), name: g.name ?? null, identifier: g.identifier, kind: g.kind, app: g.app, ip: g.ip ?? null, until: g.locked_until })),
    supers: supers.map((u) => ({ id: String(u._id), name: u.name, email: u.email ?? null, active: u.isActive, authenticator: !!u.totp_on, created_at: u.createdAt })),
  });
}));
router.get('/logins', handle(async (req, res) => {
  const q = req.query as Record<string, unknown>, f: Record<string, unknown> = {};
  const text = typeof q.q === 'string' ? clean(q.q, 60) : undefined;
  if (text) { const rx = new RegExp(escRx(text), 'i'); f.$or = [{ name: rx }, { identifier: rx }, { ip: rx }, { device: rx }]; }
  if (typeof q.kind === 'string' && q.kind) f.kind = q.kind === 'staff' ? { $in: ['staff', 'super'] } : q.kind === 'agent' ? { $in: ['agent', 'agent_staff'] } : q.kind;
  if (LOGIN_RESULTS.includes(q.result as never)) f.result = q.result; else if (q.result === 'refused') f.result = { $nin: ['ok', 'code_sent'] };
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(q.page)) || 1));
  const [total, rows] = await Promise.all([LoginRecord.countDocuments(f), LoginRecord.find(f).sort({ createdAt: -1 }).skip((page - 1) * 50).limit(50).lean()]);
  res.json({ total, page, size: 50, rows: rows.map((r) => ({ id: String(r._id), at: r.createdAt, kind: r.kind, app: r.app, name: r.name ?? null, role: r.role ?? null, identifier: r.identifier ?? null, result: r.result, device: r.device ?? null, ip: r.ip ?? null })) });
}));
router.post('/devices/:id/:action(approve|block)', handle(async (req, res) => {
  const d = await LoginDevice.findById(oid(req.params.id));
  if (!d) throw notFound('System');
  const status: (typeof DEVICE_STATUS)[number] = req.params.action === 'approve' ? 'Approved' : 'Blocked';
  const u = await User.findById(d.account_id);
  if (!u) throw notFound('User');
  // one computer and one phone: the earlier one of the same kind goes, and may ask again
  const old = status === 'Approved' && !u.is_super_admin ? await LoginDevice.find({ account_id: u._id, device_kind: d.device_kind, status: 'Approved', _id: { $ne: d._id } }) : [];
  if (old.length) await LoginDevice.deleteMany({ _id: { $in: old.map((x) => x._id) } });
  d.set({ status, decided_by: req.user!.id, decided_at: new Date() }); await d.save();
  // a token works only while its system is approved, so a replaced one stops here; after a block every session ends
  if (status === 'Blocked') { u.sessionsEndedAt = new Date(); await u.save(); }
  invalidateUser(String(u._id));
  await audit(req, 'Update', 'LoginDevice', d._id, `${u.name}: ${d.label} (${d.device_kind}) ${status.toLowerCase()}${old.length ? `, in place of ${old.map((x) => x.label).join(', ')}` : ''}`);
  if (status === 'Approved' && u.email) await sendSecurity({ to: u.email, subject: 'Your new device is approved', text: `You can now log in to the Vernyr CRM on this ${d.device_kind}: ${d.label}.${old.length ? ` Your earlier ${d.device_kind} no longer works.` : ''}\n\nIf you did not try to log in there, tell your Super Admin now.` }).catch(() => {});
  res.json({ ok: true });
}));
router.post('/locks/:id/unlock', handle(async (req, res) => {
  const g = await unlock(oid(req.params.id));
  if (!g) throw notFound('Lock');
  await audit(req, 'Update', 'LoginLock', g.account_id ?? g._id, `Unlocked ${g.name ?? g.identifier}`);
  res.json({ ok: true });
}));
/** A Super Admin is always a new account; an Admin, Manager or Counsellor never becomes one. */
router.post('/super-admins', handle(async (req, res) => {
  const b = req.body ?? {}, name = clean(b.name, 100), email = loginId(b.email, 'email'), password = String(b.password ?? '');
  if (!name) throw fieldErr('name', 'Full name is required');
  if (!email) throw fieldErr('email', 'A valid email is required');
  const problem = passwordProblem(password, 'staff', [name, email]) ?? (await credentialConflict({ email }));
  if (problem) throw fieldErr(/email/i.test(problem) && !/Password/.test(problem) ? 'email' : 'password', problem);
  const u = await User.create({ name, email, password, phone: clean(b.mobile, 20), role: 'admin', is_super_admin: true, signing_authority: true, finance: true, emailVerifiedAt: new Date() });
  await audit(req, 'Create', 'User', u._id, `Super Admin ${email}`);
  res.json({ id: String(u._id) });
}));
router.post('/super-admins/:id/deactivate', handle(async (req, res) => {
  const u = await User.findOne({ _id: oid(req.params.id) as Types.ObjectId, is_super_admin: true });
  if (!u) throw notFound('Super Admin');
  if (String(u._id) === req.user!.id) throw bad('You cannot deactivate yourself');
  u.set({ isActive: false, sessionsEndedAt: new Date() }); await u.save();
  invalidateUser(String(u._id));
  await audit(req, 'Update', 'User', u._id, `Super Admin ${u.email} deactivated`);
  res.json({ ok: true });
}));

/** Without a Super Admin nobody can approve a system, so no staff member could log in. */
export async function warnWithoutSuperAdmin() {
  try { if (!(await User.exists({ is_super_admin: true, isActive: true, email: { $ne: null } }))) console.warn('⚠  There is no Super Admin with an email. Staff cannot log in until one approves their system: npm run bootstrap -- --super (add --live for the live database)'); } catch { /* database not ready */ }
}

export default router;
