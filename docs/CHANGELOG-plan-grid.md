# Plan grid (Table view)

- The Plan tab's "New task" button is gone. Each milestone has **+ Add task** (header pill and a row at the bottom): it opens a fully editable line. Enter saves and opens the next line; Esc cancels.
- Columns: Task, Product, Owner (WFX/Customer/Partner), Responsible (multi), Notification user (multi), Location (multi, the project's locations), Mode, Planned (start and end), Revised, Actual, Status, Assigned. Cells edit in place and save on change, only for people with write permission; revised dates are for the project manager.
- Row menu (⋯ or right-click): Copy below, Add sub task, Assign task, View sub tasks, Attachments (preview), Open details, Delete. Same menu on sub-tasks.
- Sub-task pop-up: all sub-tasks of a task; "Add sub-task" adds a line below; drag the handle to reorder; open deeper levels with Back navigation.
- Attachments pop-up: upload (drop or choose), list, preview (images, PDF, text/CSV), download, remove.
- Tree lines, expand/collapse per task and per milestone, flash on new rows, optimistic edits.
- Backend: migration 0025 (`work_item_people`, `work_item_locations`), copy-below, reorder, add-below (`after_id`), attachment preview endpoint. Tests: `tests/test_task_grid.py`.
