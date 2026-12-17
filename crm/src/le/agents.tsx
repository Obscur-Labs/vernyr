'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DEL, GET, POST, PUT, SEND, download } from './api';
import { ago, fmtDT, fmtDate, money, qs } from './format';
import { formModal, toFormData, type Field, type Vals } from './form';
import { M, useMeta } from './meta';
import { Modal, confirmBox, openOverlay, showError, toast } from './ui';
import { usePhone } from './phone';
import { openFile } from './portalcrm';
import { AgentInvoices } from './agentInvoices';

/** Recruitment agents: requests, their students, chat, signed agreement, commission and the commission structure. */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;
const ST: Record<string, string> = { Requested: 'orange', Invited: 'blue', Active: 'green', Suspended: 'red', Rejected: 'grey' };
const ST_NAME: Record<string, string> = { Requested: 'New request', Invited: 'Link sent', Suspended: 'Paused', Rejected: 'Declined' };
const COM: Record<string, string> = { Pending: 'orange', Approved: 'blue', Paid: 'green' };
const CURRENCIES = ['EUR', 'INR', 'USD', 'GBP', 'CAD', 'AUD', 'CHF', 'PLN', 'HUF', 'CZK', 'SEK', 'DKK', 'AED'];
const Status = ({ s }: { s: string }) => <span className={`badge ${ST[s] ?? 'grey'}`}>{ST_NAME[s] ?? s}</span>;
const Kv = ({ k, children, full }: { k: string; children: React.ReactNode; full?: boolean }) => <div className={full ? 'full' : undefined}><div className="k">{k}</div><div className="v">{children || '-'}</div></div>;
const counsellors = () => M.users().map((u) => [u.id, u.name] as [string, string]);
const universities = () => (useMeta.getState().meta?.universities ?? []).map((u) => u.name);
const run = async (fn: () => Promise<unknown>, text: string, reload: () => void) => { try { await fn(); toast(text, 'ok'); reload(); } catch (e) { showError(e); } };

function useData<T = Any>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null); const [n, setN] = useState(0);
  useEffect(() => { let live = true; fn().then((d) => { if (live) setData(d); }).catch(showError); return () => { live = false; }; }, [...deps, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, reload: () => setN((x) => x + 1) };
}

// ---------- actions ----------
const counsellorField = (help?: string): Field => ({ k: 'counsellor_id', label: 'Counsellor for this agent', type: 'select', req: true, opts: counsellors(), col: 6, help });
const DETAILS = (full: boolean): Field[] => [
  { k: 'company_name', label: 'Company name', req: true, col: 3 }, { k: 'signatory_name', label: 'Authorised signatory', req: true, col: 3 },
  { k: 'email', label: 'Email (login)', type: 'email', req: true, col: 3 }, { k: 'phone', label: 'Mobile number', type: 'phone', req: true, col: 3 }, { k: 'city', label: 'City', col: 3 },
  ...(full ? [{ k: 'designation', label: 'Designation', col: 3 }, { k: 'registration_no', label: 'Registration number / GSTIN', col: 3 }, { k: 'address', label: 'Address', type: 'textarea', rows: 2, col: 6 }] as Field[] : []),
];
async function approve(a: Any, reload: () => void) {
  const r = await formModal({ title: `Approve ${a.company_name}`, size: 'sm', saveLabel: 'Approve and send link', values: {}, fields: [counsellorField('This counsellor looks after the agent and all students of the agent.')],
    intro: <p style={{ marginTop: 0 }}>{a.email} gets a registration link by email. The link is valid for 7 days.</p>, save: (v) => POST(`/agents/${a.id}/approve`, v) });
  if (r) { toast('Approved. The registration link was sent.', 'ok'); reload(); }
}
async function decline(a: Any, reload: () => void) {
  const r = await formModal({ title: `Decline ${a.company_name}`, size: 'sm', saveLabel: 'Decline', values: { send_email: true }, save: (v) => POST(`/agents/${a.id}/reject`, v),
    fields: [{ k: 'reason', label: 'Reason', type: 'textarea', req: true, col: 6 }, { k: 'send_email', label: 'Tell the agent by email', type: 'checkbox', col: 6 }] });
  if (r) { toast('Declined', 'ok'); reload(); }
}
const resend = (a: Any, reload: () => void) => run(() => POST(`/agents/${a.id}/invite`), 'A new link was sent', reload);

// ---------- list ----------
const FILTERS: [string, string][] = [['all', 'All agents'], ['requests', 'Requests'], ['structure', 'Commission structure']];
export function Agents({ tab }: { tab: string }) {
  const router = useRouter();
  const [q, setQ] = useState(''), [text, setText] = useState('');
  useEffect(() => { const t = setTimeout(() => setText(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { data: d, reload } = useData(() => GET(`/agents${qs({ q: text })}`), [text]);
  const add = async () => {
    const r = await formModal<Any>({ title: 'Add agent', saveLabel: 'Add and send link', values: { country_code: '+91' }, fields: [...DETAILS(false), counsellorField()],
      intro: <p style={{ marginTop: 0 }}>The agent gets a registration link by email and fills in the other details.</p>, save: (v) => POST('/agents', v) });
    if (r) { toast('Agent added. The registration link was sent.', 'ok'); router.push(`/agents/${r.id}`); }
  };
  if (!d) return <div className="empty">Loading...</div>;
  const requests = d.rows.filter((a: Any) => a.status === 'Requested');
  const rows = tab === 'requests' ? requests : d.rows.filter((a: Any) => a.status !== 'Requested');
  const tabs = FILTERS.filter(([k]) => k !== 'requests' || d.can.approve || requests.length);
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Agents</h1><div className="sub">{M.admin() || M.manager() ? 'Agents who send students to Vernyr. Each agent has one counsellor.' : 'The agents you look after, with their students and chat.'}</div></div>{d.can.approve ? <button className="btn primary" onClick={add}>Add agent</button> : null}</div>
      <div className="tabs" style={{ marginBottom: 16 }}>{tabs.map(([k, l]) => <Link key={k} href={`/agents${k === 'all' ? '' : `?tab=${k}`}`} className={tab === k ? 'on' : ''}>{l}{k === 'requests' && requests.length ? <> <span className="n red">{requests.length}</span></> : null}</Link>)}</div>
      {tab === 'structure' ? <Structure /> : (
        <div className="card">
          <div className="filters"><input aria-label="Search" placeholder="Company, name, email, phone or Agent ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          {!rows.length ? <div className="empty">{text ? 'No match' : tab === 'requests' ? 'No open requests' : 'No agents yet'}</div> : tab === 'requests' ? (
            <div className="table-wrap"><table className="t cards"><thead><tr><th>Company</th><th>Contact</th><th>About</th><th>Requested</th><th /></tr></thead><tbody>{rows.map((a: Any) => (
              <tr key={a.id}><td data-label="Company"><Link href={`/agents/${a.id}`}><b>{a.company_name}</b></Link><div className="small muted">{a.signatory_name}{a.city ? `, ${a.city}` : ''}</div></td><td data-label="Contact">{a.country_code} {a.phone}<div className="small muted">{a.email}</div></td>
                <td data-label="About" className="small" style={{ maxWidth: 320 }}>{a.message || '-'}</td><td data-label="Requested">{ago(a.requested_at)}</td>
                <td className="nowrap">{d.can.approve ? <><button className="btn xs primary" onClick={() => approve(a, reload)}>Approve</button> <button className="btn xs danger" onClick={() => decline(a, reload)}>Decline</button></> : null}</td></tr>))}</tbody></table></div>
          ) : (
            <div className="table-wrap"><table className="t cards"><thead><tr><th>Company</th><th>Contact</th><th>Counsellor</th><th>Students</th><th>Status</th><th>Signed</th><th>Last seen</th></tr></thead><tbody>{rows.map((a: Any) => (
              <tr key={a.id} className="click" onClick={() => router.push(`/agents/${a.id}`)}><td data-label="Company"><Link href={`/agents/${a.id}`} onClick={(e) => e.stopPropagation()}><b>{a.company_name}</b></Link> {a.unread ? <span className="badge red">{a.unread} new message{a.unread > 1 ? 's' : ''}</span> : null}<div className="small muted">{a.code || '-'}</div></td>
                <td data-label="Contact">{a.signatory_name}<div className="small muted">{a.email}</div></td><td data-label="Counsellor">{a.counsellor || '-'}</td><td data-label="Students">{a.students}</td><td data-label="Status"><Status s={a.status} /></td>
                <td data-label="Signed">{a.signed_at ? fmtDate(a.signed_at) : <span className="badge orange">Not yet</span>}</td><td data-label="Last seen" className="small muted">{a.last_seen_at ? ago(a.last_seen_at) : '-'}</td></tr>))}</tbody></table></div>
          )}
        </div>
      )}
    </>
  );
}

// ---------- commission structure ----------
const rate = (r: Any | null) => (r ? (r.kind === 'percent' ? `${r.value}%` : money(r.value, r.currency)) : '-');
const KIND: [string, string][] = [['percent', '% of tuition fee'], ['fixed', 'Fixed amount']];
const rateFields = (p: string, label: string, show: (v: Vals) => boolean): Field[] => [
  { k: `${p}_kind`, label: `${label}: type`, type: 'select', noBlank: true, opts: KIND, col: 1, show },
  { k: `${p}_value`, label: `${label}: commission`, type: 'number', min: 0, step: 0.01, col: 3, show, help: p === 'both' ? undefined : 'Empty = no commission' },
  { k: `${p}_currency`, label: 'Currency', type: 'select', noBlank: true, opts: CURRENCIES, col: 1, show: (v) => show(v) && v[`${p}_kind`] === 'fixed' },
];
async function structureForm(row: Any | null, reload: () => void) {
  const same = !row || JSON.stringify(row.bachelor) === JSON.stringify(row.master);
  const flat = (p: string, r: Any | null) => ({ [`${p}_kind`]: r?.kind ?? 'percent', [`${p}_value`]: r?.value ?? '', [`${p}_currency`]: r?.currency ?? 'EUR' });
  const out = (v: Vals, p: string) => (v[`${p}_value`] === null || v[`${p}_value`] === '' || v[`${p}_value`] === undefined ? null : { kind: v[`${p}_kind`], value: v[`${p}_value`], currency: v[`${p}_currency`] });
  const r = await formModal({ title: row ? 'Edit commission' : 'Add commission', values: { university: row?.university, country: row?.country, note: row?.note, same, ...flat('both', row?.bachelor), ...flat('bachelor', row?.bachelor), ...flat('master', row?.master) },
    fields: [
      { k: 'university', label: 'University / Institution', req: true, col: 3, list: universities(), maxlength: 150 }, { k: 'country', label: 'Country', req: true, col: 3, list: M.countries().map((c) => c.name), maxlength: 80 },
      { k: 'same', label: 'Same commission for Bachelor and Master', type: 'checkbox', col: 6 },
      ...rateFields('both', 'Bachelor and Master', (v) => !!v.same), ...rateFields('bachelor', 'Bachelor', (v) => !v.same), ...rateFields('master', 'Master', (v) => !v.same),
      { k: 'note', label: 'Notes for the agent (optional)', type: 'textarea', rows: 2, col: 6, maxlength: 500, placeholder: 'Example: 5% also for the second study year', help: 'Special terms count only when they are written here. Without a note, only the first study year is paid.' },
    ],
    save: (v) => {
      const body = { university: v.university, country: v.country, note: v.note, bachelor: out(v, v.same ? 'both' : 'bachelor'), master: out(v, v.same ? 'both' : 'master') };
      return row ? PUT(`/commission-structure/${row.id}`, body) : POST('/commission-structure', body);
    } });
  if (r) { toast('Saved. All agents see it now.', 'ok'); reload(); }
}
function Structure() {
  const { data: d, reload } = useData(() => GET('/commission-structure'), []);
  const [q, setQ] = useState('');
  if (!d) return <div className="empty">Loading...</div>;
  const rows = d.rows.filter((r: Any) => `${r.university} ${r.country}`.toLowerCase().includes(q.toLowerCase().trim()));
  const del = async (r: Any) => { if (await confirmBox(`Delete the commission of ${r.university}? Agents no longer see it.`, { danger: true, ok: 'Delete' })) run(() => DEL(`/commission-structure/${r.id}`), 'Deleted', reload); };
  return (
    <div className="card">
      <div className="filters"><input aria-label="Search" placeholder="Search university or country" value={q} onChange={(e) => setQ(e.target.value)} /><span className="grow" /><span className="small muted">Every agent sees this table in the agent portal. A percentage is of the first-year tuition fee (Clause 8.5).</span>{d.can_edit ? <button className="btn sm primary" onClick={() => structureForm(null, reload)}>Add</button> : null}</div>
      {rows.length ? <div className="table-wrap"><table className="t cards"><thead><tr><th>University / Institution</th><th>Country</th><th>Bachelor</th><th>Master</th><th>Notes</th><th>Updated</th>{d.can_edit ? <th /> : null}</tr></thead><tbody>{rows.map((r: Any) => (
        <tr key={r.id}><td data-label="University"><b>{r.university}</b></td><td data-label="Country">{r.country}</td><td data-label="Bachelor">{rate(r.bachelor)}</td><td data-label="Master">{rate(r.master)}</td><td data-label="Notes" className="small" style={{ whiteSpace: 'pre-line', maxWidth: 280 }}>{r.note || '-'}</td><td data-label="Updated" className="small muted">{fmtDate(r.updated_at)}</td>
          {d.can_edit ? <td className="nowrap"><button className="btn xs" onClick={() => structureForm(r, reload)}>Edit</button> <button className="btn xs danger" onClick={() => del(r)}>Delete</button></td> : null}</tr>))}</tbody></table></div> : <div className="empty">{d.rows.length ? 'No match' : 'No commission added yet'}</div>}
    </div>
  );
}

// ---------- one agent ----------
const TABS: [string, string][] = [['students', 'Students'], ['chat', 'Chat'], ['commission', 'Commission'], ['invoices', 'Invoices'], ['agreement', 'Agreement'], ['profile', 'Details']];
export function AgentDetail({ id, tab }: { id: string; tab: string }) {
  const { data: a, reload } = useData(() => GET(`/agents/${id}`), [id]);
  if (!a) return <div className="empty">Loading...</div>;
  const move = async () => {
    const r = await formModal<Any>({ title: 'Change counsellor', size: 'sm', values: { counsellor_id: a.counsellor_id }, fields: [counsellorField(), { k: 'reason', label: 'Reason (optional)', col: 6 }],
      intro: <p style={{ marginTop: 0 }}>All students of this agent move to the new counsellor too.</p>, save: (v) => POST(`/agents/${id}/counsellor`, v) });
    if (r) { toast(`Counsellor changed. ${r.moved} student(s) moved.`, 'ok'); reload(); }
  };
  const pause = async () => { const r = await confirmBox('Pause this agent? The agent is logged out at once and cannot log in. The students stay with the counsellor.', { danger: true, ok: 'Pause agent', reason: true }); if (r) run(() => POST(`/agents/${id}/suspend`, { reason: r }), 'Agent paused', reload); };
  const edit = async () => {
    const values = { company_name: a.company_name, signatory_name: a.signatory_name, designation: a.designation, email: a.email, country_code: a.country_code, phone: a.phone, city: a.city, registration_no: a.registration_no, address: a.address };
    const r = await formModal({ title: 'Edit agent', values, fields: DETAILS(true), save: (v) => PUT(`/agents/${id}`, v),
      intro: a.signed_at ? <div className="info-box small" style={{ marginBottom: 12 }}>The signed document keeps the details it was signed with.</div> : undefined });
    if (r) { toast('Saved', 'ok'); reload(); }
  };
  const can = a.can;
  return (
    <>
      <div className="page-head"><Link className="btn ghost" href="/agents">← Agents</Link>
        <div className="grow"><h1>{a.company_name} <Status s={a.status} /></h1><div className="sub">{[a.code, a.signatory_name, `${a.country_code ?? ''} ${a.phone ?? ''}`.trim(), a.email].filter(Boolean).join(' · ')}</div><div className="sub">Counsellor: <b>{a.counsellor || 'not chosen yet'}</b></div></div>
        {can.approve && ['Requested', 'Rejected'].includes(a.status) ? <button className="btn primary" onClick={() => approve(a, reload)}>Approve</button> : null}
        {can.approve && ['Requested', 'Invited'].includes(a.status) ? <button className="btn danger" onClick={() => decline(a, reload)}>Decline</button> : null}
        {can.approve && a.status === 'Invited' ? <button className="btn" onClick={() => resend(a, reload)}>Send link again</button> : null}
        {can.counsellor && !['Requested', 'Rejected'].includes(a.status) ? <button className="btn" onClick={move}>Change counsellor</button> : null}
        {can.counsellor ? <button className="btn" onClick={edit}>Edit</button> : null}
        {can.approve && a.status === 'Active' ? <button className="btn danger" onClick={pause}>Pause</button> : null}
        {can.approve && a.status === 'Suspended' ? <button className="btn primary" onClick={() => run(() => POST(`/agents/${id}/activate`), 'Agent is active again', reload)}>Activate</button> : null}
      </div>
      {a.reason ? <div className="warn-box" style={{ marginBottom: 16 }}>Reason: {a.reason}</div> : null}
      <div className="tabs" style={{ marginBottom: 16 }}>{TABS.map(([k, l]) => <Link key={k} replace scroll={false} href={`/agents/${id}?tab=${k}`} className={tab === k ? 'on' : ''}>{l}{k === 'students' ? <> <span className="n">{a.students.length}</span></> : k === 'chat' && a.unread ? <> <span className="n red">{a.unread}</span></> : k === 'invoices' && a.proofs_to_check ? <> <span className="n red">{a.proofs_to_check}</span></> : null}</Link>)}</div>
      {tab === 'chat' ? <AgentChat id={id} read={reload} /> : tab === 'commission' ? <Commissions a={a} reload={reload} /> : tab === 'invoices' ? <AgentInvoices id={id} reload={reload} /> : tab === 'agreement' ? <Agreement a={a} /> : tab === 'profile' ? <Profile a={a} /> : <Students a={a} />}
    </>
  );
}

function Students({ a }: { a: Any }) {
  return (
    <div className="card">{a.students.length ? <div className="table-wrap"><table className="t cards"><thead><tr><th>Student</th><th>Contact</th><th>Counsellor</th><th>Documents to check</th><th>New applications</th><th>Applications</th><th>Status</th><th>Added</th></tr></thead><tbody>{a.students.map((s: Any) => (
      <tr key={s.id}><td data-label="Student">{s.can_open ? <Link href={`/students/${s.id}`}><b>{s.name}</b></Link> : <b>{s.name}</b>}<div className="small muted">{s.code}</div></td><td data-label="Contact">{s.phone}<div className="small muted">{s.email}</div></td><td data-label="Counsellor">{s.counsellor || '-'}</td>
        <td data-label="Documents to check">{s.documents_to_check ? <Link className="badge orange" href={`/students/${s.id}/documents`}>{s.documents_to_check}</Link> : 0}</td><td data-label="New applications">{s.open_requests ? <Link className="badge orange" href="/requests">{s.open_requests}</Link> : 0}</td>
        <td data-label="Applications">{s.applications}</td><td data-label="Status"><span className="badge">{s.status}</span></td><td data-label="Added">{fmtDate(s.created_at)}</td></tr>))}</tbody></table></div> : <div className="empty">This agent has not added a student yet</div>}</div>
  );
}

/** One thread with the agent: about one student, or the general one. Also the Chat tab of an agent's student. */
export function AgentThread({ agent, student, read }: { agent: string; student: string; read?: () => void }) {
  const [d, setD] = useState<Any | null>(null), [error, setError] = useState(''), [txt, setTxt] = useState(''), [app, setApp] = useState(''), [busy, setBusy] = useState(false);
  const files = useRef<HTMLInputElement>(null), box = useRef<HTMLDivElement>(null), last = useRef('');
  const load = useCallback(() => GET(`/agents/${agent}/chat/${student}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [agent, student]);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 10000);
    return () => clearInterval(t);
  }, [load]);
  const newest = d?.messages.at(-1)?.id ?? '';
  useEffect(() => { if (!d || newest === last.current) return; last.current = newest; if (box.current) box.current.scrollTop = box.current.scrollHeight; read?.(); }, [d, newest]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="card"><div className="empty">{error || 'Loading...'}</div></div>;
  const s = d.student, apps: Any[] = d.apps;
  const send = async () => {
    const fd = new FormData(); fd.append('body', txt); if (s) fd.append('student_id', s.id); if (app) fd.append('app_id', app);
    for (const f of Array.from(files.current?.files ?? [])) fd.append('files', f);
    setBusy(true);
    try { await SEND('post', `/agents/${agent}/chat`, fd); setTxt(''); if (files.current) files.current.value = ''; await load(); } catch (e) { showError(e); } finally { setBusy(false); }
  };
  const tag = (code: string) => { const a = apps.find((x) => x.code === code); return <>App ID <b>{code}</b>{a ? ` · ${a.university}, ${a.course}` : ''}</>; };
  return (
    <div className="card"><div className="hd"><h2>{s ? <>{s.name} <span className="mono muted small">{s.code}</span></> : 'General'}</h2><span className="muted small">Chat with agent {d.agent}. The student does not see it.</span></div><div className="bd">
      <div className="comments" ref={box} style={{ maxHeight: 460, overflowY: 'auto' }}>{d.messages.length ? d.messages.map((m: Any) => (
        <div key={m.id} className={`cm ${m.mine ? 'me' : ''}`}><div className="who">{m.sender_name} <span className="muted">{fmtDT(m.sent_at)}</span>{m.mine ? <span className="muted"> · {m.read_at ? 'read ' + fmtDT(m.read_at) : 'sent'}</span> : null}</div>
          {m.app_code ? <div className="small" style={{ borderLeft: '3px solid var(--brand-2)', paddingLeft: 6, margin: '3px 0' }}>{tag(m.app_code)}</div> : null}
          <div className="txt">{m.body || ''}</div>{m.attachments.map((x: Any) => <div key={x.id}><a href="#" className="small" onClick={(e) => { e.preventDefault(); openFile(`/agents/${agent}/chat/files/${x.id}/open`); }}>📎 {x.name}</a></div>)}</div>
      )) : <div className="empty">No messages yet</div>}</div>
      {d.active ? <div style={{ marginTop: 10 }}>
        <textarea className="input" style={{ height: 80, padding: '8px 10px' }} maxLength={2000} placeholder="Message to the agent" value={txt} onChange={(e) => setTxt(e.target.value)} />
        <div className="row" style={{ marginTop: 6 }}>{apps.length ? <select className="input" aria-label="Which application" style={{ maxWidth: 320 }} value={app} onChange={(e) => setApp(e.target.value)}><option value="">About the student</option>{apps.filter((a) => a.open || a.id === app).map((a) => <option key={a.id} value={a.id}>{a.code} · {a.university}</option>)}</select> : null}
          <input type="file" ref={files} multiple /><span className="grow" /><button className="btn primary" disabled={busy} onClick={send}>Send</button></div></div> : <p className="small muted">This agent has no active login, so no message can be sent.</p>}
    </div></div>
  );
}
function AgentChat({ id, read }: { id: string; read: () => void }) {
  const { data: d, reload } = useData(() => GET(`/agents/${id}/chat`), [id]);
  const phone = usePhone();
  const [pick, setPick] = useState<string | null>(null);
  const key = (t: Any) => t.student_id ?? 'general';
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) reload(); }, 20000); return () => clearInterval(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // a computer opens the newest chat at once, a phone shows the list first
  useEffect(() => { if (d && !phone) setPick((p) => p ?? key([...d.threads].sort((a: Any, b: Any) => String(b.last_at ?? '').localeCompare(String(a.last_at ?? '')))[0])); }, [d, phone]);
  if (!d) return <div className="empty">Loading...</div>;
  const open = pick ?? '';
  return (
    <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : '300px minmax(0, 1fr)', gap: 16, alignItems: 'start' }}>
      {phone && open ? <div><button className="btn sm" onClick={() => setPick(null)}>← All chats</button></div> : (
        <div className="card" style={{ maxHeight: 640, overflowY: 'auto' }}><table className="t"><tbody>{d.threads.map((t: Any) => (
          <tr key={key(t)} className="click" style={open === key(t) ? { background: 'var(--indigo-soft)' } : undefined} onClick={() => setPick(key(t))}>
            <td><b>{t.name}</b> {t.unread ? <span className="badge red">{t.unread}</span> : null}<div className="small muted">{t.last ? `${t.last_mine ? 'You: ' : ''}${t.last}` : t.code ?? 'Questions without a student'}</div></td>
            <td className="small muted nowrap">{t.last_at ? ago(t.last_at) : ''}</td></tr>))}</tbody></table></div>)}
      {open ? <AgentThread key={open} agent={id} student={open} read={() => { reload(); read(); }} /> : null}
    </div>
  );
}

async function showBank(a: Any) {
  try {
    const b = await GET(`/agents/${a.id}/bank`);
    openOverlay((close) => (
      <Modal title={`Bank account: ${a.company_name}`} size="sm" close={close} foot={<button className="btn" onClick={close}>Close</button>}>
        {b.changed ? <div className="warn-box" style={{ marginBottom: 12 }}>The agent changed these details on {fmtDT(b.updated_at)}. Confirm them by phone before you pay.</div> : null}
        <div className="kv"><Kv k="Account holder" full>{b.account_name}</Kv><Kv k="Account number" full><b className="mono">{b.account_no}</b></Kv>{b.country === 'India' ? <><Kv k="IFSC"><b className="mono">{b.ifsc}</b></Kv><Kv k="Account type">{b.account_type}</Kv></> : null}
          <Kv k="SWIFT / BIC">{b.swift}</Kv><Kv k="Bank">{b.bank_name}</Kv><Kv k="Branch">{b.branch}</Kv><Kv k="Saved on">{fmtDT(b.updated_at)}</Kv></div>
      </Modal>));
  } catch (e) { showError(e); }
}
function BankLine({ a }: { a: Any }) {
  return (
    <div className="card" style={{ marginBottom: 16 }}><div className="hd"><h2 className="grow">Bank account</h2>{a.bank ? <span className="small">Account •••• {a.bank.last4}, saved {fmtDate(a.bank.updated_at)}{a.bank.changed ? <> <span className="badge orange">Changed by the agent</span></> : null}</span> : <span className="small muted">The agent has not added bank details yet</span>}
      {a.bank && a.can.commission ? <button className="btn sm" onClick={() => showBank(a)}>Show bank details</button> : null}</div></div>
  );
}
function Commissions({ a, reload }: { a: Any; reload: () => void }) {
  const form = async (c: Any | null) => {
    const r = await formModal({ title: c ? 'Edit commission' : 'Add commission', saveLabel: 'Save', values: c ? { ...c, file: undefined } : { currency: 'EUR', status: 'Pending' },
      fields: [{ k: 'title', label: 'What is it for', req: true, col: 6, maxlength: 150, placeholder: 'Example: Commission for the September 2026 intake' }, { k: 'student_id', label: 'Student (optional)', type: 'select', opts: a.students.map((s: Any) => [s.id, s.name]), col: 3 },
        { k: 'university', label: 'University', col: 3, list: universities() }, { k: 'amount', label: 'Amount', type: 'number', min: 0, step: 0.01, req: true, col: 3 }, { k: 'currency', label: 'Currency', type: 'select', noBlank: true, opts: CURRENCIES, col: 1 },
        { k: 'status', label: 'Status', type: 'select', noBlank: true, opts: ['Pending', 'Approved', 'Paid'], col: 1 }, { k: 'date', label: 'Date', type: 'date', col: 3 },
        { k: 'file', label: c?.file_name ? `File (now: ${c.file_name})` : 'File (optional: statement or payment proof)', type: 'file', accept: '.pdf,.jpg,.jpeg,.png', col: 3 }, { k: 'note', label: 'Note for the agent', type: 'textarea', rows: 2, col: 6 }],
      save: (v) => { const fd = toFormData(Object.fromEntries(['title', 'student_id', 'university', 'amount', 'currency', 'status', 'date', 'file', 'note'].map((k) => [k, v[k]]))); return c ? SEND('put', `/agent-commissions/${c.id}`, fd) : SEND('post', `/agents/${a.id}/commissions`, fd); } });
    if (r) { toast('Saved. The agent was told.', 'ok'); reload(); }
  };
  const del = async (c: Any) => { if (await confirmBox(`Delete "${c.title}"?`, { danger: true, ok: 'Delete' })) run(() => DEL(`/agent-commissions/${c.id}`), 'Deleted', reload); };
  const ok = a.can.commission;
  return (
    <><BankLine a={a} /><div className="card"><div className="hd"><h2 className="grow">Commission</h2>{a.totals.map((t: Any) => <span key={t.currency} className="small">{t.currency}: pending {money(t.pending, t.currency)}, approved {money(t.approved, t.currency)}, <b>paid {money(t.paid, t.currency)}</b></span>)}{ok ? <button className="btn sm primary" onClick={() => form(null)}>Add commission</button> : null}</div><div className="bd flush">
      {a.commissions.length ? <div className="table-wrap"><table className="t cards"><thead><tr><th>Date</th><th>Details</th><th>Student</th><th>University</th><th>Amount</th><th>Status</th><th>File</th>{ok ? <th /> : null}</tr></thead><tbody>{a.commissions.map((c: Any) => (
        <tr key={c.id}><td data-label="Date">{fmtDate(c.date)}</td><td data-label="Details"><b>{c.title}</b>{c.note ? <div className="small muted">{c.note}</div> : null}</td><td data-label="Student">{c.student || '-'}</td><td data-label="University">{c.university || '-'}</td><td data-label="Amount"><b>{money(c.amount, c.currency)}</b></td>
          <td data-label="Status"><span className={`badge ${COM[c.status]}`}>{c.status}</span></td><td data-label="File">{c.file_name ? <button className="btn xs" onClick={() => openFile(`/agent-commissions/${c.id}/open`)}>Open</button> : '-'}</td>
          {ok ? <td className="nowrap"><button className="btn xs" onClick={() => form(c)}>Edit</button> <button className="btn xs danger" onClick={() => del(c)}>Delete</button></td> : null}</tr>))}</tbody></table></div> : <div className="empty">No commission yet</div>}</div></div></>
  );
}

function Agreement({ a }: { a: Any }) {
  const g = a.agreement;
  if (!g) return <div className="card"><div className="empty">{a.status === 'Active' ? 'Not signed yet. The agent must sign at the next login before using the portal.' : 'Not signed yet.'}</div></div>;
  return (
    <div className="card"><div className="hd"><h2 className="grow">Agent Declaration & Consent (signed)</h2><button className="btn sm primary" onClick={() => download(`/agents/${a.id}/agreement.pdf`, `${g.doc_code}.pdf`, true).catch(showError)}>Open signed PDF</button></div><div className="bd"><div className="kv">
      <Kv k="Document ID">{g.doc_code}</Kv><Kv k="Version">{g.version}</Kv><Kv k="Agent Constitution accepted">{g.constitution_version ? `Version ${g.constitution_version}` : ''}</Kv><Kv k="Account active since">{fmtDT(a.signed_at)}</Kv>{a.agreed ? <Kv k="Agreed at registration">{`Version ${a.agreed.version}, ${fmtDT(a.agreed.at)}`}</Kv> : null}<Kv k="Signed on">{fmtDT(g.signed_at)}</Kv><Kv k="Signed by">{g.typed_name}</Kv><Kv k="IP address">{g.ip}</Kv><Kv k="Designation">{g.details?.designation}</Kv><Kv k="Company">{g.details?.company}</Kv><Kv k="Registration number">{g.details?.registration}</Kv><Kv k="Address" full>{g.details?.address}</Kv>
      <Kv k="Fingerprint (SHA-256)" full><span className="small mono" style={{ wordBreak: 'break-all' }}>{g.sha256}</span></Kv></div>{a.new_version ? <div className="warn-box" style={{ marginTop: 16 }}>A new version is published. The agent must sign it by {fmtDate(a.new_version.by)} and cannot add new students until then.</div> : null}</div></div>
  );
}

function Profile({ a }: { a: Any }) {
  return (
    <div className="card"><div className="bd"><div className="kv">
      <Kv k="Company name">{a.company_name}</Kv><Kv k="Registration number">{a.registration_no}</Kv><Kv k="Authorised signatory">{a.signatory_name}</Kv><Kv k="Designation">{a.designation}</Kv><Kv k="Email">{a.email}</Kv><Kv k="Mobile number">{a.country_code} {a.phone}</Kv><Kv k="City">{a.city}</Kv><Kv k="Address" full>{a.address}</Kv>
      <Kv k="Requested">{fmtDT(a.requested_at)}</Kv><Kv k="Link sent">{fmtDT(a.invite_sent_at)}</Kv><Kv k="Last seen">{a.last_seen_at ? ago(a.last_seen_at) : ''}</Kv><Kv k="Message with the request" full>{a.message}</Kv>
      <Kv k="Staff of the agent (at most 2)" full>{a.staff?.length ? a.staff.map((p: Any) => <div key={p.id}>{p.name} · {p.email} · {p.phone}{p.active ? '' : ' · switched off'}<span className="small muted"> · {p.rights.join(', ')}{p.last_login_at ? ` · last login ${ago(p.last_login_at)}` : ''}</span></div>) : ''}</Kv></div></div></div>
  );
}
