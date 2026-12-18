'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { create } from 'zustand';
import { ApiError, DEL, GET, POST } from './api';
import { fmtDate, money } from './format';
import { Options } from './form';
import { Icon } from './Icon';
import { Modal, openOverlay, showError, toast } from './ui';
import { EligBadge, LockedCard, apiSrc, daysLeftTxt, dlClass, idemKey, t, usePMe, type Any } from './p';
import { openChatWith, uploadDialog } from './docs';
import { CoursePage, CourseRow, Deadline, EligGuide, Section, appFee, needs } from './courseview';

/** The client's courses (legacy/public/portal/js/courses.js): course card, search and filters, detail, compare, Apply Now, shortlist. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CMP_KEY = 'lep:compare';
const readCmp = (): string[] => { try { return JSON.parse(sessionStorage.getItem(CMP_KEY) || '[]'); } catch { return []; } };
export const useCmp = create<{ ids: string[]; set: (a: string[]) => void }>((set) => ({
  ids: typeof window === 'undefined' ? [] : readCmp(),
  set: (ids) => { try { sessionStorage.setItem(CMP_KEY, JSON.stringify(ids)); } catch { /* storage blocked */ } set({ ids }); },
}));
const Loading = () => <div className="empty-p">{t('Loading...')}</div>;

/** the compare tray at the bottom of the course screens */
export function CmpTray() {
  const { ids, set } = useCmp();
  const path = usePathname();
  if (!ids.length || path.startsWith('/compare')) return null;
  return <div className="cmp-tray"><span className="grow">{t('{n} course(s) selected to compare', { n: ids.length })}</span><button className="btn sm ghost" style={{ color: 'var(--white)' }} onClick={() => set([])}>{t('Clear')}</button><Link className="btn sm accent" href="/compare">{t('Compare')}</Link></div>;
}
function CmpBox({ id, label }: { id: string; label: string }) {
  const { ids, set } = useCmp();
  const on = ids.includes(id);
  return <label className="row small" style={{ gap: 5 }}><input type="checkbox" checked={on} onChange={(e) => {
    if (e.target.checked) { if (ids.length >= 3) { toast(t('You can compare up to 3 courses. Remove one first.'), 'err'); return; } set([...new Set([...ids, id])]); } else set(ids.filter((x) => x !== id));
  }} /> {t(label)}</label>;
}
function Heart({ id, saved, onChange, label }: { id: string; saved: boolean; onChange?: (v: boolean) => void; label?: boolean }) {
  const [on, setOn] = useState(saved);
  useEffect(() => setOn(saved), [saved]);
  const tog = async () => {
    try { if (on) await DEL('/saved-courses/' + id); else { const r = await POST('/saved-courses/' + id); toast(t(r?.message || 'Saved to your shortlist'), 'ok'); } setOn(!on); onChange?.(!on); } catch (e) { showError(e); }
  };
  return <><button className={`heart ${on ? 'on' : ''}`} aria-label={t('Save to shortlist')} onClick={tog}>{on ? '♥' : '♡'}</button>{label ? <span className="small">{on ? t('In my shortlist') : t('Shortlist')}</span> : null}</>;
}

/** course card: what the course is and needs, its intakes, fees, View Course / Apply Now */
export function CourseCard({ c, onSaved }: { c: Any; onSaved?: () => void }) {
  return <CourseRow c={c} href={`/courses/${c.id}`} logo={apiSrc(c.university.logo)} t={t} elig={<EligBadge e={c.eligibility} />} corner={<Heart id={c.id} saved={!!c.saved} onChange={onSaved} />} compare={<CmpBox id={c.id} label="Compare" />}
    action={c.next_intake ? <Link className="ccard-btn dark" href={`/apply/${c.id}`}>{t('Apply Now')}</Link> : <span className="ccard-btn dark off">{t('No open intake')}</span>} />;
}

// ---------- search (SP08) ----------
type Q = Record<string, string>;
function FilterSheet({ fo, q, strict, close, apply }: { fo: Any; q: Q; strict: boolean; close: () => void; apply: (patch: Q | null) => void }) {
  const multi = (k: string) => String(q[k] || '').split(',').filter(Boolean);
  const [sel, setSel] = useState<Record<string, string[]>>(() => Object.fromEntries(['country', 'level', 'field', 'city', 'intake_month', 'duration', 'language'].map((k) => [k, multi(k)])));
  const [fee, setFee] = useState(Number(q.fee_max || fo.fee_max || 30000));
  const [test, setTest] = useState(q.english_test || fo.my_test?.test || ''), [score, setScore] = useState(q.english_score || (fo.my_test ? String(fo.my_test.score) : ''));
  const [freeApp, setFreeApp] = useState(q.free_app === '1'), [elig, setElig] = useState(q.eligible === '1');
  const tog = (k: string, v: string, on: boolean) => setSel((o) => ({ ...o, [k]: on ? [...o[k], v] : o[k].filter((x) => x !== v) }));
  const checks = (k: string, list: [string | number, string][]) => <div className="ms">{list.map(([v, l]) => <label key={String(v)}><input type="checkbox" checked={sel[k].includes(String(v))} onChange={(e) => tog(k, String(v), e.target.checked)} />{l}</label>)}</div>;
  const max = fo.fee_max || 30000;
  const go = () => {
    const j = (k: string) => sel[k].join(',');
    apply({ country: j('country'), level: j('level'), field: j('field'), city: j('city'), intake_month: j('intake_month'), duration: j('duration'), language: j('language'),
      fee_max: fee < max ? String(fee) : '', english_test: test, english_score: test && test !== 'MOI' ? score : '', free_app: freeApp ? '1' : '', eligible: !strict && elig ? '1' : '', page: '' });
    close();
  };
  return (
    <Modal title={t('Filters')} size="lg" close={close} foot={<><button className="btn" onClick={() => { close(); apply(null); }}>{t('Clear all')}</button><button className="btn primary" onClick={go}>{t('Show courses')}</button></>}>
      <form className="sheet" onSubmit={(e) => e.preventDefault()}>
        <div className="f"><label>{t('Country')}</label>{checks('country', fo.countries.map((c: Any) => [c.id, c.name]))}</div>
        <div className="f"><label>{t('Level')}</label>{checks('level', [['Bachelor', t('Bachelor')], ['Master', t('Master')], ['Other', t('Other (MBA, PhD, Diploma...)')]])}</div>
        <div className="f"><label>{t('Field of study')}</label>{checks('field', fo.fields.map((c: Any) => [c.id, c.name]))}</div>
        <div className="f"><label>{t('City')}</label>{checks('city', fo.cities.filter((c: Any) => !sel.country.length || sel.country.includes(c.country)).map((c: Any) => [c.city, c.city]))}</div>
        <div className="f"><label>{t('Intake month')}</label>{checks('intake_month', MONTHS.map((x, i) => [i + 1, t(x)]))}</div>
        <div className="f"><label>{t('Tuition fee per year (up to, EUR approx.)')}: <b>{fee}</b></label><input type="range" min={0} max={max} step={500} value={fee} onChange={(e) => setFee(Number(e.target.value))} /><div className="help">{t('Courses in other currencies are compared using an approximate rate.')}</div></div>
        <div className="f"><label>{t('Duration')}</label>{checks('duration', [['1', t('Up to 1 year')], ['2', t('1 to 2 years')], ['3', t('2 to 3 years')], ['4', t('More than 3 years')]])}</div>
        <div className="f"><label>{t('English test and my score')}</label><div className="row"><select className="input" style={{ width: 140 }} value={test} onChange={(e) => setTest(e.target.value)}><option value="">{t('Any')}</option><Options list={['IELTS', 'TOEFL', 'PTE', 'Duolingo', ['MOI', t('MOI (no test)')]]} /></select>
          {test === 'MOI' ? null : <input className="input" style={{ width: 110 }} type="number" step="0.5" placeholder={t('My score')} value={score} onChange={(e) => setScore(e.target.value)} />}</div>
          {test === 'MOI' ? <div className="help">{t('Shows courses that accept a medium of instruction (MOI) letter from your school or college instead of an English test.')}</div> : null}</div>
        <div className="f"><label>{t('Language of instruction')}</label>{checks('language', fo.languages.map((l: string) => [l, l]))}</div>
        <label className="row" style={{ gap: 8, margin: '6px 0' }}><input type="checkbox" checked={freeApp} onChange={(e) => setFreeApp(e.target.checked)} /> {t('Free application only')}</label>
        {strict ? null : <label className="row" style={{ gap: 8, margin: '6px 0' }}><input type="checkbox" checked={elig} onChange={(e) => setElig(e.target.checked)} /> {t('Show only courses I am eligible for')}</label>}
      </form>
    </Modal>
  );
}
// 20 or 50 courses a page, never more
function Pager({ d, setPer, go }: { d: { total: number; page: number; per: number; pages: number } | null; setPer: (n: number) => void; go: (p: number) => void }) {
  if (!d || d.total <= 20) return null;
  const from = (d.page - 1) * d.per + 1, to = Math.min(d.total, d.page * d.per);
  return (
    <div className="row small" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
      <button className="btn sm" disabled={d.page <= 1} onClick={() => go(d.page - 1)}>‹ {t('Previous')}</button>
      <span className="muted">{t('Page {p} of {n}', { p: d.page, n: d.pages })} · {t('{a}–{b} of {n}', { a: from, b: to, n: d.total })}</span>
      <button className="btn sm" disabled={d.page >= d.pages} onClick={() => go(d.page + 1)}>{t('Next')} ›</button>
      <label className="row" style={{ gap: 6, marginLeft: 8 }}>{t('Show')} <select className="input" style={{ width: 'auto', height: 34 }} value={d.per} onChange={(e) => setPer(Number(e.target.value))}><option value={20}>20</option><option value={50}>50</option></select> {t('per page')}</label>
    </div>
  );
}
export function CourseSearch({ q }: { q: Q }) {
  const router = useRouter();
  const [fo, setFo] = useState<Any | null>(null);
  const [rows, setRows] = useState<Any[]>([]), [meta, setMeta] = useState<Any | null>(null), [page, setPage] = useState(1), [per, setPer] = useState(20);
  const [text, setText] = useState(q.q || '');
  const strict = useRef(false);
  const qs = JSON.stringify(q);
  const setQ = useCallback((patch: Q) => { const n: Q = { ...q, ...patch }; for (const k of Object.keys(n)) if (!n[k]) delete n[k]; router.push('/courses?' + new URLSearchParams(n).toString()); }, [q, router]);
  useEffect(() => {
    GET('/courses/filters').then((f) => {
      let first = false; try { first = !Object.keys(q).length && !sessionStorage.getItem('lep:searched'); if (first) sessionStorage.setItem('lep:searched', '1'); } catch { /* storage blocked */ }
      if (first && (f.defaults?.country || f.defaults?.level)) { setQ({ country: f.defaults.country || '', level: f.defaults.level || '' }); return; }
      setFo(f);
    }).catch(showError);
  }, [qs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(1); setText(q.q || ''); }, [qs]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!fo) return;
    GET('/courses?' + new URLSearchParams({ ...q, page: String(page), per: String(per) }).toString()).then((d) => { strict.current = !!d.strict; setMeta(d); setRows(d.rows); }).catch(showError);
  }, [fo, qs, page, per]); // eslint-disable-line react-hooks/exhaustive-deps
  const multi = (k: string) => String(q[k] || '').split(',').filter(Boolean);
  const chips = useMemo(() => {
    if (!fo) return [] as [string, string, string][];
    const defs: [string, (v: string) => string | undefined][] = [['country', (v) => fo.countries.find((c: Any) => c.id === v)?.name], ['level', (v) => t(v)], ['field', (v) => fo.fields.find((c: Any) => c.id === v)?.name], ['city', (v) => v],
      ['intake_month', (v) => MONTHS[Number(v) - 1]], ['language', (v) => v], ['duration', (v) => ({ 1: t('Up to 1 year'), 2: t('1 to 2 years'), 3: t('2 to 3 years'), 4: t('More than 3 years') } as Record<string, string>)[v]]];
    const out: [string, string, string][] = [];
    for (const [k, f] of defs) for (const v of multi(k)) out.push([k, v, f(v) || v]);
    if (q.fee_max) out.push(['fee_max', '', `${t('Up to')} €${q.fee_max}`]);
    if (q.english_test) out.push(['english_test', '', q.english_test === 'MOI' ? t('MOI accepted') : `${q.english_test} ${q.english_score || ''}`]);
    if (q.free_app === '1') out.push(['free_app', '', t('Free application')]);
    if (q.eligible === '1') out.push(['eligible', '', t('Eligible / Maybe only')]);
    return out;
  }, [fo, qs]); // eslint-disable-line react-hooks/exhaustive-deps
  const dropChip = (k: string, v: string) => { const left = multi(k).filter((x) => x !== v); setQ({ [k]: v && left.length ? left.join(',') : '', ...(k === 'english_test' ? { english_score: '' } : {}) }); };
  const d = meta;
  return (
    <>
      <div className="p-head"><h1>{t('Course Search')}</h1><span className="grow" /><Link className="btn sm" href="/shortlist"><Icon name="shortlist" /> {t('My shortlist')}</Link></div>
      {d ? (!d.profile_done
        ? <div className="elig-hero todo"><div className="ring" style={{ '--p': d.completion || 0 } as React.CSSProperties}><span>{d.completion || 0}%</span></div><div className="grow"><b>{t('Complete your profile to unlock your personal course list')}</b>
          <div className="small">{t('Once you submit your profile, we show only the courses you are eligible for, based on your marks, degree, English test and work experience.')}</div></div><Link className="btn accent sm" href="/my-information">{t('Complete profile')}</Link></div>
        : d.mode === 'eligible'
          ? <div className="elig-hero ok"><span className="tick">✓</span><div className="grow"><b>{t('Courses matched to your profile')}</b><div className="small">{t('Only courses where you meet, or are close to, the entry requirements are shown.')}{d.hidden_not_eligible ? ' ' + t('{n} other courses are hidden because your profile does not meet their requirements.', { n: d.hidden_not_eligible }) : ''}</div></div>
            {d.strict ? <Link className="btn sm" href="/chat">{t('Ask about other courses')}</Link> : <button className="btn sm" onClick={() => setQ({ eligible: '', page: '' })}>{t('Show all courses')}</button>}</div>
          : <div className="elig-hero"><div className="grow"><b>{t('Showing all courses')}</b><div className="small">{t('Each course shows whether you are eligible.')}</div></div><button className="btn sm primary" onClick={() => setQ({ eligible: '1', page: '' })}>{t('Only eligible for me')}</button></div>) : null}
      <form className="searchbox" onSubmit={(e) => { e.preventDefault(); setQ({ q: text.trim(), page: '' }); }}><input type="search" placeholder={t('Search courses, universities or cities')} value={text} onChange={(e) => setText(e.target.value)} /><button className="btn primary" type="submit" aria-label={t('Search')}><Icon name="search" /></button></form>
      <div className="filters-p"><button className="btn sm" disabled={!fo} onClick={() => fo && openOverlay((close) => <FilterSheet fo={fo} q={q} strict={strict.current} close={close} apply={(p) => (p ? setQ(p) : router.push('/courses?' + (q.q ? 'q=' + encodeURIComponent(q.q) : 'x=1')))} />)}>{t('Filters')} <span className="badge">{chips.length || ''}</span></button>
        {q.english_test === 'MOI' ? null : <button className="btn sm" onClick={() => setQ({ english_test: 'MOI', english_score: '', page: '' })}>{t('MOI accepted')}</button>}
        <select className="input" style={{ width: 'auto', height: 34 }} value={q.sort || 'relevance'} onChange={(e) => setQ({ sort: e.target.value })}><Options list={[['relevance', t('Relevance')], ['deadline', t('Deadline (soonest)')], ['fee_asc', t('Tuition fee: low to high')], ['fee_desc', t('Tuition fee: high to low')], ['duration', t('Duration')], ['recent', t('Recently added')]]} /></select>
        <span className="grow" /><span className="small muted">{d ? (d.mode === 'eligible' ? t('{n} courses you are eligible for', { n: d.total }) : t('{n} courses found', { n: d.total })) : ''}</span></div>
      <div className="chips-x">{chips.map(([k, v, l]) => <span key={k + v} className="chip" onClick={() => dropChip(k, v)}>{l} ✕</span>)}</div>
      <div className="crs-list">{!d ? <Loading /> : rows.length ? rows.map((c) => <CourseCard key={c.id} c={c} />) : <div className="empty-p"><div className="big">🔎</div>{d.mode === 'eligible' ? t('No eligible course matches these filters. Try removing some filters, or ask your counsellor for options.') : t('No courses match your search. Try removing some filters.')}</div>}</div>
      <Pager d={d as Parameters<typeof Pager>[0]["d"]} setPer={(n) => { setPer(n); setPage(1); }} go={(p) => { setPage(p); window.scrollTo(0, 0); }} />
      <CmpTray />
    </>
  );
}

// ---------- detail (SP09) ----------
export function CourseDetail({ id }: { id: string }) {
  const [c, setC] = useState<Any | null>(null);
  useEffect(() => { GET('/courses/' + id).then(setC).catch(showError); }, [id]);
  if (!c) return <Loading />;
  const ask = () => openChatWith('course', c.id, `${c.name} – ${c.university.name}`);
  const share = async () => { try { await navigator.clipboard.writeText(window.location.href); toast(t('Link copied (works for logged-in students)'), 'ok'); } catch { toast(window.location.href); } };
  const e = c.eligibility;
  return (
    <>
      <div className="p-head"><Link className="btn ghost sm" href="/courses">← {t('Courses')}</Link></div>
      <CoursePage c={c} logo={apiSrc(c.university.logo)} t={t} elig={<EligBadge e={e} />} corner={<Heart id={c.id} saved={!!c.saved} />}
        action={c.next_intake ? <Link className="ccard-btn dark" href={`/apply/${c.id}`}>{t('Apply Now')}</Link> : <button className="ccard-btn dark" onClick={ask}>{t('Ask my counsellor')}</button>}
        foot={<><button onClick={share}>{t('Share')}</button><CmpBox id={c.id} label="Compare" /></>}
        more={(c.scholarships || []).length ? <Section title={t('Scholarships')}>{c.scholarships.map((s: Any, i: number) => (
          <div key={i} className="rowx" style={{ padding: '6px 0' }}><div className="grow"><b>{s.name}</b> · {s.benefit}{s.deadline ? ` · ${t('deadline')} ${fmtDate(s.deadline)}` : ''}{s.eligibility ? <div className="small muted">{s.eligibility}</div> : null}</div><button className="btn xs" onClick={ask}>{t('Ask my counsellor')}</button></div>))}
          <p className="crs-small">{t('Scholarships are decided by the university. Your counsellor will tell you if you can apply.')}</p></Section> : null}
        side={<>
          <EligGuide e={e} t={t} title={t('Eligibility guide')} badge={<EligBadge e={e} />} empty={e?.overall === 'incomplete' ? <Link href="/my-information?step=3">{t('Complete profile')}</Link> : null} />
          <Section title={t('Not sure yet?')}><p>{t('Your counsellor can check this course with you.')}</p><p><button className="btn" style={{ width: '100%' }} onClick={ask}>{t('Ask my counsellor')}</button></p>
            {c.official_link ? <p className="crs-small"><a href={c.official_link} target="_blank" rel="noopener noreferrer">{t('View on university website')}</a><br />{t('To apply, use Apply Now. Vernyr will apply on your behalf.')}</p> : null}</Section>
        </>} />
      <CmpTray />
    </>
  );
}

// ---------- compare (SP10) ----------
const EUR: Record<string, number> = { EUR: 1, CNY: 0.13, USD: 0.92, INR: 0.011, SEK: 0.087, GBP: 1.17, CHF: 1.05 };
const eur = (amt: unknown, cur?: string) => (amt === null || amt === undefined ? null : Number(amt) * (EUR[cur || 'EUR'] ?? 1));
export function Compare() {
  const { ids, set } = useCmp();
  const [cs, setCs] = useState<Any[] | null>(null);
  useEffect(() => { if (ids.length < 2) { setCs([]); return; } Promise.all(ids.map((id) => GET('/courses/' + id).catch(() => null))).then((a) => setCs(a.filter(Boolean))); }, [ids]);
  if (ids.length < 2) return <><div className="p-head"><h1>{t('Compare courses')}</h1></div><div className="empty-p">{t('Select 2 or 3 courses with the Compare box to compare them.')}<br /><Link className="btn primary" href="/courses" style={{ marginTop: 10 }}>{t('Course Search')}</Link></div></>;
  if (!cs) return <Loading />;
  type Row = [string, (c: Any) => React.ReactNode, ((c: Any) => number | null)?, ('min' | 'max')?];
  const rows: Row[] = [
    ['Eligibility', (c) => (c.eligibility ? <EligBadge e={c.eligibility} /> : '-'), (c) => ({ yes: 3, maybe: 2, no: 0 } as Record<string, number>)[c.eligibility?.overall] ?? 1, 'max'],
    ['Tuition fees / year', (c) => (c.tuition_fee === 0 ? t('Free') : money(c.tuition_fee, c.currency)), (c) => eur(c.tuition_fee, c.currency), 'min'],
    ['Application fees', (c) => appFee(c, t), (c) => eur(c.application_fee, c.application_fee_currency), 'min'],
    ['Intakes', (c) => (c.intake_months || []).map((m: string) => t(m)).join(', ') || '-'],
    ...(cs.some((c) => c.next_intake?.deadline) ? [['Deadline', (c) => (c.next_intake?.deadline ? <>{c.next_intake.label}: <Deadline i={c.next_intake} t={t} /></> : '-'), (c) => c.next_intake?.days_left ?? null, 'max'] as Row] : []),
    ['Academic Requirement', (c) => needs(c.req, t), (c) => c.req?.min_percent ?? null, 'min'],
    ['English proficiency', (c) => (c.english || []).join('; ') || c.req?.english || '-'], ['MOI accepted', (c) => (c.moi_accepted ? t('Yes') : t('No'))], ['3-year bachelor accepted', (c) => (c.three_year_bachelor ? t('Yes') : '-')],
    ['Duration', (c) => c.duration], ['Language', (c) => c.language], ['City', (c) => `${c.city || '-'}, ${c.country.name}`], ['APS required', (c) => (c.aps_required ? t('Yes') : t('No'))], ['Scholarship', (c) => c.scholarship || '-']];
  return (
    <>
      <div className="p-head"><Link className="btn ghost sm" href="/courses">← {t('Courses')}</Link><h1>{t('Compare courses')}</h1><span className="grow" /><span className="small muted">🟩 {t('best value in the row')}</span></div>
      <div className="p-card"><div className="table-wrap"><table className="t compare2"><thead><tr><th />{cs.map((c) => (
        <th key={c.id}><div className="cmp-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="ccard-logo" src={apiSrc(c.university.logo)} alt="" width={46} height={46} /><div className="small muted">{c.university.name}</div>
          <Link href={`/courses/${c.id}`}><b>{c.name} ({t(c.level)})</b></Link><button className="btn xs ghost" onClick={() => set(ids.filter((x) => x !== c.id))}>✕ {t('Remove')}</button></div></th>))}</tr></thead>
        <tbody>{rows.map(([l, f, num, dir]) => {
          const nums = num ? cs.map(num) : []; const valid = nums.filter((n): n is number => n !== null && n !== undefined);
          const best = valid.length > 1 && new Set(valid).size > 1 ? (dir === 'min' ? Math.min(...valid) : Math.max(...valid)) : null;
          return <tr key={l}><th>{t(l)}</th>{cs.map((c, i) => <td key={c.id} className={best !== null && nums[i] === best ? 'best' : ''}>{f(c) ?? '-'}</td>)}</tr>;
        })}
          <tr className="acts"><th />{cs.map((c) => <td key={c.id}><div className="ccard-acts"><Link className="ccard-btn light" href={`/courses/${c.id}`}>{t('View Course')} ↗</Link>{c.next_intake ? <Link className="ccard-btn dark" href={`/apply/${c.id}?src=Compare`}>{t('Apply Now')}</Link> : null}</div>
            <div className="row small" style={{ marginTop: 6, gap: 6 }}><Heart id={c.id} saved={!!c.saved} />{t('Shortlist')}</div></td>)}</tr></tbody></table></div></div>
    </>
  );
}

// ---------- Apply Now (SP12) ----------
export function Apply({ courseId, src }: { courseId: string; src?: string }) {
  const [d, setD] = useState<Any | null>(null), [err, setErr] = useState<ApiError | null>(null);
  const [step, setStep] = useState(1), [intake, setIntake] = useState('');
  const [msg, setMsg] = useState(''), [und, setUnd] = useState(false), [apc, setApc] = useState(false), [miss, setMiss] = useState<Record<string, boolean>>({});
  const [promo, setPromo] = useState<{ code: string; info: Any | null; error: string | null; agreed: boolean }>({ code: '', info: null, error: null, agreed: false });
  const [typed, setTyped] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<Any | null>(null);
  const key = useRef(idemKey());
  const load = useCallback(() => GET('/apply/' + courseId).then((x) => { setD(x); setIntake((o) => o || x.preselect); setTyped((o) => o || x.suggested_promo || ''); }).catch((e) => setErr(e)), [courseId]);
  useEffect(() => { load(); }, [load]);
  const checkPromo = useCallback(async (codeIn: string) => {
    const code = codeIn.trim().toUpperCase();
    let info = null, error = null;
    if (code && d) { try { info = await GET(`/promotions/check?code=${encodeURIComponent(code)}&course_id=${encodeURIComponent(d.course.id)}`); } catch (e) { error = (e as Error).message; } }
    const next = { code, info, error, agreed: false }; setPromo(next); return next;
  }, [d]);
  useEffect(() => { if (step === 3 && typed && !promo.info && !promo.error && promo.code !== typed.toUpperCase()) checkPromo(typed); }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <><div className="p-head"><Link className="btn ghost sm" href={`/courses/${courseId}`}>← {t('Back')}</Link><h1>{t('Apply Now')}</h1></div>
    <div className="p-banner warn"><span className="grow">{t(err.message)}</span>{err.data.link ? <Link className="btn sm" href={String(err.data.link).replace(/^#/, '')}>{t('Open')}</Link> : null}{err.data.code === 'A5' ? <Link className="btn sm" href="/settings">{t('Verify now')}</Link> : null}</div></>;
  if (!d) return <Loading />;
  const c = d.course, it = d.intakes.find((i: Any) => i.id === intake) ?? d.intakes[0];
  if (done) return <div className="p-card"><div className="bd center" style={{ padding: '30px 16px' }}><div style={{ fontSize: 44, color: 'var(--green)' }}>✓</div><h2>{t('Request sent to Vernyr')}</h2><p className="mono">{done.request_code}</p><p>{t(done.message)}</p>
    <div className="row" style={{ justifyContent: 'center' }}><Link className="btn primary" href="/applications">{t('Go to My Applications')}</Link><Link className="btn" href="/courses">{t('Continue browsing')}</Link></div></div></div>;
  const missing = d.documents.filter((x: Any) => x.required === 'Yes' && ['Pending', 'Rejected'].includes(x.status));
  const e = c.eligibility;
  const send = async () => {
    if (!und) { setMiss({ und: true }); toast(t('Please tick the confirmation box'), 'err'); return; }
    if (!apc) { setMiss({ apc: true }); toast(t('Please give your consent for this application'), 'err'); return; }
    const code = typed.trim().toUpperCase();
    let p = promo;
    if (code && (code !== promo.code || (!promo.info && !promo.error))) p = await checkPromo(code);
    if (code && p.error) { toast(t(p.error), 'err'); return; }
    if (code && !p.agreed) { setMiss({ pt: true }); toast(t('Please accept the terms and conditions of the offer'), 'err'); return; }
    setBusy(true);
    try { setDone(await POST('/application-requests', { course_id: c.id, course_intake_id: it.id, message: msg, understood: true, apply_consent: true, idempotency_key: key.current, source_screen: src || 'Course detail', promo_code: code || undefined, promo_terms: code ? true : undefined })); }
    catch (er) { setBusy(false); showError(er); }
  };
  const p = promo.info;
  return (
    <>
      <div className="p-head"><Link className="btn ghost sm" href={`/courses/${c.id}`}>← {t('Back')}</Link><h1>{t('Apply Now')}</h1><span className="sub">{c.name} · {c.university.name}</span></div>
      <div className="stepper">{[t('Choose intake'), t('Documents'), t('Review and send')].map((s, i) => <a key={i} className={i + 1 === step ? 'on' : i + 1 < step ? 'ok' : ''}><b>{i + 1 < step ? '✓' : i + 1}</b>{s}</a>)}</div>
      <div className="p-card"><div className="bd">
        {step === 1 ? <>
          {d.offer_already_accepted ? <div className="p-banner warn">{t('You have already accepted an offer for this intake. Do you still want to send this request?')}</div> : null}
          <h3>{t('Step 1 of 3: Choose intake')}</h3>
          <div className="f" style={{ marginTop: 10 }}><select className="input" value={it?.id ?? ''} onChange={(ev) => setIntake(ev.target.value)}>{d.intakes.map((i: Any) => <option key={i.id} value={i.id}>{i.label}{i.deadline ? ` (${t('deadline')} ${fmtDate(i.deadline)}, ${i.expected ? t('expected') : daysLeftTxt(i.days_left)})` : ''}</option>)}</select></div>
          <div className="w-actions" style={{ position: 'static' }}><span /><button className="btn primary" onClick={() => setStep(2)}>{t('Next')} →</button></div>
        </> : step === 2 ? <>
          <h3>{t('Step 2 of 3: Documents for')} {c.country.name}, {t(c.level)}</h3>
          {d.lead_account ? <p className="muted">{t('Your document checklist will be available after your registration with Vernyr. You can still send the request.')}</p> : <>
            <p className="small">{t('{a} of {b} ready', { a: d.documents.filter((x: Any) => ['Verified', 'Uploaded'].includes(x.status)).length, b: d.documents.length })}</p>
            <div className="p-card" style={{ boxShadow: 'none' }}>{d.documents.map((x: Any) => (
              <div key={x.type_id} className="doc-item"><div className="grow"><b>{x.name}</b>{x.required === 'Yes' ? null : <> <span className="badge grey">{t('Optional')}</span></>}
                <div className={`small st-${x.status}`}>{x.status === 'Verified' ? t('Verified') : x.status === 'Uploaded' ? t('Uploaded: being checked') : x.status === 'Rejected' ? `${t('Rejected:')} ${x.reason || ''}` : t('Missing')}</div></div>
                {['Pending', 'Rejected'].includes(x.status) ? <button className="btn sm" onClick={async () => { if (await uploadDialog({ type_id: x.type_id, name: x.name })) load(); }}>{t('Upload now')}</button> : null}</div>))}</div>
            <p className="small muted">{t('Missing documents will not stop your request. Your counsellor will ask for them.')}</p></>}
          <div className="w-actions" style={{ position: 'static' }}><button className="btn" onClick={() => setStep(1)}>← {t('Back')}</button><button className="btn primary" onClick={() => setStep(3)}>{t('Next')} →</button></div>
        </> : <>
          <h3>{t('Step 3 of 3: Review and send')}</h3>
          <div className="kv" style={{ margin: '12px 0' }}>
            <div><div className="k">{t('University')}</div><div className="v">{c.university.name}</div></div><div><div className="k">{t('Course')}</div><div className="v">{c.name}</div></div><div><div className="k">{t('Level')}</div><div className="v">{t(c.level)}</div></div>
            <div><div className="k">{t('Intake')}</div><div className="v">{it?.label}</div></div><div><div className="k">{t('Tuition fee')}</div><div className="v">{money(c.tuition_fee, c.currency)}</div></div>
            <div><div className="k">{t('Application fee')}</div><div className="v">{appFee(c, t)}</div></div>
            <div><div className="k">{t('Eligibility')}</div><div className="v"><EligBadge e={e} /></div></div><div><div className="k">{t('Missing documents')}</div><div className="v">{d.lead_account ? '-' : missing.length}</div></div></div>
          {e?.overall === 'no' ? <div className="p-banner warn">{t('Based on your profile this course may not be a match. You can still send the request and your counsellor will advise you.')}</div> : null}
          <p className="small muted">{t(e?.guide || '')}</p>
          <div className="p-banner info">{t('Vernyr will review your request and apply to the university on your behalf. You do not need to contact the university.')}</div>
          <div className="f"><label>{t('Message to my counsellor (optional)')}</label><textarea className="input" rows={3} maxLength={500} style={{ height: 'auto', padding: 8 }} value={msg} onChange={(ev) => setMsg(ev.target.value)} /></div>
          <label className={`consent${miss.und ? ' err' : ''}`}><input type="checkbox" checked={und} onChange={(ev) => setUnd(ev.target.checked)} /> <span>{t('I understand that La Europa will review my request and apply to the university on my behalf. This is not a direct application to the university.')}</span></label>
          <label className={`consent${miss.apc ? ' err' : ''}`}><input type="checkbox" checked={apc} onChange={(ev) => setApc(ev.target.checked)} /> <span>{t('I agree that La Europa applies on my behalf to')} <b>{c.university.name}</b> ({c.name}, {it?.label}) {t('and shares my application and documents with this university, as set out in my Student Declaration & Consent.')}</span></label>
          <div className="promo-box"><label htmlFor="pcode">{t('Promotion code (optional)')}</label>
            <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <input id="pcode" className={`input mono${p ? ' ok' : ''}${promo.error ? ' bad' : ''}`} maxLength={20} placeholder={t('e.g. PR-4HX8KD')} style={{ textTransform: 'uppercase', maxWidth: 240 }} value={typed} onChange={(ev) => setTyped(ev.target.value)} onBlur={() => checkPromo(typed)} />
              <button className="btn sm" onClick={() => checkPromo(typed)}>{t('Check code')}</button>{p ? <span className="promo-verified"><i>✓</i>{t('Code verified')}</span> : null}</div>
            {promo.error ? <div className="small st-Rejected" style={{ marginTop: 6 }}>{t(promo.error)}</div> : p ? <div className="promo-ok">
              <div><b>🎁 {p.title}</b>{p.reward ? ` · ${p.reward}` : ''}</div><div className="small muted">{t('Offer period')}: {p.period}</div>
              {p.provider ? <div className="small">{t('Offer by')}: <b>{p.provider}</b></div> : null}
              <details open><summary className="small">{t('Terms and conditions')}</summary><div className="small promo-terms">{p.terms || ''}</div>{p.provider_note ? <p className="small o-note">{p.provider_note}</p> : null}</details>
              <label className={`consent${miss.pt ? ' err' : ''}`}><input type="checkbox" checked={promo.agreed} onChange={(ev) => setPromo({ ...promo, agreed: ev.target.checked })} /> <span>{t('I have read and accept the terms and conditions of this offer. I understand it counts only when my visa is approved and I am enrolled at the university.')}</span></label>
            </div> : null}</div>
          <div className="w-actions" style={{ position: 'static' }}><button className="btn" onClick={() => setStep(2)}>← {t('Back')}</button><button className="btn primary" disabled={busy} onClick={send}>{t('Send request to Vernyr')}</button></div>
        </>}
      </div></div>
    </>
  );
}

// ---------- shortlist (SP11) ----------
const REJECT = ['Not interested in this course', 'Too expensive', 'Do not like the city / country', 'Already applied elsewhere', 'Other'];
function RejectOption({ id, close, done }: { id: string; close: () => void; done: () => void }) {
  const [reason, setReason] = useState(''), [text, setText] = useState('');
  return (
    <Modal title={t('Reject this option')} size="sm" close={close} foot={<><button className="btn" onClick={close}>{t('Cancel')}</button><button className="btn danger solid" onClick={async () => { try { await POST(`/shortlist/${id}/reject`, { reason, text }); close(); done(); } catch (e) { showError(e); } }}>{t('Reject')}</button></>}>
      <div className="f"><label>{t('Reason')}<span className="req">*</span></label><select className="input" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">{t('Select...')}</option>{REJECT.map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></div>
      <div className="f" style={{ marginTop: 8 }}><label>{t('Details')}</label><input className="input" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <p className="small muted">{t('You can undo this within 7 days.')}</p>
    </Modal>
  );
}
function Suggestion({ x, load }: { x: Any; load: () => void }) {
  const rq = x.req || {}, view = x.course_id && x.catalogue ? `/courses/${x.course_id}` : x.course_link;
  const stCls = x.status === 'Shared with student' ? 'orange' : x.status === 'Student agreed' ? 'green' : x.status === 'Rejected by student' ? 'grey' : 'blue';
  const accept = async () => { try { const r = await POST(`/shortlist/${x.id}/accept`); toast(t(r.message), 'ok'); load(); } catch (e) { showError(e); } };
  const reject = () => openOverlay((close) => <RejectOption id={x.id} close={close} done={load} />);
  const title = `${x.course} (${t(x.level)})`;
  return (
    <div className={`ccard ${x.deadline_passed || x.status === 'Rejected by student' ? 'dim' : ''}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <div className="ccard-hd"><img className="ccard-logo" src={apiSrc(x.logo)} alt="" loading="lazy" width={46} height={46} /><div className="ccard-uni">{x.university}{x.city ? <small>{x.city}</small> : null}</div><span className="ccard-country">{x.country}</span></div>
      <h3 className="ccard-title">{view ? (x.catalogue ? <Link href={view}>{title}</Link> : <a href={view} target="_blank" rel="noopener noreferrer">{title}</a>) : title}</h3>
      <div className="ccard-tags"><span className={`badge ${stCls}`}>{t(x.status_label)}</span>{x.is_new ? <span className="badge red">{t('New')}</span> : null}{x.student_response === 'Question asked' ? <span className="badge purple">{t('Question asked')}</span> : null}{x.priority ? <span className="badge">{x.priority}</span> : null}<EligBadge e={x.eligibility} /></div>
      <div className="ccard-boxes"><div><span>{t('Tuition fees')}</span><b>{x.tuition_fee === 0 ? t('Free') : money(x.tuition_fee, x.currency)}</b>{x.tuition_fee === 0 ? null : <small>/ {t('year')}</small>}</div>
        <div><span>{t('Application fees')}</span><b>{appFee({ application_fee: x.application_fee, application_fee_currency: x.app_fee_currency }, t)}</b></div></div>
      <div className="ccard-rows">
        <div><span>{t('Academic Requirement')}</span><b>{needs(rq, t)}</b></div><div><span>{t('English Proficiency')}</span><b>{rq.english || '-'}</b></div><div><span>{t('Intake')}</span><b>{x.intake || '-'}</b></div>
        <div><span>{t('Deadline')}</span><b>{x.deadline ? <span className={x.deadline_passed ? 'muted' : dlClass(x.intake_deadline_days)}>{fmtDate(x.deadline)}{x.deadline_passed ? ' · ' + t('passed') : ' · ' + daysLeftTxt(x.intake_deadline_days)}</span> : '-'}</b></div>
        {x.duration ? <div><span>{t('Duration')}</span><b>{x.duration}{x.language ? ` · ${x.language}` : ''}</b></div> : null}</div>
      {x.remark_for_student ? <div className="info-box small">💬 {x.remark_for_student}</div> : null}{x.student_response_reason ? <div className="small muted">{t('Your reason')}: {x.student_response_reason}</div> : null}
      {x.deadline_passed ? <div className="small muted">{t('Deadline passed. Ask your counsellor about the next intake.')}</div> : null}
      <div className="ccard-acts">{x.status === 'Shared with student' ? <><button className="ccard-btn light" onClick={reject}>{t('Reject')}</button><button className="ccard-btn dark" disabled={x.deadline_passed} onClick={accept}>{t('Accept')}</button></>
        : x.status === 'Converted to application' && x.application_id ? <Link className="ccard-btn dark" href={`/applications/${x.application_id}`}>{t('View application')}</Link>
          : x.status === 'Student agreed' ? <><button className="ccard-btn light" onClick={reject}>{t('Reject')}</button><span className="ccard-btn dark off">✓ {t('Accepted')}</span></>
            : x.can_undo ? <button className="ccard-btn light" onClick={async () => { await POST(`/shortlist/${x.id}/undo`).catch(showError); load(); }}>{t('Undo')}</button> : null}</div>
      <div className="ccard-ft"><button className="btn xs ghost" onClick={() => openChatWith('shortlist', x.id, `${x.course} – ${x.university}`)}>💬 {t('Ask a question')}</button><span className="grow" />{x.course_link ? <a className="small" href={x.course_link} target="_blank" rel="noopener noreferrer">{t('Official page')} ↗</a> : null}</div>
    </div>
  );
}
export function Shortlist() {
  const me = usePMe((s) => s.me);
  const [d, setD] = useState<Any | null>(null);
  const load = useCallback(() => GET('/shortlist').then(setD).catch(showError), []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <Loading />;
  return (
    <>
      <div className="p-head"><h1>{t('My shortlist')}</h1><span className="grow" /><Link className="btn sm" href="/courses">{t('Course Search')}</Link></div>
      <h2 style={{ margin: '4px 0 10px' }}>{t('Suggested by your counsellor')}</h2>
      {me?.account_type === 'lead' ? <LockedCard /> : d.suggested.length ? <div className="courses">{d.suggested.map((x: Any) => <Suggestion key={x.id} x={x} load={load} />)}</div> : <div className="empty-p">{t('Your counsellor will share course options with you here.')}</div>}
      <h2 style={{ margin: '20px 0 10px' }}>{t('Saved by you')} ({d.saved.length})</h2>
      {d.saved.length ? <div className="crs-list">{d.saved.map((c: Any) => <CourseCard key={c.id} c={c} />)}</div> : <div className="empty-p">{t('Tap ♡ on a course to save it here.')} <Link href="/courses">{t('Course Search')}</Link></div>}
      <CmpTray />
    </>
  );
}
