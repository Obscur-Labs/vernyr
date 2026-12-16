'use client';

import Link from 'next/link';
import { GET } from '@/le/api';
import { COM_COL, Loaded, openFile, useLoad, useMe, type Any } from '@/le/a';
import { fmtDate, money } from '@/le/format';

export default function Commission() {
  const st = useLoad(() => GET('/commission'), []), me = useMe((s) => s.me);
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Commission</h1><div className="sub">Vernyr adds your commission here. Pending: recorded. Approved: will be paid. Paid: sent to you.</div></div><Link className="btn" href="/commission-structure">Commission structure</Link></div>
      {me && !me.bank ? <div className="warn-box" style={{ marginBottom: 20 }}>Vernyr needs your bank details to pay your commission. <Link href="/account"><b>Add them in Account</b></Link></div> : null}
      <Loaded state={st}>{(d) => (
        <>
          {d.totals.map((t: Any) => (
            <div key={t.currency} className="stats a-stats" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
              {(['pending', 'approved', 'paid'] as const).map((k) => <div key={k} className="stat" style={{ cursor: 'default' }}><div className="lbl">{k[0].toUpperCase() + k.slice(1)} ({t.currency})</div><div className="val" style={{ fontSize: 22 }}>{money(t[k], t.currency)}</div></div>)}
            </div>
          ))}
          <div className="card">{d.rows.length ? (
            <table className="t cards"><thead><tr><th>Date</th><th>Details</th><th>Student</th><th>University</th><th>Amount</th><th>Status</th><th>File</th></tr></thead><tbody>
              {d.rows.map((r: Any) => (
                <tr key={r.id}><td data-label="Date">{fmtDate(r.date || r.created_at)}</td><td data-label="Details"><b>{r.title}</b>{r.note ? <div className="small muted">{r.note}</div> : null}</td>
                  <td data-label="Student">{r.student_id ? <Link href={`/students/${r.student_id}`}>{r.student}</Link> : '-'}</td><td data-label="University">{r.university || '-'}</td>
                  <td data-label="Amount"><b>{money(r.amount, r.currency)}</b></td><td data-label="Status"><span className={`badge ${COM_COL[r.status] ?? 'grey'}`}>{r.status}</span></td>
                  <td data-label="File">{r.file_name ? <button className="btn xs" onClick={() => openFile(`/commission/${r.id}/file`)}>Open</button> : '-'}</td></tr>
              ))}</tbody></table>
          ) : <div className="empty">No commission yet. Vernyr adds it here when it is due.</div>}</div>
        </>
      )}</Loaded>
    </>
  );
}
