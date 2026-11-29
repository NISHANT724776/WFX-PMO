# WFX PMO: enhancement proposals (for approval, nothing implemented)

Reference studied: `Downloads\PM Tool\PM Tool` (a Python standard-library server + a no-build JavaScript front end + SQLite).
I ran a scratch copy of it, loaded the Shahi and Tegra workbooks into the copy, and went through every page. Your reference folder was not changed.

## 1. What the reference is, in one paragraph
A single-process app (`server.py`, `engine.py`, `importer.py`, `coverage.py`, SQLite) where every number is **calculated live from linked records**. Its strengths are in presentation and in management insight, not in architecture: a portfolio page, an executive dashboard with a health light and a "risk radar", delays split by who is holding them, a weekly/daily WBS that generates itself, an owner workload page, a command palette, dark mode, a board view, an alerts bell, and an import that cleans data and reports data quality.

## 2. Side by side

| Area | Reference | WFX PMO today |
|---|---|---|
| Stack and data | stdlib server, SQLite, global state, loads all records per request | FastAPI, SQLAlchemy, migrations, PostgreSQL-ready, record-level project access, audit log |
| Home page | Portfolio (all projects as health cards) and Executive dashboard | Counts and project cards only |
| Project health | Overall RAG light, risk radar (rule-based, explained) | Not present |
| Delays | Held by Customer vs WFX in **delay-days**, by source, stream, owner, module, ageing | Counts, ageing, by product, customer vs WFX counts |
| Due this / next week | Grouped by stream, owner workload strip | Week plan by product (this, next, next month) |
| Workload / resources | Owner workload page (open load, overdue, due this/next week, avg days late) | Not present |
| Weekly / daily WBS | Auto-generated weekly packages from every register, daily entries | Not built |
| Import | Auto-detect sheets, clean, dry run, **data-quality panel**, people-name merge, requirement coverage report | Mapping UI, validation, templates, rollback, product and pending-with mapping |
| Masters | Not imported either (people are merged and created as resources) | Typed by hand only |
| Plan editing | Grid with revisions | Gantt with drag, stretch, link, add, flex fields, approved date revisions |
| Date history | Revision table | Baseline kept, proposed/approved revisions with reasons |
| UI extras | Command palette (Ctrl+K), alerts bell, dark mode, present mode, board view, compact density, animated KPIs | Animations, skeletons, collapsible sidebar; no palette, dark mode or board |
| Exports | 18 reports to Excel | PDF, PowerPoint and Excel for 7 dashboards |

**What I would not copy:** the stdlib server and SQLite, global in-process state, loading every record for every request (it will not scale), hard-coded role lists, and the coverage report against your original brief (it is specific to that conversation).

## 3. Proposed features (approve each one separately)

Effort: S = a day or two, M = about a week, L = more than a week. "Backend" lists new read-only endpoints or tables; existing business logic is never edited.

### A. Home dashboard and insight

**F1. Interactive Home dashboard (portfolio plus project health)** Effort L
- *Purpose:* one screen that tells management how every project is doing.
- *Reference:* Portfolio page (project health cards with progress ring, open/delayed/customer-held/WFX-held) and Executive page (KPI cards, progress ring, stream status, delivery funnel, timeline).
- *In WFX PMO:* Home becomes an overview. Top: filters (customer, product, report date). KPI strip with an overall health light. One card per project (progress ring, % complete, delayed, next milestone, health). Below: charts (status mix, delay by source, ageing), a mini Gantt of phases with a today line and key milestones, and an "Upcoming and overdue" list. Every number links to the existing filtered list. Built with the same hand-drawn SVG/CSS charts as today, no charting package.
- *Impact:* the current Home counts stay as a small strip. Nothing else changes. Backend: a read-only `portfolio summary` endpoint that reuses the existing dashboard calculations so numbers can never disagree with the project dashboards.

**F2. Project health light and risk radar** Effort M
- *Reference:* RAG from the share of late items; rule list (customer-owned overdue, WFX-owned overdue, spec backlog, owner overload, items revised twice or more, items with no date, upcoming milestone readiness).
- *In WFX PMO:* the same rules, each with a plain-English reason and a link to the records. Shown on Home and on the project Overview. Rules are written down on a "Rules and definitions" page so nobody asks how a colour was decided.
- *Impact:* none on existing screens. Backend: one read-only endpoint. No AI is needed; the reference's rules are deterministic too.

**F3. Delay days by who holds the delay** Effort S
- *Reference:* delays attributed to Customer or WFX with total delay-days.
- *In WFX PMO:* add delay-days (not only counts) per party to the Delays dashboard, plus the attribution rule on the definitions page. This is the commercial protection argument for customer-caused delay.
- *Impact:* adds figures to one dashboard. No change to the delay rule.

**F4. Resource allocation and workload view** Effort M
- *Reference:* owner workload table with load bars.
- *In WFX PMO:* a Workload tab on each project and a workload widget on Home: per owner, open items, overdue, due this week, due next week, average days late, split by Plan, Pending, Delivery. Owner names are normalised so "Hari Om" and "Hariom" count as one person (see F6).
- *Impact:* new tab only. Backend: read-only endpoint.

**F5. Weekly and daily WBS** Effort L (phase 1 M)
- *Reference:* every Monday the system builds work packages for the week from all registers; daily hours can be added.
- *In WFX PMO:* phase 1 builds the weekly view on the fly from existing records (no new tables): Week, then source, then work package, with committed vs completed vs carried over. Phase 2 (separate approval) adds daily entries with a new table.
- *Impact:* new tab. Phase 2 needs a migration.

### B. Excel and masters (your points 4 and 5)

**F6. Master Import: create masters from Excel on one page** Effort L. See section 4 for the full design.
- Includes **owner name merging** (variants proposed, you confirm) and creating Resource records.

**F7. Upload, analyse and visualise in one guided flow** Effort M. See section 5.

**F8. Import data-quality panel** Effort S
- *Reference:* counts of duplicates, blank statuses, placeholder dates (1899), name variants, section rows, broken references, with the affected rows.
- *In WFX PMO:* add it to the existing Validation tab and to the new flow. Placeholder-date handling (1899-12-27 treated as empty) is one rule; today such dates would be imported as real dates.
- *Impact:* adds rules to validation. Existing validation stays.

### C. Interface

**F9. Command palette (Ctrl+K) and global search** Effort M, backend: one search endpoint (projects, plan tasks, pending, delivery, people), respects project access.

**F10. Alerts bell** Effort S, shows the F2 risk radar items for the signed-in user's projects. No emails.

**F11. Dark mode** Effort M, a colour-token pass over all screens. Persisted per browser.

**F12. Present mode** Effort S, a full-screen, controls-hidden view of any dashboard for meetings.

**F13. Board view on registers** Effort M, List or Board (columns by status) for Delivery, Pending and UAT. Dragging a card changes status through the existing endpoint, so audit and rules still apply.

### D. Reporting and access

**F14. Management reports hub** Effort M, one page listing the reports the reference has that we lack (module-wise delivery, BRD status, original vs revised, delayed delivery analysis, owner workload, weekly WBS summary), each exported to Excel and linked to the same numbers as the dashboards.

**F15. Customer-safe view** Effort M. A Customer role that sees only customer-held items. This also closes a known gap (the Customer role can currently see every record in its projects).

## 4. Design: Master Import (F6)

**Where:** a **Set up from Excel** page (first step of the guided flow) plus an **Import** button on each Master Data list.

**What can be created:** Customers, Products, Locations, Departments, Resources (people, linked to a department), Status words, and optionally the Project with its product and site links. A template workbook is provided (the `WFX_PMO_Master_Data.xlsx` we already made).

**Steps on one page**
1. **Upload** the file.
2. **Detect and map:** each sheet is recognised by its headings (Code, Name, Country, Email, Department...). The same suggest-and-confirm mapping used in Smart Import: certain matches apply, uncertain ones wait for a click.
3. **Derive from a project workbook (optional):** if you upload a plan or tracker instead, the system lists the distinct products (matrix headers), locations (Location column), owners (Owner column) and departments it found, each with a tick box, "new" or "already exists".
4. **Preview and validate**, nothing saved yet. Per sheet: will create, will update, will skip, rejected. Checks: required fields (code, name), duplicate codes inside the file, duplicates against the database (case-insensitive), invalid email, a resource whose department does not exist, invalid status category, mapping errors (required column not mapped). Choice per sheet for duplicates: skip, update, or rename. Downloadable error report.
5. **Create:** all or nothing in one transaction. Written to the same tables and through the same validation as the manual Master Data forms, so manual and Excel masters are the same rows and stay in sync (unique code is the key). Recorded as an import batch in the Audit Log and can be rolled back.
6. **Use now:** the new masters are immediately selectable in the project form, plan filters and Smart Import product linking. The page ends with **Next: create the project / import the project workbook**.

**Safeguards:** needs the existing `master:write` permission; never deletes; never changes an existing record unless you chose update; 25 MB limit as today.

## 5. Design: Upload to insight in one flow (F7)

1. **Set up from Excel** (masters, F6) →
2. **Project:** pick or create the project (name, customer, dates, products, sites) →
3. **Smart Import** of the project workbook (today's mapping, validation and data-quality panel) →
4. **Import** →
5. **Auto-analysis page:** shows what was found (counts per register), the project health light and risk radar (F2), the Gantt/timeline and milestones, workload (F4), and buttons to Delays, Week plan, Dev plan timeline and Edit timeline. Everything on it is generated from the imported records, nothing is typed in.

Existing dashboards, trackers and exports stay as they are and are linked from this page.

## 6. Suggested order
1. **Quick wins:** F3, F8, F10, F12, F2.
2. **Your two main asks:** F6, F7, then F1.
3. **Next:** F4, F13, F14, F9.
4. **Larger:** F5 (weekly first), F11, F15.

## 7. Risks and notes
- The live site runs on free hosting: heavy aggregations (F1, F4, F5) should use database counts and be cached, not load every record as the reference does.
- F1, F2, F4 and F10 reuse one calculation layer, so build F2 before F1 and F10.
- F5 phase 2 and F15 need database migrations; all others are read-only on the backend or UI-only.
- Nothing proposed removes or alters an existing feature.

## 8. Questions that change the design
1. F1: replace the current Home, or keep it and add an **Overview** screen as the new default?
2. New screens need routes (Workload, WBS, Reports hub, Set up from Excel). You asked earlier to keep the sidebar to existing routes. Allow new sidebar items for these?
3. F6: should Excel masters be allowed to **update** existing records, or only create new ones?
4. F6: create Resource records automatically from owner names found in project workbooks (after you confirm the merged names)?
5. Priority: is dark mode (F11) wanted now or later?
