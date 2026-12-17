'use client';

import { DEL, GET, POST, PUT } from '@/le/api';
import { Kv, Loaded, STAFF_RIGHTS, logout, refreshMe, useLoad, useMe, type Any } from '@/le/a';
import { downloadAgreement } from '@/le/Gate';
import { fmtDT } from '@/le/format';
import { formModal, type Field, type Vals } from '@/le/form';
import { confirmBox, showError, toast } from '@/le/ui';
import { TOKEN_KEY } from '@/lib/api';

const india = (v: Vals) => v.country !== 'Other';
function BankCard() {
  const st = useLoad(() => GET('/bank'), []);
  const edit = async (b: Any | null) => {
    const r = await formModal<Any>({ title: b ? 'Change bank details' : 'Add bank details', values: { country: 'India', account_type: 'Current', ...b, account_no: '' },
      intro: <p style={{ marginTop: 0 }}>Vernyr pays your commission to this account. The account must be in the legal name of your company.</p>,
      fields: [
        { k: 'country', label: 'Where is the account?', type: 'select', noBlank: true, req: true, opts: [['India', 'In India'], ['Other', 'In another country']], col: 6 },
        { k: 'account_name', label: 'Account holder name', req: true, col: 6, maxlength: 120, help: 'Exactly as at the bank' }, { k: 'bank_name', label: 'Bank name', req: true, col: 3, maxlength: 120 }, { k: 'branch', label: 'Branch', col: 3, maxlength: 150 },
        { k: 'account_no', label: 'Account number / IBAN', req: true, col: 3, maxlength: 40 }, { k: 'account_no_again', label: 'Account number again', req: true, col: 3, maxlength: 40 },
        { k: 'ifsc', label: 'IFSC', req: true, col: 3, maxlength: 11, placeholder: 'HDFC0001234', show: india }, { k: 'account_type', label: 'Account type', type: 'select', noBlank: true, opts: ['Current', 'Savings'], col: 3, show: india },
        { k: 'swift', label: 'SWIFT / BIC', col: 3, maxlength: 11, help: 'Needed for an account outside India' },
        { k: 'password', label: 'Your portal password', type: 'password', req: true, col: 6, help: 'To be sure that it is you' },
      ], save: (v) => PUT('/bank', v) });
    if (r) { toast('Bank details saved', 'ok'); st.reload(); refreshMe(); }
  };
  return <Loaded state={st}>{({ bank: b }) => (
    <div className="card"><div className="hd"><h2 className="grow">Bank account for commission</h2><button className={`btn sm${b ? '' : ' primary'}`} onClick={() => edit(b)}>{b ? 'Change' : 'Add bank details'}</button></div><div className="bd">
      {b ? <><div className="kv"><Kv k="Account holder">{b.account_name}</Kv><Kv k="Bank">{b.bank_name}</Kv><Kv k="Branch">{b.branch}</Kv><Kv k="Account number">{b.account_no}</Kv>{b.country === 'India' ? <><Kv k="IFSC">{b.ifsc}</Kv><Kv k="Account type">{b.account_type}</Kv></> : null}<Kv k="SWIFT / BIC">{b.swift}</Kv><Kv k="Saved on">{fmtDT(b.updated_at)}</Kv></div>
        <p className="small muted" style={{ marginBottom: 0 }}>The account number is stored encrypted. Only the last 4 digits are shown here.</p></>
        : <p style={{ margin: 0 }}>No bank details yet. Add them so that Vernyr can pay your commission.</p>}</div></div>
  )}</Loaded>;
}

/** The agent's own staff: at most two. The agent makes the login and decides what they may do. */
function TeamCard() {
  const st = useLoad(() => GET('/team'), []);
  const PW: Field[] = [{ k: 'password', label: 'Password', type: 'password', req: true, col: 3, help: 'At least 8 characters, with a letter and a number' }, { k: 'confirm', label: 'Password again', type: 'password', req: true, col: 3 }];
  const base: Field[] = [{ k: 'name', label: 'Full name', req: true, col: 6, maxlength: 100 }, { k: 'phone', label: 'Mobile number', type: 'phone', req: true, col: 3 }, { k: 'email', label: 'Email (login)', type: 'email', req: true, col: 3, maxlength: 120 },
    { k: 'rights', label: 'What may this person do?', type: 'multi', req: true, opts: STAFF_RIGHTS, help: 'Commission, the bank account and the agreement are never shown to staff.' }];
  const edit = async (p: Any | null) => {
    const r = await formModal({ title: p ? `Edit ${p.name}` : 'Add staff member', values: p ? { ...p } : { country_code: '+91', rights: ['students', 'documents', 'applications', 'chat'] },
      intro: p ? undefined : <p style={{ marginTop: 0 }}>Give the email and the password to your staff member. They log in on the same page as you.</p>,
      fields: p ? [...base, { k: 'active', label: 'Can log in', type: 'checkbox', col: 6 }] : [...base, ...PW], save: (v) => (p ? PUT(`/team/${p.id}`, v) : POST('/team', v)) });
    if (r) { toast('Saved', 'ok'); st.reload(); }
  };
  const password = async (p: Any) => { if (await formModal({ title: `New password for ${p.name}`, size: 'sm', values: {}, fields: PW.map((f) => ({ ...f, col: 6 })), save: (v) => POST(`/team/${p.id}/password`, v) })) toast('Password changed', 'ok'); };
  const remove = async (p: Any) => { if (await confirmBox(`Remove ${p.name}? They cannot log in any more. Their work stays.`, { danger: true, ok: 'Remove' })) { try { await DEL(`/team/${p.id}`); toast('Removed', 'ok'); st.reload(); } catch (e) { showError(e); } } };
  return <Loaded state={st}>{(t: Any) => (
    <div className="card"><div className="hd"><h2 className="grow">Your staff</h2><span className="small muted">{t.rows.length} of {t.max}</span>{t.rows.length < t.max ? <button className="btn sm primary" onClick={() => edit(null)}>Add staff member</button> : null}</div><div className="bd flush">
      {t.rows.length ? t.rows.map((p: Any) => (
        <div key={p.id} className="d-row" style={{ flexWrap: 'wrap' }}><span className="grow"><b>{p.name}</b>{p.active ? null : <> <span className="badge grey">Switched off</span></>}{p.locked ? <> <span className="badge red">Locked for 24 hours</span></> : null}
          <div className="small muted">{p.email} · {p.country_code} {p.phone}{p.last_login_at ? ` · last login ${fmtDT(p.last_login_at)}` : ''}</div><div className="small">{STAFF_RIGHTS.filter(([k]) => p.rights.includes(k)).map(([, l]) => l.split(':')[0]).join(', ')}</div></span>
          <button className="btn sm" onClick={() => edit(p)}>Edit</button><button className="btn sm" onClick={() => password(p)}>New password</button><button className="btn sm danger" onClick={() => remove(p)}>Remove</button></div>
      )) : <div className="empty">You can give up to {t.max} people of your office their own login. They never see your commission.</div>}</div></div>
  )}</Loaded>;
}

export default function Account() {
  const me = useMe((s) => s.me);
  const own = !!me && !me.staff;
  const st = useLoad(() => (own ? GET('/agreement') : Promise.resolve(null as unknown as Any)), [own]);
  const password = async () => {
    const r = await formModal<{ token: string }>({ title: 'Change password', size: 'sm', fields: [{ k: 'current', label: 'Current password', type: 'password', req: true, col: 6 },
      { k: 'password', label: 'New password', type: 'password', req: true, col: 6, help: 'At least 8 characters, with a letter and a number' }, { k: 'confirm', label: 'Confirm new password', type: 'password', req: true, col: 6 }], save: (v) => POST('/password', v) });
    if (r) { localStorage.setItem(TOKEN_KEY, r.token); toast('Password changed', 'ok'); refreshMe(); }
  };
  if (!me) return null;
  const d = me.details;
  if (!d) return (
    <>
      <div className="page-head"><div className="grow"><h1>Account</h1><div className="sub">{me.company}</div></div><button className="btn" onClick={password}>Change password</button><button className="btn" onClick={logout}>Logout</button></div>
      <div className="card"><div className="hd"><h2>Your details</h2></div><div className="bd"><div className="kv"><Kv k="Name">{me.name}</Kv><Kv k="Email">{me.email}</Kv><Kv k="Mobile number">{me.country_code} {me.phone}</Kv><Kv k="Agency">{me.company}</Kv>
        <Kv k="You can use" full>{STAFF_RIGHTS.filter(([k]) => me.rights?.includes(k)).map(([, l]) => l).join(', ')}</Kv></div><p className="small muted" style={{ marginBottom: 0 }}>Your agency decides what you can use and changes these details.</p></div></div>
    </>
  );
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Account</h1><div className="sub">{me.code}</div></div><button className="btn" onClick={password}>Change password</button><button className="btn" onClick={logout}>Logout</button></div>
      <div className="a-stack">
        <div className="card"><div className="hd"><h2>Company details</h2></div><div className="bd"><div className="kv">
          <Kv k="Company name">{d.company}</Kv><Kv k="Registration number / GSTIN">{d.registration}</Kv><Kv k="Authorised person">{d.signatory}</Kv><Kv k="Designation">{d.designation}</Kv><Kv k="Email">{d.email}</Kv><Kv k="Mobile number">{d.phone}</Kv><Kv k="Your counsellor">{me.counsellor?.name}</Kv><Kv k="Address" full>{d.address}</Kv></div>
          <p className="small muted" style={{ marginBottom: 0 }}>These details are part of your signed document. To change them, write to your counsellor in the chat.</p></div></div>
        <TeamCard />
        <BankCard />
        <div className="card"><div className="hd"><h2 className="grow">Agent Declaration & Consent</h2><a className="btn sm" href="/constitution" target="_blank" rel="noopener">Read the Agent Constitution</a><button className="btn sm" onClick={downloadAgreement}>Download signed PDF</button></div><div className="bd">
          <Loaded state={st}>{(a) => <div className="kv"><Kv k="Document ID">{a.doc_code}</Kv><Kv k="Version">{a.version}</Kv><Kv k="Agent Constitution accepted">{a.constitution_version ? `Version ${a.constitution_version}` : ''}</Kv><Kv k="Account active since">{fmtDT(me.signed_at)}</Kv><Kv k="Signed by">{a.typed_name}</Kv><Kv k="Signed on">{fmtDT(a.signed_at)}</Kv><Kv k="Fingerprint (SHA-256)" full><span className="small" style={{ wordBreak: 'break-all' }}>{a.sha256}</span></Kv></div>}</Loaded></div></div>
      </div>
    </>
  );
}
