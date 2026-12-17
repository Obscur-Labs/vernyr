import crypto from 'crypto';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

/**
 * Nothing in front of the API counted attempts, so a password could be guessed
 * at whatever rate the network allowed.
 *
 * Keyed on IP plus the credential being tried, so one attacker hammering a
 * single account cannot also lock every other user out from that address.
 */

const credentialKey = (req: { ip?: string; body?: Record<string, unknown> }) => {
  const b = req.body ?? {};
  const who = b.identifier ?? b.username ?? b.email ?? '';
  return `${ipKeyGenerator(req.ip ?? '')}:${String(who).toLowerCase().slice(0, 64)}`;
};

/** 5 wrong logins in 15 minutes. Only a wrong password or a locked login counts: not a typing mistake in the form, and not a 403, where the password was right. */
const LOGIN_LIMIT = 5;
const requestWasSuccessful = (_req: unknown, res: { statusCode: number }) => ![401, 423].includes(res.statusCode);

const perCredential = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: LOGIN_LIMIT,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: credentialKey,
  skipSuccessfulRequests: true,
  requestWasSuccessful,
  message: { message: 'Too many attempts. Try again in a few minutes.' },
});

/** One address trying many accounts. Everybody behind one office network shares it. */
const perAddress = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: LOGIN_LIMIT,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful,
  message: { message: 'Too many attempts. Try again in a few minutes.' },
});

export const loginLimiter = [perAddress, perCredential];

/** Codes, links and password changes: 5 refusals in 15 minutes for one code, link or session, counted apart from the logins, so a mistake here does not stop the login of a whole office. */
export const formLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const what = [req.params?.token, b.otpId, b.otp_id, b.code_id, b.ticket, b.token, req.headers.authorization].find((x) => typeof x === 'string' && x) ?? '';
    return `${ipKeyGenerator(req.ip ?? '')}:${crypto.createHash('sha256').update(String(what)).digest('hex').slice(0, 24)}`;
  },
  skipSuccessfulRequests: true,
  message: { message: 'Too many attempts. Try again in a few minutes.', error: 'Too many attempts. Try again in a few minutes.' },
});

/** Self-registration is open to the internet — cap how fast accounts appear. */
export const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many sign-up attempts. Try again later.' },
});

/** The username checker answers whether an account exists; it must not be free. */
export const lookupLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Slow down.' },
});

/** The public document check emails a code to any address typed in. */
export const docCodeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests from this network. Please try again in an hour.' },
});

/** A backstop for everything else. Generous — the chat polls, the lists refresh. */
export const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many requests.' },
});
