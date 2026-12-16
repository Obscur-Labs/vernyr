'use client';

import Link from 'next/link';
import { GET, POST } from '@/le/api';
import { Loaded, refreshMe, useLoad, type Any } from '@/le/a';
import { fmtDT } from '@/le/format';
import { showError } from '@/le/ui';

export default function Notifications() {
  const st = useLoad<Any[]>(() => GET('/notifications'), []);
  const read = (id?: string) => POST('/notifications/read', { id }).then(() => { refreshMe(); st.reload(); }).catch(showError);
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Notifications</h1></div><button className="btn" onClick={() => read()}>Mark all read</button></div>
      <Loaded state={st}>{(rows) => <div className="card">{rows.length ? rows.map((n) => <Link key={n.id} className={`notif ${n.read ? '' : 'unread'}`} href={n.link || '/notifications'} onClick={() => read(n.id)}>{n.title}<div className="when">{fmtDT(n.at)}</div></Link>) : <div className="empty">No notifications</div>}</div>}</Loaded>
    </>
  );
}
