import type { NextFunction, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AuthRequest } from './auth';
import Agent, { AgentStaff, type IAgent, type IAgentStaff, type StaffRight } from '../models/Agent';
import { env } from '../config/env';

/** The agent portal session. The token has no `id`, so `authenticate` (staff, students, universities) never accepts it, and only a token of this type is accepted here. */
/** `staff`: one of the agent's own people is signed in, not the agent. */
export interface AgentRequest extends AuthRequest { agent: IAgent; staff?: IAgentStaff }
const stop = (res: Response, status: number, message: string, extra: object = {}) => { res.status(status).json({ error: message, message, ...extra }); };

export const agentToken = (a: Pick<IAgent, '_id'>, staff?: Pick<IAgentStaff, '_id'> | null) => jwt.sign({ aid: String(a._id), typ: 'agent', ...(staff ? { sid: String(staff._id) } : {}) }, env.jwtSecret, { expiresIn: '7d' });

/** What the agent's staff may call. Everything that is not listed is refused, so a new route stays closed to them until it is added here. Commission, bank, agreement and the team itself are never listed. */
const STAFF_ROUTES: [RegExp, RegExp, StaffRight[] | null][] = [
  [/^GET$/, /^\/(me|dashboard|notifications|lists)$/, null], [/^POST$/, /^\/(password|notifications\/read)$/, null],
  [/^GET$/, /^\/students(\/[^/]+)?$/, ['students', 'documents', 'applications', 'chat']],
  [/^(GET|POST|PUT)$/, /^\/students(\/[^/]+\/information(\/[^/]+)?)?$/, ['students']],
  [/^GET$/, /^\/students\/[^/]+\/documents\/[^/]+\/file$/, ['applications']], // the offer letter on the application page
  [/^(GET|POST|DELETE)$/, /^\/students\/[^/]+\/documents(\/[^/]+(\/file)?)?$/, ['documents']],
  [/^GET$/, /^\/courses(\/[^/]+)?$/, ['applications']], [/^GET$/, /^\/students\/[^/]+\/(apply\/[^/]+|applications)$/, ['applications']],
  [/^POST$/, /^\/(students\/[^/]+\/applications|applications\/[^/]+\/offer|requests\/[^/]+\/cancel)$/, ['applications']], [/^GET$/, /^\/applications(\/[^/]+)?$/, ['applications']],
  [/^(GET|POST)$/, /^\/chat(\/[^/]+|\/files\/[^/]+)?$/, ['chat']],
  [/^(GET|POST)$/, /^\/invoices(\/[^/]+\/(proof|(invoice|receipt)\.pdf))?$/, ['invoices']],
];
export const staffMay = (method: string, path: string, rights: string[]) => {
  const p = path.replace(/\/+$/, '').toLowerCase() || '/';
  return STAFF_ROUTES.some(([m, rx, need]) => m.test(method === 'HEAD' ? 'GET' : method) && rx.test(p) && (!need || need.some((r) => rights.includes(r))));
};

export async function agentAuth(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    let t: { aid?: string; sid?: string; typ?: string; iat?: number };
    try { t = jwt.verify(String(req.headers.authorization ?? '').split(' ')[1] ?? '', env.jwtSecret) as typeof t; } catch { stop(res, 401, 'Please log in'); return; }
    const a = t.typ === 'agent' && typeof t.aid === 'string' ? await Agent.findById(t.aid) : null;
    const before = (d?: Date) => !!d && (t.iat ?? 0) * 1000 < +d - 1000;
    const staff = t.sid ? await AgentStaff.findOne({ _id: t.sid, agent_id: a?._id ?? null, isActive: true }) : null;
    if (t.sid && !staff) { stop(res, 401, 'Please log in'); return; }
    const who = staff ?? a; // the agent's own password change does not log the staff out
    if (!a || !who || a.status !== 'Active' || before(who.passwordChangedAt) || before(who.sessionsEndedAt)) { stop(res, 401, a?.status === 'Suspended' ? 'Your access is paused. Please contact Vernyr.' : 'Please log in'); return; }
    (req as AgentRequest).agent = a; (req as AgentRequest).staff = staff ?? undefined;
    if (staff && !staffMay(req.method, req.path, staff.rights)) { stop(res, 403, 'Your agency has not given you access to this.'); return; }
    if (!staff && (!a.lastSeenAt || Date.now() - +a.lastSeenAt > 60_000)) await Agent.updateOne({ _id: a._id }, { lastSeenAt: new Date() });
    next();
  } catch (e) { next(e); }
}
/** Nothing but the agreement itself opens before the first signature. A newer version only stops new students (`SIGN.due` in routes/agent.ts). */
export function agentSigned(req: AuthRequest, res: Response, next: NextFunction) {
  if (!(req as AgentRequest).agent.signed_at) { stop(res, 428, 'Please read and sign the Agent Declaration & Consent first.', { code: 'needs_signature' }); return; }
  next();
}
