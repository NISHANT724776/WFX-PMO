# Phase 9, step 1: masters and mapping

## What was asked
Customer type and several notification e-mails; product ID and name in detail; departments (QA, IMPL) mapped to a project; remove Resource; location mapped in the project like the customer; the project calendar skipping weekends and holidays.

## What was built
**Customer**
- **Customer type** (one of: Textile / Fabric, Apparel, Vertical, Sourcing, Apparel Manufacturing, Brands, Home Furnishings). Optional, so older customers are not blocked; the list is fixed on the server and anything else is refused. Filter: `GET /customers?customer_type=`. The list: `GET /customers/types`.
- **More notification e-mails** (up to 20) besides the mandatory primary contact. Stored lower-case, no repeats, never the primary address again; if an extra address becomes the primary contact it leaves the extras. Added with Enter in the customer form and shown as chips.
- The customer form, the customer card (type badge, "More notification e-mails") and the customer list show them.

**Product**: **Product ID** (the code, relabelled), **Vendor** and **Product in detail** (long text, up to 4000 characters) next to the short description. The category hint now says PLM, ERP, MES, Finance.

**Departments**: **QA** (Quality Assurance) and **IMPL** (Implementation) are added when missing (an Admin can rename or switch them off). A project now has a **Departments** step in the project form (step 4; Schedule is 5, Team and escalation 6), mapped through `project_departments`. A project keeps a department that was switched off later, but a new project cannot pick an inactive one. `department_ids` on create and edit; leaving it out on edit keeps the mapping; the project comes back with `departments`.

**Resource removed**: the Resources master screen, menu item, API (`/resources` is gone), the table and `raci_assignments.resource_id`. The master importer no longer reads "people" (no Resources sheet in the template or export, no "People found" in derive mode). The RACI "Person" list is now the **project team** (users); a name can still be typed for someone who is not a user.

**Already in place (checked, not changed)**: locations are mapped to the customer and to the project; location holidays exist in the calendar master and a project's working days count its calendar's weekly offs plus public, customer, location and project holidays.

## Data
- Migration `0020` (new nullable columns, one new table; `resources` was empty and is dropped). Rollback: `alembic downgrade 0019` (the empty table comes back; rows would not).
- A copy of the database before this step: `backend/dev.db.bak-pre-masters`.
- Two of your customers, **Tegra** and **Shahi**, still show a "contact e-mail missing" warning. Enter their primary e-mail to save any change to them.

## Results
- 6 new tests (`tests/test_masters_mapping.py`); 5 existing tests were updated because they used Resource.
- Checked in the browser: customer form (type, two e-mails, duplicate refused, saved, shown on the card), the project form's Departments step, the product drawer. Test values on the ACME demo customer were reverted.
- Full backend suite after this step: 300 passed, 1 failed. The failure (`test_trackers.py::test_excel_import_of_uat_integration_and_report_sheets`, "Not authenticated") came from a 12-hour run during which the computer slept and a 15-minute login token expired; the file passes when run on its own (6 passed). A clean full run with the machine awake is still to do.
