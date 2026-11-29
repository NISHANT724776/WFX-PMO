# Phase 9, step 3: Teams, assigning, task screen, project screen

## What was wrong
- The Hierarchy master was a settings page that mapped designations to levels. It had no teams and no "Add team".
- A project's team was empty unless someone placed people by drag and drop, so the task Assign box had nobody in it and gave no way out.
- A task opened in a small pop-up with no sub-tasks.

## What was built
**Administration → Hierarchy = Teams.** The screen lists the teams as cards (levels top to bottom, people on each). **Add team** opens a pop-up: team name, description, and levels (starting with Management, Project Manager, Assistant Project Manager, Team; rename, add, remove and reorder them). Each level holds one or more people, picked from the users. A person sits on one level of a team. A team that a project uses cannot be deleted. The page also keeps the **Escalation levels** (L1, L2, L3 and their response times).

**A project works with a team.** Chosen in the new-project form (Team step) or any time with the **Hierarchy** button beside Edit project. Choosing a team gives its people access to the project. The project Hierarchy screen shows the team's levels, and the escalation matrix is filled upwards from the team (L1 = the level just above the bottom, then up), where it is empty, and can then be changed by drag and drop.

**Assigning.** The Admin and the project owner can assign anyone on the team; everyone else only people on a lower level than their own. The assign list shows only those people. If the project has no team, the Assign box says so and has a **Choose the team** button.

**Task screen.** Clicking a task opens a **full-screen** pop-up (Back to plan, ↑ Parent task). It lists the task's **sub-tasks** (or a milestone's tasks), lets you add more, and opens any of them in the same screen. Assign, dates, revisions, dependencies, remarks and discussion are all in it.

**Project screen.**
- Tabs now: **Dashboard**, Plan, Delivery, Pending, UAT, Reports & integrations, Archive. Overview, Trackers and RACI are gone as tabs (old links still land on Dashboard).
- **Dashboard** opens on **My Dashboard** (the old Summary plus your own dashboards below it). A **View** filter switches to Detailed (grace days), Dev plan timeline, Product coverage, Delays, Dept × location and Sign-off dates.
- **Plan** has two sub-tabs: Plan and **Weekly plan** (the old Week plan dashboard).
- **Delivery** opens on Delivery items; a **View** filter switches to Requirements, Helpdesk and operations, Gaps and specifications, Open discussions, Out of scope and Actions.
- **Hierarchy** is a button beside Edit project.

## My Dashboard, reworked (second pass)
The first pass only stacked the old Summary above the widget grid. It is now one page whose cards are connected:
- **Health** strip (light, reasons, next milestone) with the **delay rule** (grace days) editable in place.
- **Current stage** stepper: click a stage to focus the whole page on it (the old Set current still works).
- One **KPI band** (Phases, Activities, Pending). The Phases tiles filter the timeline; the Activities tiles open their list.
- **Stage timeline** reacts to the stage and tile you picked, shows "Focused on" chips you can clear, and still has Edit timeline.
- **My work** (new): tasks you own, are responsible for, are assigned to or are told about, with Overdue / Due this week / All open; click one to open it. `GET /work-items?mine=true`.
- **Risk radar** and **Delay-days by who holds the item** (from the old Overview).
- **My widgets** (your own charts and tables) in the same grid of cards.

## Gone from the screen, still in the system
- The Overview tab is gone. Its current stage, health, risk radar and delay rule now live on **My Dashboard**; the products and locations lists are on **Edit project**.
- "Reports & exports" is no longer a dashboard view (Print and Export PowerPoint buttons remain on the views).
- The Trackers tab (approval gates, tracker events). Gap specifications are in Delivery; sign-off dates are in the Dashboard views.
- RACI data and its API are kept; there is no screen for it. How it should appear as "solutioning" is still to be decided.

## Data and rollback
- Migration `0023` (teams, levels, members, `projects.team_id`). Rollback `alembic downgrade 0022`. Backup `backend/dev.db.bak-pre-teams`.
- Tegra and Shahi have no team yet. Until a team is set, nobody can be assigned on them.

## Results
- 7 new tests (`tests/test_hierarchy_teams.py`). The 11 earlier hierarchy tests still pass (older projects fall back to designations).
- Checked in the browser: Add team pop-up (created a team of four levels), a project on that team, a full-screen task with a sub-task added and opened, an owner and helper assigned, the new tabs, Plan and Weekly plan, Delivery view filter, the Hierarchy button. The test team and project were deleted afterwards.
