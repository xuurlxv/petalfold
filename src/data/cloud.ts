/** Supabase Auth + PostgREST over fetch. Only the public anon key ever reaches the browser. */
import { emptyData, LibEntry, Prefs, UserData } from '../core/model';

export interface Config { url: string; anonKey: string }
export interface Auth { access_token: string; refresh_token: string; expires_at: number; user: { id: string; email: string } }

async function call(cfg: Config, path: string, init: RequestInit & { token?: string } = {}) {
  const res = await fetch(`${cfg.url}${path}`, {
    ...init,
    headers: { apikey: cfg.anonKey, authorization: `Bearer ${init.token ?? cfg.anonKey}`, 'content-type': 'application/json', ...(init.headers as object) },
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(body?.msg ?? body?.message ?? body?.error_description ?? `Request failed (${res.status})`);
  return body;
}
const session = (b: any): Auth => ({
  access_token: b.access_token, refresh_token: b.refresh_token,
  expires_at: Date.now() + (b.expires_in ?? 3600) * 1000, user: { id: b.user.id, email: b.user.email },
});
export async function signUp(cfg: Config, email: string, password: string, redirect: string): Promise<Auth | null> {
  const b = await call(cfg, `/auth/v1/signup?redirect_to=${encodeURIComponent(redirect)}`, { method: 'POST', body: JSON.stringify({ email, password }) });
  return b.access_token ? session(b) : null; // null: email confirmation required
}
export const signIn = async (cfg: Config, email: string, password: string) =>
  session(await call(cfg, '/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email, password }) }));
export const refresh = async (cfg: Config, a: Auth) =>
  session(await call(cfg, '/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: a.refresh_token }) }));
export const signOut = (cfg: Config, a: Auth) => call(cfg, '/auth/v1/logout', { method: 'POST', token: a.access_token });
export const recover = (cfg: Config, email: string, redirect: string) =>
  call(cfg, `/auth/v1/recover?redirect_to=${encodeURIComponent(redirect)}`, { method: 'POST', body: JSON.stringify({ email }) });
export const updateUser = (cfg: Config, token: string, patch: { password?: string; email?: string }) =>
  call(cfg, '/auth/v1/user', { method: 'PUT', token, body: JSON.stringify(patch) });
export const getUser = (cfg: Config, token: string) => call(cfg, '/auth/v1/user', { token });

/** Stable per-user row id for a title, so re-syncing and migrating never duplicate it. */
export async function titleId(userId: string, key: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${userId}|${key}`))).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = [...h].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export async function toRows(d: UserData, user: string) {
  const ids = new Map<string, string>();
  const keys = new Set([...Object.keys(d.titles), ...Object.keys(d.library), ...Object.keys(d.progress)]);
  for (const k of keys) ids.set(k, await titleId(user, k));
  const epoch = new Date(0).toISOString();
  const id = (k: string) => ids.get(k)!;
  const saved = new Set([...Object.keys(d.library), ...Object.keys(d.progress), ...Object.values(d.reads).map(r => r.key),
    ...Object.values(d.sessions).map(r => r.key), ...Object.values(d.lists).flatMap(l => Object.keys(l.items))]);
  const has = (k: string) => saved.has(k) && !!d.titles[k];
  const lib = Object.values(d.library).filter(e => has(e.key));
  const { updatedAt, ...prefs } = d.prefs;
  // order matters: parents before children
  return [
    ['titles', 'id', [...saved].filter(has).map(k => {
      const t = d.titles[k];
      const data = { ...t, cover: t.cover?.startsWith('data:') ? undefined : t.cover, synopsis: t.synopsis.slice(0, 4000), viewedAt: d.views[k] };
      return { id: id(k), owner_id: user, stable_key: k, name: t.title.slice(0, 500), data, updated_at: d.views[k] ?? epoch };
    })],
    ['library_entries', 'user_id,title_id', lib.map(e => ({ user_id: user, title_id: id(e.key), status: e.status ?? null, favorite: e.favorite, in_library: e.inLibrary, notes: e.notes, added_at: e.addedAt, updated_at: e.updatedAt, deleted: !!e.deleted }))],
    ['user_ratings', 'user_id,title_id', lib.map(e => ({ user_id: user, title_id: id(e.key), rating: e.rating ?? null, updated_at: e.updatedAt }))],
    ['reading_progress', 'user_id,title_id', Object.values(d.progress).filter(p => has(p.key)).map(p => ({ user_id: user, title_id: id(p.key), source_key: p.sourceId, chapter_id: p.chapterId, chapter_number: p.chapterNumber, page: p.page, total_pages: p.totalPages, last_completed: p.lastCompleted ?? null, updated_at: p.updatedAt, deleted: !!p.deleted }))],
    ['reading_history', 'user_id,event_id', Object.values(d.reads).filter(r => has(r.key)).map(r => ({ user_id: user, event_id: r.id, title_id: id(r.key), chapter_number: r.chapterNumber, source_key: r.sourceId, read_at: r.at, updated_at: r.updatedAt, deleted: !!r.deleted }))],
    ['reading_sessions', 'user_id,session_id', Object.values(d.sessions).filter(r => has(r.key)).map(r => ({ user_id: user, session_id: r.id, title_id: id(r.key), started_at: r.start, seconds: Math.min(86400, Math.round(r.seconds)), updated_at: r.updatedAt }))],
    ['custom_lists', 'user_id,list_id', Object.values(d.lists).map(l => ({ user_id: user, list_id: l.id, name: l.name, updated_at: l.updatedAt, deleted: !!l.deleted }))],
    ['custom_list_items', 'user_id,list_id,title_id', Object.values(d.lists).flatMap(l => Object.entries(l.items).filter(([k]) => has(k)).map(([k, i]) => ({ user_id: user, list_id: l.id, title_id: id(k), updated_at: i.updatedAt, deleted: !!i.deleted })))],
    ['notifications', 'user_id,note_id', Object.values(d.notes).map(n => ({ user_id: user, note_id: n.id, kind: n.kind, message: n.message, title_key: n.key ?? null, created_at: n.at, updated_at: n.updatedAt, read: n.read }))],
    ['user_preferences', 'user_id', updatedAt > epoch ? [{ user_id: user, data: prefs, updated_at: updatedAt }] : []],
  ] as [string, string, any[]][];
}

const iso = (s: string) => new Date(s).toISOString();
export function fromRows(rows: Record<string, any[]>): UserData {
  const d = emptyData();
  const key = new Map<string, string>();
  for (const r of rows.titles ?? []) {
    const { viewedAt, ...title } = r.data;
    d.titles[r.stable_key] = title; key.set(r.id, r.stable_key);
    if (viewedAt) d.views[r.stable_key] = viewedAt;
  }
  const ratings = new Map((rows.user_ratings ?? []).map(r => [r.title_id, r.rating]));
  const each = (name: string, fn: (r: any, k: string) => void) => (rows[name] ?? []).forEach(r => { const k = key.get(r.title_id); if (k) fn(r, k); });
  each('library_entries', (r, k) => { d.library[k] = { key: k, status: r.status ?? undefined, favorite: r.favorite, inLibrary: r.in_library, notes: r.notes, addedAt: iso(r.added_at), updatedAt: iso(r.updated_at), deleted: r.deleted, rating: ratings.get(r.title_id) ?? undefined } as LibEntry; });
  each('reading_progress', (r, k) => { d.progress[k] = { key: k, sourceId: r.source_key, chapterId: r.chapter_id, chapterNumber: r.chapter_number, page: r.page, totalPages: r.total_pages, lastCompleted: r.last_completed ?? undefined, updatedAt: iso(r.updated_at), deleted: r.deleted }; });
  each('reading_history', (r, k) => { d.reads[r.event_id] = { id: r.event_id, key: k, chapterNumber: r.chapter_number, sourceId: r.source_key, at: iso(r.read_at), updatedAt: iso(r.updated_at), deleted: r.deleted }; });
  each('reading_sessions', (r, k) => { d.sessions[r.session_id] = { id: r.session_id, key: k, start: iso(r.started_at), seconds: r.seconds, updatedAt: iso(r.updated_at) }; });
  for (const r of rows.custom_lists ?? []) d.lists[r.list_id] = { id: r.list_id, name: r.name, items: {}, updatedAt: iso(r.updated_at), deleted: r.deleted };
  each('custom_list_items', (r, k) => { if (d.lists[r.list_id]) d.lists[r.list_id].items[k] = { updatedAt: iso(r.updated_at), deleted: r.deleted }; });
  for (const r of rows.notifications ?? []) d.notes[r.note_id] = { id: r.note_id, kind: r.kind, message: r.message, key: r.title_key ?? undefined, at: iso(r.created_at), updatedAt: iso(r.updated_at), read: r.read };
  const p = rows.user_preferences?.[0];
  if (p) d.prefs = { ...d.prefs, ...(p.data as Prefs), updatedAt: iso(p.updated_at) };
  return d;
}

export async function pull(cfg: Config, a: Auth): Promise<UserData> {
  const tables = ['titles', 'library_entries', 'user_ratings', 'reading_progress', 'reading_history', 'reading_sessions', 'custom_lists', 'custom_list_items', 'notifications', 'user_preferences'];
  const rows: Record<string, any[]> = {};
  for (const t of tables) {
    rows[t] = [];
    const owner = t === 'titles' ? 'owner_id' : 'user_id';
    for (let offset = 0; ; offset += 1000) {
      const page = await call(cfg, `/rest/v1/${t}?select=*&${owner}=eq.${a.user.id}&limit=1000&offset=${offset}`, { token: a.access_token });
      rows[t].push(...page);
      if (page.length < 1000) break;
    }
  }
  return fromRows(rows);
}
export async function push(cfg: Config, a: Auth, d: UserData) {
  for (const [table, conflict, rows] of await toRows(d, a.user.id)) {
    for (let i = 0; i < rows.length; i += 200) {
      await call(cfg, `/rest/v1/${table}?on_conflict=${conflict}`, {
        method: 'POST', token: a.access_token, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows.slice(i, i + 200)),
      });
    }
  }
}
