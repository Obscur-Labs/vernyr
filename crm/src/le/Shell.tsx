'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { loginPath } from '@/lib/api';
import { notFound, usePathname, useRouter } from 'next/navigation';
import '@/styles/le-fonts.css';
import '@/styles/le-ui.css';
import '@/styles/le-course.css';
import '@/styles/le-app.css';
import { useAuthStore } from '@/stores/authStore';
import { Icon } from './Icon';
import { M, useMeta } from './meta';
import { UiHost } from './ui';
import { isInstalled } from './install';
import { initials } from './format';
import { Bell, GlobalSearch } from './TopBar';
import { BackButton, BarTitle, useBackClose, usePhone, useTrail } from './phone';

/** The client's CRM shell (legacy/public/js/main.js renderShell): white glass top bar, ink sidebar, grouped menu. */

type NavItem = { key: string; href: string; label: string; icon: string; show: () => boolean };
// Only screens already ported to the client's design are listed; the rest join as they land (PORTING.md).
const NAV: NavItem[] = [
  { key: 'dashboard', href: '/dashboard', label: 'Dashboard', icon: 'dash', show: () => true },
  { key: 'leads', href: '/leads', label: 'Leads', icon: 'leads', show: () => M.can('leads') },
  { key: 'tasks', href: '/tasks', label: 'Tasks', icon: 'tasks', show: () => true },
  { key: 'students', href: '/students', label: 'Students', icon: 'students', show: () => true },
  { key: 'agents', href: '/agents', label: 'Agents', icon: 'user', show: () => true },
  { key: 'applications', href: '/applications', label: 'Applications & Visa', icon: 'apps', show: () => M.can('applications') },
  { key: 'documents', href: '/documents', label: 'Documents to verify', icon: 'docs', show: () => M.can('documents') },
  { key: 'verifications', href: '/verification-requests', label: 'Verification requests', icon: 'docs', show: () => M.can('documents') },
  { key: 'requests', href: '/requests', label: 'Student Requests', icon: 'apps', show: () => M.can('applications') },
  { key: 'chat', href: '/chat', label: 'Student chat', icon: 'mail', show: () => true },
  { key: 'appointments', href: '/appointments', label: 'Appointments', icon: 'calendar', show: () => true },
  { key: 'walkin', href: '/walkin-qr', label: 'Walk-in QR', icon: 'plus', show: () => true },
  { key: 'counsellors', href: '/counsellors', label: 'Counsellors', icon: 'leads', show: () => M.admin() || M.manager() },
  { key: 'promotions', href: '/promotions', label: 'Promotions & wallet', icon: 'gift', show: () => M.admin() },
  { key: 'uniupdates', href: '/university-updates', label: 'University updates', icon: 'reports', show: () => M.can('applications') },
  { key: 'unimsgs', href: '/university-messages', label: 'University messages', icon: 'mail', show: () => M.can('applications') },
  { key: 'courses', href: '/courses', label: 'Course search', icon: 'search', show: () => true },
  { key: 'catalogue', href: '/catalogue', label: 'Add / upload courses', icon: 'reports', show: () => M.admin() },
  { key: 'reports', href: '/admin/reports', label: 'Reports', icon: 'reports', show: () => M.admin() || M.manager() },
  { key: 'admin', href: '/admin/users', label: 'Admin Settings', icon: 'admin', show: () => M.admin() },
  { key: 'install', href: '/install', label: 'Install app', icon: 'download', show: () => !isInstalled() },
];
// the counsellor's day first: my work, then students, then universities
const GROUPS: [string, string[]][] = [
  ['My work', ['dashboard', 'tasks', 'appointments', 'chat', 'requests', 'verifications', 'documents', 'walkin']],
  ['Students', ['leads', 'students', 'agents', 'counsellors', 'applications', 'courses', 'promotions']],
  ['Universities', ['uniupdates', 'unimsgs', 'catalogue']],
  ['More', ['install']],
];

// the phone's bottom bar: the first four of these the person may open, then Menu
const TABS: [string, string][] = [['dashboard', 'Home'], ['leads', 'Leads'], ['students', 'Students'], ['chat', 'Chat'], ['tasks', 'Tasks']];
const parentOf = (p: string) => { const s = p.split('/').filter(Boolean); return s.length > 1 ? '/' + s[0] : '/dashboard'; };

/** `standalone` is the Admin console at /console: same session and top bar, no CRM menu. On a phone its page draws the bottom bar. */
export function Shell({ children, standalone = false }: { children: React.ReactNode; standalone?: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const { me, meta, load, clear } = useMeta();
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const [navOpen, setNavOpen] = useState(false);
  const phone = usePhone();
  useTrail();
  useBackClose(navOpen, () => setNavOpen(false));
  const [menuOpen, setMenuOpen] = useState(false);
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!localStorage.getItem('crm_token')) { router.replace(loginPath()); return; }
    // the free API host sleeps when idle: the first call after a while can take up to a minute, so retry twice
    if (!meta) {
      setFailed('');
      load().catch((e) => {
        if (attempt < 2) setTimeout(() => setAttempt((n) => n + 1), 4000);
        else setFailed((e as Error).message || 'Network error');
      });
    }
  }, [meta, load, router, attempt]);
  useEffect(() => { setNavOpen(false); setMenuOpen(false); }, [path]);
  useEffect(() => {
    const onScroll = () => document.querySelector('.le-ui')?.classList.toggle('scrolled', window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const logout = () => { clearAuth(); clear(); router.push(loginPath()); };

  if (!me || !meta) {
    return (
      <div className="le-ui"><div className="boot">
        {failed ? (
          <div style={{ textAlign: 'center' }}>
            <p>Could not load the CRM: {failed}</p>
            <button className="btn primary" onClick={() => setAttempt((n) => n + 1)}>Try again</button>{' '}
            <button className="btn" onClick={logout}>Log in again</button>
          </div>
        ) : <>{/* eslint-disable-next-line @next/next/no-img-element */}<img className="phone-only" src="/brand/vernyr-icon.svg" alt="" width={84} height={84} />{standalone ? 'Loading...' : 'Loading Vernyr CRM...'}</>}
      </div></div>
    );
  }
  // an ordinary counsellor has nothing there, so the page does not exist for them
  if (standalone && me.role === 'counsellor' && !me.finance && !me.signing_authority && !me.discount_approver) notFound();
  const active = path.startsWith('/admin/reports') ? 'reports' : path.startsWith('/admin/catalogue') || path === '/catalogue' ? 'catalogue' : path.startsWith('/admin') ? 'admin' : NAV.find((n) => path === n.href || path.startsWith(n.href + '/'))?.key;

  const tabs = TABS.flatMap(([k, label]) => { const n = NAV.find((x) => x.key === k); return n?.show() ? [{ ...n, label }] : []; }).slice(0, 4);
  const sub = phone && (standalone ? !/^\/console(\/home)?$/.test(path) : !tabs.some((n) => n.href === path));

  return (
    <div className={`le-ui in-app${phone ? ' app-mode' : ''}`}>
      <div className={`shell${navOpen ? ' nav-open' : ''}`} style={standalone ? { gridTemplateColumns: 'minmax(0, 1fr)' } : undefined}>
        <header className="topbar">
          {standalone ? null : <button className="icon-btn burger" aria-label="Menu" onClick={() => setNavOpen(!navOpen)}><Icon name="menu" /></button>}
          {sub ? <><BackButton parent={parentOf(path)} /><BarTitle /></> : <Link className="logo" href={standalone ? '/console' : '/dashboard'} aria-label={standalone ? 'Console home' : undefined}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mark" src="/brand/vernyr-icon.svg" alt="" width={34} height={34} />
            <span className="txt">Vernyr <b>{standalone ? 'Console' : 'CRM'}</b></span>
          </Link>}
          {sub || standalone ? null : <GlobalSearch />}
          <div className="top-actions">
            {!standalone && M.can('leads', 'add') ? <Link className="btn accent" href="/leads?new=1"><Icon name="plus" /><span>Add Lead</span></Link> : null}
            {standalone ? null : <Bell />}
            {phone && !standalone ? null : <div className="usermenu">
              <button onClick={(e) => { e.stopPropagation(); setMenuOpen(!menuOpen); }}>
                <span className="avatar">{(me as { photo_url?: string }).photo_url ? <img src={(me as { photo_url?: string }).photo_url} alt="" /> : initials(me.name)}</span><span className="uname">{me.name}</span>
              </button>
              {menuOpen ? (
                <div className="menu pop" onMouseLeave={() => setMenuOpen(false)}>
                  <div style={{ padding: '8px 10px' }} className="small"><b>{me.name}</b><br /><span className="muted">{me.username ?? me.email ?? ''}</span></div>
                  {standalone ? <Link href="/dashboard">Open CRM</Link> : <>
                    <Link href="/profile">My Profile</Link>
                    <Link href="/profile?pw=1">Change password</Link>
                    <Link href="/notifications">All notifications</Link>
                    <Link href="/install" className="install-link">Install app</Link>
                  </>}
                  <button onClick={logout}>Logout</button>
                </div>
              ) : null}
            </div>}
          </div>
        </header>
        {standalone ? null : <nav className="side" onClick={() => setNavOpen(false)}>
          {GROUPS.map(([g, keys]) => {
            const items = keys.map((k) => NAV.find((n) => n.key === k)).filter((n): n is NavItem => !!n && n.show());
            return items.length ? (
              <div key={g}>
                <div className="side-group">{g}</div>
                {items.map((n) => <Link key={n.key} href={n.href} className={active === n.key ? 'on' : ''}><Icon name={n.icon} /><span>{n.label}</span></Link>)}
              </div>
            ) : null;
          })}
          {M.admin() || M.manager() ? <><div className="sep" />{NAV.filter((n) => ['reports', 'admin'].includes(n.key) && n.show()).map((n) => <Link key={n.key} href={n.href} className={active === n.key ? 'on' : ''}><Icon name={n.icon} /><span>{n.label}</span></Link>)}</> : null}
          {phone ? <div><div className="side-group">{me.name}</div>
            <Link href="/profile"><Icon name="user" /><span>My Profile</span></Link><Link href="/notifications"><Icon name="bell" /><span>All notifications</span></Link><button onClick={logout}>Logout</button></div> : null}
          <div className="sep" />
          <div className="small muted" style={{ padding: '4px 12px' }}>{me.role_name}<br />Times shown in IST</div>
        </nav>}
        <main className={`main${sub ? ' sub-page' : ''}`}>{children}</main>
        {phone && !standalone ? <nav className="app-tabs" onContextMenu={(e) => e.preventDefault()}>
          {tabs.map((n) => <Link key={n.key} href={n.href} className={active === n.key && !navOpen ? 'on' : ''} onClick={() => setNavOpen(false)}><Icon name={n.icon} /><span>{n.label}</span></Link>)}
          <button className={navOpen || !tabs.some((n) => n.key === active) ? 'on' : ''} aria-expanded={navOpen} onClick={() => setNavOpen(!navOpen)}><Icon name="menu" /><span>Menu</span></button>
        </nav> : null}
      </div>
      <UiHost />
    </div>
  );
}
