'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { GET } from '@/le/api';
import { Kv, useLoad, type Any } from '@/le/a';
import { apiSrc, fmtDate, money, qs } from '@/le/format';
import { Modal, openOverlay, showError } from '@/le/ui';

const ELIG: Record<string, string> = { yes: 'green', maybe: 'orange', no: 'red' };
const Elig = ({ e }: { e?: Any }) => (e && ELIG[e.overall] ? <span className={`badge ${ELIG[e.overall]}`}>{e.label}</span> : null);
// eslint-disable-next-line @next/next/no-img-element
const Logo = ({ c }: { c: Any }) => (c.university.logo ? <img src={apiSrc(c.university.logo)} alt="" loading="lazy" /> : null);

function Details({ id, student, close, apply }: { id: string; student: string; close: () => void; apply: (id: string) => void }) {
  const [c, setC] = useState<Any | null>(null);
  useEffect(() => { GET(`/courses/${id}${qs({ student })}`).then(setC).catch((e) => { showError(e); close(); }); }, [id, student]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!c) return <Modal title="Course" size="lg" close={close}><div className="empty">Loading...</div></Modal>;
  const open = c.intakes.some((i: Any) => i.open);
  return (
    <Modal title={c.name} size="lg" close={close} foot={<><button className="btn" onClick={close}>Close</button><button className="btn primary" disabled={!open} onClick={() => { close(); apply(c.id); }}>{open ? 'Apply' : 'No open intake'}</button></>}>
      <p style={{ marginTop: 0 }}><b>{c.university.name}</b> · {[c.city, c.country.name].filter(Boolean).join(', ')} <Elig e={c.eligibility} /></p>
      {c.description ? <p>{c.description}</p> : null}
      <div className="kv">
        <Kv k="Level">{c.level}</Kv><Kv k="Duration">{c.duration}</Kv><Kv k="Language">{c.language}</Kv>
        <Kv k="Tuition fee (per year)">{money(c.tuition_fee, c.currency)}{c.fee_note ? <div className="small muted">{c.fee_note}</div> : null}</Kv>
        <Kv k="Application fee">{c.application_fee ? money(c.application_fee, c.application_fee_currency) : 'Free'}</Kv><Kv k="Scholarship">{c.scholarship}</Kv>
        <Kv k="Academic requirement" full>{c.academic}</Kv><Kv k="English requirement" full>{c.english?.filter(Boolean).join('; ')}</Kv>
        {c.other?.length ? <Kv k="Other requirements" full>{c.other.join('; ')}</Kv> : null}
        <Kv k="Intakes" full>{c.intakes.map((i: Any) => <div key={i.id}>{i.label} {i.deadline ? <span className="small muted">deadline {fmtDate(i.deadline)}</span> : null} {i.open ? <span className="badge green">Open</span> : <span className="badge grey">Closed</span>}</div>)}</Kv>
      </div>
      {c.eligibility?.checks?.length ? <>
        <h3>Eligibility check</h3>
        <ul className="list-plain">{c.eligibility.checks.map((x: Any) => <li key={x.name}><span className={`badge ${ELIG[x.result] ?? 'grey'}`}>{x.name}</span><span className="grow">{x.reason}</span></li>)}</ul>
        <p className="small muted">This is a guide. The university decides.</p></> : null}
    </Modal>
  );
}

function PickStudent({ students, close, go }: { students: Any[]; close: () => void; go: (id: string) => void }) {
  const [v, setV] = useState('');
  return (
    <Modal title="Which student is applying?" size="sm" close={close} foot={<><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={!v} onClick={() => { close(); go(v); }}>Continue</button></>}>
      {students.length ? <div className="f"><label htmlFor="ps">Student</label><select id="ps" value={v} onChange={(e) => setV(e.target.value)}><option value="">Select...</option>{students.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        : <p>Please add a student first (Students, Add student).</p>}
    </Modal>
  );
}

export default function Courses() {
  const router = useRouter(), params = useSearchParams();
  const student = params.get('student') ?? '';
  const [f, setF] = useState<Any>({ q: '', country: '', level: '', field: '', sort: '' }), [page, setPage] = useState(1), [text, setText] = useState('');
  useEffect(() => { const t = setTimeout(() => { setText(f.q); setPage(1); }, 350); return () => clearTimeout(t); }, [f.q]);
  const opts = useLoad(() => GET('/courses/filters'), []), students = useLoad<Any[]>(() => GET('/students'), []);
  const st = useLoad(() => GET(`/courses${qs({ ...f, q: text, student, page })}`), [text, f.country, f.level, f.field, f.sort, student, page]);
  const set = (k: string, v: string) => { setF((s: Any) => ({ ...s, [k]: v })); if (k !== 'q') setPage(1); };
  const apply = (course: string) => {
    const go = (id: string) => router.push(`/apply?student=${id}&course=${course}`);
    if (student) go(student); else openOverlay((close) => <PickStudent students={students.data ?? []} close={close} go={go} />);
  };
  const open = (id: string) => openOverlay((close) => <Details id={id} student={student} close={close} apply={apply} />);
  const sel = (k: string, label: string, list: [string, string][]) => (
    <select aria-label={label} value={f[k]} onChange={(e) => set(k, e.target.value)}><option value="">{label}</option>{list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  );
  const named = (l?: Any[]) => (l ?? []).map((c) => [c.id, c.name] as [string, string]);
  const d = st.data;
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Courses</h1><div className="sub">{student ? 'Choose a course for the selected student.' : 'Choose a student to see the eligibility for each course.'}</div></div></div>
      <div className="card" style={{ marginBottom: 20 }}><div className="filters" style={{ borderBottom: 0 }}>
        <select aria-label="Student" value={student} onChange={(e) => { setPage(1); router.replace(`/courses${qs({ student: e.target.value })}`); }}><option value="">Student: any</option>{(students.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <input aria-label="Search" placeholder="Course or university" value={f.q} onChange={(e) => set('q', e.target.value)} />
        {sel('country', 'All countries', named(opts.data?.countries))}
        {sel('level', 'All levels', [['Bachelor', 'Bachelor'], ['Master', 'Master'], ['Other', 'Other']])}
        {sel('field', 'All subjects', named(opts.data?.fields))}
        {sel('sort', 'Best match', [['deadline', 'Deadline'], ['fee_asc', 'Fee: low to high'], ['fee_desc', 'Fee: high to low']])}
        <span className="grow" /><span className="small muted">{d ? `${d.total} courses` : ''}</span></div></div>
      {!d ? <div className="empty">{st.error?.message ?? 'Loading...'}</div> : d.rows.length ? <>
        <div className="a-courses">{d.rows.map((c: Any) => (
          <div key={c.id} className="card a-course">
            <div className="top"><Logo c={c} /><div><h3>{c.name}</h3><div className="small">{c.university.name}</div><div className="small muted">{[c.city, c.country.name].filter(Boolean).join(', ')}</div></div></div>
            <div className="row"><span className="badge blue">{c.level}</span>{c.suggested ? <span className="badge purple">Suggested by your counsellor</span> : null}<Elig e={c.eligibility} /></div>
            <div className="small">{c.tuition_fee === null || c.tuition_fee === undefined ? 'Fee on request' : `${money(c.tuition_fee, c.currency)} per year`}{c.duration ? ` · ${c.duration}` : ''}
              <div className="muted">{c.next_intake ? `${c.next_intake.label}${c.next_intake.deadline ? `, deadline ${fmtDate(c.next_intake.deadline)}` : ''}` : 'No open intake'}</div></div>
            <div className="row foot"><button className="btn sm" onClick={() => open(c.id)}>Details</button><button className="btn sm primary" disabled={!c.next_intake} onClick={() => apply(c.id)}>Apply</button></div>
          </div>
        ))}</div>
        {d.has_more ? <div style={{ textAlign: 'center', marginTop: 20 }}><button className="btn" onClick={() => setPage(page + 1)}>Show more</button></div> : null}
      </> : <div className="card"><div className="empty">No course found</div></div>}
    </>
  );
}
