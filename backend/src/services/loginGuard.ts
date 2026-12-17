import crypto from 'crypto';
import type { Request } from 'express';
import { hashPassword, isOldHash, verifyPassword } from './hash';
import type { Types } from 'mongoose';
import User, { USERNAME_RE } from '../models/User';
import PortalAccount from '../models/PortalAccount';
import Agent, { AgentStaff } from '../models/Agent';
import { LoginDevice, LoginGuard, LoginRecord, type ILoginDevice, type ILoginRecord, type LoginKind } from '../models/Security';
import { isEmail } from './crm';
import { notify } from './tasks';
import { sendSecurity } from './email';

/** The rules of every sign-in, in all apps: 3 tries, then 24 hours locked; CRM staff only from systems the Super Admin approved, one computer and one phone each; every login recorded. */

export const MAX_TRIES = 3;
const LOCK_MS = 24 * 3600e3;
/** The screens never say how many tries there are. */
export const LOCKED = 'This login is locked. Please try again tomorrow or contact Vernyr.';
const DUMMY_OLD = '$2a$12$abcdefghijklmnopqrstuuJ8sCn4C1k7fUo7lHQyR9oQkPqq7k9Ge', DUMMY = hashPassword(crypto.randomBytes(24).toString('hex'));

/** What may be typed as a login ID: an email address or a username, nothing else. */
export function loginId(v: unknown, only?: 'email'): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (!s || s.length > 120 || /^\d{7,}$/.test(s)) return null; // a mobile number is not a login ID
  return isEmail(s) || (only !== 'email' && USERNAME_RE.test(s)) ? s : null;
}

const uaOf = (req: Request) => String(req.headers['user-agent'] ?? '').slice(0, 300);
const ipOf = (req: Request) => String(req.ip ?? '').replace(/^::ffff:/, '');
/** An iPad calls itself a Mac; only its touch screen, sent by the login page, tells. */
const isPad = (req: Request) => /Macintosh/.test(uaOf(req)) && Number(req.body?.touch) > 1;
export function deviceName(req: Request) {
  const s = uaOf(req);
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad|iPod/.test(s) || isPad(req) ? 'iPhone / iPad' : /Windows/.test(s) ? 'Windows' : /Mac OS/.test(s) ? 'Mac' : /CrOS/.test(s) ? 'ChromeOS' : /Linux/.test(s) ? 'Linux' : 'Unknown system';
  const app = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(s) ? 'Firefox' : /Chrome\/|CriOS/.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Unknown browser';
  return `${app}, ${os}`;
}
const deviceKind = (req: Request): ILoginDevice['device_kind'] => (/Mobi|Android|iPhone|iPad|iPod/i.test(uaOf(req)) || isPad(req) ? 'phone' : 'computer');

export interface Who { app: string; kind: LoginKind; identifier: string; id?: unknown; name?: string; role?: string; email?: string }
export const record = (req: Request, w: Who, result: ILoginRecord['result']) =>
  LoginRecord.create({ kind: w.kind, app: w.app, account_id: w.id as Types.ObjectId, name: w.name, role: w.role, identifier: w.identifier, result, device: deviceName(req), ip: ipOf(req), user_agent: uaOf(req) })
    .catch((e) => console.error('[login record]', e?.message ?? e));

export const superAdmins = () => User.find({ is_super_admin: true, isActive: true }).select('_id email name').lean();
async function tellSupers(title: string, link: string, mail?: string) {
  for (const s of await superAdmins()) {
    await notify(s._id, 'security', title, link);
    if (mail && s.email) await sendSecurity({ to: s.email, subject: title, text: mail }).catch(() => {});
  }
}

// ---------- three tries, then 24 hours ----------
const hash = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const keyOf = (w: Who, device?: unknown) => (w.id ? `id:${w.id}${device ? `:${device}` : ''}` : `typed:${w.app}:${hash(w.identifier)}`);
const mirror = async (w: Pick<Who, 'id'>, lockedUntil?: Date) => {
  if (!w.id) return;
  const set = lockedUntil ? { lockedUntil } : { $unset: { lockedUntil: 1 } };
  for (const M of [User, PortalAccount, Agent, AgentStaff]) await (M as typeof User).updateOne({ _id: w.id }, set);
};
/** One try of a login. `take()` counts it before the password is looked at, so parallel requests cannot get more than three. */
export class Try {
  private key: string;
  constructor(private req: Request, private who: Who, device?: unknown) { this.key = keyOf(who, device); }
  /** false = locked */
  async take(): Promise<boolean> {
    const { who, req } = this, now = new Date();
    await LoginGuard.updateOne({ key: this.key, locked_until: { $lte: now } }, { $set: { n: 0 }, $unset: { locked_until: 1 } });
    const bump = () => LoginGuard.findOneAndUpdate({ key: this.key }, { $inc: { n: 1 }, $set: { kind: who.kind, account_id: who.id, name: who.name, identifier: who.identifier, app: who.app, ip: ipOf(req), user_agent: uaOf(req) } }, { upsert: true, new: true });
    const g = await bump().catch((e) => { if (e?.code === 11000) return bump(); throw e; });
    if (!(g!.locked_until && g!.locked_until > now) && g!.n <= MAX_TRIES) return true;
    await this.lock();
    await record(req, who, 'locked');
    return false;
  }
  /** Whoever sets the lock tells the people. Nobody waits for the emails: their time would tell that there is an account. */
  private async lock() {
    const { who, req } = this, until = new Date(Date.now() + LOCK_MS);
    const r = await LoginGuard.updateOne({ key: this.key, locked_until: null }, { locked_until: until });
    if (!r.modifiedCount || !who.id) return;
    await mirror(who, until);
    (async () => {
      await tellSupers(`Login locked for 24 hours: ${who.name ?? who.identifier}`, '/console/security',
        ['staff', 'super'].includes(who.kind) ? `There were ${MAX_TRIES} wrong attempts on the login of ${who.name ?? who.identifier}.\n\nIP: ${ipOf(req)}\nSystem: ${deviceName(req)}\n\nIt is locked for 24 hours. You can unlock it in the CRM: Admin console > Login security.` : undefined);
      if (who.email) await sendSecurity({ to: who.email, subject: 'Your Vernyr login is locked',
        text: 'Somebody entered a wrong password or code on your Vernyr login too often, so it is locked until tomorrow.\n\nIf this was not you, please tell Vernyr and choose a new password after the lock ends.' }).catch(() => {});
    })().catch((e) => console.error('[login lock]', e?.message ?? e));
  }
  /** Wrong password or code. Returns true when this was the last try. */
  async wrong(result: 'wrong' | 'wrong_code' = 'wrong'): Promise<boolean> {
    await record(this.req, this.who, result);
    const g = await LoginGuard.findOne({ key: this.key });
    if (!g || g.n < MAX_TRIES) return false;
    await this.lock();
    return true;
  }
  /** The password was right but the sign-in is not finished: this try is not a wrong one. */
  release() { return LoginGuard.updateOne({ key: this.key, n: { $gt: 0 } }, { $inc: { n: -1 } }); }
  /** Signed in. */
  async ok() { await LoginGuard.deleteOne({ key: this.key }); await mirror(this.who); }
}
export async function unlock(guardId: unknown) {
  const g = await LoginGuard.findById(guardId);
  if (!g) return null;
  await LoginGuard.deleteOne({ _id: g._id });
  await mirror({ id: g.account_id });
  return g;
}
export async function unlockAccount(id: unknown) { await LoginGuard.deleteMany({ account_id: id as Types.ObjectId }); await mirror({ id }); }

/** Compares with a made-up hash when there is no account. Accounts have old or new hashes, which take different times, so unknown login IDs get one or the other, always the same for one ID. */
export async function passwordOk(password: unknown, acc: { _id: unknown; password?: string; constructor: unknown } | null | undefined, ident: string) {
  const stored = acc?.password;
  const ok = await verifyPassword(password, stored || (parseInt(hash(ident).slice(0, 2), 16) % 2 ? DUMMY_OLD : await DUMMY));
  if (!ok || !stored) return false;
  // the filter holds the old hash: a password changed at the same moment is not overwritten
  if (isOldHash(stored)) await (acc!.constructor as typeof User).updateOne({ _id: acc!._id, password: stored }, { password: await hashPassword(password as string) }).catch((e) => console.error('[password hash]', e?.message ?? e));
  return true;
}

// ---------- systems ----------
/** A browser keeps one key per staff member who used it and sends them all. */
const findDevice = (accountId: unknown, given: unknown) => {
  const keys = (Array.isArray(given) ? given.slice(0, 30) : [given]).filter((k): k is string => typeof k === 'string' && /^[\w-]{40,60}$/.test(k));
  return keys.length ? LoginDevice.findOne({ account_id: accountId as Types.ObjectId, key_hash: { $in: keys.map(hash) } }) : null;
};
/** The system a staff member signs in from. A new one is stored as Pending and the Super Admin is told; `key` goes back to the browser once. */
export async function staffDevice(req: Request, u: { _id: unknown; name: string; role: string }, given: unknown) {
  const d = await findDevice(u._id, given);
  if (d) {
    d.set({ last_ip: ipOf(req), last_at: new Date(), user_agent: uaOf(req), label: deviceName(req) }); await d.save();
    return { id: String(d._id), status: d.status, key: undefined };
  }
  // only the newest few wait for an answer, so the list cannot be flooded
  const waiting = await LoginDevice.find({ account_id: u._id as Types.ObjectId, status: 'Pending' }).sort({ createdAt: -1 }).skip(4).select('_id').lean();
  if (waiting.length) await LoginDevice.deleteMany({ _id: { $in: waiting.map((x) => x._id) } });
  const key = crypto.randomBytes(32).toString('base64url');
  const n = await LoginDevice.create({ account_id: u._id as Types.ObjectId, key_hash: hash(key), device_kind: deviceKind(req), label: deviceName(req), ip: ipOf(req), last_ip: ipOf(req), last_at: new Date(), user_agent: uaOf(req) });
  const line = `New ${n.device_kind}: ${u.name} (${u.role}) wants to log in`;
  await tellSupers(line, '/console/security', `${u.name} (${u.role}) entered the right password on a new system.\n\nSystem: ${deviceName(req)}\nIP: ${ipOf(req)}\n\nThe login stays closed until you approve it in the CRM: Admin console > Login security. A staff member has one computer and one phone: approving this ${n.device_kind} ends the earlier one. If you do not know this login, block it and change the password of ${u.name}.`);
  return { id: String(n._id), status: n.status, key };
}
/** A system the Super Admin signed in from before: somebody else's wrong attempts cannot lock the Super Admin out on it. */
export async function knownDevice(accountId: unknown, given: unknown) { const d = await findDevice(accountId, given); return d?.status === 'Approved' ? String(d._id) : undefined; }
export async function rememberDevice(req: Request, accountId: unknown, given: unknown) {
  const d = await findDevice(accountId, given);
  if (d) { d.set({ last_ip: ipOf(req), last_at: new Date() }); await d.save(); return undefined; }
  const key = crypto.randomBytes(32).toString('base64url');
  await LoginDevice.create({ account_id: accountId as Types.ObjectId, key_hash: hash(key), device_kind: deviceKind(req), label: deviceName(req), ip: ipOf(req), last_ip: ipOf(req), last_at: new Date(), user_agent: uaOf(req), status: 'Approved', decided_at: new Date() });
  return key;
}
