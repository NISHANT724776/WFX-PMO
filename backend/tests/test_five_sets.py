"""Five permission sets, full access by designation, and product-wise access (change only your own products' tasks)."""
import uuid

from app.core.permissions import AREAS, CATALOGUE, SET_GRID, role_defaults, set_for_designation
from app.db.session import SessionLocal
from app.models import WorkItem
from app.models.master import Product
from tests.conftest import settle
from tests.test_access import API, mk_customer, mk_project

PW = "Some-Long-Password-1"


def _user(client, admin, email, **body):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email.split("@")[0], "password": PW, "account_type": "internal", **body}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def _login(client, email):
    settle(email)
    return {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": email, "password": PW}).json()["access_token"]}


def test_simple_grid_covers_every_permission():
    covered = {c for _, _, acts in AREAS.values() for cells in acts.values() for c in cells}
    assert covered == set(CATALOGUE)
    assert role_defaults("super_admin") == set(CATALOGUE)
    assert "projects.create" not in role_defaults("project_manager") and "plan.approve" in role_defaults("project_manager")  # Manager runs the plan
    assert "plan.delete" not in role_defaults("consultant") and "plan.edit" in role_defaults("consultant")  # Team: no delete or approve
    assert not {c for c in role_defaults("management") if c.endswith((".edit", ".create", ".delete"))}  # Viewer changes nothing
    assert "comments.view" not in role_defaults("customer_user")
    assert set(SET_GRID) == {"super_admin", "project_manager", "consultant", "management", "customer_user"}
    assert set_for_designation("Dev AVP") == "super_admin" and set_for_designation("PM") == "project_manager"
    assert set_for_designation("Product manager") == "project_manager" and set_for_designation("Business analyst") == "consultant"


def test_full_access_designation_and_who_may_give_it(client, admin):
    vp = _user(client, admin, "qa.vp@x.example", designation="QA VP")
    assert vp["is_admin"] is True and vp["role"]["code"] == "super_admin"
    h = _login(client, "qa.vp@x.example")
    assert client.get(f"{API}/users", headers=h).status_code == 200  # Administration included
    pm = _user(client, admin, "pm.five@x.example", designation="PM")
    assert pm["is_admin"] is False and pm["role"]["code"] == "project_manager"
    hp = _login(client, "pm.five@x.example")
    assert client.get(f"{API}/users", headers=hp).status_code == 403
    # someone who manages users but is not an admin cannot hand out a full-access designation
    lead = _user(client, admin, "lead.five@x.example", designation="PM")
    with SessionLocal() as db:
        from app.models import Permission, Role, User
        r = Role(code="custom_usermgr", name="User managers"); db.add(r); db.flush()
        r.permissions = [db.query(Permission).filter_by(code=c).one() for c in ("users.view", "users.edit", "users.create", "users.assign", "users.manage")]
        db.get(User, uuid.UUID(lead["id"])).role_id = r.id
        db.commit()
    hl = _login(client, "lead.five@x.example")
    assert client.patch(f"{API}/users/{pm['id']}", json={"designation": "VP"}, headers=hl).status_code == 403
    assert client.patch(f"{API}/users/{pm['id']}", json={"designation": "VP"}, headers=admin).status_code == 200


def test_product_wise_change_only_own_products(client, admin):
    cust = mk_customer(client, admin, "PW")
    p = mk_project(client, admin, cust, "PW1")
    with SessionLocal() as db:
        erp, plm = Product(code="ERPX", name="ERP X", category="ERP"), Product(code="PLMX", name="PLM X", category="PLM")
        db.add_all([erp, plm]); db.commit()
        erp_id, plm_id = erp.id, plm.id
    tasks = {}
    for key, pid in (("erp", erp_id), ("plm", plm_id), ("none", None)):
        t = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": key}, headers=admin).json()
        with SessionLocal() as db:
            db.get(WorkItem, uuid.UUID(t["id"])).product_id = pid; db.commit()
        tasks[key] = t
    u = _user(client, admin, "plm.ba@x.example", designation="Business analyst")
    r = client.patch(f"{API}/users/{u['id']}", json={"product_groups": ["plm", " PLM "]}, headers=admin)
    assert r.status_code == 200 and r.json()["product_groups"] == ["PLM"]
    assert client.put(f"{API}/users/{u["id"]}/project-access", json={"project_ids": [p["id"]]}, headers=admin).status_code == 200
    h = _login(client, "plm.ba@x.example")
    assert client.get(f"{API}/projects/{p['id']}/work-items/{tasks['erp']['id']}", headers=h).status_code in (200, 405)  # sees it
    r = client.patch(f"{API}/projects/{p['id']}/work-items/{tasks['erp']['id']}", json={"title": "nope"}, headers=h)
    assert r.status_code == 403 and "ERP" in r.text, r.text
    for key in ("plm", "none"):
        r = client.patch(f"{API}/projects/{p['id']}/work-items/{tasks[key]['id']}", json={"title": f"{key} ok"}, headers=h)
        assert r.status_code == 200, (key, r.text)
    # no product groups = every product
    client.patch(f"{API}/users/{u['id']}", json={"product_groups": []}, headers=admin)
    assert client.patch(f"{API}/projects/{p['id']}/work-items/{tasks['erp']['id']}", json={"title": "fine"}, headers=h).status_code == 200
