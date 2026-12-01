import { Data, Workout } from './domain';
import { ApiError, Mutation, applyMutation, request } from './mutations';

type Identity = { userId: string; email: string; verifiedAt: number };
export type Draft = { key: string; workout: Workout; dirty: boolean; restUntil: number | null; updatedAt: number; fromHistory?: boolean };
export type Pending = { sequence: number; id: string; owner: string; change: Mutation; error?: string };
type Sealed = { iv: Uint8Array; ciphertext: ArrayBuffer };
type QueueRow = { sequence?: number; id: string; owner: string; sealed: Sealed };
export type DeviceView = { data: Data; pending: Pending[]; status: 'online' | 'offline' | 'syncing'; error: string };
const empty: Data = { workouts: [], weights: [], tests: [] };
const offlineLifetime = 7 * 86400000;

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = () => reject(transaction.error || new Error('Device storage was interrupted.')); transaction.onerror = () => reject(transaction.error); });
}

export class DeviceSession {
  private constructor(private db: IDBDatabase, private key: CryptoKey) {}
  identity: Identity | null = null;
  cloud: Data = empty;
  pending: Pending[] = [];
  status: DeviceView['status'] = 'offline';
  error = '';
  onChange: ((view: DeviceView) => void) | null = null;
  onAuthRequired: (() => void) | null = null;
  private syncing = false;
  private ended = false;
  private syncAbort: AbortController | null = null;
  private syncTask: Promise<void> | null = null;
  private writes = Promise.resolve();
  private readonly tabId = (() => {
    const saved = sessionStorage.getItem('repbook-tab');
    const id = saved || crypto.randomUUID();
    sessionStorage.setItem('repbook-tab', id);
    return id;
  })();
  private sourceDraft: Draft | null = null;

  static async open(): Promise<DeviceSession> {
    const opening = indexedDB.open('repbook-private', 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore('records');
      opening.result.createObjectStore('queue', { keyPath: 'sequence', autoIncrement: true });
    };
    const db = await result(opening);
    const generated = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const transaction = db.transaction('records', 'readwrite');
    const done = committed(transaction);
    const store = transaction.objectStore('records');
    const read = store.get('device-key');
    const key = await new Promise<CryptoKey>((resolve, reject) => {
      read.onsuccess = () => {
        if (!read.result) store.put(generated, 'device-key');
        resolve(read.result || generated);
      };
      read.onerror = () => reject(read.error);
    });
    await done;
    const device = new DeviceSession(db, key);
    device.identity = await device.read<Identity>('identity');
    if (device.identity) {
      device.cloud = await device.read<Data>(`snapshot:${device.identity.userId}`) || empty;
      device.pending = await device.readPending();
    }
    return device;
  }

  private async seal(value: unknown, name: string): Promise<Sealed> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, this.key, new TextEncoder().encode(JSON.stringify(value)));
    return { iv, ciphertext };
  }
  private async unseal<T>(sealed: Sealed, name: string): Promise<T> {
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv as Uint8Array<ArrayBuffer>, additionalData: new TextEncoder().encode(name) }, this.key, sealed.ciphertext);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  }
  private async read<T>(name: string): Promise<T | null> {
    const sealed = await result(this.db.transaction('records').objectStore('records').get(name));
    return sealed ? this.unseal<T>(sealed, name) : null;
  }
  private async put(name: string, value: unknown): Promise<void> {
    const sealed = await this.seal(value, name);
    const transaction = this.db.transaction('records', 'readwrite');
    const done = committed(transaction);
    transaction.objectStore('records').put(sealed, name);
    await done;
  }
  async locked(): Promise<boolean> { return !!await result(this.db.transaction('records').objectStore('records').get('locked')); }
  async unlock(): Promise<void> {
    const transaction = this.db.transaction('records', 'readwrite');
    const done = committed(transaction);
    transaction.objectStore('records').delete('locked');
    await done;
    this.ended = false;
  }
  canResume(): boolean { return !!this.identity && Date.now() - this.identity.verifiedAt <= offlineLifetime; }

  view(): DeviceView {
    return { data: this.pending.reduce((data, p) => applyMutation(data, p.change), this.cloud), pending: this.pending, status: this.status, error: this.error };
  }
  private emit() { this.onChange?.(this.view()); }

  async acceptSession(server: Data & { userId: string; email: string }, syncing = false): Promise<void> {
    if (!server.userId || !server.email) throw new Error('The account response could not be verified.');
    const identity = { userId: server.userId, email: server.email, verifiedAt: Date.now() };
    const cloud = { workouts: server.workouts, weights: server.weights, tests: server.tests };
    const [identitySealed, snapshotSealed] = await Promise.all([this.seal(identity, 'identity'), this.seal(cloud, `snapshot:${server.userId}`)]);
    const transaction = this.db.transaction('records', 'readwrite');
    const done = committed(transaction);
    try {
      transaction.objectStore('records').put(identitySealed, 'identity');
      transaction.objectStore('records').put(snapshotSealed, `snapshot:${server.userId}`);
    } catch (error) {
      transaction.abort(); await done.catch(() => {}); throw error;
    }
    await done;
    this.identity = identity; this.cloud = cloud;
    this.pending = await this.readPending();
    this.status = syncing ? 'syncing' : 'online';
    this.emit();
    if (navigator.storage?.persist) void navigator.storage.persist().catch(() => false);
  }

  private draftKey() { return `draft:${this.identity!.userId}:${this.tabId}`; }
  async drafts(): Promise<Draft[]> {
    if (!this.identity) return [];
    const store = this.db.transaction('records').objectStore('records');
    const [keys, values] = await Promise.all([result(store.getAllKeys()), result(store.getAll())]);
    const drafts: Draft[] = [];
    for (let i = 0; i < keys.length; i++) {
      const name = String(keys[i]);
      if (name.startsWith(`draft:${this.identity.userId}:`)) drafts.push(await this.unseal<Draft>(values[i], name));
    }
    return drafts.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async ownDraft(): Promise<Draft | null> { return this.identity ? this.read<Draft>(this.draftKey()) : null; }
  recover(draft: Draft) { this.sourceDraft = draft; }

  saveDraft(workout: Workout, dirty: boolean, restUntil: number | null, fromHistory = false): Promise<void> {
    if (this.ended) return Promise.reject(new Error('This device is locked.'));
    const draft: Draft = { key: this.draftKey(), workout: structuredClone(workout), dirty, restUntil, fromHistory, updatedAt: Date.now() };
    const writing = this.writes.catch(() => {}).then(async () => {
      const sealed = await this.seal(draft, draft.key);
      const transaction = this.db.transaction('records', 'readwrite');
      const done = committed(transaction);
      const store = transaction.objectStore('records');
      store.put({ ...sealed, updatedAt: draft.updatedAt }, draft.key);
      if (this.sourceDraft && this.sourceDraft.key !== draft.key) {
        const source = this.sourceDraft;
        const read = store.get(source.key);
        read.onsuccess = () => { if (read.result?.updatedAt === source.updatedAt) store.delete(source.key); };
      }
      await done;
      this.sourceDraft = null;
    });
    this.writes = writing;
    return writing;
  }
  async clearDraft(): Promise<void> {
    await this.writes.catch(() => {});
    const transaction = this.db.transaction('records', 'readwrite');
    const done = committed(transaction);
    transaction.objectStore('records').delete(this.draftKey());
    this.sourceDraft = null;
    await done;
  }

  private async readPending(): Promise<Pending[]> {
    const rows = await result(this.db.transaction('queue').objectStore('queue').getAll()) as Required<QueueRow>[];
    const pending: Pending[] = [];
    for (const row of rows) {
      if (row.owner === this.identity?.userId) {
        const contents = await this.unseal<{ change: Mutation; error?: string }>(row.sealed, `queue:${row.id}`);
        pending.push({ sequence: row.sequence, id: row.id, owner: row.owner, ...contents });
      }
    }
    return pending;
  }

  async enqueue(change: Mutation, draft?: Pick<Draft, 'workout' | 'restUntil' | 'fromHistory'> | null): Promise<void> {
    if (!this.identity) throw new Error('Sign in before recording on this device.');
    const id = crypto.randomUUID();
    const sealed = await this.seal({ change }, `queue:${id}`);
    // This transaction stores the full current record; an earlier failed draft must not
    // prevent recovery once storage is available. A new failure still rejects the save.
    await this.writes.catch(() => {});
    const nextDraft = draft ? { ...draft, key: this.draftKey(), dirty: false, updatedAt: Date.now() } : null;
    const draftSealed = nextDraft ? await this.seal(nextDraft, nextDraft.key) : null;
    const transaction = this.db.transaction(['queue', 'records'], 'readwrite');
    const done = committed(transaction);
    transaction.objectStore('queue').add({ id, owner: this.identity.userId, sealed });
    if (nextDraft) transaction.objectStore('records').put({ ...draftSealed, updatedAt: nextDraft.updatedAt }, nextDraft.key);
    if (draft === null) transaction.objectStore('records').delete(this.draftKey());
    await done;
    this.pending = await this.readPending();
    this.emit();
  }

  async sync(): Promise<void> {
    if (this.syncing || this.ended || !navigator.onLine || !this.identity) return;
    this.syncing = true;
    const controller = new AbortController();
    this.syncAbort = controller;
    const work = async () => {
      try {
        this.status = 'syncing'; this.error = ''; this.emit();
        const server = await request('/api/session', undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (server.userId !== this.identity!.userId) throw new ApiError(403, 'Sign in to the account that owns this device copy.');
        this.identity!.verifiedAt = Date.now();
        await this.put('identity', this.identity);
        this.pending = await this.readPending();
        const blockedWorkouts = new Set<string>();
        for (const pending of this.pending) {
          if (controller.signal.aborted) return;
          const workoutId = pending.change.action === 'workout' ? pending.change.value.id : null;
          if (pending.error || (workoutId && blockedWorkouts.has(workoutId))) {
            if (workoutId) blockedWorkouts.add(workoutId);
            continue;
          }
          try {
            const response = await request('/api/data', { mutationId: pending.id, payload: pending.change }, controller.signal);
            if (controller.signal.aborted) return;
            const nextCloud = response.replayed ? this.cloud : applyMutation(this.cloud, pending.change, response.version);
            const sealed = await this.seal(nextCloud, `snapshot:${this.identity!.userId}`);
            const transaction = this.db.transaction(['records', 'queue'], 'readwrite');
            const done = committed(transaction);
            transaction.objectStore('records').put(sealed, `snapshot:${this.identity!.userId}`);
            transaction.objectStore('queue').delete(pending.sequence);
            await done;
            this.cloud = nextCloud;
          } catch (error) {
            if (error instanceof ApiError && [400, 409].includes(error.status)) {
              const message = error.status === 409 ? 'Changed in another session. Your device copy needs review.' : error.message;
              const sealed = await this.seal({ change: pending.change, error: message }, `queue:${pending.id}`);
              const transaction = this.db.transaction('queue', 'readwrite');
              const done = committed(transaction);
              transaction.objectStore('queue').put({ sequence: pending.sequence, id: pending.id, owner: pending.owner, sealed });
              await done;
              if (workoutId) blockedWorkouts.add(workoutId);
            } else { throw error; }
          }
        }
        this.pending = await this.readPending();
        this.emit();
        try {
          const latest = await request('/api/data', undefined, controller.signal);
          if (controller.signal.aborted) return;
          if (latest.userId !== this.identity!.userId) throw new ApiError(403, 'Account changed.');
          await this.acceptSession(latest, true);
        } catch (error) {
          if (error instanceof ApiError && [401, 403].includes(error.status)) throw error;
          if (controller.signal.aborted) return;
          this.error = 'History refresh is pending. Confirmed saves are retained on this device.';
        }
        this.status = navigator.onLine ? 'online' : 'offline';
        this.emit();
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          this.error = 'Sign in again to sync. Your encrypted device records are retained.';
          this.onAuthRequired?.();
        } else if (error instanceof ApiError) {
          this.error = error.message;
        }
        this.pending = await this.readPending();
        this.status = 'offline'; this.emit();
      }
    };
    this.syncTask = (async () => {
      if (navigator.locks) await navigator.locks.request('repbook-sync', { ifAvailable: true }, lock => lock ? work() : Promise.resolve());
      else await work();
    })();
    try { await this.syncTask; } finally { this.syncing = false; this.syncAbort = null; }
  }

  async discardPending(): Promise<void> {
    const transaction = this.db.transaction('queue', 'readwrite');
    const done = committed(transaction);
    for (const pending of this.pending) transaction.objectStore('queue').delete(pending.sequence);
    await done;
    this.pending = []; this.emit();
  }
  async lock(): Promise<void> {
    this.ended = true;
    this.syncAbort?.abort();
    await this.syncTask?.catch(() => {});
    await this.writes.catch(() => {});
    const transaction = this.db.transaction(['records', 'queue'], 'readwrite');
    const done = committed(transaction);
    transaction.objectStore('records').clear();
    transaction.objectStore('records').put(this.key, 'device-key');
    transaction.objectStore('records').put(true, 'locked');
    transaction.objectStore('queue').clear();
    await done;
    this.identity = null; this.pending = []; this.cloud = empty;
  }
  close() { this.ended = true; this.syncAbort?.abort(); this.db.close(); }
}

export async function prepareOfflineShell(): Promise<void> {
  if (!('serviceWorker' in navigator)) throw new Error('This browser cannot prepare offline reloads.');
  await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  const registration = await navigator.serviceWorker.ready;
  const urls = [...Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'), el => el.src), ...Array.from(document.querySelectorAll<HTMLLinkElement>('link[href]'), el => el.href), ...performance.getEntriesByType('resource').map(entry => entry.name)];
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => reject(new Error('Offline reload preparation timed out.')), 15000);
    channel.port1.onmessage = event => { clearTimeout(timeout); event.data.ok ? resolve() : reject(new Error('Offline reload preparation failed.')); };
    registration.active!.postMessage({ type: 'prepare', urls }, [channel.port2]);
  });
}
