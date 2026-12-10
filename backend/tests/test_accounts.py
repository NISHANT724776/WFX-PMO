"""Phase 1 (v3): account model (Admin / Internal / Customer User), designations, customer link, mandatory valid emails."""
from app.db.session import SessionLocal
from app.models import Customer
from tests.conftest import settle
from tests.test_master_import import API

PW = "Some-Long-Password-1"


def cust(client, admin, code, email=None):
    email = email or f"{code.lower()}@x.example"
    r = client.post(f"{API}/customers", json={"code": code, "name": f"Customer {code}", "contact_email": email}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def login(client, email):
    settle(email)
    r = client.post(f"{API}/auth/login", json={"email": email, "password": PW})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_customer_contact_email_is_optional_but_must_be_valid_when_given(client, admin):
    # customers are set up without contact details (the customer's people are reached through the customer's hierarchy team)
    assert client.post(f"{API}/customers", json={"code": "NOMAIL", "name": "No mail"}, headers=admin).status_code == 201
    assert client.post(f"{API}/customers", json={"code": "A", "name": "A", "contact_email": "nope"}, headers=admin).status_code == 422
    c = cust(client, admin, "A", "PM@Acme.Example")
    assert c["contact_email"] == "pm@acme.example"  # stored lower-case
    bad = client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "contact_email": "bad"}, headers=admin)
    assert bad.status_code == 422
    cleared = client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "contact_email": None}, headers=admin)
    assert cleared.status_code == 200 and cleared.json()["contact_email"] is None


def test_an_older_customer_without_email_can_still_be_changed(client, admin):
    with SessionLocal() as db:
        old = Customer(code="OLD", name="Old Co"); db.add(old); db.commit(); oid = str(old.id)
    items = client.get(f"{API}/customers", headers=admin).json()["items"]
    assert next(i for i in items if i["code"] == "OLD")["contact_email"] is None
    ver = next(i for i in items if i["code"] == "OLD")["version"]
    r = client.patch(f"{API}/customers/{oid}", json={"version": ver, "name": "Old Company"}, headers=admin)
    assert r.status_code == 200 and r.json()["name"] == "Old Company" and r.json()["contact_email"] is None


def test_account_types_and_admin_full_access(client, admin):
    me = client.get(f"{API}/auth/me", headers=admin).json()
    assert me["account_type"] == "admin" and me["is_global_scope"] and "users:write" in me["permissions"]
    r = client.post(f"{API}/users", json={"email": "pm1@wfx.example", "full_name": "Priya", "password": PW, "account_type": "internal", "role_code": "project_manager", "designation": "PM"}, headers=admin)
    assert r.status_code == 201, r.text
    u = r.json()
    assert u["account_type"] == "internal" and u["designation"] == "PM" and u["role"]["code"] == "project_manager"
    # promote to platform Admin: full access, every project
    assert client.patch(f"{API}/users/{u['id']}", json={"account_type": "admin"}, headers=admin).status_code == 200
    pm = client.get(f"{API}/auth/me", headers=login(client, "pm1@wfx.example")).json()
    assert pm["account_type"] == "admin" and "users:write" in pm["permissions"]
    # an admin cannot change their own account type
    my_id = me["id"]
    assert client.patch(f"{API}/users/{my_id}", json={"account_type": "internal"}, headers=admin).status_code == 400


def test_emails_must_be_valid_and_unique(client, admin):
    base = {"full_name": "X", "password": PW, "account_type": "internal"}
    assert client.post(f"{API}/users", json={**base, "email": "not-an-email"}, headers=admin).status_code == 422
    assert client.post(f"{API}/users", json={**base, "email": ""}, headers=admin).status_code == 422
    assert client.post(f"{API}/users", json={**base, "email": "dup@wfx.example"}, headers=admin).status_code == 201
    assert client.post(f"{API}/users", json={**base, "email": "DUP@wfx.example"}, headers=admin).status_code == 409  # case-insensitive
    other = client.post(f"{API}/users", json={**base, "email": "other@wfx.example"}, headers=admin).json()
    assert client.patch(f"{API}/users/{other['id']}", json={"email": "dup@wfx.example"}, headers=admin).status_code == 409


def test_customer_users_are_linked_and_only_see_their_customer(client, admin):
    a, b = cust(client, admin, "CA"), cust(client, admin, "CB")
    pa1 = client.post(f"{API}/projects", json={"customer_id": a["id"], "code": "PA1", "name": "A1"}, headers=admin).json()
    pa2 = client.post(f"{API}/projects", json={"customer_id": a["id"], "code": "PA2", "name": "A2"}, headers=admin).json()
    pb = client.post(f"{API}/projects", json={"customer_id": b["id"], "code": "PB", "name": "B"}, headers=admin).json()
    base = {"full_name": "C", "password": PW, "account_type": "customer"}
    assert client.post(f"{API}/users", json={**base, "email": "c0@a.example"}, headers=admin).status_code == 422  # no customer
    u = client.post(f"{API}/users", json={**base, "email": "c1@a.example", "customer_id": a["id"]}, headers=admin)
    assert u.status_code == 201 and u.json()["role"]["code"] == "customer_user"
    uid = u.json()["id"]
    # granted a project of ANOTHER customer: still invisible
    client.put(f"{API}/users/{uid}/project-access", json={"project_ids": [pa1["id"], pb["id"]]}, headers=admin)
    hdr = login(client, "c1@a.example")
    codes = {p["code"] for p in client.get(f"{API}/projects", headers=hdr).json()["items"]}
    assert codes == {"PA1"}
    assert client.get(f"{API}/projects/{pb['id']}", headers=hdr).status_code == 404
    me = client.get(f"{API}/auth/me", headers=hdr).json()
    assert me["account_type"] == "customer" and me["customer_id"] == a["id"] and not me["is_global_scope"]
    # Customer Admin: every project of their own customer, still none of another's
    assert client.patch(f"{API}/users/{uid}", json={"is_customer_admin": True}, headers=admin).status_code == 200
    codes = {p["code"] for p in client.get(f"{API}/projects", headers=hdr).json()["items"]}
    assert codes == {"PA1", "PA2"}
    assert client.get(f"{API}/projects/{pa2['id']}", headers=hdr).status_code == 200
    # moving them to internal clears the customer link
    r = client.patch(f"{API}/users/{uid}", json={"account_type": "internal"}, headers=admin).json()
    assert r["customer_id"] is None and r["is_customer_admin"] is False


def test_master_import_needs_customer_contact_email(client, admin):
    from tests.test_master_import import book, post, sheet

    rep = post(client, admin, "preview", book({"Customers": [["Code", "Name"], ["X", "X Co"]]})).json()
    assert not rep["can_commit"] and any("Contact email" in p for p in sheet(rep, "Customers")["problems"])
    t = client.get(f"{API}/master-import/template", headers=admin)
    assert post(client, admin, "preview", t.content, name="t.xlsx").json()["can_commit"]


def test_phase1_demo_seed_is_additive(client, admin, monkeypatch):
    from app import seed_demo
    from app.db.session import SessionLocal as S

    monkeypatch.setenv("DEMO_PASSWORD", "Demo-Password-123")
    with S() as db:
        first = seed_demo.phase1(db); db.commit()
    with S() as db:
        again = seed_demo.phase1(db); db.commit()
    assert "customer AURORA" in first and "user ravi.mehta@aurora.example" in first and again == []
    ravi = login_as(client, "ravi.mehta@aurora.example", "Demo-Password-123")
    me = client.get(f"{API}/auth/me", headers=ravi).json()
    assert me["account_type"] == "customer" and me["is_customer_admin"]


def login_as(client, email, pw):
    r = client.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_partner_accounts_need_email_and_see_only_what_they_are_granted(client, admin):
    base = {"full_name": "Pat Partner", "password": PW, "account_type": "partner"}
    assert client.post(f"{API}/users", json=base, headers=admin).status_code == 422  # email is mandatory
    assert client.post(f"{API}/users", json={**base, "email": "not-an-email"}, headers=admin).status_code == 422
    r = client.post(f"{API}/users", json={**base, "email": "pat@partner.example"}, headers=admin)
    assert r.status_code == 201, r.text
    u = r.json()
    assert u["account_type"] == "partner" and u["customer_id"] is None and u["role"]["code"] == "consultant"  # Team
    assert any(x["id"] == u["id"] for x in client.get(f"{API}/users?size=200", headers=admin).json()["items"])  # shown in the grid
    h = login(client, "pat@partner.example")
    assert client.get(f"{API}/auth/me", headers=h).json()["account_type"] == "partner"
    assert client.get(f"{API}/projects", headers=h).json()["total"] == 0  # nothing until granted
    for status_ in ("SUSPENDED", "DEACTIVATED", "ACTIVE"):
        assert client.patch(f"{API}/users/{u['id']}", json={"status": status_}, headers=admin).json()["status"] == status_
    assert client.patch(f"{API}/users/{u['id']}", json={"account_type": "admin"}, headers=admin).json()["account_type"] == "admin"
    assert client.patch(f"{API}/users/{u['id']}", json={"account_type": "partner"}, headers=admin).json()["account_type"] == "partner"
