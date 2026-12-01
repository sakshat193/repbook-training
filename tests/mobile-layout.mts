import { webkit, devices, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import path from 'node:path';

const browser = await webkit.launch({ headless: true });
const context = await browser.newContext({ ...devices['iPhone 13'], timezoneId: 'America/Los_Angeles' });
const page = await context.newPage();
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
page.on('dialog', dialog => dialog.accept());
await context.route('**/api/**', route => route.fulfill({ status: 401, json: { error: 'Sign in.' } }));
const nav = () => page.getByRole('navigation', { name: 'Mobile navigation', exact: true });
async function openToday() {
  const makeup = page.getByRole('button', { name: 'Do this workout today', exact: true });
  if (await makeup.count()) await makeup.click();
  else await page.getByRole('button', { name: /Start workout|Open today/ }).click();
}
async function checkLayout(label: string) {
  const issues = await page.evaluate(() => {
    const problems: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('page overflow');
    for (const selector of ['.workout-toolbar', '.entry-form', '.set-row', '.set-table-head', '.exercise-heading', '.section-title', '.weight-stats', '.preview-row', '.plan-footer']) {
      for (const parent of document.querySelectorAll(selector)) {
        const bounds = parent.getBoundingClientRect();
        const children = [...parent.children].map(child => ({ child, rect: child.getBoundingClientRect() }));
        for (const { child, rect } of children) {
          if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) problems.push(selector + ': child escapes');
          if (child instanceof HTMLLabelElement) {
            const input = child.querySelector('input');
            const field = input?.getBoundingClientRect();
            if (field && (field.left < rect.left - 1 || field.right > rect.right + 1)) problems.push(selector + ': input escapes label');
          }
        }
        for (let i = 0; i < children.length; i++) for (let j = i + 1; j < children.length; j++) {
          const a = children[i].rect, b = children[j].rect;
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) problems.push(selector + ': overlapping children');
        }
      }
    }
    return [...new Set(problems)];
  });
  assert.deepEqual(issues, [], label);
}
try {
  await page.clock.install({ time: new Date('2026-11-05T18:29:00Z') }); // 23:59 India, morning in LA.
  await page.goto(process.env.TEST_URL || 'http://127.0.0.1:3001');
  await page.getByRole('button', { name: 'Explore the demo', exact: true }).click();
  await page.getByRole('button', { name: /Mon/ }).click();
  await openToday();
  // Desktop WebKit cannot reproduce UIKit's date widget. Stress its intrinsic minimum explicitly.
  await page.addStyleTag({ content: 'input[type=date] { min-inline-size: 180px; }' });
  await checkLayout('Native date intrinsic width at 390px');

  for (const day of ['Mon', 'Tue', 'Wed', 'Fri', 'Sat']) {
    if (day !== 'Mon') { await page.getByRole('button', { name: 'Back to plan', exact: true }).click(); await page.getByRole('button', { name: new RegExp(day) }).click(); await openToday(); }
    // Long but valid previous metrics must wrap rather than draw over the next input.
    await page.locator('.previous-set').evaluateAll(nodes => nodes.forEach(node => { node.textContent = '1000 × 200 / 60s'; }));
    for (const width of [320, 360, 375, 390, 430, 844]) {
      await page.setViewportSize({ width, height: width === 844 ? 390 : 844 });
      await checkLayout(`${day} editor at ${width}px`);
    }
    await page.setViewportSize({ width: 320, height: 844 });
    const enlarged = await page.addStyleTag({ content: 'body { -webkit-text-size-adjust: 150%; } input, select, textarea { font-size: 20px !important; }' });
    await checkLayout(`${day} enlarged text at 320px`);
    await enlarged.evaluate(node => node.remove());
    if (day === 'Mon') {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.resolve('../repbook-fixed-mobile.png'), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await nav().getByRole('button', { name: 'Progress', exact: true }).click();
  for (const tab of ['Progress', 'Bodyweight', 'History']) {
    await nav().getByRole('button', { name: tab, exact: true }).click();
    for (const width of [320, 375, 390, 430]) { await page.setViewportSize({ width, height: 844 }); await checkLayout(`${tab} at ${width}px`); }
  }
  await nav().getByRole('button', { name: 'Train', exact: true }).click();
  await page.getByRole('button', { name: 'Back to plan', exact: true }).click();
  const friday = page.getByRole('button', { name: /^Fri/ });
  await friday.click();
  await expect(friday).not.toContainText('Logged');
  await expect(page.getByRole('button', { name: /Upcoming/ })).toBeDisabled();
  await openToday();
  await expect(page.getByLabel('Performed on', { exact: true })).toHaveValue('2026-11-05');
  await page.getByLabel('Performed on', { exact: true }).fill('2026-11-06');
  await expect(page.locator('.workout-feedback')).toContainText('Future results cannot be logged');
  await expect(page.getByLabel('Performed on', { exact: true })).toHaveValue('2026-11-05');
  await page.getByRole('spinbutton', { name: 'Strict pull-ups set 1 reps', exact: true }).fill('1');
  await page.getByRole('button', { name: 'Log Strict pull-ups set 1', exact: true }).click();
  await page.getByRole('button', { name: /Skip/ }).click();
  await page.getByRole('textbox', { name: 'Session notes', exact: true }).fill('First set felt strong.');
  await page.getByRole('button', { name: 'Save progress', exact: true }).click();
  await page.getByRole('button', { name: 'Back to plan', exact: true }).click();
  await expect(friday).not.toContainText('Logged');
  await openToday();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await page.getByRole('button', { name: 'Finish 1 logged set only', exact: true }).click();
  await expect(friday).toContainText('Logged');
  await expect(page.locator('.week-pill')).toContainText('4/5');
  await expect(page.getByText('Logged on Nov 5.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Open Nov 5 workout', exact: true }).click();
  await expect(page.getByLabel('Performed on', { exact: true })).toHaveValue('2026-11-05');
  await page.getByRole('button', { name: 'Back to plan', exact: true }).click();
  await page.getByRole('button', { name: /Mon/ }).click();
  await page.getByRole('button', { name: /(?:Log workout from|Open) Nov 2/ }).click();
  await expect(page.getByLabel('Performed on', { exact: true })).toHaveValue('2026-11-02');
  await page.clock.fastForward(120000);
  await expect(page.getByLabel('Performed on', { exact: true })).toHaveAttribute('max', '2026-11-06');
  await page.getByRole('button', { name: 'Back to plan', exact: true }).click();
  await friday.click();
  await openToday();
  await expect(page.getByLabel('Performed on', { exact: true })).toHaveValue('2026-11-06');
  await expect(page.getByRole('region', { name: /Last session.*notes/ })).toContainText('First set felt strong.');
  assert.deepEqual(errors, []);
  console.log('PASS: five workout templates, 320–844px, intrinsic date sizing, long previous metrics, adjacent forms, calendar preview/backfill, makeup completion and notes, and India midnight in a different browser timezone.');
} finally { await browser.close(); }
