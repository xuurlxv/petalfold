import React, { useEffect, useState } from 'react';
import { RATINGS, Prefs } from '../core/model';
import { mapChapter, sortChapters, toCsv } from '../core/logic';
import { allConnectors, connectorFor, isEnabled } from '../connectors';
import * as store from '../data/store';
import * as dl from '../data/downloads';
import { recover } from '../data/cloud';
import { Alert, Button, Card, Chip, Empty, Field, Heading, Link, inputCls, readerHref, titleHref, useAsync, useDownloads, useStore } from './kit';

const mb = (n: number) => `${(n / 1048576).toFixed(2)} MB`;

export function Downloads() {
  const list = useDownloads();
  const { data } = useStore();
  const usage = useAsync(async () => navigator.storage?.estimate?.(), [list.length]);
  return (
    <div className="space-y-3">
      <h1 className="font-display text-2xl">Downloads</h1>
      <p className="text-sm text-muted">{mb(list.reduce((s, d) => s + d.bytes, 0))} used by chapters{usage.data?.quota ? ` · about ${mb(usage.data.quota)} available to this app` : ''}. Downloads run while Petalfold is open and stay on this device.</p>
      {data.prefs.wifiOnly && dl.onWifi() !== true && <Alert>Wi-Fi only is on{dl.onWifi() === null ? ', and this browser cannot report the network type, so downloads are waiting' : ''}. Change it in Settings.</Alert>}
      {!list.length && <Empty title="No downloads">Only sources that permit offline reading show a download option.</Empty>}
      {list.map(d => (
        <Card key={d.id} className="flex flex-wrap items-center justify-between gap-2">
          <div><Link to={titleHref(d.titleKey)} className="font-display">{d.titleName}</Link><p className="text-xs text-muted">Chapter {d.chapter.number} · {d.state} {d.done}/{d.total || '?'} · {mb(d.bytes)}{d.error && ` · ${d.error}`}</p><progress className="h-1.5 w-48" max={d.total || 1} value={d.done} /></div>
          <div className="flex gap-2">
            {d.state === 'done' && <Link to={readerHref(d.titleKey, d.chapter)} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-white">Read</Link>}
            {(d.state === 'active' || d.state === 'queued') && <Button onClick={() => dl.pause(d.id)}>Pause</Button>}
            {(d.state === 'paused' || d.state === 'error') && <Button onClick={() => dl.resume(d.id)}>Resume</Button>}
            <Button onClick={() => dl.remove(d.id)}>{d.state === 'done' ? 'Delete' : 'Cancel'}</Button>
          </div>
        </Card>
      ))}
    </div>
  );
}

/** Check followed titles for chapters newer than what was seen. Also used by the automatic check. */
export async function checkFollowed(onlySource?: string, onlyKey?: string) {
  const d = store.getState().data;
  const follow = Object.values(d.library).filter(e => !e.deleted && (e.favorite || e.status === 'reading') && (!onlyKey || e.key === onlyKey));
  let found = 0; const errors: string[] = [];
  for (const e of follow) {
    for (const s of d.titles[e.key]?.sources ?? []) {
      const c = connectorFor(s.sourceId, d.prefs);
      if (!c?.caps.updates || !isEnabled(c, d.prefs) || (onlySource && c.id !== onlySource)) continue;
      try {
        const latest = sortChapters(await c.chapters!(s.externalId, d.prefs.language), true)[0];
        if (!latest?.number) continue;
        const seenKey = `pf-seen:${e.key}:${c.id}`;
        const seen = localStorage.getItem(seenKey);
        if (seen && Number(latest.number) > Number(seen)) { store.notify('chapter', `Chapter ${latest.number} of ${d.titles[e.key].title} is out`, e.key, `chapter|${e.key}|${latest.number}`); found++; }
        localStorage.setItem(seenKey, latest.number);
        await new Promise(r => setTimeout(r, 300));
      } catch (err: any) { errors.push(`${d.titles[e.key].title}: ${err.message}`); }
    }
  }
  localStorage.setItem('pf-checked', new Date().toISOString());
  return { found, errors, checked: follow.length };
}

export function Notifications() {
  const { data } = useStore();
  const [status, setStatus] = useState('');
  const list = Object.values(data.notes).sort((a, b) => b.at.localeCompare(a.at));
  const health = useAsync(async () => (await fetch('/api/health')).json(), []);
  const last = localStorage.getItem('pf-checked');
  return (
    <div className="space-y-3">
      <Heading aside={<div className="flex gap-2"><Button onClick={async () => { setStatus('Checking…'); const r = await checkFollowed(); setStatus(`Checked ${r.checked} followed titles, ${r.found} new.${r.errors.length ? ` Errors: ${r.errors.join('; ')}` : ''}`); }}>Check for updates</Button><Button onClick={() => store.markRead(list.filter(n => !n.read).map(n => n.id))}>Mark all read</Button></div>}>Notifications</Heading>
      <p className="text-xs text-muted">Last check on this device: {last ? new Date(last).toLocaleString() : 'never'}. {health.data?.scheduler ? 'A server scheduler is configured for signed-in accounts.' : 'No background scheduler is configured, so updates are checked only while the app is open.'}</p>
      {status && <p role="status" className="text-sm text-accent">{status}</p>}
      {!list.length && <Empty title="All quiet">New chapters and download or sync results appear here.</Empty>}
      {list.map(n => <Card key={n.id} className={n.read ? 'opacity-60' : ''}><p className="text-sm">{n.message}</p><p className="text-xs text-muted">{new Date(n.at).toLocaleString()} {n.key && <Link to={titleHref(n.key)} onClick={() => store.markRead([n.id])} className="underline">Open title</Link>}</p></Card>)}
    </div>
  );
}

type Health = { ok: boolean; at: string; error?: string };
const readHealth = (): Record<string, Health> => { try { return JSON.parse(localStorage.getItem('pf-health') ?? '{}'); } catch { return {}; } };
export function Sources() {
  const { data } = useStore();
  const p = data.prefs;
  const [health, setHealth] = useState(readHealth);
  const [form, setForm] = useState({ name: '', feedUrl: '' });
  const [msg, setMsg] = useState('');
  const test = async (id: string) => {
    let r: Health;
    try { await connectorFor(id, store.getState().data.prefs)!.test(); r = { ok: true, at: new Date().toISOString() }; }
    catch (e: any) { r = { ok: false, at: new Date().toISOString(), error: e.message }; }
    setHealth(h => { const next = { ...h, [id]: r.ok ? r : { ...r, at: h[id]?.at ?? '' } }; localStorage.setItem('pf-health', JSON.stringify(next)); return next; });
  };
  const toggle = (id: string) => {
    const custom = p.customSources.find(s => s.id === id);
    if (custom) store.setPrefs({ customSources: p.customSources.map(s => (s.id === id ? { ...s, enabled: !s.enabled } : s)) });
    else store.setPrefs({ disabledSources: p.disabledSources.includes(id) ? p.disabledSources.filter(x => x !== id) : [...p.disabledSources, id] });
  };
  return (
    <div className="space-y-3">
      <Heading aside={<Button onClick={() => allConnectors(p).filter(c => c.search).forEach(c => test(c.id))}>Test all</Button>}>Sources</Heading>
      {allConnectors(p).map(c => { const h = health[c.id]; const on = isEnabled(c, p); return (
        <Card key={c.id}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-display">{c.name}{c.sample && ' (sample)'}</h3>
            <div className="flex gap-2">
              {c.search && <Button onClick={() => toggle(c.id)}>{on ? 'Disable' : 'Enable'}</Button>}
              {c.search && <Button onClick={() => test(c.id)}>Test</Button>}
              {c.caps.updates && <Button onClick={async () => { const r = await checkFollowed(c.id); setMsg(`${c.name}: ${r.found} new chapters. ${r.errors.join('; ')}`); }}>Refresh followed</Button>}
              {p.customSources.some(s => s.id === c.id) && <Button onClick={() => confirm(`Remove ${c.name}?`) && store.setPrefs({ customSources: p.customSources.filter(s => s.id !== c.id) })}>Remove</Button>}
            </div></div>
          <p className="text-xs text-muted">{c.about}</p>
          <div className="mt-2 flex flex-wrap gap-1">{Object.entries(c.caps).map(([k, v]) => <span key={k} className={`rounded-full border border-line px-2 py-0.5 text-[11px] ${v ? 'bg-blush' : 'text-muted line-through'}`}>{k}</span>)}</div>
          <p className="mt-1 text-xs">{!c.search ? 'Link only' : !on ? 'Disabled' : !h ? 'Not tested' : h.ok ? `Connected · last success ${new Date(h.at).toLocaleString()}` : `Error: ${h.error}${h.at ? ` · last success ${new Date(h.at).toLocaleString()}` : ''}`}</p>
        </Card>); })}
      {msg && <p role="status" className="text-sm text-accent">{msg}</p>}
      <Card>
        <Heading>Add a custom feed</Heading>
        <p className="mb-2 text-xs text-muted">A JSON file in Petalfold feed format (see README), served over https with CORS enabled. An ordinary website address will not work. Only add feeds you have the right to use.</p>
        <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); if (!/^https:\/\//i.test(form.feedUrl)) return setMsg('Feed URL must start with https://'); const id = `feed-${Date.now().toString(36)}`; store.setPrefs({ customSources: [...p.customSources, { id, name: form.name.trim() || 'My feed', feedUrl: form.feedUrl.trim(), enabled: true }] }); setForm({ name: '', feedUrl: '' }); setTimeout(() => test(id), 0); }}>
          <input aria-label="Source name" className={inputCls} placeholder="Name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
          <input aria-label="Feed URL" className={`${inputCls} min-w-52 flex-1`} placeholder="https://…/feed.json" value={form.feedUrl} onChange={e => setForm({ ...form, feedUrl: e.target.value })} />
          <Button kind="primary" type="submit">Add source</Button>
        </form>
      </Card>
    </div>
  );
}

function Account() {
  const s = useStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setMsg(''); try { await fn(); } catch (e: any) { setMsg(e.message); } setBusy(false); };
  if (!s.config) return <Card><Heading>Account</Heading><p className="text-sm text-muted">Guest mode. Accounts and cloud sync need Supabase keys, which are not set on this deployment (see README).</p></Card>;
  if (s.auth) return (
    <Card className="space-y-3"><Heading>Account</Heading>
      <p className="text-sm">{s.auth.user.email}</p>
      <p className="text-sm text-muted">Sync: {s.sync.state}{s.sync.at && ` · last ${new Date(s.sync.at).toLocaleString()}`}{s.sync.error && ` · ${s.sync.error}`}</p>
      {s.guestPending && <Alert>This device has guest data. <Button onClick={() => run(store.migrateGuest)}>Move it into my account</Button></Alert>}
      {s.recovery && <Alert>Choose a new password below.</Alert>}
      <div className="flex flex-wrap gap-2"><input type="password" aria-label="New password" className={inputCls} placeholder="New password" value={password} onChange={e => setPassword(e.target.value)} />
        <Button disabled={busy || password.length < 8} onClick={() => run(async () => { await store.changePassword(password); setPassword(''); setMsg('Password updated'); })}>Change password</Button></div>
      <div className="flex gap-2"><Button onClick={() => run(store.syncNow)}>Sync now</Button><Button onClick={() => run(store.logout)}>Log out</Button></div>
      {msg && <p role="status" className="text-sm text-accent">{msg}</p>}
    </Card>);
  return (
    <Card><Heading>Account</Heading>
      <p className="mb-2 text-sm text-muted">Optional. Sign in to sync between devices.</p>
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); run(() => store.login(email, password)); }}>
        <input type="email" required aria-label="Email" autoComplete="email" className={inputCls} placeholder="Email" value={email} onChange={e => setEmail(e.target.value)} />
        <input type="password" required minLength={8} aria-label="Password" autoComplete="current-password" className={inputCls} placeholder="Password (8+)" value={password} onChange={e => setPassword(e.target.value)} />
        <Button kind="primary" type="submit" disabled={busy}>Log in</Button>
        <Button disabled={busy || !email || password.length < 8} onClick={() => run(async () => { if (!(await store.register(email, password))) setMsg('Check your email to confirm your account, then log in.'); })}>Create account</Button>
        <Button kind="ghost" disabled={busy || !email} onClick={() => run(async () => { await recover(s.config!, email, location.origin + '/settings'); setMsg('If that address has an account, a reset link is on its way.'); })}>Forgot password</Button>
      </form>
      {msg && <p role="status" className="mt-2 text-sm text-accent">{msg}</p>}
    </Card>
  );
}

function download(name: string, type: string, body: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function Settings() {
  const { data } = useStore();
  const p = data.prefs;
  const [msg, setMsg] = useState('');
  const [tags, setTags] = useState(p.excludedTags.join(', '));
  useEffect(() => setTags(p.excludedTags.join(', ')), [p.excludedTags.join()]);
  const select = (label: string, key: keyof Prefs, options: [string | number, string][]) => (
    <Field label={label}><select className={inputCls} value={p[key] as string} onChange={e => store.setPrefs({ [key]: typeof options[0][0] === 'number' ? Number(e.target.value) : e.target.value })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
  );
  const check = (label: string, on: boolean, set: (v: boolean) => void) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={on} onChange={e => set(e.target.checked)} />{label}</label>;
  const flip = (list: string[], x: string, on: boolean) => (on ? [...list, x] : list.filter(y => y !== x));
  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl">Settings</h1>
      <Account />
      <Card className="space-y-3"><Heading>Profile and appearance</Heading>
        <Field label="Display name"><input className={inputCls} maxLength={80} value={p.name} onChange={e => store.setPrefs({ name: e.target.value })} /></Field>
        {select('Theme', 'theme', [['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']])}
        <div className="flex flex-wrap gap-2">{[['Rose', '#b4476b'], ['Lavender', '#7357b8'], ['Plum', '#8d3f7d'], ['Sage', '#47735c'], ['Ink blue', '#3d65a5']].map(([n, c]) => <Chip key={c} on={p.accent === c} onClick={() => store.setPrefs({ accent: c })}>{n}</Chip>)}
          <input type="color" aria-label="Custom accent" value={p.accent} onChange={e => store.setPrefs({ accent: e.target.value })} /></div>
      </Card>
      <Card className="grid gap-3 sm:grid-cols-2"><div className="sm:col-span-2"><Heading>Reader and library</Heading></div>
        {select('Reading mode', 'readerMode', [['vertical', 'Vertical scroll'], ['paged', 'Paged']])}
        {select('Direction', 'direction', [['ltr', 'Left to right'], ['rtl', 'Right to left']])}
        {select('Image fit', 'fit', [['width', 'Fit width'], ['height', 'Fit height'], ['original', 'Original']])}
        {select('Library view', 'view', [['grid', 'Grid'], ['list', 'List']])}
        {select('Chapter language', 'language', [['en', 'English'], ['ko', 'Korean'], ['es', 'Spanish'], ['fr', 'French'], ['pt-br', 'Portuguese (BR)'], ['id', 'Indonesian']])}
        {select('Automatic update check', 'updateHours', [[0, 'Off'], [3, 'Every 3 hours'], [12, 'Every 12 hours'], [24, 'Daily']])}
      </Card>
      <Card className="space-y-2"><Heading>Content filters</Heading>
        {RATINGS.map(r => <div key={r} className="flex flex-wrap items-center gap-4"><span className="w-28 text-sm font-semibold">{r === 'unknown' ? 'Unrated' : r}</span>
          {check('Hide', p.hiddenRatings.includes(r), v => store.setPrefs({ hiddenRatings: flip(p.hiddenRatings, r, v) as Prefs['hiddenRatings'] }))}
          {check('Blur cover', p.blurRatings.includes(r), v => store.setPrefs({ blurRatings: flip(p.blurRatings, r, v) as Prefs['blurRatings'] }))}</div>)}
        <Field label="Excluded tags (comma separated)"><input className={inputCls} value={tags} onChange={e => setTags(e.target.value)} onBlur={() => store.setPrefs({ excludedTags: tags.split(',').map(x => x.trim()).filter(Boolean) })} /></Field>
        <p className="text-xs text-muted">Unrated titles are not assumed to be suitable for everyone. These filters are a preference, not a parental control.</p>
      </Card>
      <Card className="space-y-2"><Heading>Notifications and downloads</Heading>
        {(['chapter', 'download', 'sync', 'app'] as const).map(k => <div key={k}>{check(`${k[0].toUpperCase()}${k.slice(1)} notifications`, p.notify[k], v => store.setPrefs({ notify: { ...p.notify, [k]: v } }))}</div>)}
        {check('Download on Wi-Fi only', p.wifiOnly, v => { store.setPrefs({ wifiOnly: v }); void dl.pump(); })}
        {select('Delete read downloads after', 'cleanupDays', [[0, 'Never'], [1, '1 day'], [7, '7 days'], [30, '30 days']])}
      </Card>
      <Card className="space-y-3"><Heading>Sources, privacy and data</Heading>
        <p className="text-sm"><Link to="/sources" className="text-accent underline">Manage sources</Link></p>
        {check('Record reading history and statistics', p.recordHistory, v => store.setPrefs({ recordHistory: v }))}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => download('petalfold-export.json', 'application/json', JSON.stringify(data, null, 2))}>Export JSON</Button>
          <Button onClick={() => download('petalfold-library.csv', 'text/csv', toCsv(data))}>Export CSV</Button>
          <label className="inline-flex cursor-pointer items-center rounded-full border border-line px-4 py-2 text-sm font-semibold">Import JSON<input type="file" accept="application/json" className="sr-only" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; try { if (f.size > 10e6) throw new Error('File is too large'); store.importData(JSON.parse(await f.text())); setMsg('Imported'); } catch (err: any) { setMsg(err.message); } e.target.value = ''; }} /></label>
          <Button onClick={() => confirm('Erase the library stored in this browser for the current profile? Cloud data is not deleted.') && store.eraseLocal()}>Erase local data</Button>
        </div>
        {msg && <p role="status" className="text-sm text-accent">{msg}</p>}
        {p.reports.length > 0 && <div><p className="text-xs font-bold text-muted">Your metadata reports</p>{p.reports.map((r, i) => <p key={i} className="text-xs">{data.titles[r.key]?.title ?? r.key}: {r.text}</p>)}</div>}
      </Card>
    </div>
  );
}
