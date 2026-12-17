'use client';

import { use } from 'react';
import Link from 'next/link';
import { GET, POST } from '@/le/api';
import { Stage } from '@/le/Applications';
import { Kv, Loaded, may, openFile, useLoad, useMe, type Any } from '@/le/a';
import { fmtDT, fmtDate, money } from '@/le/format';
import { formModal, type Field } from '@/le/form';
import { confirmBox, showError, toast } from '@/le/ui';

export default function Application({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const chat = may(useMe((s) => s.me), 'chat');
  const st = useLoad(() => GET(`/applications/${id}`), [id]);
  return <Loaded state={st}>{(a) => {
    const answer = async (yes: boolean) => {
      const fields: Field[] = [...(yes ? [] : [{ k: 'reason', label: 'Reason', type: 'textarea', rows: 3, col: 6, maxlength: 300 } as Field]), { k: 'confirm', label: 'I confirm that this is the decision of the student.', type: 'checkbox', col: 6 }];
      const r = await formModal<Any>({ title: yes ? 'Accept this offer' : 'Do not accept this offer', size: 'sm', saveLabel: yes ? 'Accept offer' : 'Send', fields,
        intro: <p style={{ marginTop: 0 }}>{yes ? `The student accepts the offer from ${a.university}. Your counsellor then tells the university.` : `The student does not want the offer from ${a.university}.`}</p>,
        save: (v) => POST(`/applications/${id}/offer`, { answer: yes ? 'accept' : 'decline', confirm: !!v.confirm, reason: v.reason }) });
      if (r) { toast(r.message, 'ok'); st.reload(); }
    };
    const undo = async () => {
      if (!(await confirmBox(`Take back the acceptance of the offer from ${a.university}?`))) return;
      try { const r = await POST(`/applications/${id}/offer`, { answer: 'undo' }); toast(r.message, 'ok'); st.reload(); } catch (e) { showError(e); }
    };
    const offer = ['conditional_offer', 'unconditional_offer'].includes(a.stage), accepted = a.offer_response === 'Accepted', fee = a.fee_instructions;
    const docs: Any[] = [...(a.offer_letter ? [{ id: a.offer_letter.id, name: 'Offer letter' }] : []), ...a.university_documents.filter((d: Any) => d.id !== a.offer_letter?.id)];
    const two = { gridTemplateColumns: '1fr 1fr' };
    return (
      <>
        <div className="page-head"><div className="grow"><h1>{a.university}</h1><div className="sub">{a.course} · <Link href={`/students/${a.student_id}`}>{a.student}</Link> · App ID <b>{a.code}</b></div></div><Stage a={a} />{chat ? <Link className="btn" href={`/chat?student=${a.student_id}&app=${a.id}`}>Chat</Link> : null}</div>
        {offer && !accepted ? (
          <div className="card" style={{ marginBottom: 20 }}><div className="hd"><h2>There is an offer</h2></div><div className="bd">
            {a.offer_conditions ? <p style={{ whiteSpace: 'pre-line' }}><b>Conditions:</b> {a.offer_conditions}</p> : null}
            {a.offer_deadline ? <p>Please answer before <b>{fmtDate(a.offer_deadline)}</b>.</p> : null}
            {a.accepted_elsewhere ? <div className="warn-box" style={{ marginBottom: 12 }}>An offer from {a.accepted_elsewhere} is already accepted for this intake.</div> : null}
            <div className="row">{a.can_accept ? <button className="btn primary" onClick={() => answer(true)}>Accept offer</button> : null}<button className="btn" onClick={() => answer(false)}>The student does not want it</button></div></div></div>
        ) : null}
        {offer && accepted ? <div className="ok-box" style={{ marginBottom: 20 }}>This offer was accepted on {fmtDT(a.offer_response_at)}. Your counsellor tells the university.{a.can_undo_accept ? <> <button className="btn sm" onClick={undo}>Undo</button></> : null}</div> : null}
        <div className="a-two">
          <div className="card"><div className="hd"><h2>Progress</h2></div><div className="bd"><ul className="a-tl">{a.timeline.map((t: Any) => (
            <li key={t.code} className={t.done ? 'done' : t.current ? 'cur' : ''}><span className="dot" /><div className="grow"><b>{t.name}</b>{t.date ? <span className="small muted"> {fmtDate(t.date)}</span> : null}{t.text ? <div className="small">{t.text}</div> : null}{t.reason ? <div className="small">Reason: {t.reason}</div> : null}</div></li>
          ))}</ul></div></div>
          <div className="a-stack">
            <div className="card"><div className="hd"><h2>Details</h2></div><div className="bd"><div className="kv" style={two}>
              <Kv k="Level">{a.level}</Kv><Kv k="Intake">{a.intake}</Kv><Kv k="Country">{a.country}</Kv><Kv k="Applied on">{fmtDate(a.applied_date)}</Kv><Kv k="Deadline">{fmtDate(a.deadline)}</Kv>{a.interview_at ? <Kv k="Interview">{fmtDT(a.interview_at)}</Kv> : null}</div></div></div>
            {docs.length ? <div className="card"><div className="hd"><h2>From the university</h2></div><div className="bd flush">{docs.map((d) => <div key={d.id} className="d-row"><span className="grow"><b>{d.name}</b></span><button className="btn sm" onClick={() => openFile(`/students/${a.student_id}/documents/${d.id}/file`)}>Open</button></div>)}</div></div> : null}
            {a.conditions.length ? <div className="card"><div className="hd"><h2>Offer conditions</h2></div><div className="bd"><ul className="list-plain">{a.conditions.map((c: Any) => <li key={c.id}><span className="grow">{c.text}</span><span className="badge">{c.status}</span></li>)}</ul></div></div> : null}
            {fee ? <div className="card"><div className="hd"><h2>Fee to the university</h2></div><div className="bd"><div className="kv" style={two}><Kv k="Amount">{money(fee.amount, fee.currency)}</Kv><Kv k="Due date">{fmtDate(fee.due_date)}</Kv><Kv k="Pay to" full>{fee.pay_to}</Kv></div><div dangerouslySetInnerHTML={{ __html: fee.instructions_html }} /></div></div> : null}
          </div>
        </div>
      </>
    );
  }}</Loaded>;
}
