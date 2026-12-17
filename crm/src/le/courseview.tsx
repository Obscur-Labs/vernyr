'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { fmtDate, money } from './format';

/** The course card and the course page. The same file in the CRM, the portal and the agent portal, with styles/le-course.css: change all three together. */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;
type T = (text: string, vars?: Record<string, string | number>) => string;
const plain: T = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => String(v?.[k] ?? ''));

const LEVEL: Record<string, string> = { '12th': '12th (high school)', Bachelor: 'Bachelor degree', Master: 'Master degree' };
const fullName = (c: Any, t: T) => (!c.level || c.name.includes(`(${c.level})`) ? c.name : `${c.name} (${t(c.level)})`);
const tuition = (c: Any, t: T) => (c.tuition_fee === 0 ? t('Free') : money(c.tuition_fee, c.currency) || '-');
/** An empty fee is not a free application. */
export const appFee = (c: Any, t: T = plain) => (c.application_fee === null || c.application_fee === undefined ? t('Not listed') : Number(c.application_fee) === 0 ? t('Free') : money(c.application_fee, c.application_fee_currency));
/** "50% in Bachelor degree" */
export function needs(rq: Any = {}, t: T = plain) {
  const lv = rq.prev_level ? t(LEVEL[rq.prev_level] ?? rq.prev_level) : '';
  return rq.min_percent ? (lv ? t('{p}% in {level}', { p: rq.min_percent, level: lv }) : `${rq.min_percent}%`) : lv || '-';
}
/** A deadline moved on from last year is only expected until somebody enters the new date. */
export function Deadline({ i, t = plain }: { i?: Any | null; t?: T }) {
  if (!i?.deadline) return null;
  return <span className={!i.expected && i.days_left <= 14 ? 'crs-soon' : ''}>{fmtDate(i.deadline)}{i.expected ? ` (${t('expected')})` : i.days_left === 0 ? ` · ${t('today')}` : i.days_left > 0 ? ` · ${t('{n} days left', { n: i.days_left })}` : ''}</span>;
}
const Fact = ({ k, children }: { k: string; children: ReactNode }) => <div><span>{k}</span><b>{children}</b></div>;
const Logo = ({ src, big }: { src: string; big?: boolean }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img className={`crs-logo${big ? ' big' : ''}`} src={src} alt="" loading={big ? undefined : 'lazy'} width={big ? 88 : 72} height={big ? 88 : 72} />
);
function Tags({ c, t, children }: { c: Any; t: T; children?: ReactNode }) {
  return <div className="crs-tags">{c.suggested ? <span className="badge purple">{t('Suggested by your counsellor')}</span> : null}{c.moi_accepted ? <span className="badge green">{t('MOI accepted')}</span> : null}
    {c.three_year_bachelor ? <span className="badge green">{t('3-year bachelor accepted')}</span> : null}{c.scholarship ? <span className="badge green">{t('Scholarship')}</span> : null}{c.aps_required ? <span className="badge orange">{t('APS required')}</span> : null}{children}</div>;
}
function Side({ c, t, corner, action, foot }: { c: Any; t: T; corner?: ReactNode; action?: ReactNode; foot?: ReactNode }) {
  return (
    <div className="crs-side">
      <div className="crs-fee"><div><span>{t('Tuition fees / year')}</span><strong>{tuition(c, t)}</strong></div>{corner}</div>
      <div className="crs-app">{t('Application fees')}: <b>{appFee(c, t)}</b></div>
      {action}
      {foot ? <div className="crs-links">{foot}</div> : null}
    </div>
  );
}

export interface CardProps { c: Any; href: string; logo: string; t?: T; elig?: ReactNode; corner?: ReactNode; action?: ReactNode; compare?: ReactNode; tags?: ReactNode; note?: ReactNode }
export function CourseRow({ c, href, logo, t = plain, elig, corner, action, compare, tags, note }: CardProps) {
  const months: string[] = c.intake_months ?? [], next = c.next_intake;
  return (
    <article className="crs-card">
      <div className="crs-main">
        <div className="crs-hd"><Logo src={logo} /><div className="crs-hdt">
          <div className="crs-uni"><b>{c.university.name}</b> · {[c.city, c.country?.name].filter(Boolean).join(', ')}</div>
          <h3 className="crs-name"><Link href={href}>{fullName(c, t)}</Link></h3><Tags c={c} t={t}>{tags}</Tags></div>{elig ? <div className="crs-elig">{elig}</div> : null}</div>
        <div className="crs-facts"><Fact k={t('Duration')}>{[c.duration, c.language].filter(Boolean).join(' · ') || '-'}</Fact><Fact k={t('English Proficiency')}>{c.req?.english ? t(c.req.english) : '-'}</Fact><Fact k={t('Academic Requirement')}>{needs(c.req, t)}</Fact></div>
        <div className="crs-int"><span>{t('Intakes')}</span><div className="crs-months">{months.length ? months.map((m) => <i key={m}>{t(m)}</i>) : <b>-</b>}</div>
          {next?.deadline ? <div className="crs-dl">{t('Deadline for {intake}', { intake: next.label })}: <b><Deadline i={next} t={t} /></b></div> : null}</div>
        {note}
      </div>
      <Side c={c} t={t} corner={corner} action={action} foot={<><Link className="crs-view" href={href}>{t('View Course')}</Link>{compare}</>} />
    </article>
  );
}

export const Section = ({ title, badge, className = '', children }: { title: string; badge?: ReactNode; className?: string; children: ReactNode }) => (
  <section className={`crs-sec ${className}`}><div className="crs-sech"><h2>{title}</h2>{badge}</div>{children}</section>
);
/** Why the course fits the student. `empty` is shown when the profile or the requirements are missing. */
export function EligGuide({ e, t = plain, title, badge, empty }: { e?: Any | null; t?: T; title: string; badge?: ReactNode; empty?: ReactNode }) {
  if (!e) return null;
  const sign: Record<string, string> = { yes: '✓', maybe: '?', no: '✕' };
  return (
    <Section title={title} badge={badge} className="guide">
      {e.checks?.length ? <ul className="crs-checks">{e.checks.map((x: Any, i: number) => <li key={i} className={x.result}><i aria-hidden="true">{sign[x.result]}</i><div><b>{t(x.name)}</b><div>{x.reason}</div></div></li>)}</ul> : <p>{t(e.label)} {empty}</p>}
      {e.guide ? <p className="crs-small">{t('This is only a guide. The university makes the final decision.')}</p> : null}
    </Section>
  );
}

export interface PageProps { c: Any; logo: string; t?: T; elig?: ReactNode; top?: ReactNode; corner?: ReactNode; action?: ReactNode; foot?: ReactNode; more?: ReactNode; side?: ReactNode }
export function CoursePage({ c, logo, t = plain, elig, top, corner, action, foot, more, side }: PageProps) {
  const open: Any[] = (c.intakes ?? []).filter((i: Any) => i.open), english: string[] = c.english ?? [], other: string[] = [...(c.other ?? []), ...(c.aps_required ? [t('APS certificate needed (Germany)')] : [])];
  return (
    <div className="crs-page">
      <section className="crs-card top">
        <div className="crs-main">
          <div className="crs-hd"><Logo src={logo} big /><div className="crs-hdt">
            <div className="crs-uni"><b>{c.university.name}</b> · {[c.city, c.country?.name].filter(Boolean).join(', ')}{c.university.website ? <> · <a href={c.university.website} target="_blank" rel="noopener noreferrer">{t('University website')}</a></> : null}</div>
            <h1 className="crs-name">{fullName(c, t)}</h1><Tags c={c} t={t}>{top}</Tags></div>{elig ? <div className="crs-elig">{elig}</div> : null}</div>
          <div className="crs-facts"><Fact k={t('Duration')}>{c.duration || '-'}</Fact><Fact k={t('Language')}>{c.language || '-'}</Fact><Fact k={t('Field of study')}>{c.field || '-'}</Fact></div>
        </div>
        <Side c={c} t={t} corner={corner} action={action} foot={foot} />
      </section>
      <div className="crs-cols">
        <div className="crs-col">
          <Section title={t('What you need')} className="needs">
            <div className="crs-tiles">
              <div><span>{t('Academic Requirement')}</span><strong>{needs(c.req, t)}</strong>{(c.academic_notes ?? []).map((x: string) => <p key={x}>{x}</p>)}{c.three_year_bachelor ? <em className="badge green">{t('3-year bachelor accepted')}</em> : null}</div>
              <div><span>{t('English Proficiency')}</span><strong>{c.req?.english ? t(c.req.english) : '-'}</strong>{english.length > 1 || /waiver/.test(english[0] ?? '') ? english.map((x) => <p key={x}>{x}</p>) : null}
                {c.moi_accepted ? <><p>{t('An MOI letter from the school or college is accepted in place of a test.')}</p><em className="badge green">{t('MOI accepted')}</em></> : null}</div>
            </div>
            {other.length ? <ul className="crs-plain">{other.map((x) => <li key={x}>{x}</li>)}</ul> : null}
          </Section>
          <Section title={t('Intakes')}>{open.length ? <div className="crs-ints">{open.map((i) => (
            <div key={i.id}><strong>{i.label}</strong>{i.open_date && !i.expected ? <span>{t('Opens')}: {fmtDate(i.open_date)}</span> : null}{i.deadline ? <span>{t('Deadline')}: <b><Deadline i={i} t={t} /></b></span> : null}{i.deadline_note ? <span>{i.deadline_note}</span> : null}</div>
          ))}</div> : <p>{t('No intake information yet')}</p>}</Section>
          <Section title={t('Fees')}>
            <dl className="crs-dl2"><div><dt>{t('Tuition fees / year')}</dt><dd>{tuition(c, t)}</dd></div>{c.tuition_fee_non_eu ? <div><dt>{t('Tuition fees / year')} ({t('Non-EU')})</dt><dd>{money(c.tuition_fee_non_eu, c.currency)}</dd></div> : null}<div><dt>{t('Application fees')}</dt><dd>{appFee(c, t)}</dd></div></dl>
            {c.fee_note ? <p className="crs-small">{c.fee_note}</p> : null}{typeof c.scholarship === 'string' ? <p><b>{t('Scholarship')}:</b> {c.scholarship}</p> : null}
          </Section>
          {more}
          {c.description ? <Section title={t('About this course')}><p className="crs-text">{c.description}</p></Section> : null}
        </div>
        {side ? <div className="crs-col">{side}</div> : null}
      </div>
    </div>
  );
}
