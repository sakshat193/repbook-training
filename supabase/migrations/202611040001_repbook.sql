begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table private.app_owner (email text primary key check (email = lower(email)));
-- Provision exactly one owner email after applying this migration.
create or replace function public.is_app_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u join private.app_owner o on lower(u.email) = o.email
    where u.id = (select auth.uid()) and u.email_confirmed_at is not null
  );
$$;
revoke all on function public.is_app_owner() from public, anon;
grant execute on function public.is_app_owner() to authenticated;

create table private.write_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  requests integer not null check (requests >= 0)
);
create function private.authorize_write() returns void
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not public.is_app_owner() then raise insufficient_privilege; end if;
  insert into private.write_limits values (auth.uid(), now(), 1)
  on conflict (user_id) do update set
    window_start = case when private.write_limits.window_start < now() - interval '1 minute' then now() else private.write_limits.window_start end,
    requests = case when private.write_limits.window_start < now() - interval '1 minute' then 1 else private.write_limits.requests + 1 end
  returning requests into n;
  if n > 120 then raise exception 'rate_limit'; end if;
end;
$$;
revoke all on function private.authorize_write() from public, anon, authenticated;

create function private.valid_sets(day text, sets jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare rules jsonb; s jsonb; k text; idx integer; keys text[] := '{}'; kind text;
begin
  rules := case day
    when 'monday' then '{"incline-press":3,"shoulder-press":2,"lateral-raise":2,"pushdown":2}'::jsonb
    when 'tuesday' then '{"strict-pullup":2,"negative-pullup":2,"inverted-row":3,"scapular-pullup":2,"db-curl":2,"rocking-plank":2}'::jsonb
    when 'wednesday' then '{"squat":3,"db-rdl":2,"calf-raise":3,"cardio":1,"cable-crunch":2,"reverse-crunch":2}'::jsonb
    when 'friday' then '{"strict-pullup":3,"assisted-pullup":2,"flat-press":3,"cable-row":2,"cable-curl":2,"pushdown":2}'::jsonb
    when 'saturday' then '{"leg-press":3,"hamstring-curl":3,"lateral-raise":2,"rear-delt-fly":2,"cardio":1,"cable-crunch":2,"reverse-crunch":2}'::jsonb
    else null end;
  if rules is null or jsonb_typeof(sets) <> 'array' or jsonb_array_length(sets) not between 1 and 30 then return false; end if;
  for s in select * from jsonb_array_elements(sets) loop
    if jsonb_typeof(s) <> 'object' or not (s ?& array['exercise','index','reps','load','seconds','done']) or (s - array['exercise','index','reps','load','seconds','done']) <> '{}'::jsonb then return false; end if;
    if jsonb_typeof(s->'exercise') <> 'string' or jsonb_typeof(s->'index') <> 'number' or jsonb_typeof(s->'done') <> 'boolean' then return false; end if;
    k := s->>'exercise'; idx := (s->>'index')::integer;
    if not (rules ? k) or idx < 0 or idx >= (rules->>k)::integer or (s->>'index')::numeric <> idx or (k || ':' || idx) = any(keys) then return false; end if;
    keys := array_append(keys, k || ':' || idx);
    if s->'reps' <> 'null'::jsonb and (jsonb_typeof(s->'reps') <> 'number' or (s->>'reps')::numeric not between 1 and 200 or (s->>'reps')::numeric <> trunc((s->>'reps')::numeric)) then return false; end if;
    if s->'load' <> 'null'::jsonb and (jsonb_typeof(s->'load') <> 'number' or (s->>'load')::numeric not between 0 and 1000) then return false; end if;
    if s->'seconds' <> 'null'::jsonb and (jsonb_typeof(s->'seconds') <> 'number' or (s->>'seconds')::numeric not between 1 and 14400 or (s->>'seconds')::numeric <> trunc((s->>'seconds')::numeric)) then return false; end if;
    if (s->>'done')::boolean then
      if k in ('cardio','rocking-plank') then
        if s->'seconds' = 'null'::jsonb then return false; end if;
      else
        if s->'reps' = 'null'::jsonb then return false; end if;
      end if;
      if k not in ('strict-pullup','negative-pullup','inverted-row','scapular-pullup','rocking-plank','cardio','reverse-crunch') and s->'load' = 'null'::jsonb then return false; end if;
      if k = 'negative-pullup' and (s->'seconds' = 'null'::jsonb or (s->>'seconds')::numeric > 60) then return false; end if;
    end if;
  end loop;
  return true;
exception when others then return false;
end;
$$;
revoke all on function private.valid_sets(text,jsonb) from public, anon, authenticated;

create table public.workouts (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  day text not null check (day in ('monday','tuesday','wednesday','friday','saturday')),
  date date not null check (date >= '2000-01-01'),
  sets jsonb not null check (private.valid_sets(day, sets)),
  notes text not null default '' check (length(notes) <= 1000),
  started_at timestamptz not null,
  duration integer not null check (duration between 0 and 86400),
  version integer not null default 1 check (version > 0),
  completed boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (user_id, day, date),
  check (not completed or jsonb_path_exists(sets, '$[*] ? (@.done == true)'))
);
create index workouts_user_date on public.workouts(user_id, date desc);
create table public.weight_entries (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null check (date >= '2000-01-01'),
  kg numeric(5,2) not null check (kg between 20 and 400),
  primary key (user_id, date)
);
create table public.pullup_tests (
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null check (date >= '2000-01-01'),
  reps integer not null check (reps between 0 and 100),
  primary key (user_id, date)
);

alter table public.workouts enable row level security;
alter table public.weight_entries enable row level security;
alter table public.pullup_tests enable row level security;
revoke all on public.workouts, public.weight_entries, public.pullup_tests from public, anon, authenticated;
grant select on public.workouts, public.weight_entries, public.pullup_tests to authenticated;
create policy "Owner reads own workouts" on public.workouts for select to authenticated using (user_id = (select auth.uid()) and (select public.is_app_owner()));
create policy "Owner reads own weight" on public.weight_entries for select to authenticated using (user_id = (select auth.uid()) and (select public.is_app_owner()));
create policy "Owner reads own tests" on public.pullup_tests for select to authenticated using (user_id = (select auth.uid()) and (select public.is_app_owner()));

create function public.save_workout(p_id uuid, p_day text, p_date date, p_sets jsonb, p_notes text, p_started_at timestamptz, p_duration integer, p_version integer, p_completed boolean)
returns integer language plpgsql security definer set search_path = '' as $$
declare next_version integer;
begin
  perform private.authorize_write();
  if p_date > (now() at time zone 'UTC')::date + 1 then raise check_violation; end if;
  if p_version = 0 then
    insert into public.workouts (id,user_id,day,date,sets,notes,started_at,duration,completed)
    values (p_id,auth.uid(),p_day,p_date,p_sets,p_notes,p_started_at,p_duration,p_completed)
    returning version into next_version;
  else
    update public.workouts set sets=p_sets, notes=p_notes, duration=p_duration, completed=p_completed, version=version+1, updated_at=now()
    where id=p_id and user_id=auth.uid() and version=p_version and day=p_day and date=p_date
    returning version into next_version;
    if next_version is null then raise exception 'conflict' using errcode='40001'; end if;
  end if;
  return next_version;
end;
$$;
create function public.save_weight(p_date date, p_kg numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.authorize_write();
  if p_date > (now() at time zone 'UTC')::date + 1 then raise check_violation; end if;
  insert into public.weight_entries values (auth.uid(),p_date,p_kg)
  on conflict (user_id,date) do update set kg=excluded.kg;
end;
$$;
create function public.save_pullup_test(p_date date, p_reps integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.authorize_write();
  if p_date > (now() at time zone 'UTC')::date + 1 then raise check_violation; end if;
  insert into public.pullup_tests values (auth.uid(),p_date,p_reps)
  on conflict (user_id,date) do update set reps=excluded.reps;
end;
$$;
create function public.delete_entry(p_kind text, p_id uuid default null, p_date date default null, p_version integer default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.authorize_write();
  if p_kind = 'workout' then
    delete from public.workouts where id=p_id and user_id=auth.uid() and version=p_version;
    if not found then raise exception 'conflict' using errcode='40001'; end if;
  elsif p_kind = 'weight' then delete from public.weight_entries where user_id=auth.uid() and date=p_date;
  elsif p_kind = 'test' then delete from public.pullup_tests where user_id=auth.uid() and date=p_date;
  else raise check_violation;
  end if;
end;
$$;

revoke all on function public.save_workout(uuid,text,date,jsonb,text,timestamptz,integer,integer,boolean), public.save_weight(date,numeric), public.save_pullup_test(date,integer), public.delete_entry(text,uuid,date,integer) from public, anon;
grant execute on function public.save_workout(uuid,text,date,jsonb,text,timestamptz,integer,integer,boolean), public.save_weight(date,numeric), public.save_pullup_test(date,integer), public.delete_entry(text,uuid,date,integer) to authenticated;
commit;
