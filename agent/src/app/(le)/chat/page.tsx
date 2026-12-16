'use client';

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { GET, SEND } from '@/le/api';
import { Icon } from '@/le/Icon';
import { openFile, refreshMe, type Any } from '@/le/a';
import { fmtDate, fmtTime, initials } from '@/le/format';
import { showError } from '@/le/ui';

/** One chat with the counsellor; a message can be about one student. */
export default function Chat() {
  const about = useSearchParams().get('student') ?? '';
  const [d, setD] = useState<Any | null>(null), [txt, setTxt] = useState(''), [student, setStudent] = useState(about), [files, setFiles] = useState<File[]>([]), [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), last = useRef('');
  const load = useCallback(() => GET('/chat').then(setD).catch(() => {}), []);
  useEffect(() => {
    load().then(refreshMe);
    const t = setInterval(() => { if (!document.hidden) load(); }, 8000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => { const id = d?.messages.at(-1)?.id ?? ''; if (box.current && id !== last.current) { last.current = id; box.current.scrollTop = box.current.scrollHeight; } }, [d]);
  const send = async () => {
    if (!txt.trim() && !files.length) return;
    const fd = new FormData(); fd.append('body', txt); if (student) fd.append('student_id', student); files.forEach((f) => fd.append('files', f));
    setBusy(true);
    try { await SEND('post', '/chat', fd); setTxt(''); setFiles([]); await load(); } catch (e) { showError(e); } finally { setBusy(false); }
  };
  if (!d) return <div className="empty">Loading...</div>;
  return (
    <div className="chat-wrap">
      <div className="chat-hd"><span className="avatar">{initials(d.counsellor ?? 'V')}</span><div className="grow"><b>{d.counsellor ?? 'Vernyr'}</b><div className="small muted">Your counsellor</div></div></div>
      <div className="chat-body" ref={box}>
        {d.messages.length ? d.messages.map((m: Any, i: number) => {
          const day = fmtDate(m.sent_at);
          return (
            <Fragment key={m.id}>
              {i === 0 || fmtDate(d.messages[i - 1].sent_at) !== day ? <div className="sep">{day}</div> : null}
              <div className={`msg${m.mine ? ' me' : ''}`}>
                {m.mine ? null : <div className="who">{m.sender_name}</div>}
                {m.student ? <Link className="card-ctx" href={`/students/${m.student_id}`}>About: {m.student}</Link> : null}
                {m.body ? <div className="txt">{m.body}</div> : null}
                {m.attachments.map((x: Any) => <div key={x.id}><a href="#" onClick={(e) => { e.preventDefault(); openFile(`/chat/files/${x.id}`); }}>📎 {x.name}</a></div>)}
                <div className="meta">{fmtTime(m.sent_at)}{m.mine ? <span className={`ticks${m.read_at ? ' read' : ''}`}>{m.read_at ? '✓✓' : '✓'}</span> : null}</div>
              </div>
            </Fragment>
          );
        }) : <div className="empty">No messages yet. Write to your counsellor here.</div>}
      </div>
      <div className="chat-ctx"><label htmlFor="cs" className="small">About</label><select id="cs" className="input" style={{ maxWidth: 260, height: 36 }} value={student} onChange={(e) => setStudent(e.target.value)}><option value="">No student (general)</option>{d.students.map((s: Any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {files.length ? <><span className="small grow">📎 {files.map((f) => f.name).join(', ')}</span><button className="btn xs" onClick={() => setFiles([])}>Remove</button></> : null}</div>
      <div className="chat-in">
        <label className="icon-btn" title="Attach files" style={{ cursor: 'pointer', display: 'grid', placeItems: 'center' }}><Icon name="attach" /><input type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.docx" onChange={(e) => { setFiles([...(e.target.files ?? [])].slice(0, 5)); e.target.value = ''; }} /></label>
        <textarea rows={1} maxLength={2000} aria-label="Message" placeholder="Write a message" value={txt} onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 899) { e.preventDefault(); send(); } }} />
        <button className="btn primary" disabled={busy || (!txt.trim() && !files.length)} onClick={send}>Send</button>
      </div>
    </div>
  );
}
