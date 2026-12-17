import { apiUrl } from './config';

/** Bot check of the public forms (backend middleware/human.ts): the browser solves a small sum, nobody has to click anything. The same file in every app. */
const FORMS = /^\/(auth\/(login|forgot|signup)|(agent|university)\/auth\/(login|forgot|request)|legal\/verify\/code)$/;
const PAGES = /^\/(login|super|forgot|register|request|legal\/verify)/;
const BATCH = 256;

async function solve(): Promise<string> {
  const { c, bits } = (await (await fetch(`${apiUrl}/auth/challenge`)).json()) as { c: string; bits: number };
  const text = new TextEncoder();
  for (let from = 0; ; from += BATCH) {
    const sums = await Promise.all(Array.from({ length: BATCH }, (_, i) => crypto.subtle.digest('SHA-256', text.encode(`${c}.${from + i}`))));
    const i = sums.findIndex((s) => new DataView(s).getUint32(0) >>> (32 - bits) === 0);
    if (i >= 0) return `${c}.${from + i}`;
  }
}

// solved while the form is being filled in; an answer works once and for 10 minutes
let ready: { at: number; answer: Promise<string> } | null = null;
if (typeof window !== 'undefined' && PAGES.test(window.location.pathname)) { ready = { at: Date.now(), answer: solve() }; ready.answer.catch(() => { ready = null; }); }

export const needsHuman = (url?: string) => FORMS.test(String(url ?? ''));
export function human(): Promise<string> {
  const r = ready && Date.now() - ready.at < 8 * 60_000 ? ready.answer : solve();
  ready = null;
  return r;
}
