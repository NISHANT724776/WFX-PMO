# Phase 9, step 4: delay escalation, notifications and e-mail

## The rule, as built
- A task is **delayed** when today is past its due date plus the project's **grace days**, counted in **working days** of the project calendar (weekends and the location's holidays skipped).
- **Every day at 18:00 (India time)** each delayed task of an **Active** project that has a hierarchy team moves **one level up**:
  - the person on the level above becomes the **owner**; the previous owner stays on the task as a **helper**;
  - everyone on that level gets an **in-app notification and an e-mail**; the previous holder and the task's Notification user are told too;
  - if the task is held by the **Customer**, the customer's contact e-mail and all their extra notification e-mails are e-mailed as well.
- **Two working days later**, if it is still delayed, it moves up one more level, and so on. At the top level it stops.
- A task that is finished, or whose date is revised so it is no longer delayed, is **cleared** on the next run.
- **Every Monday at 09:00** the people on the **top level** get a **digest** (notification and e-mail) of the delayed tasks per project. No delays means no digest.
- If nobody holds the task it goes to the project owner. A holder who is on no level goes to the project owner too.

## Screens
- **Notifications** page (menu and a bell with an unread count in the top bar): your notifications (All / Unread, mark read, mark all read, a link to the project and task). A link from a notification opens that task.
- For an Admin, on the same page: **Preview now** (shows what the run would do and changes nothing), **Run for real…**, and the **E-mail outbox** with the status of every message.
- **My Dashboard** has two new cards: **Escalations** (tasks moved up, with whom and since when) and **Escalation matrix** (steps L1, L2, L3, their people and response times).

## Important: e-mail is NOT sent yet
No mail server is configured, so every e-mail is **saved in the outbox and marked "not sent (no mail server)"**; the page shows a warning. To send, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM` on the backend. In-app notifications work already.

## Settings (backend environment variables)
`ESCALATION_TIMEZONE` (default Asia/Kolkata), `ESCALATION_RUN_HOUR` (18), `ESCALATION_STEP_DAYS` (2 working days), `DIGEST_HOUR` (9), `SCHEDULER_ENABLED` (true). The 18:00 and Monday times are in the zone above. I assumed India time because you did not say; change it there.

## Things to know
- Only **Active** projects escalate. **Tegra, Shahi and the Draft projects are skipped** (the preview says so) until they are set to Active and given a hierarchy team.
- The scheduler runs inside the backend, once a day, claimed in the database so two workers never repeat a run. If the backend is down at 18:00 it runs when it starts that evening.
- Dashboards still count delays in calendar days; the escalation uses working days. They can differ by a day or two around weekends.
- The task keeps its Responsible user and Notification user; only the owner changes.

## Data and rollback
- Migration `0024` (`notifications`, `outbound_emails`, `task_escalations`, `work_items.escalation_step` / `escalated_at`). Rollback `alembic downgrade 0023`. Backup `backend/dev.db.bak-pre-escalation`.

## Results
- 9 new tests (`tests/test_escalation.py`): nothing inside the grace period; one level up, then again after two working days, up to the top; in-app and e-mail notices; clearing when finished; only Active projects with a team; customer addresses; Monday digest; Admin-only controls; the scheduler runs once a day at the set hour.
- Checked in the browser with a throwaway team and an Active project with an overdue task: the preview listed exactly that task, the real run moved it to the APM, the outbox showed both e-mails as not sent, and the dashboard cards showed the escalation and the matrix. The test data was then deleted.
