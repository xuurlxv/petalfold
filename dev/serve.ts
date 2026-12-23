/**
 * Local test server: static preview + the real /api handlers.
 * With TEST_DB set it also imitates Supabase: auth is a stand-in, but every data request runs
 * against a real Postgres with the real migrations, row level security and triggers.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { handle } from '../src/server/api';

const dist = path.resolve(import.meta.dirname, '../dist');
const port = Number(process.env.PORT ?? 4173);
const db = process.env.TEST_DB;
const users = new Map<string, { id: string; email: string; password: string }>();
const tokens = new Map<string, string>();

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ident = (s: string) => { if (!/^[a-z_]+$/.test(s)) throw new Error('bad identifier'); return s; };
export function sql(query: string) {
  return execFileSync('psql', [db!, '-qtAX', '-v', 'ON_ERROR_STOP=1'], { input: query, encoding: 'utf8', stdio: 'pipe', maxBuffer: 2e7 }).trim();
}
function rest(method: string, url: URL, body: string, uid: string) {
  const table = ident(url.pathname.split('/').pop()!);
  const as = `set role authenticated; select set_config('request.jwt.claim.sub', ${lit(uid)}, false) \\g /dev/null\n`;
  if (method === 'GET') {
    const where = [...url.searchParams].filter(([, v]) => v.startsWith('eq.')).map(([k, v]) => `${ident(k)} = ${lit(v.slice(3))}`);
    const q = `select coalesce(json_agg(t), '[]') from (select * from ${table} ${where.length ? `where ${where.join(' and ')}` : ''} limit ${Number(url.searchParams.get('limit') ?? 1000)} offset ${Number(url.searchParams.get('offset') ?? 0)}) t;`;
    return sql(as + q);
  }
  const rows = JSON.parse(body);
  const cols = Object.keys(rows[0]).map(ident);
  const conflict = url.searchParams.get('on_conflict')!.split(',').map(ident);
  const update = cols.filter(c => !conflict.includes(c)).map(c => `${c} = excluded.${c}`).join(', ');
  sql(`${as}insert into ${table} (${cols}) select ${cols} from json_populate_recordset(null::${table}, ${lit(body)}) on conflict (${conflict}) do update set ${update};`);
  return '';
}
function auth(url: URL, body: any, bearer: string) {
  const session = (u: { id: string; email: string }) => {
    const t = randomUUID(); tokens.set(t, u.id);
    return { access_token: t, refresh_token: u.email, expires_in: 3600, user: { id: u.id, email: u.email } };
  };
  const route = url.pathname.replace('/auth/v1/', '');
  if (route === 'signup') {
    if (users.has(body.email)) return [400, { msg: 'User already registered' }];
    const u = { id: randomUUID(), email: body.email, password: body.password };
    users.set(u.email, u); sql(`insert into auth.users (id) values (${lit(u.id)});`);
    return [200, session(u)];
  }
  if (route === 'token') {
    const u = users.get(body.email ?? body.refresh_token);
    if (!u || (body.email && u.password !== body.password)) return [400, { error_description: 'Invalid login credentials' }];
    return [200, session(u)];
  }
  if (route === 'logout') { tokens.delete(bearer); return [204, null]; }
  if (route === 'recover') return [200, {}];
  return [404, { msg: 'not found' }];
}

http.createServer(async (req, res) => {
  const url = new URL(req.url!, `http://localhost:${port}`);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString();
  const send = (status: number, type: string, data: string | Buffer) => { res.writeHead(status, { 'content-type': type }); res.end(data); };
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = await handle(new Request(url, { method: req.method, headers: req.headers as any }), {});
      return send(r.status, r.headers.get('content-type') ?? 'application/json', Buffer.from(await r.arrayBuffer()));
    }
    if (db && url.pathname.startsWith('/auth/v1/')) {
      const [status, out] = auth(url, body ? JSON.parse(body) : {}, (req.headers.authorization ?? '').slice(7));
      return send(status as number, 'application/json', out ? JSON.stringify(out) : '');
    }
    if (db && url.pathname.startsWith('/rest/v1/')) {
      const uid = tokens.get((req.headers.authorization ?? '').slice(7));
      if (!uid) return send(401, 'application/json', '{"message":"Not signed in"}');
      return send(req.method === 'GET' ? 200 : 201, 'application/json', rest(req.method!, url, body, uid));
    }
    if (url.pathname === '/config.js') return send(200, 'text/javascript', db ? `window.__SUPABASE__={url:location.origin,anonKey:'test-anon'}` : '');
    let file = path.join(dist, path.normalize(url.pathname));
    if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
    const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }[path.extname(file)] ?? 'application/octet-stream';
    send(200, type, fs.readFileSync(file));
  } catch (e: any) {
    console.error(e.stderr?.toString() || e.message);
    send(400, 'application/json', JSON.stringify({ message: String(e.stderr || e.message).slice(0, 300) }));
  }
}).listen(port, () => console.log(`http://localhost:${port}`));
