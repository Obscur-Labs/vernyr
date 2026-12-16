'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';

/** What makes the app feel native on a phone. Nothing here acts on a desktop; the styles are in styles/le-app.css. */

const QUERY = '(max-width: 899px)';
export const isPhone = () => typeof window !== 'undefined' && window.matchMedia(QUERY).matches;
const watch = (f: () => void) => { const m = window.matchMedia(QUERY); m.addEventListener('change', f); return () => m.removeEventListener('change', f); };
export const usePhone = () => useSyncExternalStore(watch, isPhone, () => false);

/** The phone's back button or gesture closes what is open instead of leaving the page (browsers with CloseWatcher). */
export function useBackClose(open: unknown, close: () => void) {
  const fn = useRef(close);
  useEffect(() => { fn.current = close; });
  useEffect(() => {
    const W = (window as unknown as { CloseWatcher?: new () => { onclose: (() => void) | null; destroy: () => void } }).CloseWatcher;
    if (!open || !W || !isPhone()) return;
    const w = new W();
    w.onclose = () => fn.current();
    return () => w.destroy();
  }, [open]);
}

/** Keeps the open tab in sight when a row of tabs is wider than the screen. Goes on the row as its ref. */
export function useTabInView(tab: string) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current, on = el?.querySelector('.on');
    if (!el || !on) return;
    const a = on.getBoundingClientRect(), b = el.getBoundingClientRect();
    el.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
  }, [tab]);
  return row;
}

// pages opened in this visit: Back steps through them, and goes to the parent when there are none
const trail: string[] = [];
export const resetTrail = () => { trail.length = 0; };
export function useTrail() {
  const path = usePathname();
  useEffect(() => {
    if (trail.at(-1) === path) return;
    if (trail.at(-2) === path) trail.pop(); else trail.push(path);
  }, [path]);
}
export function BackButton({ parent }: { parent: string }) {
  const router = useRouter();
  return (
    <button className="icon-btn bar-back" aria-label="Back" onClick={() => { if (trail.length > 1) router.back(); else router.replace(parent); }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
    </button>
  );
}

/** The page's own heading moves into the top bar once it has scrolled under it. */
export function BarTitle() {
  const path = usePathname();
  const [title, setTitle] = useState('');
  useEffect(() => {
    const read = () => {
      const h = document.querySelector('.p-main h1, .main h1') ?? document.querySelector('.p-main h2, .main h2');
      const bar = document.querySelector('.p-top, .topbar');
      if (!h || !bar || h.getBoundingClientRect().bottom > bar.getBoundingClientRect().bottom) { setTitle(''); return; }
      const own = [...h.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      setTitle(own || h.textContent || '');
    };
    window.scrollTo(0, 0);
    read();
    document.addEventListener('scroll', read, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', read, { capture: true });
  }, [path]);
  return <span className={`bar-title${title ? ' on' : ''}`} aria-hidden="true">{title}</span>;
}
