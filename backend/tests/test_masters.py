"""Phase 6: master management (customers, products with colors / sizes / variants, locations, mappings)."""
import uuid

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import AuditLog, Customer, ProductVariant
from tests.conftest import settle
from tests.test_access import API, grant, mk_project, mk_set, mk_user

PW = "Some-Long-Password-1"


def cust(client, hdr, name="Acme", email="acme@x.example", **kw):
    r = client.post(f"{API}/customers", json={"name": name, "contact_email": email, **kw}, headers=hdr)
    assert r.status_code == 201, r.text
    return r.json()


def prod(client, hdr, name="Polo", **kw):
    r = client.post(f"{API}/products", json={"name": name, **kw}, headers=hdr)
    assert r.status_code == 201, r.text
    return r.json()


def loc(client, hdr, name="Plant", **kw):
    r = client.post(f"{API}/locations", json={"name": name, **kw}, headers=hdr)
    assert r.status_code == 201, r.text
    return r.json()


# ------------------------------------------------------------------------------------------------ customer rules
def test_customer_contact_email_is_optional_but_valid_and_unique_when_given(client, admin):
    assert client.post(f"{API}/customers", json={"name": "No mail"}, headers=admin).status_code == 201
    assert client.post(f"{API}/customers", json={"name": "Bad", "contact_email": "not-an-email"}, headers=admin).status_code == 422
    assert client.post(f"{API}/customers", json={"name": "Blank", "contact_email": ""}, headers=admin).status_code == 422
    assert client.post(f"{API}/customers", json={"name": "Placeholder", "contact_email": "x@placeholder.invalid"}, headers=admin).status_code == 422
    c = cust(client, admin, email="Boss@Acme.example")
    assert c["contact_email"] == "boss@acme.example"
    assert client.post(f"{API}/customers", json={"name": "Twin", "contact_email": "BOSS@acme.example"}, headers=admin).status_code == 422
    r = client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "contact_email": "nope"}, headers=admin)
    assert r.status_code == 422


def test_codes_are_automatic_and_sequential(client, admin):
    assert cust(client, admin, "A", "a@x.example")["code"] == "CUS-0001"
    assert cust(client, admin, "B", "b@x.example")["code"] == "CUS-0002"
    assert prod(client, admin, "P1")["code"] == "PRD-0001"
    assert prod(client, admin, "P2")["code"] == "PRD-0002"
    assert loc(client, admin, "L1")["code"] == "LOC-0001"


def test_countries_are_seeded_and_linked(client, admin):
    cs = client.get(f"{API}/countries", headers=admin).json()["items"]
    assert len(cs) >= 249
    india = next(c for c in cs if c["code"] == "IN")
    c = cust(client, admin, country_id=india["id"])
    assert c["country"] == "India" and c["country_code"] == "IN" and c["flag"]
    assert client.post(f"{API}/customers", json={"name": "X", "contact_email": "x@x.example", "country_id": str(uuid.uuid4())}, headers=admin).status_code == 422


# ------------------------------------------------------------------------------------------------ mappings
def test_duplicate_mapping_is_rejected_and_bulk_mapping_works(client, admin):
    c, p1, p2 = cust(client, admin), prod(client, admin, "P1"), prod(client, admin, "P2")
    base = f"{API}/customers/{c['id']}/products"
    assert client.post(base, json={"ids": [p1["id"], p2["id"]]}, headers=admin).json() == {"mapped": 2}
    r = client.post(base, json={"ids": [p1["id"]]}, headers=admin)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "already_mapped"
    assert len(client.get(base, headers=admin).json()["items"]) == 2
    l1 = loc(client, admin, "L1")
    lb = f"{API}/customers/{c['id']}/locations"
    assert client.post(lb, json={"ids": [l1["id"]]}, headers=admin).status_code == 201
    assert client.post(lb, json={"ids": [l1["id"]]}, headers=admin).status_code == 409
    assert client.post(f"{base}/unmap", json={"ids": [p1["id"]]}, headers=admin).json() == {"unmapped": 1}
    assert client.post(f"{base}/unmap", json={"ids": [p1["id"]]}, headers=admin).status_code == 404  # no longer mapped
    assert client.get(f"{API}/products/{p2['id']}", headers=admin).json()["customer_count"] == 1
    row = client.get(f"{API}/customers/{c['id']}", headers=admin).json()
    assert row["product_count"] == 1 and row["location_count"] == 1


def test_inactive_things_cannot_be_mapped(client, admin):
    c, p = cust(client, admin), prod(client, admin)
    client.patch(f"{API}/products/{p['id']}", json={"version": p["version"], "status": "INACTIVE"}, headers=admin)
    assert client.post(f"{API}/customers/{c['id']}/products", json={"ids": [p["id"]]}, headers=admin).status_code == 422


# ------------------------------------------------------------------------------------------------ who may write
def test_apm_cannot_create_masters_pm_and_admin_can_customer_user_cannot(client, admin, make_user):
    bodies = [("customers", {"name": "N", "contact_email": "n@x.example"}), ("products", {"name": "N"}), ("locations", {"name": "N"})]
    _, apm = make_user("assistant_pm", "apm@wfx.example")
    _, pm = make_user("project_manager", "pm@wfx.example")
    _, cu = make_user("customer_user", "cu@wfx.example")
    for path, body in bodies:
        assert client.post(f"{API}/{path}", json=body, headers=apm).status_code == 403, path
        assert client.post(f"{API}/{path}", json=body, headers=cu).status_code == 403, path
    for i, (path, body) in enumerate(bodies):
        if path == "customers":
            body = {**body, "contact_email": "pm-made@x.example"}
        assert client.post(f"{API}/{path}", json=body, headers=pm).status_code == 201, path
    for path, body in bodies:
        if path == "customers":
            body = {**body, "contact_email": "admin-made@x.example"}
        assert client.post(f"{API}/{path}", json=body, headers=admin).status_code == 201, path
    c = client.get(f"{API}/customers?size=1", headers=pm).json()["items"][0]
    assert client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "name": "Edited"}, headers=apm).status_code == 403
    assert client.get(f"{API}/customers", headers=apm).status_code == 200  # APM can read


# ------------------------------------------------------------------------------------------------ customer users
def _customer_user(client, admin, c, email="u@acme.example", cells=("projects.view",)):
    mk_set(client, admin, "Cust " + email, list(cells))
    r = client.post(f"{API}/users", json={"email": email, "full_name": "CU", "password": PW, "account_type": "customer", "customer_id": c["id"],
                                          "role_code": "custom_cust_" + email.replace("@", "_").replace(".", "_").lower()}, headers=admin)
    assert r.status_code == 201, r.text
    settle(email)
    tok = client.post(f"{API}/auth/login", json={"email": email, "password": PW}).json()["access_token"]
    return r.json()["id"], {"Authorization": f"Bearer {tok}"}


def test_customer_user_sees_only_their_own_customer_with_field_rules(client, admin):
    mine, other = cust(client, admin, "Mine", "mine@x.example"), cust(client, admin, "Other", "other@x.example")
    uid, hdr = _customer_user(client, admin, mine)
    lst = client.get(f"{API}/customers", headers=hdr).json()
    assert [x["name"] for x in lst["items"]] == ["Mine"] and lst["total"] == 1
    assert client.get(f"{API}/customers/{other['id']}", headers=hdr).status_code == 404
    own = client.get(f"{API}/customers/{mine['id']}", headers=hdr).json()
    assert own["name"] == "Mine" and own["contact_email"] == "mine@x.example"
    assert "status" not in own  # internal-only field, hidden from customer users by default
    assert client.get(f"{API}/products", headers=hdr).status_code == 403
    ver = client.get(f"{API}/access/users/{uid}", headers=admin).json()["version"]
    rule = {"op": "set", "rule": {"scope_type": "global", "kind": "field", "key": "customer.contact_email", "effect": "deny"}}
    assert client.post(f"{API}/access/users/{uid}/apply", json={"expected_version": ver, "changes": [rule]}, headers=admin).status_code == 200
    own = client.get(f"{API}/customers/{mine['id']}", headers=hdr).json()
    assert "contact_email" not in own and own["name"] == "Mine"


# ------------------------------------------------------------------------------------------------ colors, sizes, variants
def _colors(n):
    return [{"color_code": f"C{i}", "color_name": f"Color {i}", "hex": "#%02x%02x%02x" % (i * 20, 100, 200 - i * 5)} for i in range(n)]


def _sizes(n):
    return [{"size_code": f"S{i}", "size_label": f"Size {i}"} for i in range(n)]


def test_color_and_size_limits_and_uniqueness(client, admin):
    p = prod(client, admin)
    r = client.put(f"{API}/products/{p['id']}/colors", json={"version": p["version"], "colors": _colors(11)}, headers=admin)
    assert r.status_code == 422 and "at most 10" in r.json()["detail"]
    ok = client.put(f"{API}/products/{p['id']}/colors", json={"version": p["version"], "colors": _colors(10)}, headers=admin)
    assert ok.status_code == 200 and len(ok.json()["colors"]) == 10
    v = ok.json()["version"]
    r = client.put(f"{API}/products/{p['id']}/sizes", json={"version": v, "sizes": _sizes(26)}, headers=admin)
    assert r.status_code == 422 and "at most 25" in r.json()["detail"]
    dup = _sizes(3) + [{"size_code": "s1", "size_label": "dup"}]
    assert client.put(f"{API}/products/{p['id']}/sizes", json={"version": v, "sizes": dup}, headers=admin).status_code == 422
    assert client.put(f"{API}/products/{p['id']}/colors", json={"version": v, "colors": [{"color_code": "X", "color_name": "x", "hex": "red"}]}, headers=admin).status_code == 422
    assert client.put(f"{API}/products/{p['id']}/sizes", json={"version": v, "sizes": _sizes(25)}, headers=admin).status_code == 200


def test_250_variants_can_be_generated_toggled_and_pruned(client, admin):
    p = prod(client, admin, "Polo")
    v = client.put(f"{API}/products/{p['id']}/colors", json={"version": p["version"], "colors": _colors(10)}, headers=admin).json()["version"]
    d = client.put(f"{API}/products/{p['id']}/sizes", json={"version": v, "sizes": _sizes(25)}, headers=admin).json()
    g = client.post(f"{API}/products/{p['id']}/variants/generate", json={}, headers=admin).json()
    assert g["total"] == 250 and g["active_count"] == 250 and g["created"] == 250 and g["skus_filled"] == 250
    skus = [c["sku"] for c in g["cells"]]
    assert len(set(skus)) == 250 and skus[0].startswith(p["code"] + "-")
    assert client.post(f"{API}/products/{p['id']}/variants/generate", json={}, headers=admin).json()["created"] == 0  # idempotent
    cell = g["cells"][0]
    r = client.put(f"{API}/products/{p['id']}/variants", json={"changes": [{"color_id": cell["color_id"], "size_id": cell["size_id"], "active": False}]}, headers=admin).json()
    assert r["active_count"] == 249 and r["total"] == 250
    clash = client.put(f"{API}/products/{p['id']}/variants", json={"changes": [{"color_id": cell["color_id"], "size_id": cell["size_id"], "sku": g["cells"][1]["sku"]}]}, headers=admin)
    assert clash.status_code == 409
    keep = d["colors"][:9]
    client.put(f"{API}/products/{p['id']}/colors", json={"version": d["version"], "colors": [{k: c[k] for k in ("color_code", "color_name", "hex")} for c in keep]}, headers=admin)
    after = client.get(f"{API}/products/{p['id']}/variants", headers=admin).json()
    assert after["total"] == 225 and len(after["cells"]) == 225  # the dropped color took its 25 variants with it
    with SessionLocal() as db:
        assert len(db.scalars(select(ProductVariant).where(ProductVariant.product_id == uuid.UUID(p["id"]))).all()) == 225


# ------------------------------------------------------------------------------------------------ in use by an active project (Phase 7 hook)
def _project_using(client, admin, c, p=None, l=None, status="Planned"):
    pr = mk_project(client, admin, c, "PRJ" + uuid.uuid4().hex[:4])
    if status != "Planned":
        client.patch(f"{API}/projects/{pr['id']}", json={"status": status}, headers=admin)
    if p:
        assert client.post(f"{API}/projects/{pr['id']}/products", json={"product_id": p["id"]}, headers=admin).status_code == 201
    if l:
        assert client.post(f"{API}/projects/{pr['id']}/sites", json={"location_id": l["id"], "entity_name": "E"}, headers=admin).status_code == 201
    return pr


def test_unmap_and_deactivate_are_blocked_while_an_active_project_uses_it(client, admin):
    c, p, l = cust(client, admin), prod(client, admin), loc(client, admin)
    client.post(f"{API}/customers/{c['id']}/products", json={"ids": [p["id"]]}, headers=admin)
    client.post(f"{API}/customers/{c['id']}/locations", json={"ids": [l["id"]]}, headers=admin)
    pr = _project_using(client, admin, c, p, l)
    r = client.post(f"{API}/customers/{c['id']}/products/unmap", json={"ids": [p["id"]]}, headers=admin)
    assert r.status_code == 409 and r.json()["detail"]["blocking_projects"][0]["id"] == pr["id"]
    assert client.post(f"{API}/customers/{c['id']}/locations/unmap", json={"ids": [l["id"]]}, headers=admin).status_code == 409
    assert client.patch(f"{API}/products/{p['id']}", json={"version": p["version"], "status": "INACTIVE"}, headers=admin).status_code == 409
    assert client.patch(f"{API}/locations/{l['id']}", json={"version": l["version"], "status": "INACTIVE"}, headers=admin).status_code == 409
    assert client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "status": "INACTIVE"}, headers=admin).status_code == 409
    client.patch(f"{API}/projects/{pr['id']}", json={"status": "CLOSED"}, headers=admin)  # a finished project no longer blocks
    assert client.post(f"{API}/customers/{c['id']}/products/unmap", json={"ids": [p["id"]]}, headers=admin).status_code == 200
    assert client.patch(f"{API}/locations/{l['id']}", json={"version": l["version"], "status": "INACTIVE"}, headers=admin).status_code == 200


# ------------------------------------------------------------------------------------------------ concurrency, audit, search
def test_stale_version_gets_409_on_every_master(client, admin):
    c, p, l = cust(client, admin), prod(client, admin), loc(client, admin)
    for path, rec in (("customers", c), ("products", p), ("locations", l)):
        r = client.patch(f"{API}/{path}/{rec['id']}", json={"version": rec["version"], "name": "First"}, headers=admin)
        assert r.status_code == 200 and r.json()["version"] == rec["version"] + 1
        r = client.patch(f"{API}/{path}/{rec['id']}", json={"version": rec["version"], "name": "Second"}, headers=admin)
        assert r.status_code == 409 and r.json()["detail"]["code"] == "version_conflict"
        assert client.get(f"{API}/{path}/{rec['id']}", headers=admin).json()["name"] == "First"


def test_every_create_edit_and_mapping_is_audited(client, admin):
    c, p = cust(client, admin), prod(client, admin)
    client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "phone": "+91 1"}, headers=admin)
    client.post(f"{API}/customers/{c['id']}/products", json={"ids": [p["id"]]}, headers=admin)
    client.post(f"{API}/customers/{c['id']}/products/unmap", json={"ids": [p["id"]]}, headers=admin)
    with SessionLocal() as db:
        acts = [(a.action, a.entity_type) for a in db.scalars(select(AuditLog))]
    for want in (("create", "customer"), ("create", "product"), ("update", "customer"), ("map", "customer"), ("unmap", "customer")):
        assert want in acts, want


def test_search_sort_filter_and_pagination(client, admin):
    for i, name in enumerate(["Delta", "alpha", "Charlie", "bravo", "Echo"]):
        cust(client, admin, name, f"{name.lower()}@x.example")
    assert [x["name"] for x in client.get(f"{API}/customers?sort=name", headers=admin).json()["items"]] == ["alpha", "bravo", "Charlie", "Delta", "Echo"]
    assert client.get(f"{API}/customers?sort=name&dir=desc&size=2", headers=admin).json()["items"][0]["name"] == "Echo"
    assert client.get(f"{API}/customers?q=ALP", headers=admin).json()["total"] == 1
    assert client.get(f"{API}/customers?size=2&page=3", headers=admin).json()["items"][0]["name"] == "Echo"
    p = prod(client, admin, "Shirt", category="Tops")
    prod(client, admin, "Jeans", category="Bottoms")
    assert client.get(f"{API}/products?category=Tops", headers=admin).json()["total"] == 1
    assert client.get(f"{API}/products/categories", headers=admin).json()["items"] == ["Bottoms", "Tops"]
    client.patch(f"{API}/products/{p['id']}", json={"version": p["version"], "status": "INACTIVE"}, headers=admin)
    assert client.get(f"{API}/products?status=ACTIVE", headers=admin).json()["total"] == 1
    l = loc(client, admin, "Plant A", city="Pune")
    loc(client, admin, "Plant B", city="Delhi")
    assert client.get(f"{API}/locations?city=pune", headers=admin).json()["items"][0]["id"] == l["id"]


def test_a_customer_can_work_in_several_countries(client, admin):
    cs = client.get(f"{API}/countries", headers=admin).json()["items"]
    a, b, c3 = cs[0]["id"], cs[1]["id"], cs[2]["id"]
    c = cust(client, admin, "Multi", "multi@x.example", country_ids=[a, b])
    assert c["country_ids"] == [a, b] and c["country_id"] == a and len(c["countries"]) == 2
    r = client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "country_ids": [b, c3, a]}, headers=admin).json()
    assert r["country_ids"] == [b, c3, a] and r["country_id"] == b
    for cid in (a, c3):  # the country filter finds the customer through any of its countries
        assert [x["id"] for x in client.get(f"{API}/customers?country_id={cid}", headers=admin).json()["items"]] == [c["id"]]
    r = client.patch(f"{API}/customers/{c['id']}", json={"version": r["version"], "country_ids": []}, headers=admin).json()
    assert r["country_ids"] == [] and r["country_id"] is None
