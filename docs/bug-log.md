# Repbook bug log

Last reviewed December 1, 2026. See the [documentation plan](documentation-plan.md) for how to update entries and [GitHub's main branch](https://github.com/sakshat193/repbook-training/commits/main/) for release checks. **Shipped** means the linked review, commit, or deployment records production verification. Physical iPhone Chrome checks are tracked separately from WebKit emulation.

## Current issues

### RB-014 Makeup workout missing the Logged badge

**Status:** Fixed locally on December 1, 2026.

Finishing a plan on a different day could increase the weekly count while its schedule tile remained unlogged. The weekly count matched the plan and actual week, while the tile and open action required the scheduled date. The local fix makes these surfaces use the same completion rule. A completed makeup session in the current week shows **Logged** on its plan, and the plan opens the latest saved completion at its actual date. A draft becomes eligible when the user finishes it.

Verification reproduced the missing badge on the previous build. The [mobile regression](../tests/mobile-layout.mts) passed with a Friday plan finished on Thursday, reopened on Thursday's date, and shown as the last session for the next Friday workout. The build, unit tests, workout UX tests and iPhone/WebKit recovery tests also passed.

### RB-015 History navigation leaves Repbook and changes Train selection

**Status:** Fixed locally on December 1, 2026.

Opening a completed workout from History used to leave Chrome Back without a History entry, and the shared workout opener replaced Train's selected plan. The fix gives the list and workout separate browser entries, keeps Train's selection, and restores unsaved edits when returning to a historical workout. See the [navigation review](navigation-review.md) for scope and verification.

## Shipped defects

| ID | Defect and impact | Correction and evidence |
| --- | --- | --- |
| RB-001 | The native iPhone date control crowded the duration input. The shared toolbar and adjacent date fields could overflow across the workout and pull-up test views. | Stack the mobile date field and constrain input sizing. [Mobile review](../MOBILE-DATE-REVIEW.md) |
| RB-002 | Long previous-set values spilled into adjacent inputs on narrow screens. | Wrap values within their own cells. [Mobile review](../MOBILE-DATE-REVIEW.md) |
| RB-003 | Selecting a dated plan opened today's log, which could put a workout on the wrong date. | Open the scheduled date and offer a separate action for training today. [Mobile review](../MOBILE-DATE-REVIEW.md) |
| RB-004 | Picker, API and database rules disagreed about when a date was in the future. Misdated entries could affect progression, counts and recovery. | Apply the Asia/Kolkata boundary in the UI, API and SQL while allowing actual past dates. [Mobile review](../MOBILE-DATE-REVIEW.md) |
| RB-005 | Logged and unlogged sets looked alike, and confirmed values could still change while marked logged. | Show **Log** or **Edit** explicitly and make confirmed values read-only until reopened. [Workout review](../WORKOUT-UX-REVIEW.md) |
| RB-006 | An exercise had no status showing that all prescribed sets were logged. | Show the logged-set count and a green **Logged** indicator at completion. [Workout review](../WORKOUT-UX-REVIEW.md) |
| RB-007 | **Finish workout** appeared inactive with fully entered but unlogged sets, and validation feedback could appear above the viewport. | Review entered sets before finishing and focus feedback where it can be seen. [Workout review](../WORKOUT-UX-REVIEW.md) |
| RB-008 | An invalid row could prevent logging a different valid set. | Validate the chosen set on Log and validate the entire record on save. [Workout review](../WORKOUT-UX-REVIEW.md) |
| RB-009 | A temporary device storage failure could block later finish retries after storage recovered. | Allow the next full-record queue transaction to retry and report success after it commits. [Workout review](../WORKOUT-UX-REVIEW.md) |
| RB-010 | Shared save errors could be outside the viewport on Bodyweight, Progress, History and Account. | Focus and scroll errors into view. [Workout review](../WORKOUT-UX-REVIEW.md) |
| RB-011 | Valid timestamps returned as `+00:00` could block Log, Save or Finish after reopening a session. | Accept explicit offsets and preserve timestamp text for offline retry identity. The PostgreSQL round-trip and WebKit recovery tests passed. [Workout review](../WORKOUT-UX-REVIEW.md#timestamp-round-trip-follow-up) |

## Related improvements

| ID | Gap | Outcome |
| --- | --- | --- |
| RB-012 | Previous notes were unavailable while recording the same plan again. | **Shipped.** The editor shows the latest earlier completed session's notes for that plan, regardless of weekday. Older records remain in History. [Notes commit](https://github.com/sakshat193/repbook-training/commit/106c48ad89181293d3d34ab979948b4957f76f40) |
| RB-013 | GitHub pushes required a separate manual Vercel deploy. | **Shipped.** Vercel is connected to `main` and tests gate the production build. GitHub Actions runs tests and TypeScript checks. [First CI run](https://github.com/sakshat193/repbook-training/actions/runs/46698228101) |

The original iPhone request covered reliable recording under low or no network. Encrypted drafts, queued saves, offline reopening, lost responses, conflicts and sign-out are covered by the [iPhone/WebKit suite](../tests/iphone.mts). These are tested resilience scenarios. Exact native date rendering, keyboard behavior and OS storage eviction still need physical iPhone checks.

## Sources reviewed

The project chats **Update pull-up training plan** and **Show notes from last session**, the mobile and workout reviews, Git history, and the December 1 navigation recording. The log includes related findings from the reviews, deduplicated against the chat reports.
