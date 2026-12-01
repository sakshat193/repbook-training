import { webkit, devices, expect, BrowserContext, Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { Data, Workout, trainingDate } from '../src/lib/domain';
import { Mutation, applyMutation, mutationInput } from '../src/lib/mutations';

// The real frontend, service worker, WebCrypto and IndexedDB run in WebKit.
// Auth/data responses use an isolated fixture so outage tests never modify personal records.
const upstream = process.env.TEST_URL || 'http://127.0.0.1:3001';
let base = '';
let transportBlocked = false;
const owner = { userId: '1276f248-3b18-4d0a-a3ec-3356feef6729', email: 'iphone-test@example.invalid' };
let cloud: Data = { workouts: [], weights: [], tests: [] };
let offline = false;
let authenticated = true;
let loseNextReply = false;
let writeDelay = 0;
let historyDelay = 0;
let failNextWrite = false;
const receipts = new Map<string, object>();
const attempts = new Map<string, number>();
const errors: string[] = [];
const diagnostics: string[] = [];
const passed: string[] = [];
function report(label: string) { passed.push(label); console.log('PASS ' + label); }
const profiles: string[] = [];
let context: BrowserContext;
let page: Page;

type FixtureRoute = { request: () => { url: () => string; method: () => string; postDataJSON: () => any }; fulfill: (value: { status?: number; json: unknown }) => Promise<void>; abort: (reason: string) => Promise<void> };
async function handleApi(route: FixtureRoute) {
    const request = route.request();
    if (offline || transportBlocked) { await route.abort('internetdisconnected'); return; }
    const url = new URL(request.url());
    if (url.pathname === '/api/auth') { await route.fulfill({ json: { ok: true } }); return; }
    if (!authenticated) { await route.fulfill({ status: 401, json: { error: 'Please sign in again.' } }); return; }
    if (url.pathname === '/api/session') { await route.fulfill({ json: owner }); return; }
    if (request.method() === 'GET') {
      if (historyDelay) await new Promise(resolve => setTimeout(resolve, historyDelay));
      // Model PostgREST timestamp serialization instead of echoing JS's trailing Z.
      const workouts = cloud.workouts.map(workout => ({ ...workout, startedAt: workout.startedAt.replace(/Z$/, '+00:00') }));
      await route.fulfill({ json: { ...cloud, workouts, ...owner } }).catch(() => {});
      return;
    }
    const body = request.postDataJSON();
    if (failNextWrite) { failNextWrite = false; await route.fulfill({ status: 503, json: { error: 'Could not save this entry. Please retry.' } }); return; }
    const parsed = mutationInput.safeParse(body.payload || body);
    if (!parsed.success) { await route.fulfill({ status: 400, json: { error: 'Invalid input.' } }); return; }
    const change: Mutation = parsed.data;
    const id = body.mutationId;
    attempts.set(id, (attempts.get(id) || 0) + 1);
    if (receipts.has(id)) { await route.fulfill({ json: { ...receipts.get(id), replayed: true } }); return; }
    if (writeDelay) await new Promise(resolve => setTimeout(resolve, writeDelay));
    const saved = change.action === 'workout' ? cloud.workouts.find(w => w.id === change.value.id) : null;
    if (change.action === 'workout' && (saved?.version || 0) !== change.value.version) {
      await route.fulfill({ status: 409, json: { error: 'This workout changed in another session.' } }); return;
    }
    const response = change.action === 'workout' ? { version: change.value.version + 1 } : { ok: true };
    cloud = applyMutation(cloud, change);
    receipts.set(id, response);
    if (loseNextReply) { loseNextReply = false; transportBlocked = true; await route.abort('connectionreset'); return; }
    await route.fulfill({ json: { ...response, replayed: false } }).catch(() => {});
}
async function attach(browser: BrowserContext) {
  for (const p of browser.pages()) watch(p);
  browser.on('page', watch);
}
function watch(p: Page) {
  p.on('pageerror', error => errors.push(error.message));
  p.on('dialog', dialog => dialog.accept());
  p.on('console', message => { if (message.type() === 'error') diagnostics.push(message.text().slice(0,400)); });
  p.on('requestfailed', request => diagnostics.push(new URL(request.url()).pathname + ' ' + request.failure()?.errorText));
}
async function launch(profile: string, disconnected = false, denySnapshot = false) {
  offline = disconnected;
  context = await webkit.launchPersistentContext(profile, {
    ...devices['iPhone 13'], headless: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.7444.0 Mobile/15E148 Safari/604.1'
  });
  await attach(context);
  if (denySnapshot) await context.addInitScript(`
    const putRecord = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (String(key).startsWith('snapshot:')) throw new DOMException('Storage quota reached', 'QuotaExceededError');
      return putRecord.call(this, value, key);
    };
  `);
  await context.setOffline(disconnected);
  page = context.pages()[0] || await context.newPage();
  await page.goto(base, { waitUntil: 'domcontentloaded' });
}
async function setOffline(value: boolean) { offline = value; await context.setOffline(value); }
const mobileNav = () => page.getByRole('navigation', { name: 'Mobile navigation', exact: true });
async function queueCount() {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('repbook-private'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const count = await new Promise<number>(resolve => { const r = db.transaction('queue').objectStore('queue').count(); r.onsuccess = () => resolve(r.result); });
    db.close(); return count;
  });
}
async function draftSaved() { await expect(page.getByText('Device draft · save to sync', { exact: true })).toBeVisible(); }
async function openPending() { const details = page.locator('.device-strip details').filter({ has: page.getByText('Review pending saves', { exact: true }) }); if (!await details.getAttribute('open')) await details.locator('summary').click(); }
async function retry() { await openPending(); await page.getByRole('button', { name: 'Retry cloud sync', exact: true }).click(); }

const fixtureServer = http.createServer(async (incoming, outgoing) => {
  if (/^\/api\/(data|session|auth)(?:\?|$)/.test(incoming.url || '')) {
    let body = '';
    for await (const chunk of incoming) body += chunk;
    await handleApi({
      request: () => ({ url: () => new URL(incoming.url!, base).href, method: () => incoming.method!, postDataJSON: () => JSON.parse(body) }),
      fulfill: async ({ status = 200, json }) => { if (!outgoing.destroyed) { outgoing.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); outgoing.end(JSON.stringify(json)); } },
      abort: async () => { outgoing.destroy(); }
    });
    return;
  }
  const target = new URL(incoming.url!, upstream);
  const forwarded = http.request(target, { method: incoming.method, headers: { ...incoming.headers, host: target.host }, agent: false }, response => {
    outgoing.writeHead(response.statusCode!, response.headers);
    response.pipe(outgoing);
  });
  forwarded.on('error', () => outgoing.destroy());
  incoming.pipe(forwarded);
});

try {
  await new Promise<void>(resolve => fixtureServer.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + (fixtureServer.address() as import('node:net').AddressInfo).port;
  const profile = await mkdtemp(path.join(tmpdir(), 'repbook-iphone-')); profiles.push(profile);
  await launch(profile);
  await expect(page.getByText('Offline reload ready', { exact: true })).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: /Mon/ }).click();
  await page.getByRole('button', { name: /Do this workout today|Start workout|Open today/ }).click();
  const performedDate = trainingDate(new Date(Date.now() - 7 * 86400000));
  await page.getByLabel('Performed on', { exact: true }).fill(performedDate);
  const load = () => page.getByRole('spinbutton', { name: 'Incline dumbbell press set 1 weight kg', exact: true });
  const reps = () => page.getByRole('spinbutton', { name: 'Incline dumbbell press set 1 reps', exact: true });
  await load().fill('15'); await reps().fill('10');
  await page.getByRole('textbox', { name: 'Session notes', exact: true }).fill('private-iphone-draft');
  await draftSaved();
  await page.reload();
  await expect(reps()).toHaveValue('10', { timeout: 15000 }); await expect(load()).toHaveValue('15');
  report('Unsaved draft survives reload');

  await setOffline(true);
  await reps().fill('11');
  await page.getByRole('button', { name: 'Log Incline dumbbell press set 1', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: false }).click();
  await page.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect.poll(queueCount).toBe(1);
  assert.equal(cloud.workouts.length, 0);
  await page.reload();
  await expect(reps()).toHaveValue('11');
  await expect(page.getByRole('button', { name: 'Edit Incline dumbbell press set 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  report('Offline save and full reload preserve checked sets');

  await page.getByRole('button', { name: 'Edit Incline dumbbell press set 1', exact: true }).click();
  await reps().fill('12'); await draftSaved();
  await context.close();
  await launch(profile, true);
  await page.getByRole('button', { name: /Resume Push/ }).click();
  await expect(reps()).toHaveValue('12');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  // A failed atomic queue save must leave the workout open, show feedback and allow retry.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function(...args: Parameters<IDBObjectStore['add']>) {
      if (this.name === 'queue') {
        IDBObjectStore.prototype.add = original;
        throw new DOMException('Device save failed. Retry after freeing storage.', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await page.getByRole('button', { name: 'Log 1 entered set & finish', exact: true }).click();
  await expect(page.locator('.workout-feedback')).toContainText('Device save failed');
  assert.equal(await page.locator('.workout-feedback').evaluate(node => { const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), true);
  await expect(reps()).toHaveValue('12');
  assert.equal(await queueCount(), 1);
  await page.getByRole('button', { name: 'Keep training', exact: true }).click();
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(...args: Parameters<IDBObjectStore['put']>) {
      if (this.name === 'records' && String(args[1]).startsWith('draft:')) {
        IDBObjectStore.prototype.put = original;
        throw new DOMException('Draft storage failed temporarily.', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await page.getByRole('textbox', { name: 'Session notes', exact: true }).fill('private-iphone-draft-after-storage-retry');
  await expect(page.getByText('Device save failed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await page.getByRole('button', { name: 'Log 1 entered set & finish', exact: true }).evaluate(button => { button.click(); button.click(); });
  await expect.poll(queueCount).toBe(2);
  report('Finish failure is visible, preserves entered data and can be retried offline');
  await mobileNav().getByRole('button', { name: 'Bodyweight', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Bodyweight (kg)', exact: true }).fill('73.4');
  await page.getByRole('button', { name: 'Save weight', exact: true }).click();
  await expect.poll(queueCount).toBe(3);
  report('Browser-process restart offline recovers unsaved draft and finished workout');

  const storage = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => { const r = indexedDB.open('repbook-private'); r.onsuccess = () => resolve(r.result); });
    const values = await new Promise<unknown[]>(resolve => { const r = db.transaction('records').objectStore('records').getAll(); r.onsuccess = () => resolve(r.result); });
    const key = values.find(v => v instanceof CryptoKey) as CryptoKey;
    const queued = await new Promise<unknown[]>(resolve => { const r = db.transaction('queue').objectStore('queue').getAll(); r.onsuccess = () => resolve(r.result); });
    const raw = JSON.stringify([...values, ...queued]);
    let exportDenied = false;
    try { await crypto.subtle.exportKey('raw', key); } catch { exportDenied = true; }
    const requests = await Promise.all((await caches.keys()).map(async name => (await (await caches.open(name)).keys()).map(r => r.url)));
    const shell = await (await caches.open('repbook-shell-v1')).match(new URL('/__offline_shell', location.origin).href);
    db.close();
    return { raw, exportDenied, requests: requests.flat(), shell: await shell?.text(), local: Object.keys(localStorage) };
  });
  assert.equal(storage.exportDenied, true);
  assert.doesNotMatch(storage.raw, /private-iphone-draft|73\.4|iphone-test@example/);
  assert.deepEqual(storage.local, []);
  assert.equal(storage.requests.some(url => /\/api\/|\/auth\/callback/.test(url)), false);
  assert.equal(storage.shell?.includes(owner.email), false);
  report('Encrypted IndexedDB, non-extractable key and public-only shell cache');

  loseNextReply = true;
  await setOffline(false);
  await expect.poll(() => cloud.workouts.length, { timeout: 15000 }).toBe(1);
  await expect(page.getByText('Offline · recording on this device', { exact: true })).toBeVisible();
  transportBlocked = false;
  await retry();
  await expect.poll(queueCount, { timeout: 20000 }).toBe(0);
  assert.equal(cloud.workouts.length, 1); assert.equal(cloud.workouts[0].version, 2); assert.equal(cloud.workouts[0].completed, true);
  assert.equal(cloud.workouts[0].date, performedDate, 'Delayed synchronization must retain the original performance date');
  assert.equal(cloud.workouts[0].sets[0].reps, 12); assert.equal(cloud.weights[0].kg, 73.4);
  assert.equal(cloud.workouts[0].notes, 'private-iphone-draft-after-storage-retry');
  assert.equal([...attempts.values()].some(count => count >= 2), true);
  report('Lost commit response retries once logically and drains ordered workout/weight saves');

  writeDelay = 2500; historyDelay = 15000;
  const began = Date.now();
  await page.getByRole('spinbutton', { name: 'Bodyweight (kg)', exact: true }).fill('74.1');
  await page.getByRole('button', { name: 'Save weight', exact: true }).click();
  await expect.poll(queueCount, { timeout: 1500 }).toBe(1);
  assert.ok(Date.now() - began < 2000, 'Local save should finish before a delayed network acknowledgement');
  await expect.poll(() => cloud.weights[0].kg, { timeout: 6000 }).toBe(74.1);
  await expect.poll(queueCount, { timeout: 6000 }).toBe(0);
  writeDelay = 0; historyDelay = 0;
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
  report('High latency and stalled history download do not block local recording or uploads');

  await mobileNav().getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: /Push.*Completed/ }).click();
  await page.getByRole('button', { name: 'Edit Incline dumbbell press set 1', exact: true }).click();
  await load().fill('17');
  await page.getByRole('button', { name: 'Log Incline dumbbell press set 1', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: false }).click();
  await page.getByRole('button', { name: 'Save progress', exact: true }).click();
  await expect.poll(queueCount).toBe(0);
  await expect.poll(() => cloud.workouts[0].version).toBe(3);
  assert.match(cloud.workouts[0].startedAt, /\+00:00$/, 'Reopened saves must retain the database timestamp text');
  await setOffline(true);
  await page.getByRole('textbox', { name: 'Session notes', exact: true }).fill('Offset timestamp draft: values and notes retained');
  await draftSaved();
  await page.reload();
  await expect(load()).toHaveValue('17');
  await expect(page.getByRole('textbox', { name: 'Session notes', exact: true })).toHaveValue('Offset timestamp draft: values and notes retained');
  await page.getByRole('button', { name: 'Finish workout', exact: true }).click();
  await page.getByRole('button', { name: 'Finish 1 logged set only', exact: true }).click();
  await expect.poll(queueCount).toBe(1);
  loseNextReply = true;
  await setOffline(false);
  await expect.poll(() => cloud.workouts[0].version).toBe(4);
  await expect(page.getByText('Offline · recording on this device', { exact: true })).toBeVisible();
  transportBlocked = false;
  await retry();
  await expect.poll(queueCount, { timeout: 20000 }).toBe(0);
  assert.equal(cloud.workouts[0].version, 4);
  assert.equal(cloud.workouts[0].completed, true);
  assert.equal(cloud.workouts[0].notes, 'Offset timestamp draft: values and notes retained');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
  report('Database timestamp survives reopening, Log/Save, offline draft recovery, Finish and lost-reply retry');

  cloud.workouts[0] = { ...cloud.workouts[0], version: cloud.workouts[0].version + 1, notes: 'Changed on another device' };
  await mobileNav().getByRole('button', { name: 'History', exact: true }).click();
  await page.getByRole('button', { name: /Push.*Completed/ }).click();
  await page.getByRole('button', { name: 'Edit Incline dumbbell press set 1', exact: true }).click();
  await load().fill('16');
  await page.getByRole('button', { name: 'Log Incline dumbbell press set 1', exact: true }).click();
  await page.getByRole('button', { name: 'Skip', exact: false }).click();
  await page.getByRole('button', { name: 'Save progress', exact: true }).click();
  await openPending();
  await expect(page.getByText(/A cloud record changed elsewhere/)).toBeVisible({ timeout: 15000 });
  assert.equal(cloud.workouts[0].notes, 'Changed on another device');
  assert.equal(await queueCount(), 1);
  await page.reload();
  await expect.poll(queueCount).toBe(1);
  report('A stale version stays queued for review without overwriting the other device');

  await setOffline(true);
  await page.getByRole('button', { name: 'Account and data', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Open your training book.', exact: true })).toBeVisible({ timeout: 3000 });
  assert.equal(await queueCount(), 0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Open your training book.', exact: true })).toBeVisible();
  report('Offline sign-out clears local records and survives restart as a locked app');
  await context.close();

  const authProfile = await mkdtemp(path.join(tmpdir(), 'repbook-expiry-')); profiles.push(authProfile);
  await launch(authProfile);
  await expect(page.getByText('Offline reload ready', { exact: true })).toBeVisible({ timeout: 30000 });
  await setOffline(true);
  await mobileNav().getByRole('button', { name: 'Bodyweight', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Bodyweight (kg)', exact: true }).fill('75.2');
  await page.getByRole('button', { name: 'Save weight', exact: true }).click();
  authenticated = false;
  await setOffline(false);
  await expect(page.getByRole('heading', { name: 'Open your training book.', exact: true })).toBeVisible({ timeout: 15000 });
  assert.equal(await queueCount(), 1);
  authenticated = true;
  await page.reload();
  await expect.poll(queueCount, { timeout: 20000 }).toBe(0);
  assert.equal(cloud.weights[0].kg, 75.2);
  report('Session expiry retains encrypted pending records until the same owner is authenticated');

  for (const width of [375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await mobileNav().getByRole('button', { name: 'Bodyweight', exact: true }).click();
  assert.ok(await page.getByRole('spinbutton', { name: 'Bodyweight (kg)', exact: true }).evaluate(input => parseFloat(getComputedStyle(input).fontSize)) >= 16);
  report('iPhone widths and 16px inputs avoid overflow and focus zoom');
  await mobileNav().getByRole('button', { name: 'Train', exact: true }).click();
  await page.getByRole('button', { name: /Tue/ }).click();
  await page.getByRole('button', { name: /Do this workout today|Start workout|Open today/ }).click();
  await page.getByRole('spinbutton', { name: 'Strict pull-ups set 1 reps', exact: true }).fill('1');
  await page.clock.install();
  await page.getByRole('button', { name: 'Log Strict pull-ups set 1', exact: true }).click();
  await expect(page.locator('.rest-timer strong')).toHaveText('3:00');
  await page.clock.fastForward(90000);
  await expect.poll(async () => {
    const remaining = (await page.locator('.rest-timer strong').textContent())!.split(':').map(Number);
    return remaining[0] * 60 + remaining[1];
  }).toBeLessThanOrEqual(90);
  report('Rest timer respects elapsed wall time across simulated suspension');
  await context.close();
  const quotaProfile = await mkdtemp(path.join(tmpdir(), 'repbook-quota-')); profiles.push(quotaProfile);
  await launch(quotaProfile, false, true);
  await expect(page.getByText('Device recovery is unavailable. Keep this page open until your changes reach the cloud.', { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('heading', { name: 'Make your next rep count.', exact: true })).toBeVisible();
  await expect(page.getByText('Offline reload ready', { exact: true })).toHaveCount(0);
  report('Storage quota failure is visible and online access remains usable');
  await mobileNav().getByRole('button', { name: 'Bodyweight', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Bodyweight (kg)', exact: true }).fill('76.3');
  failNextWrite = true;
  await page.getByRole('button', { name: 'Save weight', exact: true }).click();
  await expect(page.locator('.error-banner')).toContainText('Could not save this entry');
  assert.equal(await page.locator('.error-banner').evaluate(node => { const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), true);
  await expect(page.getByRole('spinbutton', { name: 'Bodyweight (kg)', exact: true })).toHaveValue('76.3');
  await page.getByRole('button', { name: 'Save weight', exact: true }).click();
  await expect.poll(() => cloud.weights.at(-1)?.kg).toBe(76.3);
  report('Shared form save failures are visible in the viewport and preserve values for retry');
  assert.deepEqual(errors, []);
  console.log(`PASS ${passed.length} iPhone/WebKit scenarios. Auth/backend outage responses were controlled fixtures. Physical iPhone Chrome was not available.`);
} catch (error) {
  console.error('BROWSER ERRORS', errors);
  console.error('DIAGNOSTICS', diagnostics.slice(-15));
  console.error('VISIBLE STATE', await page?.locator('body').innerText().catch(() => 'Unavailable'));
  throw error;
} finally {
  await context?.close().catch(() => {});
  fixtureServer.closeAllConnections();
  await new Promise<void>(resolve => fixtureServer.close(() => resolve()));
  // Only test-created temporary browser profiles are removed.
  for (const profile of profiles) {
    assert.equal(path.dirname(path.resolve(profile)), path.resolve(tmpdir()));
    assert.match(path.basename(profile), /^repbook-(iphone|expiry|quota)-/);
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
