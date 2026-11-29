# Phase 8: hierarchy, escalation matrix and task assignment

## What you asked for
- A basic **hierarchy in Administration**.
- On a project: the hierarchy is **picked automatically from the team**; the **escalation matrix** is edited by **dragging people** in, out and between steps, removing them and adding new ones.
- After creation the owner makes **milestones**, then **tasks under them**; clicking a task name opens a **pop-up** with an **assign grid**.

## What was built
**Administration → Hierarchy** (`/admin/hierarchy`)
- Levels, top first: Management, PMO Lead, Project Manager, Assistant Project Manager, Delivery Team, Customer Contacts. Add, remove, rename, reorder (drag or arrows).
- A level lists the **designations** that sit on it (PM, APM, PMO Lead, Consultant, Developer, QA, Management, Customer contact). A designation belongs to one level. A person is placed by the designation set on the Users screen.
- Escalation levels: L1 Project Manager (24h), L2 PMO Lead (48h), L3 Management (72h). Each has a response time and a "starts with level" that decides who is auto-picked for a new project.
- Needs `users:read` to see, `users.manage` to change. Edits are audited.

**Project → Hierarchy tab**
- *Project hierarchy*: built from the team (owner, everyone with access, the customer's own users, anyone in the matrix), each on their level. People with no level are listed apart.
- *Escalation matrix*: drag a person from the list into a step, between steps, or up and down inside a step; × removes; each step also has an "Add a person" drop-down and up/down arrows for keyboard use. **Fill from team** adds the missing people by level; **Reset to defaults** rebuilds it. One **Save matrix** writes it all.
- Anyone put in the matrix becomes part of the team: if they cannot open the project, they are given full access (the save message names them). A customer user can only be added to their own customer's projects.
- Uses the RACI permission (`raci.assign` to change, `raci.view` to see).

**Project creation** has a new step 5, *Team and escalation*: tick the team (they get access), and either leave the matrix automatic (shown as a preview) or **Customise** it. After saving, you land on the project's Hierarchy tab.

**Tasks**
- Clicking a task name (or its row) opens a **centred pop-up** (it was a side drawer). It keeps the date revisions, dependencies, custom fields and discussion.
- New **Under milestone** picker on create and edit. In the Plan table, tasks are indented under their milestone and a milestone row has **+ task**.
- New **Assign** grid in the pop-up: one row per team member, one **Owner** (radio) and any number of **Helpers** (checkboxes); every tick is saved at once. Only team members can be assigned. The owner's name is mirrored into the Plan table's Owner column, which shows "Name +2" when there are helpers.

## Data fixes done first
- The `Shahi_Tracker_15OCT2026.xlsx` import of 21 Nov that landed in **Tegra** was rolled back with the app's own rollback (64 duplicate dependency items removed). Shahi keeps its own 64.
- Not done: **Shahi has no project plan** (only its tracker was imported), so its Plan and Dashboards tabs stay empty until a plan workbook is imported. Both projects still have no owner (flagged "needs review").
- A copy of the database before this phase: `backend/dev.db.bak-pre-hierarchy`.

## Under the hood
- Migration `0019` (additive): `hierarchy_levels`, `escalation_levels`, `project_escalations`, `work_item_assignees`. Rollback: `alembic downgrade 0018`.
- API: `GET/PUT /hierarchy[/levels|/escalation-levels]`; `GET /projects/{id}/hierarchy`; `GET/PUT /projects/{id}/escalation`; `POST /projects/{id}/escalation/auto-fill`; `GET/PUT /projects/{id}/work-items/{wid}/assignees`; `POST /projects` accepts `team_user_ids` and `escalation`. Work items now carry `assignees`.
- Defaults are filled the first time the hierarchy is read or the app seeds; after that an Admin owns them.

## Results
- 11 new backend tests (`tests/test_hierarchy.py`): defaults, editing the ladder, one level per designation, permissions, removing a level, auto-built hierarchy and matrix, drag-and-drop save and access grant, customer rules, auto-fill vs replace, an explicit matrix at creation, owner and helpers.
- Checked in the browser on the Tegra project: drag and drop into steps, reorder, save, reload (persisted), the project hierarchy built from the team, the task pop-up and assign grid (owner + helper saved, Plan table updated), the new project form step. Those test changes to Tegra were then reverted.
- Full backend suite after this phase: **296 passed, 0 failed** (29 minutes, run alongside other work).
