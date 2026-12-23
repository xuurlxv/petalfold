import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Chapter, Query, Title, emptyQuery, STATUS_LABEL } from '../core/model';
import { dedupe, filterTitles, isHidden } from '../core/logic';
import { allConnectors, connectorFor, isEnabled } from '../connectors';
import * as store from '../data/store';
import { getDownloads, subscribeDownloads } from '../data/downloads';

export const useStore = () => useSyncExternalStore(store.subscribe, store.getState, store.getState);
export const useDownloads = () => useSyncExternalStore(subscribeDownloads, getDownloads, getDownloads);

export function navigate(to: string) { history.pushState(null, '', to); window.dispatchEvent(new PopStateEvent('popstate')); window.scrollTo(0, 0); }
export function usePath() {
  const [path, set] = useState(() => location.pathname + location.search);
  useEffect(() => {
    const f = () => set(location.pathname + location.search);
    window.addEventListener('popstate', f);
    return () => window.removeEventListener('popstate', f);
  }, []);
  return path;
}
export function Link({ to, children, ...rest }: any) {
  return <a href={to} {...rest} onClick={e => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(to); rest.onClick?.(); }}>{children}</a>;
}
export const titleHref = (key: string) => `/title/${encodeURIComponent(key)}`;

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [s, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    set(p => ({ data: p.data, loading: true }));
    fn().then(data => live && set({ data, loading: false }), e => live && set({ error: e.message, loading: false }));
    return () => { live = false; };
  }, [...deps, n]);
  return { ...s, reload: useCallback(() => setN(x => x + 1), []) };
}

/** Search every enabled source. One failing source never hides the others. */
export async function searchAll(q: Query) {
  const prefs = store.getState().data.prefs;
  const sources = allConnectors(prefs).filter(c => c.search && isEnabled(c, prefs) && (!q.source || c.id === q.source));
  const results = await Promise.allSettled(sources.map(c => c.search!(q, prefs)));
  const errors: string[] = [];
  const found = results.flatMap((r, i) => {
    if (r.status === 'fulfilled') return sources[i].id === 'mangadex' || !q.text ? r.value : filterTitles(r.value, { ...emptyQuery(), text: q.text });
    errors.push(`${sources[i].name}: ${r.reason.message}`);
    return [];
  });
  const merged = dedupe(found).map(store.canonical).filter(t => !isHidden(t, prefs));
  const lib = store.getState().data.library;
  // keep the source's own "latest chapter" order; its metadata dates mean something else
  const keepOrder = q.sort === 'updated' && merged.some(t => !t.sample);
  return { titles: filterTitles(merged, { ...q, text: '', source: '', sort: keepOrder ? 'relevance' : q.sort }, k => lib[k]?.rating), errors };
}

export const Button = ({ kind = 'soft', className = '', ...p }: any) => (
  <button type="button" {...p} className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition disabled:opacity-40 ${
    kind === 'primary' ? 'bg-accent text-white shadow-soft hover:brightness-110' : kind === 'ghost' ? 'hover:bg-blush' : 'border border-line bg-card hover:border-accent'} ${className}`} />
);
export const Chip = ({ on, off, ...p }: any) => (
  <button type="button" {...p} aria-pressed={!!on || !!off} className={`rounded-full border px-3 py-1 text-xs font-semibold ${on ? 'border-accent bg-accent text-white' : off ? 'border-line bg-blush line-through' : 'border-line bg-card hover:border-accent'}`} />
);
export const Field = ({ label, children }: any) => (
  <label className="flex flex-col gap-1 text-xs font-semibold text-muted">{label}{children}</label>
);
export const inputCls = 'min-h-10 rounded-xl border border-line bg-card px-3 py-2 text-sm text-ink';
export const Card = ({ className = '', ...p }: any) => <div {...p} className={`rounded-3xl border border-line bg-card p-5 shadow-soft ${className}`} />;
export const Empty = ({ title, children }: any) => (
  <div className="rounded-3xl border border-dashed border-line p-8 text-center"><p className="font-display text-lg">{title}</p><div className="mt-2 text-sm text-muted">{children}</div></div>
);
export const Alert = ({ children }: any) => <div role="alert" className="rounded-2xl border border-accent/40 bg-blush px-4 py-3 text-sm">{children}</div>;
export const Skeleton = ({ n = 6 }: { n?: number }) => (
  <div aria-label="Loading" className="cover-grid">{Array.from({ length: n }, (_, i) => <div key={i} className="aspect-[2/3] animate-pulse rounded-2xl bg-blush" />)}</div>
);
export const Heading = ({ children, aside }: any) => (
  <div className="mb-3 flex flex-wrap items-end justify-between gap-2"><h2 className="font-display text-xl">{children}</h2>{aside}</div>
);

export function Cover({ title, className = '' }: { title: Title; className?: string }) {
  const { data } = useStore();
  const [failed, setFailed] = useState(false);
  const blur = data.prefs.blurRatings.includes(title.contentRating);
  return (
    <div className={`relative aspect-[2/3] overflow-hidden rounded-2xl bg-blush shadow-soft ${className}`}>
      {title.cover && !failed
        ? <img src={title.cover} alt={`Cover of ${title.title}`} loading="lazy" onError={() => setFailed(true)} className={`h-full w-full object-cover ${blur ? 'scale-110 blur-xl' : ''}`} />
        : <div className="grid h-full place-items-center p-3 text-center font-display text-sm">{title.title}</div>}
      {title.sample && <span className="absolute left-2 top-2 rounded-full bg-card px-2 py-0.5 text-[10px] font-bold">SAMPLE</span>}
      {blur && <span className="absolute bottom-2 left-2 rounded-full bg-card px-2 py-0.5 text-[10px] font-bold">{title.contentRating === 'unknown' ? 'Unrated' : title.contentRating}</span>}
    </div>
  );
}
export function TitleCard({ title, note, list }: { title: Title; note?: string; list?: boolean }) {
  const { data } = useStore();
  const e = data.library[title.key];
  const meta = [title.status, title.score && `★ ${title.score}`, title.chapterCount && `${title.chapterCount} ch.`].filter(Boolean).join(' · ');
  return (
    <Link to={titleHref(title.key)} onClick={() => store.remember(title)} className={`group min-w-0 ${list ? 'flex gap-3 rounded-2xl border border-line bg-card p-2' : 'block'}`}>
      <Cover title={title} className={list ? 'w-16 shrink-0' : 'transition group-hover:-translate-y-1'} />
      <div className="min-w-0 pt-2">
        <h3 className="line-clamp-2 font-display text-sm leading-snug">{e?.favorite && '♥ '}{title.title}</h3>
        <p className="truncate text-xs text-muted">{title.genres.slice(0, 3).join(', ')}</p>
        <p className="truncate text-xs text-muted">{meta}</p>
        {e?.status && <p className="text-xs font-semibold text-accent">{STATUS_LABEL[e.status]}</p>}
        {note && <p className="line-clamp-2 text-xs text-accent">{note}</p>}
      </div>
    </Link>
  );
}
export function Grid({ titles, notes, list }: { titles: Title[]; notes?: Record<string, string>; list?: boolean }) {
  return <div className={list ? 'grid gap-2 lg:grid-cols-2' : 'cover-grid'}>{titles.map(t => <TitleCard key={t.key} title={t} note={notes?.[t.key]} list={list} />)}</div>;
}
export function Row({ heading, titles, notes, empty, more }: { heading: string; titles: Title[]; notes?: Record<string, string>; empty?: string; more?: string }) {
  if (!titles.length && !empty) return null;
  return (
    <section>
      <Heading aside={more && <Link to={more} className="text-sm font-semibold text-accent">See all</Link>}>{heading}</Heading>
      {titles.length ? <div className="flex snap-x gap-4 overflow-x-auto pb-3">{titles.map(t => <div key={t.key} className="w-36 shrink-0 snap-start sm:w-40"><TitleCard title={t} note={notes?.[t.key]} /></div>)}</div>
        : <p className="text-sm text-muted">{empty}</p>}
    </section>
  );
}
export const external = (url: string, sourceName: string) => {
  if (/^https:\/\//i.test(url) && confirm(`You are leaving Petalfold to read on ${sourceName}. Petalfold cannot track your page there.`)) window.open(url, '_blank', 'noopener,noreferrer');
};
export const readerHref = (key: string, c: Chapter) => `/read/${encodeURIComponent(key)}?s=${encodeURIComponent(c.sourceId)}&c=${encodeURIComponent(c.id)}`;
export function openChapter(key: string, c: Chapter) {
  if (c.externalUrl) external(c.externalUrl, connectorFor(c.sourceId, store.getState().data.prefs)?.name ?? 'the source');
  else navigate(readerHref(key, c));
}
