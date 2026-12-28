'use client';

import { Suspense, use, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { GET } from '@/le/api';
import { qs } from '@/le/format';
import { Icon } from '@/le/Icon';
import { usePhone } from '@/le/phone';
import { Modal, openOverlay } from '@/le/ui';
import { Approvals, Assignment, Branches, CatalogueQuality, Ctx, Duplicates, Home, LinkCard, Loading, Roles, Staff, Transfer, Universities, canFor, type Any, type Q } from '@/le/console';
import { LoginSecurity } from '@/le/security';
import { Announcements, Channels, SendEmail, Checklists, Company, ConsoleAudit, ConsoleReports, ConsoleSettings, ConsoleTemplates, EmailLog, Fees, Health, Reconciliation, Storage } from '@/le/console2';

type Can = (m: string, a?: string) => boolean;
const MENU: [string, [string, string, (c: Can, me: Any) => boolean][]][] = [
  ['Home', [['home', 'Admin home', (c, me) => me.super_admin || c('reports')]]],
  ['People', [['roles', 'Roles and role builder', (c) => c('roles')], ['staff', 'Staff users', (c) => c('users')], ['branches', 'Branches and teams', (c) => c('users')], ['assignment', 'Assignment rules', (c) => c('assignment')],
    ['transfer', 'Bulk transfer', (c) => c('assignment', 'edit')], ['duplicates', 'Duplicates and merge', (c) => c('duplicates')]]],
  ['Partners', [['universities', 'Universities', (c) => c('universities')]]],
  ['Courses', [['catalogue', 'Course catalogue', (c) => c('catalogue')], ['approvals', 'Approvals centre', () => true]]],
  ['Money', [['reconciliation', 'Reconciliation', (c) => c('reconciliation')], ['fees', 'Service fees and payments', (c) => c('fees')]]],
  ['Communication', [['templates', 'Email templates', (c) => c('templates')], ['email-log', 'Email log and delivery', (c) => c('templates')], ['channels', 'SMS and WhatsApp', (c) => c('channels')], ['announcements', 'Announcements', (c) => c('announcements')], ['send-email', 'Send email', (_c, me) => me.role === 'admin']]],
  ['Documents and data', [['checklists', 'Checklist templates', (c) => c('checklists')], ['storage', 'Storage', (c) => c('checklists')], ['masters', 'Masters', (c) => c('checklists')]]],
  ['Insights', [['reports', 'Reports', (c) => c('reports') || c('reconciliation')], ['audit', 'Audit log', (c) => c('audit')]]],
  ['Privacy and security', [['security', 'Login security', (_c, me) => me.super_admin], ['privacy', 'Privacy centre', (c) => c('privacy')], ['health', 'Backups and system health', (c) => c('security') || c('settings')]]],
  ['Settings', [['settings', 'System settings', (c) => c('settings')], ['company', 'Company profile', (c) => c('company')]]],
];
const SECTIONS: Record<string, () => React.ReactNode> = {
  home: () => <Home />, roles: () => <Roles />, staff: () => <Staff />, branches: () => <Branches />, assignment: () => <Assignment />, transfer: () => <Transfer />, duplicates: () => <Duplicates />,
  universities: () => <Universities />, catalogue: () => <CatalogueQuality />, approvals: () => <Approvals />, reconciliation: () => <Reconciliation />, fees: () => <Fees />,
  templates: () => <ConsoleTemplates />, 'email-log': () => <EmailLog />, channels: () => <Channels />, announcements: () => <Announcements />, 'send-email': () => <SendEmail />, checklists: () => <Checklists />, storage: () => <Storage />,
  masters: () => <LinkCard title="Masters" text="Countries, intakes, stages, document types, lead sources and other masters. Values are never hard-deleted." href="/admin/masters" />,
  reports: () => <ConsoleReports />, audit: () => <ConsoleAudit />,
  privacy: () => <LinkCard title="Privacy centre" text="Deletion and data export requests, consent register, breach register and legal texts (versions)." href="/admin/privacy" />,
  security: () => <LoginSecurity />, health: () => <Health />, settings: () => <ConsoleSettings />, company: () => <Company />,
};

type Items = (readonly [string, [string, string, unknown][]])[];
const Links = ({ items, section, onPick }: { items: Items; section: string; onPick?: () => void }) => items.map(([g, l]) => (
  <div key={g}><div className="cg">{g}</div>{l.map(([k, label]) => <Link key={k} href={`/console/${k}`} className={k === section ? 'on' : ''} aria-current={k === section ? 'page' : undefined} onClick={onPick}>{label}</Link>)}</div>));

/** The menu is longer than the screen, so it opens at the section in use. */
function SideMenu({ items, section }: { items: Items; section: string }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current, on = el?.querySelector<HTMLElement>('.on');
    if (el && on) el.scrollTop = on.offsetTop - el.clientHeight / 2;
  }, [section]);
  return <nav className="cmenu" ref={nav}><Links items={items} section={section} /></nav>;
}

// the phone's bottom bar: the first four of these the person may open, then Menu
const TABS: [string, string, string][] = [['home', 'Home', 'dash'], ['approvals', 'Approvals', 'tasks'], ['security', 'Logins', 'admin'], ['staff', 'Staff', 'leads'], ['fees', 'Payments', 'pay'], ['email-log', 'Emails', 'mail']];
function PhoneBar({ items, section }: { items: Items; section: string }) {
  const tabs = TABS.filter(([k]) => items.some(([, l]) => l.some((x) => x[0] === k))).slice(0, 4);
  const menu = () => openOverlay((close) => <Modal title="Admin console" close={close}><nav className="csheet"><Links items={items} section={section} onPick={close} /></nav></Modal>);
  // in the shell, not in the page: a block of the page is animated, and that would hold a fixed bar
  return createPortal(
    <nav className="app-tabs" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, 1fr)` }} onContextMenu={(e) => e.preventDefault()}>
      {tabs.map(([k, label, icon]) => <Link key={k} href={`/console/${k}`} className={k === section ? 'on' : ''}><Icon name={icon} /><span>{label}</span></Link>)}
      <button className={tabs.some(([k]) => k === section) ? '' : 'on'} aria-haspopup="dialog" onClick={menu}><Icon name="menu" /><span>Menu</span></button>
    </nav>, document.querySelector('.le-ui .shell')!);
}

// The client's Admin console (legacy/public/js/pages/console.js, console2.js)
function Console({ section: want }: { section: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const phone = usePhone();
  const q: Q = useMemo(() => Object.fromEntries(sp.entries()), [sp]);
  const [me, setMe] = useState<Any | null>(null);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => { GET('/console/me').then(setMe).catch(setErr); }, []);
  const can = useMemo(() => canFor(me), [me]);
  const go = useMemo(() => (section: string, query: Q = {}) => router.push(`/console/${section}${qs(query)}`), [router]);
  if (!me) return <Loading err={err} />;
  const items = MENU.map(([g, list]) => [g, list.filter((x) => x[2](can, me))] as const).filter(([, l]) => l.length);
  const section = items.some(([, l]) => l.some((x) => x[0] === want)) ? want : items[0]?.[1][0]?.[0] || 'home';
  const title = items.flatMap(([, l]) => l).find((x) => x[0] === section)?.[1];
  return (
    <Ctx.Provider value={{ me, can, q, go }}>
      <div className="page-head"><h1>{(phone && title) || 'Admin console'}</h1><span className="grow" />{me.super_admin ? <span className="badge purple">Super Admin</span> : null}</div>
      <div className="console">
        {phone ? <PhoneBar items={items} section={section} /> : <SideMenu items={items} section={section} />}
        <div className="cbody" key={section}>{(SECTIONS[section] ?? SECTIONS.home)()}</div>
      </div>
    </Ctx.Provider>
  );
}
export default function Page({ params }: { params: Promise<{ section?: string[] }> }) {
  const { section = [] } = use(params);
  return <Suspense><Console section={section[0] || 'home'} /></Suspense>;
}
