# WFX PMO v3: audit against the new brief, and the 20-phase plan

Status legend: **Have** = works today, **Part** = partly there, **Gap** = to build. Nothing below has been changed yet.

## 1. Audit: what exists vs the brief

| Area | Today | Status |
|---|---|---|
| Account model | 8 roles (`super_admin`, `pmo`, `project_manager`, `functional_consultant`, `developer`, `qa`, `management`, `customer_user`). PM is a **role**, not a designation. A Super Admin exists. Users are not linked to a customer. | **Gap**: conflicts with "3 account types, no Super Admin, PM/APM are designations". Needs a migration of existing users. |
| Customer emails | User email is unique and required. `Customer` has **no** contact email. No customer-to-user link. | **Gap** |
| Permissions | Flat role -> permission codes (18 codes), enforced on every API (`require(...)`), default-deny. Project-level grants (`user_project_access`), 404 for hidden projects. No Customer / Module / Field / Record levels, no Assign / Approve / Import / Export split per module, no "View As". | **Part** |
| Masters | Customer, Product, Location, Department, Resource, Status words, Customer-Product links. **No Calendar master.** Excel import/export of masters. | **Part** |
| Projects + workspace | Overview, Dashboards, Plan, Delivery, Pending, UAT, Reports & integrations, Trackers, RACI, Archive. Sign-off gates exist (in Dashboards). Dev traceability: models `BrdRequirement`, `RequirementLink` exist, no full screen. No "My Dashboard". | **Part** |
| Smart Excel Import | Mature: mapping, validation, preview, commit, rollback, Teggra template v1, one-file setup, master import. | **Have** |
| Quick Add, RACI, Audit | Quick Add (+) button, RACI matrix per project, append-only audit by convention (not enforced in the database). | **Have / Part** |
| Notifications, Escalation | Alerts bell computed from the risk radar. No stored notifications, no email, no escalation rules. | **Gap** |
| Version control, change requests | Not present. | **Gap** |
| Closure | Not present (project `status` is free text). | **Gap** |
| Baseline and revisions | Planned dates are the immutable baseline; changes are revisions with a **mandatory reason** and approval. Not "locked on commit" explicitly per project. | **Have / Part** |
| Dependencies | Finish-to-start with lag, loop blocking, a warning when dates clash. Drag in the Gantt; no "override with reason". | **Part** |
| Delay formula | Calendar days: days past (current date + grace days). Grace days per project / stage / task. **No working-day delay.** | **Part** |
| Parent progress | Phases roll up by count (done = 1, in progress = 0.5). Tasks have `percent_complete`, no effort field, no weighting. | **Part** |
| Owner vs Pending With | Separate on pending items. Not on other issue types (defects, gaps). | **Part** |
| Optimistic concurrency | Only on one table (`workspace` saved layouts). | **Gap** elsewhere |
| UI | Light theme, consistent Tailwind styling, animations (entrances, count-up, bars, skeletons, toasts), reduced-motion fallback, breadcrumbs, Home button. No dark mode, no design-token file, no command palette, no saved filters, no confetti, no spring drag physics. | **Part** |
| Tech | Backend FastAPI + SQLAlchemy + Alembic (head 0012), 161 tests. Frontend Next.js 16 + React 19 + Tailwind 4 with **no other dependencies** (no zod, no form library, no motion library). | Note |

## 2. Decisions needed before Phase 1
1. **Existing roles -> new model.** Proposed mapping, done by migration with nothing deleted:
   - `super_admin` and `pmo` -> **Admin**
   - `project_manager`, `functional_consultant`, `developer`, `qa`, `management` -> **Internal User**, with a permission set of the same name (so today's access is unchanged) and a designation (PM, APM, Consultant, Developer, QA, Management).
   - `customer_user` -> **Customer User**, linked to a customer (I need to know which, or I flag them as "customer missing" until an Admin links them).
2. **Customers without a contact email today.** Proposed: the column is added empty, existing customers are flagged "email missing", and any save is blocked until it is filled. Nothing breaks on day one.
3. **Libraries.** The brief says "use the libraries listed in Part C", but Part C was not included. The app currently has no extra libraries. Please approve or reject each:
   - `zod` (validation, required by the brief for emails), `react-hook-form` + `@hookform/resolvers` (forms)
   - `motion` (formerly framer-motion: page transitions, spring drag), `@dnd-kit/core` (accessible drag and drop)
   - `cmdk` (command palette), `canvas-confetti` (closure / sign-off)
   - Backend: none needed for phases 1 to 6. Email (phase 12) needs an SMTP account or a free email API; I will ask then.
4. **Typeface.** Inter or Geist (both free, self-hosted through Next.js fonts). I suggest **Geist**.

## 3. The 20 phases
Each phase: audit, short plan, build, tests + demo data, then stop for "Phase N approved".

| # | Phase | Main outcome |
|---|---|---|
| 1 | Account model + customer emails | Admin / Internal / Customer User, designation field, customer link + Customer Admin flag, mandatory valid unique emails (zod + backend), role migration |
| 2 | Permission engine | Permission sets, Account > Customer > Project > Module > Action levels, the 10 actions, default-deny everywhere, admin screen |
| 3 | Field + record permissions, View As | Field masking, record rules (own / assigned / customer), "View as user" access preview, customer-safe views |
| 4 | Design tokens + themes | Token file (colour, spacing, radius, shadow, motion), light + dark, Geist, glass cards, 8 px grid |
| 5 | UI system + states | Buttons with micro-interactions, toasts, skeletons, progress rings, animated empty / error / permission-denied states on every screen |
| 6 | Navigation power tools | Command palette (Ctrl/Cmd+K), global search API, keyboard shortcuts, saved filters, persistent Quick Add |
| 7 | Calendar Master + delay maths | Working days and holidays per location, delay in working and calendar days, both shown |
| 8 | Baseline lock + concurrency | Baseline locks on commit (explicit lock record), version column + 409 on stale saves for all editable records |
| 9 | Dependencies v2 | FS + lag, drag warning, override with a mandatory reason, spring drag in the Gantt, loop blocking (kept) |
| 10 | Effort + weighted progress | Effort on tasks, parent progress weighted by effort, roll-ups to phase / project |
| 11 | Issues v2 | Owner and Pending With on every issue type, ageing, one issue list per project |
| 12 | Notifications | Stored in-app notifications, bell with read / unread, user preferences, optional email |
| 13 | Escalation | Rules (age, delay, severity), levels, escalation log, notifications |
| 14 | Sign-off gates + version control | Gate workflow, approved versions immutable, change requests reopen the gate |
| 15 | Dev traceability | Requirement -> gap -> development -> UAT -> defect chain, coverage view |
| 16 | My Dashboard | Personal workspace: my tasks, my approvals, my RACI items, my escalations |
| 17 | Closure | Closure checklist, read-only closed projects, Admin reopen with reason, confetti |
| 18 | Audit hardening | Append-only enforced in the database, audit viewer with filters and export |
| 19 | Responsive + accessibility | Tablet and mobile layouts, WCAG AA pass (contrast, focus, keyboard, screen reader) |
| 20 | Hardening + release | Consistent error format and pagination check, performance, seed demo data, end-to-end tests, deployment |

Demo data is seeded per phase in `backend/app/db/seed_demo.py` (new), always additive.

## Phase 1: account model + customer emails (built, waiting for "Phase 1 approved")

What changed
- Users have an **account type** (Admin, Internal, Customer), a **designation** (PM, APM, PMO Lead, Consultant, Developer, QA, Management, Customer contact), and, for customer users, a **customer** and a **Customer admin** flag. The old role becomes the user's **permission set**.
- Migration 0013 moved existing users: Super Admin and PMO became Admin; PM, Consultant, Developer, QA and Management became Internal with the same permission set and a designation; Customer User became Customer (no customer link yet: such users see nothing until an Admin links them).
- Admin accounts always have full access. Only an Admin can create an Admin, promote, demote or edit an Admin. Nobody can change their own access.
- Customer users only ever see projects of their own customer, even if granted another one. A Customer admin sees every project of their customer.
- Customers need a valid **primary contact email** on every save (screen, API and Excel import). Older customers show "Email missing" and cannot be saved until it is filled. Emails are stored lower-case; user emails are unique ignoring case.
- New libraries: zod, react-hook-form, @hookform/resolvers.

Test checklist
1. Users: create an Internal user with designation PM, then a Customer user without a customer (blocked), then with a customer.
2. Type a bad email (`abc`) on the new user form: the error shows under the field before anything is sent.
3. Make a user Admin from the list; sign in as them and open Users (full access).
4. Master Data > Customers: an older customer shows "Email missing"; editing it without an email is blocked; adding one saves.
5. New customer without a contact email: blocked on the form and by the API.
6. Sign in as a customer user granted a project of another customer: that project is not listed and its link gives "not found".
7. Set "Customer admin" on that user: every project of their own customer appears.
8. Master Import template: the Customers sheet now has Contact name and Contact email; a sheet without Contact email is refused with a clear message.

Demo data
- `python -m app.seed_demo phase1` (from `backend`) adds customers AURORA and NORDIC with contact emails. With `DEMO_PASSWORD` set (10+ characters) it also adds Priya (PM), Arjun (APM), Meera (Developer), Ravi (Aurora, Customer admin) and Sana (Aurora customer user). Safe to run again.
- `docs/sample-data/WFX_PMO_Master_Data.xlsx` now includes the contact columns.
