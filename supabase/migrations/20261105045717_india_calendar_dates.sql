begin;
-- Date-only results use the owner's India calendar day at every write boundary.
-- Past writes remain valid so delayed offline sync and corrections keep their dates.
-- Replacing function bodies preserves existing ownership and EXECUTE privileges.

create or replace function public.save_workout(p_id uuid, p_day text, p_date date, p_sets jsonb, p_notes text, p_started_at timestamptz, p_duration integer, p_version integer, p_completed boolean)
returns integer language plpgsql security definer set search_path = '' as $$
declare next_version integer;
begin
  perform private.authorize_write();
  if p_date > (now() at time zone 'Asia/Kolkata')::date then raise check_violation; end if;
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
create or replace function public.save_weight(p_date date, p_kg numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.authorize_write();
  if p_date > (now() at time zone 'Asia/Kolkata')::date then raise check_violation; end if;
  insert into public.weight_entries values (auth.uid(),p_date,p_kg)
  on conflict (user_id,date) do update set kg=excluded.kg;
end;
$$;
create or replace function public.save_pullup_test(p_date date, p_reps integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.authorize_write();
  if p_date > (now() at time zone 'Asia/Kolkata')::date then raise check_violation; end if;
  insert into public.pullup_tests values (auth.uid(),p_date,p_reps)
  on conflict (user_id,date) do update set reps=excluded.reps;
end;
$$;
commit;
