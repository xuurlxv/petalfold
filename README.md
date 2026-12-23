# Petalfold

A soft-pastel manhwa discovery, library and reading app (PWA).

**Brand:** name Petalfold (a petal that is also a turned page); logo `public/icon.svg`; rose `#b4476b`, lavender `#9d86cf`, blush `#fbe8ee`, cream `#fdf7f4`; Fraunces for headings, Nunito Sans for text; light and dark themes with a selectable accent.

## Status: read this first
- The Next.js build has **not** been run: Next.js was not installed where this was written. The same UI and server code were built with esbuild and tested there.
- No real Supabase project and **no live MangaDex request** were used.
- `next.config.mjs` skips type errors at build time until you have run `npm run typecheck`.

## Run
    npm install
    npm run dev      # http://localhost:3000, guest mode, no keys needed
    npm test

## Structure
    app/                 Next.js shell, styles, /api route
    src/core/            types, dedupe, filters, chapter mapping, merge, recommendations, statistics
    src/connectors/      MangaDex, custom feed, sample shelf, link-only services
    src/data/            IndexedDB, app store, Supabase client, downloads
    src/server/          API proxy and scheduled update check
    src/ui/              pages, reader, components
    public/              service worker, manifest, icons
    supabase/migrations/ schema and row level security
    dev/, tests/         offline preview server, unit, database and browser tests

## Features
All 14 sections; desktop sidebar and mobile bottom bar; homepage shelves; search with include/exclude tags, filters, sorting and saved searches; cross-source duplicate merging; title pages with sources, chapters, notes, ratings and reports; five statuses, favorites and custom lists; exact-page resume; vertical and paged reader (LTR/RTL, fit, zoom, full screen, keys, swipe); external links with a leaving warning; permitted downloads with pause/resume/cancel and offline reading; guest mode; accounts, guest migration and sync; explained recommendations; statistics, calendar, goals and achievements; in-app notifications; content filters and cover blur; JSON/CSV export and JSON import.

## Supabase setup
1. Create a free project at supabase.com.
2. SQL Editor: run `supabase/migrations/0001_schema.sql`, then `0002_security.sql`. (Or `supabase db push`.)
3. Authentication > URL Configuration: set the Site URL to your app, and add `<your app>/settings` to Redirect URLs (needed for confirmation and password reset emails).
4. Copy the Project URL and anon key into the environment variables.

## Environment variables (`.env.local`, or your host's settings)
| Name | Needed for |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | accounts and sync |
| `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` | scheduled update checks (server only) |
| `CONTACT` | identifies your deployment to MangaDex |

## Deploy (Vercel)
Put this folder in a GitHub repository, import it at vercel.com, add the variables, deploy. `vercel.json` runs the update check once a day; each run checks up to 40 followed titles, oldest first. Vercel sends `CRON_SECRET` automatically.

## Sources
**MangaDex** works without a key. Its terms require crediting MangaDex and scanlation groups and forbid ads or paid features. Images must go through `/api/img`, which uses your host's bandwidth. Much of its catalog is fan scanlation rather than licensed; disable it under Sources if you prefer. Offline download is off for it.

**Custom feed**: an https JSON file with CORS enabled. In-app reading and offline use are off unless the feed grants them, and you should only grant them for work you have rights to.

    {
      "petalfoldFeed": 1,
      "permissions": { "inAppReading": true, "offline": false },
      "titles": [{
        "id": "my-story", "title": "My Story", "altTitles": [], "authors": ["Me"], "genres": ["Romance"], "tags": [],
        "format": "Manhwa", "status": "ongoing", "contentRating": "safe", "cover": "https://…", "url": "https://…",
        "chapters": [{ "number": 1, "url": "https://…", "pages": ["https://…/1.jpg"] }]
      }]
    }

For offline use the image host must also allow CORS.

**WEBTOON, Tapas, Tappytoon, Manta, Lezhin**: links to their sites only.

**New connector**: implement `Connector` in `src/connectors` and add it to `allConnectors`. Server-proxied sources also need their paths and hosts allowed in `src/server/api.ts`.

## Test results
- Unit: 9/9 (MangaDex mapping uses a fixture; the update job uses a stubbed network).
- Database: row level security and stale-write tests pass on local Postgres with imitated Supabase auth.
- Browser: 18/18 on Chromium, desktop and 390 px phone: home, all navigation, search, filters, title page, favorites and statuses after reload, exact-page resume, chapter completion, paged RTL keys, download, offline reading, content filter, export, registration, guest migration, second-device sync, logout isolation, mobile overflow. Auth in these tests is a stand-in server.
- Not tested: Next.js build, real Supabase (including email confirmation and password reset), live MangaDex, custom feed over the network, swipe gestures, Safari, Firefox, installing the PWA on a device.

Browser tests need local Postgres: load `tests/db-setup.sql` and the migrations into an empty database, then `npm run preview:offline` with `TEST_DB=<url>` and run `python3 tests/e2e.py`.

## Known limitations
- MangaDex text search matches titles only, not author, artist or tag (use the tag filters). Its results have no chapter count, so the minimum-chapters filter drops them; year ranges filter only the loaded results.
- "Trending" is newer titles ordered by follows; MangaDex gives no weekly popularity figure. Duplicate detection needs a matching title plus a matching creator or year, so some duplicates will stay separate.
- Scheduled checks cover signed-in users' MangaDex titles. Guests and custom feeds are checked only while the app is open. No push notifications.
- Downloads run only while the app is open and are not synced. Wi-Fi-only holds downloads on browsers that cannot report network type (including iPhone).
- Sync conflicts are resolved by device timestamps, so a badly wrong clock can win. Notes are last-write-wins.
- The shared catalog tables (genres, chapters and so on) and `downloads` table are created but not filled by the app.
- No account deletion screen (delete users in Supabase). Metadata reports stay with the user. API rate limits are per server instance.
- Very large page images may exceed your host's function response limits.
