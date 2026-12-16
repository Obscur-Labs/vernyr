'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { GET, POST, download } from '@/le/api';
import { M } from '@/le/meta';
import { ago, fmtDT, qs } from '@/le/format';
import { Options } from '@/le/form';
import { ListView, type ListHandle } from '@/le/ListView';
import { Modal, confirmBox, openOverlay, showError, toast } from '@/le/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
const COL: Record<string, string> = { Pending: 'orange', Approved: 'green', Rejected: 'red' };
const Badge = ({ s }: { s: string }) => <span className={`badge ${COL[s] ?? 'grey'}`}>{s}</span>;
const check = (ok: boolean | null) => (ok === true ? <span className="badge green">Yes</span> : ok === false ? <span className="badge red">No</span> : <span className="badge grey">Could not be checked now</span>);
const KV = ({ k, children, full }: { k: string; children: React.ReactNode; full?: boolean }) => <div className={full ? 'full' : ''}><div className="k">{k}</div><div className="v">{children}</div></div>;

function Detail({ r, close, reload }: { r: any; close: () => void; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { showError(e); } finally { setBusy(false); } };
  const approve = async () => {
    if (!(await confirmBox(<>Share the signed document <b>{r.doc_code}</b> of <b>{r.student_name || r.document.signer}</b> with {r.name}, {r.organisation}? A link is emailed to <b>{r.email}</b> right away and works for 7 days.</>, { title: 'Approve and send email', ok: 'Approve and send', cancel: 'Cancel' }))) return;
    await run(async () => {
      const x = await POST(`/verification-requests/${r.id}/approve`);
      toast(x.emailed ? `Approved. Email sent to ${r.email}` : 'Approved. Email is in sandbox mode, so nothing was sent', x.emailed ? 'ok' : ''); close(); reload();
    });
  };
  const reject = async () => {
    const reason = await confirmBox('Reject this request? The document is not shared, and no email is sent.', { reason: true, reasonLabel: 'Reason (internal)', danger: true, ok: 'Reject', cancel: 'Cancel' });
    if (reason) await run(async () => { await POST(`/verification-requests/${r.id}/reject`, { reason }); toast('Request rejected', 'ok'); close(); reload(); });
  };
  const d = r.document;
  return (
    <Modal title={`Verification request: ${r.doc_code}`} size="lg" close={close} foot={r.status === 'Pending' && M.can('documents', 'edit') ? <>
      <button className="btn danger" disabled={busy} onClick={reject}>Reject</button>
      <button className="btn primary" disabled={busy || d.file_intact !== true || d.record_intact === false} onClick={approve}>{busy ? 'Please wait...' : 'Approve and send email'}</button>
    </> : undefined}>
      <div className="row" style={{ marginBottom: 10 }}><Badge s={r.status} /><span className="small muted">Asked {fmtDT(r.requested_at)}</span></div>
      <h3>Who is asking</h3>
      <div className="kv">
        <KV k="Full name">{r.name}</KV><KV k="Organisation">{r.organisation}</KV><KV k="Designation">{r.designation}</KV><KV k="Email (confirmed by code)">{r.email}</KV>
        <KV k="Mobile (not confirmed)">{r.mobile}</KV><KV k="IP address">{r.ip || '-'}</KV><KV k="Purpose of verification" full>{r.purpose}</KV>
      </div>
      <h3>The signed document</h3>
      <div className="kv">
        <KV k="Student">{r.student_name || '-'} <span className="mono small muted">{r.student_code}</span>{' '}
          {r.student_id ? <Link className="small" href={`/students/${r.student_id}`} onClick={close}>Open student</Link> : r.lead_id ? <Link className="small" href={`/leads/${r.lead_id}`} onClick={close}>Open lead</Link> : null}</KV>
        <KV k="Signed by">{d.signer}</KV><KV k="Signed on">{d.signed_ist}</KV><KV k="Version">{d.version}</KV>
        <KV k="Stored original is unchanged">{check(d.file_intact)}</KV><KV k="Signing record is unchanged">{check(d.record_intact)}</KV>
        <div className="full"><button className="btn" onClick={() => download(`/verification-requests/${r.id}/document`, `${r.doc_code}.pdf`, true).catch(showError)}>Open the signed PDF</button></div>
      </div>
      {r.status !== 'Pending' ? <><h3>Decision</h3><div className="kv">
        <KV k={`${r.status} by`}>{r.decided_by || '-'}</KV><KV k="On">{fmtDT(r.decided_at)}</KV>
        {r.status === 'Approved' ? <><KV k="Link valid until">{fmtDT(r.link_until)}</KV><KV k="Times opened">{r.opened}</KV></> : <KV k="Reason" full>{r.reject_reason}</KV>}
      </div></> : null}
    </Modal>
  );
}

export default function Page() {
  const lv = useRef<ListHandle>(null);
  const [f, setF] = useState<Record<string, string>>({ status: 'Pending' });
  const open = async (id: string) => {
    try { const r = await GET('/verification-requests/' + id); openOverlay((close) => <Detail r={r} close={close} reload={() => lv.current?.reload()} />); } catch (e) { showError(e); }
  };
  return (
    <>
      <div className="page-head"><div><h1>Verification requests</h1><div className="sub">People who entered a Document ID on the public verify page. Check who is asking: the signed document is emailed to them only after you approve.</div></div></div>
      <ListView<any> ref={lv} listKey="verification-requests" noPaging filters={f} setFilters={(v) => setF((s) => ({ ...s, ...v }))} fetch={(p) => GET('/verification-requests' + qs(p))} onRow={(r) => open(r.id)} empty="No requests"
        filtersUi={<select aria-label="Status" value={f.status} onChange={(e) => setF({ status: e.target.value })}><Options list={['Pending', 'Approved', 'Rejected']} /><option value="">All</option></select>}
        columns={[
          { k: 'doc_code', label: 'Document ID', render: (r) => <span className="mono">{r.doc_code}</span> },
          { k: 'student_name', label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="small muted">{r.student_code}</div></> },
          { k: 'name', label: 'Asked by', render: (r) => <><b>{r.name}</b><div className="small muted">{r.designation}</div></> },
          { k: 'organisation', label: 'Organisation' }, { k: 'purpose', label: 'Purpose' }, { k: 'email', label: 'Email' },
          { k: 'requested_at', label: 'Asked', render: (r) => ago(r.requested_at) }, { k: 'status', label: 'Status', render: (r) => <Badge s={r.status} /> },
        ]} />
    </>
  );
}
