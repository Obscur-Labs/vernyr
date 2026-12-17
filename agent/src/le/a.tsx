'use client';

import { useEffect, useState } from 'react';
import { create } from 'zustand';
import http, { TOKEN_KEY } from '@/lib/api';
import { GET } from './api';
import { showError } from './ui';

/** Agent portal state and small helpers. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Any = Record<string, any>;
export interface AMe {
  id: string; code: string; name: string; company: string; email: string; signed: boolean; signed_at: string | null; country_code: string; phone: string;
  details: { company: string; registration: string; address: string; email: string; phone: string; signatory: string; designation: string; code: string } | null;
  /** set when a newer version waits for the signature */
  new_version: { version: string; constitution_version: string; by: string } | null;
  /** one of the agent's own staff: sees only what the agent allowed, and never commission, bank or agreement */
  staff?: boolean; rights?: string[];
  counsellor: { name: string } | null; bank: boolean; unread_chat: number; invoices_due: number; unread_news: number; idle_min: number;
}
/** May this person use it? The agent may do everything; staff what the agent ticked. The server checks it again. */
export const may = (me: AMe | null, ...rights: string[]) => !me?.staff || rights.some((r) => me.rights?.includes(r));
export const STAFF_RIGHTS: [string, string][] = [['students', 'Students: add and edit'], ['documents', 'Documents: upload and delete'], ['applications', 'Courses and applications: apply and follow'], ['chat', 'Chat about students'], ['invoices', 'Invoices: see and pay']];
interface State { me: AMe | null; loaded: boolean; load: () => Promise<void> }
export const useMe = create<State>((set) => ({
  me: null, loaded: false,
  load: async () => { try { set({ me: await GET<AMe>('/me'), loaded: true }); } catch { set({ loaded: true }); } },
}));
export const refreshMe = () => useMe.getState().load();
export const signIn = (token: string) => { localStorage.setItem(TOKEN_KEY, token); useMe.setState({ me: null, loaded: false }); };
export function logout() { localStorage.removeItem(TOKEN_KEY); useMe.setState({ me: null, loaded: false }); window.location.href = '/login'; }

/** load data for a screen; `reload()` fetches again (after an action) */
export function useLoad<T = Any>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then((d) => { if (live) { setData(d); setError(null); } }).catch((e) => { if (live) setError({ status: e?.status ?? 0, message: e?.message ?? 'Something went wrong' }); });
    return () => { live = false; };
  }, [...deps, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, reload: () => setN((x) => x + 1) };
}
export function Loaded<T>({ state, children }: { state: { data: T | null; error: { status: number; message: string } | null }; children: (d: T) => React.ReactNode }) {
  if (state.error && !state.data) return <div className="card"><div className="bd"><h2>{state.error.status === 404 ? 'Not found' : 'Something went wrong'}</h2>
    <p className="muted">{state.error.status === 404 ? 'This page does not exist or is not available to you.' : state.error.message}</p></div></div>;
  return state.data ? <>{children(state.data)}</> : <div className="empty">Loading...</div>;
}

/** Opens a file the API serves. The tab opens at the click, so the browser does not block it. */
export async function openFile(url: string) {
  const w = window.open('', '_blank');
  try {
    const href = URL.createObjectURL((await http.get('/agent' + url, { responseType: 'blob' })).data as Blob);
    if (w) w.location.href = href; else window.location.href = href;
    setTimeout(() => URL.revokeObjectURL(href), 120_000);
  } catch (e) {
    w?.close();
    let text = 'The file could not be opened';
    try { text = JSON.parse(await ((e as { response?: { data?: Blob } }).response?.data as Blob).text()).error ?? text; } catch { /* not JSON */ }
    showError(new Error(text));
  }
}
export const DOC_COL: Record<string, string> = { Uploaded: 'orange', Verified: 'green', Rejected: 'red', Pending: 'grey' };
export const REQ_COL: Record<string, string> = { 'Requested by student': 'blue', 'In review': 'purple', 'Info needed': 'orange', Declined: 'red' };
export const COM_COL: Record<string, string> = { Pending: 'orange', Approved: 'blue', Paid: 'green' };
export const Kv = ({ k, children, full }: { k: string; children: React.ReactNode; full?: boolean }) => <div className={full ? 'full' : undefined}><div className="k">{k}</div><div className="v">{children || '-'}</div></div>;
export const DETAIL_FIELDS = [
  { k: 'company_name', label: 'Company name', req: true, col: 6, maxlength: 150 }, { k: 'phone', label: 'Mobile number', type: 'phone' as const, req: true, col: 6 },
  { k: 'registration_no', label: 'Company registration number / GSTIN', req: true, col: 6, maxlength: 80 }, { k: 'address', label: 'Address', type: 'textarea' as const, rows: 2, req: true, col: 6, maxlength: 400 },
  { k: 'signatory_name', label: 'Authorised person (full name)', req: true, col: 6, maxlength: 100 },
  { k: 'designation', label: 'Designation', req: true, col: 6, maxlength: 80, placeholder: 'Example: Director, Partner or Proprietor' },
];
