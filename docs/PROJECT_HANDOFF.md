# WFX PMO: project handoff (chat history and state), 23 Nov 2026

Paste this file into a new Claude chat (or keep it in the repo) so it can continue the work. No passwords or keys are in it: credentials live in `backend/.env` (local) and `backend/.env.live.txt` (live), and in the Render / Vercel / Neon dashboards. The full raw transcript of the original session is at
`C:\Users\nishant.s\.claude\projects\D--Project-Management-Tool\77b0cb44-e902-41a8-b927-51d5243a81cd.jsonl`.

## 1. What the product is
WFX PMO is a project management and delivery governance platform for ERP implementations (customers such as Tegra and Shahi). A project has a plan with milestones, tasks, owners and Planned / Revised / Actual dates (originals are never lost), trackers, pending items (customer vs WFX), UAT scenarios, reports/integrations, delays and week plans, all imported from Excel.

The ten business requirements (acceptance lens):
1. Project plan customer + product wise (milestones, tasks, responsibility, planned/revised/actual dates, location, onsite/online, flex fields).
2. Project tracker like the Tegra and Shahi dev plan.
3. Pending with customer. 4. Pending with WFX. 5. UAT scenario tracker.
6. Reports + prints + integrations tracker.
7. Delay dashboard (plan + trackers + pending + dev).
8. This-week / next-week dashboard.
9. Original and revised dates preserved.
10. Excel import and export for everything.

## 2. Stack and how to run
- Backend: FastAPI, SQLAlchemy 2 (sync), Alembic (head = **0012**), pytest (161 tests pass). SQLite locally (`backend/dev.db`), PostgreSQL (Neon) live.
- Frontend: Next.js 16 (app router, client components wrapped by server `page.tsx` with `instant = false`), Tailwind 4, hand-built SVG/CSS charts, no chart library. Read `frontend/AGENTS.md`: this Next.js has breaking changes, check `node_modules/next/dist/docs/` before using unfamiliar APIs.
- Run locally (PowerShell):
  - Backend: `backend\.venv\Scripts\python -m uvicorn app.main:app --app-dir backend --port 8000` (no auto-reload: restart after backend edits).
  - Frontend dev: `npm --prefix frontend run dev -- -p 3000`; production check: `npm --prefix frontend run build` then `npm --prefix frontend run start -- -p 3000`.
  - Tests: `backend\.venv\Scripts\python -m pytest -q` from `backend` (full suite about 25 to 35 minutes; run new test files alone while developing). Type-check: `npx tsc --noEmit`, lint: `npx eslint <paths>` in `frontend`.
- Local admin login: email is `ADMIN_EMAIL` in `backend/.env`; the password is `ADMIN_PASSWORD` there.
- Deployment (free): Neon Postgres + Render Docker web service (`render.yaml`, sleeps after about 15 minutes; Dockerfile runs `alembic upgrade head` on start) + Vercel frontend (`NEXT_PUBLIC_API_URL`; `CORS_ORIGINS` on Render must equal the Vercel URL). Live: https://wfx-pmo.vercel.app (API https://wfx-pmo-api.onrender.com, health at `/health`). A `git push` to GitHub redeploys both; migrations run automatically.
- Windows notes: Git Bash + PowerShell; kill a stuck port 8000 with PowerShell `Get-NetTCPConnection`/`Stop-Process`; the local backend may be stopped by the app and needs a restart (symptom: login says "Cannot reach the server").

## 3. Architecture map (where things are)
Backend `backend/app`:
- `api/` routers (`router.py` registers all): `auth, users, projects, plan, pending, records, lifecycle, workspace, dashboards, builder, imports, master_import, insights, governance, project_workbook, platform, crud (generic masters)`.
- `models/`: `master.py` (Customer, Product, Department, Location, Resource, StatusConfig, Project, ProjectProduct, ProjectSite), `canonical.py` (ProjectPhase, WorkItem, TrackerEvent, ApprovalGate, DateRevision, DependencyItem, GapSpecification, DeliveryItem...), `auth.py` (User, Role, UserProjectAccess), `imports.py`, `master_import.py`, `governance.py` (CustomerProduct, ProjectStageHistory, RaciAssignment), `platform.py` (audit, custom fields).
- `modules/dashboards/`: `metrics.py` (Snapshot, overall, delays, next_week, product_view; `item_grace`), `insight.py` (project health, risk radar, portfolio, `detailed`), `trackers.py`, `reports.py`, exporters.
- `modules/excel_intel/`: reader, profiler, mapper, classifier, transform, committer, service, **`teggra_template.py`** (frozen v1).
- `modules/master_import/service.py` (masters from Excel, preview, commit, rollback, export, customer-product links), `modules/project_workbook/service.py` (one-file setup), `modules/governance/grace.py`.
- Security: RBAC permission codes (`projects:read`, `master:write`, `imports:commit`, `dashboards:export`...), record-level project access (`accessible_project_ids`, `ensure_project_access` returns 404 for hidden projects), audit log on writes (`write_audit`), lifecycle soft delete/archive.

Frontend `frontend/src`:
- `app/(app)/page.tsx` Home (Overview | Dashboard tabs), `projects/[id]/client.tsx` (tabs: Overview, Dashboards, Plan, Delivery, Pending, UAT, Reports & integrations, Trackers, RACI, Archive; deep links `?tab=...&kind=...`), `excel-intelligence/client.tsx` (tabs: Project workbook, Masters from Excel, One-file setup), `master/[entity]`, `admin/users`.
- `components/`: `insights/` (HomeDashboard, PresentMode, AlertsBell, ProjectHealth, parts), `governance/` (DetailedView, StagePanel, RaciTab, ProjectAccessDialog, CustomerProductsDialog), `imports/` (MasterImport, SetupGuide, TeggraCheck, ProjectWorkbook), `dash/`, `project/`, `AppShell.tsx` (sidebar, header with Home button, alerts bell, avatar to Users).
- Style rules: Tailwind utility classes, animation classes `wfx-enter`, `wfx-grow`, `wfx-shimmer`, `wfx-progress`, `wfx-toast`, reduced-motion fallbacks. **No new sidebar items** without the user's approval (new screens live inside existing pages and project tabs).

## 4. What was built, in order
1. Original platform (earlier sessions): plan, trackers, pending, UAT, deliverables, dashboards, PPTX/Excel exports, Smart Import, RBAC, audit.
2. UI/UX redesign and animation layer, `/guide` page, editable Gantt and dev-plan timeline for any project, free deployment, live data loaded, Word guide `docs/WFX_PMO_User_Guide_v2.docx`, sample workbooks in `docs/sample-data`.
3. **Enhancement round 1** (based on a reference app, F1 to F15 approved; proposals in `docs/enhancement-proposals.md`):
   - Phase 1 (done): Master Import (create masters from Excel, derive masters from a workbook, preview, duplicate policy, undo, history), data-quality panel, placeholder-date handling, SetupGuide.
   - Phase 2 (done): Home Dashboard (portfolio KPIs, health, charts, mini timelines, filters, drill-down), project health light with reasons, risk radar, delay-days by party (Customer vs WFX), alerts bell, Present mode.
   - **Not yet built from F1 to F15:** F4 workload view, F5 weekly WBS, F14 management reports hub, F9 command palette (Ctrl+K), F11 dark mode, F13 board view, F15 customer-safe view, F7 final insights end screen.
4. **Round 2 requirements** (analysis in `docs/requirements-round2-analysis.md`; the user's "Racimetrix" means **RACI**):
   - Stage tracking: `projects.current_stage` + `project_stage_history`; set at project creation; stage panel on Overview; stage chip on Home table.
   - Grace days: nullable `grace_days` on phase and work item (task, then phase, then project value), `delay_reason` on work item; states on track / approaching (open and past due but inside grace, or due within 3 days) / delayed; Detailed view with inline edit, filters and Excel export (`/projects/{id}/view-export`).
   - RACI matrix per project (project, phases, milestones); one Accountable per item; "By person" view.
   - Project access dialog on Users (backend API already existed).
   - Customer-product links (`customer_products`, back-filled from existing projects); project product dropdown groups linked products and **warns** (not blocks) on unlinked ones.
   - Master export (`GET /master-import/export`) in the import layout, round trip including the "Customer products" sheet; Export buttons on master pages.
   - **Teggra template v1** frozen from `Tegra_Consolidated_ProjectPlan_V4.xlsx` (sheet `Detailed Project Plan-A`, title row 1, 15 headings in row 2, "-" means no actual date); download, per-cell check, strict upload option.
   - **One-file setup**: one workbook (optional master sheets + `Project` sheet + Teggra plan) with preview and an all-or-nothing create.

## 5. Decisions the user made (keep honouring)
- Keep the current Home; the new dashboard is a second tab. No new sidebar items.
- Customer-product rule: warn first, block later.
- Per-project role override: not needed; access to a project uses the user's existing role.
- Teggra layout frozen from the V4 file. "Approaching delay" simplified to the rule above.
- Never repeat or store passwords in chat or files; credentials the user typed in chat are for the live admin account only.
- User preferences: wants things working and visible in the browser pane, plain-English explanations, analysis and approval before changing existing functionality, modern UI with smooth animation, free hosting.

## 6. Status and open items
- State: everything above is implemented, tested (161 backend tests pass), type-checks, builds, and the new screens were verified in the browser against Tegra and Shahi data. **Nothing is committed to git or deployed.** `git status` shows many modified and untracked files (including `scratch_pytest_round2.txt` in the repo root, which is scratch and can be deleted).
- To go live: review `git status`, commit, push to GitHub; Render and Vercel redeploy; migrations 0011 and 0012 run on start. Then remove the duplicate Tegra import on the live data.
- Open work:
  1. Teggra column layout for the Summary and Detailed Excel exports; a general Export centre (filters, all masters, project data, dashboard reports).
  2. Remaining F-features listed in section 4 (workload, weekly WBS, management reports hub, command palette, dark mode, board view, customer-safe view, insights end screen).
  3. Update the Word guide (it says masters cannot be imported; add Master Import, Teggra template, one-file setup, RACI, grace days).
  4. Not exercised in the browser: adding RACI people, running a one-file create, editing grace values, changing a stage (backend tests cover them).
  5. Housekeeping: delete leftover `docs/guide-build` if present; consider a per-item grace override affecting only the Detailed view versus dashboards (currently dashboards use the same allowance, tested).

## 7. Gotchas for the next assistant
- Backend has no auto-reload; restart it after edits. Rebuild the frontend for `frontend-prod`.
- `delays()` party matching compares the Responsible Party text to the customer name or code, so "Customer" alone is not a customer; tests use the customer name.
- `metrics.item_grace` feeds `assess()`, so per-task grace changes dashboards too (intended and tested).
- Master Import classifier skips sheets named Project, Detailed Project Plan-A and Customer products; keep that list in step with the project workbook.
- Migration 0012 back-fill SQL has SQLite and PostgreSQL variants; test on Postgres before relying on it (it has not been run against Neon yet).
- The permission classifier of the host app blocked reading `backend/.env` values; ask the user for credentials rather than working around it.
- Tests: use `tests/test_insights.py::_project` helper to build a project with a plan; `tests/test_master_import.py::book` builds workbooks.

## 8. Suggested first message in the new chat
"Read docs/PROJECT_HANDOFF.md, docs/enhancement-proposals.md and docs/requirements-round2-analysis.md. The project is WFX PMO in `D:\Project Management Tool`. Start by running `git status`, then continue with the open items in section 6, asking me before changing existing behaviour."
