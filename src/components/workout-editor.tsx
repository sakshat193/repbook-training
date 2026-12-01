'use client';
import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronLeft, Circle, Download, LoaderCircle, Timer, TrendingUp } from 'lucide-react';
import { PROGRAM, SetLog, Workout, formatDate, progression, target, workoutInput } from '@/lib/domain';

type Props = {
  workout: Workout; previous: Workout[]; dirty: boolean; busy: boolean; today: string;
  deviceState?: string; actionError: string; fromHistory: boolean;
  onUpdate: (workout: Workout) => boolean;
  onSave: (workout: Workout, finish: boolean) => Promise<boolean>;
  onClose: () => void; onTimer: (seconds: number) => void;
  onDate: (date: string) => void; onDownload: () => void;
};
type Validation = { message: string; exercise?: string; index?: number };

export default function WorkoutEditor({ workout: w, previous, dirty, busy, today, deviceState, actionError, fromHistory, onUpdate, onSave, onClose, onTimer, onDate, onDownload }: Props) {
  const day = PROGRAM.find(day => day.id === w.day)!;
  const previousSession = previous.find(workout => workout.day === w.day);
  const done = w.sets.filter(set => set.done).length;
  const [validation, setValidation] = useState<Validation | null>(null);
  const [review, setReview] = useState(false);
  const [saving, setSaving] = useState<'progress' | 'finish' | null>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const reviewPanel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!validation && !actionError) return;
    const frame = requestAnimationFrame(() => {
      feedback.current?.focus({ preventScroll: true });
      feedback.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [validation, actionError]);
  useEffect(() => {
    if (!review) return;
    reviewPanel.current?.focus({ preventScroll: true });
    reviewPanel.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [review]);

  function reportIssue(issue: { message: string; path: PropertyKey[] }, candidate: Workout) {
    const set = issue.path[0] === 'sets' ? candidate.sets[Number(issue.path[1])] : undefined;
    const exercise = day.exercises.find(exercise => exercise.id === set?.exercise);
    setValidation(set && exercise
      ? { message: `${exercise.name}, set ${set.index + 1}: ${issue.message}`, exercise: set.exercise, index: set.index }
      : { message: issue.message });
  }
  function update(next: Workout) {
    if (!onUpdate(next)) return false;
    setValidation(null); setReview(false);
    return true;
  }
  function change(exercise: string, index: number, key: keyof SetLog, value: number | boolean | null) {
    const set = w.sets.find(set => set.exercise === exercise && set.index === index)!;
    // Logged values are read-only until the user explicitly reopens the set with Edit.
    if (set.done && key !== 'done') return;
    const changed = { ...set, [key]: value };
    if (key === 'done' && value === true) {
      // Validate this set only; another unfinished row must not block logging it.
      const candidate = { ...w, sets: [changed], completed: false };
      const result = workoutInput.safeParse(candidate);
      if (!result.success) { reportIssue(result.error.issues[0], candidate); return; }
    }
    const accepted = update({ ...w, completed: key === 'done' && value === false ? false : w.completed, sets: w.sets.map(row => row === set ? changed : row) });
    if (accepted && key === 'done' && value === true) onTimer(day.exercises.find(exercise => exercise.id === set.exercise)!.rest);
  }

  const entered = w.sets.filter(set => !set.done && [set.load, set.reps, set.seconds].some(value => value !== null));
  const ready = entered.filter(set => workoutInput.safeParse({ ...w, sets: [{ ...set, done: true }], completed: false }).success);
  const incomplete = entered.length - ready.length;
  async function commit(candidate: Workout, finish: boolean) {
    if (busy || saving) return;
    const parsed = workoutInput.safeParse(candidate);
    if (!parsed.success) { reportIssue(parsed.error.issues[0], candidate); return; }
    setValidation(null); setSaving(finish ? 'finish' : 'progress');
    try { if (await onSave(parsed.data, finish)) setReview(false); }
    finally { setSaving(null); }
  }
  function finish() {
    if (busy || saving) return;
    const candidate = { ...w, completed: false };
    const parsed = workoutInput.safeParse(candidate);
    if (!parsed.success) { reportIssue(parsed.error.issues[0], candidate); return; }
    if (!done && !ready.length) { setValidation({ message: 'Log at least one set before finishing. Enter its values, then tap Log.' }); return; }
    setValidation(null);
    if (done === w.sets.length) void commit({ ...w, completed: true }, true);
    else setReview(true);
  }
  function finishEntered() {
    const keys = new Set(ready.map(set => `${set.exercise}:${set.index}`));
    void commit({ ...w, completed: true, sets: w.sets.map(set => keys.has(`${set.exercise}:${set.index}`) ? { ...set, done: true } : set) }, true);
  }

  return <div className="workout-editor">
    <button className="back-button" onClick={onClose} disabled={busy}><ChevronLeft size={17}/>{fromHistory ? 'Back to History' : 'Back to plan'}</button>
    <div className="page-heading workout-heading">
      <div><span className="quiet-label">{day.name} plan · {w.completed ? 'Completed session' : 'Workout in progress'}</span><h1 id="page-title">{day.title}</h1><p>{day.focus}</p></div>
      <span className={dirty ? 'save-state unsaved' : 'save-state'}>{deviceState || (dirty ? 'Unsaved changes' : w.version ? 'Saved to your book' : 'Not yet saved')}</span>
    </div>
    {previousSession && <section className="info-note previous-session-notes" aria-labelledby="previous-session-notes-title">
      <BookOpen size={17} aria-hidden="true"/>
      <div>
        <h2 id="previous-session-notes-title">Last session’s notes</h2>
        <time dateTime={previousSession.date}>{formatDate(previousSession.date)}</time>
        <p>{previousSession.notes.trim() ? previousSession.notes : 'No notes recorded.'}</p>
      </div>
    </section>}
    <div className="workout-toolbar">
      <label>Performed on<input aria-describedby="workout-date-help" type="date" value={w.date} max={today} min="2000-01-01" disabled={busy} onChange={event => { if (event.target.value) onDate(event.target.value); }}/></label>
      <label>Duration (minutes)<input aria-label="Workout duration in minutes" type="number" min="0" max="1440" inputMode="numeric" value={w.duration ? Math.round(w.duration / 60) : ''} placeholder="Optional" disabled={busy} onChange={event => update({ ...w, duration: Math.max(0, Number(event.target.value) * 60) })}/></label>
      <div className="set-progress"><strong>{done}<span> / {w.sets.length}</span></strong><small>sets logged</small></div>
    </div>
    <p className="date-help" id="workout-date-help">India time. Log the actual training date, including makeup sessions. Changing this date opens that day’s log; it does not move this session.</p>
    <progress className="workout-progress" max={w.sets.length} value={done} aria-label="Sets logged"/>
    <p className="set-help">Enter values, then tap <b>Log</b>. A green check means logged; tap <b>Edit</b> to reopen that set. Exercise checks appear when all its sets are logged.</p>
    {day.note && <p className="info-note"><BookOpen size={17}/>{day.note}</p>}
    {day.exercises.map((exercise, i) => {
      const rows = w.sets.filter(set => set.exercise === exercise.id);
      const prev = previous.find(workout => workout.sets.some(set => set.exercise === exercise.id && set.done));
      const logged = rows.filter(set => set.done).length;
      const allLogged = logged === exercise.sets;
      const hasLoad = exercise.kind === 'weighted' || exercise.kind === 'assisted';
      const timed = exercise.kind === 'timed' || exercise.kind === 'cardio';
      const negative = exercise.kind === 'negative';
      return <section className="panel exercise-card" key={exercise.id}>
        <div className="exercise-heading">
          <span className="exercise-number">{String(i + 1).padStart(2, '0')}</span>
          <div><h2>{exercise.name}</h2><p>{target(exercise)} <span>·</span> {exercise.rest >= 120 ? `${exercise.rest / 60} min` : `${exercise.rest} sec`} rest</p>
            <span className={`exercise-status ${allLogged ? 'complete' : ''}`} aria-label={allLogged ? `${exercise.name}: all ${exercise.sets} sets logged` : `${exercise.name}: ${logged} of ${exercise.sets} sets logged`}>{allLogged && <Check size={14}/>} {allLogged ? 'Logged' : `${logged}/${exercise.sets} logged`}</span>
          </div>
          <button className="icon-button" aria-label={`Start ${exercise.name} rest timer`} onClick={() => onTimer(exercise.rest)}><Timer size={19}/></button>
        </div>
        {exercise.note && <p className="exercise-instruction">{exercise.note}</p>}
        <div className={`set-table ${hasLoad || negative ? 'five-columns' : ''}`}>
          <div className="set-table-head"><span>Set</span><span>Last time</span>{hasLoad && <span>{exercise.kind === 'assisted' ? 'Assist kg' : 'kg'}</span>}<span>{timed ? exercise.kind === 'cardio' ? 'Minutes' : 'Seconds' : 'Reps'}</span>{negative && <span>Sec / rep</span>}<span>Status</span></div>
          {rows.map(set => {
            const last = prev?.sets.find(row => row.exercise === exercise.id && row.index === set.index && row.done);
            const invalid = validation?.exercise === exercise.id && validation.index === set.index;
            const errorId = `set-error-${exercise.id}-${set.index}`;
            const common = { disabled: busy, readOnly: set.done, 'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? errorId : undefined };
            return <div className={`set-row ${set.done ? 'done' : ''}`} key={set.index}>
              <span className="set-index">{set.index + 1}</span>
              <span className="previous-set">{last ? timed ? `${Math.round((last.seconds || 0) / (exercise.kind === 'cardio' ? 60 : 1))}${exercise.kind === 'cardio' ? 'm' : 's'}` : `${hasLoad ? `${last.load} × ` : ''}${last.reps}${negative ? ` / ${last.seconds}s` : ''}` : '—'}</span>
              {hasLoad && <input {...common} aria-label={`${exercise.name} set ${set.index + 1} ${exercise.kind === 'assisted' ? 'assistance' : 'weight'} kg`} type="number" min="0" max="1000" step="0.25" inputMode="decimal" placeholder={last?.load?.toString() || '—'} value={set.load ?? ''} onChange={event => change(exercise.id, set.index, 'load', event.target.value === '' ? null : Number(event.target.value))}/>}
              <input {...common} aria-label={`${exercise.name} set ${set.index + 1} ${timed ? exercise.kind === 'cardio' ? 'minutes' : 'seconds' : 'reps'}`} type="number" min="1" max={timed ? exercise.kind === 'cardio' ? 240 : 14400 : 200} step="1" inputMode="numeric" placeholder={timed ? `${exercise.min}` : `${exercise.min}–${exercise.max}`} value={timed ? set.seconds === null ? '' : set.seconds / (exercise.kind === 'cardio' ? 60 : 1) : set.reps ?? ''} onChange={event => change(exercise.id, set.index, timed ? 'seconds' : 'reps', event.target.value === '' ? null : Number(event.target.value) * (exercise.kind === 'cardio' ? 60 : 1))}/>
              {negative && <input {...common} aria-label={`${exercise.name} set ${set.index + 1} seconds per descent`} type="number" min="1" max="60" step="1" inputMode="numeric" placeholder="3–5" value={set.seconds ?? ''} onChange={event => change(exercise.id, set.index, 'seconds', event.target.value === '' ? null : Number(event.target.value))}/>}
              <button type="button" className={`check-set ${set.done ? 'checked' : ''}`} aria-label={`${set.done ? 'Edit' : 'Log'} ${exercise.name} set ${set.index + 1}`} aria-pressed={set.done} disabled={busy} onClick={() => change(exercise.id, set.index, 'done', !set.done)}>{set.done ? <Check size={18}/> : <Circle size={18}/>}<span>{set.done ? 'Edit' : 'Log'}</span></button>
              {invalid && <p className="set-error" role="alert" tabIndex={-1} ref={feedback} id={errorId}>{validation.message}</p>}
            </div>;
          })}
        </div>
        <div className="progression-note"><TrendingUp size={15}/>{progression(exercise, prev?.sets || [])}</div>
      </section>;
    })}
    <section className="panel notes-card">
      <label>Session notes<textarea placeholder="How did it feel? Bar height, assistance, energy, technique…" maxLength={1000} value={w.notes} disabled={busy} onChange={event => update({ ...w, notes: event.target.value })}/></label>
      <small>{w.notes.length}/1000</small><p>Log dumbbell weight per hand. Keep one convention for each machine or barbell.</p>
    </section>
    {(validation && !validation.exercise || actionError && !validation) && <p className="workout-feedback" role="alert" tabIndex={-1} ref={feedback}>{validation?.message || actionError}</p>}
    {review && <section className="finish-review panel" aria-label="Review workout" tabIndex={-1} ref={reviewPanel}>
      <h2>Finish this workout?</h2>
      <p>{done} of {w.sets.length} sets logged.{ready.length > 0 && ` ${ready.length} entered set${ready.length === 1 ? '' : 's'} can also be logged now.`}</p>
      {incomplete > 0 && <p>{incomplete} partially entered set{incomplete === 1 ? '' : 's'} will remain unlogged.</p>}
      <p>Only logged sets count toward progression. Other entered values stay in the saved session for later review.</p>
      <div className="finish-options">
        {ready.length > 0 && <button className="primary" disabled={busy || !!saving} onClick={finishEntered}>Log {ready.length} entered set{ready.length === 1 ? '' : 's'} &amp; finish</button>}
        {done > 0 && <button className={ready.length ? 'secondary' : 'primary'} disabled={busy || !!saving} onClick={() => void commit({ ...w, completed: true }, true)}>Finish {done} logged set{done === 1 ? '' : 's'} only</button>}
        <button className="secondary" disabled={busy || !!saving} onClick={() => setReview(false)}>Keep training</button>
      </div>
    </section>}
    <div className="workout-actions">
      <button className="secondary" disabled={busy || !!saving} onClick={() => void commit(w, false)}>{saving === 'progress' ? <LoaderCircle size={17} className="spin"/> : <BookOpen size={17}/>} {saving === 'progress' ? 'Saving…' : `Save ${w.completed ? 'changes' : 'progress'}`}</button>
      <button className="primary" disabled={busy || !!saving} onClick={finish}>{saving === 'finish' ? <LoaderCircle size={18} className="spin"/> : <Check size={18}/>} {saving === 'finish' ? 'Finishing…' : w.completed ? 'Save completed session' : 'Finish workout'}</button>
    </div>
    <button className="text-button draft-download" onClick={onDownload}><Download size={14}/>Download this session</button>
  </div>;
}
