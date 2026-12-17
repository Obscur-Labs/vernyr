'use client';

import Link from 'next/link';
import { GET } from '@/le/api';
import { Loaded, may, useLoad, useMe } from '@/le/a';
import { ago, money } from '@/le/format';

export default function Dashboard() {
  const me = useMe((s) => s.me);
  const st = useLoad(() => GET('/dashboard'), []);
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Welcome, {me?.name}</h1><div className="sub">{me?.company} · {me?.code}{me?.counsellor ? ` · Your counsellor: ${me.counsellor.name}` : ''}</div></div>
        {may(me, 'applications') ? <Link className="btn" href="/courses">Find a course</Link> : null}{may(me, 'students') ? <Link className="btn primary" href="/students?new=1">Add student</Link> : null}</div>
      <Loaded state={st}>{(d) => (
        <>
          <div className="stats a-stats">
            {([['Students', d.students, '/students'], ['Applications in progress', d.in_progress, '/applications'], ['Offers', d.offers, '/applications'], ['Enrolled', d.enrolled, '/applications']] as [string, number, string][]).map(([l, n, href]) => (
              <Link key={l} className="stat" href={href}><div className="lbl">{l}</div><div className="val">{n}</div></Link>
            ))}
          </div>
          <div className="a-two">
            <div className="a-stack">
              <div className="card"><div className="hd"><h2>To do</h2></div><div className="bd flush">
                {d.todo.length ? d.todo.map((t: { text: string; link: string }, i: number) => <Link key={i} className="d-row" href={t.link}><span className="badge orange">To do</span><span className="grow">{t.text}</span></Link>)
                  : <div className="empty">{d.students || !may(me, 'students') ? 'Nothing is waiting for you.' : <>Start here: <Link href="/students?new=1">add your first student</Link>, upload the documents, then apply to a course.</>}</div>}</div></div>
              {d.commission ? <div className="card"><div className="hd"><h2 className="grow">Commission</h2><Link className="btn sm" href="/commission">View all</Link></div><div className="bd flush">
                {d.commission.length ? d.commission.map((c: { currency: string; pending: number; approved: number; paid: number }) => (
                  <div key={c.currency} className="d-row"><span className="grow"><b>{c.currency}</b></span><span>Pending {money(c.pending, c.currency)}</span><span>Approved {money(c.approved, c.currency)}</span><b>Paid {money(c.paid, c.currency)}</b></div>
                )) : <div className="empty">No commission yet</div>}</div></div> : null}
            </div>
            <div className="card"><div className="hd"><h2 className="grow">Latest updates</h2><Link className="btn sm" href="/notifications">View all</Link></div><div className="bd flush">
              {d.news.length ? d.news.map((n: { id: string; title: string; link?: string; read: boolean; at: string }) => <Link key={n.id} className={`notif ${n.read ? '' : 'unread'}`} href={n.link || '/notifications'}>{n.title}<div className="when">{ago(n.at)}</div></Link>) : <div className="empty">No updates yet</div>}</div></div>
          </div>
        </>
      )}</Loaded>
    </>
  );
}
