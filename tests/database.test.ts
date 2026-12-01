import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { Workout, newWorkout, workoutInput } from '../src/lib/domain';

test('Postgres migration enforces owner-only access, input constraints, atomic versions and write limits', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema auth;
      create role anon nologin;
      create role authenticated nologin;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated, anon;
      grant execute on function auth.uid() to authenticated, anon;
    `);
    const migrations = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).filter(file => file.endsWith('.sql')).sort()) {
      await db.exec(await readFile(new URL(file, migrations), 'utf8'));
    }
    const owner = crypto.randomUUID(), other = crypto.randomUUID();
    await db.query('insert into auth.users values ($1,$2,now()),($3,$4,now())', [owner, 'owner@example.com', other, 'other@example.com']);
    await db.query('insert into private.app_owner values ($1)', ['owner@example.com']);
    async function asUser(id: string, role = 'authenticated') {
      await db.exec(`reset role; set role ${role}`);
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
    }
    const w = newWorkout('monday', '2026-01-01');
    w.sets[0] = { ...w.sets[0], reps: 10, load: 12.5, done: true };
    const save = (version: number, sets = w.sets) => db.query<{ version: number }>('select public.save_workout($1,$2,$3,$4,$5,$6,$7,$8,$9) as version', [w.id,w.day,w.date,JSON.stringify(sets),'',w.startedAt,1200,version,true]);
    await asUser(owner);
    const boundary = (await db.query<{ today: string; tomorrow: string }>("select ((now() at time zone 'Asia/Kolkata')::date)::text as today, ((now() at time zone 'Asia/Kolkata')::date + 1)::text as tomorrow")).rows[0];
    await assert.rejects(() => db.query('select public.save_weight($1,70)', [boundary.tomorrow]), /check_violation/);
    await assert.rejects(() => db.query('select public.save_pullup_test($1,2)', [boundary.tomorrow]), /check_violation/);
    await assert.rejects(() => db.query('select public.save_workout($1,$2,$3,$4,$5,$6,$7,$8,$9)', [w.id,w.day,boundary.tomorrow,JSON.stringify(w.sets),'',w.startedAt,0,0,false]), /check_violation/);
    await db.query('select public.save_pullup_test($1,2)', [boundary.today]);
    assert.equal((await save(0)).rows[0].version, 1);
    // PostgREST returns PostgreSQL's ISO timestamp with an offset, not JS's trailing Z.
    const readback = (await db.query<{ value: Workout }>(`select jsonb_build_object(
      'id',id,'day',day,'date',date,'sets',sets,'notes',notes,'startedAt',started_at,
      'duration',duration,'version',version,'completed',completed
    ) as value from public.workouts where id=$1`, [w.id])).rows[0].value;
    assert.match(readback.startedAt, /[+-]\d{2}:\d{2}$/);
    assert.equal(workoutInput.safeParse(readback).success, true, 'A saved workout must remain editable after the actual PostgreSQL JSON round trip');
    w.startedAt = readback.startedAt;
    assert.equal((await save(1)).rows[0].version, 2);
    await assert.rejects(() => save(1), /conflict/);
    assert.equal((await db.query('select * from public.workouts')).rows.length, 1);
    await assert.rejects(() => db.query("insert into public.weight_entries values ($1,'2026-01-01',70)", [owner]), /permission denied/);
    await assert.rejects(() => db.query("select public.save_weight('2026-01-01',-5)"), /check constraint/);
    await assert.rejects(() => save(2, [{ ...w.sets[0], exercise: 'foreign-id' }]), /check constraint/);
    await assert.rejects(() => save(2, [{ ...w.sets[0], reps: null }]), /check constraint/);
    await asUser(other);
    assert.equal((await db.query('select * from public.workouts')).rows.length, 0);
    await assert.rejects(() => save(2), /insufficient_privilege|permission denied/);
    await assert.rejects(() => db.query("select public.save_weight('2026-01-01',70)"), /insufficient_privilege|permission denied/);
    await assert.rejects(() => db.query("select * from private.app_owner"), /permission denied/);
    await asUser('', 'anon');
    await assert.rejects(() => db.query('select * from public.workouts'), /permission denied/);
    await assert.rejects(() => db.query("select public.save_weight('2026-01-01',70)"), /permission denied/);
    await db.exec('reset role; update private.write_limits set requests=120,window_start=now()');
    await asUser(owner);
    await assert.rejects(() => db.query("select public.save_weight('2026-01-01',70)"), /rate_limit/);
    await db.exec("reset role; update private.write_limits set window_start=now()-interval '2 minutes'");
    await asUser(owner);
    await db.query("select public.save_weight('2026-01-01',70)");
    assert.equal((await db.query('select kg from public.weight_entries')).rows.length, 1);
    await assert.rejects(() => db.query("select public.delete_entry('workout',$1,null,1)", [w.id]), /conflict/);
    await db.query("select public.delete_entry('workout',$1,null,2)", [w.id]);
    assert.equal((await db.query('select * from public.workouts')).rows.length, 0);
    const requestId = crypto.randomUUID();
    const retryWorkout = newWorkout('monday', '2026-01-02');
    const mutate = (id: string, action: string, value: unknown) => db.query<{ result: { version?: number; replayed: boolean } }>('select public.apply_mutation($1,$2,$3) as result', [id, action, JSON.stringify(value)]);
    const first = await mutate(requestId, 'workout', retryWorkout);
    const retry = await mutate(requestId, 'workout', retryWorkout);
    assert.equal(first.rows[0].result.version, 1);
    assert.equal(first.rows[0].result.replayed, false);
    assert.equal(retry.rows[0].result.version, 1);
    assert.equal(retry.rows[0].result.replayed, true);
    assert.equal((await db.query<{ version: number }>('select version from public.workouts')).rows[0].version, 1);
    await assert.rejects(() => mutate(requestId, 'workout', { ...retryWorkout, notes: 'different payload' }), /check_violation/);
    const weightId = crypto.randomUUID();
    await mutate(weightId, 'weight', { date: '2026-01-02', kg: 71 });
    await mutate(crypto.randomUUID(), 'weight', { date: '2026-01-02', kg: 72 });
    await mutate(weightId, 'weight', { date: '2026-01-02', kg: 71 });
    assert.equal((await db.query<{ kg: string }>("select kg from public.weight_entries where date='2026-01-02'")).rows[0].kg, '72.00');
    await asUser(other);
    await assert.rejects(() => mutate(requestId, 'workout', retryWorkout), /insufficient_privilege|permission denied/);
  } finally { await db.close(); }
});
