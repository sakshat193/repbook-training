# Repbook documentation plan

## Where to write

| Document | Use it for | Update it when |
| --- | --- | --- |
| [README](../README.md) | Using Repbook, local setup, Supabase, deployment and verification | A user workflow, setup step or release command changes |
| [Bug log](bug-log.md) | Current and historical defects, affected areas and verification | A defect is reported, reproduced, fixed or verified in production |
| [Navigation review](navigation-review.md) and other linked reviews | Reproduction, root cause and risks that need more detail than the log | New evidence changes the diagnosis or the test plan |

## Maintain the bug log

1. Search for the same symptom and cause before adding an entry. Add new evidence to the existing entry when it is the same defect.
2. Give a new defect a stable ID. Record the date, environment, reproduction steps, expected and actual behavior, affected surfaces and evidence. Separate user reports from reproduced findings.
3. Use **Open** for unresolved reports, **Fixed locally** once the regression passes in the workspace, and **Shipped** once the fix is verified on the production URL. Reopen the same entry if the defect recurs.
4. Link the focused test, commit, or production deployment when available. Keep earlier findings and dates so the next investigation can see what changed.
5. Use synthetic workouts or redacted evidence. Keep personal notes, workout values, account email, credentials and raw recordings out of repository documentation.

## Verify documentation changes

- Check that relative links resolve and commands match `package.json` or the current deployment configuration.
- Compare status claims with tests and deployment evidence. Call out gaps such as emulation versus physical-device verification.
- Keep setup instructions in the README and link to deeper reviews. Update the bug log in the same change that fixes or verifies a defect.
