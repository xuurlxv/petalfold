import React, { useMemo, useState } from 'react';
import { DEMOGRAPHICS, FORMATS, GENRES, PUB_STATUS, Query, RATINGS, Status, STATUS_LABEL, THEMES, Title, emptyQuery, Chapter } from '../core/model';
import { dayKey, mapChapter, recommend, similar, sortChapters } from '../core/logic';
import { allConnectors, connectorFor, isEnabled } from '../connectors';
import * as store from '../data/store';
import { enqueue, findDownload } from '../data/downloads';
import { Alert, Button, Card, Chip, Cover, Empty, Field, Grid, Heading, Link, Row, Skeleton, external, inputCls, navigate, openChapter, readerHref, searchAll, useAsync, useDownloads, useStore } from './kit';

const q = (patch: Partial<Query>): Query => ({ ...emptyQuery(), ...patch });
const browseHref = (patch: Partial<Query>) => `/browse?q=${encodeURIComponent(JSON.stringify(q(patch)))}`;
const sourceKey = (p: ReturnType<typeof store.getState>['data']['prefs']) => JSON.stringify([p.disabledSources, p.customSources, p.hiddenRatings, p.excludedTags, p.language]);

export const inProgress = (d: ReturnType<typeof store.getState>['data']) =>
  Object.values(d.progress).filter(p => !p.deleted && d.titles[p.key]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

export function Home() {
  const { data, ready } = useStore();
  const feeds = useAsync(async () => {
    const [popular, updated, added] = await Promise.all([
      searchAll(q({ formats: ['Manhwa'], sort: 'popular' })), searchAll(q({ formats: ['Manhwa'], sort: 'updated' })), searchAll(q({ formats: ['Manhwa'], sort: 'added' })),
    ]);
    return { popular: popular.titles, updated: updated.titles, added: added.titles, errors: [...new Set([...popular.errors, ...updated.errors])] };
  }, [ready, sourceKey(data.prefs)]);
  const live = feeds.data?.popular.filter(t => !t.sample) ?? [];
  const pool = [...new Map([...(feeds.data?.popular ?? []), ...(feeds.data?.updated ?? []), ...(feeds.data?.added ?? [])].map(t => [t.key, t])).values()];
  const real = (list?: Title[]) => (live.length ? list?.filter(t => !t.sample) : list) ?? [];
  const recs = recommend(data, pool);
  const cont = inProgress(data).slice(0, 12);
  const viewed = Object.entries(data.views).sort((a, b) => b[1].localeCompare(a[1])).map(([k]) => data.titles[k]).filter(Boolean).slice(0, 12);
  const releases = Object.values(data.notes).filter(n => n.kind === 'chapter' && n.key && data.titles[n.key]).sort((a, b) => b.at.localeCompare(a.at));
  const recent = new Date(Date.now() - 7 * 864e5).toISOString();
  const hour = new Date().getHours();
  return (
    <div className="space-y-8">
      <Card className="bg-hero">
        <h1 className="font-display text-3xl">{hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}{data.prefs.name && `, ${data.prefs.name}`}</h1>
        <p className="mt-1 text-sm text-muted">{cont.length ? `You have ${cont.length} stories waiting for you.` : 'Find a story, settle in, and Petalfold will keep your place.'}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button kind="primary" onClick={() => navigate(cont.length ? '/continue' : '/discover')}>{cont.length ? 'Continue reading' : 'Discover stories'}</Button>
          <Button onClick={() => navigate('/library')}>My library</Button>
        </div>
      </Card>
      {feeds.data?.errors.length ? <Alert>Some sources did not respond — {feeds.data.errors.join('; ')}</Alert> : null}
      {!live.length && !feeds.loading && <Alert>No live source returned titles, so you are seeing <b>sample content</b>. Check <Link to="/sources" className="underline">Sources</Link>.</Alert>}
      <Row heading="Continue Reading" titles={cont.map(p => data.titles[p.key])} notes={Object.fromEntries(cont.map(p => [p.key, `Ch. ${p.chapterNumber} · page ${p.page + 1}`]))} />
      {feeds.loading && !feeds.data ? <Skeleton /> : <>
        <Row heading="Recently updated" titles={real(feeds.data?.updated).slice(0, 14)} more={browseHref({ formats: ['Manhwa'], sort: 'updated' })} />
        <Row heading="Trending manhwa" titles={real(pool).filter(t => t.follows && (t.createdAt ?? '') > String(new Date().getFullYear() - 1)).sort((a, b) => b.follows! - a.follows!).slice(0, 14)} />
        <Row heading="Added this week" titles={real(feeds.data?.added).filter(t => (t.createdAt ?? '') > recent)} />
        <Row heading="Recently added" titles={real(feeds.data?.added).slice(0, 14)} />
        <Row heading="Popular with readers" titles={real(feeds.data?.popular).slice(0, 14)} />
        <Row heading="Recommended for you" titles={recs.map(r => r.title)} notes={Object.fromEntries(recs.map(r => [r.title.key, r.reason]))} empty="Favorite or read a few titles and suggestions appear here." />
        <Row heading="Romance" titles={real(pool).filter(t => t.genres.includes('Romance')).slice(0, 14)} more={browseHref({ include: ['Romance'], sort: 'popular' })} />
        <Row heading="Fantasy" titles={real(pool).filter(t => t.genres.includes('Fantasy')).slice(0, 14)} more={browseHref({ include: ['Fantasy'], sort: 'popular' })} />
        <Row heading="Completed" titles={real(pool).filter(t => t.status === 'completed').slice(0, 14)} more={browseHref({ statuses: ['completed'], sort: 'popular' })} />
      </>}
      <Row heading="Recently viewed" titles={viewed} />
      {releases.length > 0 && <section><Heading>New chapter releases</Heading>{releases.slice(0, 6).map(n => <Link key={n.id} to={`/title/${encodeURIComponent(n.key!)}`} className="block py-1 text-sm">{n.message}</Link>)}</section>}
      <section><Heading>Browse by genre</Heading><div className="flex flex-wrap gap-2">{GENRES.map(g => <Chip key={g} onClick={() => navigate(browseHref({ include: [g] }))}>{g}</Chip>)}</div></section>
      <section><Heading>Browse by source</Heading><div className="flex flex-wrap gap-2">{allConnectors(data.prefs).filter(c => c.search && isEnabled(c, data.prefs)).map(c => <Chip key={c.id} onClick={() => navigate(browseHref({ source: c.id }))}>{c.name}</Chip>)}</div></section>
    </div>
  );
}

export function Browse({ path, discover }: { path: string; discover?: boolean }) {
  const { data, ready } = useStore();
  const initial = useMemo(() => {
    try { return q(JSON.parse(new URLSearchParams(path.split('?')[1]).get('q') ?? '{}')); } catch { return emptyQuery(); }
  }, [path]);
  const [query, setQuery] = useState<Query>(initial);
  const [applied, setApplied] = useState<Query>(initial);
  const [open, setOpen] = useState(!discover && !path.includes('?'));
  const [custom, setCustom] = useState('');
  const res = useAsync(() => searchAll(applied), [ready, JSON.stringify(applied), sourceKey(data.prefs)]);
  const [more, setMore] = useState<{ for: string; pages: number; titles: Title[]; end: boolean; error?: string }>({ for: '', pages: 0, titles: [], end: false });
  const signature = JSON.stringify(applied);
  const extraPages = more.for === signature ? more : { for: signature, pages: 0, titles: [] as Title[], end: false, error: undefined };
  const shown = [...new Map([...(res.data?.titles ?? []), ...extraPages.titles].map(t => [t.key, t])).values()];
  const loadMore = async () => {
    const r = await searchAll({ ...applied, source: 'mangadex', offset: (extraPages.pages + 1) * 32 });
    setMore({ for: signature, pages: extraPages.pages + (r.errors.length ? 0 : 1), titles: [...extraPages.titles, ...r.titles], end: !r.errors.length && !r.titles.length, error: r.errors[0] });
  };
  const change = (p: Partial<Query>, now = true) => { const next = { ...query, ...p }; setQuery(next); if (now) setApplied(next); };
  const toggle = <T,>(list: T[], x: T) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x]);
  const cycle = (tag: string) => {
    if (query.include.includes(tag)) change({ include: toggle(query.include, tag), exclude: [...query.exclude, tag] });
    else if (query.exclude.includes(tag)) change({ exclude: toggle(query.exclude, tag) });
    else change({ include: [...query.include, tag] });
  };
  const known = [...GENRES, ...THEMES, ...DEMOGRAPHICS];
  const extra = [...new Set([...(res.data?.titles.flatMap(t => [...t.genres, ...t.tags]) ?? []), ...query.include, ...query.exclude])].filter(t => !known.includes(t));
  const chips = (label: string, items: string[]) => (
    <div><p className="mb-1 text-xs font-bold text-muted">{label}</p><div className="flex flex-wrap gap-1.5">{items.map(t => <Chip key={t} on={query.include.includes(t)} off={query.exclude.includes(t)} onClick={() => cycle(t)}>{t}</Chip>)}</div></div>
  );
  const num = (label: string, k: 'yearFrom' | 'yearTo' | 'minChapters' | 'minScore') => (
    <Field label={label}><input type="number" min={0} className={inputCls} value={query[k] ?? ''} onChange={e => change({ [k]: e.target.value ? Number(e.target.value) : undefined }, false)} /></Field>
  );
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl">{discover ? 'Discover' : 'Browse All'}</h1>
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); setApplied(query); }}>
        <input aria-label="Search" className={`${inputCls} min-w-0 flex-1`} placeholder="Title, alternative title, author, artist, genre or tag" value={query.text} onChange={e => change({ text: e.target.value }, false)} />
        <Button kind="primary" type="submit">Search</Button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>Filters</Button>
        <select aria-label="Sort" className={inputCls} value={query.sort} onChange={e => change({ sort: e.target.value as Query['sort'] })}>
          {[['relevance', 'Relevance'], ['popular', 'Most followed'], ['updated', 'Recently updated'], ['added', 'Recently added'], ['score', 'Top rated'], ['title', 'A–Z'], ['year', 'Newest year']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <Button kind="ghost" onClick={() => { setQuery(emptyQuery()); setApplied(emptyQuery()); }}>Clear</Button>
        <Button kind="ghost" onClick={() => { const name = prompt('Name this search'); if (name) store.setPrefs({ savedSearches: [...data.prefs.savedSearches.filter(s => s.name !== name), { name, query }] }); }}>Save search</Button>
      </div>
      {data.prefs.savedSearches.length > 0 && <div className="flex flex-wrap gap-2">{data.prefs.savedSearches.map(s => (
        <span key={s.name} className="inline-flex items-center gap-1"><Chip onClick={() => { setQuery(s.query); setApplied(s.query); }}>{s.name}</Chip>
          <button aria-label={`Delete saved search ${s.name}`} onClick={() => store.setPrefs({ savedSearches: data.prefs.savedSearches.filter(x => x !== s) })}>×</button></span>))}</div>}
      {open && <Card className="space-y-4">
        <p className="text-xs text-muted">Tap a tag once to include it, twice to exclude it, three times to clear.</p>
        {chips('Genres', GENRES)}{chips('Themes and tropes', THEMES)}{chips('Demographics and relationships', DEMOGRAPHICS)}
        {extra.length > 0 && chips('More tags from your sources', extra)}
        <form onSubmit={e => { e.preventDefault(); if (custom.trim()) { change({ include: [...query.include, custom.trim()] }); setCustom(''); } }} className="flex gap-2">
          <input aria-label="Custom tag" className={inputCls} placeholder="Any other tag" value={custom} onChange={e => setCustom(e.target.value)} /><Button type="submit">Add tag</Button>
        </form>
        {([['Format', 'formats', FORMATS], ['Publication status', 'statuses', PUB_STATUS], ['Content rating', 'ratings', RATINGS]] as const).map(([label, key, items]) => (
          <div key={key}><p className="mb-1 text-xs font-bold text-muted">{label}</p><div className="flex flex-wrap gap-1.5">{items.map((x: string) => <Chip key={x} on={(query[key] as string[]).includes(x)} onClick={() => change({ [key]: toggle(query[key] as string[], x) })}>{x}</Chip>)}</div></div>
        ))}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {num('Year from', 'yearFrom')}{num('Year to', 'yearTo')}{num('Min. chapters', 'minChapters')}{num('Min. rating (of 5)', 'minScore')}
          <Field label="Source"><select className={inputCls} value={query.source} onChange={e => change({ source: e.target.value })}><option value="">All sources</option>{allConnectors(data.prefs).filter(c => c.search).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        </div>
        <Button kind="primary" onClick={() => setApplied(query)}>Apply filters</Button>
        <p className="text-xs text-muted">Chapter-count filtering only matches titles whose source reports a count.</p>
      </Card>}
      {res.data?.errors.map(e => <Alert key={e}>{e} <button className="font-bold underline" onClick={res.reload}>Retry</button></Alert>)}
      {res.loading ? <Skeleton n={12} /> : shown.length ? <><p className="text-xs text-muted">{shown.length} titles</p><Grid titles={shown} list={data.prefs.view === 'list'} />
        {shown.some(t => t.sources.some(s => s.sourceId === 'mangadex')) && !extraPages.end && <Button onClick={loadMore}>Load more from MangaDex</Button>}
        {extraPages.error && <Alert>{extraPages.error}</Alert>}</>
        : <Empty title="Nothing matches">Try fewer filters or another source.</Empty>}
    </div>
  );
}

export function TitlePage({ titleKey }: { titleKey: string }) {
  const { data, ready } = useStore();
  useDownloads();
  const t = data.titles[titleKey];
  const prefs = data.prefs, e = data.library[titleKey], p = data.progress[titleKey]?.deleted ? undefined : data.progress[titleKey];
  const readable = (t?.sources ?? []).filter(s => connectorFor(s.sourceId, prefs)?.chapters);
  const [picked, setPicked] = useState('');
  const sourceId = picked || (readable.some(s => s.sourceId === p?.sourceId) ? p!.sourceId : readable[0]?.sourceId) || '';
  const ref = readable.find(s => s.sourceId === sourceId);
  const [desc, setDesc] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [msg, setMsg] = useState('');
  const chapters = useAsync(async () => (ref ? connectorFor(ref.sourceId, prefs)!.chapters!(ref.externalId, prefs.language) : []), [ready, ref?.sourceId, ref?.externalId, prefs.language]);
  const others = useAsync(async () => (t ? (await searchAll(q({ include: t.genres.slice(0, 1) }))).titles : []), [titleKey, !!t]);

  // opening a title: refresh metadata and look for the same work on other sources
  useAsync(async () => {
    if (!ready) return;
    let current = data.titles[titleKey];
    if (!current) {
      const [sid, ...rest] = titleKey.split(':');
      current = await connectorFor(sid, prefs)?.getTitle?.(rest.join(':')) as Title;
      if (!current) return;
    }
    current = store.remember(current, true);
    const found = await searchAll(q({ text: current.title }));
    for (const other of found.titles) if (other.key === current.key) store.remember(other);
  }, [ready, titleKey]);

  if (!t) return ready ? <Empty title="Loading title…">If this stays, the source may be unavailable. <Link to="/browse" className="underline">Browse</Link></Empty> : <Skeleton />;
  const connector = connectorFor(sourceId, prefs);
  const list = sortChapters(chapters.data?.map(c => c) ?? [], desc);
  const resume = async () => {
    if (!list.length) return setMsg('No chapters are available from this source.');
    if (!p) return openChapter(t.key, sortChapters(list)[0]);
    const same = p.sourceId === sourceId ? list.find(c => c.id === p.chapterId) : undefined;
    const { exact, nearest } = same ? { exact: same, nearest: undefined } : mapChapter(p.chapterNumber, list);
    if (exact) return openChapter(t.key, exact);
    if (nearest && confirm(`${connector?.name} has no chapter ${p.chapterNumber}. Open chapter ${nearest.number} instead? Your saved place stays until you read.`)) openChapter(t.key, nearest);
  };
  const share = async () => {
    const url = location.href;
    try { if (navigator.share) await navigator.share({ title: t.title, url }); else { await navigator.clipboard.writeText(url); setMsg('Link copied'); } } catch { /* cancelled */ }
  };
  const download = async (cs: Chapter[]) => {
    try { await enqueue(t.key, t.title, cs); setSelected([]); setMsg(prefs.wifiOnly ? 'Queued. Waits for a confirmed Wi-Fi connection.' : 'Added to Downloads'); } catch (err: any) { setMsg(err.message); }
  };
  const facts = [['Author', t.authors.join(', ')], ['Artist', t.artists.join(', ')], ['Format', t.format], ['Demographic', t.demographic], ['Status', t.status], ['Year', t.year], ['Content rating', t.contentRating === 'unknown' ? 'Unrated / unknown' : t.contentRating], ['Source rating', t.score ? `★ ${t.score} / 5` : 'Not rated'], ['Original language', t.originalLanguage], ['Translations', t.translations.join(', ')], ['Last updated', t.updatedAt && dayKey(new Date(t.updatedAt))]];
  const lists = Object.values(data.lists).filter(l => !l.deleted);
  const sim = similar(t, others.data ?? []);
  return (
    <div className="space-y-6">
      <div className="grid gap-5 md:grid-cols-[220px_1fr]">
        <Cover key={t.cover} title={t} className="mx-auto w-44 md:w-full" />
        <div className="space-y-3">
          <h1 className="font-display text-3xl">{t.title}</h1>
          {t.altTitles.length > 0 && <p className="text-xs text-muted">{t.altTitles.slice(0, 8).join(' · ')}</p>}
          {['suggestive', 'erotica', 'pornographic'].includes(t.contentRating) && <Alert>Content warning: rated {t.contentRating}.</Alert>}
          {t.sample && <Alert>Sample content, not a real publication.</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button kind="primary" onClick={resume} disabled={chapters.loading || !ref}>{p ? `Continue ch. ${p.chapterNumber}` : 'Start reading'}</Button>
            <Button aria-pressed={!!e?.favorite} onClick={() => store.updateEntry(t, { favorite: !e?.favorite })}>{e?.favorite ? '♥ Favorited' : '♡ Favorite'}</Button>
            <Button aria-pressed={!!e?.inLibrary} onClick={() => store.updateEntry(t, e?.inLibrary ? { inLibrary: false, status: undefined } : { inLibrary: true, status: e?.status ?? 'plan' })}>{e?.inLibrary ? '✓ In library' : '+ Library'}</Button>
            <Button onClick={share}>Share</Button>
          </div>
          <div className="flex flex-wrap gap-3">
            <Field label="Reading status"><select className={inputCls} value={e?.status ?? ''} onChange={ev => store.updateEntry(t, { status: (ev.target.value || undefined) as Status, inLibrary: !!ev.target.value })}><option value="">Not set</option>{Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Your rating"><select className={inputCls} value={e?.rating ?? ''} onChange={ev => store.updateEntry(t, { rating: Number(ev.target.value) || undefined })}><option value="">—</option>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{'★'.repeat(n)}</option>)}</select></Field>
            {readable.length > 0 && <Field label="Reading source"><select className={inputCls} value={sourceId} onChange={ev => { setPicked(ev.target.value); setSelected([]); }}>{readable.map(s => <option key={s.sourceId} value={s.sourceId}>{connectorFor(s.sourceId, prefs)!.name}</option>)}</select></Field>}
          </div>
          {msg && <p role="status" className="text-sm text-accent">{msg}</p>}
          <p className="whitespace-pre-line text-sm leading-relaxed">{t.synopsis || 'No synopsis provided.'}</p>
          <div className="flex flex-wrap gap-1.5">{[...t.genres, ...t.tags].map(x => <Chip key={x} onClick={() => navigate(browseHref({ include: [x] }))}>{x}</Chip>)}</div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm lg:grid-cols-3">{facts.filter(f => f[1]).map(([k, v]) => <div key={String(k)}><dt className="text-xs text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
      </div>
      <Card>
        <Heading>Sources</Heading>
        {t.sources.map(s => { const c = connectorFor(s.sourceId, prefs); return (
          <p key={s.sourceId + s.externalId} className="flex flex-wrap items-center gap-2 py-1 text-sm"><b>{c?.name ?? s.sourceId}</b><span className="text-muted">{c?.caps.pages ? 'In-app reading' : 'External only'}{c?.caps.download ? ' · offline' : ''}</span>
            {s.url && <button className="text-accent underline" onClick={() => external(s.url!, c?.name ?? 'the source')}>Open original ↗</button>}</p>); })}
        <p className="mt-2 text-xs text-muted">Also check: {allConnectors(prefs).filter(c => c.searchUrl).map(c => <button key={c.id} className="mr-2 underline" onClick={() => external(c.searchUrl!(t.title), c.name)}>{c.name} ↗</button>)}</p>
      </Card>
      <Card>
        <Heading aside={<div className="flex gap-2"><Button onClick={() => setDesc(!desc)}>{desc ? 'Newest first' : 'Oldest first'}</Button><Button onClick={chapters.reload}>Refresh</Button></div>}>Chapters {chapters.data && `(${list.length})`}</Heading>
        {connector?.id === 'mangadex' && <p className="mb-2 text-xs text-muted">Chapter data from MangaDex. Scanlation groups are credited on each chapter.</p>}
        {chapters.error && <Alert>{chapters.error}</Alert>}
        {chapters.loading ? <p className="text-sm text-muted">Loading chapters…</p> : !list.length ? <Empty title="No chapters here">{ref ? 'Try another source or language.' : 'No integrated source for this title. Use a link above.'}</Empty> : (
          <>
            {connector?.caps.download && <div className="mb-2 flex flex-wrap gap-2"><Button disabled={!selected.length} onClick={() => download(list.filter(c => selected.includes(c.id)))}>Download selected ({selected.length})</Button><Button onClick={() => download(sortChapters(list))}>Download all</Button></div>}
            <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto">{list.map(c => {
              const read = data.reads[`${t.key}|${c.number || c.id}`], d = findDownload(c);
              return (
                <li key={c.id} className="flex items-center gap-3 py-2 text-sm">
                  {connector?.caps.download && <input type="checkbox" aria-label={`Select chapter ${c.number}`} checked={selected.includes(c.id)} onChange={() => setSelected(selected.includes(c.id) ? selected.filter(x => x !== c.id) : [...selected, c.id])} />}
                  <a href={c.externalUrl ?? readerHref(t.key, c)} onClick={ev => { ev.preventDefault(); openChapter(t.key, c); }} className="min-w-0 flex-1">
                    <span className={read && !read.deleted ? 'text-muted' : 'font-semibold'}>{c.number ? `Chapter ${c.number}` : 'Oneshot'}{c.title && ` · ${c.title}`}</span>
                    <span className="block truncate text-xs text-muted">{[c.group, c.publishedAt && dayKey(new Date(c.publishedAt)), c.externalUrl && 'opens externally ↗', read && !read.deleted && 'read', d?.state === 'done' && 'downloaded'].filter(Boolean).join(' · ')}</span>
                  </a>
                </li>);
            })}</ul>
          </>
        )}
      </Card>
      <Card className="space-y-3">
        <Heading>Your notes and lists</Heading>
        <textarea aria-label="Personal notes" className={`${inputCls} w-full`} rows={3} maxLength={5000} defaultValue={e?.notes ?? ''} key={`${t.key}-${ready}`} onBlur={ev => ev.target.value !== (e?.notes ?? '') && store.updateEntry(t, { notes: ev.target.value })} placeholder="Private notes (saved when you leave the box)" />
        <div className="flex flex-wrap gap-2">
          {lists.map(l => <Chip key={l.id} on={l.items[t.key] && !l.items[t.key].deleted} onClick={() => store.toggleListItem(l.id, t)}>{l.name}</Chip>)}
          <Chip onClick={() => { const n = prompt('New list name'); if (n?.trim()) store.toggleListItem(store.createList(n.trim()), t); }}>+ New list</Chip>
        </div>
        <Button kind="ghost" onClick={() => { const text = prompt('What is wrong with this title’s information?'); if (text) { store.setPrefs({ reports: [...prefs.reports, { key: t.key, text: text.slice(0, 500), at: new Date().toISOString() }] }); setMsg('Saved to your reports (Settings). It is not sent to the source.'); } }}>Report incorrect information</Button>
      </Card>
      <Row heading="Similar titles" titles={sim.map(r => r.title)} notes={Object.fromEntries(sim.map(r => [r.title.key, r.reason]))} />
    </div>
  );
}
