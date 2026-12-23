import React, { useEffect, useRef, useState } from 'react';
import { Chapter, Prefs } from '../core/model';
import { sortChapters } from '../core/logic';
import { connectorFor } from '../connectors';
import * as store from '../data/store';
import { markDownloadRead, offlinePages, findDownload, getDownloads } from '../data/downloads';
import { Button, navigate, openChapter, readerHref, titleHref, useAsync, useStore } from './kit';

export function Reader({ titleKey, sourceId, chapterId }: { titleKey: string; sourceId: string; chapterId: string }) {
  const { data, ready } = useStore();
  const prefs = data.prefs, title = data.titles[titleKey];
  const connector = connectorFor(sourceId, prefs);
  const [page, setPage] = useState(0);
  const [chrome, setChrome] = useState(true);
  const [settings, setSettings] = useState(false);
  const [zoom, setZoom] = useState(1);
  const restored = useRef(false);
  const finished = useRef(false);
  const boxes = useRef<(HTMLElement | null)[]>([]);
  const touch = useRef(0);

  const load = useAsync(async () => {
    if (!ready || !title) return null;
    // a downloaded chapter opens with no network at all
    const saved = getDownloads().find(d => d.chapter.sourceId === sourceId && d.chapter.id === chapterId);
    const ref = title.sources.find(s => s.sourceId === sourceId);
    let list: Chapter[] = [];
    try { list = ref && connector?.chapters ? sortChapters(await connector.chapters(ref.externalId, prefs.language)) : []; }
    catch (e) { if (!saved) throw e; }
    const chapter = list.find(c => c.id === chapterId) ?? saved?.chapter;
    if (!chapter) throw new Error('This chapter is not available from this source.');
    if (chapter.externalUrl) return { list, chapter, pages: [] as string[] };
    let pages = await offlinePages(chapter);
    if (!pages) {
      if (!connector?.caps.pages) throw new Error(`${connector?.name ?? 'This source'} does not support in-app reading.`);
      pages = await connector.pages!(chapter);
    }
    return { list, chapter, pages };
  }, [ready, !!title, sourceId, chapterId, getDownloads().length]);

  const current = load.data?.chapter.id === chapterId ? load.data : undefined;
  const pages = current?.pages ?? [];
  const chapter = current?.chapter;
  const index = current?.list.findIndex(c => c.id === chapterId) ?? -1;
  const next = index >= 0 ? current!.list[index + 1] : undefined;
  const prev = index > 0 ? current!.list[index - 1] : undefined;
  const paged = prefs.readerMode === 'paged';

  // restore the exact saved page
  useEffect(() => { restored.current = false; finished.current = false; setPage(0); }, [chapterId]);
  useEffect(() => {
    if (!pages.length || restored.current) return;
    const p = store.getState().data.progress[titleKey];
    const at = p && !p.deleted && p.chapterId === chapterId ? Math.min(p.page, pages.length - 1) : 0;
    setPage(at);
    requestAnimationFrame(() => {
      if (!paged) boxes.current[at]?.scrollIntoView(); else window.scrollTo(0, 0);
      restored.current = true;
      // opening a chapter is enough to remember it
      if (chapter) store.savePosition(titleKey, chapter, at, pages.length);
      if (!paged) window.dispatchEvent(new Event('scroll'));
      else if (at === pages.length - 1 && document.querySelector<HTMLImageElement>(`img[data-page="${at}"]`)?.complete) finish();
    });
  }, [pages.length, chapterId]);

  // save progress; finishing needs the last page actually on screen
  useEffect(() => {
    if (!restored.current || !chapter || !pages.length) return;
    store.savePosition(titleKey, chapter, page, pages.length);
  }, [page, chapterId, pages.length]);
  const finish = () => {
    if (!restored.current || finished.current || !chapter) return;
    finished.current = true;
    store.completeChapter(titleKey, chapter);
    void markDownloadRead(chapter);
  };

  // vertical mode: the page crossing the middle of the screen is current
  useEffect(() => {
    if (paged || !pages.length) return;
    const onScroll = () => {
      if (!restored.current) return;
      const mid = window.innerHeight / 2;
      const i = boxes.current.slice(0, pages.length).findIndex(el => el && el.getBoundingClientRect().top <= mid && el.getBoundingClientRect().bottom > mid);
      if (i >= 0) setPage(i);
      const last = boxes.current[pages.length - 1];
      const img = last?.querySelector('img');
      if (img?.complete && img.naturalHeight && last!.getBoundingClientRect().bottom <= window.innerHeight + 40) finish();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [paged, pages.length, chapterId]);

  // count time only while the tab is visible and the reader was touched in the last 2 minutes
  useEffect(() => {
    if (!pages.length) return;
    const id = crypto.randomUUID();
    let active = Date.now();
    const poke = () => { active = Date.now(); };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach(e => window.addEventListener(e, poke, { passive: true }));
    const timer = setInterval(() => { if (!document.hidden && Date.now() - active < 120_000) store.addTime(id, titleKey, 15); }, 15_000);
    return () => { clearInterval(timer); events.forEach(e => window.removeEventListener(e, poke)); };
  }, [chapterId, pages.length]);

  const go = (c?: Chapter) => c && openChapter(titleKey, c);
  const step = (d: number) => {
    const to = page + d;
    if (to >= pages.length) return go(next);
    if (to < 0) return go(prev);
    setPage(to);
    if (!paged) boxes.current[to]?.scrollIntoView();
  };
  const forward = prefs.direction === 'rtl' ? -1 : 1;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,select,textarea')) return;
      if (e.key === 'ArrowRight') step(forward);
      else if (e.key === 'ArrowLeft') step(-forward);
      else if (e.key === 'f') toggleFull();
      else if (e.key === 'h') setChrome(c => !c);
      else if (e.key === 'Escape') navigate(titleHref(titleKey));
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  const toggleFull = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.(); };

  const imgStyle = prefs.fit === 'width' ? { width: `${zoom * 100}%`, maxWidth: `${zoom * 900}px` }
    : prefs.fit === 'height' ? { height: `${zoom * 100}vh`, width: 'auto', maxWidth: 'none' } : { maxWidth: 'none', zoom };
  const Select = ({ k, options }: { k: keyof Prefs; options: string[] }) => (
    <select aria-label={k} className="rounded-lg bg-white/10 p-2 text-sm [&>option]:text-black" value={prefs[k] as string} onChange={e => { restored.current = true; store.setPrefs({ [k]: e.target.value }); }}>{options.map(o => <option key={o}>{o}</option>)}</select>
  );
  const bar = 'fixed inset-x-0 z-20 flex flex-wrap items-center justify-center gap-2 bg-black/85 px-3 py-2 text-white';
  return (
    <div className="min-h-screen text-white" style={{ background: prefs.readerBg }}>
      {chrome && <div className={`${bar} top-0`}>
        <Button kind="ghost" className="hover:!bg-white/10" onClick={() => navigate(titleHref(titleKey))}>← Back</Button>
        <span className="min-w-0 flex-1 truncate text-sm">{title?.title} · Ch. {chapter?.number}{chapter?.group && ` · ${chapter.group}`}{sourceId === 'mangadex' && ' · via MangaDex'}</span>
        <Button kind="ghost" onClick={() => setSettings(!settings)} aria-expanded={settings}>Settings</Button>
        <Button kind="ghost" onClick={toggleFull}>Full screen</Button>
        {settings && <div className="flex w-full flex-wrap items-center justify-center gap-2">
          <Select k="readerMode" options={['vertical', 'paged']} /><Select k="direction" options={['ltr', 'rtl']} /><Select k="fit" options={['width', 'height', 'original']} />
          <input type="color" aria-label="Background colour" value={prefs.readerBg} onChange={e => store.setPrefs({ readerBg: e.target.value })} />
          <label className="flex items-center gap-1 text-sm">Zoom<input type="range" min={0.5} max={2.5} step={0.1} value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
        </div>}
      </div>}

      {load.error && <div className="mx-auto max-w-md p-10 text-center"><p>{load.error}</p><Button className="mt-4 text-black" onClick={load.reload}>Retry</Button>
        {title?.sources.find(s => s.sourceId === sourceId)?.url && <a className="mt-3 block underline" target="_blank" rel="noopener noreferrer" href={title.sources.find(s => s.sourceId === sourceId)!.url}>Read on the original site ↗ (you will leave Petalfold)</a>}</div>}
      {!current && !load.error && <p className="p-24 text-center">{ready && !title ? 'Title not found on this device.' : 'Loading pages…'}</p>}
      {chapter?.externalUrl && <div className="p-24 text-center"><p>This chapter is hosted elsewhere.</p><a className="underline" target="_blank" rel="noopener noreferrer" href={chapter.externalUrl}>Leave Petalfold to read it ↗</a></div>}

      <div className={zoom > 1 || prefs.fit !== 'width' ? 'overflow-x-auto' : ''}
        onClick={e => {
          const x = e.clientX / window.innerWidth;
          if (paged && x < 0.3) step(-forward); else if (paged && x > 0.7) step(forward); else setChrome(!chrome);
        }}
        onTouchStart={e => { touch.current = e.touches[0].clientX; }}
        onTouchEnd={e => { const dx = e.changedTouches[0].clientX - touch.current; if (paged && zoom <= 1 && Math.abs(dx) > 60) { e.preventDefault(); step(dx < 0 ? forward : -forward); } }}>
        {paged ? pages.length > 0 && (
          <div className="flex min-h-screen items-center justify-center">
            <img data-page={page} src={pages[page]} alt={`Page ${page + 1}`} style={imgStyle} onLoad={() => page === pages.length - 1 && finish()} />
          </div>
        ) : pages.map((src, i) => (
          <div key={src.slice(-80) + i} ref={el => { boxes.current[i] = el; }} className="flex min-h-[60vh] justify-center">
            {/* pages before the saved one load eagerly so the restored position does not shift */}
            <img src={src} alt={`Page ${i + 1}`} loading={i <= page + 3 ? 'eager' : 'lazy'} style={imgStyle} className="h-auto self-start"
              onLoad={() => { if (i <= page && restored.current) boxes.current[page]?.scrollIntoView(); if (i === pages.length - 1) window.dispatchEvent(new Event('scroll')); }} />
          </div>
        ))}
      </div>

      {chrome && pages.length > 0 && <div className={`${bar} bottom-0`}>
        <Button kind="ghost" disabled={!prev} onClick={() => go(prev)}>‹ Prev ch.</Button>
        {paged && <Button kind="ghost" aria-label="Previous page" onClick={() => step(-1)}>←</Button>}
        <span className="text-sm" data-testid="page-indicator">{page + 1} / {pages.length}</span>
        {paged && <Button kind="ghost" aria-label="Next page" onClick={() => step(1)}>→</Button>}
        <select aria-label="Chapter" className="max-w-32 rounded-lg bg-white/10 p-2 text-sm [&>option]:text-black" value={chapterId} onChange={e => go(current!.list.find(c => c.id === e.target.value))}>
          {(current!.list.length ? current!.list : [chapter!]).map(c => <option key={c.id} value={c.id}>Chapter {c.number}</option>)}
        </select>
        <Button kind="ghost" disabled={!next} onClick={() => go(next)}>Next ch. ›</Button>
        <progress className="h-1 w-full" max={pages.length} value={page + 1} />
      </div>}
    </div>
  );
}
