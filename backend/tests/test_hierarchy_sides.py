"""A hierarchy has two tabs, Customer and WFX, for a project and for a customer's own hierarchy in the Customer Hub."""
import uuid

from tests.conftest import settle
from tests.test_access import API, mk_customer, mk_project

PW = "Some-Long-Password-1"


def _user(client, admin, email, **body):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email.split("@")[0], "password": PW, "account_type": "internal", **body}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _box(uid, name="Box", parent=None):
    return {"key": str(uuid.uuid4()), "parent_key": parent, "designation": name, "user_id": uid, "kind": "person" if uid else "team"}


def _save(client, h, base, side, nodes, rev):
    return client.put(f"{API}{base}/org/canvas?side={side}", json={"revision": rev, "nodes": nodes}, headers=h)


def test_customer_hub_hierarchy_has_two_tabs(client, admin):
    cust = mk_customer(client, admin, "HS")
    other = mk_customer(client, admin, "HO")
    contact = _user(client, admin, "buyer@hs.example", account_type="customer", customer_id=cust["id"], designation="Customer contact")
    stranger = _user(client, admin, "buyer@ho.example", account_type="customer", customer_id=other["id"], designation="Customer contact")
    ba = _user(client, admin, "ba.hs@x.example", designation="Business analyst")
    base = f"/support/customers/{cust['id']}"

    c = client.get(f"{API}{base}/org/canvas?side=customer", headers=admin).json()
    assert c["side"] == "customer" and c["project"]["kind"] == "Customer" and [p["id"] for p in c["people"]] == [contact]
    w = client.get(f"{API}{base}/org/canvas?side=wfx", headers=admin).json()
    assert contact not in {p["id"] for p in w["people"]} and ba in {p["id"] for p in w["people"]}

    top = _box(None, "Buying")
    r = _save(client, admin, base, "customer", [top, _box(contact, "Buyer", top["key"])], c["revision"])
    assert r.status_code == 200, r.text
    assert _save(client, admin, base, "customer", [_box(ba)], r.json()["revision"]).status_code == 422  # WFX people go on the WFX tab
    assert _save(client, admin, base, "customer", [_box(stranger)], r.json()["revision"]).status_code == 422  # another customer's contact
    r2 = _save(client, admin, base, "wfx", [_box(ba, "BA")], r.json()["revision"])
    assert r2.status_code == 200, r2.text
    # each tab keeps its own boxes
    assert [n["user_id"] for n in client.get(f"{API}{base}/org/canvas?side=customer", headers=admin).json()["nodes"] if n["user_id"]] == [contact]
    assert [n["user_id"] for n in r2.json()["nodes"] if n["user_id"]] == [ba]
    assert client.get(f"{API}{base}/org/canvas/versions?side=customer", headers=admin).status_code == 200

    settle("ba.hs@x.example")
    hb = {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": "ba.hs@x.example", "password": PW}).json()["access_token"]}
    assert client.get(f"{API}{base}/org/canvas?side=wfx", headers=hb).json()["can_edit"] is False
    assert _save(client, hb, base, "wfx", [], r2.json()["revision"]).status_code == 403


def test_project_hierarchy_customer_tab_is_the_customer_side(client, admin):
    from app.core import project_tree as pt
    from app.db.session import SessionLocal

    cust = mk_customer(client, admin, "HP")
    p = mk_project(client, admin, cust, "HP1")
    contact = _user(client, admin, "buyer@hp.example", account_type="customer", customer_id=cust["id"], designation="Customer contact")
    pm = _user(client, admin, "pm.hp@x.example", designation="PM")
    base = f"/projects/{p['id']}"
    c = client.get(f"{API}{base}/org/canvas?side=customer", headers=admin).json()
    r = _save(client, admin, base, "customer", [_box(contact, "Buyer")], c["revision"])
    assert r.status_code == 200, r.text
    r = _save(client, admin, base, "wfx", [_box(pm, "PM")], r.json()["revision"])
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        assert {str(u) for u in pt.side_people(db, uuid.UUID(p["id"]), "customer")} == {contact}
        assert {str(u) for u in pt.side_people(db, uuid.UUID(p["id"]), "wfx")} == {pm}
    assert client.get(f"{API}{base}/org/canvas?side=nope", headers=admin).status_code == 422
