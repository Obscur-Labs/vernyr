import crypto from 'crypto';

/** Google Authenticator codes (RFC 6238: SHA-1, 6 digits, 30 seconds). */
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30;

export function newSecret() {
  return [...crypto.randomBytes(32)].map((b) => ABC[b & 31]).join('');
}
function bytes(secret: string) {
  const bits = [...secret].map((c) => ABC.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}
export function codeAt(secret: string, step: number) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', bytes(secret)).update(msg).digest();
  const at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
export const stepNow = () => Math.floor(Date.now() / 1000 / STEP);

/** The time step a code belongs to (one step of clock drift allowed), or null. */
export function matchStep(secret: string, code: unknown): number | null {
  const given = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  const now = stepNow();
  for (const s of [now, now - 1, now + 1]) if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, s)), Buffer.from(given))) return s;
  return null;
}
export const otpauth = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Vernyr Super Admin:${email}`)}?secret=${secret}&issuer=${encodeURIComponent('Vernyr Super Admin')}`;
