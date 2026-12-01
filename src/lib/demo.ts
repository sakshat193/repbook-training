import { Data, localDate, newWorkout, PROGRAM } from './domain';
export function demoData(): Data {
  const workouts: Data['workouts'] = [];
  const weights: Data['weights'] = [];
  for (let i = 28; i > 0; i--) {
    const day = new Date(); day.setDate(day.getDate() - i);
    const date = localDate(day);
    const plan = PROGRAM.find(d => d.weekday === day.getDay());
    if (i % 3 === 0) weights.push({ date, kg: Number((73.2 - (28 - i) * .035 + Math.sin(i) * .2).toFixed(1)) });
    if (!plan) continue;
    const w = newWorkout(plan.id, date);
    w.startedAt = new Date(`${date}T08:00:00`).toISOString();
    w.duration = 2700 + (i % 5) * 120;
    w.completed = true; w.version = 1;
    w.sets = w.sets.map(s => {
      const e = plan.exercises.find(e => e.id === s.exercise)!;
      return { ...s, done: true, reps: e.kind === 'timed' || e.kind === 'cardio' ? null : e.min + (i < 14 ? Math.min(2, e.max - e.min) : 0), load: e.kind === 'weighted' ? (e.id.includes('press') ? 12.5 : 15) + (i < 14 ? 2.5 : 0) : e.kind === 'assisted' ? 25 : null, seconds: e.kind === 'negative' ? 4 : e.kind === 'timed' ? 30 : e.kind === 'cardio' ? 1500 : null };
    });
    workouts.push(w);
  }
  const date = new Date(); date.setDate(date.getDate() - 23);
  return { workouts: workouts.reverse(), weights, tests: [{ date: localDate(date), reps: 2 }] };
}
