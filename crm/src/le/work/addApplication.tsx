'use client';

import { useEffect, useState } from 'react';
import { GET, POST, ApiError } from '../api';
import { M, useMeta } from '../meta';
import { apiSrc, money } from '../format';
import { FormGrid, visibleValues, type Field, type Vals } from '../form';
import { Modal, openOverlay, showError, toast } from '../ui';
import { CUR, LEVELS, courses, unis } from './shortlist';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;
type Step = 'type' | 'partner' | 'manual';
const PAID_BY: [string, string][] = [['Student', 'Student'], ['La Europa', 'Vernyr']];
const created = () => toast('Application created. Email E05 queued.', 'ok');

/** Add application: Partner (a university on the partner portal, everything from the catalogue) or Non partner (typed by the counsellor). Resolves true when one was created. */
export function addApplication(s: Any) {
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (v: boolean) => { if (!done) { done = true; resolve(v); } };
    openOverlay((close) => <AddApplication s={s} close={close} done={() => { finish(true); close(); }} />, { onClose: () => finish(false) });
  });
}

function AddApplication({ s, close, done }: { s: Any; close: () => void; done: () => void }) {
  const [step, setStep] = useState<Step>('type');
  const [prefs, setPrefs] = useState<Any>({});
  useEffect(() => { GET(`/students/${s.id}`).then((r: Any) => setPrefs(r.prefs ?? {})).catch(() => {}); }, [s.id]);
  const who = `${[s.first_name, s.last_name].filter(Boolean).join(' ')} · ${s.student_code ?? ''}`;
  if (step === 'partner') return <PartnerStep s={s} prefs={prefs} who={who} back={() => setStep('type')} close={close} done={done} />;
  if (step === 'manual') return <ManualStep s={s} prefs={prefs} who={who} back={() => setStep('type')} close={close} done={done} />;
  return (
    <Modal title="Add application" size="lg" close={close} foot={<button className="btn" type="button" onClick={close}>Cancel</button>}>
      <p className="small muted aa-who">{who}</p>
      <Steps at={1} />
      <h3 className="aa-q">Where is the student applying?</h3>
      <div className="aa-picks">
        <button type="button" className="aa-pick" onClick={() => setStep('partner')}>
          <span className="aa-ico"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10l9-6 9 6" /><path d="M5 10v9h14v-9" /><path d="M10 19v-5h4v5" /></svg></span>
          <span className="aa-pick-t">Partner</span>
        </button>
        <button type="button" className="aa-pick" onClick={() => setStep('manual')}>
          <span className="aa-ico dark"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4z" /><path d="M13.5 6.5l4 4" /></svg></span>
          <span className="aa-pick-t">Non partner</span>
        </button>
      </div>
    </Modal>
  );
}

function Steps({ at }: { at: 1 | 2 }) {
  return (
    <ol className="aa-steps">
      <li className={at === 1 ? 'on' : 'done'}><span>{at === 1 ? '1' : '✓'}</span>Type</li>
      <li className="line" aria-hidden="true" />
      <li className={at === 2 ? 'on' : ''}><span>2</span>Details</li>
    </ol>
  );
}

function Paid({ paid, set }: { paid: boolean; set: (v: boolean) => void }) {
  return (
    <div className="aa-seg" role="group" aria-label="Application fee paid?">
      <button type="button" aria-pressed={!paid} className={paid ? '' : 'on'} onClick={() => set(false)}>No</button>
      <button type="button" aria-pressed={paid} className={paid ? 'on' : ''} onClick={() => set(true)}>Yes</button>
    </div>
  );
}

function PartnerStep({ s, prefs, who, back, close, done }: { s: Any; prefs: Any; who: string; back: () => void; close: () => void; done: () => void }) {
  const meta = useMeta((x) => x.meta);
  const partners = (meta?.universities ?? []).filter((u: Any) => u.partner && u.active !== false);
  const countries = M.countries().filter((c) => partners.some((u: Any) => u.country_id === c.id));
  const [country, setCountry] = useState('');
  const [uni, setUni] = useState('');
  const [q, setQ] = useState('');
  const [course, setCourse] = useState('');
  const [detail, setDetail] = useState<Any | null>(null);
  const [intake, setIntake] = useState('');
  const [paid, setPaid] = useState(false);
  const [paidDate, setPaidDate] = useState('');
  const [paidBy, setPaidBy] = useState('Student');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (country || !countries.length) return;
    const want = prefs.country_ids?.find((id: string) => countries.some((c) => c.id === id));
    setCountry(want ?? countries[0].id);
  }, [prefs, countries.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = partners.filter((u: Any) => u.country_id === country);
  const list = courses(uni).filter((c: Any) => c.status === 'Published' && (!q.trim() || String(c.name).toLowerCase().includes(q.trim().toLowerCase())));
  const uniRow = shown.find((u: Any) => u.id === uni);
  const intakes = (detail?.intakes ?? []).filter((i: Any) => i.intake_id && i.open !== false);
  const chosen = intakes.find((i: Any) => i.intake_id === intake);
  useEffect(() => {
    setDetail(null); setIntake('');
    if (!course) return;
    let live = true;
    GET(`/course-search/${course}`).then((d: Any) => { if (live) { setDetail(d); const first = (d.intakes ?? []).find((i: Any) => i.intake_id && i.open !== false); if (first) setIntake(first.intake_id); } }).catch(showError);
    return () => { live = false; };
  }, [course]);
  const pickUni = (id: string) => { setUni(id); setCourse(''); setQ(''); };
  const save = async () => {
    const e: Record<string, string> = {};
    if (!uni) e.university_id = 'Choose the university';
    if (!course) e.course_id = 'Choose the course';
    else if (!intake) e.intake_id = 'Choose the intake';
    if (paid && !paidDate) e.app_fee_paid_date = 'Paid date is required';
    setErrors(e);
    if (Object.keys(e).length) return;
    const c = courses(uni).find((x: Any) => x.id === course) as Any;
    setBusy(true);
    try {
      await POST(`/students/${s.id}/applications`, {
        country_id: uniRow?.country_id, university_id: uni, course_id: course, level: detail?.level || c?.level, intake_id: intake, deadline: chosen?.deadline || undefined,
        app_fee: detail?.application_fee ?? null, app_fee_currency: detail?.application_fee_currency || 'EUR',
        app_fee_paid: paid, app_fee_paid_date: paid ? paidDate : undefined, app_fee_paid_by: paid ? paidBy : undefined, handled_by: s.primary_counsellor_id,
      });
      created(); done();
    } catch (err) { if (err instanceof ApiError && err.data.errors) setErrors(err.data.errors); showError(err); } finally { setBusy(false); }
  };
  const fee = detail ? (detail.application_fee === null || detail.application_fee === undefined ? null : money(detail.application_fee, detail.application_fee_currency)) : null;
  return (
    <Modal title="Add application: Partner" size="lg" close={close} foot={<>
      <span className="small muted grow">Starts at &quot;Documents pending&quot;; the student gets email E05.</span>
      <button className="btn" type="button" onClick={back}>Back</button>
      <button className="btn primary" type="button" disabled={busy} onClick={save}>Add application</button>
    </>}>
      <p className="small muted aa-who">{who}</p>
      <Steps at={2} />
      {!partners.length ? <div className="empty">No university has an active partner portal yet. Use Non partner.</div> : <>
        <section className="aa-sec">
          <div className="aa-sh"><span className="aa-step">1 · University</span>
            <select aria-label="Country" value={country} onChange={(e) => { setCountry(e.target.value); pickUni(''); }}>{countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div className="aa-unis">{shown.map((u: Any) => (
            <button key={u.id} type="button" className={`aa-uni${u.id === uni ? ' on' : ''}`} aria-pressed={u.id === uni} onClick={() => pickUni(u.id)}>
              <img src={apiSrc(`/api/logos/${u.id}`)} alt="" /><span>{u.name}</span>
            </button>
          ))}</div>
          {errors.university_id ? <div className="aa-err">{errors.university_id}</div> : null}
        </section>
        {uni ? <section className="aa-sec">
          <div className="aa-sh"><span className="aa-step">2 · Course</span><span className="small muted">{uniRow?.name}</span></div>
          <input type="search" className="aa-search" aria-label="Search courses" placeholder="Search courses of this university" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="aa-courses">{list.length ? list.map((c: Any) => (
            <button key={c.id} type="button" className={`aa-course${c.id === course ? ' on' : ''}`} aria-pressed={c.id === course} onClick={() => setCourse(c.id)}>
              <span className="aa-radio" aria-hidden="true" />
              <span className="aa-cn"><b>{c.name}</b><span className="small muted">{[c.level, c.duration].filter(Boolean).join(' · ')}</span></span>
              <span className="aa-fee">{c.tuition_fee ? `${money(c.tuition_fee, c.currency)} / year` : ''}</span>
            </button>
          )) : <div className="empty">No published course{q ? ' matches this search' : ''}.</div>}</div>
          {errors.course_id ? <div className="aa-err">{errors.course_id}</div> : null}
        </section> : null}
        {detail ? <section className="aa-sec">
          <span className="aa-step">3 · Intake and fee</span>
          <div className="aa-two">
            <div className="aa-f"><span className="aa-l">Intake <span className="aa-tag">From catalogue</span></span>
              <div className="aa-chips">{intakes.length ? intakes.map((i: Any) => (
                <button key={i.id ?? i.intake_id} type="button" className={`aa-chip${i.intake_id === intake ? ' on' : ''}`} aria-pressed={i.intake_id === intake} onClick={() => setIntake(i.intake_id)}>{i.label}</button>
              )) : <span className="small muted">No open intake in the catalogue.</span>}</div>
              {chosen?.deadline_note ? <span className="small muted">{chosen.deadline_note}</span> : null}
              {errors.intake_id ? <div className="aa-err">{errors.intake_id}</div> : null}
            </div>
            <div className="aa-f"><span className="aa-l">Application fee {fee ?? 'not listed'} paid? <span className="aa-tag">From catalogue</span></span><Paid paid={paid} set={setPaid} /></div>
          </div>
          {paid ? <div className="aa-two">
            <div className={`f${errors.app_fee_paid_date ? ' err' : ''}`}><label htmlFor="aa-pd">Paid on<span className="req">*</span></label><input id="aa-pd" type="date" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} /><div className="msg">{errors.app_fee_paid_date ?? ''}</div></div>
            <div className="f"><label htmlFor="aa-pb">Paid by</label><select id="aa-pb" value={paidBy} onChange={(e) => setPaidBy(e.target.value)}>{PAID_BY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          </div> : null}
        </section> : null}
        {detail && uniRow ? <div className="aa-sum">
          <img src={apiSrc(`/api/logos/${uniRow.id}`)} alt="" />
          <div><span className="small muted">You are adding</span><b>{detail.name}</b><span className="small muted">{uniRow.name}{chosen ? ` · ${chosen.label}` : ''}</span></div>
        </div> : null}
      </>}
    </Modal>
  );
}

function manualFields(): Field[] {
  return [
    { k: '_s1', type: 'section', label: 'University and course' },
    { k: 'country_id', label: 'Country', type: 'select', req: true, opts: M.countries(), col: 3 },
    { k: 'university_id', label: 'University', type: 'select', req: true, col: 3, opts: (v) => unis(v.country_id).filter((u: Any) => !u.partner).map((u: Any) => [u.id, u.name] as [string, string]) },
    { k: 'course_id', label: 'Course', type: 'select', col: 6, opts: (v) => [...courses(v.university_id).map((c: Any) => [c.id, `${c.name} (${c.level || ''})`] as [string, string]), ['__text', 'Other course (type name)...']] },
    { k: 'course_name_text', label: 'Course name', req: true, col: 6, show: (v) => v.course_id === '__text' || !v.course_id },
    { k: 'level', label: 'Level', type: 'select', req: true, opts: LEVELS, col: 3 }, { k: 'intake_id', label: 'Intake', type: 'select', req: true, opts: M.intakes(), col: 3 },
    { k: '_s2', type: 'section', label: 'Application' },
    { k: 'deadline', label: 'Application deadline', type: 'date', col: 3 }, { k: 'university_app_id', label: 'University application ID', col: 3 },
    { k: '_s3', type: 'section', label: 'Fees' },
    { k: 'app_fee', label: 'Application fee', type: 'number', min: 0, col: 2, placeholder: '0 = free' }, { k: 'app_fee_currency', label: 'Currency', type: 'select', noBlank: true, opts: CUR, col: 1 },
    { k: 'app_fee_paid', label: 'Application fee paid?', type: 'yesno', req: true, col: 3 },
    { k: 'app_fee_paid_date', label: 'Paid date', type: 'date', req: true, col: 3, show: (v) => !!v.app_fee_paid }, { k: 'app_fee_paid_by', label: 'Paid by', type: 'select', opts: PAID_BY, col: 3, show: (v) => !!v.app_fee_paid },
    { k: 'deposit_required', label: 'Deposit / tuition required', type: 'number', col: 2 }, { k: 'deposit_currency', label: 'Currency', type: 'select', noBlank: true, opts: CUR, col: 1 },
    { k: '_s4', type: 'section', label: 'Team and notes' },
    { k: 'handled_by', label: 'Counsellor', type: 'select', col: 3, opts: M.users(['counsellor', 'manager', 'admin']).map((u) => [u.id, u.name] as [string, string]) },
    { k: 'remarks_internal', label: 'Remarks (internal, never emailed)', type: 'textarea', col: 6 },
  ];
}

function ManualStep({ s, prefs, who, back, close, done }: { s: Any; prefs: Any; who: string; back: () => void; close: () => void; done: () => void }) {
  const fields = manualFields();
  const [vals, setVals] = useState<Vals>({ app_fee_currency: 'EUR', deposit_currency: 'EUR', app_fee_paid: false, handled_by: s.primary_counsellor_id });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { setVals((v) => ({ country_id: prefs.country_ids?.[0], level: prefs.level, intake_id: prefs.intake_id, ...v })); }, [prefs]);
  const set = (k: string, x: unknown) => setVals((v) => {
    const n = { ...v, [k]: x };
    if (k === 'course_id') {
      const c = courses(n.university_id).find((y: Any) => y.id === x) as Any;
      if (c?.level) n.level = c.level;
      if (c && (n.app_fee === undefined || n.app_fee === '') && c.application_fee !== null && c.application_fee !== undefined) n.app_fee = c.application_fee;
    }
    return n;
  });
  const save = async () => {
    setBusy(true); setErrors({});
    try {
      const b = visibleValues(fields, vals);
      if (b.course_id === '__text') b.course_id = null;
      await POST(`/students/${s.id}/applications`, b);
      created(); done();
    } catch (e) { if (e instanceof ApiError && e.data.errors) setErrors(e.data.errors); showError(e); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add application: Non partner" size="lg" close={close} foot={<>
      <span className="small muted grow">Starts at &quot;Documents pending&quot;; the student gets email E05.</span>
      <button className="btn" type="button" onClick={back}>Back</button>
      <button className="btn primary" type="button" disabled={busy} onClick={save}>Add application</button>
    </>}>
      <p className="small muted aa-who">{who}</p>
      <Steps at={2} />
      <p className="aa-note">Only a counsellor can add this.</p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
        <FormGrid fields={fields} vals={vals} set={set} errors={errors} />
      </form>
    </Modal>
  );
}
