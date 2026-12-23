export type Status = 'reading' | 'plan' | 'completed' | 'hold' | 'dropped';
export const STATUS_LABEL: Record<Status, string> = {
  reading: 'Currently Reading', plan: 'Plan to Read', completed: 'Completed', hold: 'On Hold', dropped: 'Dropped',
};
export type Rating = 'safe' | 'suggestive' | 'erotica' | 'pornographic' | 'unknown';
export const RATINGS: Rating[] = ['safe', 'suggestive', 'erotica', 'pornographic', 'unknown'];

export const FORMATS = ['Manhwa', 'Manga', 'Manhua', 'Webtoon', 'Other'];
export const GENRES = ['Romance', 'Fantasy', 'Action', 'Adventure', 'Drama', 'Comedy', 'Horror', 'Mystery', 'Thriller', 'Psychological', 'Supernatural', 'Historical', 'Sci-Fi', 'Slice of Life', 'Sports', 'Isekai', 'Martial Arts', 'Medical', 'Crime', 'Tragedy', 'School Life'];
export const THEMES = ['Reincarnation', 'Regression', 'Revenge', 'Transmigration', 'Villainess', 'Royalty', 'Aristocracy', 'Time Travel', 'Second Chance', 'Strong Female Lead', 'Strong Male Lead', 'Slow Burn', 'Love Triangle', 'Enemies to Lovers', 'Childhood Friends', 'Arranged Marriage', 'Contract Marriage', 'Hidden Identity', 'Dungeon', 'System', 'Cultivation', 'Magic', 'Dragons', 'Demons', 'Angels', 'Monsters', 'Rebirth', 'Full Color', 'Black and White'];
export const DEMOGRAPHICS = ['Shoujo', 'Shounen', 'Josei', 'Seinen', "Boys' Love", "Girls' Love"];
export const PUB_STATUS = ['ongoing', 'completed', 'hiatus', 'cancelled', 'unknown'];

export interface SourceRef { sourceId: string; externalId: string; url?: string }
export interface Title {
  key: string; title: string; altTitles: string[]; cover?: string; synopsis: string;
  authors: string[]; artists: string[]; genres: string[]; tags: string[]; format: string;
  demographic?: string; status: string; year?: number; contentRating: Rating; originalLanguage?: string;
  translations: string[]; score?: number; follows?: number; chapterCount?: number;
  createdAt?: string; updatedAt?: string; sources: SourceRef[]; sample?: boolean;
}
export interface Chapter {
  id: string; sourceId: string; number: string; title?: string; language: string; group?: string;
  publishedAt?: string; externalUrl?: string; pageCount?: number;
}
export interface Capabilities { search: boolean; metadata: boolean; chapters: boolean; pages: boolean; updates: boolean; download: boolean; external: boolean }

export interface Stamped { updatedAt: string; deleted?: boolean }
export interface LibEntry extends Stamped { key: string; status?: Status; favorite: boolean; inLibrary: boolean; addedAt: string; notes: string; rating?: number }
export interface Progress extends Stamped {
  key: string; sourceId: string; chapterId: string; chapterNumber: string; page: number; totalPages: number; lastCompleted?: string;
}
export interface ReadEvent extends Stamped { id: string; key: string; chapterNumber: string; sourceId: string; at: string }
export interface Session extends Stamped { id: string; key: string; start: string; seconds: number }
export interface ReadingList extends Stamped { id: string; name: string; items: Record<string, Stamped> }
export interface Note extends Stamped { id: string; kind: 'chapter' | 'download' | 'sync' | 'app'; message: string; key?: string; at: string; read: boolean }
export interface CustomSource { id: string; name: string; feedUrl: string; enabled: boolean }

export interface Prefs extends Stamped {
  name: string; theme: 'system' | 'light' | 'dark'; accent: string;
  readerMode: 'vertical' | 'paged'; direction: 'ltr' | 'rtl'; fit: 'width' | 'height' | 'original'; readerBg: string;
  view: 'grid' | 'list'; coverSize: number; language: string;
  hiddenRatings: Rating[]; blurRatings: Rating[]; excludedTags: string[];
  notify: Record<Note['kind'], boolean>; updateHours: number;
  historyClearedAt?: string; wifiOnly: boolean; cleanupDays: number; recordHistory: boolean;
  dailyGoal: number; monthlyGoal: number;
  disabledSources: string[]; customSources: CustomSource[];
  savedSearches: { name: string; query: Query }[];
  reports: { key: string; text: string; at: string }[];
}

export interface Query {
  text: string; include: string[]; exclude: string[]; formats: string[]; statuses: string[]; ratings: Rating[];
  source: string; offset?: number; yearFrom?: number; yearTo?: number; minChapters?: number; minScore?: number;
  sort: 'relevance' | 'title' | 'updated' | 'added' | 'popular' | 'score' | 'year';
}
export const emptyQuery = (): Query => ({ text: '', include: [], exclude: [], formats: [], statuses: [], ratings: [], source: '', sort: 'relevance' });

export const defaultPrefs = (): Prefs => ({
  updatedAt: new Date(0).toISOString(), name: '', theme: 'system', accent: '#b4476b',
  readerMode: 'vertical', direction: 'ltr', fit: 'width', readerBg: '#141115',
  view: 'grid', coverSize: 160, language: 'en',
  hiddenRatings: ['erotica', 'pornographic'], blurRatings: ['suggestive', 'unknown'], excludedTags: [],
  notify: { chapter: true, download: true, sync: true, app: true }, updateHours: 12,
  wifiOnly: false, cleanupDays: 0, recordHistory: true, dailyGoal: 3, monthlyGoal: 60,
  disabledSources: [], customSources: [], savedSearches: [], reports: [],
});

export interface UserData {
  titles: Record<string, Title>;
  library: Record<string, LibEntry>;
  progress: Record<string, Progress>;
  reads: Record<string, ReadEvent>;
  sessions: Record<string, Session>;
  lists: Record<string, ReadingList>;
  views: Record<string, string>;
  notes: Record<string, Note>;
  prefs: Prefs;
}
export const emptyData = (): UserData => ({ titles: {}, library: {}, progress: {}, reads: {}, sessions: {}, lists: {}, views: {}, notes: {}, prefs: defaultPrefs() });
