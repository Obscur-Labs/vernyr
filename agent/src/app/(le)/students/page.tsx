'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GET, POST } from '@/le/api';
import { Loaded, may, useLoad, useMe, type Any } from '@/le/a';
import { fmtDate, qs } from '@/le/format';
import { formModal, type Field } from '@/le/form';
import { showError, toast } from '@/le/ui';

export default function Students() {
  const router = useRouter(), params = useSearchParams(), canAdd = may(useMe((s) => s.me), 'students');
  const [q, setQ] = useState(''), [sent, setSent] = useState('');
  useEffect(() => { const t = setTimeout(() => setSent(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const st = useLoad<Any[]>(() => GET(`/students${qs({ q: sent })}`), [sent]);
  const add = useCallback(async () => {
    let l: Any;
    try { l = await GET('/lists'); } catch (e) { showError(e); return; }
    const fields: Field[] = [
      { k: 'first_name', label: 'First name', req: true, col: 3, maxlength: 80, help: 'As in the passport' }, { k: 'last_name', label: 'Last name', req: true, col: 3, maxlength: 80, show: (v) => !v.no_surname },
      { k: 'no_surname', label: 'The passport has no last name', type: 'checkbox', col: 6 },
      { k: 'email', label: 'Email of the student', type: 'email', req: true, col: 3 }, { k: 'phone', label: 'Mobile number', type: 'phone', req: true, col: 3 },
      { k: 'city', label: 'City', col: 3 }, { k: 'country_id', label: 'Country to study in', type: 'select', opts: l.countries, col: 3 },
      { k: 'level', label: 'Level', type: 'select', opts: l.levels, col: 3 }, { k: 'intake_id', label: 'Intake', type: 'select', opts: l.intakes, col: 3 }, { k: 'course', label: 'Course of interest', col: 6, maxlength: 150 },
      { k: 'consent', label: 'The student knows about this and has given me consent to share these details with Vernyr. If the student is under 18, a parent or lawful guardian has given consent too. I keep the proof.', type: 'checkbox', col: 6 },
    ];
    const r = await formModal<{ id: string }>({ title: 'Add student', fields, values: { country_code: '+91' }, saveLabel: 'Add student', save: (v) => POST('/students', v) });
    if (r) { toast('Student added. Now upload the documents.', 'ok'); router.push(`/students/${r.id}?tab=documents`); }
  }, [router]);
  const asked = params.get('new'), opened = useRef(false);
  useEffect(() => {
    if (!asked) { opened.current = false; return; }
    if (opened.current) return;
    opened.current = true; router.replace('/students'); if (canAdd) add();
  }, [asked, add, router, canAdd]);
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Students</h1><div className="sub">Only the students of your agency.</div></div>{canAdd ? <button className="btn primary" onClick={add}>Add student</button> : null}</div>
      <div className="card">
        <div className="filters"><input aria-label="Search" placeholder="Name, email, phone or ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Loaded state={st}>{(rows) => (rows.length ? (
          <table className="t cards"><thead><tr><th>Student</th><th>Contact</th><th>Wants</th><th>Documents</th><th>Applications</th><th>Status</th><th>Added</th></tr></thead><tbody>
            {rows.map((s) => (
              <tr key={s.id} className="click" onClick={() => router.push(`/students/${s.id}`)}>
                <td data-label="Student"><Link href={`/students/${s.id}`} onClick={(e) => e.stopPropagation()}><b>{s.name}</b></Link><div className="small muted">{s.code}</div></td><td data-label="Contact">{s.phone}<div className="small muted">{s.email}</div></td>
                <td data-label="Wants">{[s.level, s.countries].filter(Boolean).join(', ') || '-'}</td><td data-label="Documents">{s.documents}{s.rejected_documents ? <> <span className="badge red">{s.rejected_documents} not accepted</span></> : null}</td>
                <td data-label="Applications">{s.applications}</td><td data-label="Status"><span className="badge">{s.status}</span></td><td data-label="Added">{fmtDate(s.created_at)}</td></tr>
            ))}</tbody></table>
        ) : <div className="empty">{sent ? 'No match' : 'No students yet. Add your first student.'}</div>)}</Loaded>
      </div>
    </>
  );
}
