'use client';
import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowRight, ArrowUpRight, BookOpen, Check, ChevronLeft, ChevronRight, CircleCheck, Clock3, Download, Dumbbell, Flame, LoaderCircle, LogOut, Plus, Scale, ShieldCheck, Target, Timer, Trash2, TrendingUp, X } from 'lucide-react';
import { Data, PROGRAM, Workout, formatDate, localDate, trainingDate, dateInput, lastPullingAt, newWorkout, progression, retestStatus, target, testInput, weightInput, workoutInput } from '@/lib/domain';
import { demoData } from '@/lib/demo';
import { ApiError, applyMutation, request } from '@/lib/mutations';
import { DeviceSession, DeviceView, Draft, prepareOfflineShell } from '@/lib/device';
import Chart from './chart';
import WorkoutEditor from './workout-editor';

type Tab = 'train' | 'progress' | 'weight' | 'history' | 'account';
type View = { tab: Tab; workoutId?: string };
const tabs = [{ id: 'train' as Tab, name: 'Train', icon: Dumbbell }, { id: 'progress' as Tab, name: 'Progress', icon: TrendingUp }, { id: 'weight' as Tab, name: 'Bodyweight', icon: Scale }, { id: 'history' as Tab, name: 'History', icon: BookOpen }];
const blank: Data = { workouts: [], weights: [], tests: [] };
function browserView(state: { repbook?: View } | null): View {
  const view = state?.repbook;
  return view && (view.tab === 'account' || tabs.some(tab => tab.id === view.tab)) ? view : { tab: 'train' };
}
function download(value: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Brand() { return <span className="brand"><span className="brand-mark"><Dumbbell size={23} strokeWidth={2.5}/></span>repbook<span className="brand-dot">.</span></span>; }

export default function Repbook({ configured }: { configured: boolean }) {
  const [mode, setMode] = useState<'loading' | 'login' | 'live' | 'demo'>('loading');
  const [data, setData] = useState<Data>(blank);
  const [email, setEmail] = useState('');
  const [view, setView] = useState<View>({ tab: 'train' });
  const { tab, workoutId } = view;
  const [selected, setSelected] = useState('monday');
  const [active, setActive] = useState<Workout | null>(null);
  const [historyDraft, setHistoryDraft] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const errorBanner = useRef<HTMLDivElement>(null);
  const [restUntil, setRestUntil] = useState<number | null>(null);
  const [restRemaining, setRestRemaining] = useState(0);
  const [sessionError, setSessionError] = useState('');
  const [today, setToday] = useState(trainingDate());
  const device = useRef<DeviceSession | null>(null);
  const [deviceView, setDeviceView] = useState<DeviceView | null>(null);
  const [deviceSaved, setDeviceSaved] = useState<'saving' | 'saved' | 'error'>('saved');
  const [storageError, setStorageError] = useState('');
  const [offlineReady, setOfflineReady] = useState(false);
  const [recoveries, setRecoveries] = useState<Draft[]>([]);
  const draftGeneration = useRef(0);
  const remoteSignOut = useRef<Promise<unknown> | null>(null);
  const editing = tab === 'train' && !historyDraft ? active : tab === 'history' && workoutId
    ? active?.id === workoutId ? active : data.workouts.find(workout => workout.id === workoutId)
    : null;

  function restoreDraft(draft: Draft | null) {
    setActive(draft?.workout || null);
    setHistoryDraft(!!draft?.fromHistory);
    setDirty(draft?.dirty || false);
    setRestUntil(draft?.restUntil || null);
    if (draft && !draft.fromHistory) setSelected(draft.workout.day);
  }
  async function showDevice(client: DeviceSession) {
    const view = client.view();
    setData(view.data); setDeviceView(view); setEmail(client.identity!.email);
    const own = await client.ownDraft();
    restoreDraft(own);
    setRecoveries((await client.drafts()).filter(d => d.key !== own?.key && d.dirty));
    setMode('live');
  }
  async function signedIn() {
    const server = await request('/api/data');
    await device.current?.unlock();
    await showVerifiedServer(server);
    setSessionError('');
  }
  async function showVerifiedServer(server: Data & { userId: string; email: string }) {
    const client = device.current;
    if (client) {
      try {
        await client.acceptSession(server);
        await showDevice(client);
        void client.sync();
        return;
      } catch {
        client.close(); device.current = null;
        setDeviceView(null); setOfflineReady(false);
        setStorageError('Device recovery is unavailable. Keep this page open until your changes reach the cloud.');
      }
    }
    setData(server); setEmail(server.email); setMode('live');
  }

  useEffect(() => {
    let cancelled = false;
    const weekday = new Date(`${trainingDate()}T12:00:00`).getDay();
    setSelected((PROGRAM.find(d => d.weekday >= weekday) || PROGRAM[0]).id);
    if (new URLSearchParams(window.location.search).has('auth_error')) {
      setSessionError('That sign-in link is invalid or expired. Request a new link and open it in the same browser.');
      window.history.replaceState(window.history.state, '', '/');
    }
    if (!configured) { setMode('login'); return; }
    async function initialize() {
      let client: DeviceSession | null = null;
      try {
        client = await DeviceSession.open();
        if (cancelled) { client.close(); return; }
        device.current = client;
        client.onChange = view => { if (!cancelled) { setDeviceView(view); setData(view.data); } };
        client.onAuthRequired = () => { if (!cancelled) { setSessionError('Sign in again to sync. Your device records are retained.'); setMode('login'); } };
        if (await client.locked()) { setMode('login'); return; }
        if (client.canResume()) { await showDevice(client); void client.sync(); return; }
      } catch {
        setStorageError('Device recovery is unavailable. Keep this page open until your changes reach the cloud.');
      }
      try {
        const server = await request('/api/data');
        if (cancelled) return;
        await showVerifiedServer(server);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          setMode('login');
          if (client?.identity) setSessionError('Sign in again to sync. Your device records are retained.');
        } else if (!client?.canResume()) {
          setSessionError('Connect and sign in once to prepare this device for offline recording.'); setMode('login');
        }
      }
    }
    void initialize();
    return () => { cancelled = true; device.current?.close(); device.current = null; };
  }, [configured]);

  useEffect(() => {
    const restoreView = () => { setView(browserView(window.history.state)); setError(''); };
    restoreView();
    window.addEventListener('popstate', restoreView);
    return () => window.removeEventListener('popstate', restoreView);
  }, []);

  useEffect(() => {
    if (mode !== 'live') return;
    if (!device.current) return;
    let cancelled = false;
    const sync = () => {
      if (document.visibilityState === 'visible') void device.current?.sync();
    };
    const offline = () => {
      if (device.current) { device.current.status = 'offline'; setDeviceView(device.current.view()); }
    };
    window.addEventListener('online', sync);
    window.addEventListener('offline', offline);
    window.addEventListener('pageshow', sync);
    document.addEventListener('visibilitychange', sync);
    const timer = setInterval(() => {
      const client = device.current;
      if (client && (client.pending.length || client.status === 'offline')) sync();
    }, 15000);
    void (async () => {
      if ('caches' in window && await caches.has('repbook-shell-v1') && !cancelled) setOfflineReady(true);
      if (navigator.onLine) {
        try { await prepareOfflineShell(); if (!cancelled) setOfflineReady(true); }
        catch { /* The readiness label stays absent until the shell is actually prepared. */ }
      }
    })();
    return () => {
      cancelled = true; clearInterval(timer);
      window.removeEventListener('online', sync); window.removeEventListener('offline', offline);
      window.removeEventListener('pageshow', sync); document.removeEventListener('visibilitychange', sync);
    };
  }, [mode]);
  useEffect(() => {
    if (mode !== 'live' || !active || !device.current) return;
    const generation = ++draftGeneration.current;
    setDeviceSaved('saving');
    void device.current.saveDraft(active, dirty, restUntil, historyDraft).then(() => {
      if (generation === draftGeneration.current) setDeviceSaved('saved');
    }).catch(() => {
      setDeviceSaved('error'); setStorageError('Your last edit could not be saved on this device. Export the session or save online before closing Chrome.');
    });
  }, [active, dirty, restUntil, historyDraft, mode]);
  useEffect(() => {
    const refresh = () => setToday(trainingDate());
    const id = setInterval(refresh, 60000);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(id); window.removeEventListener('pageshow', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  useEffect(() => {
    if (!dirty || (mode === 'live' && device.current && deviceSaved === 'saved')) return;
    const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, mode, deviceSaved]);
  useEffect(() => {
    if (!restUntil) return;
    const tick = () => { const left = Math.max(0, Math.ceil((restUntil - Date.now()) / 1000)); setRestRemaining(left); if (!left) setRestUntil(null); };
    tick(); const id = setInterval(tick, 500); return () => clearInterval(id);
  }, [restUntil]);
  useEffect(() => { if (!notice) return; const id = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(id); }, [notice]);
  useEffect(() => {
    if (!error || editing) return;
    const frame = requestAnimationFrame(() => {
      errorBanner.current?.focus({ preventScroll: true });
      errorBanner.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [error, editing]);

  async function run(action: () => Promise<void>) {
    if (busyRef.current) return false;
    busyRef.current = true; setBusy(true); setError('');
    try { await action(); return true; } catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); return false; }
    finally { busyRef.current = false; setBusy(false); }
  }
  function navigate(next: View, replace = false) {
    const current = browserView(window.history.state);
    if (current.tab !== next.tab || current.workoutId !== next.workoutId) {
      const state = { ...window.history.state, repbook: next };
      if (replace) window.history.replaceState(state, '');
      else window.history.pushState(state, '');
    }
    setView(next); setError(''); window.scrollTo({ top: 0, behavior: 'instant' });
  }
  const selectTab = (next: Tab) => navigate({ tab: next });
  function leaveHistory(id: string) {
    const current = browserView(window.history.state);
    if (current.tab === 'history' && current.workoutId === id) window.history.back();
  }
  function openHistory(id: string) {
    const current = browserView(window.history.state);
    if (current.tab !== 'history' || current.workoutId) selectTab('history');
    navigate({ tab: 'history', workoutId: id });
  }
  function confirmReplace() {
    return !dirty || window.confirm('You have unsaved changes. Discard them and open this workout?');
  }
  function start(day: string, date = today, fromHistory = false) {
    if (busyRef.current) return;
    const parsed = dateInput.safeParse(date);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    if (!confirmReplace()) return;
    const saved = data.workouts.find(w => w.day === day && w.date === date);
    const workout = saved ? structuredClone(saved) : newWorkout(day, date);
    setActive(workout); setHistoryDraft(fromHistory); setDirty(false); setRestUntil(null);
    if (fromHistory) navigate({ tab: 'history', workoutId: workout.id }, true);
    else { setSelected(day); selectTab('train'); }
  }
  function update(next: Workout) {
    if (active?.id !== next.id && !confirmReplace()) return false;
    if (active?.id !== next.id) { setHistoryDraft(tab === 'history'); setRestUntil(null); }
    setActive(next); setDirty(true); setError('');
    return true;
  }
  async function saveWorkout(workout: Workout, complete: boolean): Promise<boolean> {
    if (active?.id !== workout.id && !confirmReplace()) return false;
    const parsed = workoutInput.safeParse(workout);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return false; }
    const fromHistory = active?.id === workout.id ? historyDraft : tab === 'history';
    const workoutRest = active?.id === workout.id ? restUntil : null;
    return run(async () => {
      const next = { ...parsed.data, version: parsed.data.version + 1 };
      if (mode === 'live' && device.current) {
        await device.current.enqueue({ action: 'workout', value: parsed.data }, complete ? null : { workout: next, restUntil: workoutRest, fromHistory });
        setStorageError('');
        void device.current.sync();
      } else {
        const result = mode === 'demo' ? { version: next.version } : await request('/api/data', { action: 'workout', value: parsed.data });
        next.version = result.version;
        setData(d => applyMutation(d, { action: 'workout', value: parsed.data }, next.version));
      }
      setActive(complete ? null : next); setHistoryDraft(fromHistory); setDirty(false); setRestUntil(complete ? null : workoutRest);
      setNotice(complete ? mode === 'live' && device.current ? 'Workout finished and saved on this device. Cloud sync will retry when connected.' : 'Workout finished. Another session in the book.' : mode === 'live' && device.current ? 'Saved on this device. Cloud sync will retry when connected.' : 'Progress saved. Pick up here anytime.');
      if (complete) {
        if (tab === 'history') leaveHistory(workout.id);
        else window.scrollTo({ top: 0, behavior: 'instant' });
      }
    });
  }
  async function saveEntry(kind: 'weight' | 'test', value: unknown) {
    const parsed = (kind === 'weight' ? weightInput : testInput).safeParse(value);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    await run(async () => {
      const change = kind === 'weight' ? { action: 'weight' as const, value: parsed.data as Data['weights'][number] } : { action: 'test' as const, value: parsed.data as Data['tests'][number] };
      if (mode === 'live' && device.current) { await device.current.enqueue(change); void device.current.sync(); }
      else { if (mode !== 'demo') await request('/api/data', change); setData(d => applyMutation(d, change)); }
      setNotice(kind === 'weight' ? 'Bodyweight recorded.' : 'Pull-up test recorded.');
    });
  }
  async function remove(kind: 'workout' | 'weight' | 'test', id: string, version?: number) {
    if (!window.confirm('Delete this entry permanently?')) return;
    await run(async () => {
      const change = kind === 'workout' ? { action: 'delete-workout' as const, id, version: version! } : kind === 'weight' ? { action: 'delete-weight' as const, date: id } : { action: 'delete-test' as const, date: id };
      if (mode === 'live' && device.current) { await device.current.enqueue(change, active?.id === id ? null : undefined); void device.current.sync(); }
      else { if (mode !== 'demo') await request('/api/data', change); setData(d => applyMutation(d, change)); }
      if (active?.id === id) { setActive(null); setDirty(false); }
      setNotice('Deletion recorded.');
    });
  }
  async function closeWorkout() {
    if (tab === 'history' && workoutId) {
      if (editing !== active || !historyDraft) { leaveHistory(workoutId); return; }
    }
    if (dirty && !confirm('Discard this device draft? Saved progress and queued saves will stay.')) return;
    if (mode === 'live') await device.current?.clearDraft();
    setActive(null); setDirty(false); setRestUntil(null);
    if (tab === 'history' && workoutId) leaveHistory(workoutId);
  }
  async function signOut() {
    if ((dirty || deviceView?.pending.length) && !confirm('Sign out and erase device drafts and unsynced saves? Export them first if you want a copy.')) return;
    if (mode === 'live') {
      await device.current?.lock();
      if (navigator.onLine) remoteSignOut.current = request('/api/auth', { action: 'signout' }).catch(() => null);
    }
    setData(blank); setActive(null); setDirty(false); setDeviceView(null); setMode('login'); setRestUntil(null); setRecoveries([]);
  }
  if (mode === 'loading') return <main className="loading"><Brand/><LoaderCircle className="spin"/><p>Opening your training book…</p></main>;
  if (mode === 'login') return <Login configured={configured} sessionError={sessionError} onDemo={() => { setData(demoData()); setMode('demo'); }} onSignedIn={signedIn} beforeSend={async () => { await remoteSignOut.current; const client = device.current; if (client && await client.locked()) { await request('/api/auth', { action: 'signout' }); await client.unlock(); } }}/ >;

  const day = PROGRAM.find(d => d.id === selected)!;
  const retest = retestStatus(data.tests.at(-1)?.date || null, lastPullingAt(data.workouts));
  const monday = new Date(`${today}T12:00:00`); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const week = localDate(monday);
  const scheduled = new Date(monday); scheduled.setDate(scheduled.getDate() + day.weekday - 1);
  const scheduledDate = localDate(scheduled);
  const loggedDates = new Map<string, string>();
  for (const workout of data.workouts) {
    if (!workout.completed || workout.date < week || workout.date > today) continue;
    const latest = loggedDates.get(workout.day);
    if (!latest || workout.date > latest) loggedDates.set(workout.day, workout.date);
  }
  const loggedDate = loggedDates.get(day.id);
  const savedDate = loggedDate ?? data.workouts.find(w => w.day === day.id && w.date === scheduledDate)?.date;
  const planDate = savedDate ?? scheduledDate;
  const weekDone = loggedDates.size;

  return <div className="app-shell">
    <aside className="sidebar"><Brand/><div className="sidebar-caption">A stronger kind of routine.</div><nav aria-label="Main navigation">{tabs.map(t => <button key={t.id} className={tab === t.id ? 'nav-item selected' : 'nav-item'} onClick={() => selectTab(t.id)}><t.icon size={20}/>{t.name}{t.id === 'train' && active && !historyDraft && <span className="nav-live"/>}</button>)}</nav><div className="sidebar-bottom"><div className="private-note"><ShieldCheck size={20}/><span>{mode === 'demo' ? 'Sample training book' : 'Your private training book'}<small>{mode === 'demo' ? 'Explore before signing in' : 'Only your account has access'}</small></span></div><button className={tab === 'account' ? 'nav-item selected' : 'nav-item'} onClick={() => selectTab('account')}>Account & data <ChevronRight size={17}/></button></div></aside>
    <div className="main-shell"><header className="topbar"><div className="mobile-brand"><Brand/></div><div className="breadcrumb">Your training, on record.</div><div className="top-actions"><span className="date-label">{new Date(`${today}T12:00:00`).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' })}</span><button className="avatar" aria-label="Account and data" onClick={() => selectTab('account')}>{mode === 'demo' ? 'D' : email[0]?.toUpperCase()}</button></div></header>
    {mode === 'demo' && <div className="demo-banner"><span><strong>Demo mode</strong> Sample data. Changes reset on refresh.</span><button onClick={() => { if (dirty && !confirm('Leave demo and discard unsaved changes?')) return; setActive(null); setDirty(false); setData(blank); setMode('login'); }}>Use my own account <ArrowRight size={14}/></button></div>}
    <section className="device-strip" aria-label="Connection and saved data" hidden={mode !== 'live'}>
      <div role="status"><strong>{deviceView?.status === 'offline' ? 'Offline · recording on this device' : deviceView?.status === 'syncing' ? 'Syncing with cloud…' : 'Connected'}</strong><span>{deviceView?.pending.length ? `${deviceView.pending.length} pending cloud save${deviceView.pending.length === 1 ? '' : 's'}` : 'Cloud queue is clear'}</span>{offlineReady && <small>Offline reload ready</small>}</div>
      {storageError && <p role="alert">{storageError}</p>}
      {deviceView?.error && <p role="alert">{deviceView.error}</p>}
      {!offlineReady && <small>Keep the app open online until offline reload is ready.</small>}
      {(deviceView?.pending.length || 0) > 0 && <details><summary>Review pending saves</summary>{deviceView?.pending.some(p => p.error) && <p role="alert">A cloud record changed elsewhere. Your device copy is retained. Export it before discarding queued changes.</p>}<button className="text-button" onClick={() => download(deviceView?.pending, 'repbook-pending.json')}><Download size={14}/>Export pending saves</button><button className="text-button" disabled={busy || deviceView?.status === 'syncing'} onClick={() => run(async () => { if (!confirm('Discard queued changes and the current device draft? Some requests may already have reached the cloud.')) return; await device.current?.clearDraft(); await device.current?.discardPending(); setActive(null); setDirty(false); })}>Discard queued changes</button><button className="text-button" onClick={() => void device.current?.sync()}>Retry cloud sync</button></details>}
      {recoveries.length > 0 && <details open><summary>Recovered device drafts</summary>{recoveries.map(draft => <button className="text-button" key={draft.key} onClick={() => { if (dirty && !confirm('Replace the open draft with this recovered draft?')) return; device.current?.recover(draft); restoreDraft(draft); if (draft.fromHistory) openHistory(draft.workout.id); else selectTab('train'); setRecoveries(r => r.filter(d => d.key !== draft.key)); }}>Resume {PROGRAM.find(d => d.id === draft.workout.day)?.title} · {formatDate(draft.workout.date, true)}</button>)}</details>}
    </section><main className="main-content" id="main-content"><a className="skip-link" href="#page-title">Skip to content</a>
      {error && !editing && <div className="error-banner" role="alert" tabIndex={-1} ref={errorBanner}><span>{error}</span><button aria-label="Dismiss error" onClick={() => setError('')}><X size={18}/></button></div>}
      {active && historyDraft && dirty && !editing && <button className="text-button" onClick={() => openHistory(active.id)}>Resume workout draft · {formatDate(active.date, true)}</button>}
      {tab === 'train' && !editing && <>
        <div className="page-heading"><div><span className="quiet-label">Consistency over perfection</span><h1 id="page-title">Make your next rep count.</h1><p>Five days. A clear plan. Progress you can see.</p></div><div className="week-pill"><Flame size={18}/><b>{weekDone}/5</b> this week</div></div>
        <section className="week-strip" aria-label="Weekly workout schedule">
          {Array.from({ length: 7 }, (_, i) => {
            const date = new Date(monday); date.setDate(date.getDate() + i);
            const plan = PROGRAM.find(d => d.weekday === date.getDay());
            if (!plan) return <div key={i} className="week-day rest-day"><span>{date.toLocaleDateString('en', { weekday: 'short' })}</span><strong>{date.getDate()}</strong><small>Rest</small></div>;
            return <button key={i} className={`week-day ${selected === plan.id ? 'active' : ''} ${localDate(date) === today ? 'today' : ''}`} onClick={() => setSelected(plan.id)} aria-pressed={selected === plan.id}>
              <span>{plan.name.slice(0, 3)}</span><strong>{date.getDate()}</strong><small>{loggedDates.has(plan.id) ? <><Check size={12}/> Logged</> : plan.title.split(' &')[0]}</small>
            </button>;
          })}
        </section>
        <div className="dashboard-grid"><section className="panel plan-panel"><div className="plan-heading"><div><div className="subtle-heading">{day.name}&apos;s workout</div><h2>{day.title}</h2><p>{day.focus}</p></div><span className="plan-illustration"><Dumbbell size={34} strokeWidth={1.5}/></span></div><div className="plan-metadata"><span><Activity size={15}/>{day.exercises.length} exercises</span><span><Target size={15}/>{day.exercises.reduce((s, e) => s + e.sets, 0)} sets</span><span><Clock3 size={15}/>2–3 min compound rest</span></div><div className="exercise-preview">{day.exercises.map((e, i) => <div className="preview-row" key={e.id}><span className="exercise-number">{String(i + 1).padStart(2, '0')}</span><div><strong>{e.name}</strong><small>{e.kind === 'cardio' ? 'Moderate effort · before abs' : e.kind === 'negative' ? '3–5 sec descent per rep' : e.kind === 'assisted' ? 'Controlled reps with assistance' : e.kind === 'weighted' ? 'Controlled reps' : 'Bodyweight'}</small></div><span className="target-pill">{target(e)}</span></div>)}</div>{day.note && <p className="plan-note"><BookOpen size={16}/>{day.note}</p>}
          <div className="plan-date-note">
            <strong>Scheduled {formatDate(scheduledDate, true)}</strong>
            <p>{loggedDate ? `Logged on ${formatDate(loggedDate, true)}.` : scheduledDate > today ? 'Preview your upcoming plan. Record results after you train.' : scheduledDate < today ? 'Backfill only if you trained that day. A missed workout stays unlogged.' : 'Log the work you actually do today.'}</p>
          </div>
          <div className="plan-footer">
            <button className="primary" disabled={planDate > today} onClick={() => start(day.id, planDate)}>{planDate > today ? `Upcoming · ${formatDate(planDate, true)}` : savedDate ? `Open ${formatDate(planDate, true)} workout` : planDate < today ? `Log workout from ${formatDate(planDate, true)}` : 'Start workout'}<ArrowRight size={18}/></button>
            {planDate !== today && <button className="secondary" onClick={() => start(day.id, today)}>Do this workout today</button>}
          </div>
        </section>
        <aside className="dashboard-aside"><section className="panel weekly-panel"><div className="section-title"><h3>This week</h3><span className="blue-dot"/></div><div className="week-tally"><strong>{weekDone}<span> / 5</span></strong><span>sessions<br/>in the book</span></div><div className="week-bars">{PROGRAM.map(d => <div key={d.id} className={loggedDates.has(d.id) ? 'filled' : ''}><span>{d.name[0]}</span></div>)}</div><p>{weekDone === 5 ? 'Your week is complete. Make room for recovery.' : 'Every logged session is a step forward.'}</p></section>
        <section className="panel pullup-card"><div className="section-title"><h3>One clean rep at a time</h3><ArrowUpRight size={18}/></div><div className="pullup-stat">{data.tests.at(-1)?.reps ?? '—'}<span>max strict pull-ups</span></div><p>{retest.next ? `Next retest: ${formatDate(retest.next, true)}` : 'Log a baseline to start your progression.'}</p><button className="text-button" onClick={() => selectTab('progress')}>View pull-up progression <ChevronRight size={15}/></button></section>
        <section className="weight-glance"><Scale size={21}/><div><small>Latest bodyweight</small><strong>{data.weights.at(-1)?.kg ?? '—'} <span>kg</span></strong></div><button aria-label="Log bodyweight" className="icon-button" onClick={() => selectTab('weight')}><Plus size={19}/></button></section></aside></div>
        <p className="recovery-note"><ShieldCheck size={16}/>Rest days are part of the plan. Thursday & Sunday are yours to recover.</p>
      </>}
      {editing && <WorkoutEditor key={editing.id} workout={editing}
        previous={data.workouts.filter(w => w.completed && w.date < editing.date).sort((a, b) => b.date.localeCompare(a.date))}
        dirty={editing === active && dirty} busy={busy} today={today} actionError={error} fromHistory={tab === 'history'}
        onDownload={() => download(editing, `repbook-draft-${editing.date}.json`)}
        deviceState={mode === 'live' && device.current ? editing === active && deviceSaved === 'saving' ? 'Saving device draft…' : editing === active && deviceSaved === 'error' ? 'Device save failed' : editing === active && dirty ? 'Device draft · save to sync' : deviceView?.pending.some(p => p.change.action === 'workout' && p.change.value.id === editing.id) ? 'Saved on device · pending sync' : editing.version ? 'Saved to cloud' : 'Device draft' : undefined}
        onUpdate={update} onSave={saveWorkout} onClose={() => void run(closeWorkout)}
        onTimer={seconds => { setRestRemaining(seconds); setRestUntil(Date.now() + seconds * 1000); }}
        onDate={date => start(editing.day, date, tab === 'history')}/>}
      {tab === 'progress' && <Progress data={data} busy={busy} today={today} retest={retest} onSave={value => saveEntry('test', value)} onDelete={date => remove('test', date)}/>}
      {tab === 'weight' && <Weight data={data} busy={busy} today={today} onSave={value => saveEntry('weight', value)} onDelete={date => remove('weight', date)}/>}
      {tab === 'history' && !editing && <><div className="page-heading"><div><span className="quiet-label">The work adds up</span><h1 id="page-title">Your training book.</h1><p>Every session, with the details that matter.</p></div><span className="count-badge">{data.workouts.filter(w => w.completed).length} completed</span></div><section className="panel history-list">{!data.workouts.length ? <Empty icon={BookOpen} title="A fresh page." text="Your first saved workout will appear here."/> : data.workouts.map(w => { const d = PROGRAM.find(d => d.id === w.day)!; return <article className="history-row" key={w.id}><span className={`history-symbol ${w.completed ? '' : 'draft'}`}>{w.completed ? <Check size={20}/> : <Clock3 size={20}/>}</span><button className="history-open" onClick={() => openHistory(w.id)}><strong>{d.title}</strong><span>{formatDate(w.date, true)} · {w.sets.filter(s => s.done).length} logged sets · {w.completed ? 'Completed' : 'Draft'}</span></button><button className="icon-button" aria-label={`Open ${d.title} on ${w.date}`} onClick={() => openHistory(w.id)}><ChevronRight size={19}/></button><button className="icon-button danger" disabled={busy} aria-label={`Delete ${d.title} on ${w.date}`} onClick={() => remove('workout', w.id, w.version)}><Trash2 size={17}/></button></article>; })}</section></>}
      {tab === 'account' && <><div className="page-heading"><div><span className="quiet-label">Your book belongs to you</span><h1 id="page-title">Account & data.</h1><p>{mode === 'demo' ? 'You’re exploring sample data.' : email}</p></div><ShieldCheck size={30} className="blue"/></div><div className="account-grid"><section className="panel account-card"><ShieldCheck size={24}/><h2>Private by design</h2><p>{mode === 'demo' ? 'Demo data lives in memory and resets when you refresh.' : 'Your data is stored in your private database and is available only to your verified account.'}</p><p>Sign-in uses an emailed link, or a code when configured. Session cookies are HttpOnly. Encrypted recovery copies and pending saves are stored in this browser. Signing out erases them from this device.</p><button className="secondary" disabled={busy} onClick={() => void run(signOut)}><LogOut size={17}/>{mode === 'demo' ? 'Leave demo' : 'Sign out'}</button></section><section className="panel account-card"><Download size={24}/><h2>Keep a copy</h2><p>Download your workout logs, bodyweight entries and pull-up tests as a JSON file. Keep the download somewhere private.</p><button className="primary" onClick={() => download({ exportedAt: new Date().toISOString(), units: 'kg', ...data }, `repbook-${today}.json`)}><Download size={17}/>Export my data</button><hr/><h3>Want to remove an entry?</h3><p>Delete individual records from History, Bodyweight or Progress. To erase the entire account, delete its user in Supabase Authentication; database records are deleted with it.</p></section></div></>}
    </main><footer className="app-footer"><span>repbook. <span>Small steps. Lasting strength.</span></span><span><ShieldCheck size={13}/>{mode === 'demo' ? 'Sample data' : 'Private & personal'}</span></footer></div>
    <nav className="bottom-nav" aria-label="Mobile navigation">{tabs.map(t => <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => selectTab(t.id)}><t.icon size={21}/><span>{t.name}</span></button>)}</nav>
    {restUntil && <div className="rest-timer" role="status"><Timer size={21}/><div><small>Rest timer</small><strong>{Math.floor(restRemaining / 60)}:{String(restRemaining % 60).padStart(2, '0')}</strong></div><button onClick={() => setRestUntil(null)}>Skip <X size={15}/></button></div>}
    {notice && <div className="toast" role="status"><CircleCheck size={18}/>{notice}</div>}
  </div>;
}

function Login({ configured, sessionError, onDemo, onSignedIn, beforeSend }: { configured: boolean; sessionError: string; onDemo: () => void; onSignedIn: () => Promise<void>; beforeSend: () => Promise<void> }) {
  const [email, setEmail] = useState(''); const [code, setCode] = useState(''); const [sent, setSent] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState(sessionError); const [cooldown, setCooldown] = useState(0);
  useEffect(() => { if (!cooldown) return; const id = setTimeout(() => setCooldown(c => c - 1), 1000); return () => clearTimeout(id); }, [cooldown]);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { if (sent) { await request('/api/auth', { action: 'verify', email, token: code }); await onSignedIn(); } else { await beforeSend(); await request('/api/auth', { action: 'send', email }); setSent(true); setCooldown(60); } } catch (e) { setError(e instanceof Error ? e.message : 'Please retry.'); } finally { setBusy(false); }
  }
  const signinForm = <form onSubmit={submit}>{!sent ? <label>Email address<input type="email" name="email" autoComplete="email" placeholder="you@example.com" required maxLength={254} value={email} onChange={e => setEmail(e.target.value)} disabled={busy || !configured}/></label> : <label>Sign-in code<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,8}" placeholder="Enter your email code" required minLength={6} maxLength={8} value={code} onChange={e => setCode(e.target.value)} disabled={busy}/></label>}<button type="submit" className="primary wide" disabled={busy || !configured}>{busy ? <LoaderCircle className="spin" size={18}/> : <>{sent ? 'Sign in securely' : 'Email me a sign-in link'}<ArrowRight size={18}/></>}</button></form>;
  return <main className="login-shell"><div className="login-story"><Brand/><div className="story-content"><div className="story-rule"/><h1>Put the work in.<br/>See it add up.</h1><p>A little structure for your training.<br/>A clear picture of your progress.</p><div className="notebook-art" aria-hidden="true"><div><Check/>Show up</div><div><Check/>Log your sets</div><div><TrendingUp/>Build on last time</div><div className="art-line"/><span>Your next chapter starts with one rep.</span></div></div><span className="story-bottom">Your five-day plan. Your own pace.</span></div><div className="login-form-side"><div className="mobile-login-brand"><Brand/></div><div className="login-card"><span className="login-icon"><BookOpen size={28}/></span><h2>{sent ? 'Check your inbox.' : 'Open your training book.'}</h2><p>{sent ? `If ${email} has access, you’ll receive a secure sign-in link. Open it in the same browser where you requested it. If the email includes a code, you can enter it below.` : 'A private place for your workouts, pull-up progression and bodyweight.'}</p>{!configured && <div className="setup-note"><ShieldCheck size={18}/><span><strong>Database setup pending</strong>Explore the demo while your private account is being connected.</span></div>}{error && <p className="form-error" role="alert">{error}</p>}{sent ? <details className="code-entry"><summary>Have a sign-in code?</summary>{signinForm}</details> : signinForm}{sent && <div className="code-actions"><button className="text-button" disabled={busy || cooldown > 0} onClick={async () => { setBusy(true); setError(''); try { await request('/api/auth', { action: 'send', email }); setCooldown(60); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>{cooldown ? `Resend in ${cooldown}s` : 'Resend code'}</button><button className="text-button" disabled={busy} onClick={() => { setSent(false); setCode(''); }}>Change email</button></div>}<div className="login-divider"><span>Take a look first</span></div><button className="secondary wide" onClick={onDemo}>Explore the demo <ChevronRight size={17}/></button><p className="login-privacy"><ShieldCheck size={15}/>No password to remember. Open sign-in links in this same browser. Only your verified account can access your data.</p></div><span className="login-footnote">Built for the long game.</span></div></main>;
}

function Progress({ data, busy, today, retest, onSave, onDelete }: { data: Data; busy: boolean; today: string; retest: ReturnType<typeof retestStatus>; onSave: (value: unknown) => void; onDelete: (date: string) => void }) {
  const exercises = Array.from(new Map(PROGRAM.flatMap(d => d.exercises).map(e => [e.id, e])).values());
  const [exerciseId, setExerciseId] = useState('incline-press'); const [date, setDate] = useState(trainingDate()); const [reps, setReps] = useState('');
  const exercise = exercises.find(e => e.id === exerciseId)!;
  const completed = data.workouts.filter(w => w.completed).sort((a, b) => a.date.localeCompare(b.date));
  const points = completed.flatMap(w => { const s = w.sets.filter(s => s.exercise === exerciseId && s.done); if (!s.length) return []; const value = exercise.kind === 'weighted' ? Math.max(...s.map(s => s.load || 0)) : exercise.kind === 'assisted' ? Math.min(...s.map(s => s.load ?? 0)) : exercise.kind === 'timed' || exercise.kind === 'cardio' ? Math.max(...s.map(s => (s.seconds || 0) / (exercise.kind === 'cardio' ? 60 : 1))) : s.reduce((sum, s) => sum + (s.reps || 0), 0); return [{ date: w.date, value }]; });
  const unit = ['weighted', 'assisted'].includes(exercise.kind) ? 'kg' : exercise.kind === 'timed' ? 'sec' : exercise.kind === 'cardio' ? 'min' : 'reps';
  const last = completed.filter(w => w.sets.some(s => s.exercise === exerciseId && s.done)).at(-1);
  return <><div className="page-heading"><div><span className="quiet-label">Look back. Move forward.</span><h1 id="page-title">Stronger, session by session.</h1><p>Your own numbers are the only comparison that matters.</p></div><TrendingUp className="blue" size={32}/></div><section className="panel progress-panel"><div className="section-title"><h2>Exercise progression</h2><label className="select-label"><span className="sr-only">Choose exercise</span><select aria-label="Choose exercise" value={exerciseId} onChange={e => setExerciseId(e.target.value)}>{exercises.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label></div><div className="chart-stat"><strong>{points.at(-1)?.value ?? '—'} <span>{unit}</span></strong><p>{exercise.kind === 'weighted' ? 'Heaviest logged set per session' : exercise.kind === 'assisted' ? 'Least assistance per session · lower means less help' : exercise.kind === 'timed' || exercise.kind === 'cardio' ? 'Longest set per session' : 'Total clean reps per session'}</p></div><Chart points={points.slice(-30)} unit={unit} label={`${exercise.name} progression`}/><div className="info-note"><TrendingUp size={18}/>{progression(exercise, last?.sets || [])}</div><details className="chart-data"><summary>View session values</summary>{points.length ? <table><thead><tr><th>Date</th><th>Value ({unit})</th></tr></thead><tbody>{points.slice(-30).map((p, i) => <tr key={i}><td>{formatDate(p.date, true)}</td><td>{p.value}</td></tr>)}</tbody></table> : <p>No completed sessions for this exercise yet.</p>}</details></section><div className="two-column"><section className="panel pullup-test-panel"><div className="section-title"><h2>Pull-up check-in</h2><Target size={21}/></div><p>Retest your maximum clean pull-ups every four weeks, after at least 48 hours without pulling.</p><div className="test-summary"><div><strong>{data.tests.at(-1)?.reps ?? '—'}</strong><span>Latest maximum</span></div><span className="count-badge">{retest.due ? 'Baseline / retest due' : `Retest ${formatDate(retest.next!, true)}`}</span></div>{!retest.recovered && <p className="warning-note">Allow 48 hours after your last pulling day before a maximum test. For date-only logs, recovery is counted from the end of that day.</p>}<form className="entry-form" onSubmit={e => { e.preventDefault(); onSave({ date, reps: Number(reps) }); }}><label>Date<input type="date" min="2000-01-01" max={today} required value={date} onChange={e => setDate(e.target.value)} disabled={busy}/></label><label>Clean reps<input type="number" min="0" max="100" step="1" inputMode="numeric" placeholder="e.g. 2" required value={reps} onChange={e => setReps(e.target.value)} disabled={busy}/></label><button className="primary" disabled={busy}><Plus size={17}/>Save test</button></form><small className="field-note">India time. Use the actual test date. Saving again replaces that day&apos;s result.</small>{data.tests.length > 0 && <div className="compact-list">{data.tests.slice(-8).reverse().map(t => <div key={t.date}><span>{formatDate(t.date, true)}</span><strong>{t.reps} reps</strong><button className="icon-button danger" aria-label={`Delete pull-up test on ${t.date}`} disabled={busy} onClick={() => onDelete(t.date)}><Trash2 size={15}/></button></div>)}</div>}</section><section className="panel guidance-panel"><BookOpen size={24}/><h2>The progression playbook</h2><p><b>Strict pull-ups:</b> add one clean repetition across sets as they become comfortable.</p><p><b>Negatives:</b> build to 2 × 5 controlled five-second descents.</p><p><b>Assisted pull-ups:</b> reduce assistance after both sets of eight feel comfortable.</p><p><b>Inverted rows:</b> lower the bar after reaching 3 × 12.</p><p><b>Weights & abs:</b> reach the top of the range with good control, then add a little resistance.</p><p><b>Rest:</b> 2–3 minutes for major lifts and pull-ups; 60–90 seconds for smaller exercises and abs.</p></section></div></>;
}

function Weight({ data, busy, today, onSave, onDelete }: { data: Data; busy: boolean; today: string; onSave: (value: unknown) => void; onDelete: (date: string) => void }) {
  const [date, setDate] = useState(today); const [kg, setKg] = useState('');
  const latest = data.weights.at(-1); const first = data.weights[0];
  const lastSeven = latest ? data.weights.filter(w => new Date(`${latest.date}T12:00:00`).valueOf() - new Date(`${w.date}T12:00:00`).valueOf() < 7 * 86400000) : [];
  const average = lastSeven.length ? lastSeven.reduce((s, w) => s + w.kg, 0) / lastSeven.length : null;
  const delta = latest && first && data.weights.length > 1 ? Number((latest.kg - first.kg).toFixed(1)) : null;
  return <><div className="page-heading"><div><span className="quiet-label">See the trend, not just today</span><h1 id="page-title">Bodyweight, in perspective.</h1><p>A simple check-in. A clearer view over time.</p></div><Scale className="blue" size={32}/></div><div className="weight-stats"><div><small>Latest weight</small><strong>{latest?.kg ?? '—'} <span>kg</span></strong><p>{latest ? formatDate(latest.date, true) : 'No entries yet'}</p></div><div><small>7-day average</small><strong>{average?.toFixed(1) ?? '—'} <span>kg</span></strong><p>{lastSeven.length ? `${lastSeven.length} entries through ${formatDate(latest!.date, true)}` : 'Log your first weight'}</p></div><div><small>Change from first entry</small><strong>{delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta}`} <span>kg</span></strong><p>{first ? `Since ${formatDate(first.date, true)}` : 'Your starting point'}</p></div></div><div className="weight-grid"><section className="panel weight-chart-panel"><div className="section-title"><h2>Your weight trend</h2><span className="count-badge">Last 60 entries</span></div><Chart points={data.weights.slice(-60).map(w => ({ date: w.date, value: w.kg }))} unit="kg" label="Bodyweight trend"/><p className="chart-caption">Daily changes are normal. Consistent conditions make the longer trend easier to read.</p></section><section className="panel weight-entry-panel"><span className="login-icon"><Plus size={23}/></span><h2>A quick check-in</h2><p>Use similar conditions each time, such as first thing in the morning.</p><form onSubmit={e => { e.preventDefault(); onSave({ date, kg: Number(kg) }); }}><label>Date<input type="date" required min="2000-01-01" max={today} value={date} disabled={busy} onChange={e => setDate(e.target.value)}/></label><label>Bodyweight (kg)<input type="number" required min="20" max="400" step="0.01" inputMode="decimal" placeholder={latest?.kg.toString() || 'e.g. 72.5'} value={kg} disabled={busy} onChange={e => setKg(e.target.value)}/></label><button className="primary wide" disabled={busy}><Plus size={17}/>Save weight</button></form><small className="field-note">India time. Use the actual weighing date. One entry per day; saving again updates it.</small></section></div><section className="panel weight-history"><div className="section-title"><h2>Weight history</h2><span className="count-badge">{data.weights.length} entries</span></div>{!data.weights.length ? <Empty icon={Scale} title="Start with today." text="Your weight entries will appear here."/> : <table><thead><tr><th>Date</th><th>Weight</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{data.weights.slice().reverse().map(w => <tr key={w.date}><td>{formatDate(w.date, true)}</td><td><strong>{w.kg} <span className="muted">kg</span></strong></td><td><button className="icon-button danger" aria-label={`Delete weight on ${w.date}`} disabled={busy} onClick={() => onDelete(w.date)}><Trash2 size={16}/></button></td></tr>)}</tbody></table>}</section></>;
}
function Empty({ icon: Icon, title, text }: { icon: typeof Scale; title: string; text: string }) { return <div className="empty-state"><Icon size={30}/><h3>{title}</h3><p>{text}</p></div>; }
