'use client';

import { use } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { GET, PUT } from '@/le/api';
import { Applications } from '@/le/Applications';
import { Documents } from '@/le/Documents';
import { InfoForm } from '@/le/InfoForm';
import { Kv, Loaded, may, useLoad, useMe, type Any } from '@/le/a';
import { fmtDate } from '@/le/format';

const TABS = [['overview', 'Overview'], ['information', 'Information'], ['documents', 'Documents'], ['applications', 'Applications']];

const NEED: Record<string, string> = { information: 'students', documents: 'documents', applications: 'applications' };

function Apps({ id }: { id: string }) {
  const st = useLoad(() => GET(`/students/${id}/applications`), [id]);
  return <Loaded state={st}>{(d) => (
    <div className="a-stack">
      {d.suggested.length ? (
        <div className="card"><div className="hd"><h2>Suggested by your counsellor</h2></div><div className="bd flush">{d.suggested.map((s: Any) => (
          <div key={s.id} className="d-row">
            <div className="grow"><b>{s.university}</b><div className="small">{s.course}</div><div className="small muted">{[s.country, s.intake, s.deadline ? `deadline ${fmtDate(s.deadline)}` : ''].filter(Boolean).join(' · ')}</div>{s.remark ? <div className="small">{s.remark}</div> : null}</div>
            {s.course_id ? <Link className="btn sm primary" href={`/apply?student=${id}&course=${s.course_id}`}>Apply</Link> : <Link className="btn sm" href={`/chat?student=${id}`}>Ask your counsellor</Link>}
          </div>
        ))}</div></div>
      ) : null}
      <Applications d={d} reload={st.reload} />
    </div>
  )}</Loaded>;
}

function Overview({ s, id }: { s: Any; id: string }) {
  const me = useMe((x) => x.me);
  const step = (n: number, title: string, text: string, label: string, href: string) => (
    <div className="d-row"><div className="grow"><b>{n}. {title}</b><div className="small muted">{text}</div></div><Link className="btn sm" href={href}>{label}</Link></div>
  );
  return (
    <div className="a-stack">
      <div className="card"><div className="hd"><h2>Progress</h2></div><div className="bd"><div className="journey">
        {s.journey.steps.map((x: string, i: number) => <div key={x} data-n={i + 1} className={`st${i < s.journey.current ? ' done' : i === s.journey.current ? ' cur' : ''}`}>{x}</div>)}</div></div></div>
      <div className="card"><div className="hd"><h2>Next steps</h2></div><div className="bd flush">
        {may(me, 'students') && step(1, 'Information', `${s.information?.percent ?? 0}% complete`, 'Fill in', `/students/${id}?tab=information`)}
        {may(me, 'documents') && step(2, 'Documents', s.rejected_documents ? `${s.rejected_documents} not accepted, please upload again` : 'Upload the documents in the list', 'Upload', `/students/${id}?tab=documents`)}
        {may(me, 'applications') && step(3, 'Apply', 'Choose a course and send the application', 'Find a course', `/courses?student=${id}`)}</div></div>
      <div className="card"><div className="hd"><h2>Details</h2></div><div className="bd"><div className="kv">
        <Kv k="Name">{s.name}</Kv><Kv k="Student ID">{s.code}</Kv><Kv k="Status">{s.status}</Kv><Kv k="Email">{s.email}</Kv><Kv k="Mobile number">{s.phone}</Kv><Kv k="Added on">{fmtDate(s.created_at)}</Kv></div></div></div>
    </div>
  );
}

export default function Student({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const me = useMe((s) => s.me), want = useSearchParams().get('tab') ?? 'overview';
  const tab = !NEED[want] || may(me, NEED[want]) ? want : 'overview';
  const st = useLoad(() => GET(`/students/${id}`), [id, tab]);
  return <Loaded state={st}>{(s) => (
    <>
      <div className="page-head"><div className="grow"><h1>{s.name}</h1><div className="sub">{[s.code, s.phone, s.email].filter(Boolean).join(' · ')}</div></div>
        {may(me, 'chat') ? <Link className="btn" href={`/chat?student=${id}`}>Chat</Link> : null}{may(me, 'applications') ? <Link className="btn primary" href={`/courses?student=${id}`}>Apply to a course</Link> : null}</div>
      <div className="tabs" style={{ marginBottom: 20 }}>{TABS.filter(([k]) => !NEED[k] || may(me, NEED[k])).map(([k, l]) => (
        <Link key={k} replace scroll={false} href={`/students/${id}?tab=${k}`} className={tab === k ? 'on' : ''}>{l}{k === 'documents' && s.rejected_documents ? <> <span className="n red">{s.rejected_documents}</span></> : null}</Link>
      ))}</div>
      {tab === 'documents' ? <Documents student={id} changed={st.reload} />
        : tab === 'applications' ? <Apps id={id} />
        : tab === 'information' ? <InfoForm mode="staff" intro="The details the university needs. Please fill them in as in the passport and the certificates." load={() => GET(`/students/${id}/information`)} save={(k, b) => PUT(`/students/${id}/information/${k}`, b)} />
        : <Overview s={s} id={id} />}
    </>
  )}</Loaded>;
}
