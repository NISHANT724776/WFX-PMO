# Round 2 requirements: analysis and proposal (for approval, nothing changed yet)

Legend: **Have** = already works, **Part** = partly there, **Gap** = to build.

| # | Requirement | Today | Gap / proposal | Risk |
|---|---|---|---|---|
| 1 | Freeze Teggra template | **Part.** Smart Import maps any column by synonyms and shows issues. Tegra files are read leniently. | Add a versioned **Teggra Template v1** (fixed sheets, headers, types, allowed values) with a downloadable file and a *Strict* upload mode: wrong/missing/extra columns and bad types are listed per sheet and cell, and block the upload. Smart (lenient) mode stays for other customers. | Low. Additive mode. |
| 2 | One Excel creates all masters | **Part.** Master Import (done in Phase 1) covers departments, customers, products, locations, resources, status words, with preview, duplicate policy, undo. No customer-product or master export. | Add a **Customer-Product** sheet, link resources to departments (exists), and **Export all masters to the same workbook** (round trip: export, edit, re-import). | Low. |
| 3 | Dashboard from one Excel | **Part.** One workbook already fills plan, trackers, pending, UAT, and dashboards (Phase 1 + 2). Masters and project are separate steps. | A **single "Project workbook"** flow: upload once, preview shows masters to create + project + plan, one confirm creates everything in one transaction, then opens the dashboard. Reuses both importers. | Medium. Needs one combined commit with rollback. |
| 4 | Project-wise user-role mapping | **Part.** Backend has `UserProjectAccess` + `PUT /users/{id}/project-access`, record-level 404 for hidden projects, role permissions. **No screen** for it. | Admin UI: per user, tick projects; per project, list members with role. Optional per-project role override (new column) if a user needs a different role per project. | Low for UI; Medium for per-project role (touches permission checks). |
| 5 | Project stage at creation | **Gap.** Project has a free `status` only; phases exist in the plan. | Add `current_stage` (from the project's phases or a stage list), set in the create form, auto-suggested from plan progress, shown on Home, dashboard and project header; stage history rows for tracking. New migration 0012. | Low. Additive columns/table. |
| 6 | Customer/Product relationships | **Part.** Project -> customer, project -> products (any product). Products are global, so any customer/product pair is allowed. | Add `customer_products` link table. Project product dropdown filters to the customer's products; API rejects unrelated pairs. **Conflict:** existing projects may use unlinked pairs, so migration back-fills links from current projects. Enforcement starts as *warn*, switchable to *block*. | Medium. Needs a decision (below). |
| 7 | Summary / Detailed view | **Part.** Phase 2 gave the portfolio summary and project overview. Detailed milestone rows exist in Plan and Delays. | A **Summary | Detailed toggle** on Home and on each project's Dashboards: Detailed = per-milestone table (stage, planned, revised, actual, delay, grace allowed/used/left, reason, remarks). | Low. |
| 8 | Grace days | **Part.** One project-level `delay_grace_days`; used in delay maths. Not per milestone; not shown as used/remaining. | Optional per-phase/milestone grace override (nullable column; falls back to project value). Compute used = max(0, actual or today minus planned), remaining = allowed minus used. Three states: on track, approaching (<= 1/3 left), delayed (past grace). Show in both views and as chips. | Low-Medium. Delay rules stay unchanged unless an override is set. |
| 9 | Excel export tool | **Part.** PowerPoint/Excel exports for dashboards and week plan exist; per-report downloads exist. No master export or filtered detail export. | One **Export centre** (inside Dashboards -> Reports & exports, plus a button on each master page): masters (all/one), project data, dashboard reports, summary/detailed view, with filters, in the Teggra column layout. Permission `dashboards:export` / `master:read`. | Low. |

## Dependencies and order
1. Stage + grace + Summary/Detailed (5, 7, 8): same data, shared screens.
2. Customer-Product links + master export + Customer-Product sheet (6, 2, part of 9).
3. User-project mapping UI (4).
4. Strict Teggra template (1) and the single project workbook (3), since they reuse the pieces above.
5. Export centre (9) last, so it exports everything above.

## Conflicts and how they are handled
- Existing live data has projects with products that are not linked to the customer: back-fill links, start with warnings.
- Delay figures must not change: the per-milestone grace is optional and empty by default.
- Migration 0012+ are additive; no existing column is changed or removed.
- Strict mode is opt-in per upload, so current uploads keep working.
- "Racimetrix methodology": I do not know this reference. I treated it as the reference project's way of working (analyse first, additive changes, one source of truth). Please share it if it means something specific.

## Decisions needed
1. Customer-Product rule: warn first (recommended) or block unrelated pairs immediately?
2. Per-project role override: needed, or is "access to project X with the user's role" enough?
3. Teggra template: should I freeze the layout from `Tegra_Consolidated_ProjectPlan_V4.xlsx`, or will you send the final column list?
4. "Approaching delay": share of grace left, default 1/3. OK?
