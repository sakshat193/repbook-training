# Repbook

A responsive, private workout and bodyweight journal for the supplied five-day program. Built with Next.js, React and Supabase Postgres for Vercel.

## Documentation

- [Bug log](docs/bug-log.md) tracks open, fixed locally, and shipped issues.
- [Documentation plan](docs/documentation-plan.md) explains how to record new findings and verify fixes.
- [History and Train navigation review](docs/navigation-review.md) explains the Chrome Back and Forward issue.
- [Mobile layout and dates](MOBILE-DATE-REVIEW.md) and [workout logging](WORKOUT-UX-REVIEW.md) contain earlier investigations.

## Included

- Monday push; Tuesday pull-up progression/back; Wednesday legs/abs; Friday upper/pull-up practice; Saturday legs/shoulders/abs.
- Load, assistance, repetitions, negative descent seconds, plank time and cardio minutes.
- Previous sets, progression guidance, rest timers, saved drafts, completed history and exercise charts.
- Dated bodyweight, seven-day logged-entry average, trend and deletion.
- Pull-up maximum tests and four-week reminders, with conservative 48-hour recovery guidance.
- Private JSON export. A clearly marked demo uses sample data in memory and resets on refresh.

## Using Repbook

- Open a workout from **Train**. **Last session's notes** shows notes from the latest earlier completed session for the same plan, including a session performed on a different weekday.
- Open an older workout from **History** and scroll to **Session notes** to see what you wrote for that specific session. Use **Back to History** or your browser Back button to return to the list.
- Use **Do this workout today** for a makeup session and keep the actual date in **Performed on**. Use **Finish workout** to record a completed session.

## Run locally

Use Node.js 22 or newer.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Without database configuration the app shows the sign-in/setup screen and the isolated demo. Demo changes reset on refresh. Signed-in recording uses encrypted device storage for recovery and an ordered cloud queue.

## Provision Supabase

1. Create a new Supabase project. Mumbai (`ap-south-1`) is the proposed region.
2. Apply the SQL files in `supabase/migrations/` in filename order. The initial migration creates the app tables. The second migration adds private transaction receipts for safe offline retries. The third consistently rejects future result dates using the India calendar day.
3. Insert your email into the database allowlist, replacing the example below with your actual address. Keep it lowercase. Set the same address in `ALLOWED_EMAIL`.

```sql
insert into private.app_owner(email) values ('you@example.com');
```

4. Keep email authentication and email confirmation enabled. Anonymous sign-in must stay disabled. The first sign-in bootstraps only the server-allowlisted owner address using `shouldCreateUser: true`; the database still denies access until the email is verified. After the owner exists, disable new signups for an additional layer of protection. Do not write directly to `auth.users`.
5. Set **Site URL** to your production Vercel origin and add exactly `https://YOUR-APP.vercel.app/auth/callback` to Redirect URLs. Avoid wildcards. The app uses Supabase SSR's PKCE flow and exchanges the callback code on the server. Request and open the email link in the same browser; its HttpOnly verifier cookie is required.
6. The default Supabase mailer sends a **sign-in link**. Configure SMTP (or an eligible plan) if you want customized **code** emails. The app supports both flows. For code emails, include the OTP token in the Magic Link template:

```html
<h2>Your Repbook sign-in code</h2>
<p>Enter this code in Repbook:</p>
<p style="font-size:28px;font-weight:bold">{{ .Token }}</p>
<p>If you did not request this code, ignore this email.</p>
```

7. Set email OTP expiration to **600 seconds** and token length to **8 digits** where supported. Keep the provider's send and verification rate limits enabled. The form accepts 6â€“8 digits.
8. Configure SMTP if the owner address is not an allowed organization email. Supabase's default mailer restricts recipients and has a low delivery quota; email delivery must be verified before relying on sign-in.
9. Link sign-in does not put session tokens in browser local storage. The code callback is immediately exchanged for an HttpOnly server session, then redirected to the app root.
10. Retrieve the project URL and **publishable** key. A legacy anon key also works. The app does not need a service-role key.

## Deploy to Vercel

Connect the GitHub repository to the Vercel project and set `main` as the production branch. GitHub Actions runs tests and TypeScript checks on pull requests and pushes to `main`. Vercel builds automatically on pushes to `main` and runs tests before building.

Configure these server-only variables for Production (and separately for Preview if wanted):

```text
SUPABASE_URL=https://PROJECT.supabase.co
SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
ALLOWED_EMAIL=you@example.com
```

Redeploy after changing environment variables. Do not prefix these variables with `NEXT_PUBLIC_`. Do not commit `.env.local`, `.vercel`, database passwords or service-role keys. The included Vercel configuration selects Mumbai functions. Use a Vercel plan appropriate for the app's usage; paid plans were not assumed.

## Security and data behavior

- The server validates the verified Supabase user for every data request and checks the owner allowlist. Session, verifier and refresh cookies are HttpOnly, Secure in production and SameSite=Lax. The browser never receives a Supabase session response. A link callback requires the matching PKCE verifier, verifies the resulting owner and does not accept a user-controlled redirect destination.
- The database independently checks the confirmed owner's identity. All tables have RLS. Anonymous roles have no table access; authenticated users only have owner-scoped SELECT. Mutation RPCs have fixed search paths, take the caller's identity from `auth.uid()`, validate rows and limit writes atomically to 120 per minute per user.
- Workout saves are a single transaction. A version check rejects stale saves and deletes with HTTP 409. Queued requests carry immutable UUIDs and payload fingerprints. Database receipts return the original result after a lost acknowledgement, including when a newer value has since been saved.
- Writes require same-origin JSON; request bodies are capped at 32 KiB even when Content-Length is missing. CSP uses per-request script nonces, disallows framing, and restricts connections to this app. Private responses are not cached. No third-party fonts, analytics or scripts are used.
- Sets use an explicit **Log / Edit** flow: logged values are read-only until reopened with Edit. An exercise gets a green completion indicator when all its sets are logged. Finish reviews entered-but-unlogged values and partial sessions; validation and save errors are focused in view.
- Every workout edit is encrypted into an IndexedDB draft. **Save progress** and **Finish workout** atomically queue the complete record and update its recovery draft. The interface distinguishes device storage from cloud acknowledgement. Version conflicts retain queued copies for export and review.
- Workout, weight and test dates use **India time (Asia/Kolkata)** in the client, API and database. Future dates are for plan preview only; results cannot be saved in advance. Past dates support truthful backfilling, corrections and delayed offline uploads. A missed workout stays unlogged; use **Do this workout today** for a makeup session on its actual date.
- One workout per plan/date, one weight entry per date and one maximum test per date. Saving weight/test again replaces that date's value. The date picker loads a different day's workout; it does not move an existing entry.
- Units are kilograms. Dumbbell loads are per hand. Use a consistent load convention for each machine/barbell. Chart guidance is conditional on good control; it never changes the plan automatically.
- Recovery is counted from the end of the last logged pulling day because historical entries only capture a date. The weight average covers recorded entries within the seven days ending at the most recent weight; missing days are not estimated.
- Individual records can be deleted. Deleting the Supabase auth user cascades to all their records. Supabase/Vercel account security and backups remain the project owner's responsibility. Free Supabase projects can pause after inactivity; use regular private exports or an appropriate backup plan.

## Verification

```sh
npm test
npm run build
npm start
node tests/browser.mjs
npx playwright install webkit
npm run test:iphone
npm run test:workout-ux
npx tsx tests/mobile-layout.mts
```

`npm test` covers routine fidelity, validation, progression, pagination and recovery dates. An isolated PGlite PostgreSQL test applies the actual migration and checks owner isolation, anonymous denial, invalid writes, stale-save/delete rejection and write limits. This is not a substitute for checking the hosted project's configuration.

`tests/browser.mjs` uses a locally installed Microsoft Edge and the production app at port 3000 (override with `TEST_URL`). It checks the demo's workout save/resume/finish, weight and pull-up records, timed/negative/cardio inputs, five viewport widths, security headers, cross-origin write denial, body-size rejection and absence of localStorage health data. It writes preview screenshots beside this project.

The iPhone suite uses WebKit with iPhone dimensions, touch settings and a Chrome iOS user agent. A local HTTP fixture supplies controlled authentication and backend responses while the actual app, service worker, WebCrypto and IndexedDB run in the browser. It covers reload, offline browser restart, dropped acknowledgements, stalled history downloads, conflict retention, session expiry, logout, storage quota failure and timer suspension. The mobile-layout suite checks all five templates, adjacent forms, 320–844px viewports, enlarged text, a stressed native-date intrinsic width, long previous values, calendar preview/backfill/makeup and India midnight in a different browser timezone. Physical iPhone Chrome and iOS storage eviction require a device check.

## iPhone recording and recovery

Open and sign in on the iPhone while connected, then wait for **Offline reload ready**. The service worker stores the generic app page and public assets. Encrypted IndexedDB records hold cached history, device drafts and queued saves. The non-extractable AES-GCM key stays in the same browser profile. Session tokens remain in HttpOnly cookies.

Recording works after connection loss and after reopening the prepared app offline. Drafts from a closed tab are offered for recovery. The cached identity permits seven days of offline access after its last successful verification. A failed online authorization requires the same owner to sign in again and retains the encrypted pending queue.

Cloud retries run while the app is open, on reconnect, foregrounding and a 15-second visible-page retry interval. iOS background execution can suspend the page. Reopen it online to complete pending uploads. A small session check precedes uploads, and a history refresh follows them.

Signing out clears device drafts, queued saves and cached health records. An offline sign-out leaves a local lock that prevents the remaining HttpOnly cookie from automatically reopening the account. The next deliberate sign-in clears that older server session before requesting a link. Export pending records before confirming a sign-out that discards them.

When storage is unavailable, the interface reports it and offers online recording. Its device-saved label appears only after the storage transaction commits. Browser data removal, private browsing termination and iOS eviction can remove local recovery data.

The workout UX regression covers explicit set status, exercise completion, entered-set finish review, partial/full completion and visible validation. The iPhone suite also covers recovery after a temporary draft/queue storage failure and duplicate finish taps. See `WORKOUT-UX-REVIEW.md` for the causes and affected behavior.

Workout timestamps accept explicit ISO timezone offsets as returned by PostgreSQL/PostgREST, as well as trailing `Z` from new client sessions. The validator preserves exact timestamp text for retry fingerprints. Unit/PostgreSQL readback and the iPhone fixture cover reopening, offline draft recovery and finishing with database-format timestamps.
