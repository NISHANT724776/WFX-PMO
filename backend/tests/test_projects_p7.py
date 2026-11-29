"""Phase 7: project creation rules, calendars (CRUD, clone, holidays, CSV, preview), Data Fix report, customer isolation."""
import uuid
from datetime import date

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import AuditLog, Project, ProjectWorkspace, UserProjectAccess, WorkItem
from tests.conftest import settle
from tests.test_access import API, mk_set
from tests.test_masters import cust, loc, prod

PW = "Some-Long-Password-1"


def setup(client, admin, with_products=2, with_locations=2, email="c1@x.example"):
    c = cust(client, admin, "Cust One", email)
    ps = [prod(client, admin, f"P{i}") for i in range(with_products)]
    ls = [loc(client, admin, f"L{i}") for i in range(with_locations)]
    if ps:
        assert client.post(f"{API}/customers/{c['id']}/products", json={"ids": [p["id"] for p in ps]}, headers=admin).status_code == 201
    if ls:
        assert client.post(f"{API}/customers/{c['id']}/locations", json={"ids": [x["id"] for x in ls]}, headers=admin).status_code == 201
    return c, ps, ls


def body(c, ps, ls, owner, **kw):
    return {"name": "Rollout", "customer_id": c["id"], "owner_user_id": owner, "product_ids": [p["id"] for p in ps[:1]], "location_ids": [x["id"] for x in ls[:2]],
            "primary_location_id": ls[0]["id"] if ls else None, "start_date": "2026-03-02", "go_live_date": "2026-09-01", "grace_days": 5, **kw}


def create(client, hdr, b, expect=201):
    r = client.post(f"{API}/projects", json=b, headers=hdr)
    assert r.status_code == expect, r.text
    return r.json()


def errors(r):
    return r.json()["detail"]["errors"]


# ------------------------------------------------------------------------------------------------ creation
def test_create_makes_code_workspace_membership_and_audit(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    uid, _ = make_user("project_manager", "own@wfx.example")
    p = create(client, admin, body(c, ps, ls, uid))
    assert p["code"] == "PRJ-0001" and p["project_code"] == "PRJ-0001" and p["status"] == "DRAFT" and p["version"] == 1
    assert p["calendar_name"] == "Default calendar" and p["owner_name"] and [x["is_primary"] for x in p["locations"]].count(True) == 1
    assert create(client, admin, body(c, ps, ls, uid, name="Second"))["code"] == "PRJ-0002"
    with SessionLocal() as db:
        assert db.get(UserProjectAccess, (uuid.UUID(uid), uuid.UUID(p["id"]))).access_level == "full"  # the owner is added to the project
        assert db.scalar(select(ProjectWorkspace.id).where(ProjectWorkspace.project_id == uuid.UUID(p["id"]))) is not None  # the Phase 8 placeholder
        assert ("create", "project") in [(a.action, a.entity_type) for a in db.scalars(select(AuditLog))]


def test_owner_defaults_to_the_creator(client, admin):
    c, ps, ls = setup(client, admin)
    b = body(c, ps, ls, None); b.pop("owner_user_id")
    me = client.get(f"{API}/auth/me", headers=admin).json()["id"]
    assert create(client, admin, b)["owner_user_id"] == me


def test_validation_rules_return_field_errors(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    uid, _ = make_user("project_manager", "own@wfx.example")
    other = prod(client, admin, "Unmapped")
    other_loc = loc(client, admin, "Unmapped loc")
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, start_date="2026-09-02", go_live_date="2026-09-01"), headers=admin)
    assert r.status_code == 422 and "go_live_date" in errors(r)  # go-live before start
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, product_ids=[other["id"]]), headers=admin)
    assert r.status_code == 422 and "product_ids" in errors(r)  # product not mapped to the customer
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, location_ids=[other_loc["id"]], primary_location_id=other_loc["id"]), headers=admin)
    assert r.status_code == 422 and "location_ids" in errors(r)  # location not mapped
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, location_ids=[ls[0]["id"]], primary_location_id=ls[1]["id"]), headers=admin)
    assert r.status_code == 422 and "primary_location_id" in errors(r)  # primary is not among the selected
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, location_ids=[], primary_location_id=ls[0]["id"]), headers=admin)
    assert r.status_code == 422 and "primary_location_id" in errors(r)
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, grace_days=-1), headers=admin)
    assert r.status_code == 422 and "grace_days" in errors(r)
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, owner_user_id=str(uuid.uuid4())), headers=admin)
    assert r.status_code == 422 and "owner_user_id" in errors(r)
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, customer_id=str(uuid.uuid4())), headers=admin)
    assert r.status_code == 422 and "customer_id" in errors(r)
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, calendar_id=str(uuid.uuid4())), headers=admin)
    assert r.status_code == 422 and "calendar_id" in errors(r)
    r = client.post(f"{API}/projects", json=body(c, ps, ls, uid, start_date="2026-09-02", go_live_date="2026-09-01", grace_days=-2), headers=admin)
    assert set(errors(r)) == {"go_live_date", "grace_days"}  # every problem is reported at once
    assert client.get(f"{API}/projects", headers=admin).json()["total"] == 0  # nothing half-created


def test_owner_must_be_an_active_internal_or_admin_user(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    sid, _ = make_user("project_manager", "gone@wfx.example")
    client.patch(f"{API}/users/{sid}", json={"status": "SUSPENDED"}, headers=admin)
    r = client.post(f"{API}/projects", json=body(c, ps, ls, sid), headers=admin)
    assert r.status_code == 422 and "owner_user_id" in errors(r)  # inactive owner
    cu, _ = make_user("customer_user", "cu@wfx.example")
    r = client.post(f"{API}/projects", json=body(c, ps, ls, cu), headers=admin)
    assert r.status_code == 422 and "owner_user_id" in errors(r)  # a customer user cannot own a project
    client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "status": "INACTIVE"}, headers=admin)
    r = client.post(f"{API}/projects", json=body(c, ps, ls, None), headers=admin)
    assert r.status_code == 422 and "customer_id" in errors(r)  # inactive customer


def test_create_needs_the_create_permission(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    _, apm = make_user("assistant_pm", "apm@wfx.example")
    uid, _ = make_user("developer", "dev@wfx.example")
    assert client.post(f"{API}/projects", json=body(c, ps, ls, uid), headers=apm).status_code == 403


# ------------------------------------------------------------------------------------------------ edit
def test_code_is_immutable_and_edits_need_the_current_version(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    uid, _ = make_user("project_manager", "own@wfx.example")
    p = create(client, admin, body(c, ps, ls, uid))
    r = client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "code": "HACK-1"}, headers=admin)
    assert r.status_code == 422 and "code" in errors(r)
    ok = client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "name": "Renamed", "code": p["code"], "grace_days": 7, "status": "ACTIVE"}, headers=admin)
    assert ok.status_code == 200 and ok.json()["version"] == 2 and ok.json()["name"] == "Renamed" and ok.json()["grace_days"] == 7 and ok.json()["code"] == p["code"]
    stale = client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "name": "Stale"}, headers=admin)
    assert stale.status_code == 409 and stale.json()["detail"]["code"] == "version_conflict"
    bad = client.patch(f"{API}/projects/{p['id']}", json={"version": 2, "go_live_date": "2026-01-01"}, headers=admin)
    assert bad.status_code == 422 and "go_live_date" in errors(bad)
    with SessionLocal() as db:
        assert ("update", "project") in [(a.action, a.entity_type) for a in db.scalars(select(AuditLog))]


def test_customer_cannot_change_once_the_project_has_activity(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    c2, ps2, ls2 = setup(client, admin, email="c2@x.example")
    uid, _ = make_user("project_manager", "own@wfx.example")
    p = create(client, admin, body(c, ps, ls, uid, product_ids=[], location_ids=[], primary_location_id=None))
    r = client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "customer_id": c2["id"]}, headers=admin)
    assert r.status_code == 200 and r.json()["customer_id"] == c2["id"]  # no activity yet: allowed
    t = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "First task"}, headers=admin)
    assert t.status_code == 201, t.text
    r = client.patch(f"{API}/projects/{p['id']}", json={"version": 2, "customer_id": c["id"]}, headers=admin)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "has_activity"


def test_changing_products_and_locations_checks_the_mapping(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    uid, _ = make_user("project_manager", "own@wfx.example")
    p = create(client, admin, body(c, ps, ls, uid))
    other = prod(client, admin, "Unmapped")
    r = client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "product_ids": [other["id"]]}, headers=admin)
    assert r.status_code == 422 and "product_ids" in errors(r)
    r = client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "product_ids": [ps[1]["id"]], "location_ids": [ls[1]["id"]], "primary_location_id": ls[1]["id"]}, headers=admin)
    assert r.status_code == 200 and [x["id"] for x in r.json()["product_chips"]] == [ps[1]["id"]] and r.json()["primary_location_id"] == ls[1]["id"]


# ------------------------------------------------------------------------------------------------ the Phase 6 hook, isolation, list
def test_a_product_used_by_an_active_project_cannot_be_unmapped(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    uid, _ = make_user("project_manager", "own@wfx.example")
    p = create(client, admin, body(c, ps, ls, uid))
    r = client.post(f"{API}/customers/{c['id']}/products/unmap", json={"ids": [ps[0]["id"]]}, headers=admin)
    assert r.status_code == 409 and r.json()["detail"]["blocking_projects"][0]["id"] == p["id"]
    r = client.post(f"{API}/customers/{c['id']}/locations/unmap", json={"ids": [ls[0]["id"]]}, headers=admin)
    assert r.status_code == 409  # locations too, through project_locations
    client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "status": "CLOSED"}, headers=admin)
    assert client.post(f"{API}/customers/{c['id']}/products/unmap", json={"ids": [ps[0]["id"]]}, headers=admin).status_code == 200


def test_customer_user_sees_only_their_own_projects_with_field_rules(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    c2, ps2, ls2 = setup(client, admin, email="c2@x.example")
    uid, _ = make_user("project_manager", "own@wfx.example")
    mine = create(client, admin, body(c, ps, ls, uid, name="Mine"))
    theirs = create(client, admin, body(c2, ps2, ls2, uid, name="Theirs"))
    mk_set(client, admin, "Cust viewer", ["projects.view"])
    r = client.post(f"{API}/users", json={"email": "cu@c1.example", "full_name": "CU", "password": PW, "account_type": "customer", "customer_id": c["id"], "is_customer_admin": True, "role_code": "custom_cust_viewer"}, headers=admin)
    assert r.status_code == 201, r.text
    settle("cu@c1.example")
    hdr = {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": "cu@c1.example", "password": PW}).json()["access_token"]}
    lst = client.get(f"{API}/projects", headers=hdr).json()
    assert [x["name"] for x in lst["items"]] == ["Mine"]
    assert client.get(f"{API}/projects/{theirs['id']}", headers=hdr).status_code == 404
    own = client.get(f"{API}/projects/{mine['id']}", headers=hdr).json()
    assert own["name"] == "Mine" and own["start_date"] and "owner_name" not in own and "grace_days" not in own and "calendar_name" not in own  # internal-only fields are hidden
    assert client.post(f"{API}/projects", json=body(c, ps, ls, uid), headers=hdr).status_code == 403


def test_list_filters_sort_and_pagination(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    c2, ps2, ls2 = setup(client, admin, email="c2@x.example")
    u1, _ = make_user("project_manager", "o1@wfx.example")
    u2, _ = make_user("project_manager", "o2@wfx.example")
    create(client, admin, body(c, ps, ls, u1, name="Alpha", start_date="2026-01-05", go_live_date="2026-06-01", status="ACTIVE"))
    create(client, admin, body(c, ps, ls, u2, name="Bravo", start_date="2026-03-05", go_live_date="2026-09-01", status="DRAFT"))
    create(client, admin, body(c2, ps2, ls2, u1, name="Charlie", start_date="2026-05-05", go_live_date="2026-12-01", status="ON_HOLD"))
    names = lambda q: [x["name"] for x in client.get(f"{API}/projects?{q}", headers=admin).json()["items"]]
    assert names(f"customer_id={c['id']}&sort=name&dir=asc") == ["Alpha", "Bravo"]
    assert names(f"owner_id={u1}&sort=name&dir=asc") == ["Alpha", "Charlie"]
    assert names("status=ON_HOLD") == ["Charlie"]
    assert names("go_live_from=2026-08-01&go_live_to=2026-10-01") == ["Bravo"]
    assert names("start_from=2026-02-01&start_to=2026-04-01") == ["Bravo"]
    assert names("sort=go_live_date&dir=desc") == ["Charlie", "Bravo", "Alpha"]
    assert names("sort=name&dir=asc&size=2&page=2") == ["Charlie"]
    assert names("q=brav") == ["Bravo"]
    row = client.get(f"{API}/projects?sort=name&dir=asc", headers=admin).json()["items"][0]
    assert row["customer_name"] == "Cust One" and row["product_chips"][0]["code"] and "days_to_go_live" in row


# ------------------------------------------------------------------------------------------------ Data Fix report
def test_older_projects_that_break_the_rules_are_flagged_not_changed(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    uid, _ = make_user("project_manager", "own@wfx.example")
    with SessionLocal() as db:
        old = Project(code="OLD-1", name="Old project", customer_id=uuid.UUID(c["id"]), start_date=date(2026, 5, 1), target_go_live=date(2026, 4, 1), status="Planned")
        db.add(old); db.commit(); oid = str(old.id)
    assert client.post(f"{API}/projects/data-fix/rescan", headers=admin).json()["flagged"] == 1
    rep = client.get(f"{API}/projects/data-fix", headers=admin).json()
    assert rep["count"] == 1 and "no owner" in rep["items"][0]["notes"] and "go-live is before start" in rep["items"][0]["notes"]
    with SessionLocal() as db:
        o = db.get(Project, uuid.UUID(oid))
        assert o.manager_id is None and o.status == "Planned" and o.target_go_live == date(2026, 4, 1)  # nothing was guessed or fixed
    fix = client.patch(f"{API}/projects/{oid}", json={"version": 1, "owner_user_id": uid, "go_live_date": "2026-09-01", "status": "DRAFT"}, headers=admin)
    assert fix.status_code == 200 and fix.json()["needs_review"] is False
    assert client.get(f"{API}/projects/data-fix", headers=admin).json()["count"] == 0


# ------------------------------------------------------------------------------------------------ calendars
def mkcal(client, hdr, name="Cal A", **kw):
    r = client.post(f"{API}/calendars", json={"name": name, **kw}, headers=hdr)
    assert r.status_code == 201, r.text
    return r.json()


def test_calendar_crud_clone_default_and_concurrency(client, admin, make_user):
    default = [c for c in client.get(f"{API}/calendars", headers=admin).json()["items"] if c["is_default"]][0]
    assert default["weekly_offs"] == [5, 6] and default["name"] == "Default calendar"
    c = mkcal(client, admin, weekly_offs=[6])
    assert c["weekly_offs"] == [6] and c["is_default"] is False
    assert client.post(f"{API}/calendars", json={"name": "Bad", "weekly_offs": list(range(7))}, headers=admin).status_code == 422
    r = client.patch(f"{API}/calendars/{c['id']}", json={"version": 1, "weekly_offs": [5, 6], "description": "x"}, headers=admin)
    assert r.status_code == 200 and r.json()["version"] == 2
    stale = client.patch(f"{API}/calendars/{c['id']}", json={"version": 1, "name": "Stale"}, headers=admin)
    assert stale.status_code == 409
    assert client.post(f"{API}/calendars", json={"name": "Cal A"}, headers=admin).status_code == 409  # unique name
    assert client.patch(f"{API}/calendars/{default['id']}", json={"version": 1, "status": "INACTIVE"}, headers=admin).status_code == 422
    made = client.patch(f"{API}/calendars/{c['id']}", json={"version": 2, "is_default": True}, headers=admin).json()
    assert made["is_default"] and sum(x["is_default"] for x in client.get(f"{API}/calendars", headers=admin).json()["items"]) == 1
    _, apm = make_user("assistant_pm", "apm@wfx.example")
    assert client.post(f"{API}/calendars", json={"name": "Nope"}, headers=apm).status_code == 403 and client.get(f"{API}/calendars", headers=apm).status_code == 200


def test_holidays_bulk_add_edit_delete_clone_and_preview(client, admin):
    c = mkcal(client, admin)
    h = [{"date": "2026-01-26", "name": "Republic Day"}, {"date": "2026-08-15", "name": "Independence Day"}]
    r = client.post(f"{API}/calendars/{c['id']}/holidays", json={"version": 1, "holidays": h}, headers=admin)
    assert r.status_code == 201 and len(r.json()["holidays"]) == 2 and r.json()["version"] == 2
    dup = client.post(f"{API}/calendars/{c['id']}/holidays", json={"version": 2, "holidays": [h[0]]}, headers=admin)
    assert dup.status_code == 409
    assert client.post(f"{API}/calendars/{c['id']}/holidays", json={"version": 2, "holidays": [{"date": "2026-02-02", "name": "X", "type": "CUSTOMER"}]}, headers=admin).status_code == 422  # needs the customer
    hid = r.json()["holidays"][0]["id"]
    e = client.patch(f"{API}/calendars/{c['id']}/holidays/{hid}", json={"version": 2, "name": "Republic Day (India)"}, headers=admin)
    assert e.status_code == 200 and e.json()["holidays"][0]["name"] == "Republic Day (India)"
    clone = client.post(f"{API}/calendars/{c['id']}/clone", json={"name": "Next year", "year_shift": 1}, headers=admin).json()
    assert [x["date"] for x in clone["holidays"]] == ["2027-01-26", "2027-08-15"] and clone["weekly_offs"] == [5, 6]
    pv = client.get(f"{API}/calendars/{c['id']}/preview", params={"from": "2026-01-23", "to": "2026-01-28"}, headers=admin).json()
    types = {d["date"]: d["type"] for d in pv["days"]}
    assert types == {"2026-01-23": "WORKING", "2026-01-24": "WEEKLY_OFF", "2026-01-25": "WEEKLY_OFF", "2026-01-26": "PUBLIC", "2026-01-27": "WORKING", "2026-01-28": "WORKING"}
    assert pv["working_days"] == 3
    assert client.get(f"{API}/calendars/{c['id']}/preview", params={"from": "2026-01-28", "to": "2026-01-23"}, headers=admin).status_code == 422
    d = client.delete(f"{API}/calendars/{c['id']}/holidays/{hid}", params={"version": 3}, headers=admin)
    assert d.status_code == 200 and len(d.json()["holidays"]) == 1


def test_customer_and_location_holidays_only_apply_to_their_own_projects(client, admin):
    c, ps, ls = setup(client, admin)
    c2, _, _ = setup(client, admin, email="c2@x.example")
    cal = mkcal(client, admin)
    hs = [{"date": "2026-03-03", "name": "Cust day", "type": "CUSTOMER", "customer_id": c["id"]}, {"date": "2026-03-04", "name": "Loc day", "type": "LOCATION", "location_id": ls[0]["id"]}]
    assert client.post(f"{API}/calendars/{cal['id']}/holidays", json={"version": 1, "holidays": hs}, headers=admin).status_code == 201
    base = {"from": "2026-03-02", "to": "2026-03-06"}
    day = lambda params, d: {x["date"]: x["type"] for x in client.get(f"{API}/calendars/{cal['id']}/preview", params={**base, **params}, headers=admin).json()["days"]}[d]
    assert day({}, "2026-03-03") == "WORKING"
    assert day({"customer_id": c["id"]}, "2026-03-03") == "CUSTOMER" and day({"customer_id": c2["id"]}, "2026-03-03") == "WORKING"
    assert day({"location_id": ls[0]["id"]}, "2026-03-04") == "LOCATION" and day({"location_id": ls[1]["id"]}, "2026-03-04") == "WORKING"


def test_csv_import_previews_then_saves(client, admin):
    c, ps, ls = setup(client, admin)
    cal = mkcal(client, admin)
    csv_text = "date,name,type,customer_code,location_code\n2026-01-01,New Year,PUBLIC,,\n2026-02-02,Cust day,CUSTOMER," + c["code"] + ",\nnot-a-date,Bad,PUBLIC,,\n2026-01-01,New Year again,PUBLIC,,\n"
    dry = client.post(f"{API}/calendars/{cal['id']}/holidays/import-csv", json={"version": 1, "csv": csv_text, "dry_run": True}, headers=admin).json()
    assert dry["summary"] == {"ok": 2, "duplicate": 1, "error": 1} and [r["status"] for r in dry["rows"]] == ["ok", "ok", "error", "duplicate"]
    assert client.get(f"{API}/calendars/{cal['id']}", headers=admin).json()["holiday_count"] == 0  # a preview saves nothing
    assert client.post(f"{API}/calendars/{cal['id']}/holidays/import-csv", json={"version": 1, "csv": csv_text, "dry_run": False}, headers=admin).status_code == 422  # errors block the import
    good = "date,name\n2026-01-01,New Year\n2026-05-01,Labour Day\n"
    done = client.post(f"{API}/calendars/{cal['id']}/holidays/import-csv", json={"version": 1, "csv": good, "dry_run": False}, headers=admin).json()
    assert done["summary"]["ok"] == 2 and done["calendar"]["holiday_count"] == 2
    assert client.post(f"{API}/calendars/{cal['id']}/holidays/import-csv", json={"version": 2, "csv": "name\nx\n", "dry_run": True}, headers=admin).status_code == 422  # no date column


def test_a_calendar_used_by_an_open_project_cannot_be_deactivated(client, admin, make_user):
    c, ps, ls = setup(client, admin)
    uid, _ = make_user("project_manager", "own@wfx.example")
    cal = mkcal(client, admin)
    p = create(client, admin, body(c, ps, ls, uid, calendar_id=cal["id"]))
    assert p["calendar_id"] == cal["id"]
    r = client.patch(f"{API}/calendars/{cal['id']}", json={"version": 1, "status": "INACTIVE"}, headers=admin)
    assert r.status_code == 409 and r.json()["detail"]["blocking_projects"][0]["id"] == p["id"]
    client.patch(f"{API}/projects/{p['id']}", json={"version": 1, "status": "CLOSED"}, headers=admin)
    assert client.patch(f"{API}/calendars/{cal['id']}", json={"version": 1, "status": "INACTIVE"}, headers=admin).status_code == 200
    assert client.post(f"{API}/projects", json=body(c, ps, ls, uid, calendar_id=cal["id"]), headers=admin).status_code == 422  # an inactive calendar cannot be picked
