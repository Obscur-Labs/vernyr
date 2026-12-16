'use client';

import Link from 'next/link';
import { GET } from '@/le/api';
import { Applications } from '@/le/Applications';
import { Loaded, useLoad } from '@/le/a';

export default function Page() {
  const st = useLoad(() => GET('/applications'), []);
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Applications</h1><div className="sub">All applications of your students.</div></div><Link className="btn primary" href="/courses">New application</Link></div>
      <Loaded state={st}>{(d) => <Applications d={d} reload={st.reload} names />}</Loaded>
    </>
  );
}
