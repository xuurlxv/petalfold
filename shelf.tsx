import React, { useState } from 'react';
import { Status, STATUS_LABEL, Title, emptyQuery } from '../core/model';
import { dayKey, filterTitles, recommend, stats } from '../core/logic';
import * as store from '../data/store';
import { Button, Card, Chip, Empty, Field, Grid, Heading, Link, Row, Skeleton, inputCls, searchAll, titleHref, useAsync, useStore } from './kit';
import { inProgress } from './catalog';

function Shelf({ titles, empty, dates }: { titles: Title[]; empty: string; dates: Record<string, string> }) {
  const { data } = useStore();
  const [text, setText] = useState('');
  const [sort, setSort] = useState('read');
  const by: Record<string, (t: Title) => string> = {
    read: t => data.progress[t.key]?.updatedAt ?? '', updated: t => t.updatedAt ?? '', added: t => dates[t.key] ?? data.library[t.key]?.addedAt ?? '',
  };
  let out = filterTitles(titles, { ...emptyQuery(), text });
  out = [...out].sort((a, b) => (sort === 'title' ? a.title.localeCompare(b.title) : by[sort](b).localeCompare(by[sort](a))));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <input aria-label="Search library" className={`${inputCls} min-w-40 flex-1`} placeholder="Search these titles" value={text} onChange={e => setText(e.target.value)} />
        <select aria-label="Sort library" className={inputCls} value={sort} onChange={e => setSort(e.target.value)}><option value="read">Last read</option><option value="updated">Recently updated</option><option value="added">Date added</option><option value="title">A–Z</option></select>
        <Button onClick={() => store.setPrefs({ view: data.prefs.view === 'grid' ? 'list' : 'grid' })}>{data.prefs.view === 'grid' ? 'List view' : 'Grid view'}</Button>
        <Field label="Cover size"><input type="range" min={110} max={240} value={data.prefs.coverSize} onChange={e => store.setPrefs({ coverSize: Number(e.target.value) })} /></Field>
      </div>
      {out.length ? <Grid titles={out} list={data.prefs.view === 'list'} /> : <Empty title="Nothing here yet">{text ? 'No matches.' : empty}</Empty>}
    </div>
  );
}
const entries = () => Object.values(store.getState().data.library).filter(e => !e.deleted && store.getState().data.titles[e.key]);

export function Library() {
  const { data } = useStore();
  const [status, setStatus] = useState<Status | ''>('');
  const list = entries().filter(e => (status ? e.status === status : e.inLibrary || e.status));
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl">My Library</h1>
      <div className="flex flex-wrap gap-2"><Chip on={!status} onClick={() => setStatus('')}>All</Chip>{(Object.keys(STATUS_LABEL) as Status[]).map(s => <Chip key={s} on={status === s} onClick={() => setStatus(s)}>{STATUS_LABEL[s]} ({entries().filter(e => e.status === s).length})</Chip>)}</div>
      <Shelf titles={list.map(e => data.titles[e.key])} dates={{}} empty="Add titles from their pages." />
    </div>
  );
}
export function Favorites() {
  const { data } = useStore();
  return <div className="space-y-4"><h1 className="font-display text-2xl">Favorites</h1><Shelf titles={entries().filter(e => e.favorite).map(e => data.titles[e.key])} dates={{}} empty="Tap ♡ on any title." /></div>;
}
export function Lists() {
  const { data } = useStore();
  const [name, setName] = useState('');
  const lists = Object.values(data.lists).filter(l => !l.deleted);
  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl">Reading Lists</h1>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (name.trim()) { store.createList(name.trim()); setName(''); } }}>
        <input aria-label="New list name" className={`${inputCls} flex-1`} placeholder="New list name" value={name} onChange={e => setName(e.target.value)} /><Button kind="primary" type="submit">Create list</Button>
      </form>
      {!lists.length && <Empty title="No lists yet">Make one above, then add titles from their pages.</Empty>}
      {lists.map(l => {
        const keys = Object.entries(l.items).filter(([k, i]) => !i.deleted && data.titles[k]).map(([k]) => k);
        return (
          <Card key={l.id}>
            <Heading aside={<div className="flex gap-2"><Button onClick={() => { const n = prompt('Rename list', l.name); if (n?.trim()) store.renameList(l.id, n.trim()); }}>Rename</Button><Button onClick={() => confirm(`Delete “${l.name}”?`) && store.deleteList(l.id)}>Delete</Button></div>}>{l.name} ({keys.length})</Heading>
            <div className="cover-grid">{keys.map(k => <div key={k}><Grid titles={[data.titles[k]]} list /><button className="text-xs text-accent underline" onClick={() => store.toggleListItem(l.id, data.titles[k])}>Remove</button></div>)}</div>
          </Card>);
      })}
    </div>
  );
}
export function Continue() {
  const { data } = useStore();
  const list = inProgress(data);
  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl">Continue Reading</h1>
      {!list.length && <Empty title="No open stories">Start a chapter and your place is kept here.</Empty>}
      {list.map(p => (
        <Card key={p.key} className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0"><Link to={titleHref(p.key)} className="font-display">{data.titles[p.key].title}</Link>
            <p className="text-xs text-muted">Chapter {p.chapterNumber} · page {p.page + 1} of {p.totalPages} · {new Date(p.updatedAt).toLocaleString()}</p>
            <progress className="mt-1 h-1.5 w-48" max={p.totalPages} value={p.page + 1} /></div>
          <Link to={`/read/${encodeURIComponent(p.key)}?s=${encodeURIComponent(p.sourceId)}&c=${encodeURIComponent(p.chapterId)}`} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white">Resume</Link>
        </Card>
      ))}
    </div>
  );
}
export function HistoryPage() {
  const { data } = useStore();
  const reads = Object.values(data.reads).filter(r => !r.deleted && data.titles[r.key]).sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="space-y-3">
      <Heading aside={reads.length > 0 && <Button onClick={() => confirm('Clear reading history and saved positions? Total reading time is kept.') && store.clearHistory()}>Clear history</Button>}>History</Heading>
      {!data.prefs.recordHistory && <p className="text-sm text-muted">History recording is paused (Settings → Privacy).</p>}
      {!reads.length && <Empty title="No finished chapters yet">A chapter is listed once you reach its end.</Empty>}
      <ul className="divide-y divide-line">{reads.slice(0, 300).map(r => <li key={r.id} className="py-2 text-sm"><Link to={titleHref(r.key)} className="font-semibold">{data.titles[r.key].title}</Link> — chapter {r.chapterNumber}<span className="block text-xs text-muted">{new Date(r.at).toLocaleString()} · {r.sourceId}</span></li>)}</ul>
    </div>
  );
}
export function Recommendations() {
  const { data, ready } = useStore();
  const pool = useAsync(async () => {
    const [a, b] = await Promise.all([searchAll({ ...emptyQuery(), sort: 'popular' }), searchAll({ ...emptyQuery(), sort: 'added' })]);
    return [...new Map([...a.titles, ...b.titles].map(t => [t.key, t])).values()];
  }, [ready]);
  if (pool.loading) return <Skeleton />;
  const all = pool.data ?? [];
  const only = (keep: (k: string) => boolean) => ({ ...data, titles: Object.fromEntries(Object.entries(data.titles).filter(([k]) => keep(k))) });
  const section = (heading: string, recs: ReturnType<typeof recommend>) => <Row heading={heading} titles={recs.map(r => r.title)} notes={Object.fromEntries(recs.map(r => [r.title.key, r.reason]))} />;
  const forYou = recommend(data, all);
  const fav = recommend(only(k => !!data.library[k]?.favorite), all);
  const year = new Date().getFullYear();
  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl">Recommendations</h1>
      {!forYou.length ? <Empty title="Not enough to go on yet">Favorite, rate or finish a few titles. Suggestions use only your own activity on this account.</Empty> : <>
        {section('Recommended for you', forYou)}{section('Similar to your favorites', fav)}
        {section('Trending in your genres', forYou.filter(r => r.title.follows).sort((a, b) => b.title.follows! - a.title.follows!))}
        {section('New titles matching your taste', forYou.filter(r => (r.title.year ?? 0) >= year - 1))}
      </>}
    </div>
  );
}
const Bars = ({ rows }: { rows: readonly (readonly [string, number])[] }) => {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return rows.length ? <div className="space-y-1">{rows.map(([label, n]) => <div key={label} className="flex items-center gap-2 text-xs"><span className="w-28 shrink-0 truncate">{label}</span><span className="h-2 rounded-full bg-accent" style={{ width: `${(n / max) * 55}%`, minWidth: n ? 6 : 0 }} /><span>{n}</span></div>)}</div> : <p className="text-sm text-muted">No data yet.</p>;
};
export function Statistics() {
  const { data } = useStore();
  const s = stats(data);
  const cells = Array.from({ length: 119 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (118 - i)); const k = dayKey(d); return [k, s.days.get(k) ?? 0] as const; });
  const tiles = [['Chapters read', s.chapters], ['Titles read', s.titles], ['Completed titles', s.completed], ['Currently reading', s.reading], ['Reading time', `${Math.floor(s.seconds / 3600)}h ${Math.round((s.seconds % 3600) / 60)}m`], ['Day streak', s.streak]];
  const goal = (label: string, have: number, key: 'dailyGoal' | 'monthlyGoal') => (
    <div><p className="text-sm">{label}: {have} / {data.prefs[key]} chapters</p><progress className="h-2 w-full" max={data.prefs[key] || 1} value={have} />
      <input aria-label={`${label} goal`} type="number" min={1} className={`${inputCls} mt-1 w-24`} value={data.prefs[key]} onChange={e => store.setPrefs({ [key]: Math.max(1, Number(e.target.value)) })} /></div>
  );
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl">Statistics</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{tiles.map(([l, v]) => <Card key={l}><p className="text-xs text-muted">{l}</p><p className="font-display text-2xl" data-stat={l}>{v}</p></Card>)}</div>
      <Card><Heading>Reading calendar (17 weeks)</Heading><div className="grid w-max max-w-full grid-flow-col grid-rows-7 gap-1 overflow-x-auto">{cells.map(([k, n]) => <span key={k} title={`${k}: ${n} chapters`} className="h-3 w-3 rounded-sm bg-accent" style={{ opacity: n ? Math.min(1, 0.35 + n / 8) : 0.1 }} />)}</div></Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card><Heading>This week</Heading><Bars rows={s.week.map(([k, n]) => [k.slice(5), n])} /></Card>
        <Card className="space-y-4"><Heading>Goals</Heading>{goal('Today', s.today, 'dailyGoal')}{goal('This month', s.month, 'monthlyGoal')}</Card>
        <Card><Heading>Monthly</Heading><Bars rows={[...s.months].sort().slice(-12)} /></Card>
        <Card><Heading>Yearly</Heading><Bars rows={[...s.years].sort()} /></Card>
        <Card><Heading>Most-read genres</Heading><Bars rows={s.topGenres} /></Card>
        <Card><Heading>Most-read tags</Heading><Bars rows={s.topTags} /></Card>
        <Card><Heading>Favorite authors</Heading><Bars rows={s.topAuthors} /></Card>
        <Card><Heading>Most-read titles</Heading><Bars rows={s.topTitles.map(([k, n]) => [data.titles[k]?.title ?? k, n])} /></Card>
      </div>
      <Card><Heading>Achievements</Heading><div className="flex flex-wrap gap-2">{s.achievements.map(([l, ok]) => <span key={l} className={`rounded-full border border-line px-3 py-1 text-xs ${ok ? 'bg-accent text-white' : 'text-muted'}`}>{ok ? '✿ ' : ''}{l}</span>)}</div></Card>
    </div>
  );
}
