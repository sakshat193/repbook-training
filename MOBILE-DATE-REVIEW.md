# Mobile layout and logging dates

The attached real-device screenshot shows the native iPhone date control drawing into the duration field. The toolbar constrained inputs but relied on flex sizing and automatic minimum widths in its parent labels. Raising mobile inputs to 16px exposed that insufficient space. Desktop WebKit does not contain the physical iPhone's native date widget; its exact rendering remains a device check.

## Blast radius

| Surface | Finding and correction |
| --- | --- |
| All five workout editors | Shared toolbar can crowd/overflow at narrow widths. Date now occupies a full mobile row; duration and count sit below. Parent tracks and controls have explicit shrink constraints. |
| Pull-up test form | Adjacent native date/number fields share the same sizing risk. Fields stack on mobile. |
| Weight form and exercise selector | Shared controls receive the native-date sizing and shrink constraints; audited alongside the other forms. |
| Set tables and headings | Long previous values were forced onto one line. They now wrap inside their own cell; headings can shrink beside the timer. |
| Weekly calendar | Selecting a dated card previously selected only a template and started it on today. Cards now open their scheduled date, with a separate action to train that template today. |
| API and database | Picker limited dates to today, while API validation allowed a shifted date and SQL permitted UTC tomorrow. All three now use the current India date. |
| Progression, weekly counts, weight trends and recovery | Misdated entries could affect these derived views. Weekly bars now also exclude future entries. Existing records are retained as entered because the intended performance date cannot be inferred. |

The overlap is a layout defect; this investigation found no associated authorization bypass. Owner checks, RLS, write limits, version checks, encrypted local recovery and idempotent retries remain in place. This is a focused review, not a new audit of every application component.

## Date policy

- **Today:** record the work performed today.
- **Past:** backfill an actual workout or correct its recorded details. Select the original performance date, even when entering it later.
- **Missed workout:** leave the scheduled date unlogged. If you perform it later, choose its template and **Do this workout today**. It keeps the template identity and uses the actual date. Do not automatically double the next session.
- **Future:** preview the plan. Saving future workouts, weights and test results is rejected by the app, API and database.
- **Offline:** syncing later preserves the recorded performance date. Historical writes remain allowed; restricting every write to today would lose this behavior.
- **Date changes:** the workout picker opens the other date's saved session or a new draft. It does not move the current record; unsaved edits require a discard decision.
- **Timezone:** Asia/Kolkata, including while travelling. The app refreshes today on foregrounding and every minute while open. The database clock independently enforces the boundary.

## Regression evidence

Before the fix, a native-date minimum-width stress test failed with a toolbar child escaping its parent at 320px. After the fix, the same geometry checks pass for all five templates at 320, 360, 375, 390, 430 and 844px, including enlarged text and long previous-set metrics. Adjacent Progress, Bodyweight and History views pass narrow-width checks.

Calendar tests cover past-date opening, future preview, explicit makeup logging, forced future-date rejection, and India midnight with the browser set to America/Los_Angeles. Unit/API/SQL tests reject future result dates. The offline suite additionally checks that a workout dated a week earlier survives reload, browser restart and lost-acknowledgement retry without changing that date.

Physical iPhone Chrome, native date-picker interaction and OS-driven storage eviction still require checking on an actual phone. Automated WebKit and synthetic intrinsic-width stress cannot prove that exact native rendering.
