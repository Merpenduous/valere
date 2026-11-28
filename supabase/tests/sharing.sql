-- Checks the sharing rules. Run after stub_auth.sql and the migration:
--   psql -v ON_ERROR_STOP=1 -f stub_auth.sql -f ../migrations/*.sql -f sharing.sql
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

insert into auth.users (id, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', '{"full_name":"Ana"}'),
  ('00000000-0000-0000-0000-00000000000b', '{"full_name":"Ben"}'),
  ('00000000-0000-0000-0000-00000000000c', '{"full_name":"Cam"}');

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', u, false);
$$;

create function pg_temp.expect_error(stmt text, label text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'FAIL: % should have been rejected', label;
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
  raise notice 'ok: % rejected (%)', label, sqlerrm;
end $$;

create function pg_temp.check(cond boolean, label text) returns void language plpgsql as $$
begin
  if not cond then raise exception 'FAIL: %', label; end if;
  raise notice 'ok: %', label;
end $$;

set role authenticated;

-- Profiles were created by the signup trigger.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select display_name from profiles where id = auth.uid()) = 'Ana', 'profile created on signup');

-- Ana starts a family; Ben joins with consent; Cam joins Ana's crew only.
create temp table ids (k text primary key, v uuid);
insert into ids select 'family', create_group('family', 'Test family');
insert into ids select 'crew', create_group('crew', 'Test crew');
create temp table codes as select kind, invite_code from groups;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error(format('select join_group(%L, false)', (select invite_code from codes where kind = 'family')), 'family join without consent');
select join_group((select invite_code from codes where kind = 'family'), true);

select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select join_group((select invite_code from codes where kind = 'crew'), false);

-- Ana logs her own workout.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select save_workout(
  '{"id":"10000000-0000-0000-0000-000000000001","user_id":"00000000-0000-0000-0000-00000000000a","title":"Full body A","started_at":"2026-11-27T10:00:00Z","finished_at":"2026-11-27T10:45:00Z"}',
  '[{"exercise":"Goblet squat","set_index":0,"weight_lb":25,"reps":10,"effort":"right"}]');
insert into plans (user_id, week_start, plan) values (auth.uid(), '2026-11-23', '{"days":[1,2,3]}');

-- Ben (family) logs for Ana because she forgot her phone.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select save_workout(
  '{"id":"10000000-0000-0000-0000-000000000002","user_id":"00000000-0000-0000-0000-00000000000a","title":"Full body B","started_at":"2026-11-27T18:00:00Z","finished_at":"2026-11-27T18:40:00Z"}',
  '[{"exercise":"Romanian deadlift","set_index":0,"weight_lb":30,"reps":10}]');
select pg_temp.check((select logged_by from workout_sessions where id = '10000000-0000-0000-0000-000000000002') = '00000000-0000-0000-0000-00000000000b', 'family log is marked with who logged it');
select pg_temp.check((select count(*) from workout_sets where user_id = '00000000-0000-0000-0000-00000000000a') = 2, 'family sees all sets');
select pg_temp.check((select count(*) from plans where user_id = '00000000-0000-0000-0000-00000000000a') = 1, 'family sees plan');
select pg_temp.expect_error($q$select save_workout('{"id":"10000000-0000-0000-0000-000000000001","user_id":"00000000-0000-0000-0000-00000000000a","title":"hijack","started_at":"2026-11-27T10:00:00Z","finished_at":null}', '[]')$q$, 'overwrite a session someone else logged');

-- Cam (crew only) sees sessions but not sets or plans, and cannot log for Ana.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check((select count(*) from workout_sessions where user_id = '00000000-0000-0000-0000-00000000000a') = 2, 'crew sees sessions');
select pg_temp.check((select count(*) from workout_sets where user_id = '00000000-0000-0000-0000-00000000000a') = 0, 'crew cannot see sets');
select pg_temp.check((select count(*) from plans where user_id = '00000000-0000-0000-0000-00000000000a') = 0, 'crew cannot see plan');
select pg_temp.expect_error($q$select save_workout('{"user_id":"00000000-0000-0000-0000-00000000000a","title":"x","started_at":"2026-11-27T10:00:00Z","finished_at":null}', '[]')$q$, 'non-family logging for someone');
select pg_temp.check((select count(*) from groups) = 1, 'crew member only sees their own groups');
select pg_temp.check((select workouts_this_week from group_overview((select v from ids where k = 'crew')) where user_id = '00000000-0000-0000-0000-00000000000a') = 2, 'overview counts this week');
select pg_temp.check((select planned_this_week from group_overview((select v from ids where k = 'crew')) where user_id = '00000000-0000-0000-0000-00000000000a') = 3, 'overview reads planned days');
select pg_temp.check((select count(*) from group_overview((select v from ids where k = 'family'))) = 0, 'overview hidden from non-members');

-- Leaving the family stops sharing.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
delete from group_members where user_id = auth.uid() and group_id = (select v from ids where k = 'family');
select pg_temp.check((select count(*) from workout_sets where user_id = '00000000-0000-0000-0000-00000000000a') = 0, 'leaving stops sharing');

select 'ALL SHARING CHECKS PASSED';
