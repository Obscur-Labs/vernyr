'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError, GET, POST } from '@/le/api';
import { DOC_COL, Kv, Loaded, useLoad, type Any } from '@/le/a';
import { fmtDate, money } from '@/le/format';
import { showError, toast } from '@/le/ui';

/** Every application: the course, the documents that go with it, and the agent's declaration. */
export default function Apply() {
  const router = useRouter(), p = useSearchParams();
  const student = p.get('student') ?? '', course = p.get('course') ?? '';
  const st = useLoad(() => GET(`/students/${student}/apply/${course}`), [student, course]);
  const [intake, setIntake] = useState(''), [ticks, setTicks] = useState<Record<number, boolean>>({}), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const key = useRef('');
  const send = async (picked: string) => {
    key.current ||= Math.random().toString(36).slice(2) + Date.now().toString(36);
    setBusy(true);
    try {
      const r = await POST(`/students/${student}/applications`, { course_id: course, course_intake_id: picked, agreed: st.data.statements.map((_: string, i: number) => !!ticks[i]), message, idempotency_key: key.current, client: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      toast(r.message || 'Application sent', 'ok'); router.push(`/students/${student}?tab=applications`);
    } catch (e) { showError(e); setBusy(false); if (e instanceof ApiError && e.data.code === 'documents') router.push(`/students/${student}?tab=documents`); }
  };
  return <Loaded state={st}>{(d) => {
    const c = d.course, picked = intake || (d.intakes.length === 1 ? d.intakes[0].id : '');
    const why = !d.uploaded.length ? 'Upload the documents first.' : !picked ? 'Choose an intake.' : d.statements.some((_: string, i: number) => !ticks[i]) ? 'Give your consent: tick every statement.' : '';
    return (
      <>
        <div className="page-head"><div className="grow"><h1>Apply for {d.student.name}</h1><div className="sub">{c.name}, {c.university.name}</div></div></div>
        <div className="a-two">
          <div className="a-stack">
            <div className="card"><div className="hd"><h2>1. Course and intake</h2></div><div className="bd">
              <div className="kv"><Kv k="University">{c.university.name}</Kv><Kv k="Country">{c.country.name}</Kv><Kv k="Level">{c.level}</Kv><Kv k="Tuition fee (per year)">{money(c.tuition_fee, c.currency)}</Kv>
                <Kv k="Application fee">{c.application_fee ? money(c.application_fee, c.application_fee_currency) : 'Free'}</Kv><Kv k="Duration">{c.duration}</Kv></div>
              <div className="f" style={{ marginTop: 16 }}><label htmlFor="in">Intake<span className="req">*</span></label>
                <select id="in" value={picked} onChange={(e) => setIntake(e.target.value)}><option value="">Select...</option>{d.intakes.map((i: Any) => <option key={i.id} value={i.id}>{i.label}{i.deadline ? ` (deadline ${fmtDate(i.deadline)})` : ''}</option>)}</select>
                {d.intakes.length ? null : <div className="help">No intake is open for this course.</div>}</div></div></div>
            <div className="card"><div className="hd"><h2 className="grow">2. Documents</h2><Link className="btn sm" href={`/students/${student}?tab=documents`}>Upload documents</Link></div><div className="bd">
              {d.uploaded.length ? <ul className="list-plain">{d.uploaded.map((x: Any) => <li key={x.id}><span className="grow">{x.name}</span><span className={`badge ${DOC_COL[x.status]}`}>{x.status_label}</span></li>)}</ul> : <div className="err-box">Please upload the documents of this student before you apply.</div>}
              {d.missing.length ? <div className="warn-box" style={{ marginTop: 12 }}><b>Still missing:</b> {d.missing.join(', ')}. You can send the application now and upload these afterwards.</div> : null}</div></div>
            <div className="a-declare"><h2 style={{ marginTop: 0 }}>3. Your consent: you are responsible for the documents</h2>
              <p className="small">Needed for every application. It is saved with the time, your IP address and the list of documents.</p>
              {d.statements.map((s: string, i: number) => <label key={s} className="consent"><input type="checkbox" checked={!!ticks[i]} onChange={(e) => setTicks({ ...ticks, [i]: e.target.checked })} /><span>{s}</span></label>)}</div>
          </div>
          <div className="card"><div className="hd"><h2>Send</h2></div><div className="bd">
            <div className="f"><label htmlFor="mg">Message to your counsellor (optional)</label><textarea id="mg" rows={4} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} /></div>
            <button className="btn primary block" style={{ marginTop: 16 }} disabled={!!why || busy} onClick={() => send(picked)}>{busy ? 'Sending...' : 'I give my consent, send application'}</button>
            {why ? <p className="small muted">{why}</p> : null}</div></div>
        </div>
      </>
    );
  }}</Loaded>;
}
