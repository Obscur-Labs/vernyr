import argon2 from 'argon2';
import bcrypt from 'bcryptjs';

/** Passwords are kept as Argon2id (OWASP: 19 MB, 2 passes). Older bcrypt hashes still open and are replaced at the next login. */
const OPTS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string) => argon2.hash(password, OPTS);
export const isOldHash = (stored: string) => !stored.startsWith('$argon2');
export async function verifyPassword(password: unknown, stored?: string | null): Promise<boolean> {
  if (typeof password !== 'string' || !password || password.length > 200 || !stored) return false;
  try { return isOldHash(stored) ? await bcrypt.compare(password, stored) : await argon2.verify(stored, password); } catch { return false; }
}
