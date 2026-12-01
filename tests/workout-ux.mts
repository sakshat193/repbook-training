import { webkit, devices, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PROGRAM } from '../src/lib/domain';

const browser = await webkit.launch({ headless: true });
const context = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'Asia/Kolkata' });
const page = await context.newPage();
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
page.on('dialog', dialog => dialog.accept());
await context.route('**/api/**', route => route.fulfill({ status: 401, json: { error: 'Sign in.' } }));
const nav = () => page.getByRole('navigation', { name: 'Mobile navigation', exact: true });
const input = (name: string) => page.getByRole('spinbutton', { name, exact: true });
async function start(day: string) {
  await page.getByRole('button', { name: new RegExp(day) }).click();
  await page.getByRole('button', { name: /Do this workout today|Start workout|Open today/ }).click();
}
async function skipTimer() {
  const skip = page.getByRole('button', { name: /Skip/ });
  if (await skip.count()) await skip.click();
}
async function expectInViewport(locator: ReturnType<typeof page.locator>) {
  await expect(locator).toBeVisible();
  assert.ok(await locator.evaluate(node => { const rect = node.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= innerHeight; }), 'Feedback must be in the viewport');
}
try {
  await page.clock.setFixedTime(new Date('2026-12-05T10:00:00Z'));
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3001');
  await page.getByRole('button', { name: 'Explore the demo', exact: true }).click();
  await start('Mon');
  const date = page.getByLabel('Performed on', { exact: true });
  const notes = page.getByRole('textbox', { name: 'Session notes', exact: true });
  const previousNotes = page.getByRole('region', { name: /Last session.*notes/ });
  await expect(previousNotes).toContainText('No notes recorded.');
  await date.fill('2026-11-30');
  const lastNotes = 'Use a lower bench angle.\nKeep the last set controlled.';
  await notes.fill(lastNotes);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Progress saved. Pick up here anytime.', { exact: true })).toBeVisible();
  await date.fill('2026-12-05');
  await expect(previousNotes.locator('time')).toHaveAttribute('datetime', '2026-11-30');
  await expect(previousNotes).toContainText(lastNotes);
  await expect(previousNotes).toBeInViewport({ ratio: 1 });
  await expect(notes).toHaveValue('');
  await notes.fill('Today: bench angle felt good.');
  await expect(previousNotes).toContainText(lastNotes);
  await input('Incline dumbbell press set 1 weight kg').fill('15');
  await input('Incline dumbbell press set 1 reps').fill('10');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  const review = page.getByRole('region', { name: 'Review workout', exact: true });
  await expect(review).toBeVisible(); // Old app silently failed with an offscreen zero-logged-sets error.
  await expectInViewport(review.getByRole('heading', { name: 'Finish this workout?', exact: true }));
  await expect(review).toContainText('1 entered set');
  await review.getByRole('button', { name: 'Keep training', exact: true }).click();
  const log = () => page.getByRole('button', { name: 'Log Incline dumbbell press set 1', exact: true });
  await expect(log().locator('.lucide-check')).toHaveCount(0);
  await log().click(); await skipTimer();
  const edit = () => page.getByRole('button', { name: 'Edit Incline dumbbell press set 1', exact: true });
  await expect(edit()).toHaveAttribute('aria-pressed', 'true');
  await expect(edit()).toContainText('Edit');
  await expect(edit().locator('.lucide-check')).toHaveCount(1);
  await expect(input('Incline dumbbell press set 1 reps')).toHaveAttribute('readonly', '');
  await edit().click();
  await expect(log()).toHaveAttribute('aria-pressed', 'false');
  await expect(input('Incline dumbbell press set 1 reps')).not.toHaveAttribute('readonly');
  await expect(input('Incline dumbbell press set 1 reps')).toHaveValue('10');
  await input('Incline dumbbell press set 1 reps').fill('11');
  await log().click(); await skipTimer();
  for (const set of [2, 3]) {
    await input(`Incline dumbbell press set ${set} weight kg`).fill('15');
    await input(`Incline dumbbell press set ${set} reps`).fill('10');
    await page.getByRole('button', { name: `Log Incline dumbbell press set ${set}`, exact: true }).click(); await skipTimer();
  }
  await expect(page.getByLabel('Incline dumbbell press: all 3 sets logged', { exact: true })).toBeVisible();
  await page.locator('.exercise-card').first().screenshot({ path: path.resolve('../repbook-set-status.png') });
  await input('Dumbbell shoulder press set 1 weight kg').fill('10');
  await input('Dumbbell shoulder press set 1 reps').fill('8');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await review.screenshot({ path: path.resolve('../repbook-finish-review.png') });
  await review.getByRole('button', { name: 'Log 1 entered set & finish', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Make your next rep count.', exact: true })).toBeVisible();
  assert.ok(await page.evaluate(() => scrollY < 100), 'Finishing returns to the top, not the old workout scroll position');
  const tuesday = page.getByRole('button', { name: /^Tue/ });
  await tuesday.click();
  await nav().getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: /Push.*4 logged sets.*Completed/ }).click();
  await expect(notes).toHaveValue('Today: bench angle felt good.');
  await expect(previousNotes).toContainText(lastNotes);
  await expect(input('Dumbbell shoulder press set 1 reps')).toHaveValue('8');
  await expect(page.getByRole('button', { name: 'Edit Dumbbell shoulder press set 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const historyHeading = page.getByRole('heading', { name: 'Your training book.', exact: true });
  await page.goBack();
  await expect(historyHeading).toBeVisible();
  await page.goForward();
  await expect(notes).toHaveValue('Today: bench angle felt good.');
  await notes.fill('Unsaved history edit');
  await page.goBack();
  await expect(historyHeading).toBeVisible();
  await page.goForward();
  await expect(notes).toHaveValue('Unsaved history edit');
  await page.getByRole('button', { name: 'Back to History', exact: true }).click();
  await expect(historyHeading).toBeVisible();
  await nav().getByRole('button', { name: 'Train', exact: true }).click();
  await expect(tuesday).toHaveAttribute('aria-pressed', 'true');
  await start('Tue');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await expectInViewport(page.locator('.workout-feedback'));
  await expect(page.locator('.workout-feedback')).toContainText('Log at least one set');
  await input('Negative pull-ups set 1 reps').fill('3');
  await page.getByRole('button', { name: 'Log Negative pull-ups set 1', exact: true }).click();
  await expectInViewport(page.locator('.set-error'));
  await expect(page.locator('.set-error')).toContainText('Negative pull-ups, set 1');
  await expect(page.locator('.set-error')).toContainText('seconds per descent');
  await input('Negative pull-ups set 1 seconds per descent').fill('5');
  await page.getByRole('button', { name: 'Log Negative pull-ups set 1', exact: true }).click(); await skipTimer();
  await input('Dumbbell curls set 1 reps').fill('0'); // Invalid unlogged entry must not block logging a different valid set.
  await input('Strict pull-ups set 1 reps').fill('1');
  await page.getByRole('button', { name: 'Log Strict pull-ups set 1', exact: true }).click(); await skipTimer();
  await expect(page.getByRole('button', { name: 'Edit Strict pull-ups set 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await expectInViewport(page.locator('.set-error'));
  await expect(page.locator('.set-error')).toContainText('Dumbbell curls, set 1');
  await input('Dumbbell curls set 1 reps').fill('');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await review.getByRole('button', { name: 'Finish 2 logged sets only', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Make your next rep count.', exact: true })).toBeVisible();
  await start('Fri');
  for (const exercise of PROGRAM.find(day => day.id === 'friday')!.exercises) {
    for (let set = 1; set <= exercise.sets; set++) {
      if (exercise.kind === 'weighted' || exercise.kind === 'assisted') await input(`${exercise.name} set ${set} ${exercise.kind === 'assisted' ? 'assistance' : 'weight'} kg`).fill(exercise.kind === 'assisted' ? '0' : '20');
      await input(`${exercise.name} set ${set} reps`).fill(String(exercise.min));
      await page.getByRole('button', { name: `Log ${exercise.name} set ${set}`, exact: true }).click(); await skipTimer();
    }
  }
  await expect(page.locator('.check-set.checked')).toHaveCount(14);
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Make your next rep count.', exact: true })).toBeVisible();
  await expect(review).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log('PASS: previous session notes in view, current notes saved separately, explicit Log/Edit states, read-only logged values, exercise completion badge, finish review includes entered sets, empty/invalid finish feedback in viewport, partial finish, completed-history reopening and all 14 Friday sets finishing.');
} catch (error) {
  console.error('FEEDBACK', await page.locator('[role=alert]').evaluateAll(nodes => nodes.map(node => ({ text: node.textContent, top: node.getBoundingClientRect().top, viewport: innerHeight }))));
  throw error;
} finally { await browser.close(); }
