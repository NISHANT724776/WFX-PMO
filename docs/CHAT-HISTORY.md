# WFX PMO: build history (chat summary)

A readable record of what was asked and what was done in this working session, phase by phase. Each phase followed the same rhythm you set: audit first (change nothing), wait for approval, build, deliver a changelog with test results, stop for the next approval.

## Phase 1: Design system and app shell
- Asked: tokens, light/dark/system themes, about 40 components, app shell, command palette, shortcuts, a /design-system page, a contrast check.
- Done: all of it, plus the migration of existing pages. Notes in `docs/CHANGELOG-design-system.md`.
- Status: built; waiting for your "Phase 1 approved".

## Phase 2: Authentication and sessions
- Asked: Admin / Internal / Customer accounts, secure sign-in, refresh rotation, CSRF, brute-force limits, sessions, login history, MFA, routing by account type, demo accounts.
- Done: argon2id, 15-minute access cookie plus rotating refresh cookie, CSRF and Origin checks, lockout and IP limits, idle and absolute timeouts, My Sessions, MFA with backup codes, forced password change, reset links, the new sign-in screens, the Security page. Setup notes (Vercel `API_PROXY_URL`, Render variables) are in `docs/CHANGELOG-auth.md`.
- Result: the full backend suite passed (222 tests).
- Status: built; waiting for your "Phase 2 approved". A few browser items are still unticked for you (QR dialog, "Stay signed in", remember-this-device, two-browser revoke).

## Phase 5: Access and permissions UI, Access Preview
- Asked: a screen to see and change what each person can do, with staged changes, review, compare, and a read-only "view as user" preview.
- Decisions I used: per-person allow/deny rules on top of the permission set (deny wins, narrower scope wins), field and record rules enforced on Activities and Issues, a new Administration item `/admin/access`.
- Done: migration 0016, one shared engine, bulk apply with 409 on conflict, compare, Admin-only preview, revoke-all, seven tabs, pending-changes bar, review drawer. 18 new tests; the full suite finished at 240 passed. Notes in `docs/CHANGELOG-access.md`.
- Status: built; waiting for your "Phase 5 approved".

## Phase 6: Master management
- Asked: full customer, product and location masters with mappings, a split-view screen, drag-to-map with undo, product colors and sizes with a variant grid.
- Your correction: products are your real ones (ERP, PLM, Finance, MES), not apparel items. I removed the apparel demo products I had seeded and stopped seeding them; colors and sizes stay as an optional extra.
- Done: migration 0017 (countries, versions, status, customer-location mapping, variants), `/masters`, `/masters/products`, `/masters/locations`, rules (mapped once, blocked while an active project uses it, version conflicts, audit), PM can create masters and APM cannot (new Assistant Project Manager set). 13 new tests. Notes in `docs/CHANGELOG-masters.md`.
- Honest status: the new tests pass, but older tests that reused one customer e-mail or relied on hard deletes broke by design. I updated them. The final full-suite number for Phase 6 is not recorded yet.

## Phase 7: Calendar master and project creation
- Asked: calendars with weekly offs and holidays, a working-day utility, project creation with strict rules, a calendar screen with a year heatmap, and a project create form with a live schedule preview.
- You then said to run Phases 6 and 7 straight through, so I built Phase 7 without waiting at the audit. The audit findings are in `docs/CHANGELOG-projects-calendars.md` (2 of 2 existing projects have no owner; they are flagged, not changed).
- Done: migration 0018, `app/core/workdays.py` with a TypeScript twin (both pass the same checks), calendar API (CRUD, clone, bulk holidays, CSV import with preview, day-type preview), the rewritten project API (field-by-field 422 errors, immutable code, customer locked after activity, owner auto-added, Data Fix report), `/masters/calendars`, `/projects`, `/projects/new`, `/projects/[id]/edit`. 29 new backend tests pass. I created a real project through the form in the browser (PRJ-0005) and saw the Christmas-Day go-live warning in the preview.
- Status: built. The final full backend run and the Phase 6 and 7 result lines are still pending (an earlier full run is finishing; I will fix what it reports and run once more).

## How to run it
- Backend: `uvicorn app.main:app` from `backend`; frontend: `npm run dev` from `frontend`. Both were left running in the app's preview during the session.
- Demo accounts (development only) and setup variables are in `docs/CHANGELOG-auth.md`. Demo data for Phases 6 and 7: `python -m app.seed_demo phase7`.

## Still open
- Your approvals for Phases 1, 2, 5, 6 and 7.
- Full-suite results for Phases 6 and 7, then the Results sections of `docs/CHANGELOG-masters.md` and `docs/CHANGELOG-projects-calendars.md`.
- Deploy notes: migrations 0012 to 0018 run on Render; Vercel needs `API_PROXY_URL` and the removal of `NEXT_PUBLIC_API_URL`; test one large Excel upload through Vercel after deploying.
- Dashboards still count grace in calendar days; moving them onto the calendars is a follow-up.
- The Word user guide is out of date.
