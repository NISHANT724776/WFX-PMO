"""Phase 5: per-person access rules, bulk apply, compare, Access Preview, field and record enforcement."""
import uuid

from sqlalchemy import func, select

from app.db.session import SessionLocal
from app.models import AuditLog, AuthSession, User
from tests.test_access import API, grant, mk_customer, mk_project, mk_set, mk_user

READER = ["projects.view", "plan.view", "pending.view", "raci.view", "comments.view", "uat.view", "dashboards.view"]


def rule(kind, key, effect="allow", scope="global", scope_id=None, value="", reason=None):
    return {"op": "set", "rule": {"scope_type": scope, "scope_id": scope_id, "kind": kind, "key": key, "effect": effect, "value": value, "reason": reason}}


def apply(client, admin, uid, ops, version, **kw):
    return client.post(f"{API}/access/users/{uid}/apply", json={"expected_version": version, "changes": ops, **kw}, headers=admin)


def detail(client, admin, uid):
    return client.get(f"{API}/access/users/{uid}", headers=admin).json()


def setup(client, admin, cells=READER + ["plan.edit", "projects.edit"], email="p@wfx.example", code="PA"):
    c = mk_customer(client, admin, code)
    p = mk_project(client, admin, c, code + "1")
    mk_set(client, admin, "Tester " + code, cells)
    uid, hdr = mk_user(client, admin, email, "custom_tester_" + code.lower())
    grant(client, admin, uid, [p["id"]])
    return c, p, uid, hdr


def wi(client, admin, p, title="Task A", **kw):
    r = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": title, **kw}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------------------------------------------------------------------------ apply: atomic and concurrent
def test_bulk_apply_is_atomic_one_bad_change_writes_nothing(client, admin):
    _, p, uid, _ = setup(client, admin)
    v = detail(client, admin, uid)["version"]
    r = apply(client, admin, uid, [rule("action", "plan.edit", "deny"), rule("action", "nope.nothing")], v)
    assert r.status_code == 422
    d = detail(client, admin, uid)
    assert d["rules"] == [] and d["version"] == v


def test_apply_returns_new_effective_map_bumps_version_and_is_audited(client, admin):
    _, p, uid, _ = setup(client, admin)
    d0 = detail(client, admin, uid)
    r = apply(client, admin, uid, [rule("action", "plan.edit", "deny", reason="read only for now")], d0["version"], reason="audit test")
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["version"] == d0["version"] + 1 and "plan.edit" not in out["effective"]["cells"]
    assert out["delta"]["lost"] == ["plan.edit"]
    with SessionLocal() as db:
        row = db.scalars(select(AuditLog).where(AuditLog.action == "access.apply")).first()
        assert row is not None and row.after["reason"] == "audit test"


def test_stale_version_gets_409_and_nothing_changes(client, admin):
    _, p, uid, _ = setup(client, admin)
    v = detail(client, admin, uid)["version"]
    assert apply(client, admin, uid, [rule("action", "plan.edit", "deny")], v).status_code == 200
    r = apply(client, admin, uid, [rule("action", "plan.edit", "allow")], v)  # the second editor still holds the old version
    assert r.status_code == 409 and r.json()["detail"]["code"] == "version_conflict"
    assert [x["effect"] for x in detail(client, admin, uid)["rules"]] == ["deny"]


# ------------------------------------------------------------------------------------------------ rules change real requests
def test_deny_beats_template_and_scoped_allow_works_only_there(client, admin):
    c, p, uid, hdr = setup(client, admin, cells=READER + ["projects.edit"])  # no plan.edit in the template
    p2 = mk_project(client, admin, c, "PA2")
    grant(client, admin, uid, [p["id"], p2["id"]])
    w1, w2 = wi(client, admin, p), wi(client, admin, p2)
    path = lambda proj, w: f"{API}/projects/{proj['id']}/work-items/{w['id']}"
    assert client.patch(path(p, w1), json={"remarks": "x"}, headers=hdr).status_code == 403
    v = detail(client, admin, uid)["version"]
    assert apply(client, admin, uid, [rule("action", "plan.edit", "allow", "project", p["id"])], v).status_code == 200
    assert client.patch(path(p, w1), json={"remarks": "x"}, headers=hdr).status_code == 200
    assert client.patch(path(p2, w2), json={"remarks": "x"}, headers=hdr).status_code == 403  # the allow is for project 1 only
    v = detail(client, admin, uid)["version"]
    assert apply(client, admin, uid, [rule("action", "plan.edit", "deny", "project", p["id"])], v).status_code == 200
    assert client.patch(path(p, w1), json={"remarks": "x"}, headers=hdr).status_code == 403  # deny replaces the allow on that scope


def test_global_deny_removes_the_old_style_permission_too(client, admin):
    _, p, uid, hdr = setup(client, admin, cells=READER + ["plan.edit", "plan.create", "projects.edit"])
    base = f"{API}/projects/{p['id']}/work-items"
    assert client.post(base, json={"title": "t"}, headers=hdr).status_code == 201
    v = detail(client, admin, uid)["version"]
    apply(client, admin, uid, [rule("module", "plan", "deny")], v)
    assert client.get(base, headers=hdr).status_code == 403
    assert client.post(base, json={"title": "t"}, headers=hdr).status_code == 403


def test_revoke_one_rule_takes_effect_at_once(client, admin):
    _, p, uid, hdr = setup(client, admin)
    base = f"{API}/projects/{p['id']}/work-items"
    apply(client, admin, uid, [rule("module", "plan", "deny")], detail(client, admin, uid)["version"])
    assert client.get(base, headers=hdr).status_code == 403
    rid = detail(client, admin, uid)["rules"][0]["id"]
    assert client.delete(f"{API}/access/users/{uid}/rules/{rid}", headers=admin).status_code == 200
    assert client.get(base, headers=hdr).status_code == 200


def test_revoke_all_needs_the_typed_email_and_clears_everything(client, admin):
    _, p, uid, hdr = setup(client, admin)
    apply(client, admin, uid, [rule("module", "plan", "deny")], detail(client, admin, uid)["version"])
    v = detail(client, admin, uid)["version"]
    assert client.post(f"{API}/access/users/{uid}/revoke-all", json={"expected_version": v, "confirm_email": "wrong"}, headers=admin).status_code == 422
    r = client.post(f"{API}/access/users/{uid}/revoke-all", json={"expected_version": v, "confirm_email": "P@WFX.example"}, headers=admin)
    assert r.status_code == 200
    d = r.json()
    assert d["rules"] == [] and d["grants"]["projects"] == []
    assert client.get(f"{API}/projects/{p['id']}/work-items", headers=hdr).status_code == 404  # the project grant is gone too


# ------------------------------------------------------------------------------------------------ fields and records
def test_hidden_and_read_only_fields_are_enforced(client, admin):
    _, p, uid, hdr = setup(client, admin)
    w = wi(client, admin, p, remarks="internal note")
    base = f"{API}/projects/{p['id']}/work-items"
    assert client.get(base, headers=hdr).json()["items"][0]["remarks"] == "internal note"
    v = detail(client, admin, uid)["version"]
    ops = [rule("field", "work_item.remarks", "allow", value="hidden"), rule("field", "work_item.owner_name", "allow", value="read")]
    assert apply(client, admin, uid, ops, v).status_code == 200
    assert "remarks" not in client.get(base, headers=hdr).json()["items"][0]
    assert "remarks" not in client.get(f"{base}/{w['id']}", headers=hdr).json()
    assert client.patch(f"{base}/{w['id']}", json={"owner_name": "Z"}, headers=hdr).status_code == 403
    assert client.patch(f"{base}/{w['id']}", json={"title": "New title"}, headers=hdr).status_code == 200
    assert client.patch(f"{base}/{w['id']}", json={"remarks": "x"}, headers=hdr).status_code == 403


def test_customer_user_never_sees_internal_only_fields_by_default(client, admin):
    c = mk_customer(client, admin, "CU"); p = mk_project(client, admin, c, "CU1")
    mk_set(client, admin, "Cust reader", ["projects.view", "plan.view"])
    r = client.post(f"{API}/users", json={"email": "c@cu.example", "full_name": "C", "password": "Some-Long-Password-1", "account_type": "customer",
                                          "customer_id": c["id"], "role_code": "custom_cust_reader"}, headers=admin)
    assert r.status_code == 201, r.text
    from tests.conftest import settle
    settle("c@cu.example")
    tok = client.post(f"{API}/auth/login", json={"email": "c@cu.example", "password": "Some-Long-Password-1"}).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}
    grant(client, admin, r.json()["id"], [p["id"]])
    wi(client, admin, p, remarks="internal", owner_name="Sam")
    resp = client.get(f"{API}/projects/{p['id']}/work-items", headers=hdr)
    assert resp.status_code == 200, resp.text
    row = resp.json()["items"][0]
    assert "remarks" not in row and row["owner_name"] == "Sam"
    # an Admin can reveal a field for this person, but cannot give a customer user global access
    uid = r.json()["id"]
    v = detail(client, admin, uid)["version"]
    assert apply(client, admin, uid, [rule("action", "plan.edit", "allow")], v).status_code == 422


def test_record_deny_hides_the_record_and_blocks_edits(client, admin):
    _, p, uid, hdr = setup(client, admin)
    a, b = wi(client, admin, p, "Visible"), wi(client, admin, p, "Secret")
    base = f"{API}/projects/{p['id']}/work-items"
    v = detail(client, admin, uid)["version"]
    ops = [rule("record", f"work_item:{b['id']}", "deny", value="view"), rule("record", f"work_item:{a['id']}", "deny", value="edit")]
    assert apply(client, admin, uid, ops, v).status_code == 200
    titles = [i["title"] for i in client.get(base, headers=hdr).json()["items"]]
    assert titles == ["Visible"]
    assert client.get(f"{base}/{b['id']}", headers=hdr).status_code == 404
    assert client.patch(f"{base}/{a['id']}", json={"title": "x"}, headers=hdr).status_code == 403
    assert client.get(f"{base}/{a['id']}", headers=hdr).status_code == 200
    found = client.get(f"{API}/access/records/search", params={"entity": "work_item", "q": "Secret"}, headers=admin).json()
    assert found and found[0]["key"] == f"work_item:{b['id']}"


# ------------------------------------------------------------------------------------------------ dangerous changes
def test_dangerous_changes_need_confirmation(client, admin):
    _, p, uid, _ = setup(client, admin)
    v = detail(client, admin, uid)["version"]
    r = apply(client, admin, uid, [rule("action", "plan.delete", "allow")], v)
    assert r.status_code == 422 and r.json()["detail"]["code"] == "confirm_required"
    assert r.json()["detail"]["warnings"][0]["code"] == "grant_all_projects"
    assert detail(client, admin, uid)["rules"] == []
    dry = apply(client, admin, uid, [rule("action", "plan.delete", "allow")], v, dry_run=True)
    assert dry.status_code == 200 and dry.json()["warnings"] and detail(client, admin, uid)["rules"] == []
    assert apply(client, admin, uid, [rule("action", "plan.delete", "allow")], v, confirm_dangerous=True).status_code == 200
    # a project-scoped grant of the same thing is not dangerous
    v = detail(client, admin, uid)["version"]
    assert apply(client, admin, uid, [rule("action", "plan.export", "allow", "project", p["id"])], v).status_code == 200


def test_promoting_to_a_global_template_warns_and_a_template_can_be_previewed_first(client, admin):
    _, p, uid, _ = setup(client, admin)
    mk_set(client, admin, "Everything global", READER, is_global_scope=True)
    tid = [s["id"] for s in client.get(f"{API}/access/sets", headers=admin).json() if s["name"] == "Everything global"][0]
    v = detail(client, admin, uid)["version"]
    dry = client.post(f"{API}/access/users/{uid}/apply-template", json={"template_id": tid, "expected_version": v, "dry_run": True}, headers=admin).json()
    assert dry["warnings"][0]["code"] == "promote_global" and "plan.edit" in dry["delta"]["lost"]
    assert detail(client, admin, uid)["template"]["name"].startswith("Tester")  # dry run changed nothing
    r = client.post(f"{API}/access/users/{uid}/apply-template", json={"template_id": tid, "expected_version": v}, headers=admin)
    assert r.status_code == 422
    r = client.post(f"{API}/access/users/{uid}/apply-template", json={"template_id": tid, "expected_version": v, "confirm_dangerous": True}, headers=admin)
    assert r.status_code == 200 and r.json()["template"]["name"] == "Everything global"


# ------------------------------------------------------------------------------------------------ compare
def test_compare_lists_exactly_the_differences(client, admin):
    c, p, a, _ = setup(client, admin, email="a@wfx.example", code="CA")
    mk_set(client, admin, "Tester CB", READER)
    b, _ = mk_user(client, admin, "b@wfx.example", "custom_tester_cb")
    out = client.get(f"{API}/access/compare", params={"a": a, "b": b}, headers=admin).json()
    assert sorted(out["differences"]["cells"]) == ["plan.edit", "projects.edit"]
    row = [r for r in out["cells"] if r["cell"] == "plan.edit"][0]
    assert row["a"] is True and row["b"] is False and row["differs"]
    apply(client, admin, b, [rule("action", "plan.edit", "allow", "project", p["id"])], detail(client, admin, b)["version"])
    out2 = client.get(f"{API}/access/compare", params={"a": a, "b": b}, headers=admin).json()
    assert sorted(out2["differences"]["cells"]) == ["plan.edit", "projects.edit"] and len(out2["differences"]["rules"]) == 1  # global cells still differ; the scoped rule shows too


# ------------------------------------------------------------------------------------------------ preview
PROBES = [("work-items", "plan.view"), ("pending-items", "pending.view"), ("raci", "raci.view"), ("comments", "comments.view"),
          ("records/uat-defects", "uat.view"), ("detailed", "dashboards.view")]


def probe(client, hdr, p):
    out = {}
    for path, cell in PROBES:
        r = client.get(f"{API}/projects/{p['id']}/{path}", headers=hdr)
        out[cell] = r.status_code != 403
    return out


def test_preview_matches_what_the_real_engine_allows(client, admin):
    _, p, uid, hdr = setup(client, admin)
    ops = [rule("module", "pending", "deny"), rule("action", "raci.view", "deny"), rule("action", "uat.view", "deny", "project", p["id"])]
    apply(client, admin, uid, ops, detail(client, admin, uid)["version"])
    pv = client.post(f"{API}/access/preview", json={"user_id": uid, "project_id": p["id"]}, headers=admin).json()
    real = probe(client, hdr, p)
    assert real == {cell: cell in pv["cells"] for _, cell in PROBES}
    assert real["pending.view"] is False and real["plan.view"] is True


def test_preview_with_pending_changes_equals_the_result_after_saving(client, admin):
    _, p, uid, hdr = setup(client, admin)
    pend = [{"op": "set", "rule": {"scope_type": "global", "kind": "module", "key": "comments", "effect": "deny"}},
            {"op": "set", "rule": {"scope_type": "global", "kind": "action", "key": "plan.view", "effect": "deny"}}]
    pv = client.post(f"{API}/access/preview", json={"user_id": uid, "pending": pend, "project_id": p["id"]}, headers=admin).json()
    assert pv["with_pending"] and "plan.view" not in pv["cells"]
    assert detail(client, admin, uid)["rules"] == []  # nothing was stored by previewing
    apply(client, admin, uid, [rule("module", "comments", "deny"), rule("action", "plan.view", "deny")], detail(client, admin, uid)["version"])
    assert probe(client, hdr, p) == {cell: cell in pv["cells"] for _, cell in PROBES}


def test_preview_is_admin_only_and_creates_no_session_and_no_changes(client, admin):
    _, p, uid, _ = setup(client, admin)
    with SessionLocal() as db:
        sessions_before = db.scalar(select(func.count()).select_from(AuthSession))
        version_before = db.get(User, uuid.UUID(uid)).access_version
    r = client.post(f"{API}/access/preview", json={"user_id": uid}, headers=admin)
    assert r.status_code == 200 and r.json()["read_only"] is True
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(AuthSession)) == sessions_before
        assert db.get(User, uuid.UUID(uid)).access_version == version_before
        assert db.scalars(select(AuditLog).where(AuditLog.action == "access.preview")).first() is not None  # but it is audited
    other, ohdr = mk_user(client, admin, "other@wfx.example", "custom_tester_pa")
    assert client.post(f"{API}/access/preview", json={"user_id": uid}, headers=ohdr).status_code == 403


# ------------------------------------------------------------------------------------------------ who may use it
def test_only_admins_or_user_managers_can_use_the_access_endpoints_and_nobody_grants_beyond_their_own(client, admin):
    _, p, uid, hdr = setup(client, admin)
    assert client.get(f"{API}/access/users/{uid}", headers=hdr).status_code == 403
    mk_set(client, admin, "Access manager", ["users.view", "users.manage", "plan.view"])
    mid, mhdr = mk_user(client, admin, "mgr@wfx.example", "custom_access_manager")
    assert client.get(f"{API}/access/users/{uid}", headers=mhdr).status_code == 200
    v = detail(client, admin, uid)["version"]
    r = apply(client, mhdr, uid, [rule("action", "plan.edit", "allow", "project", p["id"])], v)  # the manager does not hold plan.edit
    assert r.status_code == 403
    assert client.get(f"{API}/access/users/{admin_id(client, admin)}", headers=mhdr).status_code == 403  # nor can they touch an Admin


def admin_id(client, admin):
    return client.get(f"{API}/auth/me", headers=admin).json()["id"]


def test_rules_do_not_apply_to_admin_accounts(client, admin):
    aid = admin_id(client, admin)
    d = detail(client, admin, aid)
    assert d["editable"] is False
    r = apply(client, admin, aid, [rule("module", "plan", "deny")], d["version"])
    assert r.status_code == 422
    assert client.get(f"{API}/projects", headers=admin).status_code == 200


def test_set_users_tree_lists_holders_with_their_override_counts(client, admin):
    qa = next(s for s in client.get(f"{API}/access/sets", headers=admin).json() if s["code"] == "qa")
    a, _ = mk_user(client, admin, "qa.one@x.example", "qa")
    b, _ = mk_user(client, admin, "qa.two@x.example", "qa")
    kids = {k["id"]: k for k in client.get(f"{API}/access/sets/{qa['id']}/users", headers=admin).json()}
    assert {a, b} <= set(kids) and kids[a]["overrides"] == 0
    d0 = detail(client, admin, a)
    held = d0["template"]["cells"][0]
    r = apply(client, admin, a, [rule("action", held, "deny")], d0["version"])
    assert r.status_code == 200, r.text and held not in r.json()["effective"]["cells"]
    kids = {k["id"]: k for k in client.get(f"{API}/access/sets/{qa['id']}/users", headers=admin).json()}
    assert kids[a]["overrides"] == 1 and kids[b]["overrides"] == 0  # the exception is personal: the other QA user is untouched
    assert held in detail(client, admin, b)["effective"]["cells"]
    assert client.get(f"{API}/access/sets/{uuid.uuid4()}/users", headers=admin).status_code == 404


def test_access_tree_groups_people_under_their_set(client, admin):
    a, _ = mk_user(client, admin, "tree.qa@x.example", "qa")
    tree = client.get(f"{API}/access/tree", headers=admin).json()
    qa = next(s for s in tree if s["code"] == "qa")
    assert any(u["id"] == a for u in qa["users"]) and qa["user_count"] == len(qa["users"]) and "cells" in qa
    assert all(u["id"] != a for s in tree if s["code"] != "qa" for u in s["users"])  # each person sits under exactly one set
