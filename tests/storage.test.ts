import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readAllPages } from '../src/lib/pagination';
import { lastPullingAt, newWorkout, retestStatus } from '../src/lib/domain';

test('pagination returns newer records beyond the provider row cap', async () => {
  const records = Array.from({ length: 1205 }, (_, i) => ({ id: i }));
  const result = await readAllPages(async (from, to) => ({ data: records.slice(from, to + 1), error: null }));
  assert.equal(result.length, 1205);
  assert.equal(result.at(-1)?.id, 1204);
});
test('pagination stops and reports a failed page rather than partial export', async () => {
  let calls = 0;
  await assert.rejects(() => readAllPages(async () => ++calls === 1 ? { data: Array(500).fill(1), error: null } : { data: null, error: new Error('unavailable') }), /unavailable/);
});
test('recovery for a historical session uses the logged date, not entry time', () => {
  const w = newWorkout('tuesday', '2026-01-01'); w.completed = true;
  assert.equal(retestStatus(null, lastPullingAt([w]), new Date('2026-11-04T12:00:00')).recovered, true);
  w.date = '2026-11-03'; w.startedAt = '2026-01-01T00:00:00Z';
  assert.equal(retestStatus(null, lastPullingAt([w]), new Date('2026-11-04T12:00:00')).recovered, false);
});
