-- Valere schema: profiles, AI plans, workouts, crews and families.
-- Sharing rules:
--   * Crew members see each other's names and workout summaries (sessions, not sets).
--   * Family members see everything (plans, sessions, sets) and can log workouts
--     for each other. Joining a family requires explicit consent (consented_at).

create extension if not exists pgcrypto;

-- ---------- Tables ----------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  answers jsonb,
  created_at timestamptz not null default now()
);

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  week_start date not null,
  plan jsonb not null,
  created_at timestamptz not null default now()
);
create index plans_user_created on public.plans (user_id, created_at desc);

create table public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  logged_by uuid not null references public.profiles (id),
  plan_day_id text,
  title text not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index sessions_user_started on public.workout_sessions (user_id, started_at desc);

create table public.workout_sets (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.workout_sessions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  exercise text not null,
  set_index int not null,
  weight_lb numeric,
  reps int not null check (reps >= 0),
  effort text check (effort in ('easy', 'right', 'hard')),
  unique (session_id, exercise, set_index)
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('crew', 'family')),
  name text not null,
  invite_code text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  consented_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.nudges (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  from_user uuid not null references public.profiles (id) on delete cascade,
  to_user uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------- Helpers (security definer so policies don't recurse) ----------

create or replace function public.is_group_member(p_group uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from group_members where group_id = p_group and user_id = p_user);
$$;

create or replace function public.shares_group(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select a = b or exists (
    select 1 from group_members m1 join group_members m2 on m1.group_id = m2.group_id
    where m1.user_id = a and m2.user_id = b
  );
$$;

create or replace function public.is_family(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select a = b or exists (
    select 1 from group_members m1
    join group_members m2 on m1.group_id = m2.group_id
    join groups g on g.id = m1.group_id
    where g.kind = 'family' and m1.user_id = a and m2.user_id = b
      and m1.consented_at is not null and m2.consented_at is not null
  );
$$;

-- ---------- Row level security ----------

alter table public.profiles enable row level security;
alter table public.plans enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.workout_sets enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.nudges enable row level security;

create policy profiles_select on public.profiles for select using (public.shares_group(auth.uid(), id));
create policy profiles_insert on public.profiles for insert with check (id = auth.uid());
create policy profiles_update on public.profiles for update using (id = auth.uid());

create policy plans_select on public.plans for select using (public.is_family(auth.uid(), user_id));
create policy plans_insert on public.plans for insert with check (user_id = auth.uid());

create policy sessions_select on public.workout_sessions for select using (public.shares_group(auth.uid(), user_id));
create policy sessions_delete on public.workout_sessions for delete using (user_id = auth.uid() or logged_by = auth.uid());

create policy sets_select on public.workout_sets for select using (public.is_family(auth.uid(), user_id));

create policy groups_select on public.groups for select using (public.is_group_member(id, auth.uid()));

create policy members_select on public.group_members for select using (public.is_group_member(group_id, auth.uid()));
create policy members_leave on public.group_members for delete using (user_id = auth.uid());

create policy nudges_insert on public.nudges for insert
  with check (from_user = auth.uid() and public.is_group_member(group_id, auth.uid()) and public.is_group_member(group_id, to_user));
create policy nudges_select on public.nudges for select using (to_user = auth.uid() or from_user = auth.uid());

-- Writes to sessions/sets and group membership go through the functions below.

-- ---------- RPCs ----------

-- Save a finished workout and its sets in one transaction.
-- Anyone may log for themselves; family members (both consented) may log for each other.
create or replace function public.save_workout(p_session jsonb, p_sets jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := coalesce((p_session->>'id')::uuid, gen_random_uuid());
  v_user uuid := (p_session->>'user_id')::uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  if not public.is_family(auth.uid(), v_user) then
    raise exception 'you can only log workouts for yourself or your family';
  end if;
  if exists (select 1 from workout_sessions where id = v_id and (user_id <> v_user or logged_by <> auth.uid())) then
    raise exception 'that workout belongs to someone else';
  end if;

  insert into workout_sessions (id, user_id, logged_by, plan_day_id, title, started_at, finished_at)
  values (v_id, v_user, auth.uid(), p_session->>'plan_day_id', p_session->>'title',
          (p_session->>'started_at')::timestamptz, (p_session->>'finished_at')::timestamptz)
  on conflict (id) do update set finished_at = excluded.finished_at, title = excluded.title
  where workout_sessions.logged_by = auth.uid();

  delete from workout_sets where session_id = v_id;
  insert into workout_sets (session_id, user_id, exercise, set_index, weight_lb, reps, effort)
  select v_id, v_user, s->>'exercise', (s->>'set_index')::int, (s->>'weight_lb')::numeric,
         (s->>'reps')::int, s->>'effort'
  from jsonb_array_elements(p_sets) s;

  return v_id;
end;
$$;

create or replace function public.create_group(p_kind text, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into groups (kind, name, created_by) values (p_kind, p_name, auth.uid()) returning id into v_id;
  -- The creator consents by creating the family.
  insert into group_members (group_id, user_id, consented_at) values (v_id, auth.uid(), now());
  return v_id;
end;
$$;

-- Join by invite code. Families require p_consent = true: the member agrees
-- that every member can see all their exercise data and log workouts for them.
create or replace function public.join_group(p_code text, p_consent boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare g groups;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into g from groups where invite_code = upper(p_code);
  if not found then raise exception 'invite code not found'; end if;
  if g.kind = 'family' and not coalesce(p_consent, false) then
    raise exception 'joining a family requires consent to share your exercise data';
  end if;
  insert into group_members (group_id, user_id, consented_at)
  values (g.id, auth.uid(), case when p_consent then now() end)
  on conflict (group_id, user_id) do update set consented_at = coalesce(group_members.consented_at, excluded.consented_at);
  return g.id;
end;
$$;

-- Per-member summary for the crew and family screens.
create or replace function public.group_overview(p_group uuid)
returns table (
  user_id uuid, display_name text, workouts_this_week int, planned_this_week int,
  last_workout_at timestamptz, today_status text
) language sql stable security definer set search_path = public as $$
  with me as (select auth.uid() as id),
  wk as (select date_trunc('week', now()) as start),
  members as (
    select m.user_id from group_members m, me
    where m.group_id = p_group and public.is_group_member(p_group, me.id)
  )
  select
    p.id,
    coalesce(nullif(p.display_name, ''), 'Member'),
    (select count(*)::int from workout_sessions s, wk where s.user_id = p.id and s.finished_at is not null and s.started_at >= wk.start),
    coalesce((select jsonb_array_length(pl.plan->'days') from plans pl where pl.user_id = p.id order by pl.created_at desc limit 1), 0),
    (select max(s.started_at) from workout_sessions s where s.user_id = p.id and s.finished_at is not null),
    case
      when exists (select 1 from workout_sessions s where s.user_id = p.id and s.finished_at is not null and s.started_at::date = now()::date)
        then 'Trained today'
      else 'Not logged today'
    end
  from members mm join profiles p on p.id = mm.user_id;
$$;

-- Create the profile row as soon as someone signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

grant execute on function public.save_workout(jsonb, jsonb) to authenticated;
grant execute on function public.create_group(text, text) to authenticated;
grant execute on function public.join_group(text, boolean) to authenticated;
grant execute on function public.group_overview(uuid) to authenticated;
revoke execute on function public.save_workout(jsonb, jsonb) from anon;
revoke execute on function public.create_group(text, text) from anon;
revoke execute on function public.join_group(text, boolean) from anon;
revoke execute on function public.group_overview(uuid) from anon;
