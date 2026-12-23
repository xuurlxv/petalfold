import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, emptyQuery, Title, Chapter } from '../src/core/model';
import { dedupe, filterTitles, mapChapter, mergeData, recommend, stats, toCsv } from '../src/core/logic';
import { mapMangaDex, mangadex, parseFeed } from '../src/connectors';
import { handle, imageAllowed, limited, mdAllowed, checkUpdates } from '../src/server/api';

const t = (key: string, o: Partial<Title> = {}): Title => ({ key, title: key, altTitles: [], synopsis: '', authors: [], artists: [], genres: [], tags: [], format: 'Manhwa', status: 'ongoing', contentRating: 'safe', translations: [], sources: [{ sourceId: key.split(':')[0], externalId: key }], ...o });

test('duplicates across sources merge; lookalikes do not', () => {
  const a = t('a:1', { title: 'Moon Garden', authors: ['Kim'] });
  assert.equal(dedupe([a, t('b:1', { title: 'moon-garden!', authors: ['Kim'] })])[0].sources.length, 2);
  assert.equal(dedupe([a, t('b:2', { title: 'Moon Garden', authors: ['Park'] })]).length, 2);
  assert.equal(dedupe([a, t('a:2', { title: 'Moon Garden', authors: ['Kim'] })]).length, 2);
  assert.equal(dedupe([t('a:3', { title: 'Same' }), t('b:3', { title: 'Same' })]).length, 2, 'title alone is not enough');
});
test('filters combine, include and exclude', () => {
  const list = [t('a:1', { genres: ['Romance'], tags: ['Magic'], status: 'completed', year: 2022 }), t('a:2', { genres: ['Romance', 'Horror'], status: 'completed', year: 2022 }), t('a:3', { genres: ['Action'] })];
  const out = filterTitles(list, { ...emptyQuery(), include: ['Romance'], exclude: ['Horror'], statuses: ['completed'], yearFrom: 2021 });
  assert.deepEqual(out.map(x => x.key), ['a:1']);
  assert.equal(filterTitles(list, { ...emptyQuery(), text: 'magic' }).length, 1);
});
test('chapter mapping never silently substitutes', () => {
  const list = ['1', '2', '4'].map(n => ({ id: n, sourceId: 's', number: n, language: 'en' } as Chapter));
  assert.equal(mapChapter('2.0', list).exact?.id, '2');
  const miss = mapChapter('3', list);
  assert.equal(miss.exact, undefined); assert.equal(miss.nearest?.id, '2');
});
test('merge keeps newest position and furthest completion', () => {
  const a = emptyData(), b = emptyData();
  const p = { key: 'k', sourceId: 's', chapterId: 'c', page: 0, totalPages: 4 };
  a.progress.k = { ...p, chapterNumber: '9', lastCompleted: '8', updatedAt: '2026-01-01' };
  b.progress.k = { ...p, chapterNumber: '2', lastCompleted: '1', updatedAt: '2026-02-01' };
  const m = mergeData(a, b).progress.k;
  assert.equal(m.chapterNumber, '2'); assert.equal(m.lastCompleted, '8');
  assert.deepEqual(mergeData(a, a), a, 'idempotent');
});
test('statistics count completions only; recommendations explain', () => {
  const d = emptyData();
  d.titles['a:1'] = t('a:1', { genres: ['Romance'], title: 'Liked' });
  d.views['a:1'] = new Date().toISOString();
  assert.equal(stats(d).chapters, 0);
  d.reads.x = { id: 'x', key: 'a:1', chapterNumber: '1', sourceId: 'a', at: new Date().toISOString(), updatedAt: '' };
  assert.equal(stats(d).chapters, 1); assert.equal(stats(d).streak, 1);
  d.library['a:1'] = { key: 'a:1', favorite: true, inLibrary: true, notes: '=cmd()', addedAt: '', updatedAt: '' };
  assert.match(recommend(d, [t('a:2', { genres: ['Romance'] })])[0].reason, /Romance with Liked/);
  assert.match(toCsv(d), /"'=cmd\(\)"/);
});
test('feed permissions are opt-in and unsafe URLs dropped', () => {
  const src = { id: 'feed-1', name: 'F', feedUrl: 'https://x.test/f.json', enabled: true };
  const raw = { petalfoldFeed: 1, titles: [{ id: 'a', title: 'A', cover: 'javascript:alert(1)', chapters: [{ number: 1, url: 'https://x.test/1', pages: ['https://x.test/p.png'] }] }] };
  const closed = parseFeed(raw, src);
  assert.equal(closed.titles[0].cover, undefined);
  assert.equal(closed.titles[0].contentRating, 'unknown');
  assert.equal(closed.chapters.get('a')![0].pages.length, 0);
  assert.equal(parseFeed({ ...raw, permissions: { inAppReading: true } }, src).chapters.get('a')![0].pages.length, 1);
  assert.throws(() => parseFeed({ titles: [] }, src));
});
test('MangaDex mapping and search parameters (fixture)', async () => {
  const fixture = { id: 'u1', attributes: { title: { en: 'T' }, altTitles: [{ ko: '제목' }], originalLanguage: 'ko', status: 'ongoing', contentRating: 'safe', tags: [{ attributes: { name: { en: 'Romance' }, group: 'genre' } }] }, relationships: [{ type: 'author', attributes: { name: 'A' } }, { type: 'cover_art', attributes: { fileName: 'c.jpg' } }] };
  const m = mapMangaDex(fixture);
  assert.equal(m.format, 'Manhwa'); assert.deepEqual(m.genres, ['Romance']); assert.match(m.cover!, /^\/api\/img\?u=/);
  const seen: string[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (u: string) => { seen.push(decodeURIComponent(u)); return Response.json(u.includes('statistics') ? { statistics: {} } : { data: [fixture] }); }) as any;
  try { await mangadex.search!({ ...emptyQuery(), formats: ['Manhwa'], text: 'x' }, emptyData().prefs); } finally { globalThis.fetch = real; }
  assert.match(seen[0], /originalLanguage\[\]=ko/); assert.match(seen[0], /title=x/); assert.doesNotMatch(seen[0], /contentRating\[\]=erotica/);
});
test('proxy only reaches allowed paths and hosts', async () => {
  assert.ok(mdAllowed('manga')); assert.ok(!mdAllowed('auth/login')); assert.ok(!mdAllowed('manga/../user'));
  assert.ok(imageAllowed('https://uploads.mangadex.org/covers/a.jpg'));
  for (const u of ['http://uploads.mangadex.org/a', 'https://evil.com/a', 'https://uploads.mangadex.org.evil.com/a', 'https://127.0.0.1/a', 'https://u@uploads.mangadex.org/a', 'nonsense']) assert.equal(imageAllowed(u), null, u);
  assert.equal((await handle(new Request('http://x/api/md/user/me'), {})).status, 403);
  assert.equal((await handle(new Request('http://x/api/img?u=https://evil.com/x'), {})).status, 403);
  assert.equal((await handle(new Request('http://x/api/cron/check-updates'), { CRON_SECRET: 's' })).status, 401);
  for (let i = 0; i < 3; i++) limited('k', 3, 1000, 0);
  assert.ok(limited('k', 3, 1000, 0)); assert.ok(!limited('k', 3, 1000, 5000));
});
test('scheduled update job notifies only on a newer chapter (stubbed network)', async () => {
  const writes: string[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (u: string, init?: any) => {
    if (u.includes('followed_titles')) return Response.json([{ user_id: 'u', title_id: 't', stable_key: 'mangadex:00000000-0000-0000-0000-000000000000', name: 'N', last_notified: '3' }]);
    if (u.includes('api.mangadex.org')) return Response.json({ data: [{ attributes: { chapter: '4' } }] });
    writes.push(`${init.method} ${u.split('/rest/v1/')[1]} ${init.body}`); return new Response(null, { status: 201 });
  }) as any;
  try { assert.deepEqual(await checkUpdates({ SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'k' }), { checked: 1, notified: 1, failed: 0 }); } finally { globalThis.fetch = real; }
  assert.ok(writes.some(w => w.startsWith('POST notifications') && w.includes('Chapter 4')));
});
