'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GET, SEND } from '@/le/api';
import { Icon } from '@/le/Icon';
import { openFile, refreshMe, type Any } from '@/le/a';
import { ago, fmtDate, fmtTime, initials } from '@/le/format';
import { usePhone } from '@/le/phone';
import { showError } from '@/le/ui';

/** repeat while the tab is visible */
function usePoll(load: () => Promise<unknown>, ms: number) {
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, ms); return () => clearInterval(t); }, [load, ms]);
}

/** The chat about one student (or the general one), with the counsellor. Each message can name one application by its App ID. */
function Thread({ id, app, back, sent }: { id: string; app: string; back?: () => void; sent: () => void }) {
  const [d, setD] = useState<Any | null>(null), [error, setError] = useState(''), [txt, setTxt] = useState(''), [about, setAbout] = useState(app), [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), last = useRef('');
  const load = useCallback(() => GET(`/chat/${id}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)), [id]);
  usePoll(load, 8000);
  const newest = d?.messages.at(-1)?.id ?? '';
  useEffect(() => {
    if (!d || newest === last.current) return;
    last.current = newest;
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
    refreshMe(); sent(); // opening a thread marks it as read
  }, [d, newest]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <div className="chat-wrap"><div className="empty">{error || 'Loading...'}</div></div>;
  const s = d.student, apps: Any[] = d.apps, picked = apps.find((a) => a.id === about);
  const choices = apps.filter((a) => a.open || a.id === about);
  const send = async () => {
    if (busy || (!txt.trim() && !files.length)) return;
    const fd = new FormData(); fd.append('body', txt); if (s) fd.append('student_id', s.id); if (picked) fd.append('app_id', picked.id); files.forEach((f) => fd.append('files', f));
    setBusy(true);
    try { await SEND('post', '/chat', fd); setTxt(''); setFiles([]); await load(); } catch (e) { showError(e); } finally { setBusy(false); }
  };
  const tag = (code: string) => {
    const a = apps.find((x) => x.code === code), text = <>App ID <b>{code}</b>{a ? ` · ${a.university}` : ''}</>;
    return a?.application_id ? <Link className="card-ctx" href={`/applications/${a.application_id}`}>{text}</Link> : <span className="card-ctx">{text}</span>;
  };
  return (
    <div className="chat-wrap">
      <div className="chat-hd">{back ? <button className="icon-btn" aria-label="All chats" onClick={back}>←</button> : null}<span className="avatar">{s ? initials(s.name) : 'V'}</span>
        <div className="grow" style={{ minWidth: 0 }}>{s ? <Link href={`/students/${s.id}`}><b>{s.name}</b></Link> : <b>General</b>}<div className="small muted">{[s?.code, `Counsellor: ${d.counsellor ?? 'Vernyr'}`].filter(Boolean).join(' · ')}</div></div></div>
      <div className="chat-body" ref={box}>
        {d.messages.length ? d.messages.map((m: Any, i: number) => {
          const day = fmtDate(m.sent_at);
          return (
            <Fragment key={m.id}>
              {i === 0 || fmtDate(d.messages[i - 1].sent_at) !== day ? <div className="sep">{day}</div> : null}
              <div className={`msg${m.mine ? ' me' : ''}`}>
                {m.mine ? null : <div className="who">{m.sender_name}</div>}
                {m.app_code ? tag(m.app_code) : null}
                {m.body ? <div className="txt">{m.body}</div> : null}
                {m.attachments.map((x: Any) => <div key={x.id}><a href="#" onClick={(e) => { e.preventDefault(); openFile(`/chat/files/${x.id}`); }}>📎 {x.name}</a></div>)}
                <div className="meta">{fmtTime(m.sent_at)}{m.mine ? <span className={`ticks${m.read_at ? ' read' : ''}`}>{m.read_at ? '✓✓' : '✓'}</span> : null}</div>
              </div>
            </Fragment>
          );
        }) : <div className="empty">{s ? `No messages about ${s.name} yet. Write to your counsellor here.` : 'Questions that are not about one student go here.'}</div>}
      </div>
      {choices.length ? (
        <div className="chat-ctx a-apps" role="group" aria-label="Which application is this message about?"><span className="small">About:</span>
          <button className={`a-chip${picked ? '' : ' on'}`} aria-pressed={!picked} onClick={() => setAbout('')}>The student</button>
          {choices.map((a) => <button key={a.id} className={`a-chip${a.id === about ? ' on' : ''}`} aria-pressed={a.id === about} title={a.course} onClick={() => setAbout(a.id)}><b>{a.code}</b> {a.university}</button>)}</div>
      ) : null}
      {files.length ? <div className="chat-ctx"><span className="small grow">📎 {files.map((f) => f.name).join(', ')}</span><button className="btn xs" onClick={() => setFiles([])}>Remove</button></div> : null}
      <div className="chat-in">
        <label className="icon-btn" title="Attach files" style={{ cursor: 'pointer', display: 'grid', placeItems: 'center' }}><Icon name="attach" /><input type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.docx" onChange={(e) => { setFiles([...(e.target.files ?? [])].slice(0, 5)); e.target.value = ''; }} /></label>
        <textarea rows={1} maxLength={2000} aria-label="Message" placeholder={picked ? `Message about ${picked.code}` : 'Write a message'} value={txt} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 899) { e.preventDefault(); send(); } }} />
        <button className="btn primary" disabled={busy || (!txt.trim() && !files.length)} onClick={send}>Send</button>
      </div>
    </div>
  );
}

export default function Chat() {
  const router = useRouter(), params = useSearchParams(), phone = usePhone();
  const [d, setD] = useState<Any | null>(null), [q, setQ] = useState('');
  const load = useCallback(() => GET('/chat').then(setD).catch(() => {}), []);
  usePoll(load, 20000);
  const key = (t: Any) => t.student_id ?? 'general';
  const open = params.get('student') ?? '';
  // a computer opens the newest chat at once, a phone shows the list first
  useEffect(() => {
    if (d?.threads.length && !open && !phone) router.replace(`/chat?student=${key([...d.threads].sort((a: Any, b: Any) => String(b.last_at ?? '').localeCompare(String(a.last_at ?? '')))[0])}`);
  }, [d, open, phone, router]);
  if (!d) return <div className="empty">Loading...</div>;
  const list = d.threads.filter((t: Any) => `${t.name} ${t.code ?? ''}`.toLowerCase().includes(q.toLowerCase().trim()));
  return (
    <div className="a-chat">
      {phone && open ? null : <div className="card a-threads">
        <div className="a-find"><input className="input" type="search" aria-label="Search" placeholder="Student name or ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {list.map((t: Any) => (
          <Link key={key(t)} replace={!phone} href={`/chat?student=${key(t)}`} className={`a-thread${open === key(t) ? ' on' : ''}`}>
            <span className="avatar">{t.student_id ? initials(t.name) : 'V'}</span>
            <span className="grow"><span className="top"><b>{t.name}</b>{t.last_at ? <span className="small muted">{ago(t.last_at)}</span> : null}</span>
              <span className="last small muted">{t.last ? `${t.last_mine ? 'You: ' : ''}${t.last}` : t.student_id ? t.code : 'Questions without a student'}</span></span>
            {t.unread ? <span className="badge red">{t.unread}</span> : null}
          </Link>
        ))}
        {list.length ? null : <div className="empty">No student found</div>}
      </div>}
      {open ? <Thread key={open} id={open} app={params.get('app') ?? ''} back={phone ? () => router.replace('/chat') : undefined} sent={load} /> : null}
    </div>
  );
}
