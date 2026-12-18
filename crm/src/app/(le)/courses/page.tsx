'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GET, POST } from '@/le/api';
import { M } from '@/le/meta';
import { apiSrc, fmtDate, qs } from '@/le/format';
import { CourseRow } from '@/le/courseview';
import { Options } from '@/le/form';
import { Modal, openOverlay, showError, toast } from '@/le/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;
const ELIG: Record<string, [string, string]> = { yes: ['Eligible', 'green'], maybe: ['Likely / close', 'orange'], no: ['Not eligible', 'red'], incomplete: ['Profile incomplete', 'grey'], unknown: ['No requirements', 'grey'] };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const Elig = ({ e }: { e?: Any }) => (e ? <span className={`badge ${ELIG[e.overall]?.[1] ?? 'grey'}`}>{ELIG[e.overall]?.[0] ?? e.overall}</span> : null);

function AddShortlist({ st, c, fo, close, done }: { st: Any; c: Any; fo: Any; close: () => void; done: () => void }) {
  const intakes = (c.intakes || []).filter((i: Any) => i.open && i.intake_id);
  const [intake, setIntake] = useState(st.defaults.intake_id ?? (intakes[0]?.intake_id || ''));
  const [note, setNote] = useState('');
  const add = async () => {
    try {
      const r = await POST(`/students/${st.id}/shortlist/from-catalogue/${c.id}`, { intake_id: intake, note });
      close(); toast(r.warnings?.length ? `Added with ${r.warnings.length} warning(s): check the Shortlist tab` : 'Added to shortlist', r.warnings?.length ? '' : 'ok'); done();
    } catch (e) { showError(e); }
  };
  return (
    <Modal title="Add to shortlist" size="sm" close={close} foot={<><button className="btn" onClick={close}>Cancel</button><button className="btn primary" onClick={add}>Add</button></>}>
      <p className="small"><b>{c.name}</b><br />{c.university.name} for <b>{st.name}</b></p>
      <div className="f"><label>Intake</label><select className="input" value={intake} onChange={(e) => setIntake(e.target.value)}>
        <Options list={intakes.length ? intakes.map((i: Any) => [i.intake_id, `${i.label}${i.deadline ? ' (deadline ' + fmtDate(i.deadline) + ')' : ''}`] as [string, string]) : fo.intakes} /></select></div>
      <div className="f" style={{ marginTop: 8 }}><label>Internal remark (optional, never shown to the student)</label><input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <p className="small muted">Added as &quot;Suggested&quot;. Share it with the student from the Shortlist tab.</p>
    </Modal>
  );
}
function Card({ c, st, fo, onAdded }: { c: Any; st: Any; fo: Any; onAdded: () => void }) {
  const link = `/courses/${c.id}${st ? qs({ student_id: st.id }) : ''}`;
  const right = st
    ? c.in_shortlist ? <span className="ccard-btn dark off">✓ In shortlist</span> : M.can('shortlist', 'add') ? <button className="ccard-btn dark" onClick={() => openOverlay((close) => <AddShortlist st={st} c={c} fo={fo} close={close} done={onAdded} />)}>+ Shortlist</button> : null
    : c.official_link ? <a className="ccard-btn dark" href={c.official_link} target="_blank" rel="noopener noreferrer">Official page ↗</a> : null;
  const checks: Any[] = c.eligibility?.checks ?? [], bad = checks.filter((x) => x.result !== 'yes').slice(0, 2);
  return <CourseRow c={c} href={link} logo={apiSrc(c.university.logo)} elig={<Elig e={c.eligibility} />} action={right} tags={c.field ? <span className="badge">{c.field}</span> : null}
    note={checks.length ? <div className="cs-why">{bad.length ? bad.map((x, i) => <div key={i} className={x.result === 'no' ? 'text-red' : 'text-orange'}>{x.result === 'no' ? '✕' : '?'} {x.reason}</div>) : <div className="text-green">✓ Meets all entry requirements on file</div>}</div> : null} />;
}
function StudentPicker({ q }: { q: Record<string, string> }) {
  const [v, setV] = useState('');
  const [rows, setRows] = useState<Any[] | null>(null);
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  const type = (x: string) => {
    setV(x); clearTimeout(t.current);
    if (x.trim().length < 2) { setRows(null); return; }
    t.current = setTimeout(() => { GET('/students' + qs({ q: x.trim(), limit: 8 })).then((r) => setRows((r.rows || []).slice(0, 8))).catch(() => setRows([])); }, 250);
  };
  return (
    <div className="cs-pick"><input className="input" placeholder="Type student name or ID" autoComplete="off" value={v} onChange={(e) => type(e.target.value)} />
      {rows ? <div className="results">{rows.length ? rows.map((s) => <Link key={s.id} href={'/courses' + qs({ ...q, student_id: s.id, elig: 'eligible' })}><b>{s.name || [s.first_name, s.last_name].filter(Boolean).join(' ')}</b> <span className="muted small">{s.student_code || ''}</span></Link>) : <div className="empty small">No student found</div>}</div> : null}</div>
  );
}

// 20 or 50 courses a page, never more
function Pager({ d, setPer, go }: { d: { total: number; page: number; per: number; pages: number } | null; setPer: (n: number) => void; go: (p: number) => void }) {
  if (!d || d.total <= 20) return null;
  const from = (d.page - 1) * d.per + 1, to = Math.min(d.total, d.page * d.per);
  return (
    <div className="row small" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
      <button className="btn sm" disabled={d.page <= 1} onClick={() => go(d.page - 1)}>‹ Previous</button>
      <span className="muted">Page {d.page} of {d.pages} · {from}–{to} of {d.total}</span>
      <button className="btn sm" disabled={d.page >= d.pages} onClick={() => go(d.page + 1)}>Next ›</button>
      <label className="row" style={{ gap: 6, marginLeft: 8 }}>Show <select className="input" style={{ width: 'auto', height: 34 }} value={d.per} onChange={(e) => setPer(Number(e.target.value))}><option value={20}>20</option><option value={50}>50</option></select> per page</label>
    </div>
  );
}
// The client's Course search (legacy/public/js/pages/coursesearch.js page)
function CourseSearch() {
  const router = useRouter();
  const sp = useSearchParams();
  const q: Record<string, string> = Object.fromEntries(sp.entries());
  const [fo, setFo] = useState<Any | null>(null);
  const [res, setRes] = useState<{ rows: Any[]; total: number; counts?: Any; page: number; per: number; pages: number } | null>(null);
  const [page, setPage] = useState(1), [per, setPer] = useState(20);
  const [form, setForm] = useState<Record<string, string>>({});
  useEffect(() => { GET('/course-search/filters' + qs({ student_id: q.student_id })).then(setFo).catch(showError); }, [q.student_id]);
  const st = fo?.student;
  // with a student: their first country and eligible courses first
  const eff: Record<string, string> = { ...q };
  if (st && q._first !== '0' && !q.country && st.defaults?.country && !q.q) eff.country = st.defaults.country;
  if (st && q.elig === undefined) eff.elig = 'eligible';
  const effKey = JSON.stringify(eff);
  useEffect(() => { setForm({ q: eff.q ?? '', country: eff.country ?? '', level: eff.level ?? '', field: eff.field ?? '', intake_month: eff.intake_month ?? '', fee_max: eff.fee_max ?? '', sort: eff.sort || 'relevance', free_app: eff.free_app ?? '', moi: eff.moi ?? '' }); setPage(1); }, [effKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(async (pg: number) => {
    const params: Any = { ...eff, page: pg, per, eligible: st && (eff.elig || 'eligible') === 'eligible' ? '1' : '' };
    delete params.elig; delete params._first;
    try { setRes(await GET('/course-search' + qs(params))); } catch (e) { showError(e); }
  }, [effKey, !!st, per]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (fo) load(page); }, [fo, page, load]);
  const setQ = (patch: Record<string, string>) => { const n: Record<string, string> = { ...q, ...patch }; for (const k of Object.keys(n)) if (!n[k]) delete n[k]; router.push('/courses' + qs(n)); };
  const submit = (f = form) => setQ({ ...f, page: '', _first: '0' });
  const setF = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.type === 'checkbox' ? ((e.target as HTMLInputElement).checked ? '1' : '') : e.target.value;
    const n = { ...form, [k]: v };
    setForm(n);
    if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') submit(n);
  };
  if (!fo) return <div className="empty">Loading...</div>;
  const c = res?.counts;
  return (
    <>
      <div className="page-head"><h1>Course search</h1><span className="muted small">{fo.countries.length} countries · same catalogue the students see in the portal</span><span className="grow" />{M.admin() ? <Link className="btn" href="/admin/catalogue">Manage catalogue</Link> : null}</div>
      <div className="cs-student card"><div className="bd">{st ? (
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <span className="avatar">{st.name.split(' ').map((x: string) => x[0]).slice(0, 2).join('')}</span>
          <div className="grow"><div><b><Link href={`/students/${st.id}`}>{st.name}</Link></b> <span className="muted small">{st.code}</span></div><div className="small muted">{st.profile_line || 'No academic details yet'}</div></div>
          <div className="seg-tabs">{[['eligible', 'Eligible for this student'], ['all', 'All courses']].map(([k, l]) => <Link key={k} href={'/courses' + qs({ ...q, elig: k, page: '' })} className={(eff.elig || 'eligible') === k ? 'on' : ''}>{l}</Link>)}</div>
          <Link className="btn sm ghost" href={'/courses' + qs({ ...q, student_id: '', elig: '' })}>✕ Clear student</Link>
        </div>
      ) : (
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}><b className="small">Check eligibility for a student:</b><StudentPicker q={q} /><span className="small muted">Without a student you see all published courses.</span></div>
      )}</div></div>
      <form className="cs-bar" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input className="input" type="search" placeholder="Course, university or city" value={form.q ?? ''} onChange={setF('q')} />
        <select className="input" value={form.country ?? ''} onChange={setF('country')}><option value="">All countries</option><Options list={fo.countries} /></select>
        <select className="input" value={form.level ?? ''} onChange={setF('level')}><option value="">All levels</option><Options list={['Bachelor', 'Master', 'MBA', 'PhD', 'Diploma', 'Foundation', 'Language course']} /></select>
        <select className="input" value={form.field ?? ''} onChange={setF('field')}><option value="">All fields</option><Options list={fo.fields} /></select>
        <select className="input" value={form.intake_month ?? ''} onChange={setF('intake_month')}><option value="">Any intake</option><Options list={MONTHS.map((m, i) => [String(i + 1), m] as [string, string])} /></select>
        <input className="input" type="number" placeholder="Max fee € / yr" min={0} step={500} value={form.fee_max ?? ''} onChange={setF('fee_max')} />
        <select className="input" value={form.sort ?? 'relevance'} onChange={setF('sort')}><Options list={[['relevance', 'Best match'], ['deadline', 'Deadline soonest'], ['fee_asc', 'Fee low to high'], ['fee_desc', 'Fee high to low'], ['recent', 'Recently added']]} /></select>
        <label className="row small" style={{ gap: 5 }}><input type="checkbox" checked={form.free_app === '1'} onChange={setF('free_app')} /> Free application</label>
        <label className="row small" style={{ gap: 5 }}><input type="checkbox" checked={form.moi === '1'} onChange={setF('moi')} /> MOI accepted</label>
        <button className="btn primary">Search</button>
      </form>
      <div className="row small muted" style={{ margin: '6px 0 10px' }}>{res ? <>{res.total} course{res.total === 1 ? '' : 's'}{c ? <> · <span className="badge green">{c.yes || 0} eligible</span> <span className="badge orange">{c.maybe || 0} likely</span> <span className="badge red">{c.no || 0} not eligible</span>{c.incomplete ? <> <span className="badge grey">{c.incomplete} need profile</span></> : null}</> : null}</> : null}</div>
      <div className="crs-list">{!res ? <div className="empty">Loading...</div> : res.rows.length ? res.rows.map((x) => <Card key={x.id} c={x} st={st} fo={fo} onAdded={() => setRes((r) => r && { ...r, rows: r.rows.map((y) => (y.id === x.id ? { ...y, in_shortlist: true } : y)) })} />) : (
        <div className="empty">{st && (eff.elig || 'eligible') === 'eligible' ? <>No eligible course with these filters. <Link href={'/courses' + qs({ ...q, elig: 'all' })}>Show all courses</Link></> : 'No courses match. Remove some filters.'}</div>
      )}</div>
      <Pager d={res} setPer={(n) => { setPer(n); setPage(1); }} go={(p) => { setPage(p); window.scrollTo(0, 0); }} />
    </>
  );
}
export default function Page() { return <Suspense><CourseSearch /></Suspense>; }
