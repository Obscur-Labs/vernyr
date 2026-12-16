'use client';

import Link from 'next/link';
import { POST } from './api';
import { REQ_COL, type Any } from './a';
import { fmtDate } from './format';
import { confirmBox, showError, toast } from './ui';

export const Stage = ({ a }: { a: Any }) => <span className="badge" style={{ color: a.stage_color, background: `${a.stage_color}1a` }}>{a.stage_name}</span>;

/** what waits for the counsellor, then the applications at the universities */
export function Applications({ d, reload, names }: { d: Any; reload: () => void; names?: boolean }) {
  const cancel = async (r: Any) => {
    if (!(await confirmBox(`Cancel the application to ${r.university}?`, { danger: true, ok: 'Cancel application' }))) return;
    try { await POST(`/requests/${r.id}/cancel`); toast('Cancelled', 'ok'); reload(); } catch (e) { showError(e); }
  };
  const who = (x: Any) => (names ? <td data-label="Student"><Link href={`/students/${x.student_id}`}><b>{x.student}</b></Link></td> : null);
  return (
    <div className="a-stack">
      {d.requests.length ? (
        <div className="card"><div className="hd"><h2>Sent to Vernyr</h2><span className="small muted">Your counsellor checks these and submits them to the university</span></div>
          <table className="t cards"><thead><tr>{names ? <th>Student</th> : null}<th>University and course</th><th>Intake</th><th>Sent</th><th>Status</th><th /></tr></thead><tbody>
            {d.requests.map((r: Any) => (
              <tr key={r.id}>{who(r)}
                <td data-label="Course"><b>{r.university}</b><div className="small">{r.course}</div><div className="small muted">{r.country} · App ID <b>{r.code}</b></div></td><td data-label="Intake">{r.intake || '-'}</td><td data-label="Sent">{fmtDate(r.requested_at)}</td>
                <td data-label="Status"><span className={`badge ${REQ_COL[r.status] ?? 'grey'}`}>{r.status_label}</span>{r.decline_reason ? <div className="small muted">{r.decline_reason}</div> : null}</td>
                <td>{r.can_cancel ? <button className="btn xs" onClick={() => cancel(r)}>Cancel</button> : null}{r.status === 'Info needed' ? <Link className="btn xs primary" href={`/chat?student=${r.student_id}&app=${r.id}`}>Open chat</Link> : null}</td></tr>
            ))}</tbody></table></div>
      ) : null}
      <div className="card"><div className="hd"><h2>Applications</h2></div>{d.applications.length ? (
        <table className="t cards"><thead><tr>{names ? <th>Student</th> : null}<th>University and course</th><th>Intake</th><th>Stage</th><th>Updated</th></tr></thead><tbody>
          {d.applications.map((a: Any) => (
            <tr key={a.id}>{who(a)}
              <td data-label="Course"><Link href={`/applications/${a.id}`}><b>{a.university}</b></Link><div className="small">{a.course}</div><div className="small muted">{a.country} · App ID <b>{a.code}</b></div></td><td data-label="Intake">{a.intake || '-'}</td>
              <td data-label="Stage"><Stage a={a} />{a.next_step ? <div className="small muted">{a.next_step}</div> : null}</td><td data-label="Updated">{fmtDate(a.updated_at)}</td></tr>
          ))}</tbody></table>
      ) : <div className="empty">No applications at a university yet</div>}</div>
    </div>
  );
}
