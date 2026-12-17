'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { GET } from '@/le/api';
import type { Any } from '@/le/a';
import { CoursePage, EligGuide } from '@/le/courseview';
import { apiSrc, qs } from '@/le/format';
import { showError } from '@/le/ui';

/** The CRM's course page (crm/src/app/(le)/courses/[id]) with Apply. Keep both the same. */
const ELIG: Record<string, [string, string]> = { yes: ['Eligible', 'green'], maybe: ['Likely / close', 'orange'], no: ['Not eligible', 'red'], incomplete: ['Profile incomplete', 'grey'], unknown: ['No requirements', 'grey'] };
const Elig = ({ e }: { e?: Any }) => (e ? <span className={`badge ${ELIG[e.overall]?.[1] ?? 'grey'}`}>{ELIG[e.overall]?.[0] ?? e.overall}</span> : null);

export default function Course({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const studentId = useSearchParams().get('student') ?? '';
  const [c, setC] = useState<Any | null>(null);
  useEffect(() => { GET(`/courses/${id}` + qs({ student: studentId })).then(setC).catch(showError); }, [id, studentId]);
  if (!c) return <div className="empty">Loading...</div>;
  const e = c.eligibility;
  return (
    <>
      <div className="page-head"><Link className="btn ghost sm" href={'/courses' + qs({ student: studentId })}>← Course search</Link></div>
      <CoursePage c={c} logo={apiSrc(c.university.logo)} elig={<Elig e={e} />}
        top={<>{c.code ? <span className="badge blue mono">{c.code}</span> : null}</>}
        action={studentId && c.next_intake ? <Link className="ccard-btn dark" href={`/apply?student=${studentId}&course=${id}`}>Apply</Link> : null}
        foot={c.official_link ? <a href={c.official_link} target="_blank" rel="noopener noreferrer">Official course page ↗</a> : null}
        side={e ? <EligGuide e={e} title="Eligibility for this student" badge={<Elig e={e} />} /> : null} />
    </>
  );
}
