import { Router, type Response } from 'express';
import type { AuthRequest } from '../middleware/auth';
import Agent, { AgentStaff } from '../models/Agent';
import { LOCKED, Try, loginId, passwordOk, record, type Who } from '../services/loginGuard';
import { agentToken } from '../middleware/agent';
import { formLimiter, loginLimiter, lookupLimiter, signupLimiter } from '../middleware/rateLimit';
import { evenTime, human } from '../middleware/human';
import { HttpError, bad, clean, handle } from '../services/crm';
import { CodeError, checkCode, decoyId, issueCode } from '../services/authCodes';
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
const WRONG = 'Wrong email or password';
const EXPIRED = 'This link has expired or was already used. Please ask Vernyr for a new one.';
export const checkPassword = (b: Record<string, unknown>, a: { email?: string; signatory_name?: string; company_name?: string }) => {
  const p = passwordProblem(String(b.password ?? ''), 'portal', [a.email, a.signatory_name, a.company_name]);
  if (p) throw bad(p, { errors: { password: p } });
  if (b.password !== b.confirm) throw bad('Passwords do not match', { errors: { confirm: 'Passwords do not match' } });
};

router.post('/request', signupLimiter, evenTime(700), human, h(async (req, res) => {
  const b = req.body ?? {};
  const email = readEmail(b.email);
  const d = readDetails(b, false);
  // the answer is the same for a known email, so this form never tells who is an agent
  const answer = { ok: true, message: 'Thank you. Your request has been sent to Vernyr. After it is approved, you will receive an email with a link to complete your registration.' };
  let a = await Agent.findOne({ email });
  if ((a && a.status !== 'Rejected') || (await AgentStaff.exists({ email }))) { res.json(answer); return; }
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
router.post('/invite/:token/request-new', formLimiter, h(async (req, res) => {
  const a = await byInvite(req.params.token);
  if (a) await notifyAdmins('agent', `${a.company_name} asked for a new agent registration link`, `/agents/${a._id}`);
  res.json({ message: 'Vernyr has been told and will send you a new link.' });
}));
router.post('/invite/:token/accept', formLimiter, h(async (req, res) => {
  const a = await byInvite(req.params.token);
  if (!a || !a.inviteExpiresAt || a.inviteExpiresAt < new Date()) throw bad(EXPIRED);
  const b = req.body ?? {};
  const d = readDetails(b, true);
  a.set({ ...d, name: d.signatory_name });
  checkPassword(b, a);
  if (b.agree !== true) throw bad('Please read and agree to the Agent Constitution and the Privacy Policy', { errors: { agree: 'Please tick to agree' } });
  // the link works once, also when two requests arrive together
  if ((await Agent.updateOne({ _id: a._id, inviteTokenHash: a.inviteTokenHash }, { $unset: { inviteTokenHash: 1 } })).modifiedCount !== 1) throw bad(EXPIRED);
  // Clause 1.6(a): the exact versions agreed to at registration
  for (const type of ['agent_agreement', 'web_privacy']) await recordConsent(req, { type, value: true, method: 'agent_registration', extra: { agent_id: String(a._id), company: a.company_name } });
  a.set({ password: String(b.password), status: 'Active', emailVerifiedAt: new Date(), passwordChangedAt: new Date(), lastLoginAt: new Date(), inviteTokenHash: undefined, inviteExpiresAt: undefined });
  await a.save();
  const line = `${a.company_name} completed the agent registration`;
  await notifyAdmins('agent', line, `/agents/${a._id}`);
  if (a.counsellor_id) await notify(a.counsellor_id, 'agent', `${line}. You are the counsellor.`, `/agents/${a._id}`);
  await agentAudit(req, a, 'Create', 'AgentLogin', a._id, 'Registration completed');
  await record(req, { app: 'agent', kind: 'agent', identifier: String(a.email), id: a._id, name: a.company_name, role: 'agent' }, 'ok');
  res.json({ token: agentToken(a) });
}));

router.post('/login', loginLimiter, evenTime(700, false), human, h(async (req, res) => {
  const email = loginId(req.body?.email, 'email'), password = req.body?.password;
  if (!email) throw bad('Enter a valid email', { errors: { email: 'Enter a valid email' } });
  const own = await Agent.findOne({ email, status: { $in: ['Active', 'Suspended'] } });
  // not the agent: perhaps one of the two people of an agent's office
  const person = own ? null : await AgentStaff.findOne({ email });
  const a = own ?? (person ? await Agent.findOne({ _id: person.agent_id, status: { $in: ['Active', 'Suspended'] } }) : null);
  const acc = a ? own ?? person : null;
  const who: Who = { app: 'agent', identifier: email, kind: !acc ? 'unknown' : own ? 'agent' : 'agent_staff', ...(acc && a ? { id: acc._id, name: own ? a.company_name : `${person!.name} (${a.company_name})`, role: own ? 'agent' : 'agent staff', email } : {}) };
  const t = new Try(req, who);
  if (!(await t.take())) throw new HttpError(423, LOCKED);
  if (!(await passwordOk(password, acc, email)) || !acc || !a) throw (await t.wrong()) ? new HttpError(423, LOCKED) : new HttpError(401, WRONG);
  await t.ok();
  if (a.status === 'Suspended') throw new HttpError(403, 'Your access is paused. Please contact Vernyr.');
  if (person && !person.isActive) throw new HttpError(403, 'Your access is switched off. Please ask your agency.');
  if (person) await AgentStaff.updateOne({ _id: person._id }, { lastLoginAt: new Date() }); else await Agent.updateOne({ _id: a._id }, { lastLoginAt: new Date() });
  await record(req, who, 'ok');
  await agentAudit(req, a, 'Login', person ? 'AgentStaff' : 'Agent', acc._id, who.name!);
  res.json({ token: agentToken(a, person) });
}));

router.post('/forgot', signupLimiter, evenTime(700), human, h(async (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase().slice(0, 120), a = await Agent.findOne({ email, status: 'Active' });
  const code_id = await issueCode({ accountId: (a?._id ?? decoyId(email)) as never, email: String(a?.email ?? ''), decoy: !a, quiet: true, purpose: 'agent_reset', app: 'agent', ...(a ? { mail: { subject: 'Your Vernyr agent password reset code',
    text: (c) => `Your code to set a new password for the Vernyr agent portal is ${c}.\n\nIt is valid for 10 minutes. Do not share this code with anyone.` } } : {}) });
  res.json({ code_id, message: 'If this email is registered, we have emailed a 6-digit code. It is valid for 10 minutes.' });
}));
router.post('/reset', formLimiter, h(async (req, res) => {
  const b = req.body ?? {};
  const p = passwordProblem(String(b.password ?? ''), 'portal');
  if (p) throw bad(p, { errors: { password: p } });
  if (b.password !== b.confirm) throw bad('Passwords do not match', { errors: { confirm: 'Passwords do not match' } });
  const o = await checkCode(b.code_id, String(b.code ?? '').replace(/\s/g, ''), 'agent_reset');
  const a = await Agent.findOne({ _id: o.accountId, status: 'Active' });
  if (!a) throw bad('This code has expired. Please ask for a new one.');
  a.set({ password: String(b.password), passwordChangedAt: new Date() }); // a 24-hour lock stays
  await a.save();
  await agentAudit(req, a, 'Update', 'Agent', a._id, 'Password reset');
  await agentMail({ to: String(a.email), subject: 'Your Vernyr agent password was changed', title: 'Password changed', greeting: a.signatory_name, lines: ['The password of your agent login was changed.', 'If this was not you, please contact Vernyr immediately.'] }).catch(() => {});
  res.json({ message: 'Your password has been changed. Please log in.' });
}));

router.get('/verify', lookupLimiter, h(async (req, res) => res.json(await verify(req.query.id, req.query.k))));

export default router;
