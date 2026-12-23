import { Chapter, Prefs, Query, Stamped, Title, UserData } from './model';

export const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Same work? Needs a shared title AND no conflicting evidence (format, creators, year). */
export function isSameTitle(a: Title, b: Title): boolean {
  if (a.sources.some(x => b.sources.some(y => x.sourceId === y.sourceId && x.externalId === y.externalId))) return true;
  // two different records on one source are different works there
  if (a.sources.some(x => b.sources.some(y => x.sourceId === y.sourceId))) return false;
  const names = new Set([a.title, ...a.altTitles].map(norm).filter(n => n.length > 1));
  if (![b.title, ...b.altTitles].some(n => names.has(norm(n)))) return false;
  if (a.format !== 'Other' && b.format !== 'Other' && a.format !== b.format) return false;
  const creators = new Set([...a.authors, ...a.artists].map(norm));
  const other = [...b.authors, ...b.artists].map(norm);
  if (creators.size && other.length) return other.some(c => creators.has(c));
  return !!a.year && !!b.year && Math.abs(a.year - b.year) <= 1;
}

const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

export function mergeTitle(base: Title, extra: Title): Title {
  const sources = [...base.sources];
  for (const s of extra.sources) if (!sources.some(x => x.sourceId === s.sourceId && x.externalId === s.externalId)) sources.push(s);
  const refresh = extra.sources.some(s => s.sourceId === base.sources[0]?.sourceId);
  const [main, other] = refresh ? [extra, base] : [base, extra];
  return {
    ...other, ...Object.fromEntries(Object.entries(main).filter(([, v]) => v !== undefined && v !== '')) as Title,
    key: base.key, sources,
    altTitles: union(base.altTitles, [...extra.altTitles, ...(norm(extra.title) !== norm(base.title) ? [extra.title] : [])]),
    authors: union(base.authors, extra.authors), artists: union(base.artists, extra.artists),
    genres: union(base.genres, extra.genres), tags: union(base.tags, extra.tags),
    translations: union(base.translations, extra.translations),
  };
}

export function dedupe(list: Title[]): Title[] {
  const out: Title[] = [];
  for (const t of list) {
    const i = out.findIndex(o => isSameTitle(o, t));
    if (i < 0) out.push(t); else out[i] = mergeTitle(out[i], t);
  }
  return out;
}

export const isHidden = (t: Title, p: Prefs) =>
  p.hiddenRatings.includes(t.contentRating) || [...t.genres, ...t.tags].some(x => p.excludedTags.includes(x));

export function filterTitles(list: Title[], q: Query, userScore: (key: string) => number | undefined = () => undefined): Title[] {
  const text = norm(q.text);
  const out = list.filter(t => {
    const labels = [...t.genres, ...t.tags, ...(t.demographic ? [t.demographic] : [])].map(norm);
    if (text && ![t.title, ...t.altTitles, ...t.authors, ...t.artists, ...t.genres, ...t.tags, ...t.sources.map(s => s.sourceId)].some(v => norm(v).includes(text))) return false;
    if (!q.include.every(x => labels.includes(norm(x)))) return false;
    if (q.exclude.some(x => labels.includes(norm(x)))) return false;
    if (q.formats.length && !q.formats.includes(t.format)) return false;
    if (q.statuses.length && !q.statuses.includes(t.status)) return false;
    if (q.ratings.length && !q.ratings.includes(t.contentRating)) return false;
    if (q.source && !t.sources.some(s => s.sourceId === q.source)) return false;
    if (q.yearFrom && (!t.year || t.year < q.yearFrom)) return false;
    if (q.yearTo && (!t.year || t.year > q.yearTo)) return false;
    if (q.minChapters && (t.chapterCount ?? 0) < q.minChapters) return false;
    if (q.minScore && (userScore(t.key) ?? t.score ?? 0) < q.minScore) return false;
    return true;
  });
  const by: Record<Query['sort'], ((a: Title, b: Title) => number) | null> = {
    relevance: null,
    title: (a, b) => a.title.localeCompare(b.title),
    updated: (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''),
    added: (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
    popular: (a, b) => (b.follows ?? 0) - (a.follows ?? 0),
    score: (a, b) => (b.score ?? 0) - (a.score ?? 0),
    year: (a, b) => (b.year ?? 0) - (a.year ?? 0),
  };
  return by[q.sort] ? out.sort(by[q.sort]!) : out;
}

export const chapterNum = (n: string) => (n === '' ? NaN : Number(n));
export const sortChapters = (list: Chapter[], desc = false) =>
  [...list].sort((a, b) => ((chapterNum(a.number) || 0) - (chapterNum(b.number) || 0)) * (desc ? -1 : 1));

/** Find a chapter in another source's list. Never silently picks a different number. */
export function mapChapter(number: string, list: Chapter[]): { exact?: Chapter; nearest?: Chapter } {
  const n = chapterNum(number);
  const exact = list.find(c => c.number === number || (!Number.isNaN(n) && chapterNum(c.number) === n));
  if (exact) return { exact };
  const below = sortChapters(list).filter(c => chapterNum(c.number) < n);
  return { nearest: below.at(-1) ?? sortChapters(list)[0] };
}

export const maxChapter = (a?: string, b?: string) => {
  if (!a) return b; if (!b) return a;
  return (chapterNum(b) || 0) > (chapterNum(a) || 0) ? b : a;
};

/* ---------- merge (sync + guest migration) ---------- */
export function newer<T extends Stamped>(a: T | undefined, b: T): T {
  return !a || b.updatedAt > a.updatedAt ? b : a;
}
function mergeRecords<T extends Stamped>(a: Record<string, T>, b: Record<string, T>, f?: (x: T, y: T) => T) {
  const out: Record<string, T> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = out[k] && f ? f(out[k], v) : newer(out[k], v);
  return out;
}
export function mergeData(a: UserData, b: UserData): UserData {
  const titles = { ...a.titles };
  for (const [k, t] of Object.entries(b.titles)) titles[k] = titles[k] ? mergeTitle(titles[k], t) : t;
  const views = { ...a.views };
  for (const [k, at] of Object.entries(b.views)) if (!views[k] || at > views[k]) views[k] = at;
  const prefs = newer(a.prefs, b.prefs);
  for (const [k, at] of Object.entries(views)) if (at <= (prefs.historyClearedAt ?? '')) delete views[k];
  return {
    titles, views,
    library: mergeRecords(a.library, b.library),
    // newest position wins; the furthest completed chapter is never lost
    progress: mergeRecords(a.progress, b.progress, (x, y) => ({ ...newer(x, y), lastCompleted: maxChapter(x.lastCompleted, y.lastCompleted) })),
    reads: mergeRecords(a.reads, b.reads),
    sessions: mergeRecords(a.sessions, b.sessions, (x, y) => (y.seconds > x.seconds ? y : x)),
    lists: mergeRecords(a.lists, b.lists, (x, y) => ({ ...newer(x, y), items: mergeRecords(x.items, y.items) })),
    notes: mergeRecords(a.notes, b.notes),
    prefs,
  };
}

/* ---------- recommendations ---------- */
export interface Rec { title: Title; score: number; reason: string }
export function taste(d: UserData): { weights: Map<string, number>; because: Map<string, string> } {
  const weights = new Map<string, number>(), because = new Map<string, string>();
  for (const t of Object.values(d.titles)) {
    const e = d.library[t.key];
    let w = 0;
    if (e?.favorite) w += 3;
    if (e?.status === 'completed') w += 2;
    if (e?.status === 'reading') w += 1.5;
    if (e?.status === 'dropped') w -= 2;
    if (e?.rating) w += e.rating - 3;
    w += Math.min(2, Object.values(d.reads).filter(r => r.key === t.key && !r.deleted).length / 5);
    if (!w) continue;
    for (const x of [...t.genres, ...t.tags]) {
      weights.set(x, (weights.get(x) ?? 0) + w);
      if (w > 0 && !because.has(x)) because.set(x, t.title);
    }
  }
  return { weights, because };
}
export function recommend(d: UserData, pool: Title[], limit = 12): Rec[] {
  const { weights, because } = taste(d);
  return pool.flatMap(title => {
    const e = d.library[title.key];
    if (e?.status || e?.favorite || d.progress[title.key] || isHidden(title, d.prefs)) return [];
    const hits = [...title.genres, ...title.tags].filter(x => (weights.get(x) ?? 0) > 0).sort((a, b) => weights.get(b)! - weights.get(a)!);
    const score = [...title.genres, ...title.tags].reduce((s, x) => s + (weights.get(x) ?? 0), 0);
    if (!hits.length || score <= 0) return [];
    return [{ title, score, reason: `Shares ${hits.slice(0, 3).join(', ')} with ${because.get(hits[0])}` }];
  }).sort((a, b) => b.score - a.score).slice(0, limit);
}
export function similar(t: Title, pool: Title[], limit = 8): Rec[] {
  const own = new Set([...t.genres, ...t.tags]);
  return pool.filter(o => o.key !== t.key).map(o => {
    const shared = [...o.genres, ...o.tags].filter(x => own.has(x));
    return { title: o, score: shared.length, reason: `Also ${shared.slice(0, 3).join(', ')}` };
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}

/* ---------- statistics ---------- */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function stats(d: UserData, now = new Date()) {
  const reads = Object.values(d.reads).filter(r => !r.deleted);
  const days = new Map<string, number>(), months = new Map<string, number>(), years = new Map<string, number>();
  const titles = new Map<string, number>(), genres = new Map<string, number>(), tags = new Map<string, number>(), authors = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const r of reads) {
    const day = dayKey(new Date(r.at));
    bump(days, day); bump(months, day.slice(0, 7)); bump(years, day.slice(0, 4)); bump(titles, r.key);
    const t = d.titles[r.key];
    t?.genres.forEach(g => bump(genres, g)); t?.tags.forEach(g => bump(tags, g)); t?.authors.forEach(a => bump(authors, a));
  }
  const back = (n: number) => { const x = new Date(now); x.setDate(x.getDate() - n); return dayKey(x); };
  let streak = 0;
  for (let i = days.has(back(0)) ? 0 : 1; days.has(back(i)); i++) streak++;
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const lib = Object.values(d.library).filter(e => !e.deleted);
  const total = reads.length;
  return {
    chapters: total, titles: titles.size,
    completed: lib.filter(e => e.status === 'completed').length,
    reading: lib.filter(e => e.status === 'reading').length,
    seconds: Object.values(d.sessions).reduce((s, x) => s + x.seconds, 0),
    streak, days, months, years,
    today: days.get(back(0)) ?? 0,
    week: Array.from({ length: 7 }, (_, i) => [back(6 - i), days.get(back(6 - i)) ?? 0] as const),
    month: months.get(dayKey(now).slice(0, 7)) ?? 0,
    topGenres: top(genres), topTags: top(tags), topAuthors: top(authors), topTitles: top(titles),
    achievements: [
      ['First chapter', total >= 1], ['10 chapters', total >= 10], ['100 chapters', total >= 100], ['1,000 chapters', total >= 1000],
      ['3-day streak', streak >= 3], ['30-day streak', streak >= 30], ['First completed title', lib.some(e => e.status === 'completed')],
      ['Five genres explored', genres.size >= 5],
    ] as [string, boolean][],
  };
}

export function toCsv(d: UserData): string {
  const cell = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return `"${s.replace(/"/g, '""')}"`;
  };
  const keys = new Set([...Object.keys(d.library), ...Object.keys(d.progress)]);
  const rows = [['title', 'status', 'favorite', 'rating', 'chapter', 'page', 'last_completed', 'last_read', 'source', 'notes']] as unknown[][];
  for (const k of keys) {
    const e = d.library[k], p = d.progress[k];
    rows.push([d.titles[k]?.title ?? k, e?.status, e?.favorite ?? false, e?.rating, p?.chapterNumber, p ? p.page + 1 : '', p?.lastCompleted, p?.updatedAt, p?.sourceId, e?.notes]);
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n');
}
