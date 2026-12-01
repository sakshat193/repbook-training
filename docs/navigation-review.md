# History and Train navigation review

**Reported and reproduced:** December 1, 2026. **Status:** Fixed locally. See [RB-015](bug-log.md#rb-015-history-navigation-leaves-repbook-and-changes-train-selection).

## Behavior before the fix

1. From **History**, open a completed Push workout and scroll to its notes. The editor shows the saved workout and the sidebar highlights **Train**.
2. Press Chrome **Back**. The recording shows Chrome's previous page. In a controlled Chrome run, the app went back to a fixture page because opening History and the workout had left the browser history length unchanged.
3. Press **Forward**. The recording and the Chrome reproduction both returned to the Push editor under **Train**.
4. Click **Back to plan**. The Monday tile is selected even though the current date still reads Tuesday, December 1. In the reproduction, Train had selected Tuesday before opening the historical workout.

## Cause

- Repbook serves a single `/` page. Tab changes update React state, and opening a workout uses the shared `start()` handler. Neither action creates a browser history entry. The browser therefore traverses between documents. A fresh Repbook load begins on Train and can reopen a device-stored workout through `restoreDraft()`.
- `start()` sets the active workout, changes the tab to Train and replaces the selected Train plan with the historical workout's plan. The editor button calls `closeWorkout()`, which closes the active workout and retains that selection. The plan panel then derives the current week's Monday date from the selected Push plan. The application clock and the historical session's saved date remain distinct.

See [Repbook navigation and device restoration](../src/components/repbook.tsx), [the workout editor](../src/components/workout-editor.tsx), and [the app entry point](../src/app/page.tsx).

## Blast radius

| Surface | Impact |
| --- | --- |
| Desktop sidebar and mobile bottom navigation | Train, History, Progress, Bodyweight and Account share state-only navigation. Browser Back and Forward cannot traverse those screens as individual entries. |
| History and Train | Viewing any completed workout or draft via History changes the selected Train plan. The editor can only return to the plan, so returning to the History list requires selecting the tab again. |
| Workout editing and recovery | Scheduled sessions, makeup sessions, date changes and recovered drafts reuse the editor or its state. A navigation change must preserve unsaved-change decisions, device-draft recovery and queued saves, including when Back stays inside the page. |
| Saved data and notes | The reproduction reads the correct saved workout. A changed Train selection can lead someone to open the wrong plan or date next. The reproduced actions issue no workout write and provide no evidence of altered dates, lost notes or a database defect. |

## Fix and verification

- Tabs and historical sessions use browser history entries. **Back to History** returns to the list, and opening a historical session preserves the Train selection. The URL stays at `/`.
- Browser Back keeps any unsaved edit available for Forward. The in-app return action asks before discarding edits to a historical workout. Encrypted device drafts retain which screen they came from on reload.
- The desktop Chrome reproduction now returns to History, reopens the same session on Forward, keeps an unsaved note through reload, and leaves Tuesday selected in Train. The [mobile workout regression](../tests/workout-ux.mts) covers Back, Forward, draft retention and the Train selection using mobile navigation.
