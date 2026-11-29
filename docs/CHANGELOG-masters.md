# Master management (Customer, Product, Location): changelog and test checklist

Status: built, **waiting for your "Phase 6 approved"**. The next phase has not been started.

Decisions used (from the audit, plus your note on products):
1. Existing codes (ACME, ERP, PLM, ARENA...) are kept. Only new rows get automatic codes: `CUS-0001`, `PRD-0001`, `LOC-0001`. A product code can also be typed when creating a product (for example `ERP`).
2. The two customers without a contact e-mail (Tegra, Shahi) got a flagged placeholder (`needs-email+<code>@placeholder.invalid`). They show a warning icon, and any save asks for the real address.
3. Project Managers now hold `masters.create` and `masters.edit`. A new built-in set **Assistant Project Manager** (the PM set without those two) is for APM people; the demo `apm@wfx.test` was moved to it. Admin and PMO already could.
4. `/masters` is the new entry. The sidebar Masters group now points to it; the old `/master/customers`, `/master/products`, `/master/locations` redirect to the new screens. Departments, Resources and Status words keep their old pages.
5. Countries are a static ISO list (250) inside the migration, no new dependency.
6. The one project product that had no customer mapping was back-filled into `customer_products`, so the new "cannot unmap while in use" rule holds from day one.
7. **Products are your real products (ERP, PLM, Finance, MES...), not apparel.** No apparel demo products are seeded (the six I added to your local database were removed). Colors, sizes and the variant grid remain as optional extras on any product; they are empty for ERP and PLM.

Naming note: the database keeps `code`, `contact_name` and `contact_email` (so imports and reports keep working); the API also returns `product_code` / `location_code`.

## What changed
**Migration 0017 (non-destructive, with a downgrade; tested up, down, up).** New tables: `countries`, `product_colors`, `product_sizes`, `product_variants`, `customer_locations`. New columns: customers (`country_id`, `phone`, `status`, `version`), products (`category`, `status`, `version`), locations (`address`, `city`, `country_id`, `status`, `version`). Unique index on the customer e-mail ignoring case. Existing text countries were matched to the country list. Soft delete is `status` (ACTIVE / INACTIVE); `is_active` follows it.

**Backend (`app/api/masters.py`, `app/core/master_rules.py`, `app/core/countries.py`).**
- Customers, Products and Locations: list (server-side search, sort, filter, pagination), get, create, edit. Hard delete is gone (deactivate instead).
- Customer: contact e-mail required, valid and unique (422); placeholder addresses refused.
- Mapping: `POST /customers/{id}/products|locations` (bulk; 409 `already_mapped` if any is mapped), `POST .../unmap` (bulk). Inactive items cannot be mapped.
- "Used by an active project" hook (`blocking_projects`): unmapping, or deactivating a customer, product or location, returns 409 with the blocking projects. Projects count as active until Completed, Closed, Cancelled, Archived or Done. Phase 7 will rely on this function.
- Colors (max 10), sizes (max 25) (settings `MAX_PRODUCT_COLORS`, `MAX_PRODUCT_SIZES`), unique codes, hex validation; variants: grid read, bulk toggle and SKU edit (SKU unique within the product), `POST .../variants/generate` creates every missing color x size and fills SKUs.
- Optimistic concurrency: every edit sends `version`; a stale one gets 409 `version_conflict`.
- Audit on every create, edit, map, unmap and attribute change.
- Customer users see only their own customer (404 for any other), with field rules applied (the Customer fields are now enforced: Status is internal-only). Products and locations stay closed to them.
- Who writes: `masters.create` for create, `masters.edit` for edit and mapping. APM and Customer users get 403; PM and Admin can.

**Frontend.** `/masters`: split view (customer list with search, status filter, avatars, counts; stacks on mobile). Right side: header with code, flag and country, mailto contact e-mail, Edit and Deactivate; tabs Overview, Products, Locations, Users (with a "New user for this customer" link that opens the user wizard prefilled), Projects. Products and Locations tabs: Mapped / Available lists with **drag-to-map**, per-item Add and Remove buttons, an "Add" multi-select drawer, a spring entrance, optimistic updates, an Undo toast, a confirm dialog before removing, and a dialog listing the blocking projects when the server refuses. `/masters/products` and `/masters/locations`: tables with search, filters, sortable columns, paging, a "used by N customers" badge, and a create/edit drawer. The product drawer has Details, Colors (color picker, reorder, limit counter), Sizes (presets, reorder), and Variants (matrix with sticky headers, toggles, row and column toggle-all, live "N of M active" count, SKU edit, Generate SKUs).

## Tests
New `backend/tests/test_masters.py`: customer without or with a bad, duplicate or placeholder e-mail rejected; automatic codes; countries; duplicate mapping 409 and bulk map/unmap; inactive cannot be mapped; APM and customer user get 403 on create while PM and Admin succeed; customer user sees only their own customer and field rules hide fields; color limit 10 and size limit 25 and duplicate codes; 250-variant generation, toggle, SKU clash 409 and pruning when a color is removed; unmap and deactivate blocked by an active project (and allowed once it is Completed); stale version gives 409 on all three masters; audit rows written; search, sort, filter and paging.

## Results
RESULTS_PLACEHOLDER

## Files
Backend created: `alembic/versions/0017_master_management.py`, `app/api/masters.py`, `app/core/{countries,master_rules}.py`, `tests/test_masters.py`. Modified: `app/models/{master,governance,__init__}.py`, `app/api/{router,governance}.py` (generic CRUD for the three masters and the old replace-all product mapping removed), `app/core/{permissions,fields}.py`, `app/seed.py`, `app/seed_demo.py` (`phase6`), `app/config.py`, `tests/test_access.py`, `tests/test_phase1.py` (the old customer test now expects unique e-mails, versions and soft delete).
Frontend created: `components/masters/{MastersScreen,CustomerForm,MappingPanel,ProductsPage,ProductDetail,LocationsPage}.tsx`, `lib/masters.ts`, `app/(app)/masters/{page,client}.tsx` plus `products/` and `locations/`. Modified: `components/shell/nav-config.ts`, `next.config.ts` (redirects), `app/(app)/admin/users/client.tsx` (prefill from Masters), `lib/api.ts` is unchanged from Phase 5.

## Known limits
- The old `CustomerProductsDialog` component is no longer reachable from any page (the new Products tab replaces it).
- Variants render all cells at once: a 10 x 25 grid is smooth, so no virtualization was added.
- Locations have no deactivation block for customers' mapping other than active projects (as specified).
- A customer user's own customer record is read-only for them (no edit permission).

## Test checklist
Ticked = verified here (tests, or seen in the browser). Unticked = please try.
- [x] Customer saves only with a valid contact e-mail (API tests; the form validates as you type)
- [x] No duplicate product or location mappings (409, tests)
- [x] APM cannot create masters, PM and Admin can (tests)
- [x] Drag-to-map works, with Undo (seen in the browser, both the Add button and a drag and drop)
- [x] A product grid shows 10 colors x 25 sizes with toggles and the live count (seen, using a temporary test product that has since been removed)
- [x] Customer user sees only their own customer (tests)
- [x] Existing pages still work (full backend suite, lint, type-check, build)
- [ ] Sign in as `customer@acme.test` and open /masters: only Acme appears, and no edit controls
- [ ] Open /masters/products, create a product with the code PLM2, then add colors and sizes if you want them
- [ ] Try deactivating a product that a project uses: you should see the blocking projects
- [ ] Look at /masters on a phone width and in dark mode
