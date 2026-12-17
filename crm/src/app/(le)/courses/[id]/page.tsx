'use client';

import { Suspense, use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { GET } from '@/le/api';
import { CoursePage, EligGuide } from '@/le/courseview';
import { apiSrc, qs } from '@/le/format';
import { showError } from '@/le/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = Record<string, any>;
const ELIG: Record<string, [string, string]> = { yes: ['Eligible', 'green'], maybe: ['Likely / close', 'orange'], no: ['Not eligible', 'red'], incomplete: ['Profile incomplete', 'grey'], unknown: ['No requirements', 'grey'] };
const Elig = ({ e }: { e?: Any }) => (e ? <span className={`badge ${ELIG[e.overall]?.[1] ?? 'grey'}`}>{ELIG[e.overall]?.[0] ?? e.overall}</span> : null);

// The client's course detail (legacy/public/js/pages/coursesearch.js detail)
function Course({ id }: { id: string }) {
  const studentId = useSearchParams().get('student_id') ?? '';
  const [c, setC] = useState<Any | null>(null);
  useEffect(() => { GET(`/course-search/${id}` + qs({ student_id: studentId })).then(setC).catch(showError); }, [id, studentId]);
  if (!c) return <div className="empty">Loading...</div>;
  const e = c.eligibility;
  return (
    <>
      <div className="page-head"><Link className="btn ghost sm" href={'/courses' + qs({ student_id: studentId })}>← Course search</Link></div>
      <CoursePage c={c} logo={apiSrc(c.university.logo)} elig={<Elig e={e} />}
        top={<>{c.code ? <span className="badge blue mono">{c.code}</span> : null}{c.status !== 'Published' ? <span className="badge orange">{c.status || 'Draft'}: not visible to students</span> : <span className="badge green">Published</span>}{c.in_shortlist ? <span className="badge green">In shortlist</span> : null}</>}
        action={c.official_link ? <a className="ccard-btn dark" href={c.official_link} target="_blank" rel="noopener noreferrer">Official course page ↗</a> : null}
        side={e ? <EligGuide e={e} title="Eligibility for this student" badge={<Elig e={e} />} /> : null} />
    </>
  );
}
export default function Page({ params }: { params: Promise<{ id: string }> }) { const { id } = use(params); return <Suspense><Course id={id} /></Suspense>; }
