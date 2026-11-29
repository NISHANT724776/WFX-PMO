# Phase 9, step 2: milestone templates, Plan columns, location calendars

## What was asked
A Master template of milestones for a project (taken from the Tegra workbook); tasks under milestones, each mapped to a product; a task opens a detailed page where people higher in the hierarchy assign work to people lower; Plan columns Owner (WFX / Customer / Partner), Responsible and Notification user; a location holiday calendar that is picked automatically for a project, with plan dates that skip holidays; revised dates for the PM only.

## What was built
**Masters → Milestone templates** (`/masters/templates`)
- A template is an ordered list of milestones (plan stages). The master user adds, removes, renames and reorders them (drag or arrows), marks one template as the default, copies a template and deletes one. Each milestone can hold **starter tasks**, each optionally tied to a **product**.
- The first template, "WFX ERP + MES + Finance implementation", holds the 13 milestones you listed, in order. Starter tasks are empty until you add some.
- A new project picks a template in its form (step 5, "Milestones"); its milestones become the project's plan stages and starter tasks go under them. **Apply to an existing project:** `POST /projects/{id}/apply-milestone-template` adds only the missing milestones, never duplicates, never removes. A starter task's product is kept only when the project has that product. Deleting a template does not touch projects made from it.
- Masters permissions: view / create / edit / delete.

**View drop-down on the milestone master**: **All (the templates)** or any project. Choosing a project shows that project's own milestones with task counts and progress (current stage marked), and two actions: **Save these milestones as a template** and **Add milestones from a template** (adds only what the project lacks).

**Tasks and products**: a task's product must be one of the project's products. Starter tasks and the Plan show it (Product column; "All" = every product).

**Plan columns**: Task | Product | **Owner** (WFX / Customer / Partner, the old "responsible party" field) | **Responsible** (a person) | **Assigned** (owner and helpers) | **Notification user** | Location … The task pop-up has the same fields.

**Assigning down the hierarchy**: the Admin and the project owner can assign anyone placed on the project hierarchy. Anyone else can assign only people on a **lower level** than their own; nobody can assign upwards, sideways or to someone with no level. The pop-up's assign list and the Responsible drop-down show only people you may assign; people already on a task stay. The Notification user can be anyone on the team. Where "one at the first level and one more at the second" is concerned I built it as one owner plus any number of helpers, each handed down by the person above.

**Revised dates are for the PM only**: proposing or making a date change (revision, reschedule, ✎ date) needs an Admin, the project owner, or someone whose designation is PM or PMO Lead. Others get "Only the project manager can revise dates" and do not see the ✎ button.

**Location holiday calendar**: each location (Masters → Locations) has a **Holiday calendar**. When a project is created without a calendar chosen, it starts with its primary location's calendar, else the first location that has one, else the default; the form fills it in as you pick locations and says where it came from. A project's working days use that calendar's weekly offs, its holidays, the public and location holidays of every location's calendar, the customer's and the project's own.

**Plan dates skip days off**: a new task, a reschedule and a revised date that fall on a weekly off or a holiday move to the next working day; the screen says what moved and why. Imported plan data is not changed.

## Not done yet
- Dependencies still compare calendar dates, not working days.
- Delay and grace maths on the dashboards still counts calendar days.
- Task file attachments, and the delay escalation / weekly email cycle, are later steps.
- Tegra still has no owner; it is not on a template (its 15 stages came from the workbook).

## Data and rollback
- Migrations `0021` (templates, `work_items.responsible_user_id` / `notification_user_id`) and `0022` (`locations.calendar_id`). Rollback: `alembic downgrade 0020`. Backups: `backend/dev.db.bak-pre-templates`, `backend/dev.db.bak-pre-loccal`.

## Results
- New tests: `tests/test_milestone_templates.py` (8) and `tests/test_location_calendar.py` (3). Both files pass.
- Checked in the browser: the template screen (13 milestones; created a template with a product-tied starter task, saved, deleted it), the Location form's Holiday calendar field, the Plan columns on Tegra.
- Full backend suite after this step: 308 passed, 4 failed. All four were older date tests whose dates fall on a Saturday or Sunday, which now move to Monday (the new rule working). They now run on a calendar with no weekly offs and pass. A fresh full run after the Teams work: **319 passed, 0 failed**. The 10 tests added after that run started (the My work filter and the nine escalation tests) were run on their own and pass.
