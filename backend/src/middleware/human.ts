import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { HumanPass } from '../models/Security';
import { hmac } from '../services/crm';

/** Bot check without a third party: the browser solves a small sum (lib/human.ts in each app) before a sign-in form is accepted. Each answer works once, for 10 minutes. */
const BITS = 14;
const TTL_MS = 10 * 60_000;
const macOf = (body: string) => hmac('human:' + body).slice(0, 32);

export function challenge(_req: Request, res: Response) {
  const body = `${Date.now() + TTL_MS}.${crypto.randomBytes(12).toString('hex')}`;
  res.json({ c: `${body}.${macOf(body)}`, bits: BITS });
}

async function solved(given: unknown) {
  const p = typeof given === 'string' && given.length < 200 ? /^((\d{13})\.([0-9a-f]{24}))\.([0-9a-f]{32})\.\d{1,9}$/.exec(given) : null;
  if (!p || Number(p[2]) < Date.now() || !crypto.timingSafeEqual(Buffer.from(p[4]), Buffer.from(macOf(p[1])))) return false;
  if (crypto.createHash('sha256').update(given as string).digest().readUInt32BE(0) >>> (32 - BITS) !== 0) return false;
  try { return (await HumanPass.updateOne({ _id: p[3] }, { $setOnInsert: { at: new Date() } }, { upsert: true })).upsertedCount === 1; } catch (e) {
    if ((e as { code?: number }).code === 11000) return false; // the same answer arrived twice together
    throw e;
  }
}

export async function human(req: Request, res: Response, next: NextFunction) {
  try {
    if (await solved(req.headers['x-human'])) { next(); return; }
    const message = 'We could not check your browser. Please reload the page and try again.';
    res.status(400).json({ code: 'human', message, error: message });
  } catch (e) { next(e); }
}

/** Answers no earlier than `ms` after the request, so the time does not tell whether an account exists. `all` false: only refusals. */
export const evenTime = (ms: number, all = true) => (_req: Request, res: Response, next: NextFunction) => {
  const start = Date.now(), json = res.json.bind(res);
  res.json = ((body: unknown) => {
    const wait = all || res.statusCode >= 400 ? start + ms - Date.now() : 0;
    if (wait > 0) setTimeout(() => json(body), wait); else json(body);
    return res;
  }) as typeof res.json;
  next();
};
