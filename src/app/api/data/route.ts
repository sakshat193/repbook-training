import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authorized, body, dbError, failure, json } from '@/lib/server';
import { readAllPages } from '@/lib/pagination';
import { mutationInput } from '@/lib/mutations';

export async function GET() {
  try {
    const { db, user } = await authorized();
    const results = await Promise.all([
      readAllPages((from, to) => db.from('workouts').select('id,day,date,sets,notes,started_at,duration,version,completed').eq('user_id', user.id).order('date', { ascending: false }).order('id').range(from, to)),
      readAllPages((from, to) => db.from('weight_entries').select('date,kg').eq('user_id', user.id).order('date', { ascending: true }).range(from, to)),
      readAllPages((from, to) => db.from('pullup_tests').select('date,reps').eq('user_id', user.id).order('date', { ascending: true }).range(from, to))
    ]);
    return json({ workouts: results[0].map(({ started_at, ...w }) => ({ ...w, startedAt: started_at })), weights: results[1], tests: results[2], email: user.email, userId: user.id });
  } catch (error) { return failure(error); }
}
const mutation = z.union([mutationInput, z.object({ mutationId: z.uuid(), payload: mutationInput }).strict()]);
export async function POST(request: NextRequest) {
  try {
    const parsed = await body(request, mutation);
    const { db } = await authorized();
    if ('mutationId' in parsed) {
      const input = parsed.payload;
      const value = 'value' in input ? input.value : input;
      const { data, error } = await db.rpc('apply_mutation', { p_id: parsed.mutationId, p_action: input.action, p_value: value });
      dbError(error);
      return json(data);
    }
    const input = parsed;
    if (input.action === 'workout') {
      const w = input.value;
      const { data, error } = await db.rpc('save_workout', { p_id: w.id, p_day: w.day, p_date: w.date, p_sets: w.sets, p_notes: w.notes, p_started_at: w.startedAt, p_duration: w.duration, p_version: w.version, p_completed: w.completed });
      dbError(error);
      return json({ version: data });
    }
    if (input.action === 'weight' || input.action === 'test') {
      const { error } = input.action === 'weight' ? await db.rpc('save_weight', { p_date: input.value.date, p_kg: input.value.kg }) : await db.rpc('save_pullup_test', { p_date: input.value.date, p_reps: input.value.reps });
      dbError(error);
    } else {
      const { error } = await db.rpc('delete_entry', { p_kind: input.action.replace('delete-', ''), p_id: input.action === 'delete-workout' ? input.id : null, p_date: input.action === 'delete-workout' ? null : input.date, p_version: input.action === 'delete-workout' ? input.version : null });
      dbError(error);
    }
    return json({ ok: true });
  } catch (error) { return failure(error); }
}
