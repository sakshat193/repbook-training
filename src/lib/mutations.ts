import { z } from 'zod';
import { Data, Workout, workoutInput, weightInput, testInput, calendarDateInput } from './domain';

export const mutationInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('workout'), value: workoutInput }).strict(),
  z.object({ action: z.literal('weight'), value: weightInput }).strict(),
  z.object({ action: z.literal('test'), value: testInput }).strict(),
  z.object({ action: z.literal('delete-workout'), id: z.uuid(), version: z.number().int().min(1) }).strict(),
  z.object({ action: z.literal('delete-weight'), date: calendarDateInput }).strict(),
  z.object({ action: z.literal('delete-test'), date: calendarDateInput }).strict()
]);
export type Mutation = z.infer<typeof mutationInput>;

export function applyMutation(data: Data, change: Mutation, version?: number): Data {
  switch (change.action) {
    case 'workout': {
      const workout: Workout = { ...change.value, version: version ?? change.value.version + 1 };
      return { ...data, workouts: [workout, ...data.workouts.filter(w => w.id !== workout.id)].sort((a, b) => b.date.localeCompare(a.date)) };
    }
    case 'weight':
      return { ...data, weights: [...data.weights.filter(w => w.date !== change.value.date), change.value].sort((a, b) => a.date.localeCompare(b.date)) };
    case 'test':
      return { ...data, tests: [...data.tests.filter(t => t.date !== change.value.date), change.value].sort((a, b) => a.date.localeCompare(b.date)) };
    case 'delete-workout': return { ...data, workouts: data.workouts.filter(w => w.id !== change.id) };
    case 'delete-weight': return { ...data, weights: data.weights.filter(w => w.date !== change.date) };
    case 'delete-test': return { ...data, tests: data.tests.filter(t => t.date !== change.date) };
  }
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function request(path: string, value?: unknown, signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(path, {
      ...(value ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) } : {}),
      cache: 'no-store', signal: controller.signal
    });
    const result = await response.json();
    if (!response.ok) throw new ApiError(response.status, result.error || 'Could not reach the server. Please retry.');
    return result;
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); }
}
