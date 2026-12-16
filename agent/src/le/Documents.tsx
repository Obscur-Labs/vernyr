'use client';

import { useState } from 'react';
import { DEL, GET, SEND } from './api';
import { DOC_COL, Loaded, openFile, useLoad, type Any } from './a';
import { fmtDate } from './format';
import { Modal, confirmBox, openOverlay, showError, toast } from './ui';

function Upload({ o, close, done }: { o: { student: string; types: Any[]; type?: string; name?: string; help?: string; maxMb: number }; close: () => void; done: () => void }) {
  const [type, setType] = useState(o.type ?? ''), [title, setTitle] = useState(''), [note, setNote] = useState(''), [files, setFiles] = useState<File[]>([]), [drag, setDrag] = useState(false), [busy, setBusy] = useState(false);
  const others = o.types.find((t) => t.id === type)?.name === 'Others';
  const add = (list: FileList | null) => {
    const next = [...files];
    for (const f of [...(list ?? [])]) {
      if (/\.heic$/i.test(f.name)) toast('iPhone HEIC photos cannot be read. Please use JPG, PNG or PDF.', 'err');
      else if (f.size > o.maxMb * 1048576) toast(`${f.name} is larger than ${o.maxMb} MB`, 'err');
      else next.push(f);
    }
    setFiles(next.slice(0, 20));
  };
  const go = async () => {
    if (!type) { toast('Choose the document type', 'err'); return; }
    if (others && !title.trim()) { toast('Please give a title', 'err'); return; }
    if (!files.length) { toast('Choose a file', 'err'); return; }
    const fd = new FormData();
    fd.append('document_type_id', type);
    if (others) fd.append('title', title.trim());
    if (note.trim()) fd.append('note', note.trim());
    files.forEach((f) => fd.append('files', f));
    setBusy(true);
    try { const r = await SEND('post', `/students/${o.student}/documents`, fd); toast(r.message, 'ok'); done(); close(); } catch (e) { showError(e); setBusy(false); }
  };
  return (
    <Modal title={o.name ? `Upload: ${o.name}` : 'Upload a document'} close={close} foot={<><button className="btn" onClick={close}>Cancel</button><button className="btn primary" disabled={busy} onClick={go}>{busy ? 'Uploading...' : 'Upload'}</button></>}>
      {o.help ? <p className="small muted">{o.help}</p> : null}
      {o.type ? null : <div className="f"><label htmlFor="dt">Document type<span className="req">*</span></label><select id="dt" value={type} onChange={(e) => setType(e.target.value)}><option value="">Select...</option>{o.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>}
      {others ? <div className="f" style={{ marginTop: 10 }}><label htmlFor="tt">Title<span className="req">*</span></label><input id="tt" type="text" maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} /></div> : null}
      <div className={`dropzone${drag ? ' drag' : ''}`} style={{ marginTop: 10 }} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}>
        Drop files here, or <label className="btn sm" style={{ margin: 6 }}>Choose files<input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} /></label>
        <label className="btn sm">Take photo<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} /></label>
        <div className="small">PDF, JPG or PNG, maximum {o.maxMb} MB each</div></div>
      {files.length > 1 ? <div className="info-box small" style={{ marginTop: 10 }}>These files are merged into one PDF in this order.</div> : null}
      <ul className="list-plain">{files.map((f, i) => <li key={i + f.name}><span className="grow">{f.name} <span className="small muted">{(f.size / 1048576).toFixed(1)} MB</span></span><button className="btn xs" aria-label="Remove" onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button></li>)}</ul>
      <div className="f" style={{ marginTop: 10 }}><label htmlFor="nt">Note for the counsellor (optional)</label><input id="nt" type="text" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
    </Modal>
  );
}

export function Documents({ student, changed }: { student: string; changed?: () => void }) {
  const st = useLoad(() => GET(`/students/${student}/documents`), [student]);
  const reload = () => { st.reload(); changed?.(); };
  const view = async (d: Any) => { await openFile(`/students/${student}/documents/${d.id}/file`); if (d.is_new) st.reload(); };
  const remove = async (d: Any) => {
    if (!(await confirmBox(`Remove ${d.name}?`, { danger: true, ok: 'Remove' }))) return;
    try { await DEL(`/students/${student}/documents/${d.id}`); reload(); } catch (e) { showError(e); }
  };
  return <Loaded state={st}>{(x) => {
    const upload = (i?: Any) => openOverlay((close) => <Upload o={{ student, types: x.upload_types, type: i?.type_id, name: i?.name, help: i?.help, maxMb: x.max_mb }} close={close} done={reload} />);
    const buttons = (d: Any, up: boolean) => (
      <>
        {d.file_name ? <button className="btn sm" onClick={() => view(d)}>Open</button> : null}
        {d.can_remove ? <button className="btn sm" onClick={() => remove(d)}>Remove</button> : null}
        {up && d.status !== 'Verified' ? <button className={`btn sm${d.status === 'Rejected' ? ' primary' : ''}`} onClick={() => upload({ type_id: d.type_id, name: d.name })}>New version</button> : null}
      </>
    );
    const info = (d: Any) => <><div className="small muted">{d.uploaded_by ? `Uploaded by ${d.uploaded_by} on ${fmtDate(d.uploaded_at)}` : ''}</div>{d.reason ? <div className="small" style={{ color: 'var(--error-ink)' }}>{d.reason}</div> : null}</>;
    const need = x.checklist.filter((i: Any) => i.required), done = need.filter((i: Any) => i.doc && i.doc.status !== 'Rejected').length;
    return (
      <div className="a-stack">
        {x.shared.length ? (
          <div className="card"><div className="hd"><h2>From Vernyr and the university</h2></div><div className="bd flush">
            {x.shared.map((d: Any) => <div key={d.id} className="d-row"><div className="grow"><b>{d.name}</b> {d.is_new ? <span className="badge blue">New</span> : null}<div className="small muted">{fmtDate(d.uploaded_at)}</div></div>{buttons(d, false)}</div>)}</div></div>
        ) : null}
        <div className="card">
          <div className="hd"><h2 className="grow">Documents of the student</h2><span className="small muted">{done} of {need.length} required uploaded</span><button className="btn sm" onClick={() => upload()}>Upload another document</button></div>
          <div className="bd flush">
            {x.checklist.map((i: Any) => (
              <div key={i.type_id} className="d-row">
                <div className="grow"><b>{i.name}</b> {i.required ? null : <span className="small muted">(optional)</span>}{i.doc ? info(i.doc) : i.help ? <div className="small muted">{i.help}</div> : null}</div>
                <span className={`badge ${DOC_COL[i.doc?.status ?? 'Pending']}`}>{i.doc?.status_label ?? 'Not uploaded'}</span>
                {i.doc ? buttons(i.doc, true) : <button className="btn sm primary" onClick={() => upload(i)}>Upload</button>}
              </div>
            ))}
            {x.others.map((d: Any) => <div key={d.id} className="d-row"><div className="grow"><b>{d.name}</b>{info(d)}</div><span className={`badge ${DOC_COL[d.status]}`}>{d.status_label}</span>{buttons(d, x.upload_types.some((t: Any) => t.id === d.type_id && t.name === d.name))}</div>)}
            {!x.checklist.length && !x.others.length ? <div className="empty">No documents yet</div> : null}
          </div>
        </div>
      </div>
    );
  }}</Loaded>;
}
