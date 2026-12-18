'use client';

import { useEffect, useState } from 'react';
import { GET, SEND, ApiError } from '../api';
import { M, useMeta } from '../meta';
import { istToday } from '../format';
import { FormGrid, toFormData, visibleValues, type Field, type Vals } from '../form';
import { Modal, openOverlay, showError, toast } from '../ui';
import { CUR, LEVELS, courses, unis } from './shortlist';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;
type Kind = 'partner' | 'manual';

/** Add application: a record of an application the team has already made, with its proof. Partner (a university on the partner portal, course from the catalogue) or Non partner. Resolves true when one was added. */
export function addApplication(s: Any) {
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (v: boolean) => { if (!done) { done = true; resolve(v); } };
    openOverlay((close) => <AddApplication s={s} close={close} done={() => { finish(true); close(); }} />, { onClose: () => finish(false) });
  });
}

function AddApplication({ s, close, done }: { s: Any; close: () => void; done: () => void }) {
  const [kind, setKind] = useState<Kind | null>(null);
  const who = `${[s.first_name, s.last_name].filter(Boolean).join(' ')} · ${s.student_code ?? ''}`;
  if (kind) return <RecordForm s={s} kind={kind} who={who} back={() => setKind(null)} close={close} done={done} />;
  return (
    <Modal title="Add application" size="lg" close={close} foot={<button className="btn" type="button" onClick={close}>Cancel</button>}>
      <p className="small muted aa-who">{who}</p>
      <Steps at={1} />
      <h3 className="aa-q">Where did the student apply?</h3>
      <div className="aa-picks">
        <button type="button" className="aa-pick" onClick={() => setKind('partner')}>
          <span className="aa-ico"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 10l9-6 9 6" /><path d="M5 10v9h14v-9" /><path d="M10 19v-5h4v5" /></svg></span>
          <span className="aa-pick-t">Partner</span>
        </button>
        <button type="button" className="aa-pick" onClick={() => setKind('manual')}>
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

const pair = (u: Any) => [u.id, u.name] as [string, string];
const courseOpt = (c: Any) => [c.id, `${c.name} (${c.level || ''})`] as [string, string];
const partnerUnis = () => (useMeta.getState().meta?.universities ?? []).filter((u: Any) => u.partner && u.active !== false);

function fieldsFor(partner: boolean, countries: { id: string; name: string }[], intakes: Any[] | null): Field[] {
  return [
    { k: '_s1', type: 'section', label: 'University and course' },
    { k: 'country_id', label: 'Country', type: 'select', req: true, col: 2, opts: countries },
    { k: 'university_id', label: partner ? 'Partner university' : 'University', type: 'select', req: true, col: 4,
      opts: (v) => (partner ? partnerUnis().filter((u: Any) => u.country_id === v.country_id) : unis(v.country_id).filter((u: Any) => !u.partner)).map(pair) },
    partner
      ? { k: 'course_id', label: 'Course', type: 'select', req: true, col: 6, opts: (v) => courses(v.university_id).filter((c: Any) => c.status === 'Published').map(courseOpt) }
      : { k: 'course_id', label: 'Course', type: 'select', col: 6, opts: (v) => [...courses(v.university_id).map(courseOpt), ['__text', 'Other course (type name)...']] },
    ...(partner ? [] : [{ k: 'course_name_text', label: 'Course name', req: true, col: 6, show: (v: Vals) => v.course_id === '__text' || !v.course_id } as Field]),
    { k: 'level', label: 'Level', type: 'select', req: true, opts: LEVELS, col: 2 },
    partner
      ? { k: 'intake_id', label: 'Intake', type: 'select', req: true, col: 2, help: 'From the catalogue', opts: (intakes ?? []).map((i: Any) => [i.intake_id, i.label] as [string, string]) }
      : { k: 'intake_id', label: 'Intake', type: 'select', req: true, col: 2, opts: M.intakes() },
    { k: 'applied_date', label: 'Applied date', type: 'date', req: true, col: 2 },
    { k: '_s2', type: 'section', label: 'Proof' },
    { k: 'proof', label: 'Application proof', type: 'file', req: true, accept: '.pdf,.jpg,.jpeg,.png', col: 3, help: 'The submitted form or the university\'s confirmation (PDF, JPG, PNG)' },
    { k: 'university_app_id', label: 'University application ID', col: 3 },
    { k: '_s3', type: 'section', label: 'Fees' },
    { k: 'app_fee', label: 'Application fee', type: 'number', min: 0, col: 2, placeholder: '0 = free', help: partner ? 'From the catalogue' : undefined },
    { k: 'app_fee_currency', label: 'Currency', type: 'select', noBlank: true, opts: CUR, col: 1 },
    { k: 'app_fee_paid', label: 'Application fee paid?', type: 'yesno', req: true, col: 3 },
    { k: 'app_fee_paid_date', label: 'Paid date', type: 'date', req: true, col: 3, show: (v) => !!v.app_fee_paid },
    { k: 'app_fee_paid_by', label: 'Paid by', type: 'select', opts: ['Student', ['La Europa', 'Vernyr']], col: 3, show: (v) => !!v.app_fee_paid },
    { k: 'remarks_internal', label: 'Remarks (internal, never emailed)', type: 'textarea', col: 6 },
  ];
}

function RecordForm({ s, kind, who, back, close, done }: { s: Any; kind: Kind; who: string; back: () => void; close: () => void; done: () => void }) {
  const partner = kind === 'partner';
  const countries = partner ? M.countries().filter((c) => partnerUnis().some((u: Any) => u.country_id === c.id)) : M.countries();
  const [intakes, setIntakes] = useState<Any[] | null>(null);
  const [vals, setVals] = useState<Vals>({ app_fee_currency: 'EUR', app_fee_paid: false, applied_date: istToday() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fields = fieldsFor(partner, countries, intakes);
  useEffect(() => {
    GET(`/students/${s.id}`).then((r: Any) => {
      const p = r.prefs ?? {};
      const ids = countries.map((c) => c.id);
      const country = partner ? (p.country_ids ?? []).find((id: string) => ids.includes(id)) ?? ids[0] : p.country_ids?.[0];
      setVals((v) => ({ country_id: country, level: p.level, ...(partner ? {} : { intake_id: p.intake_id }), ...v }));
    }).catch(() => {});
  }, [s.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setIntakes(null);
    if (!partner || !vals.course_id) return;
    let live = true;
    GET(`/course-search/${vals.course_id}`).then((d: Any) => {
      if (!live) return;
      const list = (d.intakes ?? []).filter((i: Any) => i.intake_id);
      setIntakes(list);
      setVals((v) => ({ ...v, intake_id: list[0]?.intake_id ?? '', level: d.level || v.level, app_fee: d.application_fee ?? '', app_fee_currency: d.application_fee_currency || v.app_fee_currency }));
    }).catch(showError);
    return () => { live = false; };
  }, [vals.course_id, partner]);
  const set = (k: string, x: unknown) => setVals((v) => {
    const n = { ...v, [k]: x };
    if (k === 'country_id') { n.university_id = ''; n.course_id = ''; }
    if (k === 'university_id') n.course_id = '';
    if (k === 'course_id' && !partner) {
      const c = courses(n.university_id).find((y: Any) => y.id === x) as Any;
      if (c?.level) n.level = c.level;
      if (c && (n.app_fee === undefined || n.app_fee === '') && c.application_fee !== null && c.application_fee !== undefined) n.app_fee = c.application_fee;
    }
    return n;
  });
  const save = async () => {
    setBusy(true); setErrors({});
    try {
      const b: Vals = { ...visibleValues(fields, vals), handled_by: s.primary_counsellor_id };
      if (b.course_id === '__text') b.course_id = null;
      await SEND('post', `/students/${s.id}/applications`, toFormData(b));
      toast('Application added', 'ok'); done();
    } catch (e) { if (e instanceof ApiError && e.data.errors) setErrors(e.data.errors); showError(e); } finally { setBusy(false); }
  };
  const none = partner && !countries.length;
  return (
    <Modal title={`Add application: ${partner ? 'Partner' : 'Non partner'}`} size="lg" close={close} foot={<>
      <button className="btn" type="button" onClick={back}>Back</button>
      <button className="btn primary" type="button" disabled={busy || none} onClick={save}>Add application</button>
    </>}>
      <p className="small muted aa-who">{who}</p>
      <Steps at={2} />
      <p className="small muted" style={{ marginTop: 0 }}>For an application already made. It starts at &quot;Applied&quot; and nobody is emailed.</p>
      {none ? <div className="empty">No university has an active partner portal yet. Use Non partner.</div> : (
        <form noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
          <FormGrid fields={fields} vals={vals} set={set} errors={errors} />
        </form>
      )}
    </Modal>
  );
}
