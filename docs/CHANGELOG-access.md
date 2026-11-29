# Access and permissions UI, Access Preview: changelog and test checklist

Status: built, **waiting for your "Phase 5 approved"**. The next phase has not been started.

Defaults used (you gave no answers to the four decisions in the audit):
1. New `access_rules` table plus `users.access_version`. Order: explicit deny, then the most specific allow (project, then customer, then global), then the person's permission set (template), then default deny.
2. Field-level and record-level rules are **enforced on Activities (work items) and Issues (pending items)**. Project, Customer and BRD fields are stored and shown in the screen and the preview but marked **"Not enforced yet"**.
3. New sidebar child **Access and permissions** under Administration, route `/admin/access`.
4. No new dependencies.

## What changed
**Backend (migration 0016, additive, with a downgrade).** `users.access_version` and `access_rules` (user, scope global/customer/project, kind module/action/field/record/approval/assign, allow/deny, value, reason, who/when). With no rules, everyone's access is exactly what it was.
- `app/core/access.py`: the one engine. `require()` and the project gate use it, so a rule changes real requests (global rules change `/auth/me` permissions; customer and project rules apply on routes of that project). Admin accounts ignore rules; customer users can never hold a global allow.
- `app/core/fields.py`: field catalogue (internal-only flag, customer-visible default), field modes hidden/read/edit, record rules (view hides the record and 404s it; edit and delete block the action). Customer users get internal-only fields hidden by default.
- `app/api/access_users.py` (all under `/api/v1/access`): `GET users/{id}` (rules, effective map, grants, plain-language summary), `POST users/{id}/apply` (bulk, atomic, audited, optimistic concurrency: stale version gives 409; dangerous changes need `confirm_dangerous`; `dry_run` returns the before/after and warnings without writing), `POST users/{id}/apply-template` and `copy-from` (both with `dry_run` preview), `DELETE users/{id}/rules/{rule}` (revoke one rule now), `POST users/{id}/revoke-all` (typed e-mail, optional sign-out everywhere), `GET compare`, `POST preview` (**Admin only**, read-only, optional pending changes, audited, no session, no impersonation), `GET field-catalogue`, `GET records/search`.
- Who may use it: Admin, or anyone with Users and access: Manage. Nobody can grant a permission they do not hold, and only an Admin can touch an Admin account.
- Work items and pending items: hidden fields are removed from responses, read-only or hidden fields reject edits (403), denied records are left out of lists.
- Dangerous-change warnings: granting Delete/Manage/Configure/Export or a whole module everywhere; promoting someone to a global-scope set; removing the last person who can manage users and access.

**Frontend.** `/admin/access`: person picker (a dropdown on small screens), seven tabs (Overview, Scope, Modules, Actions, Fields, Records, Approval and assignment), scope switcher (Everywhere / one customer / one project), tri-state spring cells (inherit / allow / deny) with row and column set-all, arrow-key navigation, sticky first column, staggered rows, skeletons, empty, error and permission-denied states. Staged changes live in the browser: a sticky bar (Review, Undo last, Discard all, Save), a Review drawer with before/after, warnings and an optional reason, an unsaved-changes guard, a reconcile dialog on 409, Apply a set and Copy from (both preview first), Revoke all (type the e-mail), Compare (side by side, "Make B like A" stages changes), and **Preview as this person**: full screen, banner "Previewing as … Read-only", tabs Dashboard / Projects / Modules / Actions / Fields / Customer-facing view, every write control disabled, "Preview with pending changes", Esc or Exit to leave.
Approve and Assign are managed on their own tab (stored as `approval` / `assign` rules), so the Actions grid has the other eight actions.

## Tests
- New: `backend/tests/test_access_ui.py`, 18 tests: atomic bulk apply, audit, 409 on a stale version, deny beating the set, scoped allow working on one project only, a module deny also removing old-style permissions, revoke one rule, revoke all, hidden/read-only fields, customer internal fields and the global-allow ban, record deny (list, get, edit), dangerous warnings and dry run, global-template promotion warning, compare, **preview parity** (a probe table: each endpoint's real answer equals the preview's cell, with and without pending changes), preview creates no session and no change but is audited, preview Admin-only, permission and "cannot grant beyond what you hold" checks, rules not applying to Admins.
- Full backend suite, frontend lint, type-check and production build: see "Results" below.

## Results
- Full backend suite: **240 passed** (222 earlier plus the 18 new ones), 0 failed.
- Frontend: ESLint clean, `tsc --noEmit` clean, `npm run build` succeeds (`/admin/access` is in the route list).
- Browser (local dev, Admin demo account): person picker, Actions matrix, staged cells, pending bar, review drawer with the dangerous-change warning, and the full-screen preview with pending changes all worked; Esc exits the preview. Every access API call returned 200.

## Files
Backend created: `alembic/versions/0016_access_rules.py`, `app/core/{access,fields}.py`, `app/api/access_users.py`, `tests/test_access_ui.py`. Modified: `app/models/{auth,__init__}.py`, `app/core/deps.py`, `app/api/{plan,pending,router}.py`.
Frontend created: `components/access/{AccessScreen,AccessPreview,Compare,controls,tabs,dialogs}.tsx`, `lib/access.ts`, `app/(app)/admin/access/{page,client}.tsx`. Modified: `lib/api.ts` (errors now carry the server's structured detail), `components/shell/nav-config.ts`.

## Known limits
- Field and record rules are enforced on Activities and Issues only (see above). Allow rules on records are kept but cannot go beyond the permission set.
- Customer-scope rules on project routes are evaluated per project (its customer is looked up); list endpoints that span projects use the global view.
- "Removing the last Admin-level access" counts people who can manage users and access; Admin accounts always count, so it only fires when none remain.
- Preview customer-facing view for an internal person shows the customer default (internal-only fields hidden), not a real customer's rules.

## Test checklist
Ticked = verified here (tests, or seen in the browser). Unticked = please try.
- [x] Bulk save is atomic; a stale save gets a 409 and writes nothing (tests)
- [x] Compare shows exactly the differences (test)
- [x] Preview output equals what the real engine allows, with and without pending changes (parity test)
- [x] Preview creates no session and changes nothing, Admin only, audited (test)
- [x] Dangerous-change warnings appear and need a confirmation (tests; the warning also seen on screen)
- [x] Staging bar, review drawer and full-screen preview open and close correctly (seen in the browser; Esc exits)
- [x] Matrix cells: staged cells are outlined, label says "unsaved change" (seen)
- [ ] Open two browsers on the same person, save in one, then save in the other and try the reconcile dialog
- [ ] Use the keyboard only: arrow keys across the matrix, Space to change, Tab out
- [ ] Switch to dark mode and to a phone width and look at the matrix and the preview
- [ ] Try Compare, "Make B like A", Apply a set and Copy from with real people
- [ ] Revoke all (type the e-mail) on a test person
- [ ] Turn on reduced motion in your system and confirm the cells and bar do not animate
