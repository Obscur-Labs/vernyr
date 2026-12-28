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

/** Add application: a record of an application the team has already made, with its proof. Partner institution (a university in the course search, with its published courses) or Non partner institution (any other, or one typed). Resolves true when one was added. */
export function addApplication(s: Any) {
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (v: boolean) => { if (!done) { done = true; resolve(v); } };
    openOverlay((close) => <AddApplication s={s} close={close} done={() => { finish(true); close(); }} />, { onClose: () => finish(false) });
  });
}

const pair = (u: Any) => [u.id, u.name] as [string, string];
const courseOpt = (c: Any) => [c.id, `${c.name} (${c.level || ''})`] as [string, string];
const partnerUnis = () => (useMeta.getState().meta?.universities ?? []).filter((u: Any) => u.partner);
const partnerCountries = () => M.countries().filter((c) => partnerUnis().some((u: Any) => u.country_id === c.id));

function fieldsFor(partner: boolean, intakes: Any[] | null): Field[] {
  return [
    { k: '_s1', type: 'section', label: 'University and course' },
    { k: 'country_id', label: 'Country', type: 'select', req: true, col: 2, opts: partner ? partnerCountries() : M.countries() },
    partner
      ? { k: 'university_id', label: 'University', type: 'select', req: true, col: 4, opts: (v) => partnerUnis().filter((u: Any) => u.country_id === v.country_id).map(pair) }
      : { k: 'university_id', label: 'University', type: 'select', req: true, col: 4, opts: (v) => [...unis(v.country_id).filter((u: Any) => !u.partner).map(pair), ['__text', 'Other university (type name)...']] },
    ...(partner ? [] : [{ k: 'university_name_text', label: 'University name', req: true, col: 6, show: (v: Vals) => v.university_id === '__text' } as Field]),
    partner
      ? { k: 'course_id', label: 'Course', type: 'select', req: true, col: 6, opts: (v) => courses(v.university_id).filter((c: Any) => c.status === 'Published').map(courseOpt) }
      : { k: 'course_id', label: 'Course', type: 'select', col: 6, opts: (v) => [...(v.university_id === '__text' ? [] : courses(v.university_id).map(courseOpt)), ['__text', 'Other course (type name)...']] },
    ...(partner ? [] : [{ k: 'course_name_text', label: 'Course name', req: true, col: 6, show: (v: Vals) => v.course_id === '__text' || !v.course_id } as Field]),
    { k: 'level', label: 'Level', type: 'select', req: true, opts: LEVELS, col: 2 },
    partner
      ? { k: 'intake_id', label: 'Intake', type: 'select', req: true, col: 2, opts: (intakes ?? []).map((i: Any) => [i.intake_id, i.label] as [string, string]) }
      : { k: 'intake_id', label: 'Intake', type: 'select', req: true, col: 2, opts: M.intakes() },
    { k: 'applied_date', label: 'Applied date', type: 'date', req: true, col: 2 },
    { k: '_s2', type: 'section', label: 'Proof' },
    { k: 'proof', label: 'Application proof', type: 'file', req: true, accept: '.pdf,.jpg,.jpeg,.png', col: 3, help: 'PDF, JPG or PNG' },
    { k: 'university_app_id', label: 'University application ID', col: 3 },
    { k: '_s3', type: 'section', label: 'Fees' },
    { k: 'app_fee', label: 'Application fee', type: 'number', min: 0, col: 2, placeholder: '0 = free' },
    { k: 'app_fee_currency', label: 'Currency', type: 'select', noBlank: true, opts: CUR, col: 1 },
    { k: 'app_fee_paid', label: 'Application fee paid?', type: 'yesno', req: true, col: 3 },
    { k: 'app_fee_paid_date', label: 'Paid date', type: 'date', req: true, col: 3, show: (v) => !!v.app_fee_paid },
    { k: 'app_fee_paid_by', label: 'Paid by', type: 'select', opts: ['Student', ['La Europa', 'Vernyr']], col: 3, show: (v) => !!v.app_fee_paid },
    { k: 'remarks_internal', label: 'Remarks (internal, never emailed)', type: 'textarea', col: 6 },
  ];
}

function AddApplication({ s, close, done }: { s: Any; close: () => void; done: () => void }) {
  const [kind, setKind] = useState<Kind>('partner');
  const partner = kind === 'partner';
  const [prefs, setPrefs] = useState<Any>({});
  const [intakes, setIntakes] = useState<Any[] | null>(null);
  const [vals, setVals] = useState<Vals>({ app_fee_currency: 'EUR', app_fee_paid: false, applied_date: istToday() });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const fields = fieldsFor(partner, intakes);
  const who = `${[s.first_name, s.last_name].filter(Boolean).join(' ')} · ${s.student_code ?? ''}`;
  const start = (k: Kind, p: Any) => {
    const ids = partnerCountries().map((c) => c.id);
    const country = k === 'partner' ? (p.country_ids ?? []).find((id: string) => ids.includes(id)) ?? ids[0] : p.country_ids?.[0];
    setVals((v) => ({ app_fee_currency: 'EUR', app_fee_paid: false, applied_date: v.applied_date, proof: v.proof, university_app_id: v.university_app_id, remarks_internal: v.remarks_internal,
      country_id: country, level: p.level, ...(k === 'partner' ? {} : { intake_id: p.intake_id }) }));
  };
  useEffect(() => { GET(`/students/${s.id}`).then((r: Any) => { setPrefs(r.prefs ?? {}); start('partner', r.prefs ?? {}); }).catch(() => {}); }, [s.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (k: Kind) => { if (k === kind) return; setKind(k); setErrors({}); start(k, prefs); };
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
      if (b.university_id === '__text') b.university_id = null;
      if (b.course_id === '__text') b.course_id = null;
      await SEND('post', `/students/${s.id}/applications`, toFormData(b));
      toast('Application added', 'ok'); done();
    } catch (e) { if (e instanceof ApiError && e.data.errors) setErrors(e.data.errors); showError(e); } finally { setBusy(false); }
  };
  const none = partner && !partnerCountries().length;
  return (
    <Modal title="Add application" size="lg" close={close} foot={<>
      <button className="btn" type="button" onClick={close}>Cancel</button>
      <button className="btn primary" type="button" disabled={busy || none} onClick={save}>Add application</button>
    </>}>
      <p className="small muted aa-who">{who}</p>
      <div className="aa-tabs" role="group" aria-label="Institution">
        <button type="button" className={partner ? 'on' : ''} aria-pressed={partner} onClick={() => pick('partner')}>Partner institution</button>
        <button type="button" className={partner ? '' : 'on'} aria-pressed={!partner} onClick={() => pick('manual')}>Non partner institution</button>
      </div>
      {none ? <div className="empty">No university is in the course search yet.</div> : (
        <form noValidate onSubmit={(e) => { e.preventDefault(); save(); }}>
          <FormGrid fields={fields} vals={vals} set={set} errors={errors} />
        </form>
      )}
    </Modal>
  );
}
