# Task details, sub-task tree, assignment alerts, tracker import

## What changed
- **Plan grid tree.** Tasks start folded. The chevron (or the sub-task count) opens a task and shows its sub-tasks as a tree; the only line offered underneath is **Add sub task…** (Enter keeps adding more). Sub-tasks are made by users, never imported from Excel.
- **Details.** Each task has a **Details** button (row, and the ⋯ menu). It opens a pop-up that can be made full screen (remembered per browser) with the task's own grid: inline edit, add row, delete row, drag to reorder, search, export to CSV, a progress strip from the first choice-list column (for example Approved / Not Approved), and a **Columns** designer (name, type text / long text / date / number / choice list, order).
- **Assignment alerts.** Putting someone on **Responsible** or **Notification user** (new task, sub-task, or later edit) gives them an in-app notification and an e-mail. Only people newly added are told; the person who assigned is not. The link opens the task. E-mails are queued in the outbox and leave when SMTP is set in the environment (`SMTP_HOST` etc.).
- **Attachments.** Several files per task (pdf, doc/docx, xls/xlsx, csv, ppt/pptx, txt, images, zip, msg, eml); preview for images, PDF and text, download for the rest.
- **Tracker workbook as a master sheet.** `POST /projects/{id}/tracker-import` (or `import_tracker()`): every Master Sheet row becomes a task under a milestone (Business Blueprint, Gap Tracker, End to End Workflow, Functionality, UAT Acceptance Criteria, Reports + Prints, Integration, UAT). Planned dates are the earliest start / latest finish across the products; Done when every product has an actual date. Each task gets a *Schedule by product* grid; the other sheets (Blueprint sign-off, Gap Tracker, E2E, UAT criteria, Reports, Integration) become the grid of their task. Running it again does not duplicate.

## Data
- Migration `0027` adds `task_detail_sheets` and `task_detail_rows`. Rollback: `alembic downgrade 0026`.
- API: `GET/PUT /projects/{id}/work-items/{wid}/details`, `POST .../details/rows`, `PATCH/DELETE .../details/rows/{rid}`, `POST .../details/rows/reorder`. Work items now carry `detail_rows`.
- Dev data: project **TEGRA-TRACKER** was built from `Tegra Tracker (3).xlsx` (backup `dev.db.bak-pre-tracker`).

## Tests
`backend/tests/test_task_details.py`.
