import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import type { Action } from '../config/modules';
import { allows, loadPrincipal, type Principal } from '../services/access';

export interface AuthRequest extends Request {
  user?: { id: string; role: string; name: string };
  /** The caller's resolved seat — preset, overrides and all. Set by `authenticate`. */
  principal?: Principal;
}

/** Staff tokens carry the system they were issued to (`dv`), which must still be approved; a Super Admin's carry the two codes (`sa`). `dev` comes from the local console only. */
export type StaffClaims = { dv?: string; sa?: boolean };
export const staffTokenOk = (p: Pick<Principal, 'kind' | 'isSuper' | 'devices'>, t: StaffClaims) =>
  p.kind !== 'staff' || (p.isSuper ? t.sa === true && !!t.dv : !!t.dv && (p.devices.includes(t.dv) || (t.dv === 'dev' && process.env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_ROUTES === 'true')));

/** After a password change: the same session on a new token, with the same end. Every older token stops. */
export function renewToken(req: Request): string {
  const { iat: _iat, ...claims } = jwt.verify(String(req.headers.authorization ?? '').split(' ')[1] ?? '', env.jwtSecret) as jwt.JwtPayload;
  return jwt.sign(claims, env.jwtSecret);
}

/** Verifies the token, then loads the caller's live record. */
export async function authenticate(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) {
    res.status(401).json({ message: 'No token provided' });
    return;
  }

  let decoded: { id: string; role: string; name: string; iat?: number } & StaffClaims;
  try {
    decoded = jwt.verify(token, env.jwtSecret) as typeof decoded;
  } catch {
    res.status(401).json({ message: 'Invalid token' });
    return;
  }

  try {
    const principal = await loadPrincipal(decoded.id);
    if (!principal) {
      res.status(401).json({ message: 'Account no longer exists' });
      return;
    }
    if (!staffTokenOk(principal, decoded)) { res.status(401).json({ message: 'Please log in again.' }); return; }
    // a password reset ends every session signed in before it
    if (principal.passwordChangedAt && (decoded.iat ?? 0) * 1000 < new Date(principal.passwordChangedAt).getTime() - 1000) {
      res.status(401).json({ message: 'Your password was changed. Please sign in again.' });
      return;
    }
    if (principal.sessionsEndedAt && (decoded.iat ?? 0) * 1000 < new Date(principal.sessionsEndedAt).getTime() - 1000) {
      res.status(401).json({ message: 'You were signed out. Please sign in again.' });
      return;
    }
    if (!principal.isActive) {
      res.status(403).json({ message: 'This account has been deactivated' });
      return;
    }

    // `role` comes from the record rather than the token, so a role change
    // takes effect without the holder having to sign in again.
    req.user = { id: principal.id, role: principal.role, name: principal.name };
    req.principal = principal;
    next();
  } catch (err) {
    console.error('authenticate:', err);
    res.status(500).json({ message: 'Could not verify access' });
  }
}

/** Role gate. */
export function authorize(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ message: 'Insufficient permissions' });
      return;
    }
    next();
  };
}

/** Does this caller hold `action` on `module`? For inline branching. */
export const may = (req: AuthRequest, module: string, action: Action): boolean =>
  !!req.principal && allows(req.principal.permissions, module, action);

/** Route gate: `router.post('/', authenticate, can('leads', 'create'), handler)`. */
export function can(module: string, action: Action) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.principal) {
      res.status(401).json({ message: 'Not authenticated' });
      return;
    }
    if (!allows(req.principal.permissions, module, action)) {
      res.status(403).json({
        message: `Your role does not allow this`,
        detail: { module, action, preset: req.principal.presetName },
      });
      return;
    }
    next();
  };
}

/** CRM-only routers: a portal login (student, university) is refused outright. */
export function staffOnly(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.user || !['admin', 'manager', 'counsellor'].includes(req.user.role)) { res.status(403).json({ message: 'Insufficient permissions' }); return; }
  next();
}
