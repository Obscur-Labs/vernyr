import type { Types } from 'mongoose';
import Agent, { type IAgent } from '../models/Agent';
import Notification from '../models/Notification';
import { env } from '../config/env';
import { sendMail } from './mailer';
import { esc, page, vernyr } from './emailTheme';

/** Messages to agents. Nothing here may name the company behind Vernyr: the agent portal is white label. */

/** Codes carry the company's `LE-` prefix in the database; agents see them without it. */
export const plainCode = (code?: string | null) => String(code ?? '').replace(/^LE-/, '');
export const agentText = (s: unknown) => vernyr(s).replace(/Euroverse Service LLP/g, 'Vernyr').replace(/\bLE-(?=[A-Z])/g, '');

export async function agentMail(o: { to: string; subject: string; title: string; greeting?: string; lines: string[]; cta?: { path: string; label: string }; after?: string[] }) {
  const p = (t: string) => `<p>${esc(t)}</p>`;
  const url = o.cta ? env.agentUrl + o.cta.path : null;
  await sendMail({ to: o.to, subject: o.subject, html: page({ title: o.title, greeting: o.greeting ? `Dear ${esc(o.greeting)},` : undefined, body: o.lines.map(p).join(''), cta: url ? { url, label: o.cta!.label } : null,
    signature: `${(o.after ?? []).map(p).join('')}<p style="margin:0">Warm regards,<br><b>Vernyr</b></p>`, tag: 'Agent portal' }),
    text: [o.greeting ? `Dear ${o.greeting},` : '', ...o.lines, url ? `${o.cta!.label}: ${url}` : '', ...(o.after ?? []), 'Vernyr'].filter(Boolean).join('\n\n') });
}

/** In the portal always; by email too unless `quiet`. Never breaks the request that caused it. */
export async function notifyAgent(agentId: unknown, title: string, link: string, o: { quiet?: boolean; agent?: IAgent | null } = {}) {
  try {
    const a = o.agent ?? (await Agent.findById(agentId));
    if (!a || a.status !== 'Active') return;
    const t = agentText(title).slice(0, 300);
    await Notification.create({ userId: a._id as Types.ObjectId, type: 'agent', title: t, body: '', link });
    if (!o.quiet && a.email) await agentMail({ to: a.email, subject: t, title: 'New update', greeting: a.signatory_name || a.company_name, lines: [t], cta: { path: link, label: 'Open the agent portal' } });
  } catch (e) { console.error('[agent notification]', e); }
}

// where a student-facing event opens in the agent portal; codes that are missing here are not passed on
const TAB: Record<string, string> = { E04: 'applications', E05: 'applications', E06: 'applications', E07: 'applications', E08: 'applications', E24: 'applications', E27: 'applications', E43: 'applications',
  E09: 'documents', E10: 'documents', E11: 'documents', E42: 'documents', E14: 'applications', E15: 'applications', E16: 'applications', E17: 'applications', E18: '', E19: '', E25: 'information' };
/** Students of an agent are not written to directly: their updates go to the agent. Returns false when the event is not for agents. */
export async function studentEvent(agentId: unknown, student: { _id: unknown; first_name?: string; last_name?: string }, code: string, title: string, quiet = false) {
  if (!(code in TAB)) return false;
  const name = [student.first_name, student.last_name].filter(Boolean).join(' ');
  await notifyAgent(agentId, `${name}: ${title}`, `/students/${student._id}${TAB[code] ? `?tab=${TAB[code]}` : ''}`, { quiet });
  return true;
}
