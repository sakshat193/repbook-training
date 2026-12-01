import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROGRAM, newWorkout, workoutInput, weightInput, testInput, progression, localDate, trainingDate, retestStatus } from '../src/lib/domain';
import { mutationInput } from '../src/lib/mutations';

test('workout timestamps accept explicit ISO offsets without rewriting retry payloads', () => {
  const w = newWorkout('friday', '2026-01-02');
  for (const startedAt of ['2026-01-02T06:00:00.123Z', '2026-01-02T06:00:00.123456+00:00', '2026-01-02T11:30:00+05:30', '2026-01-02T01:00:00-05:00']) {
    const value = { ...w, startedAt };
    const parsed = workoutInput.safeParse(value);
    assert.equal(parsed.success, true, `Database/client timestamp must be valid: ${startedAt}`);
    assert.equal(parsed.data!.startedAt, startedAt, 'Retain exact timestamp text for idempotent retry fingerprints');
    const mutation = mutationInput.parse({ action: 'workout', value });
    assert.deepEqual(mutation, { action: 'workout', value });
  }
  for (const startedAt of ['not-a-date', '2026-02-30T06:00:00+00:00', '2026-01-02T06:00:00', '2026-01-02']) {
    assert.equal(workoutInput.safeParse({ ...w, startedAt }).success, false, 'Malformed or timezone-less timestamps remain invalid');
  }
});

test('India midnight sets the same date boundary for workout, weight and test writes', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-05T18:29:59Z') });
  assert.equal(trainingDate(), '2026-11-05');
  const future = '2026-11-06';
  assert.equal(workoutInput.safeParse(newWorkout('monday', future)).success, false);
  assert.equal(weightInput.safeParse({ date: future, kg: 70 }).success, false);
  assert.equal(testInput.safeParse({ date: future, reps: 2 }).success, false);
  assert.equal(workoutInput.safeParse(newWorkout('monday', '2026-10-01')).success, true, 'Delayed offline saves remain valid');
  assert.equal(mutationInput.safeParse({ action: 'delete-weight', date: future }).success, true, 'Old invalid entries can still be removed');
  t.mock.timers.tick(1000);
  assert.equal(trainingDate(), future);
  assert.equal(weightInput.safeParse({ date: future, kg: 70 }).success, true);
  assert.equal(workoutInput.safeParse(newWorkout('monday', future)).success, true);
  assert.equal(testInput.safeParse({ date: future, reps: 2 }).success, true);
});

test('routine preserves five days and Wednesday cardio before abs', () => {
  assert.deepEqual(PROGRAM.map(d => d.weekday), [1, 2, 3, 5, 6]);
  assert.equal(PROGRAM[1].exercises[2].id, 'inverted-row');
  assert.equal(PROGRAM[2].exercises[3].id, 'cardio');
  assert.equal(PROGRAM[2].exercises[4].id, 'cable-crunch');
  assert.equal(newWorkout('tuesday', '2026-11-03').sets.length, 13);
});
test('completed sets require correct metrics and reject unknown exercises', () => {
  const w = newWorkout('monday', '2026-11-02');
  w.sets[0] = { ...w.sets[0], done: true, reps: 10, load: 12.5 };
  assert.equal(workoutInput.safeParse(w).success, true);
  assert.equal(workoutInput.safeParse({ ...w, sets: [{ ...w.sets[0], reps: null }] }).success, false);
  assert.equal(workoutInput.safeParse({ ...w, sets: [{ ...w.sets[0], exercise: 'foreign-id' }] }).success, false);
  assert.equal(workoutInput.safeParse({ ...w, sets: [w.sets[0], w.sets[0]] }).success, false);
  assert.equal(workoutInput.safeParse({ ...w, sets: w.sets.map(s => ({ ...s, done: false })), completed: true }).success, false);
});
test('invalid calendar dates, future dates, string numbers and out-of-range weight rejected', () => {
  assert.equal(weightInput.safeParse({ date: '2026-02-30', kg: 70 }).success, false);
  assert.equal(weightInput.safeParse({ date: '2999-01-01', kg: 70 }).success, false);
  assert.equal(weightInput.safeParse({ date: '2026-01-01', kg: -1 }).success, false);
  assert.equal(weightInput.safeParse({ date: '2026-01-01', kg: '70' }).success, false);
  assert.equal(weightInput.safeParse({ date: '2026-01-01', kg: 70.5 }).success, true);
  assert.equal(testInput.safeParse({ date: '2026-01-01', reps: 1.5 }).success, false);
});
test('weighted progression requires all target sets at same load', () => {
  const ex = PROGRAM[0].exercises[0];
  const sets = newWorkout('monday', '2026-01-01').sets.filter(s => s.exercise === ex.id).map(s => ({ ...s, done: true, reps: 12, load: 15 }));
  assert.match(progression(ex, sets), /increase/i);
  assert.doesNotMatch(progression(ex, sets.slice(1)), /increase/i);
  assert.doesNotMatch(progression(ex, sets.map((s, i) => ({ ...s, load: i ? 15 : 10 }))), /increase/i);
});
test('assistance and negatives have their own progression criteria', () => {
  const ex = PROGRAM[3].exercises[1];
  const sets = newWorkout('friday', '2026-01-01').sets.filter(s => s.exercise === ex.id).map(s => ({ ...s, done: true, reps: 8, load: 20 }));
  assert.match(progression(ex, sets), /reduce assistance/i);
  const negative = PROGRAM[1].exercises[1];
  const ns = newWorkout('tuesday', '2026-01-01').sets.filter(s => s.exercise === negative.id).map(s => ({ ...s, done: true, reps: 5, seconds: 5 }));
  assert.match(progression(negative, ns), /achieved/i);
  assert.doesNotMatch(progression(negative, ns.map(s => ({ ...s, seconds: 3 }))), /achieved/i);
});
test('retest dates use calendar arithmetic and pulling recovery uses 48 hours', () => {
  const now = new Date('2026-11-04T06:00:00+05:30');
  assert.equal(localDate(now), '2026-11-04');
  const r = retestStatus('2026-10-07', '2026-11-03T12:00:00+05:30', now);
  assert.equal(r.due, true);
  assert.equal(r.recovered, false);
  assert.equal(retestStatus(null, null, now).recovered, true);
});
