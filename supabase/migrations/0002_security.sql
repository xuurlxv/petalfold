do $$ declare t text; begin
  foreach t in array array['profiles','titles','alternative_titles','authors','artists','title_authors','title_artists','genres','tags','title_genres','title_tags','source_connectors','sources','source_title_mappings','chapters','chapter_source_mappings','library_entries','user_ratings','reading_progress','reading_history','reading_sessions','custom_lists','custom_list_items','downloads','notifications','user_preferences','source_sync_logs']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
  -- per-user tables: only your own rows
  foreach t in array array['user_ratings','reading_progress','reading_history','reading_sessions','custom_lists','custom_list_items','downloads','notifications','user_preferences','library_entries']
  loop
    execute format('create policy own on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
  -- shared lookup tables: read only for clients
  foreach t in array array['authors','artists','genres','tags','source_connectors']
  loop
    execute format('create policy read_all on %I for select to anon, authenticated using (true)', t);
    execute format('grant select on %I to anon, authenticated', t);
  end loop;
  -- title children follow the parent title's ownership
  foreach t in array array['alternative_titles','title_authors','title_artists','title_genres','title_tags','source_title_mappings','chapters']
  loop
    execute format('create policy read_visible on %I for select to authenticated using (exists (select 1 from titles x where x.id = title_id))', t);
    execute format('create policy write_own on %I for all to authenticated using (exists (select 1 from titles x where x.id = title_id and x.owner_id = auth.uid())) with check (exists (select 1 from titles x where x.id = title_id and x.owner_id = auth.uid()))', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

create policy read_chapter_maps on chapter_source_mappings for select to authenticated
  using (exists (select 1 from chapters c where c.id = chapter_id));
grant select on chapter_source_mappings to authenticated;

create policy own on profiles for all to authenticated using (id = auth.uid()) with check (id = auth.uid());
grant select, insert, update on profiles to authenticated;
create policy read on titles for select to authenticated using (owner_id is null or owner_id = auth.uid());
create policy ins on titles for insert to authenticated with check (owner_id = auth.uid());
create policy upd on titles for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy del on titles for delete to authenticated using (owner_id = auth.uid());
grant select, insert, update, delete on titles to authenticated;
create policy own on sources for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, insert, update, delete on sources to authenticated;
create policy read on source_sync_logs for select to authenticated using (user_id is null or user_id = auth.uid());
grant select on source_sync_logs to authenticated;
revoke all on followed_titles from anon, authenticated;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

create function public.new_profile() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into profiles (id) values (new.id) on conflict do nothing; return new; end $$;
create trigger on_signup after insert on auth.users for each row execute function public.new_profile();
