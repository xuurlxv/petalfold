import React, { useEffect, useState } from 'react';
import * as store from '../data/store';
import { cleanup, loadDownloads, pump } from '../data/downloads';
import type { Config } from '../data/cloud';
import { Alert, Button, Empty, Link, usePath, useStore } from './kit';
import { Browse, Home, TitlePage } from './catalog';
import { Continue, Favorites, HistoryPage, Library, Lists, Recommendations, Statistics } from './shelf';
import { Downloads, Notifications, Settings, Sources, checkFollowed } from './system';
import { Reader } from './Reader';

const NAV: [string, string, string][] = [
  ['/', 'Home', '⌂'], ['/discover', 'Discover', '✦'], ['/browse', 'Browse All', '▦'], ['/library', 'My Library', '❏'], ['/continue', 'Continue Reading', '▶'],
  ['/favorites', 'Favorites', '♡'], ['/lists', 'Reading Lists', '☰'], ['/history', 'History', '↺'], ['/recommendations', 'Recommendations', '✿'],
  ['/statistics', 'Statistics', '◔'], ['/downloads', 'Downloads', '⇩'], ['/notifications', 'Notifications', '◉'], ['/sources', 'Sources', '⌘'], ['/settings', 'Settings', '⚙'],
];
const Logo = () => <Link to="/" className="flex items-center gap-2"><img src="/icon.svg" alt="" className="h-9 w-9" /><span className="font-display text-xl">Petalfold</span></Link>;

export function App({ config }: { config: Config | null }) {
  const s = useStore();
  const path = usePath();
  const [menu, setMenu] = useState(false);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    void store.init(config).then(loadDownloads).then(() => {
      const hours = store.getState().data.prefs.updateHours;
      const last = Date.parse(localStorage.getItem('pf-checked') ?? '') || 0;
      if (hours && navigator.onLine && Date.now() - last > hours * 3600_000) void checkFollowed();
    });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    const net = () => { setOnline(navigator.onLine); if (navigator.onLine) { void store.syncNow(); void pump(); } };
    const visible = () => { if (!document.hidden) { void store.syncNow(); void cleanup(); } };
    setOnline(navigator.onLine);
    window.addEventListener('online', net); window.addEventListener('offline', net); document.addEventListener('visibilitychange', visible);
    return () => { window.removeEventListener('online', net); window.removeEventListener('offline', net); document.removeEventListener('visibilitychange', visible); };
  }, []);

  const p = s.data.prefs;
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const root = document.documentElement;
      root.dataset.theme = p.theme === 'system' ? (media.matches ? 'dark' : 'light') : p.theme;
      root.style.setProperty('--accent', p.accent);
      root.style.setProperty('--cover', `${p.coverSize}px`);
    };
    apply(); media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [p.theme, p.accent, p.coverSize]);
  useEffect(() => setMenu(false), [path]);

  const [pathname, search = ''] = path.split('?');
  const seg = pathname.split('/').filter(Boolean);
  if (!s.ready) return <p className="p-10 text-center">Opening your shelves…</p>;
  if (seg[0] === 'read') {
    const q = new URLSearchParams(search);
    return <Reader key={path} titleKey={decodeURIComponent(seg[1] ?? '')} sourceId={q.get('s') ?? ''} chapterId={q.get('c') ?? ''} />;
  }
  const route = () => {
    switch (seg[0]) {
      case undefined: return <Home />;
      case 'discover': return <Browse key={path} path={path} discover />;
      case 'browse': return <Browse key={path} path={path} />;
      case 'title': return <TitlePage key={seg[1]} titleKey={decodeURIComponent(seg[1] ?? '')} />;
      case 'library': return <Library />;
      case 'continue': return <Continue />;
      case 'favorites': return <Favorites />;
      case 'lists': return <Lists />;
      case 'history': return <HistoryPage />;
      case 'recommendations': return <Recommendations />;
      case 'statistics': return <Statistics />;
      case 'downloads': return <Downloads />;
      case 'notifications': return <Notifications />;
      case 'sources': return <Sources />;
      case 'settings': return <Settings />;
      default: return <Empty title="Page not found"><Link to="/" className="underline">Go home</Link></Empty>;
    }
  };
  const unread = Object.values(s.data.notes).filter(n => !n.read).length;
  const item = ([to, label, icon]: [string, string, string]) => (
    <Link key={to} to={to} aria-current={pathname === to ? 'page' : undefined} className={`flex items-center gap-3 rounded-2xl px-3 py-2 text-sm font-semibold ${pathname === to ? 'bg-accent text-white' : 'hover:bg-blush'}`}>
      <span aria-hidden className="w-4 text-center">{icon}</span>{label}{to === '/notifications' && unread > 0 && <span className="ml-auto rounded-full bg-card px-2 text-xs text-ink">{unread}</span>}
    </Link>
  );
  return (
    <div className="min-h-screen md:pl-60">
      <aside className="fixed inset-y-0 left-0 hidden w-60 overflow-y-auto border-r border-line bg-card p-4 md:block"><Logo /><nav aria-label="Main" className="mt-4 space-y-0.5">{NAV.map(item)}</nav></aside>
      <header className="flex items-center justify-between border-b border-line p-3 md:hidden"><Logo /><Link to="/notifications" aria-label="Notifications" className="p-2">◉ {unread || ''}</Link></header>
      <main className="mx-auto max-w-6xl space-y-4 p-4 pb-28 md:p-8">
        {!online && <Alert>You are offline. Your library and downloaded chapters are still available.</Alert>}
        {s.storageError && <Alert>{s.storageError}</Alert>}
        {s.sync.state === 'error' && <Alert>Sync problem: {s.sync.error} <button className="font-bold underline" onClick={() => store.syncNow()}>Retry</button></Alert>}
        {s.guestPending && <Alert>Guest data was found on this device. <Button onClick={() => store.migrateGuest()}>Move it into my account</Button></Alert>}
        {route()}
      </main>
      <nav aria-label="Mobile" className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-line bg-card md:hidden">
        {[NAV[0], NAV[1], NAV[3], NAV[4]].map(([to, label, icon]) => <Link key={to} to={to} className={`flex flex-col items-center py-2 text-[11px] font-semibold ${pathname === to ? 'text-accent' : ''}`}><span aria-hidden className="text-lg">{icon}</span>{label.replace('My ', '').replace(' Reading', '')}</Link>)}
        <button aria-expanded={menu} onClick={() => setMenu(!menu)} className="flex flex-col items-center py-2 text-[11px] font-semibold"><span aria-hidden className="text-lg">⋯</span>More</button>
      </nav>
      {menu && <div className="fixed inset-x-0 bottom-16 z-10 grid max-h-[70vh] grid-cols-2 gap-1 overflow-y-auto rounded-t-3xl border border-line bg-card p-3 shadow-soft md:hidden">{NAV.map(item)}</div>}
    </div>
  );
}
