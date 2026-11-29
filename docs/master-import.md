# Create masters from Excel (Smart Import → Masters from Excel)

**Where:** Smart Import page, tab *Masters from Excel*, and the *Import from Excel* button on every Master Data list.

**What it creates:** Customers, Products, Locations, Departments, Resources (people) and Status words. It writes the same tables, through the same Pydantic create schemas, as the manual forms, so manual and Excel masters are the same records (unique code is the key).

**Two sources**
- *A master data file:* sheets named or headed like Customers, Products, Locations, Departments, Resources, Status words. A template is downloadable from the page.
- *Pull masters out of a project workbook:* lists the products (matrix headings), locations, departments and people found in a plan or tracker, with tick boxes. People written differently ("Hari Om", "Hariom") are merged.

**Checks before anything is saved (preview):** required fields, duplicate codes inside the file, duplicates against the database (case-insensitive; skip or update), invalid code characters, invalid email, a person whose department does not exist (optionally create it), invalid status category, required column not mapped, two columns mapped to one field. Codes left empty are generated from the name.

**Creating:** the file is re-read and re-validated on the server, then everything is created in one transaction and audited. Rejected rows need an explicit confirmation to be left out.

**Undo:** each import is a batch. *Undo* deletes what the batch created and restores what it updated, but keeps any record already used by a project or another record.

**API:** `GET /master-import/template`, `POST /master-import/preview`, `POST /master-import/commit` (multipart: `file`, `config` JSON), `GET /master-import/batches`, `POST /master-import/batches/{id}/rollback`. Needs the `master:write` permission. Migration `0011`.

# Import data quality

The Validation tab of a project import now has a **Data quality** card: issues grouped by kind with counts (click one to list only those rows). Excel placeholder dates (year before 1990 or after 2100, such as 1899-12-27) are stored empty and reported as *placeholder dates* instead of being imported as real dates. API: `GET /imports/{id}/quality`.
