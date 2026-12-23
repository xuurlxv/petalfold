-- Catalog rows with owner_id NULL are shared (server-written); others are private to one user.
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table titles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  stable_key text not null check (char_length(stable_key) <= 300),
  name text not null check (char_length(name) <= 500),
  data jsonb not null default '{}' check (octet_length(data::text) <= 60000),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique nulls not distinct (owner_id, stable_key)
);
create table alternative_titles (title_id uuid references titles on delete cascade, name text not null, primary key (title_id, name));
create table authors (id uuid primary key default gen_random_uuid(), name text not null unique);
create table artists (id uuid primary key default gen_random_uuid(), name text not null unique);
create table title_authors (title_id uuid references titles on delete cascade, author_id uuid references authors on delete cascade, primary key (title_id, author_id));
create table title_artists (title_id uuid references titles on delete cascade, artist_id uuid references artists on delete cascade, primary key (title_id, artist_id));
create table genres (id uuid primary key default gen_random_uuid(), name text not null unique);
create table tags (id uuid primary key default gen_random_uuid(), name text not null unique, category text not null default 'theme');
create table title_genres (title_id uuid references titles on delete cascade, genre_id uuid references genres on delete cascade, primary key (title_id, genre_id));
create table title_tags (title_id uuid references titles on delete cascade, tag_id uuid references tags on delete cascade, primary key (title_id, tag_id));
create table source_connectors (id text primary key, capabilities jsonb not null default '{}');
create table sources (
  id uuid primary key default gen_random_uuid(), owner_id uuid references auth.users(id) on delete cascade,
  connector_id text not null references source_connectors, name text not null,
  config jsonb not null default '{}', enabled boolean not null default true, created_at timestamptz not null default now()
);
create table source_title_mappings (
  id uuid primary key default gen_random_uuid(), title_id uuid not null references titles on delete cascade,
  source_key text not null, external_id text not null, url text, unique (title_id, source_key, external_id)
);
create table chapters (
  id uuid primary key default gen_random_uuid(), title_id uuid not null references titles on delete cascade,
  number text not null, name text, unique (title_id, number)
);
create table chapter_source_mappings (
  chapter_id uuid references chapters on delete cascade, source_key text not null, external_id text not null,
  url text, language text not null default 'en', primary key (chapter_id, source_key, language, external_id)
);

create table library_entries (
  user_id uuid not null references auth.users(id) on delete cascade, title_id uuid not null references titles on delete cascade,
  status text check (status in ('reading','plan','completed','hold','dropped')),
  favorite boolean not null default false, in_library boolean not null default false,
  notes text not null default '' check (char_length(notes) <= 5000),
  added_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted boolean not null default false,
  last_notified text, last_checked timestamptz,
  primary key (user_id, title_id)
);
create table user_ratings (
  user_id uuid not null references auth.users(id) on delete cascade, title_id uuid not null references titles on delete cascade,
  rating int check (rating between 1 and 5), updated_at timestamptz not null default now(), primary key (user_id, title_id)
);
create table reading_progress (
  user_id uuid not null references auth.users(id) on delete cascade, title_id uuid not null references titles on delete cascade,
  source_key text not null, chapter_id text not null, chapter_number text not null,
  page int not null default 0 check (page >= 0), total_pages int not null default 0, last_completed text,
  updated_at timestamptz not null default now(), deleted boolean not null default false, primary key (user_id, title_id)
);
create table reading_history (
  user_id uuid not null references auth.users(id) on delete cascade, event_id text not null, title_id uuid not null references titles on delete cascade,
  chapter_number text not null, source_key text not null, read_at timestamptz not null,
  updated_at timestamptz not null default now(), deleted boolean not null default false, primary key (user_id, event_id)
);
create table reading_sessions (
  user_id uuid not null references auth.users(id) on delete cascade, session_id text not null, title_id uuid not null references titles on delete cascade,
  started_at timestamptz not null, seconds int not null check (seconds between 0 and 86400),
  updated_at timestamptz not null default now(), primary key (user_id, session_id)
);
create table custom_lists (
  user_id uuid not null references auth.users(id) on delete cascade, list_id text not null, name text not null check (char_length(name) <= 100),
  updated_at timestamptz not null default now(), deleted boolean not null default false, primary key (user_id, list_id)
);
create table custom_list_items (
  user_id uuid not null, list_id text not null, title_id uuid not null references titles on delete cascade,
  updated_at timestamptz not null default now(), deleted boolean not null default false,
  primary key (user_id, list_id, title_id), foreign key (user_id, list_id) references custom_lists on delete cascade
);
create table downloads (
  user_id uuid not null references auth.users(id) on delete cascade, device_id text not null, chapter_key text not null,
  bytes bigint not null default 0, created_at timestamptz not null default now(), primary key (user_id, device_id, chapter_key)
);
create table notifications (
  user_id uuid not null references auth.users(id) on delete cascade, note_id text not null,
  kind text not null check (kind in ('chapter','download','sync','app')), message text not null, title_key text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), read boolean not null default false,
  primary key (user_id, note_id)
);
create table user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}' check (octet_length(data::text) <= 100000), updated_at timestamptz not null default now()
);
create table source_sync_logs (
  id bigint generated always as identity primary key, user_id uuid references auth.users(id) on delete cascade,
  source_key text not null, ok boolean not null, detail text, created_at timestamptz not null default now()
);

create index on titles (owner_id);
create index on library_entries (user_id, updated_at);
create index on library_entries (last_checked) where not deleted;
create index on reading_history (user_id, read_at desc);
create index on reading_sessions (user_id, started_at);
create index on notifications (user_id, created_at desc);
create index on source_sync_logs (created_at desc);

-- A stale device can never overwrite a newer row.
create function keep_newest() returns trigger language plpgsql as $$
begin
  if new.updated_at < old.updated_at then return null; end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['titles','library_entries','user_ratings','reading_progress','reading_history','reading_sessions','custom_lists','custom_list_items','notifications','user_preferences']
  loop execute format('create trigger keep_newest before update on %I for each row execute function keep_newest()', t); end loop;
end $$;

-- Used by the scheduled update job (service role only).
create view followed_titles with (security_invoker = true) as
  select l.user_id, l.title_id, t.stable_key, t.name, l.last_notified, l.last_checked,
         coalesce(p.data->>'language', 'en') as language
  from library_entries l join titles t on t.id = l.title_id
  left join user_preferences p on p.user_id = l.user_id
  where not l.deleted and (l.favorite or l.status = 'reading') and t.stable_key like 'mangadex:%';
