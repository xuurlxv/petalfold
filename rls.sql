-- Fails loudly if one user can see or change another's data, or stale writes win.
\set ON_ERROR_STOP on
begin;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', true);
insert into titles (id, owner_id, stable_key, name) values ('11111111-1111-1111-1111-111111111111', auth.uid(), 'sample:x', 'X');
insert into reading_progress (user_id, title_id, source_key, chapter_id, chapter_number, page, updated_at)
  values (auth.uid(), '11111111-1111-1111-1111-111111111111', 'sample', 'x/5', '5', 3, '2026-05-02');
update reading_progress set chapter_number = '1', updated_at = '2026-05-01';
do $$ begin
  assert (select chapter_number from reading_progress) = '5', 'stale write overwrote newer progress';
end $$;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000b', true);
do $$ declare n int; begin
  assert (select count(*) from reading_progress) = 0, 'B can read A progress';
  assert (select count(*) from titles) = 0, 'B can read A titles';
  update reading_progress set page = 99; get diagnostics n = row_count; assert n = 0, 'B changed A progress';
  delete from titles; get diagnostics n = row_count; assert n = 0, 'B deleted A title';
  begin
    insert into library_entries (user_id, title_id) values ('00000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111');
    assert false, 'B wrote a row as A';
  exception when insufficient_privilege then null; end;
  begin
    insert into titles (owner_id, stable_key, name) values (null, 'poison', 'Poison');
    assert false, 'client wrote shared catalog';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role anon;
do $$ begin
  begin perform * from library_entries; assert false, 'anon can read library'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity) = 0, 'a table lacks RLS';
end $$;
rollback;
\echo RLS tests passed
