'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import '@/styles/le-fonts.css';
import '@/styles/le-ui.css';
import '@/styles/le-agent.css';
import http from '@/lib/api';
import { apiUrl } from '@/lib/config';
import type { Any } from './a';

/** The public legal texts: read and downloaded without a login. The words come from the server and are shown as they are. */
const PAGES = [
  { href: '/constitution', type: 'agent_agreement', title: 'Agent Constitution' },
  { href: '/privacy', type: 'web_privacy', title: 'Privacy Policy' },
];
export function LegalPage({ type }: { type: string }) {
  const page = PAGES.find((p) => p.type === type)!;
  const [d, setD] = useState<Any | null>(null), [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { http.get(`/legal/${type}`).then((r) => setD(r.data)).catch(() => setFailed(true)); }, [type]);
  return (
    <div className="le-ui a-legal">
      <header>
        <Link href="/login" aria-label="Vernyr agent portal">{/* eslint-disable-next-line @next/next/no-img-element */}<img src="/brand/vernyr-icon.svg" alt="Vernyr" width={40} height={40} /></Link>
        <b className="grow">{page.title}{d ? <span className="small muted"> Version {d.version}</span> : null}</b>
        <a className="btn sm primary" href={`${apiUrl}/legal/${type}.pdf`}>Download PDF</a>
        {d?.toc?.length ? <select className="input" aria-label="Contents" value="" onChange={(e) => ref.current?.querySelector('#' + CSS.escape(e.target.value))?.scrollIntoView({ block: 'start' })}>
          <option value="" disabled>Contents</option>{d.toc.map((x: Any) => <option key={x.id} value={x.id}>{x.level === 3 ? '  ' : ''}{x.text}</option>)}</select> : null}
      </header>
      <main>
        {failed ? <div className="err-box">The document could not be loaded. Please try again.</div> : !d ? <div className="empty">Loading...</div> : <div className="legal-md" ref={ref} dangerouslySetInnerHTML={{ __html: d.html }} />}
        <p className="small a-links">{PAGES.filter((p) => p.type !== type).map((p) => <Link key={p.href} href={p.href}>{p.title}</Link>)}<Link href="/login">Agent login</Link></p>
      </main>
    </div>
  );
}
/** Shown under the sign-in forms. */
export const LegalLinks = () => <p className="small a-links">{PAGES.map((p) => <a key={p.href} href={p.href} target="_blank" rel="noopener">{p.title}</a>)}</p>;
