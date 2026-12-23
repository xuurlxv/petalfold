/** Server handlers as plain Request -> Response, shared by the Next.js route and the local test server. */
export interface Env { SUPABASE_URL?: string; SUPABASE_SERVICE_ROLE_KEY?: string; CRON_SECRET?: string; CONTACT?: string }

const MD = 'https://api.mangadex.org';
// Only these read-only MangaDex paths can be reached through the proxy.
const MD_PATHS = [/^manga$/, /^manga\/tag$/, /^manga\/[0-9a-f-]{36}\/feed$/, /^statistics\/manga$/, /^at-home\/server\/[0-9a-f-]{36}$/];
export const mdAllowed = (path: string) => MD_PATHS.some(r => r.test(path));
export function imageAllowed(raw: string): URL | null {
  try {
    const u = new URL(raw);
    const ok = u.protocol === 'https:' && !u.port && !u.username && (u.hostname === 'uploads.mangadex.org' || u.hostname.endsWith('.mangadex.network'));
    return ok ? u : null;
  } catch { return null; }
}

// Per-instance limiter. Serverless instances do not share it; use a shared store for strict limits.
const hits = new Map<string, number[]>();
export function limited(key: string, max: number, windowMs = 60_000, now = Date.now()) {
  const list = (hits.get(key) ?? []).filter(t => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length > max;
}

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const agent = (env: Env) => ({ 'user-agent': `Petalfold/1.0 (${env.CONTACT ?? 'personal reader'})` });

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\//, '');
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  if (req.method !== 'GET') return reply({ error: 'Method not allowed' }, 405);
  try {
    if (path === 'health') {
      return reply({ ok: true, scheduler: !!(env.CRON_SECRET && env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) });
    }
    if (path.startsWith('md/')) {
      const target = path.slice(3);
      if (!mdAllowed(target)) return reply({ error: 'Path not allowed' }, 403);
      if (limited(`md:${ip}`, 120) || limited('md:all', 240, 60_000)) return reply({ error: 'Slow down' }, 429);
      if (target.startsWith('at-home') && limited('athome', 38)) return reply({ error: 'Chapter limit reached, wait a minute' }, 429);
      const res = await fetch(`${MD}/${target}${url.search}`, { headers: agent(env) });
      const cache = target.startsWith('at-home') ? 'no-store' : 'public, max-age=120';
      return new Response(res.body, { status: res.status, headers: { 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': cache } });
    }
    if (path === 'img') {
      const u = imageAllowed(url.searchParams.get('u') ?? '');
      if (!u) return reply({ error: 'Image host not allowed' }, 403);
      if (limited(`img:${ip}`, 600)) return reply({ error: 'Slow down' }, 429);
      const started = Date.now();
      const res = await fetch(u, { headers: agent(env), redirect: 'error' });
      const type = res.headers.get('content-type') ?? '';
      const body = await res.arrayBuffer();
      const ok = res.ok && type.startsWith('image/') && !type.includes('svg');
      // MangaDex@Home asks clients to report node health
      if (u.hostname.endsWith('.mangadex.network') && !u.hostname.endsWith('.mangadex.org')) {
        fetch('https://api.mangadex.network/report', {
          method: 'POST', headers: { 'content-type': 'application/json', ...agent(env) },
          body: JSON.stringify({ url: u.href, success: ok, bytes: body.byteLength, duration: Date.now() - started, cached: res.headers.get('x-cache')?.startsWith('HIT') ?? false }),
        }).catch(() => {});
      }
      if (!ok) return reply({ error: 'Image unavailable' }, 502);
      return new Response(body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff' } });
    }
    if (path === 'cron/check-updates') {
      if (!env.CRON_SECRET || req.headers.get('authorization') !== `Bearer ${env.CRON_SECRET}`) return reply({ error: 'Unauthorized' }, 401);
      return reply(await checkUpdates(env));
    }
    return reply({ error: 'Not found' }, 404);
  } catch (e) {
    console.error('[api]', path, e);
    return reply({ error: 'Upstream request failed' }, 502);
  }
}

/** Scheduled job: notify followers of new MangaDex chapters. Processes the least recently checked first. */
export async function checkUpdates(env: Env, batch = 40) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Supabase is not configured');
  const rest = async (q: string, init: RequestInit = {}) => {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${q}`, {
      ...init,
      headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY!, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json', ...(init.headers as object) },
    });
    if (!res.ok) throw new Error(`Database ${res.status}: ${await res.text()}`);
    return res.status === 204 || init.method ? null : res.json();
  };
  const rows: any[] = await rest(`followed_titles?order=last_checked.asc.nullsfirst&limit=${batch}`);
  let notified = 0, failed = 0;
  for (const row of rows) {
    const [source, id] = String(row.stable_key).split(':');
    if (source !== 'mangadex' || !/^[0-9a-f-]{36}$/.test(id)) continue;
    try {
      const s = new URLSearchParams({ limit: '1', 'order[chapter]': 'desc' });
      s.append('translatedLanguage[]', row.language ?? 'en');
      const res = await fetch(`${MD}/manga/${id}/feed?${s}`, { headers: agent(env) });
      if (res.status === 429) break; // respect the source; try again next run
      if (!res.ok) throw new Error(String(res.status));
      const latest: string | undefined = (await res.json()).data[0]?.attributes?.chapter;
      const filter = `user_id=eq.${row.user_id}&title_id=eq.${row.title_id}`;
      if (latest && row.last_notified && Number(latest) > Number(row.last_notified)) {
        const now = new Date().toISOString();
        await rest('notifications?on_conflict=user_id,note_id', {
          method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' },
          body: JSON.stringify([{ user_id: row.user_id, note_id: `chapter|${row.stable_key}|${latest}`, kind: 'chapter', message: `Chapter ${latest} of ${row.name} is out`, title_key: row.stable_key, created_at: now, updated_at: now, read: false }]),
        });
        notified++;
      }
      await rest(`library_entries?${filter}`, { method: 'PATCH', body: JSON.stringify({ last_notified: latest ?? row.last_notified, last_checked: new Date().toISOString() }) });
    } catch (e) { failed++; console.error('[cron]', row.stable_key, e); }
    await new Promise(r => setTimeout(r, 300));
  }
  await rest('source_sync_logs', { method: 'POST', body: JSON.stringify([{ source_key: 'mangadex', ok: failed === 0, detail: `checked ${rows.length}, notified ${notified}, failed ${failed}` }]) });
  return { checked: rows.length, notified, failed };
}
