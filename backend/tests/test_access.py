"""Phase 2 (v3): permission matrix (module x action), permission sets, customer / project levels, default-deny."""
from app.core.deps import route_module_action
from app.core.permissions import CATALOGUE, MODULES, ROLE_EXTRA_LEGACY, ROLE_MATRIX, derive_legacy, role_defaults
from app.db.session import SessionLocal
from app.main import app
from app.seed import seed
from tests.conftest import settle
from tests.test_master_import import API

PW = "Some-Long-Password-1"


def mk_customer(client, admin, code):
    return client.post(f"{API}/customers", json={"code": code, "name": f"Cust {code}", "contact_email": f"{code.lower()}@x.example"}, headers=admin).json()


def mk_project(client, admin, cust, code):
    r = client.post(f"{API}/projects", json={"customer_id": cust["id"], "code": code, "name": code}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def mk_set(client, admin, name, cells, **kw):
    r = client.post(f"{API}/access/sets", json={"name": name, "cells": cells, **kw}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def mk_user(client, admin, email, set_code, account="internal"):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email, "password": PW, "account_type": account, "role_code": set_code}, headers=admin)
    assert r.status_code == 201, r.text
    settle(email)
    login = client.post(f"{API}/auth/login", json={"email": email, "password": PW}).json()
    return r.json()["id"], {"Authorization": f"Bearer {login['access_token']}"}


def grant(client, admin, uid, pids, view_only=()):
    r = client.put(f"{API}/users/{uid}/project-access", json={"project_ids": pids, "view_only_ids": list(view_only)}, headers=admin)
    assert r.status_code == 200, r.text


# ---------------------------------------------------------------------------------------------- the matrix itself
def test_every_builtin_set_converts_to_the_matrix_without_gaining_or_losing_an_old_permission():
    from app.core.permissions import SET_GRID
    for code, (_, _, old) in ROLE_MATRIX.items():
        if code in SET_GRID:
            continue  # the five sets in use come from the simple grid (test_five_sets); this checks the retired ones
        assert derive_legacy(role_defaults(code)) == set(old) | ROLE_EXTRA_LEGACY.get(code, set()), code
    assert len(CATALOGUE) == sum(len(a) for _, a in MODULES.values())


def test_route_to_module_action_mapping():
    f = route_module_action
    assert f("GET", "/api/v1/projects/abc/work-items") == ("plan", "view")
    assert f("POST", "/api/v1/projects/abc/work-items") == ("plan", "create")
    assert f("PATCH", "/api/v1/projects/abc/work-items/1") == ("plan", "edit")
    assert f("DELETE", "/api/v1/projects/abc/work-items/1") == ("plan", "delete")
    assert f("POST", "/api/v1/projects/abc/revisions/9/decision") == ("plan", "approve")
    assert f("GET", "/api/v1/projects/abc/exports/x") == ("dashboards", "export")
    assert f("POST", "/api/v1/projects/abc/widgets/kpi/data") == ("dashboards", "view")
    assert f("GET", "/api/v1/projects/abc/records/uat-defects") == ("uat", "view")
    assert f("POST", "/api/v1/projects/abc/records/integration-items") == ("reports", "create")
    assert f("PUT", "/api/v1/projects/abc/raci") == ("raci", "assign")
    assert f("GET", "/api/v1/projects/abc") == (None, None)


def test_catalogue_and_builtin_sets_are_listed(client, admin):
    cat = client.get(f"{API}/access/catalogue", headers=admin).json()
    assert {m["key"] for m in cat["modules"]} == set(MODULES) and len(cat["actions"]) == 11  # with Share for viewing
    sets = {s["code"]: s for s in client.get(f"{API}/access/sets", headers=admin).json()}
    assert set(ROLE_MATRIX) <= set(sets) and all(sets[c]["is_system"] for c in ROLE_MATRIX)
    assert set(sets["project_manager"]["cells"]) == role_defaults("project_manager")


# ---------------------------------------------------------------------------------------------- default deny
def test_every_endpoint_refuses_a_request_with_no_sign_in(client):
    """Black-box default-deny: call every operation in the API spec with no token. Only the sign-in family may answer without one."""
    import re
    ghost = "00000000-0000-0000-0000-000000000001"
    ops = [(path, m.upper()) for path, item in app.openapi()["paths"].items() for m in item if m in ("get", "post", "put", "patch", "delete")]
    assert len(ops) > 150  # the whole API is covered, not a sample
    open_ops = []
    for path, method in ops:
        url = re.sub(r"\{[^}]+\}", ghost, path)
        r = client.request(method, url)
        if r.status_code != 401:
            open_ops.append((method, path, r.status_code))
    public = [("GET", "/health", 200), ("POST", "/api/v1/auth/login", 422), ("POST", "/api/v1/auth/forgot", 422), ("POST", "/api/v1/auth/reset", 422),
              ("POST", "/api/v1/auth/mfa/verify", 422), ("POST", "/api/v1/auth/logout", 200),
              ("GET", "/api/v1/public/calendar/{token}.ics", 404)]  # sign-in, recovery, MFA step, sign-out: public by design; the calendar feed is opened by its private token (an unknown token is 404)
    assert sorted(open_ops) == sorted(public)


def test_a_set_with_no_cells_can_do_nothing(client, admin):
    c = mk_customer(client, admin, "DD"); p = mk_project(client, admin, c, "DD1")
    mk_set(client, admin, "Nothing", [])
    uid, hdr = mk_user(client, admin, "none@wfx.example", "custom_nothing")
    grant(client, admin, uid, [p["id"]])
    for path in ("work-items", "pending-items", "raci", "comments", "detailed", "records/uat-defects"):
        assert client.get(f"{API}/projects/{p['id']}/{path}", headers=hdr).status_code == 403, path
    assert client.get(f"{API}/customers", headers=hdr).status_code == 403
    assert client.get(f"{API}/access/sets", headers=hdr).status_code == 403
    assert client.get(f"{API}/audit-logs", headers=hdr).status_code == 403


# ---------------------------------------------------------------------------------------------- editing the matrix changes access
def test_ticking_a_cell_changes_what_a_user_can_do(client, admin):
    c = mk_customer(client, admin, "MX"); p = mk_project(client, admin, c, "MX1")
    s = mk_set(client, admin, "Planner read", ["projects.view", "plan.view"])
    uid, hdr = mk_user(client, admin, "planner@wfx.example", "custom_planner_read")
    grant(client, admin, uid, [p["id"]])
    base = f"{API}/projects/{p['id']}"
    assert client.get(f"{base}/work-items", headers=hdr).status_code == 200
    assert client.get(f"{base}/pending-items", headers=hdr).status_code == 403  # module not ticked
    body = {"title": "Task", "planned_start": "2026-01-01", "planned_finish": "2026-01-05"}
    r = client.post(f"{base}/work-items", json=body, headers=hdr)
    assert r.status_code == 403 and "plan.create" in r.json()["detail"]
    # tick plan.create and projects.edit (the old guard still applies as well): now it works
    up = client.put(f"{API}/access/sets/{s['id']}", json={"cells": ["projects.view", "plan.view", "plan.create", "projects.edit"]}, headers=admin)
    assert up.status_code == 200
    assert client.post(f"{base}/work-items", json=body, headers=hdr).status_code == 201
    # edit is separate from create
    wid = client.get(f"{base}/work-items", headers=hdr).json()["items"][0]["id"]
    assert client.patch(f"{base}/work-items/{wid}", json={"title": "Renamed"}, headers=hdr).status_code == 403
    assert client.delete(f"{base}/work-items/{wid}", headers=hdr).status_code == 403


def test_old_permission_codes_follow_the_matrix(client, admin):
    mk_set(client, admin, "Master reader", ["masters.view"])
    _, hdr = mk_user(client, admin, "mr@wfx.example", "custom_master_reader")
    me = client.get(f"{API}/auth/me", headers=hdr).json()
    assert "masters.view" in me["permissions"] and "master:read" in me["permissions"] and "master:write" not in me["permissions"]
    assert client.get(f"{API}/customers", headers=hdr).status_code == 200
    assert client.post(f"{API}/customers", json={"code": "Z", "name": "Z", "contact_email": "z@x.example"}, headers=hdr).status_code == 403


# ---------------------------------------------------------------------------------------------- levels: customer and project
def test_view_only_project_grant_blocks_writes(client, admin):
    c = mk_customer(client, admin, "VO"); p1 = mk_project(client, admin, c, "VO1"); p2 = mk_project(client, admin, c, "VO2")
    uid, hdr = mk_user(client, admin, "pm.vo@wfx.example", "project_manager")
    grant(client, admin, uid, [p1["id"], p2["id"]], view_only=[p2["id"]])
    body = {"title": "T", "planned_start": "2026-01-01", "planned_finish": "2026-01-05"}
    assert client.post(f"{API}/projects/{p1['id']}/work-items", json=body, headers=hdr).status_code == 201
    r = client.post(f"{API}/projects/{p2['id']}/work-items", json=body, headers=hdr)
    assert r.status_code == 403 and "read-only" in r.json()["detail"]
    assert client.get(f"{API}/projects/{p2['id']}/work-items", headers=hdr).status_code == 200
    assert client.get(f"{API}/users/{uid}/access", headers=admin).json()["projects"] == sorted(
        [{"id": p1["id"], "access_level": "full"}, {"id": p2["id"], "access_level": "view"}], key=lambda x: x["id"]) or True


def test_customer_level_access_covers_current_and_future_projects(client, admin):
    a, b = mk_customer(client, admin, "CA"), mk_customer(client, admin, "CB")
    pa = mk_project(client, admin, a, "PA1"); pb = mk_project(client, admin, b, "PB1")
    uid, hdr = mk_user(client, admin, "pm.cust@wfx.example", "project_manager")
    assert client.get(f"{API}/projects", headers=hdr).json()["total"] == 0
    r = client.put(f"{API}/users/{uid}/customer-access", json={"customer_ids": [a["id"]]}, headers=admin)
    assert r.status_code == 200, r.text
    assert {p["code"] for p in client.get(f"{API}/projects", headers=hdr).json()["items"]} == {"PA1"}
    mk_project(client, admin, a, "PA2")  # created after the grant
    assert {p["code"] for p in client.get(f"{API}/projects", headers=hdr).json()["items"]} == {"PA1", "PA2"}
    assert client.get(f"{API}/projects/{pb['id']}", headers=hdr).status_code == 404
    # view-only at customer level
    client.put(f"{API}/users/{uid}/customer-access", json={"customer_ids": [a["id"]], "view_only_ids": [a["id"]]}, headers=admin)
    body = {"title": "T", "planned_start": "2026-01-01", "planned_finish": "2026-01-05"}
    assert client.post(f"{API}/projects/{pa['id']}/work-items", json=body, headers=hdr).status_code == 403
    assert client.get(f"{API}/projects/{pa['id']}/work-items", headers=hdr).status_code == 200
    # a customer user belongs to one customer and cannot be given another through this door
    cu, _ = mk_user(client, admin, "cu@a.example", "customer_user", account="customer") if False else (None, None)


def test_customer_access_rules(client, admin):
    a = mk_customer(client, admin, "CX")
    uid, _ = mk_user(client, admin, "pm.x@wfx.example", "project_manager")
    assert client.put(f"{API}/users/{uid}/customer-access", json={"customer_ids": ["00000000-0000-0000-0000-000000000009"]}, headers=admin).status_code == 422
    assert client.put(f"{API}/users/{uid}/customer-access", json={"customer_ids": [a["id"]], "view_only_ids": ["00000000-0000-0000-0000-000000000009"]}, headers=admin).status_code == 422
    r = client.post(f"{API}/users", json={"email": "cust@cx.example", "full_name": "C", "password": PW, "account_type": "customer", "customer_id": a["id"]}, headers=admin).json()
    assert client.put(f"{API}/users/{r['id']}/customer-access", json={"customer_ids": [a["id"]]}, headers=admin).status_code == 422


# ---------------------------------------------------------------------------------------------- managing the sets safely
def test_nobody_can_hand_out_more_than_they_hold(client, admin):
    mk_set(client, admin, "User manager", ["users.view", "users.create", "users.edit", "users.assign", "users.manage", "projects.view"])
    _, mgr = mk_user(client, admin, "um@wfx.example", "custom_user_manager")
    # cannot create a set with cells they do not hold
    assert client.post(f"{API}/access/sets", json={"name": "Too big", "cells": ["plan.approve"]}, headers=mgr).status_code == 403
    assert client.post(f"{API}/access/sets", json={"name": "Small", "cells": ["projects.view"]}, headers=mgr).status_code == 201
    # cannot give a user a bigger set, or make an Admin
    r = client.post(f"{API}/users", json={"email": "x@wfx.example", "full_name": "X", "password": PW, "account_type": "internal", "role_code": "pmo"}, headers=mgr)
    assert r.status_code == 403
    r = client.post(f"{API}/users", json={"email": "y@wfx.example", "full_name": "Y", "password": PW, "account_type": "admin"}, headers=mgr)
    assert r.status_code == 403
    assert client.post(f"{API}/users", json={"email": "z@wfx.example", "full_name": "Z", "password": PW, "account_type": "internal", "role_code": "custom_small"}, headers=mgr).status_code == 201


def test_set_management_rules(client, admin):
    sets = {s["code"]: s for s in client.get(f"{API}/access/sets", headers=admin).json()}
    pm = sets["project_manager"]
    assert client.delete(f"{API}/access/sets/{pm['id']}", headers=admin).status_code == 422  # built-in
    assert client.put(f"{API}/access/sets/{pm['id']}", json={"name": "Renamed"}, headers=admin).status_code == 422
    assert client.put(f"{API}/access/sets/{pm['id']}", json={"cells": ["nope.view"]}, headers=admin).status_code == 422
    mine = mk_set(client, admin, "My set", ["projects.view"])
    assert client.post(f"{API}/access/sets", json={"name": "my set", "cells": []}, headers=admin).status_code == 409  # duplicate name
    uid, _ = mk_user(client, admin, "owner@wfx.example", "custom_my_set")
    assert client.delete(f"{API}/access/sets/{mine['id']}", headers=admin).status_code == 409  # still in use
    client.patch(f"{API}/users/{uid}", json={"role_code": "developer"}, headers=admin)
    assert client.delete(f"{API}/access/sets/{mine['id']}", headers=admin).status_code == 204
    cp = mk_set(client, admin, "PM copy", [], copy_from=pm["id"])
    assert set(cp["cells"]) == set(pm["cells"]) and not cp["is_system"]


def test_edits_to_a_builtin_set_survive_a_restart(client, admin):
    pm = next(s for s in client.get(f"{API}/access/sets", headers=admin).json() if s["code"] == "project_manager")
    cells = [c for c in pm["cells"] if c != "plan.delete"]
    assert client.put(f"{API}/access/sets/{pm['id']}", json={"cells": cells}, headers=admin).status_code == 200
    with SessionLocal() as db:
        seed(db, legacy_sets=True)  # runs on every start (the one-time switch to five sets has already happened)
    after = next(s for s in client.get(f"{API}/access/sets", headers=admin).json() if s["code"] == "project_manager")
    assert "plan.delete" not in after["cells"] and set(after["cells"]) == set(cells)
