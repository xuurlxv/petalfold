import { Capabilities, Chapter, CustomSource, Prefs, Query, Rating, RATINGS, Title } from '../core/model';

export interface Connector {
  id: string; name: string; about: string; caps: Capabilities; sample?: boolean; homepage?: string;
  search?(q: Query, p: Prefs): Promise<Title[]>;
  getTitle?(externalId: string): Promise<Title>;
  chapters?(externalId: string, language: string): Promise<Chapter[]>;
  pages?(chapter: Chapter): Promise<string[]>;
  /** For link-only sources: where to send the reader. */
  searchUrl?(text: string): string;
  test(): Promise<void>;
}
const caps = (on: (keyof Capabilities)[]): Capabilities => ({
  search: false, metadata: false, chapters: false, pages: false, updates: false, download: false, external: false,
  ...Object.fromEntries(on.map(k => [k, true])),
});

async function json(url: string): Promise<any> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Source answered ${res.status}`);
  return res.json();
}

/* ---------- MangaDex (official public API, reached through /api) ---------- */
const TAG_ALIAS: Record<string, string> = { 'Sci-Fi': 'Sci-Fi', "Boys' Love": "Boys' Love", "Girls' Love": "Girls' Love", 'Full Color': 'Full Color', 'School Life': 'School Life' };
const FORMAT_LANG: Record<string, string> = { Manhwa: 'ko', Manga: 'ja', Manhua: 'zh' };
let tagIds: Map<string, string> | null = null;
async function loadTags() {
  if (!tagIds) {
    const r = await json('/api/md/manga/tag');
    tagIds = new Map(r.data.map((t: any) => [t.attributes.name.en, t.id]));
  }
  return tagIds!;
}
const pick = (o: Record<string, string> | undefined) => o?.en ?? Object.values(o ?? {})[0] ?? '';
const proxied = (u: string) => `/api/img?u=${encodeURIComponent(u)}`;

export function mapMangaDex(m: any): Title {
  const a = m.attributes, rel = (type: string) => (m.relationships ?? []).filter((r: any) => r.type === type);
  const lang: string = a.originalLanguage;
  const tags: { name: string; group: string }[] = (a.tags ?? []).map((t: any) => ({ name: t.attributes.name.en, group: t.attributes.group }));
  const cover = rel('cover_art')[0]?.attributes?.fileName;
  const demo = a.publicationDemographic;
  return {
    key: `mangadex:${m.id}`, title: pick(a.title), altTitles: (a.altTitles ?? []).map(pick),
    cover: cover ? proxied(`https://uploads.mangadex.org/covers/${m.id}/${cover}.512.jpg`) : undefined,
    synopsis: pick(a.description), authors: rel('author').map((r: any) => r.attributes?.name).filter(Boolean),
    artists: rel('artist').map((r: any) => r.attributes?.name).filter(Boolean),
    genres: tags.filter(t => t.group === 'genre').map(t => t.name),
    tags: tags.filter(t => t.group !== 'genre').map(t => TAG_ALIAS[t.name] ?? t.name),
    format: lang === 'ko' ? 'Manhwa' : lang === 'ja' ? 'Manga' : lang?.startsWith('zh') ? 'Manhua' : 'Other',
    demographic: demo ? demo[0].toUpperCase() + demo.slice(1) : undefined,
    status: a.status ?? 'unknown', year: a.year ?? undefined,
    contentRating: RATINGS.includes(a.contentRating) ? (a.contentRating as Rating) : 'unknown',
    originalLanguage: lang, translations: a.availableTranslatedLanguages ?? [],
    createdAt: a.createdAt, updatedAt: a.updatedAt,
    sources: [{ sourceId: 'mangadex', externalId: m.id, url: `https://mangadex.org/title/${m.id}` }],
  };
}

async function mdList(params: URLSearchParams): Promise<Title[]> {
  for (const i of ['cover_art', 'author', 'artist']) params.append('includes[]', i);
  const list: Title[] = (await json(`/api/md/manga?${params}`)).data.map(mapMangaDex);
  if (list.length) {
    // real community numbers from MangaDex; absent when the call fails
    try {
      const s = new URLSearchParams(list.map(t => ['manga[]', t.sources[0].externalId]));
      const { statistics } = await json(`/api/md/statistics/manga?${s}`);
      for (const t of list) {
        const x = statistics[t.sources[0].externalId];
        t.follows = x?.follows ?? undefined;
        t.score = x?.rating?.bayesian ? Math.round(x.rating.bayesian * 5) / 10 : undefined; // 10 -> 5 stars
      }
    } catch { /* ratings are optional */ }
  }
  return list;
}

export const mangadex: Connector = {
  id: 'mangadex', name: 'MangaDex', homepage: 'https://mangadex.org',
  about: 'Official public API. Credit MangaDex and the scanlation group. No ads or paid features allowed. Chapters are mostly community uploads; offline download is turned off.',
  caps: caps(['search', 'metadata', 'chapters', 'pages', 'updates', 'external']),
  async search(q, p) {
    const s = new URLSearchParams({ limit: '32', hasAvailableChapters: 'true' });
    if (q.text) s.set('title', q.text);
    if (q.offset) s.set('offset', String(q.offset));
    const order = { relevance: q.text ? 'relevance' : 'followedCount', popular: 'followedCount', updated: 'latestUploadedChapter', added: 'createdAt', score: 'rating', year: 'year', title: 'title' }[q.sort];
    s.set(`order[${order}]`, q.sort === 'title' ? 'asc' : 'desc');
    for (const f of q.formats) if (FORMAT_LANG[f]) s.append('originalLanguage[]', FORMAT_LANG[f]);
    for (const x of q.statuses) if (x !== 'unknown') s.append('status[]', x);
    const ratings = (q.ratings.length ? q.ratings : RATINGS).filter(r => r !== 'unknown' && !p.hiddenRatings.includes(r));
    for (const r of ratings) s.append('contentRating[]', r);
    s.append('availableTranslatedLanguage[]', p.language);
    const demo = ['Shoujo', 'Shounen', 'Josei', 'Seinen'];
    const include = q.include.filter(x => !demo.includes(x)), exclude = [...q.exclude, ...p.excludedTags];
    for (const d of q.include.filter(x => demo.includes(x))) s.append('publicationDemographic[]', d.toLowerCase());
    if (include.length || exclude.length) {
      const ids = await loadTags();
      // a tag MangaDex does not have cannot match anything there
      if (include.some(x => !ids.has(x))) return [];
      include.forEach(x => s.append('includedTags[]', ids.get(x)!));
      exclude.forEach(x => ids.has(x) && s.append('excludedTags[]', ids.get(x)!));
    }
    if (q.yearFrom && q.yearFrom === q.yearTo) s.set('year', String(q.yearFrom));
    return mdList(s);
  },
  async getTitle(id) {
    const [t] = await mdList(new URLSearchParams([['ids[]', id], ...RATINGS.slice(0, 4).map(r => ['contentRating[]', r])]));
    if (!t) throw new Error('Title is no longer available on MangaDex');
    return t;
  },
  async chapters(id, language) {
    const out: Chapter[] = [];
    for (let offset = 0; offset < 5000; offset += 500) {
      const s = new URLSearchParams({ limit: '500', offset: String(offset), 'order[chapter]': 'asc' });
      s.append('translatedLanguage[]', language);
      s.append('includes[]', 'scanlation_group');
      for (const r of RATINGS.slice(0, 4)) s.append('contentRating[]', r);
      const r = await json(`/api/md/manga/${id}/feed?${s}`);
      for (const c of r.data) out.push({
        id: c.id, sourceId: 'mangadex', number: c.attributes.chapter ?? '', title: c.attributes.title ?? undefined,
        language: c.attributes.translatedLanguage, publishedAt: c.attributes.publishAt,
        group: c.relationships?.find((x: any) => x.type === 'scanlation_group')?.attributes?.name,
        externalUrl: c.attributes.externalUrl ?? undefined, pageCount: c.attributes.pages,
      });
      if (offset + 500 >= r.total) break;
    }
    return out;
  },
  async pages(c) {
    const r = await json(`/api/md/at-home/server/${c.id}`);
    return r.chapter.data.map((f: string) => proxied(`${r.baseUrl}/data/${r.chapter.hash}/${f}`));
  },
  async test() { await json('/api/md/manga?limit=1'); },
};

/* ---------- Built-in sample shelf (original placeholder art, clearly labelled) ---------- */
const HUES = [340, 265, 24, 195, 150, 300];
const svg = (w: number, h: number, hue: number, lines: string[]) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="hsl(${hue},55%,86%)"/><circle cx="${w * 0.72}" cy="${h * 0.3}" r="${w * 0.24}" fill="hsl(${hue + 40},70%,93%)"/><path d="M0 ${h * 0.75} Q${w / 2} ${h * 0.58} ${w} ${h * 0.8} V${h} H0Z" fill="hsl(${hue},40%,72%)"/>${lines.map((l, i) => `<text x="50%" y="${h * 0.45 + i * w * 0.1}" text-anchor="middle" font-family="Georgia,serif" font-size="${w * 0.07}" fill="hsl(${hue},45%,22%)">${l}</text>`).join('')}</svg>`)}`;
type Seed = [string, string, string, string[], string[], Rating, number];
const SEEDS: Seed[] = [
  ['paper-garden', 'The Paper Garden', 'ongoing', ['Romance', 'Fantasy'], ['Slow Burn', 'Magic'], 'safe', 6],
  ['second-spring', 'A Second Spring', 'completed', ['Romance', 'Drama'], ['Regression', 'Second Chance'], 'safe', 4],
  ['moth-archive', 'The Moth Archive', 'hiatus', ['Mystery', 'Supernatural'], ['Hidden Identity'], 'suggestive', 3],
  ['tea-duchess', 'Tea with the Duchess', 'ongoing', ['Comedy', 'Historical', 'Romance'], ['Villainess', 'Royalty'], 'safe', 5],
  ['lantern-road', 'Lantern Road', 'completed', ['Adventure', 'Fantasy'], ['Dragons', 'Full Color'], 'safe', 4],
  ['quiet-orbit', 'Quiet Orbit', 'ongoing', ['Sci-Fi', 'Slice of Life'], ['Childhood Friends'], 'unknown', 3],
];
const sampleTitle = ([id, name, status, genres, tags, rating, n]: Seed, i: number): Title => ({
  key: `sample:${id}`, title: name, altTitles: [`Sample ${i + 1}`], cover: svg(400, 600, HUES[i], [...(name.match(/.{1,18}(\s|$)/g) ?? [name]).map(x => x.trim()), 'SAMPLE']),
  synopsis: 'Sample content for trying out the reader, library and downloads. It is not a real publication.',
  authors: ['Petalfold Samples'], artists: ['Petalfold Samples'], genres, tags, format: 'Manhwa', status, year: 2020 + i, contentRating: rating,
  translations: ['en'], chapterCount: n, sample: true, sources: [{ sourceId: 'sample', externalId: id }],
});
export const sample: Connector = {
  id: 'sample', name: 'Sample Shelf', sample: true,
  about: 'Placeholder titles bundled with the app so every feature can be tried. Not a live source.',
  caps: caps(['search', 'metadata', 'chapters', 'pages', 'download']),
  async search() { return SEEDS.map(sampleTitle); },
  async getTitle(id) {
    const i = SEEDS.findIndex(s => s[0] === id);
    if (i < 0) throw new Error('Unknown sample');
    return sampleTitle(SEEDS[i], i);
  },
  async chapters(id) {
    const s = SEEDS.find(x => x[0] === id);
    return Array.from({ length: s?.[6] ?? 0 }, (_, i) => ({ id: `${id}/${i + 1}`, sourceId: 'sample', number: String(i + 1), language: 'en', pageCount: 4 }));
  },
  async pages(c) {
    const [id, n] = c.id.split('/');
    const i = SEEDS.findIndex(s => s[0] === id);
    return [1, 2, 3, 4].map(p => svg(720, 1080, HUES[i] + p * 6, [SEEDS[i][1], `Chapter ${n} · Page ${p}`, 'sample page']));
  },
  async test() {},
};

/* ---------- Custom JSON feed (fetched by the browser, so the host must allow CORS) ---------- */
const httpsUrl = (u: unknown): string | undefined => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : undefined);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 100) : []);

export function parseFeed(raw: any, src: CustomSource) {
  if (!raw || raw.petalfoldFeed !== 1 || !Array.isArray(raw.titles)) throw new Error('Not a Petalfold feed (needs "petalfoldFeed": 1 and "titles")');
  const perms = { pages: raw.permissions?.inAppReading === true, download: raw.permissions?.offline === true };
  const chapters = new Map<string, (Chapter & { pages: string[] })[]>();
  const titles: Title[] = raw.titles.slice(0, 2000).filter((t: any) => typeof t?.id === 'string' && typeof t?.title === 'string').map((t: any) => {
    chapters.set(t.id, (Array.isArray(t.chapters) ? t.chapters : []).map((c: any) => ({
      id: `${t.id}/${String(c.id ?? c.number)}`, sourceId: src.id, number: String(c.number ?? ''), language: String(c.language ?? 'en'),
      externalUrl: perms.pages && c.pages?.length ? undefined : httpsUrl(c.url),
      pages: perms.pages ? strings(c.pages).filter(u => httpsUrl(u)) : [],
    })));
    return {
      key: `${src.id}:${t.id}`, title: t.title, altTitles: strings(t.altTitles), cover: httpsUrl(t.cover), synopsis: String(t.synopsis ?? ''),
      authors: strings(t.authors), artists: strings(t.artists), genres: strings(t.genres), tags: strings(t.tags), format: String(t.format ?? 'Other'),
      status: String(t.status ?? 'unknown'), year: Number(t.year) || undefined,
      contentRating: RATINGS.includes(t.contentRating) ? t.contentRating : 'unknown', translations: ['en'],
      chapterCount: chapters.get(t.id)!.length, sources: [{ sourceId: src.id, externalId: t.id, url: httpsUrl(t.url) }],
    } as Title;
  });
  return { titles, chapters, perms };
}

export function feedConnector(src: CustomSource): Connector {
  let cache: Promise<ReturnType<typeof parseFeed>> | null = null;
  const load = (fresh = false) => {
    if (!cache || fresh) {
      if (!httpsUrl(src.feedUrl)) return Promise.reject(new Error('Feed URL must start with https://'));
      cache = fetch(src.feedUrl, { credentials: 'omit' }).then(r => { if (!r.ok) throw new Error(`Feed answered ${r.status}`); return r.json(); }).then(j => parseFeed(j, src));
      cache.catch(() => { cache = null; });
    }
    return cache;
  };
  const connector: Connector = {
    id: src.id, name: src.name, about: `Custom feed: ${src.feedUrl}`,
    caps: caps(['search', 'metadata', 'chapters', 'updates', 'external']),
    async search() { return (await load()).titles; },
    async getTitle(id) { const t = (await load(true)).titles.find(x => x.sources[0].externalId === id); if (!t) throw new Error('Not in this feed'); return t; },
    async chapters(id) { const f = await load(); return (f.chapters.get(id) ?? []).map(({ pages, ...c }) => c); },
    async pages(c) {
      const f = await load();
      const found = f.chapters.get(c.id.split('/')[0])?.find(x => x.id === c.id);
      if (!found?.pages.length) throw new Error('This feed does not permit in-app reading for this chapter');
      return found.pages;
    },
    async test() {
      const f = await load(true);
      connector.caps.pages = f.perms.pages; connector.caps.download = f.perms.pages && f.perms.download;
    },
  };
  load().then(f => { connector.caps.pages = f.perms.pages; connector.caps.download = f.perms.pages && f.perms.download; }, () => {});
  return connector;
}

/* ---------- Link-only services: no integration, we only open their site ---------- */
const link = (id: string, name: string, homepage: string): Connector => ({
  id, name, homepage, about: 'No built-in integration. Opens the official site in a new tab; nothing is imported or tracked.',
  caps: caps(['external']), searchUrl: () => homepage, async test() {},
});
export const LINKS = [
  link('webtoon', 'WEBTOON', 'https://www.webtoons.com'),
  link('tapas', 'Tapas', 'https://tapas.io'),
  link('tappytoon', 'Tappytoon', 'https://www.tappytoon.com'),
  link('manta', 'Manta', 'https://manta.net'),
  link('lezhin', 'Lezhin Comics', 'https://www.lezhinus.com'),
];

const feeds = new Map<string, Connector>();
export function allConnectors(p: Prefs): Connector[] {
  const custom = p.customSources.map(s => {
    const k = `${s.id}|${s.feedUrl}|${s.name}`;
    if (!feeds.has(k)) feeds.set(k, feedConnector(s));
    return feeds.get(k)!;
  });
  return [mangadex, ...custom, sample, ...LINKS];
}
export const isEnabled = (c: Connector, p: Prefs) =>
  !p.disabledSources.includes(c.id) && p.customSources.find(s => s.id === c.id)?.enabled !== false;
export const connectorFor = (id: string, p: Prefs) => allConnectors(p).find(c => c.id === id);
