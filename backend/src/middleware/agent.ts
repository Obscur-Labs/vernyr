import type { NextFunction, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AuthRequest } from './auth';
import Agent, { type IAgent } from '../models/Agent';
import { env } from '../config/env';

/** The agent portal session. The token has no `id`, so `authenticate` (staff, students, universities) never accepts it, and only a token of this type is accepted here. */
export interface AgentRequest extends AuthRequest { agent: IAgent }
const stop = (res: Response, status: number, message: string, extra: object = {}) => { res.status(status).json({ error: message, message, ...extra }); };

export const agentToken = (a: Pick<IAgent, '_id'>) => jwt.sign({ aid: String(a._id), typ: 'agent' }, env.jwtSecret, { expiresIn: '7d' });

export async function agentAuth(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    let t: { aid?: string; typ?: string; iat?: number };
    try { t = jwt.verify(String(req.headers.authorization ?? '').split(' ')[1] ?? '', env.jwtSecret) as typeof t; } catch { stop(res, 401, 'Please log in'); return; }
    const a = t.typ === 'agent' && typeof t.aid === 'string' ? await Agent.findById(t.aid) : null;
    const before = (d?: Date) => !!d && (t.iat ?? 0) * 1000 < +d - 1000;
    if (!a || a.status !== 'Active' || before(a.passwordChangedAt) || before(a.sessionsEndedAt)) { stop(res, 401, a?.status === 'Suspended' ? 'Your access is paused. Please contact Vernyr.' : 'Please log in'); return; }
    (req as AgentRequest).agent = a;
    if (!a.lastSeenAt || Date.now() - +a.lastSeenAt > 60_000) await Agent.updateOne({ _id: a._id }, { lastSeenAt: new Date() });
    next();
  } catch (e) { next(e); }
}
/** Nothing but the agreement itself opens before the first signature. A newer version only stops new students (`SIGN.due` in routes/agent.ts). */
export function agentSigned(req: AuthRequest, res: Response, next: NextFunction) {
  if (!(req as AgentRequest).agent.signed_at) { stop(res, 428, 'Please read and sign the Agent Declaration & Consent first.', { code: 'needs_signature' }); return; }
  next();
}
