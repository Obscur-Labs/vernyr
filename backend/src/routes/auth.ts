import { Router, Response } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { body, validationResult } from 'express-validator';
import mongoose from 'mongoose';
import User, { USERNAME_RE, type IUser } from '../models/User';
import PortalAccount, { type IPortalAccount } from '../models/PortalAccount';
import AuthCode from '../models/AuthCode';
import { CodeError, cancelCodes, checkCode, issueCode, maskEmail, resendCode, useCode } from '../services/authCodes';
import { passwordProblem } from '../services/passwords';
import { sendSecurity } from '../services/email';
import { managerFor } from '../services/students';
import Student from '../models/Student';
import University from '../models/University';
import { Country, Intake } from '../models/Master';
import { nextCode } from '../models/Timeline';
import { authenticate, can, AuthRequest, type StaffClaims } from '../middleware/auth';
import { invalidateUser, loadPrincipal } from '../services/access';
import {
  credentialConflict,
  findAccountByCredential,
  findAccountDocById,
} from '../services/accounts';
import { logActivity } from '../utils/activityLog';
import { clientError } from '../utils/mongoErrors';
import { serverError } from '../utils/httpError';
import { loginLimiter, signupLimiter, lookupLimiter } from '../middleware/rateLimit';
import { LOCKED, THREE, Try, deviceName, knownDevice, loginId, passwordOk, record, rememberDevice, staffDevice, type Who } from '../services/loginGuard';
import { matchStep, newSecret, otpauth } from '../services/totp';
import { decrypt, encrypt } from '../services/crm';
import QRCode from 'qrcode';

const router = Router();

/** `remember` = 7 days (JWT_EXPIRES_IN), otherwise 12 hours: the client's session lengths. */
const signToken = (user: { _id: unknown; role: string; name: string }, remember = true, claims: StaffClaims = {}) =>
  jwt.sign(
    { id: user._id, role: user.role, name: user.name, ...claims },
    env.jwtSecret,
    { expiresIn: (remember ? env.jwtExpiresIn : '12h') as SignOptions['expiresIn'] },
  );

const studentIdOf = (doc: unknown) => {
  const id = (doc as { studentId?: unknown }).studentId;
  return id ? String(id) : null;
};

type AccountDoc = IUser | IPortalAccount;
type App = 'crm' | 'portal' | 'partner';
const appOf = (v: unknown): App | null => (v === 'crm' || v === 'portal' || v === 'partner' ? v : null);

/** The doors of the CRM: each opens only for its own role, and the Super Admin has a page of its own. */
const DOORS = { admin: 'Admin', manager: 'Manager', counsellor: 'Counsellor', super: 'Super Admin' } as const;
type Door = keyof typeof DOORS;
const doorOf = (v: unknown): Door | null => (typeof v === 'string' && Object.prototype.hasOwnProperty.call(DOORS, v) ? (v as Door) : null);

const GENERIC = `Invalid login or password. ${THREE}`;
type Found = NonNullable<Awaited<ReturnType<typeof findAccountByCredential>>>;
const isSuper = (f: Found) => f.kind === 'staff' && !!(f.doc as IUser).is_super_admin;

/** Each app signs in only its own kind of account, with the same answer either way so nothing leaks. `door` null: forgot password. */
function belongsTo(app: App, door: Door | null, found: Found, byEmail: boolean) {
  const role = found.doc.role as string;
  if (app === 'portal') return found.kind === 'portal' && role === 'student';
  if (app === 'partner') return found.kind === 'portal' && role === 'university';
  if (found.kind !== 'staff') return false;
  if (door === null) return !isSuper(found) || byEmail;
  return door === 'super' ? isSuper(found) && byEmail : !isSuper(found);
}
const whoIs = (app: App, identifier: string, f: Found | null): Who => ({ app, identifier, kind: !f ? 'unknown' : isSuper(f) ? 'super' : f.kind === 'staff' ? 'staff' : f.doc.role === 'university' ? 'university' : 'student',
  ...(f ? { id: f.doc._id, name: f.doc.name, role: f.doc.role, email: f.doc.email } : {}) });

async function signedIn(req: AuthRequest, res: Response, user: AccountDoc, remember: boolean, claims: StaffClaims = {}, extra: Record<string, unknown> = {}) {
  const token = signToken(user, remember, claims);
  logActivity(req, {
    action: 'login', entity: 'Auth', entityId: user._id,
    actorId: user._id.toString(), actorName: user.name, actorRole: user.role,
    label: `Signed in as ${user.username ?? user.email}`,
  });
  const principal = await loadPrincipal(user._id.toString());
  res.json({
    ...extra,
    token,
    user,
    studentId: studentIdOf(user),
    access: principal && {
      presetKey: principal.presetKey,
      presetName: principal.presetName,
      fullAccess: principal.fullAccess,
      permissions: principal.permissions,
    },
  });
}

const codeFailed = (res: Response, err: unknown) => {
  if (err instanceof CodeError) { res.status(err.status).json({ message: err.message }); return true; }
  return false;
};

// POST /api/auth/login: staff (crm, with the `door` of their role), and students (portal)
router.post('/login', loginLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  const app = appOf(req.body?.app);
  // universities have their own login with their own rules (POST /api/university/auth/login)
  if (!app || app === 'partner') { res.status(400).json({ message: 'Please reload the page and log in again' }); return; }
  const door = app === 'crm' ? doorOf(req.body.door) : null;
  if (app === 'crm' && !door) { res.status(400).json({ message: 'Choose your role first: Admin, Manager or Counsellor. If you do not see it, reload the page.' }); return; }
  // an email or a username and nothing else: no mobile number, no code, no object
  const ident = loginId(req.body.identifier, door === 'super' ? 'email' : undefined);
  if (!ident) { res.status(400).json({ message: door === 'super' ? 'Enter your email address' : 'Enter a valid email or username' }); return; }
  const { password } = req.body;
  if (typeof password !== 'string' || !password) { res.status(400).json({ message: 'Enter your password' }); return; }
  const remember = req.body.remember !== false;

  try {
    if (req.body.hp) { res.status(401).json({ message: GENERIC }); return; } // honeypot: a hidden field only bots fill in
    const any = await findAccountByCredential(ident);
    const found = any && belongsTo(app, door, any, ident.includes('@')) ? any : null;
    const who = whoIs(app, ident, found);
    const t = new Try(req, who, door === 'super' && found ? await knownDevice(found.doc._id, req.body.device) : undefined);
    if (!(await t.take())) { res.status(423).json({ message: LOCKED }); return; }
    if (!(await passwordOk(password, found?.doc.password)) || !found) {
      const last = await t.wrong();
      logActivity(req, { action: 'login_failed', entity: 'Auth', actorName: ident, label: `Failed sign-in for ${ident}` });
      res.status(last ? 423 : 401).json({ message: last ? LOCKED : GENERIC }); return;
    }
    const user = found.doc;

    if (door === 'super') {
      await t.release();
      const otpId = await issueCode({ accountId: user._id, email: user.email!, purpose: 'super_login', app: 'crm' });
      await record(req, who, 'code_sent');
      res.json({ superStep: 'email', otpId, masked: maskEmail(user.email!) });
      return;
    }
    if (door) {
      if (user.role !== door) {
        await t.release(); await record(req, who, 'wrong_role');
        res.status(403).json({ message: `This login is only for a ${DOORS[door]}. Please choose your own role.` }); return;
      }
      const d = await staffDevice(req, user, req.body.device);
      if (d.status !== 'Approved') {
        await t.release(); await record(req, who, d.status === 'Blocked' ? 'blocked_device' : 'new_device');
        res.status(403).json(d.status === 'Blocked' ? { message: 'The Super Admin blocked this system. You cannot log in from here.' }
          : { code: 'device_pending', device: d.key, message: 'This is a new system. Your login is waiting for the approval of the Super Admin.' }); return;
      }
      await t.ok(); await record(req, who, 'ok');
      await signedIn(req, res, user, remember, { dv: d.id });
      return;
    }

    await t.ok();
    // First login of a student with an unconfirmed email: confirm it once with a 6-digit code (client rule)
    if (user.role === 'student' && user.email && !user.emailVerifiedAt) {
      const otpId = await issueCode({ accountId: user._id, email: user.email, purpose: 'login', app, remember });
      await record(req, who, 'code_sent');
      res.json({ otpRequired: true, otpId, masked: maskEmail(user.email) });
      return;
    }
    await record(req, who, 'ok');
    await signedIn(req, res, user, remember);
  } catch (err) {
    if (!codeFailed(res, err)) serverError(res, err);
  }
});

// ---------- Super Admin: password, then the email code, then Google Authenticator. Every time. ----------
const superTicket = (id: unknown) => jwt.sign({ sid: String(id), typ: 'super_totp' }, env.jwtSecret, { expiresIn: '10m' });
const superDoc = (id: unknown) => User.findOne({ _id: id, is_super_admin: true, isActive: true }).select('+totp_enc +totp_step');
/** Wrong codes count like wrong passwords: the third one locks the login. */
async function superTry(req: AuthRequest, res: Response, u: IUser) {
  const t = new Try(req, { app: 'crm', kind: 'super', identifier: String(u.email), id: u._id, name: u.name, role: 'super admin', email: u.email }, await knownDevice(u._id, req.body.device));
  if (await t.take()) return t;
  res.status(423).json({ message: LOCKED });
  return null;
}
router.post('/super/email', loginLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const id = req.body?.otpId;
    const row = typeof id === 'string' && mongoose.isValidObjectId(id) ? await AuthCode.findOne({ _id: id, purpose: 'super_login' }).select('accountId').lean() : null;
    const u = row && (await superDoc(row.accountId));
    if (!u) { res.status(400).json({ message: 'The code has expired. Please log in again.' }); return; }
    const t = await superTry(req, res, u);
    if (!t) return;
    try { await checkCode(id, req.body.code, 'super_login'); } catch (e) {
      if (e instanceof CodeError && e.message.startsWith('Wrong code') && (await t.wrong('wrong_code'))) { res.status(423).json({ message: LOCKED }); return; }
      if (!(e instanceof CodeError && e.message.startsWith('Wrong code'))) await t.release();
      throw e;
    }
    await t.release();
    if (u.totp_on) { res.json({ superStep: 'totp', ticket: superTicket(u._id) }); return; }
    // the first time: the QR code to scan with Google Authenticator
    const secret = newSecret();
    u.totp_enc = encrypt(secret); await u.save();
    res.json({ superStep: 'totp', ticket: superTicket(u._id), setup: { secret, qr: await QRCode.toDataURL(otpauth(secret, String(u.email)), { margin: 1, width: 220 }) } });
  } catch (err) {
    if (!codeFailed(res, err)) serverError(res, err);
  }
});
router.post('/super/totp', loginLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    let sid: string | undefined;
    try { const k = jwt.verify(String(req.body?.ticket ?? ''), env.jwtSecret) as { sid?: string; typ?: string }; if (k.typ === 'super_totp') sid = k.sid; } catch { /* expired */ }
    const u = sid ? await superDoc(sid) : null, secret = decrypt(u?.totp_enc);
    if (!u || !secret) { res.status(400).json({ message: 'This took too long. Please log in again.' }); return; }
    const t = await superTry(req, res, u);
    if (!t) return;
    const step = matchStep(secret, req.body.code);
    // a code works once, also when two requests arrive together
    const used = step !== null && (await User.updateOne({ _id: u._id, $or: [{ totp_step: null }, { totp_step: { $lt: step } }] }, { totp_step: step, totp_on: true })).modifiedCount === 1;
    if (!used) {
      const last = await t.wrong('wrong_code');
      res.status(last ? 423 : 400).json({ message: last ? LOCKED : `Wrong code. Enter the 6 digits that Google Authenticator shows now. ${THREE}` }); return;
    }
    await t.ok();
    const device = await rememberDevice(req, u._id, req.body.device);
    await record(req, { app: 'crm', kind: 'super', identifier: String(u.email), id: u._id, name: u.name, role: 'super admin' }, 'ok');
    await signedIn(req, res, (await User.findById(u._id))!, false, { dv: 'super', sa: true }, device ? { device } : {});
    if (device) await sendSecurity({ to: String(u.email), subject: 'New system on your Vernyr Super Admin login', text: `Your Super Admin account was opened on a new system.\n\nSystem: ${deviceName(req)}\nIP: ${req.ip}\n\nIf this was not you, change your password now.` }).catch(() => {});
  } catch (err) {
    if (!codeFailed(res, err)) serverError(res, err);
  }
});

// POST /api/auth/otp { otpId, code }: second step of a first login
router.post('/otp', loginLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const row = await checkCode(req.body.otpId, req.body.code, 'login');
    const found = await findAccountDocById(row.accountId.toString());
    if (!found || found.kind !== 'portal' || found.doc.isActive === false) { res.status(400).json({ message: 'Please log in again.' }); return; }
    found.doc.emailVerifiedAt = found.doc.emailVerifiedAt ?? new Date();
    await found.doc.save();
    invalidateUser(found.doc._id.toString());
    await record(req, whoIs(found.doc.role === 'university' ? 'partner' : 'portal', String(found.doc.email), found), 'ok');
    await signedIn(req, res, found.doc, row.remember);
  } catch (err) {
    if (!codeFailed(res, err)) serverError(res, err);
  }
});

// POST /api/auth/otp/resend { otpId, app }
router.post('/otp/resend', loginLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const row = await AuthCode.findById(String(req.body.otpId ?? '')).lean().catch(() => null);
    const found = row && (await findAccountDocById(row.accountId.toString()));
    if (!found || !found.doc.email) { res.status(400).json({ message: 'Please start again.' }); return; }
    await resendCode(req.body.otpId, found.doc.email, appOf(req.body.app) ?? 'crm');
    res.json({ ok: true });
  } catch (err) {
    if (!codeFailed(res, err)) serverError(res, err);
  }
});

// POST /api/auth/forgot { identifier, app }: a 6-digit code by email. Same answer whether or not the account exists.
router.post('/forgot', signupLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  const message = 'If this account is registered, we have emailed a 6-digit code. It is valid for 10 minutes.';
  const credential = loginId(req.body.identifier ?? req.body.email);
  const app = appOf(req.body.app) ?? 'crm';
  try {
    const found = credential ? await findAccountByCredential(credential) : null;
    // the code goes to the email on file; staff without one ask their Admin to set a new password
    const ok = found && belongsTo(app, null, found, credential!.includes('@')) && found.doc.email;
    const otpId = ok
      ? await issueCode({ accountId: found.doc._id, email: found.doc.email!, purpose: 'reset', app })
      : new mongoose.Types.ObjectId().toString();
    res.json({ otpId, message });
  } catch (err) {
    if (err instanceof CodeError && err.status === 429) { res.status(429).json({ message: err.message }); return; }
    if (err instanceof CodeError) { res.json({ otpId: new mongoose.Types.ObjectId().toString(), message }); return; }
    serverError(res, err);
  }
});

// POST /api/auth/reset { otpId, code, password }
router.post('/reset', loginLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  const password = String(req.body.password ?? '');
  try {
    // the emailed code is checked first, so the password rules cannot be used to probe accounts
    const row = await checkCode(req.body.otpId, req.body.code, 'reset', true);
    const found = await findAccountDocById(row.accountId.toString());
    if (!found) { res.status(400).json({ message: 'The code has expired. Please request a new one.' }); return; }
    const user = found.doc;
    const rule = passwordProblem(password, found.kind, [user.username, user.email, user.name]);
    if (rule) { res.status(400).json({ message: rule }); return; }
    if (await user.comparePassword(password)) {
      res.status(400).json({ message: 'New password cannot be the same as your current password' }); return;
    }
    if (!(await useCode(row))) { res.status(400).json({ message: 'The code has expired. Please request a new one.' }); return; }

    user.password = password;
    user.emailVerifiedAt = user.emailVerifiedAt ?? new Date(); // the code reached this email
    // a login locked for 24 hours stays locked: only the Super Admin opens it earlier
    user.passwordChangedAt = new Date(); // signs out every other session
    await user.save();
    await cancelCodes(user._id, 'reset');
    invalidateUser(user._id.toString());
    logActivity(req, { action: 'password_reset', entity: 'User', entityId: user._id, actorId: user._id.toString(), actorName: user.name, label: 'Reset their password with an email code' });
    res.json({ message: 'Your password has been changed. Please log in.' });
  } catch (err) {
    if (!codeFailed(res, err)) serverError(res, err);
  }
});

// GET /api/auth/me
router.get('/me', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const found = await findAccountDocById(req.user!.id);
    if (!found) { res.status(404).json({ message: 'User not found' }); return; }

    const p = req.principal!;
    // `toObject()` skips the toJSON transform that strips the hash, and the
    // document was loaded with `+password`. Serialise through toJSON instead.
    res.json({
      ...(found.doc.toJSON() as Record<string, unknown>),
      studentId: studentIdOf(found.doc),
      access: {
        presetKey: p.presetKey,
        presetName: p.presetName,
        fullAccess: p.fullAccess,
        permissions: p.permissions,
      },
    });
  } catch (err) {
    serverError(res, err);
  }
});

/** POST /api/auth/register — create a staff account for someone else. */
router.post('/register', authenticate, can('members', 'create'), [
  body('name').notEmpty().trim(),
  body('username').optional().trim().toLowerCase().matches(USERNAME_RE),
  body('email').optional().isEmail().normalizeEmail(),
  body('password').isLength({ min: 6 }),
  body('role').optional().isIn(['admin', 'counsellor']).withMessage('A member is an admin or a counsellor'),
], async (req: AuthRequest, res: Response): Promise<void> => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) { res.status(400).json({ errors: errors.array() }); return; }

  const { name, username, email, password, role } = req.body;
  if (role === 'admin' && !req.principal!.isSuper) { res.status(403).json({ message: 'Only a Super Admin can add an Admin' }); return; }
  try {
    const conflict = await credentialConflict({ username, email });
    if (conflict) { res.status(409).json({ message: conflict }); return; }

    const user = await User.create({ name, username, email, password, role: role || 'counsellor' });
    res.status(201).json({ user });
  } catch (err) {
    const known = clientError(err);
    if (known) { res.status(known.status).json({ message: known.message }); return; }
    serverError(res, err);
  }
});

/** The client's default study countries, used until the catalogue has universities. */
const DEFAULT_COUNTRIES = ['France', 'Italy', 'Spain', 'Netherlands', 'Finland', 'Sweden', 'Ireland', 'Germany', 'China'];
/** Intakes: Jan, Feb and Sep for this year and the next three (client rule), from the current month on. */
function intakeOptions() {
  const now = new Date(); const out: string[] = [];
  for (let y = now.getFullYear(); y <= now.getFullYear() + 3; y++) {
    for (const [m, label] of [[1, 'Jan'], [2, 'Feb'], [9, 'Sep']] as const) {
      if (y > now.getFullYear() || m >= now.getMonth() + 1) out.push(`${label} ${y}`);
    }
  }
  return out;
}

// GET /api/auth/config: what the student sign-up form offers
router.get('/config', lookupLimiter, async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const fromCatalogue = (await Country.find({ _id: { $in: await University.distinct('country_id', { is_deleted: false }) } }).select('name').lean()).map((c) => c.name).sort();
    res.json({ signup: true, countries: fromCatalogue.length ? fromCatalogue : DEFAULT_COUNTRIES, intakes: intakeOptions() });
  } catch (err) {
    serverError(res, err);
  }
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max = 100) => String(v ?? '').trim().slice(0, max);

// POST /api/auth/signup: the student creates an account, then confirms the email with a 6-digit code (POST /auth/otp)
router.post('/signup', signupLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  const b = req.body ?? {};
  if (b.hp) { res.status(400).json({ message: 'Please check the form.' }); return; }
  const first = str(b.first_name, 50), last = str(b.last_name, 50);
  const email = str(b.email, 120).toLowerCase();
  const cc = /^\+\d{1,4}$/.test(str(b.country_code, 5)) ? str(b.country_code, 5) : '+91';
  const phoneDigits = str(b.phone, 20).replace(/\D/g, '');
  const password = String(b.password ?? '');
  const age = ['adult', 'minor', 'child'].includes(b.age_group) ? b.age_group : 'adult';

  const errors: Record<string, string> = {};
  if (!first) errors.first_name = 'Enter your first name';
  if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email';
  if (phoneDigits.length < 6 || phoneDigits.length > 15) errors.phone = 'Enter a valid mobile number';
  const pwProblem = passwordProblem(password, 'portal', [first, last, email]);
  if (pwProblem) errors.password = pwProblem;
  if (age === 'minor') {
    if (!str(b.guardian_name)) errors.guardian_name = 'Enter the parent / guardian name';
    if (!EMAIL_RE.test(str(b.guardian_email, 120))) errors.guardian_email = 'Enter the parent / guardian email';
    if (!b.guardian_consent) errors.guardian_consent = 'Your parent / guardian must agree';
  }
  if (!b.consent_terms) errors.consent_terms = 'Required';
  if (!b.consent_comm) errors.consent_comm = 'Required';
  if (age === 'child') { res.status(400).json({ message: 'Students under 13 cannot create an account. Please ask your parent to contact Vernyr.' }); return; }
  if (Object.keys(errors).length) { res.status(400).json({ message: 'Please check the highlighted fields.', errors }); return; }

  try {
    const conflict = await credentialConflict({ email });
    if (conflict) { res.status(409).json({ message: 'An account with this email already exists. Please log in or use Forgot password.', errors: { email: 'Already registered' } }); return; }
    const phone = `${cc}${phoneDigits}`;
    if (await PortalAccount.exists({ phone })) { res.status(409).json({ message: 'This mobile number is already registered. Please log in.', errors: { phone: 'Already registered' } }); return; }

    const name = [first, last].filter(Boolean).join(' ');
    // The client's portal makes a lead account here (converted later by the counsellor); that moves with the portal port (PORTING.md)
    const [countryDoc, intakeDoc] = await Promise.all([
      b.country ? Country.findOne({ name: str(b.country, 60) }).select('_id').lean() : null,
      b.intake ? Intake.findOne({ name: str(b.intake, 20) }).select('_id').lean() : null,
    ]);
    const student = await Student.create({
      student_code: await nextCode('S'),
      first_name: first, last_name: last || undefined, email, country_code: cc, phone: phoneDigits, phone_normalised: phoneDigits.slice(-10),
      whatsapp: b.is_whatsapp ? phoneDigits : undefined, status: 'Active', manager_id: await managerFor(undefined),
      prefs: { country_ids: countryDoc ? [countryDoc._id] : [], intake_id: intakeDoc?._id, languages: [] },
      signup: {
        source: b.walkin ? 'walkin' : 'portal',
        isWhatsapp: !!b.is_whatsapp,
        ageGroup: age,
        guardian: age === 'minor' ? { name: str(b.guardian_name), relation: str(b.guardian_relation, 30), email: str(b.guardian_email, 120).toLowerCase(), consent: true } : undefined,
        consents: { terms: true, comm: true, marketing: !!b.consent_marketing, at: new Date(), ip: req.ip },
        referralCode: str(b.referral_code, 12) || undefined,
        promoCode: str(b.promo_code, 20) || undefined,
      },
    });
    const user = await PortalAccount.create({ name, email, phone, password, role: 'student', studentId: student._id, presetKey: 'student', isActive: true });
    student.user_id = user._id as typeof student.user_id;
    await student.save();
    logActivity(req, {
      action: 'register', entity: 'Student', entityId: student._id,
      actorId: user._id.toString(), actorName: user.name, actorRole: user.role,
      label: `Signed up on the portal as ${email}`,
    });
    const otpId = await issueCode({ accountId: user._id, email, purpose: 'login', app: 'portal', remember: true });
    res.status(201).json({ otpId, masked: maskEmail(email) });
  } catch (err) {
    if (codeFailed(res, err)) return;
    const known = clientError(err);
    if (known) { res.status(known.status).json({ message: known.message }); return; }
    serverError(res, err, 'Server error during sign-up');
  }
});

// GET /api/auth/username-available?username=…
router.get('/username-available', lookupLimiter, async (req: AuthRequest, res: Response): Promise<void> => {
  const username = String(req.query.username ?? '').trim().toLowerCase();
  if (!USERNAME_RE.test(username)) { res.json({ available: false, reason: 'invalid' }); return; }
  try {
    res.json({ available: !(await credentialConflict({ username })) });
  } catch (err) {
    serverError(res, err);
  }
});

// POST /api/auth/change-password
router.post('/change-password', authenticate, loginLimiter, [
  body('currentPassword').notEmpty(),
  body('newPassword').isLength({ min: 6 }),
], async (req: AuthRequest, res: Response): Promise<void> => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) { res.status(400).json({ errors: errors.array() }); return; }

  const { currentPassword, newPassword } = req.body;
  try {
    const found = await findAccountDocById(req.user!.id);
    if (!found) { res.status(404).json({ message: 'User not found' }); return; }

    const { doc: user } = found;
    if (!(await user.comparePassword(currentPassword))) {
      res.status(401).json({ message: 'Current password is incorrect' }); return;
    }
    user.password = newPassword;
    await user.save();
    invalidateUser(user._id.toString());

    logActivity(req, {
      action: 'password_reset', entity: 'User', entityId: user._id,
      label: 'Changed their own password',
    });
    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    serverError(res, err);
  }
});

export default router;
