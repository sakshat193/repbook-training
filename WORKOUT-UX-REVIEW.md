# Workout logging and completion review

## Findings and blast radius

| Issue | Cause and affected behavior | Correction |
| --- | --- | --- |
| Ambiguous checkmarks | Both logged and unlogged sets showed the same check icon. A tap toggled it without explaining whether the row was confirmed or editable. All five workout templates shared this control. | Unlogged sets show an empty circle and **Log**. Logged sets show a green check and **Edit**. Logged values are read-only; Edit reopens the set and retains its values for correction. |
| No exercise completion indicator | Only individual rows showed a check. An exercise had no status showing whether all its sets were recorded. | Each exercise shows its logged-set count and a green **Logged** indicator when all its prescribed sets are logged. Status is derived from the saved `done` flags. |
| Finish appears inactive | Entering values did not mark sets logged. Finishing with zero checked sets failed validation. The error appeared at the top of a long page: reproduced 1,718px above the mobile viewport. Partial finishes also depended on a native confirmation dialog. | Finish provides an in-page review of logged, fully entered and partially entered sets. The user can log complete entries and finish, finish logged sets only, or keep training. Empty/invalid sessions show focused feedback in view. |
| One invalid row blocks another Log action | Logging a single set validated the whole workout. Unfinished or previously edited invalid rows could prevent confirming an otherwise valid set. | Log validates the selected set. Saving/finishing still validates the entire payload before storage and at the API/database boundaries. |
| Logged values remained editable | A checked row could be changed or cleared while retaining its logged flag. This could block later saving or finishing, and made the check's meaning unreliable. | Logged values require Edit before modification. Reopening a set in a completed session returns the edited session to draft state until reconfirmed. |
| Finish retry stays broken after storage recovers | A rejected draft-write promise continued rejecting later queue writes before their transactions could run. Reproduced with a one-time draft storage failure followed by a finish attempt. | A full-record queue transaction may recover after the earlier draft failure. The new transaction must still commit before success is shown. Ongoing failures retain the open workout, show an error and allow retry. |
| Other save failures can be missed | The shared error banner could also be outside the viewport on Bodyweight, Progress, History or Account. | Shared errors receive focus and scroll into view. Workout errors identify the affected exercise/set, or appear beside the save/finish actions. |

Progression and completed-session views consume logged sets, so entering numbers without logging them could leave actual work out of progression. The finish review makes inclusion explicit; it does not infer that placeholders or incomplete sets were performed. Unlogged entered values remain in the saved session for review. Existing user records are not rewritten.

Finishing returns to the top of the plan and clearly reports completion. Offline completion reports device storage and retains cloud-pending status. Rapid duplicate finish clicks use the existing in-flight guard. Workout editor state is isolated by workout ID so review/error state does not leak into another session.

The change preserves authentication, owner-only database access, RLS, date limits, optimistic version checks, encrypted device drafts and idempotent cloud retries. No database migration or change to stored record shapes is needed. Tests use demo/fixture records; they do not change personal production health records.

## Regression checks

- `tests/workout-ux.mts`: explicit Log/Edit states; read-only confirmed values; exercise check; entered-set finish review; cancellation; empty/invalid finish feedback inside the viewport; partial finish; reopening completed history; all 14 Friday sets finishing.
- `tests/iphone.mts`: existing persistence/security/outage cases plus visible queue-write failure, recovery after one failed draft write, preserved values/notes, duplicate finish clicks, and shared online-save errors with retry.
- `tests/mobile-layout.mts`: five templates, narrow screens through landscape, enlarged text, long previous metrics, adjacent forms and date-policy behavior.
- Existing unit/PostgreSQL and functional/security browser suites remain required gates.

Physical iPhone Chrome keyboard behavior and native rendering still need a device check. WebKit emulation provides regression coverage but cannot prove exact iOS rendering or OS storage eviction behavior.

Verified on deployment `dpl_58i7AphHcrPJLEmUkZPgob61LVhQ`: all required local gates passed, followed by production workout UX, functional/security browser, and HTTPS/offline WebKit checks.

## Timestamp round-trip follow-up

The later “Invalid ISO datetime” screenshot exposed an additional blocker. Client-created workouts used JavaScript timestamps ending in `Z`, while PostgreSQL/PostgREST returned equally valid timestamps ending in `+00:00`. The shared validator only accepted the former. Once a saved workout was reopened or restored from cached database data, that mismatch could block Log, Save progress, Finish and API writes for any template.

The fix enables explicit ISO timezone offsets in the existing timestamp validator. Malformed dates and timestamps without a timezone are still rejected. Timestamp text is preserved exactly, including fractional precision, so existing encrypted drafts remain usable and immutable retry fingerprints are preserved. No database migration or timestamp rewrite is needed. Workout values and notes are unaffected.

The previous browser fixture echoed client timestamp strings, which hid this round trip. It now models the database's `+00:00` serialization. New regressions check actual PostgreSQL JSON readback, UTC and positive/negative offsets, microsecond precision, invalid/timezone-less input rejection, and exact mutation-payload preservation. The WebKit flow reopens a database-format workout, logs/saves it, restores an edited draft offline, finishes it, and retries a lost acknowledgement without a duplicate. The real API check confirms a valid offset timestamp reaches the authentication requirement rather than failing input validation, using an anonymous request that cannot write a record.

Timestamp fix verified on `dpl_FxdGmypMP9QXQGu3RBugx7QHtGfr`: 13 unit/PostgreSQL tests, 15 iPhone/WebKit scenarios, workout UX and functional/security checks pass; fresh production API and HTTPS/offline shell checks pass.
