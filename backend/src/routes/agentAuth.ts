import { Router, type Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import type { AuthRequest } from '../middleware/auth';
import Agent, { type IAgent } from '../models/Agent';
import { agentToken } from '../middleware/agent';
import { loginLimiter, lookupLimiter, signupLimiter } from '../middleware/rateLimit';
import { HttpError, bad, clean, handle } from '../services/crm';
import { CodeError, checkCode, issueCode } from '../services/authCodes';
import { passwordProblem } from '../services/passwords';
import { notify, notifyAdmins } from '../services/tasks';
import { agentMail } from '../services/agentNotify';
import { agentAudit, byInvite, readDetails, readEmail } from '../services/agents';
import { verify } from '../services/agentSign';
import { record as recordConsent } from '../services/consent';

/** Agent sign-in. Nobody signs up directly: request -> an Admin approves -> registration link by email -> email and password. */
const router = Router();
const h = (fn: (req: AuthRequest, res: Response) => Promise<unknown>) => handle(async (req, res) => {
  try { await fn(req, res); } catch (e) { if (e instanceof CodeError) throw new HttpError(e.status, e.message, { errors: { code: e.message } }); throw e; }
});
const WRONG = 'Wrong email or password. After 5 wrong passwords the login is locked for 30 minutes.';
const EXPIRED = 'This link has expired or was already used. Please ask Vernyr for a new one.';
const DUMMY = '$2a$12$abcdefghijklmnopqrstuuJ8sCn4C1k7fUo7lHQyR9oQkPqq7k9Ge';
export const checkPassword = (b: Record<string, unknown>, a: IAgent) => {
  const p = passwordProblem(String(b.password ?? ''), 'portal', [a.email, a.signatory_name, a.company_name]);
  if (p) throw bad(p, { errors: { password: p } });
  if (b.password !== b.confirm) throw bad('Passwords do not match', { errors: { confirm: 'Passwords do not match' } });
};

router.post('/request', signupLimiter, h(async (req, res) => {
  const b = req.body ?? {};
  const email = readEmail(b.email);
  const d = readDetails(b, false);
  // the answer is the same for a known email, so this form never tells who is an agent
  const answer = { ok: true, message: 'Thank you. Your request has been sent to Vernyr. After it is approved, you will receive an email with a link to complete your registration.' };
  let a = await Agent.findOne({ email });
  if (a && a.status !== 'Rejected') { res.json(answer); return; }
  const f = { ...d, name: d.signatory_name, email, city: clean(b.city, 80), request_message: clean(b.message, 1000), status: 'Requested' as const, requested_at: new Date(), reject_reason: undefined, counsellor_id: undefined };
  try { if (a) { a.set(f); await a.save(); } else a = await Agent.create(f); } catch (e) { if ((e as { code?: number }).code === 11000) { res.json(answer); return; } throw e; }
  await notifyAdmins('agent', `New agent request: ${d.company_name} (${d.signatory_name})`, '/agents?tab=requests');
  await agentAudit(req, a, 'Create', 'AgentRequest', a._id, String(d.company_name));
  res.json(answer);
}));

router.get('/invite/:token', lookupLimiter, h(async (req, res) => {
  const a = await byInvite(req.params.token);
  if (!a || !a.inviteExpiresAt || a.inviteExpiresAt < new Date()) { res.json({ valid: false, can_ask: !!a, message: EXPIRED }); return; }
  res.json({ valid: true, email: a.email, company_name: a.company_name, country_code: a.country_code, phone: a.phone ?? '', registration_no: a.registration_no ?? '', address: a.address ?? '', signatory_name: a.signatory_name ?? '', designation: a.designation ?? '' });
}));
router.post('/invite/:token/request-new', loginLimiter, h(async (req, res) => {
  const a = await byInvite(req.params.token);
  if (a) await notifyAdmins('agent', `${a.company_name} asked for a new agent registration link`, `/agents/${a._id}`);
  res.json({ message: 'Vernyr has been told and will send you a new link.' });
}));
router.post('/invite/:token/accept', loginLimiter, h(async (req, res) => {
  const a = await byInvite(req.params.token);
  if (!a || !a.inviteExpiresAt || a.inviteExpiresAt < new Date()) throw bad(EXPIRED);
  const b = req.body ?? {};
  const d = readDetails(b, true);
  a.set({ ...d, name: d.signatory_name });
  checkPassword(b, a);
  if (b.agree !== true) throw bad('Please read and agree to the Agent Constitution and the Privacy Policy', { errors: { agree: 'Please tick to agree' } });
  // Clause 1.6(a): the exact versions agreed to at registration
  for (const type of ['agent_agreement', 'web_privacy']) await recordConsent(req, { type, value: true, method: 'agent_registration', extra: { agent_id: String(a._id), company: a.company_name } });
  a.set({ password: String(b.password), status: 'Active', emailVerifiedAt: new Date(), passwordChangedAt: new Date(), lastLoginAt: new Date(), inviteTokenHash: undefined, inviteExpiresAt: undefined });
  await a.save();
  const line = `${a.company_name} completed the agent registration`;
  await notifyAdmins('agent', line, `/agents/${a._id}`);
  if (a.counsellor_id) await notify(a.counsellor_id, 'agent', `${line}. You are the counsellor.`, `/agents/${a._id}`);
  await agentAudit(req, a, 'Create', 'AgentLogin', a._id, 'Registration completed');
  res.json({ token: agentToken(a) });
}));

router.post('/login', loginLimiter, h(async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase().slice(0, 120), password = String(req.body?.password ?? '');
  const a = await Agent.findOne({ email });
  const locked = !!a?.lockedUntil && a.lockedUntil > new Date();
  const ok = password.length <= 200 && (await bcrypt.compare(password, (!locked && a?.password) || DUMMY));
  if (!a || !ok || !['Active', 'Suspended'].includes(a.status)) {
    if (a && !locked) {
      const n = (a.failedLogins ?? 0) + 1;
      await Agent.updateOne({ _id: a._id }, n >= 5 ? { failedLogins: 0, lockedUntil: new Date(Date.now() + 30 * 60e3) } : { failedLogins: n });
      if (n >= 5 && a.status === 'Active') await agentMail({ to: String(a.email), subject: 'Your Vernyr agent login was locked', title: 'Login locked for 30 minutes', greeting: a.signatory_name,
        lines: ['There were 5 wrong passwords on your agent login, so it is locked for 30 minutes.', 'If this was not you, please reset your password and tell Vernyr.'] }).catch(() => {});
    }
    throw new HttpError(401, WRONG);
  }
  if (a.status === 'Suspended') throw new HttpError(403, 'Your access is paused. Please contact Vernyr.');
  await Agent.updateOne({ _id: a._id }, { failedLogins: 0, lastLoginAt: new Date(), $unset: { lockedUntil: 1 } });
  await agentAudit(req, a, 'Login', 'Agent', a._id, a.company_name);
  res.json({ token: agentToken(a) });
}));

router.post('/forgot', signupLimiter, h(async (req, res) => {
  const a = await Agent.findOne({ email: String(req.body?.email ?? '').trim().toLowerCase(), status: 'Active' });
  const code_id = a ? await issueCode({ accountId: a._id as never, email: String(a.email), purpose: 'agent_reset', app: 'agent', mail: { subject: 'Your Vernyr agent password reset code',
    text: (c) => `Your code to set a new password for the Vernyr agent portal is ${c}.\n\nIt is valid for 10 minutes. Do not share this code with anyone.` } }) : crypto.randomBytes(12).toString('hex');
  res.json({ code_id, message: 'If this email is registered, we have emailed a 6-digit code. It is valid for 10 minutes.' });
}));
router.post('/reset', loginLimiter, h(async (req, res) => {
  const b = req.body ?? {};
  const p = passwordProblem(String(b.password ?? ''), 'portal');
  if (p) throw bad(p, { errors: { password: p } });
  if (b.password !== b.confirm) throw bad('Passwords do not match', { errors: { confirm: 'Passwords do not match' } });
  const o = await checkCode(b.code_id, String(b.code ?? '').replace(/\s/g, ''), 'agent_reset');
  const a = await Agent.findOne({ _id: o.accountId, status: 'Active' });
  if (!a) throw bad('This code has expired. Please ask for a new one.');
  a.set({ password: String(b.password), passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: undefined });
  await a.save();
  await agentAudit(req, a, 'Update', 'Agent', a._id, 'Password reset');
  await agentMail({ to: String(a.email), subject: 'Your Vernyr agent password was changed', title: 'Password changed', greeting: a.signatory_name, lines: ['The password of your agent login was changed.', 'If this was not you, please contact Vernyr immediately.'] }).catch(() => {});
  res.json({ message: 'Your password has been changed. Please log in.' });
}));

router.get('/verify', lookupLimiter, h(async (req, res) => res.json(await verify(req.query.id, req.query.k))));

export default router;
