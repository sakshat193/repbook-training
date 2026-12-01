import { z } from 'zod';

export type Exercise = { id: string; name: string; sets: number; min: number; max: number; kind: 'weighted' | 'bodyweight' | 'assisted' | 'negative' | 'timed' | 'cardio'; rest: number; note?: string };
export type Day = { id: string; name: string; weekday: number; title: string; focus: string; exercises: Exercise[]; note?: string };
const ex = (id: string, name: string, sets: number, min: number, max: number, kind: Exercise['kind'] = 'weighted', rest = 90, note?: string): Exercise => ({ id, name, sets, min, max, kind, rest, note });
export const PROGRAM: Day[] = [
  { id: 'monday', name: 'Monday', weekday: 1, title: 'Push', focus: 'Chest, shoulders & triceps', exercises: [
    ex('incline-press', 'Incline dumbbell press', 3, 8, 12, 'weighted', 150), ex('shoulder-press', 'Dumbbell shoulder press', 2, 8, 12, 'weighted', 150), ex('lateral-raise', 'Lateral raises', 2, 12, 15), ex('pushdown', 'Triceps pushdown', 2, 10, 15)
  ] },
  { id: 'tuesday', name: 'Tuesday', weekday: 2, title: 'Pull & control', focus: 'Pull-up progression & back', note: 'Perform pulling exercises while fresh. Use a securely fixed bar for rows and a stable box for negatives.', exercises: [
    ex('strict-pullup', 'Strict pull-ups', 2, 1, 1, 'bodyweight', 180, 'One clean rep per set. Build gradually.'), ex('negative-pullup', 'Negative pull-ups', 2, 3, 3, 'negative', 180, 'Lower for 3–5 seconds each rep. Build toward 2 × 5 five-second descents.'), ex('inverted-row', 'Inverted rows', 3, 8, 12, 'bodyweight', 150, 'Lower the bar slightly after all three sets reach 12.'), ex('scapular-pullup', 'Scapular pull-ups', 2, 6, 10, 'bodyweight', 90, 'Brief hold at the top.'), ex('db-curl', 'Dumbbell curls', 2, 10, 12), ex('rocking-plank', 'Long-lever rocking plank', 2, 20, 40, 'timed', 90)
  ] },
  { id: 'wednesday', name: 'Wednesday', weekday: 3, title: 'Legs & core', focus: 'Lower body, cardio & abs', exercises: [
    ex('squat', 'Squat or hack squat', 3, 6, 10, 'weighted', 180), ex('db-rdl', 'Dumbbell Romanian deadlift', 2, 8, 12, 'weighted', 150), ex('calf-raise', 'Calf raises', 3, 12, 15), ex('cardio', 'Cycling or incline walking', 1, 25, 25, 'cardio', 60, '25 minutes at a moderate effort, before abs.'), ex('cable-crunch', 'Weighted cable crunch', 2, 10, 15), ex('reverse-crunch', 'Reverse crunch', 2, 10, 15, 'bodyweight')
  ] },
  { id: 'friday', name: 'Friday', weekday: 5, title: 'Upper & practice', focus: 'Pull-up practice & upper body', note: 'Keep 1–2 clean reps available. Start strict sets with singles if doubles approach your maximum. Use enough assistance for controlled reps.', exercises: [
    ex('strict-pullup', 'Strict pull-ups', 3, 1, 2, 'bodyweight', 180), ex('assisted-pullup', 'Assisted pull-ups', 2, 6, 8, 'assisted', 180), ex('flat-press', 'Flat dumbbell press', 3, 8, 12, 'weighted', 150), ex('cable-row', 'Seated cable row', 2, 8, 12, 'weighted', 150), ex('cable-curl', 'Cable curls', 2, 10, 15), ex('pushdown', 'Triceps pushdown', 2, 10, 15)
  ] },
  { id: 'saturday', name: 'Saturday', weekday: 6, title: 'Legs & shoulders', focus: 'Lower body, shoulders & abs', exercises: [
    ex('leg-press', 'Leg press', 3, 8, 12, 'weighted', 180), ex('hamstring-curl', 'Hamstring curl', 3, 10, 15), ex('lateral-raise', 'Lateral raises', 2, 12, 15), ex('rear-delt-fly', 'Rear-delt fly', 2, 12, 15), ex('cardio', 'Moderate cardio', 1, 25, 25, 'cardio', 60, '25 minutes before abs.'), ex('cable-crunch', 'Weighted cable crunch', 2, 10, 15), ex('reverse-crunch', 'Reverse crunch', 2, 10, 15, 'bodyweight')
  ] }
];

export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
// This personal training book uses India calendar days, including when travelling.
export function trainingDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)!.value).join('-');
}
export const calendarDateInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const date = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === v && v >= '2000-01-01';
}, 'Choose a valid calendar date.');
export const dateInput = calendarDateInput.refine(v => v <= trainingDate(), 'Choose today or a past date (India time). Future results cannot be logged.');
const metric = z.number().finite().min(0).max(1000).nullable();
export const setInput = z.object({ exercise: z.string().max(50), index: z.number().int().min(0).max(4), reps: z.number().int().min(1).max(200).nullable(), load: metric, seconds: z.number().int().min(1).max(14400).nullable(), done: z.boolean() }).strict();
export type SetLog = z.infer<typeof setInput>;
export const workoutInput = z.object({
  id: z.uuid(), day: z.enum(['monday', 'tuesday', 'wednesday', 'friday', 'saturday']), date: dateInput,
  sets: z.array(setInput).min(1).max(30), notes: z.string().max(1000), startedAt: z.iso.datetime({ offset: true }),
  duration: z.number().int().min(0).max(86400), version: z.number().int().min(0).max(1000000), completed: z.boolean()
}).strict().superRefine((w, ctx) => {
  const plan = PROGRAM.find(d => d.id === w.day)!;
  const seen = new Set<string>();
  for (const [i, s] of w.sets.entries()) {
    const e = plan.exercises.find(e => e.id === s.exercise);
    const key = `${s.exercise}:${s.index}`;
    if (!e || s.index >= e.sets || seen.has(key)) { ctx.addIssue({ code: 'custom', message: 'Invalid or duplicate exercise set.', path: ['sets', i] }); continue; }
    seen.add(key);
    if (!s.done) continue;
    const timed = e.kind === 'timed' || e.kind === 'cardio';
    if (timed && !s.seconds) ctx.addIssue({ code: 'custom', message: 'Enter a duration for this set.', path: ['sets', i, 'seconds'] });
    if (!timed && !s.reps) ctx.addIssue({ code: 'custom', message: 'Enter reps for this set.', path: ['sets', i, 'reps'] });
    if ((e.kind === 'weighted' || e.kind === 'assisted') && s.load === null) ctx.addIssue({ code: 'custom', message: `Enter ${e.kind === 'assisted' ? 'assistance' : 'weight'} in kg for this set.`, path: ['sets', i, 'load'] });
    if (e.kind === 'negative' && (!s.seconds || s.seconds > 60)) ctx.addIssue({ code: 'custom', message: 'Enter seconds per descent, from 1 to 60.', path: ['sets', i, 'seconds'] });
  }
  if (w.completed && !w.sets.some(s => s.done)) ctx.addIssue({ code: 'custom', message: 'Log at least one set before finishing.' });
});
export type Workout = z.infer<typeof workoutInput>;
export const weightInput = z.object({ date: dateInput, kg: z.number().finite().min(20).max(400) }).strict();
export const testInput = z.object({ date: dateInput, reps: z.number().int().min(0).max(100) }).strict();
export type WeightEntry = z.infer<typeof weightInput>;
export type PullupTest = z.infer<typeof testInput>;
export type Data = { workouts: Workout[]; weights: WeightEntry[]; tests: PullupTest[] };

export function newWorkout(day: string, date = trainingDate()): Workout {
  const d = PROGRAM.find(d => d.id === day)!;
  return { id: crypto.randomUUID(), day: d.id as Workout['day'], date, sets: d.exercises.flatMap(e => Array.from({ length: e.sets }, (_, index) => ({ exercise: e.id, index, reps: null, load: null, seconds: null, done: false }))), notes: '', startedAt: new Date().toISOString(), duration: 0, version: 0, completed: false };
}
export function progression(e: Exercise, sets: SetLog[]): string {
  const s = sets.filter(s => s.exercise === e.id && s.done);
  if (e.kind === 'negative') return s.length >= e.sets && s.every(s => (s.reps ?? 0) >= 5 && (s.seconds ?? 0) >= 5) ? 'Goal achieved: 2 × 5 controlled five-second descents.' : 'Build toward 2 × 5 controlled five-second descents.';
  const all = s.length >= e.sets && s.every(s => (e.kind === 'timed' || e.kind === 'cardio' ? (s.seconds ?? 0) >= e.max * (e.kind === 'cardio' ? 60 : 1) : (s.reps ?? 0) >= e.max));
  const sameLoad = s.every(v => v.load === s[0]?.load);
  if (e.id === 'strict-pullup') return 'When comfortable, add one clean rep across your sets. Keep 1–2 reps available on Friday.';
  if (e.kind === 'assisted') return all && sameLoad ? 'If both sets felt comfortable, reduce assistance slightly.' : 'Reach both sets of eight comfortably before reducing assistance.';
  if (e.id === 'inverted-row') return all ? 'All three sets reached 12. Lower the bar slightly when comfortable.' : 'Reach 3 × 12 before lowering the bar.';
  if (e.kind === 'weighted') return all && sameLoad ? 'If all sets felt controlled, increase resistance slightly next time.' : 'Keep this load until all sets reach the top of the range with good control.';
  return e.kind === 'cardio' ? 'Keep the effort moderate; aim for 25 minutes.' : 'Build to the top of the range with good control.';
}
export function retestStatus(last: string | null, lastPulling: string | null, now = new Date()) {
  const next = last ? new Date(`${last}T12:00:00`) : null;
  if (next) next.setDate(next.getDate() + 28);
  return { due: !next || trainingDate(now) >= localDate(next), next: next ? localDate(next) : null, recovered: !lastPulling || now.valueOf() - new Date(lastPulling).valueOf() >= 48 * 3600000 };
}
export function lastPullingAt(workouts: Workout[]): string | null {
  const date = workouts.filter(w => w.completed && ['tuesday', 'friday'].includes(w.day)).map(w => w.date).sort().at(-1);
  // Date-only logs use the end of the logged day, conservatively allowing a full 48 hours.
  return date ? new Date(`${date}T23:59:59+05:30`).toISOString() : null;
}
export const formatDate = (date: string, short = false) => new Date(`${date}T12:00:00`).toLocaleDateString('en', { month: short ? 'short' : 'long', day: 'numeric', ...(short ? {} : { year: 'numeric' }) });
export const target = (e: Exercise) => `${e.sets} × ${e.min === e.max ? e.min : `${e.min}–${e.max}`}${e.kind === 'timed' ? ' sec' : e.kind === 'cardio' ? ' min' : ''}`;
