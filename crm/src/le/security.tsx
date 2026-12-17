'use client';

import { useState } from 'react';
import { POST } from './api';
import { ago, fmtDT, qs } from './format';
import { Options, formModal } from './form';
import { confirmBox, toast } from './ui';
import { Loading, act, useLoad, type Any } from './console';
import { useMeta } from './meta';

/** Login security, only for the Super Admin: new systems to approve, logins locked after 3 wrong attempts, every login, and the Super Admin accounts. */

const KIND: Record<string, string> = { super: 'Super Admin', staff: 'Staff', student: 'Student', university: 'University', agent: 'Agent', agent_staff: 'Agent staff', unknown: 'Unknown' };
const RESULT: Record<string, [string, string]> = { ok: ['Logged in', 'green'], wrong: ['Wrong password', 'red'], locked: ['Locked', 'red'], new_device: ['New system, waiting', 'orange'], blocked_device: ['Blocked system', 'red'],
  code_sent: ['Password right, code sent', 'blue'], wrong_code: ['Wrong code', 'red'] };
const COL: Record<string, string> = { Pending: 'orange', Approved: 'green', Blocked: 'red' };

function Logins() {
  const [f, setF] = useState<Record<string, string>>({ q: '', kind: '', result: '', page: '1' });
  const [d, , err] = useLoad('/security/logins' + qs(f));
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value, page: '1' });
  const page = Number(f.page), pages = d ? Math.max(1, Math.ceil(d.total / d.size)) : 1;
  return (
    <div className="card" style={{ marginTop: 14 }}><div className="hd"><h2>Login record</h2><span className="muted small">Every login of staff, students, universities and agents: who, when, from which IP and system.</span></div>
      <div className="filters" style={{ padding: '12px 16px' }}>
        <input type="search" placeholder="Search name, login ID, IP" value={f.q} onChange={set('q')} />
        <select value={f.kind} onChange={set('kind')}><option value="">Everybody</option><Options list={[['staff', 'Staff'], ['student', 'Students'], ['agent', 'Agents and their staff'], ['university', 'Universities'], ['unknown', 'Unknown login IDs']]} /></select>
        <select value={f.result} onChange={set('result')}><option value="">All results</option><option value="ok">Logged in</option><option value="refused">Refused</option></select>
      </div>
      {!d ? <Loading err={err} /> : <><div className="table-wrap"><table className="tbl"><thead><tr><th>When</th><th>Who</th><th>Login ID</th><th>Result</th><th>System</th><th>IP</th></tr></thead><tbody>
        {d.rows.length ? d.rows.map((r: Any) => (
          <tr key={r.id}><td className="small nowrap">{fmtDT(r.at)}</td><td><b>{r.name || '-'}</b><div className="small muted">{KIND[r.kind] ?? r.kind}{r.kind === 'staff' && r.role ? ` (${r.role})` : ''}</div></td><td className="small">{r.identifier}</td>
            <td><span className={`badge ${RESULT[r.result]?.[1] ?? ''}`}>{RESULT[r.result]?.[0] ?? r.result}</span></td><td className="small">{r.device}</td><td className="small mono">{r.ip}</td></tr>
        )) : <tr><td colSpan={6} className="empty">No logins found</td></tr>}</tbody></table></div>
        <div className="bd row"><span className="small muted grow">{d.total} record(s)</span><button className="btn sm" disabled={page <= 1} onClick={() => setF({ ...f, page: String(page - 1) })}>Previous</button><span className="small">{page} / {pages}</span><button className="btn sm" disabled={page >= pages} onClick={() => setF({ ...f, page: String(page + 1) })}>Next</button></div></>}
    </div>
  );
}

export function LoginSecurity() {
  const me = useMeta((s) => s.me);
  const [d, load, err] = useLoad('/security');
  if (!d) return <Loading err={err} />;
  const decide = (x: Any, action: 'approve' | 'block') => act(async () => {
    if (!(await confirmBox(action === 'approve' ? `Allow ${x.user} to log in from this system (${x.label}, IP ${x.ip})? Approve it only if you know that it is really ${x.user}.${devices.some((y: Any) => y.id !== x.id && y.status === 'Approved' && y.user_id === x.user_id && y.device_kind === x.device_kind) ? ` The earlier ${x.device_kind} of ${x.user} stops working at once.` : ''}` : `Block this system of ${x.user}? Every open session of ${x.user} ends now.`))) return;
    await POST(`/security/devices/${x.id}/${action}`); toast(action === 'approve' ? 'Approved' : 'Blocked', 'ok'); load();
  });
  const unlock = (x: Any) => act(async () => { if (await confirmBox(`Unlock ${x.name || x.identifier} before the 24 hours are over?`)) { await POST(`/security/locks/${x.id}/unlock`); toast('Unlocked', 'ok'); load(); } });
  const add = act(async () => {
    const r = await formModal({ title: 'Add a Super Admin', values: {}, saveLabel: 'Create account', save: (v) => POST('/security/super-admins', v),
      intro: <p style={{ marginTop: 0 }}>A Super Admin is always a new account. An Admin, Manager or Counsellor can never become one. The login needs the password, a code by email and Google Authenticator.</p>,
      fields: [{ k: 'name', label: 'Full name', req: true, col: 3 }, { k: 'email', label: 'Email (login)', type: 'email', req: true, col: 3 }, { k: 'password', label: 'Password', type: 'text', req: true, col: 6, help: 'Minimum 12 characters, with a letter and a number' }] });
    if (r) { toast('Super Admin created. The login page is /super', 'ok'); load(); }
  });
  const off = (x: Any) => act(async () => { if (await confirmBox(`Deactivate the Super Admin ${x.name}?`, { danger: true })) { await POST(`/security/super-admins/${x.id}/deactivate`); toast('Deactivated', 'ok'); load(); } });
  const order: Record<string, number> = { Pending: 0, Approved: 1, Blocked: 2 };
  const devices = [...d.devices].sort((a: Any, b: Any) => order[a.status] - order[b.status]), waiting = devices.filter((x: Any) => x.status === 'Pending').length;
  return (
    <>
      <div className="card"><div className="hd"><h2>Systems of the staff</h2>{waiting ? <span className="badge orange">{waiting} waiting</span> : null}<span className="muted small">Each staff member has one computer and one phone. Approving a new one ends the earlier one.</span></div>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Staff</th><th>System</th><th>IP</th><th>First seen</th><th>Last login</th><th>Status</th><th /></tr></thead><tbody>
          {devices.length ? devices.map((x: Any) => (
            <tr key={x.id}><td><b>{x.user || '-'}</b><div className="small muted">{x.role}</div></td><td className="small"><b>{x.device_kind === 'phone' ? 'Phone' : 'Computer'}</b><div className="muted">{x.label}</div></td><td className="small mono">{x.last_ip || x.ip}</td><td className="small">{fmtDT(x.created_at)}</td><td className="small">{x.last_at ? ago(x.last_at) : '-'}</td>
              <td><span className={`badge ${COL[x.status]}`}>{x.status}</span>{x.decided_by ? <div className="small muted">by {x.decided_by}</div> : null}</td>
              <td className="nowrap">{x.role === 'Super Admin' ? null : <>{x.status !== 'Approved' ? <button className="btn xs primary" onClick={decide(x, 'approve')}>Approve</button> : null}{' '}{x.status !== 'Blocked' ? <button className="btn xs danger" onClick={decide(x, 'block')}>Block</button> : null}</>}</td></tr>
          )) : <tr><td colSpan={7} className="empty">No system yet</td></tr>}</tbody></table></div></div>
      <div className="card" style={{ marginTop: 14 }}><div className="hd"><h2>Locked logins</h2><span className="muted small">3 wrong attempts lock a login for 24 hours.</span></div>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Who</th><th>Login ID</th><th>IP</th><th>Locked until</th><th /></tr></thead><tbody>
          {d.locks.length ? d.locks.map((x: Any) => (
            <tr key={x.id}><td><b>{x.name || 'No such account'}</b><div className="small muted">{KIND[x.kind] ?? x.kind}</div></td><td className="small">{x.identifier}</td><td className="small mono">{x.ip}</td><td className="small">{fmtDT(x.until)}</td><td><button className="btn xs" onClick={unlock(x)}>Unlock</button></td></tr>
          )) : <tr><td colSpan={5} className="empty">Nothing is locked</td></tr>}</tbody></table></div></div>
      <div className="card" style={{ marginTop: 14 }}><div className="hd"><h2>Super Admins</h2><span className="grow" /><button className="btn sm" onClick={add}>+ Add Super Admin</button></div>
        <div className="table-wrap"><table className="tbl"><tbody>{d.supers.map((x: Any) => (
          <tr key={x.id}><td><b>{x.name}</b><div className="small muted">{x.email || 'No email: cannot log in'}</div></td><td>{x.active ? <span className="badge green">Active</span> : <span className="badge grey">Inactive</span>}</td><td className="small">{x.authenticator ? 'Google Authenticator is set up' : 'Google Authenticator is set up at the first login'}</td>
            <td>{x.active && x.id !== me?.id ? <button className="btn xs danger" onClick={off(x)}>Deactivate</button> : null}</td></tr>))}</tbody></table></div></div>
      <Logins />
    </>
  );
}
