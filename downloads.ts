import { Chapter } from '../core/model';
import { connectorFor } from '../connectors';
import * as idb from './idb';
import { flush, getState, notify } from './store';

export interface Download {
  id: string; titleKey: string; titleName: string; chapter: Chapter; state: 'queued' | 'active' | 'paused' | 'done' | 'error';
  done: number; total: number; bytes: number; error?: string; at: string; readAt?: string;
}
let list: Download[] = [];
const listeners = new Set<() => void>();
export const getDownloads = () => list;
export const subscribeDownloads = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const emit = () => { list = [...list]; listeners.forEach(f => f()); };
const idFor = (c: Chapter) => `${c.sourceId}|${c.id}`;
export const findDownload = (c: Chapter) => list.find(d => d.id === idFor(c));
let running: { id: string; abort: AbortController } | null = null;

export async function loadDownloads() {
  list = (await idb.all<Download>('downloads')).map(d => (d.state === 'active' ? { ...d, state: 'queued' as const } : d));
  await cleanup();
  emit();
  void pump();
}
async function save(d: Download) {
  if (!list.some(x => x.id === d.id)) return; // deleted meanwhile
  list = list.map(x => (x.id === d.id ? d : x));
  emit();
  await idb.put('downloads', d.id, d);
}
export async function enqueue(titleKey: string, titleName: string, chapters: Chapter[]) {
  const prefs = getState().data.prefs;
  for (const chapter of chapters) {
    const c = connectorFor(chapter.sourceId, prefs);
    if (!c?.caps.download) throw new Error(`${c?.name ?? 'This source'} does not permit offline downloads`);
    if (chapter.externalUrl || findDownload(chapter)) continue;
    const d: Download = { id: idFor(chapter), titleKey, titleName, chapter, state: 'queued', done: 0, total: 0, bytes: 0, at: new Date().toISOString() };
    list.push(d);
    await idb.put('downloads', d.id, d);
  }
  emit();
  void pump();
}
export function onWifi(): boolean | null {
  const c = (navigator as any).connection;
  return c?.type ? c.type === 'wifi' || c.type === 'ethernet' : null; // null: browser cannot tell
}
export async function pump(): Promise<void> {
  if (running) return;
  const next = list.find(d => d.state === 'queued');
  if (!next) return;
  const prefs = getState().data.prefs;
  if (prefs.wifiOnly && onWifi() !== true) return; // unknown network counts as not Wi-Fi
  const abort = new AbortController();
  running = { id: next.id, abort };
  let d: Download = { ...next, state: 'active', error: undefined };
  try {
    await save(d);
    const c = connectorFor(d.chapter.sourceId, prefs);
    if (!c?.caps.download) throw new Error('Source does not permit downloads');
    const urls = await c.pages!(d.chapter);
    d = { ...d, total: urls.length };
    for (let i = d.done; i < urls.length; i++) {
      const res = await fetch(urls[i], { signal: abort.signal });
      if (!res.ok) throw new Error(`Page ${i + 1} failed (${res.status})`);
      const blob = await res.blob();
      if (abort.signal.aborted) break;
      await idb.put('pages', `${d.id}|${i}`, blob);
      d = { ...d, done: i + 1, bytes: d.bytes + blob.size };
      await save(d);
    }
    if (!abort.signal.aborted) {
      // the notice is stored before the download shows as finished, so neither gets lost on a quick reload
      notify('download', `Downloaded ${d.titleName}, chapter ${d.chapter.number}`, d.titleKey);
      await flush();
      await save({ ...d, state: 'done' });
    }
  } catch (e: any) {
    if (!abort.signal.aborted) {
      await save({ ...d, state: 'error', error: e.message });
      notify('download', `Download failed: ${d.titleName} ${d.chapter.number} (${e.message})`, d.titleKey);
    }
  } finally {
    running = null;
    void pump();
  }
}
export async function pause(id: string) {
  const d = list.find(x => x.id === id);
  if (!d || d.state === 'done') return;
  if (running?.id === id) running.abort.abort();
  await save({ ...d, state: 'paused' });
}
export async function resume(id: string) {
  const d = list.find(x => x.id === id);
  if (d) await save({ ...d, state: 'queued' });
  void pump();
}
export async function remove(id: string) {
  if (running?.id === id) running.abort.abort();
  list = list.filter(d => d.id !== id);
  emit();
  await idb.del('downloads', id);
  for (const k of await idb.keys('pages')) if (k.startsWith(`${id}|`)) await idb.del('pages', k);
}
export async function offlinePages(c: Chapter): Promise<string[] | null> {
  const d = findDownload(c);
  if (d?.state !== 'done') return null;
  const out: string[] = [];
  for (let i = 0; i < d.total; i++) {
    const blob = await idb.get<Blob>('pages', `${d.id}|${i}`);
    if (!blob) return null;
    out.push(URL.createObjectURL(blob));
  }
  return out;
}
export async function markDownloadRead(c: Chapter) {
  const d = findDownload(c);
  if (d && !d.readAt) await save({ ...d, readAt: new Date().toISOString() });
}
/** Remove finished-reading downloads older than the chosen number of days. */
export async function cleanup() {
  const days = getState().data.prefs.cleanupDays;
  if (!days) return;
  for (const d of list.filter(x => x.readAt && Date.now() - Date.parse(x.readAt) > days * 864e5)) await remove(d.id);
}
