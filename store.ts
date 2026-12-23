import { Chapter, emptyData, Note, Prefs, Status, Title, UserData } from '../core/model';
import { isSameTitle, maxChapter, mergeData, mergeTitle } from '../core/logic';
import * as idb from './idb';
import * as cloud from './cloud';

export interface State {
  ready: boolean; data: UserData; auth: cloud.Auth | null; config: cloud.Config | null;
  sync: { state: 'off' | 'idle' | 'syncing' | 'error'; at?: string; error?: string };
  guestPending: boolean; recovery: boolean; storageError?: string;
}
let state: State = { ready: false, data: emptyData(), auth: null, config: null, sync: { state: 'off' }, guestPending: false, recovery: false };
const listeners = new Set<() => void>();
export const getState = () => state;
export const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const set = (p: Partial<State>) => { state = { ...state, ...p }; listeners.forEach(f => f()); };

const now = () => new Date().toISOString();
const owner = () => `data:${state.auth?.user.id ?? 'guest'}`;
let saveChain: Promise<unknown> = Promise.resolve();
let syncTimer: ReturnType<typeof setTimeout> | undefined;
function persist(data: UserData) {
  const key = owner();
  saveChain = saveChain.then(() => idb.put('kv', key, data)).catch(e => set({ storageError: `Could not save on this device: ${e?.message ?? e}` }));
}
/** Every change goes through here: update, save locally, then queue a cloud sync. */
export function mutate(fn: (d: UserData) => void, sync = true) {
  const data = structuredClone(state.data);
  fn(data);
  set({ data });
  persist(data);
  if (sync && state.auth) { clearTimeout(syncTimer); syncTimer = setTimeout(() => void syncNow(), 4000); }
}
export const flush = () => saveChain;

/* ---------- start, auth, sync ---------- */
export async function init(config: cloud.Config | null) {
  set({ config });
  try {
    let auth = (await idb.get<cloud.Auth>('kv', 'auth')) ?? null;
    let recovery = false;
    // Supabase email links return tokens in the URL fragment
    const h = new URLSearchParams(location.hash.slice(1));
    if (config && h.get('access_token') && h.get('refresh_token')) {
      const user = await cloud.getUser(config, h.get('access_token')!);
      auth = { access_token: h.get('access_token')!, refresh_token: h.get('refresh_token')!, expires_at: Date.now() + Number(h.get('expires_in') ?? 3600) * 1000, user: { id: user.id, email: user.email } };
      recovery = h.get('type') === 'recovery';
      history.replaceState(null, '', location.pathname);
      await idb.put('kv', 'auth', auth);
    }
    const stored = await idb.get<UserData>('kv', `data:${auth?.user.id ?? 'guest'}`);
    const base = emptyData();
    set({ auth, recovery, data: { ...base, ...stored, prefs: { ...base.prefs, ...stored?.prefs } }, ready: true, sync: { state: auth ? 'idle' : 'off' } });
    if (auth) { await checkGuest(); void syncNow(); }
  } catch (e: any) {
    set({ ready: true, storageError: `Local storage is unavailable: ${e?.message ?? e}` });
  }
}
async function token(): Promise<cloud.Auth> {
  let a = state.auth!;
  if (Date.now() > a.expires_at - 60_000) {
    a = await cloud.refresh(state.config!, a);
    await idb.put('kv', 'auth', a);
    set({ auth: a });
  }
  return a;
}
let syncing: Promise<void> | null = null;
export function syncNow(): Promise<void> {
  if (!state.auth || !state.config) return Promise.resolve();
  return (syncing ??= (async () => {
    const user = state.auth!.user.id;
    set({ sync: { ...state.sync, state: 'syncing', error: undefined } });
    try {
      const a = await token();
      const remote = await cloud.pull(state.config!, a);
      if (state.auth?.user.id !== user) return;
      const data = mergeData(state.data, remote);
      set({ data });
      persist(data);
      await cloud.push(state.config!, a, data);
      set({ sync: { state: 'idle', at: now() } });
    } catch (e: any) {
      set({ sync: { state: 'error', at: state.sync.at, error: e.message } });
      notify('sync', `Sync failed: ${e.message}`, undefined, `sync|${now().slice(0, 10)}`);
    }
  })().finally(() => { syncing = null; }));
}
async function checkGuest() {
  const g = await idb.get<UserData>('kv', 'data:guest');
  set({ guestPending: !!g && (Object.keys(g.library).length + Object.keys(g.progress).length + Object.keys(g.lists).length > 0) });
}
async function adopt(auth: cloud.Auth) {
  await flush();
  await idb.put('kv', 'auth', auth);
  const stored = await idb.get<UserData>('kv', `data:${auth.user.id}`);
  set({ auth, data: stored ?? emptyData(), sync: { state: 'idle' } });
  await checkGuest();
  await syncNow();
}
export async function login(email: string, password: string) { await adopt(await cloud.signIn(state.config!, email, password)); }
export async function register(email: string, password: string) {
  const a = await cloud.signUp(state.config!, email, password, location.origin + '/settings');
  if (a) await adopt(a);
  return !!a;
}
export async function logout() {
  try { await cloud.signOut(state.config!, state.auth!); } catch { /* token may already be invalid */ }
  await flush();
  await idb.del('kv', 'auth');
  const guest = await idb.get<UserData>('kv', 'data:guest');
  set({ auth: null, data: guest ?? emptyData(), sync: { state: 'off' }, guestPending: false, recovery: false });
}
export async function changePassword(password: string) {
  await cloud.updateUser(state.config!, (await token()).access_token, { password });
  set({ recovery: false });
}
/** Move guest library into the signed-in account. Records are keyed, so nothing duplicates. */
export async function migrateGuest() {
  const g = await idb.get<UserData>('kv', 'data:guest');
  if (!g || !state.auth) return;
  const data = mergeData(state.data, g);
  set({ data, guestPending: false });
  persist(data);
  await syncNow();
  // keep the guest copy until the cloud has it
  if (state.sync.state === 'idle') await idb.del('kv', 'data:guest');
  else set({ guestPending: true });
}

/* ---------- user actions ---------- */
/** Return the existing title when this is the same work, so one title never appears twice. */
export function canonical(t: Title): Title {
  const found = state.data.titles[t.key] ?? Object.values(state.data.titles).find(o => isSameTitle(o, t));
  return found ? mergeTitle(found, t) : t;
}
export function remember(t: Title, viewed = false) {
  const merged = canonical(t);
  mutate(d => { d.titles[merged.key] = merged; if (viewed && d.prefs.recordHistory) d.views[merged.key] = now(); }, viewed);
  return merged;
}
export function updateEntry(t: Title, patch: Partial<{ status: Status | undefined; favorite: boolean; inLibrary: boolean; notes: string; rating: number | undefined }>) {
  const m = canonical(t);
  mutate(d => {
    d.titles[m.key] = m;
    const e = d.library[m.key] ?? { key: m.key, favorite: false, inLibrary: false, notes: '', addedAt: now(), updatedAt: now() };
    d.library[m.key] = { ...e, ...patch, updatedAt: now(), deleted: false };
  });
}
export function savePosition(key: string, chapter: Chapter, page: number, totalPages: number) {
  mutate(d => {
    if (!d.prefs.recordHistory) return;
    const p = d.progress[key];
    d.progress[key] = { key, sourceId: chapter.sourceId, chapterId: chapter.id, chapterNumber: chapter.number, page, totalPages, lastCompleted: p?.lastCompleted, updatedAt: now() };
    const e = d.library[key];
    if (!e?.status || e.status === 'plan') d.library[key] = { ...(e ?? { key, favorite: false, inLibrary: true, notes: '', addedAt: now() }), status: 'reading', inLibrary: true, updatedAt: now(), deleted: false };
  });
}
/** Only called once the reader actually reaches the end of a chapter. */
export function completeChapter(key: string, chapter: Chapter) {
  mutate(d => {
    if (!d.prefs.recordHistory) return;
    const num = chapter.number || chapter.id, id = `${key}|${num}`;
    if (!d.reads[id] || d.reads[id].deleted) d.reads[id] = { id, key, chapterNumber: num, sourceId: chapter.sourceId, at: now(), updatedAt: now() };
    const p = d.progress[key];
    if (p) { p.lastCompleted = maxChapter(p.lastCompleted, chapter.number); p.updatedAt = now(); }
  });
}
export function addTime(sessionId: string, key: string, seconds: number) {
  mutate(d => {
    if (!d.prefs.recordHistory) return;
    const s = d.sessions[sessionId] ?? { id: sessionId, key, start: now(), seconds: 0, updatedAt: now() };
    d.sessions[sessionId] = { ...s, seconds: s.seconds + seconds, updatedAt: now() };
  }, false);
}
export const setPrefs = (patch: Partial<Prefs>) => mutate(d => { d.prefs = { ...d.prefs, ...patch, updatedAt: now() }; });
export function createList(name: string) {
  const id = crypto.randomUUID();
  mutate(d => { d.lists[id] = { id, name: name.slice(0, 100), items: {}, updatedAt: now() }; });
  return id;
}
export const renameList = (id: string, name: string) => mutate(d => { d.lists[id].name = name.slice(0, 100); d.lists[id].updatedAt = now(); });
export const deleteList = (id: string) => mutate(d => { d.lists[id].deleted = true; d.lists[id].updatedAt = now(); });
export function toggleListItem(listId: string, t: Title) {
  const m = canonical(t);
  mutate(d => {
    d.titles[m.key] = m;
    const item = d.lists[listId].items[m.key];
    d.lists[listId].items[m.key] = { updatedAt: now(), deleted: !!item && !item.deleted };
  });
}
export function notify(kind: Note['kind'], message: string, key?: string, id = crypto.randomUUID() as string) {
  if (!state.data.prefs.notify[kind] || state.data.notes[id]) return;
  mutate(d => { d.notes[id] = { id, kind, message, key, at: now(), updatedAt: now(), read: false }; }, false);
}
export const markRead = (ids: string[]) => mutate(d => ids.forEach(i => { d.notes[i] = { ...d.notes[i], read: true, updatedAt: now() }; }));
export function clearHistory() {
  // tombstones, so other devices delete too
  mutate(d => {
    for (const r of Object.values(d.reads)) Object.assign(r, { deleted: true, updatedAt: now() });
    for (const p of Object.values(d.progress)) Object.assign(p, { deleted: true, lastCompleted: undefined, updatedAt: now() });
    d.views = {};
    d.prefs = { ...d.prefs, historyClearedAt: now(), updatedAt: now() };
  });
}
export function importData(raw: any) {
  if (!raw || typeof raw !== 'object' || !raw.library || !raw.titles) throw new Error('This is not a Petalfold export');
  mutate(d => {
    const merged = mergeData(d, { ...emptyData(), ...raw, prefs: d.prefs });
    Object.assign(d, merged);
  });
}
export async function eraseLocal() {
  await flush();
  await idb.del('kv', owner());
  set({ data: emptyData() });
}
