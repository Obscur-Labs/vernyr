'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import '@/styles/le-fonts.css';
import '@/styles/le-ui.css';
import '@/styles/le-course.css';
import '@/styles/le-app.css';
import '@/styles/le-agent.css';
import { TOKEN_KEY } from '@/lib/api';
import { GET, POST } from './api';
import { Icon } from './Icon';
import { UiHost, toast } from './ui';
import { ago, fmtDate, initials } from './format';
import { logout, may, refreshMe, useMe, type AMe, type Any } from './a';
import { BackButton, BarTitle, useBackClose, usePhone, useTrail } from './phone';
import { Gate } from './Gate';

const NAV: [href: string, label: string, icon: string][] = [
  ['/dashboard', 'Dashboard', 'dash'], ['/students', 'Students', 'students'], ['/courses', 'Courses', 'search'], ['/applications', 'Applications', 'apps'],
  ['/commission', 'Commission', 'gift'], ['/commission-structure', 'Commission structure', 'reports'], ['/invoices', 'Invoices', 'pay'], ['/chat', 'Chat with counsellor', 'chat'], ['/account', 'Account', 'user'],
];
const TABS: [string, string, string][] = [['/dashboard', 'Home', 'dash'], ['/students', 'Students', 'students'], ['/applications', 'Applications', 'apps'], ['/chat', 'Chat', 'chat']];
/** What a staff member of the agent needs to open a page; `null` = never (only the agent). */
const NEEDS: Record<string, string[] | null> = { '/students': ['students', 'documents', 'applications', 'chat'], '/courses': ['applications'], '/applications': ['applications'], '/apply': ['applications'], '/chat': ['chat'], '/invoices': ['invoices'], '/commission': null, '/commission-structure': null };
const open = (me: AMe, path: string) => { const need = NEEDS['/' + path.split('/')[1]]; return need === undefined || !me.staff || (!!need && may(me, ...need)); };
const Count = ({ n }: { n?: number }) => (n ? <span className="badge-count">{n > 99 ? '99+' : n}</span> : null);

function Bell({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false); const [rows, setRows] = useState<Any[] | null>(null);
  useEffect(() => { if (open) GET<Any[]>('/notifications').then(setRows).catch(() => setRows([])); }, [open]);
  useEffect(() => { const off = () => setOpen(false); document.addEventListener('click', off); return () => document.removeEventListener('click', off); }, []);
  return (
    <div className="usermenu" onClick={(e) => e.stopPropagation()}>
      <button className="icon-btn" aria-label="Notifications" onClick={() => setOpen(!open)} style={{ position: 'relative' }}><Icon name="bell" /><Count n={unread} /></button>
      {open ? (
        <div className="notif-panel">
          <div className="nh"><b className="grow">Notifications</b>
            <button className="btn xs" onClick={() => { POST('/notifications/read').then(refreshMe).catch(() => {}); setOpen(false); }}>Mark all read</button>
            <Link className="btn xs" href="/notifications" onClick={() => setOpen(false)}>View all</Link></div>
          <div className="list">
            {!rows ? <div className="empty">Loading...</div> : rows.length ? rows.slice(0, 20).map((n) => (
              <Link key={n.id} className={`notif ${n.read ? '' : 'unread'}`} href={n.link || '/notifications'} onClick={() => { setOpen(false); POST('/notifications/read', { id: n.id }).then(refreshMe).catch(() => {}); }}>
                {n.title}<div className="when">{ago(n.at)}</div></Link>
            )) : <div className="empty">No notifications</div>}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const { me, loaded, load } = useMe();
  const [navOpen, setNavOpen] = useState(false), [menu, setMenu] = useState(false), [signing, setSigning] = useState(false);
  const phone = usePhone();
  const used = useRef(Date.now());
  useTrail();
  useBackClose(navOpen, () => setNavOpen(false));

  useEffect(() => {
    if (!localStorage.getItem(TOKEN_KEY)) { sessionStorage.setItem('lea:after', window.location.pathname + window.location.search); router.replace('/login'); return; }
    load();
  }, [load, router]);
  useEffect(() => { setNavOpen(false); setMenu(false); }, [path]);
  useEffect(() => { const off = () => setMenu(false); document.addEventListener('click', off); return () => document.removeEventListener('click', off); }, []);
  // badges, and the logout after a time without use
  const idle = me?.idle_min ?? 60;
  useEffect(() => {
    if (!me) return;
    const act = () => { used.current = Date.now(); };
    document.addEventListener('click', act, { passive: true }); document.addEventListener('keydown', act, { passive: true }); document.addEventListener('scroll', act, { passive: true, capture: true });
    const tick = setInterval(() => {
      if (Date.now() - used.current > idle * 60e3) { toast('You were logged out because of inactivity.', 'err'); logout(); return; }
      if (!document.hidden) load();
    }, 30e3);
    return () => { clearInterval(tick); document.removeEventListener('click', act); document.removeEventListener('keydown', act); document.removeEventListener('scroll', act, { capture: true }); };
  }, [!!me, idle, load]); // eslint-disable-line react-hooks/exhaustive-deps
  const signed = useCallback(() => { setSigning(false); load(); }, [load]);

  if (!me) return <div className="le-ui"><div className="boot">
    {loaded ? <div style={{ textAlign: 'center' }}><p>Could not load the agent portal.</p><button className="btn primary" onClick={() => load()}>Try again</button>{' '}<button className="btn" onClick={logout}>Log in again</button></div>
      : <>{/* eslint-disable-next-line @next/next/no-img-element */}<img className="phone-only" src="/brand/vernyr-icon.svg" alt="" width={84} height={84} />Loading...</>}<UiHost /></div></div>;
  if (!me.signed || signing) return <div className="le-ui"><Gate me={me} onDone={signed} onLater={me.signed ? () => setSigning(false) : undefined} /><UiHost /></div>;

  const on = (href: string) => path === href || path.startsWith(href + '/');
  const sub = phone && !TABS.some(([h]) => h === path);
  const parent = NAV.find(([h]) => path.startsWith(h + '/'))?.[0] ?? (path === '/apply' ? '/courses' : '/dashboard');
  return (
    <div className={`le-ui in-app${phone ? ' app-mode' : ''}`}>
      <div className={`shell${navOpen ? ' nav-open' : ''}${path === '/chat' ? ' full' : ''}`}>
        <header className="topbar">
          <button className="icon-btn burger" aria-label="Menu" onClick={() => setNavOpen(!navOpen)}><Icon name="menu" /></button>
          {sub ? <><BackButton parent={parent} /><BarTitle /></> : <Link className="logo" href="/dashboard">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mark" src="/brand/vernyr-icon.svg" alt="" width={34} height={34} /><span className="txt">Vernyr <b>Agent</b></span></Link>}
          <span className="grow" />
          <div className="top-actions">
            {phone || !may(me, 'students') ? null : <Link className="btn accent" href="/students?new=1"><Icon name="plus" /><span>Add student</span></Link>}
            <Bell unread={me.unread_news} />
            {phone ? null : <div className="usermenu" onClick={(e) => e.stopPropagation()}>
              <button onClick={() => setMenu(!menu)}><span className="avatar">{initials(me.name)}</span><span className="uname">{me.company}</span></button>
              {menu ? <div className="menu pop"><div style={{ padding: '8px 10px' }} className="small"><b>{me.name}</b><br /><span className="muted">{me.email}</span></div>
                <Link href="/account">Account</Link><button onClick={logout}>Logout</button></div> : null}
            </div>}
          </div>
        </header>
        <nav className="side" onClick={() => setNavOpen(false)}>
          {NAV.filter(([h]) => open(me, h)).map(([href, label, icon]) => <Link key={href} href={href} className={on(href) ? 'on' : ''}><Icon name={icon} /><span>{label}</span>{href === '/chat' ? <Count n={me.unread_chat} /> : href === '/invoices' ? <Count n={me.invoices_due} /> : null}</Link>)}
          {phone ? <><div className="sep" /><button onClick={logout}>Logout</button></> : null}
          <div className="sep" />
          <div className="small muted" style={{ padding: '4px 12px' }}>{me.code}<br />{me.counsellor ? `Your counsellor: ${me.counsellor.name}` : ''}</div>
        </nav>
        <main className={`main${sub ? ' sub-page' : ''}`}>
          {me.new_version && path !== '/chat' ? <div className="warn-box row" style={{ marginBottom: 16 }}><span className="grow"><b>New version of your agreement.</b> Please read and sign it by {fmtDate(me.new_version.by)}. You can add new students again after you sign. Your present students are not affected.</span>
            <button className="btn sm primary" onClick={() => setSigning(true)}>Read and sign</button></div> : null}
          {open(me, path) ? <Suspense fallback={<div className="empty">Loading...</div>}>{children}</Suspense> : <div className="card"><div className="bd"><h2>Not available</h2><p className="muted">Your agency has not given you access to this page.</p></div></div>}</main>
        {phone ? <nav className="app-tabs">
          {TABS.filter(([h]) => open(me, h)).map(([href, label, icon]) => <Link key={href} href={href} className={on(href) && !navOpen ? 'on' : ''} onClick={() => setNavOpen(false)} style={{ position: 'relative' }}><Icon name={icon} /><span>{label}</span>{href === '/chat' ? <Count n={me.unread_chat} /> : null}</Link>)}
          <button className={navOpen || !TABS.some(([h]) => on(h)) ? 'on' : ''} aria-expanded={navOpen} onClick={() => setNavOpen(!navOpen)}><Icon name="menu" /><span>Menu</span></button>
        </nav> : null}
      </div>
      <UiHost />
    </div>
  );
}
