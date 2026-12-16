'use client';

import { useState } from 'react';
import { GET } from '@/le/api';
import { Loaded, useLoad, type Any } from '@/le/a';
import { money } from '@/le/format';

const rate = (r: Any | null) => (r ? (r.kind === 'percent' ? `${r.value}%` : money(r.value, r.currency)) : '-');
const same = (r: Any) => JSON.stringify(r.bachelor) === JSON.stringify(r.master);
export default function Structure() {
  const st = useLoad<Any[]>(() => GET('/commission-structure'), []);
  const [q, setQ] = useState(''), [country, setCountry] = useState('');
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Commission structure</h1><div className="sub">The commission for each university or institution. A percentage is a percentage of the first-year tuition fee that the student paid, after any scholarship or discount. Only the first study year is payable, unless a note says otherwise.</div></div></div>
      <Loaded state={st}>{(all) => {
        const rows = all.filter((r) => (!country || r.country === country) && `${r.university} ${r.country}`.toLowerCase().includes(q.toLowerCase().trim()));
        return (
          <div className="card">
            <div className="filters"><input aria-label="Search" placeholder="Search university" value={q} onChange={(e) => setQ(e.target.value)} />
              <select aria-label="Country" value={country} onChange={(e) => setCountry(e.target.value)}><option value="">All countries</option>{[...new Set(all.map((r) => r.country))].map((c) => <option key={c}>{c}</option>)}</select></div>
            {rows.length ? <table className="t cards"><thead><tr><th>University / Institution</th><th>Country</th><th>Bachelor</th><th>Master</th><th>Notes</th></tr></thead><tbody>
              {rows.map((r) => <tr key={r.id}><td data-label="University"><b>{r.university}</b></td><td data-label="Country">{r.country}</td>
                {same(r) ? <td data-label="Bachelor and Master" colSpan={2}><b>{rate(r.bachelor)}</b> <span className="small muted">Bachelor and Master</span></td>
                  : <><td data-label="Bachelor"><b>{rate(r.bachelor)}</b></td><td data-label="Master"><b>{rate(r.master)}</b></td></>}<td data-label="Notes" className="small" style={{ whiteSpace: 'pre-line' }}>{r.note || '-'}</td></tr>)}
            </tbody></table> : <div className="empty">{all.length ? 'No match' : 'Vernyr has not added the commission structure yet.'}</div>}
          </div>
        );
      }}</Loaded>
    </>
  );
}
