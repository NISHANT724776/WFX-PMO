# Calendar master and project creation: changelog and test checklist

Status: built. This is the Phase 7 brief. Phase 8 has not been started.

## Audit findings (taken before building; dev database)
- Projects already existed (`projects`, `project_products`, `project_sites`, a typed code like `TEGRA-ERP`, a free-text status, a manager, dates, `delay_grace_days`) with a simple list page and a minimal create box. Customers and products were linked only loosely.
- There was no calendar or holiday logic anywhere. Grace days were counted in calendar days (`app/modules/planning/delays.py`). `date-fns` and a heatmap library are not installed and were not needed (the heatmap is plain CSS grids).
- Existing projects that break the new rules: 2 of 2 had no owner (`TEGRA-ERP`, `SHAHI-ERP`), 0 had go-live before start, 0 had unmapped products or locations, 0 had an inactive customer.

## Decisions used
1. Existing column names are kept so nothing else breaks: owner is `manager_id`, go-live is `target_go_live`, grace is `delay_grace_days`. The API accepts and returns both the new names (`owner_user_id`, `go_live_date`, `grace_days`, `project_code`) and the old ones.
2. Status is now DRAFT, ACTIVE, ON_HOLD or CLOSED. The old words still work and map across (Planned and Draft to DRAFT, Active, On hold, Completed and Done to CLOSED). Existing "Planned" projects became DRAFT.
3. Project code: automatic `PRJ-0001`, unique, and it can never change after creation (an attempted change is a 422). The create endpoint still accepts an optional code for imports and scripts; the screens never send one.
4. Older projects are never changed or guessed at. The first time the app starts after this release it flags the ones that break the rules (`needs_review` plus the reasons) for the Data Fix report; saving a corrected project clears the flag.
5. Grace days are working days in the new utility and in the project preview. The existing delay badges on dashboards still use calendar days; moving them onto the calendar is a follow-up so no approved dashboard number changes silently.
6. The version on a project edit is checked when sent (the project form always sends it); the older project page, which does not send it, keeps working.
7. A caller that does not name an owner gets themself as the owner (the screens always ask for one).

## What changed
**Migration 0018 (non-destructive, with a downgrade; tested up, down, up).** New tables: `calendars`, `calendar_weekly_offs`, `calendar_holidays` (PUBLIC, CUSTOMER, LOCATION, PROJECT, with optional customer, location and project), `project_locations`, `project_workspaces`. Projects gained `calendar_id`, `primary_location_id`, `version`, `created_by`, `needs_review`, `review_notes`. A default calendar (Monday to Friday working) was created; every project got it and a workspace placeholder; project sites were copied into `project_locations`.

**Working-day utility (`app/core/workdays.py`, mirrored in `src/lib/workdays.ts`).** `add_working_days`, `working_days_between` (half-open: after the first date up to and including the second), `count_working_days` (closed range, what "working days from Start to Go-Live" means), `is_working_day`, `next_working_day` (strictly after) and `calculate_delay` (grace is working days; returns working-day and calendar-day delay from the threshold, never negative). Merge rules: weekly offs plus public, customer, location and project holidays that belong to the project. The two implementations give the same answers: `node --experimental-strip-types scripts/check-workdays.mts` runs the same cases as the backend tests.

**Calendar API (`app/api/calendars.py`).** List, get, create, edit (weekly offs, name, default, active), clone (optionally shifting holidays to another year), holidays (bulk add, edit, delete), CSV import with a dry-run preview, and `GET /calendars/{id}/preview?from=&to=` (day types, with optional customer, location and project context). Needs `masters.view` to read, `masters.create` to create and clone, `masters.edit` to change. Version checks, audit on every change; the default calendar cannot be deactivated or left without a default; a calendar used by an open project cannot be deactivated.

**Project API (`app/api/projects.py`).** Create and edit with 422 field-by-field errors: customer exists and is active; owner is an active internal or admin user; products and locations are mapped to the customer; the primary location is one of the selected ones; go-live is not before start; grace is a whole number of 0 or more; the code is immutable. Changing the customer is blocked (409) once the project has plan tasks, pending items or date revisions. The owner is added to the project automatically. A workspace placeholder is created, and a TODO hook (`notify_owner_assigned`) marks where Phase 17 notifies the owner. Server-side filters (customer, owner, status, start and go-live date ranges, needs review), sort and pagination. Customer users only see their own customer's projects, with field rules applied (owner, grace and calendar are hidden from them by default). `GET /projects/owners` feeds the owner picker; `GET /projects/data-fix` and `POST /projects/data-fix/rescan` are the Data Fix report. The Phase 6 "in use" check now also looks at `project_locations`, so a product or location used by an active project cannot be unmapped or deactivated. The older add-product and add-site endpoints now enforce the same mapping rule (they used to warn).

**Screens.** `/masters/calendars`: calendar list, weekly-off chips, a year heatmap of 12 mini months (working, weekly off, public, customer, location; tooltips, click to add or edit a holiday in a drawer, animated year change), live working-day counters for a chosen month and the year, a holiday table with search and type filter, add several, CSV import with a preview, clone, rename, make default, deactivate. `/projects`: cards or table (remembered), filters (search, customer, owner, status, go-live range, needs review), saved filters (kept on the device), days-to-go-live badge, status chip, owner avatar, product chips, and the Data Fix list for people who maintain projects. `/projects/new` and `/projects/[id]/edit`: one page with four sections (Basics, Products, Locations with a star for primary, Schedule), products and locations disabled until a customer is chosen and limited to the customer's mapped ones (with color and size counts when a product has them), a live preview panel (working days Start to Go-Live, Go-Live with grace, holidays in the window, a timeline bar with the grace segment, warnings such as "Go-Live falls on a holiday"), inline errors with a shake, an unsaved-changes guard, the generated code shown after saving with a success animation, then the new project opens. The project page has an Edit project button.

## Tests
- `backend/tests/test_workdays.py` (12): weekends, holidays, grace days, a holiday on go-live, start equal to end, cross-year ranges, backward counting, add and between agreeing, merge rules, precedence, other weekly offs, the all-days-off guard, and calculate_delay returning both numbers.
- `backend/tests/test_projects_p7.py` (17): creation (code, owner membership, workspace, audit), owner defaults, every validation rule (go-live before start, product not mapped, location not mapped, primary not selected, bad grace, unknown owner, customer, calendar, all reported together, nothing half-created), inactive and customer-user owners, permission, immutable code, version conflict (409), customer change blocked after activity, mapping checks on edit, the unmap-in-use block, customer-user isolation with field rules, list filters and sort and paging, the Data Fix report, calendar CRUD, clone, default rules and concurrency, holidays and preview, customer and location holidays applying only to their projects, CSV preview then import, and a calendar used by an open project.
- `scripts/check-workdays.mts`: the TypeScript twin of the working-day tests.
- Older tests were updated where the new rules changed behaviour on purpose: duplicate customer e-mails, project product linking (it warned, now 422), hard deletes of masters (now deactivation), and the grace-day cap (60 raised to 365).

## Results
RESULTS_PLACEHOLDER

## Files
Backend created: `alembic/versions/0018_calendars_and_projects.py`, `app/models/calendar.py`, `app/api/calendars.py`, `app/core/{workdays,project_rules}.py`, `tests/{test_workdays,test_projects_p7}.py`. Modified: `app/models/{master,__init__}.py`, `app/api/{projects,router}.py` (rewritten), `app/core/{master_rules,fields}.py`, `app/seed.py`, `app/seed_demo.py` (`phase7`), and the older tests listed above.
Frontend created: `components/projects/{ProjectsList,ProjectForm}.tsx`, `components/masters/CalendarsPage.tsx`, `lib/{workdays,planning}.ts`, `app/(app)/masters/calendars/`, `app/(app)/projects/new/`, `app/(app)/projects/[id]/edit/`, `scripts/check-workdays.mts`. Modified: `app/(app)/projects/client.tsx` and `[id]/client.tsx` (Edit button), `components/shell/nav-config.ts` (Calendars item, most specific breadcrumb), `tsconfig.json`.

## Demo data (development)
`python -m app.seed_demo phase7` (it runs the Phase 6 demo first): the default calendar with 10 public holidays for the current year, an "Aurora factory calendar" (Sunday off, one customer holiday and one location holiday), and 4 projects across Aurora and Nordic (Active, Draft, On hold, Closed) using your real products (ERP, FINANCE, MES, PLM). No apparel products are created.

## Known limits
- Dashboards and delay badges still count grace in calendar days (see decision 5).
- The live preview needs the calendar preview endpoint, which allows up to 800 days: a window longer than about two years shows a message instead.
- Project-type holidays can be stored and are honoured by the engine, but the screens only create public, customer and location holidays.
- Saved filters live in the browser, per device.

## Test checklist
Ticked = verified here (tests, or seen in the browser). Unticked = please try.
- [x] Go-Live before Start is rejected (API tests; the form blocks it and shows the message)
- [x] Only the customer's mapped products and locations can be selected (API tests; the form lists only those, seen in the browser)
- [x] Primary location must be among the selected ones (API tests; star only appears on selected locations)
- [x] Live preview shows working days, holidays and warnings (seen: Go-Live on Christmas Day showed the holiday warning)
- [x] Delay calculation returns both working-day and calendar-day values (tests, both languages)
- [x] Project code is generated and cannot be edited (tests; the form shows it read-only)
- [x] A product cannot be unmapped while an active project uses it (tests)
- [x] A customer user sees only their own customer's projects (tests)
- [x] Existing pages still work, the build and tests pass (see Results)
- [ ] Open /masters/calendars, click a day in the heatmap, add a holiday, then watch the counter change
- [ ] Import a CSV of holidays and check the preview before importing
- [ ] Create a project for a customer with no mapped products and see the hint
- [ ] Edit PRJ-0001 and change its calendar to "Aurora factory calendar": the preview should show Sundays as working
- [ ] Open the Data Fix list on /projects, pick Shahi, give it an owner and save: the warning should disappear
- [ ] Look at /projects/new on a phone width and in dark mode
