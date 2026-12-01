begin;
create table private.mutation_receipts (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  fingerprint bytea not null,
  result jsonb not null
);
revoke all on private.mutation_receipts from public, anon, authenticated;
alter table private.mutation_receipts enable row level security;

create function public.apply_mutation(p_id uuid, p_action text, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare receipt private.mutation_receipts%rowtype; digest bytea; result jsonb; next_version integer;
begin
  if not public.is_app_owner() then raise insufficient_privilege; end if;
  if p_id is null or p_action is null or p_value is null or octet_length(p_value::text) > 32768 then raise check_violation; end if;
  digest := sha256(convert_to(p_action || p_value::text,'UTF8'));
  -- Serialize duplicate requests, including an acknowledgement lost after commit.
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_id::text,0));
  select * into receipt from private.mutation_receipts where id=p_id;
  if found then
    if receipt.user_id <> auth.uid() or receipt.fingerprint <> digest then raise check_violation; end if;
    return receipt.result || '{"replayed":true}'::jsonb;
  end if;
  if p_action = 'workout' then
    next_version := public.save_workout((p_value->>'id')::uuid,p_value->>'day',(p_value->>'date')::date,p_value->'sets',p_value->>'notes',(p_value->>'startedAt')::timestamptz,(p_value->>'duration')::integer,(p_value->>'version')::integer,(p_value->>'completed')::boolean);
    result := jsonb_build_object('version',next_version);
  elsif p_action = 'weight' then
    perform public.save_weight((p_value->>'date')::date,(p_value->>'kg')::numeric);
    result := '{"ok":true}'::jsonb;
  elsif p_action = 'test' then
    perform public.save_pullup_test((p_value->>'date')::date,(p_value->>'reps')::integer);
    result := '{"ok":true}'::jsonb;
  elsif p_action in ('delete-workout','delete-weight','delete-test') then
    perform public.delete_entry(replace(p_action,'delete-',''),(p_value->>'id')::uuid,(p_value->>'date')::date,(p_value->>'version')::integer);
    result := '{"ok":true}'::jsonb;
  else raise check_violation;
  end if;
  insert into private.mutation_receipts values(p_id,auth.uid(),digest,result);
  return result || '{"replayed":false}'::jsonb;
end;
$$;
revoke all on function public.apply_mutation(uuid,text,jsonb) from public, anon;
grant execute on function public.apply_mutation(uuid,text,jsonb) to authenticated;
commit;
