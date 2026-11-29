"""Phase 9 (step 1): customer type and notification e-mails, product vendor and details, project departments, Resource master removed."""
from tests.test_master_import import API

TYPES = ["Textile / Fabric", "Apparel", "Vertical", "Sourcing", "Apparel Manufacturing", "Brands", "Home Furnishings"]


def _cust(client, admin, code, **extra):
    r = client.post(f"{API}/customers", json={"code": code, "name": f"Cust {code}", "contact_email": f"{code.lower()}@x.example", **extra}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def test_customer_types_are_a_fixed_list_and_one_is_chosen(client, admin):
    assert client.get(f"{API}/customers/types", headers=admin).json()["items"] == TYPES
    c = _cust(client, admin, "T1", customer_type="home furnishings")  # matched without caring about case, stored in the standard spelling
    assert c["customer_type"] == "Home Furnishings"
    bad = client.post(f"{API}/customers", json={"name": "x", "contact_email": "bad@x.example", "customer_type": "Banking"}, headers=admin)
    assert bad.status_code == 422 and "must be one of" in bad.text
    assert _cust(client, admin, "T2")["customer_type"] is None  # optional: older customers have none
    r = client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "customer_type": "Brands"}, headers=admin)
    assert r.status_code == 200 and r.json()["customer_type"] == "Brands"
    mine = client.get(f"{API}/customers?customer_type=Brands", headers=admin).json()["items"]
    assert [x["code"] for x in mine] == ["T1"]
    cleared = client.patch(f"{API}/customers/{c['id']}", json={"version": r.json()["version"], "customer_type": ""}, headers=admin)
    assert cleared.json()["customer_type"] is None


def test_customer_can_have_several_notification_emails(client, admin):
    c = _cust(client, admin, "N1", notification_emails=["Ops@Acme.example", "ops@acme.example", "n1@x.example", "cfo@acme.example"])
    assert c["notification_emails"] == ["ops@acme.example", "cfo@acme.example"]  # lower-cased, no repeats, the primary contact is not listed again
    r = client.patch(f"{API}/customers/{c['id']}", json={"version": c["version"], "notification_emails": ["it@acme.example"]}, headers=admin)
    assert r.json()["notification_emails"] == ["it@acme.example"]
    bad = client.patch(f"{API}/customers/{c['id']}", json={"version": r.json()["version"], "notification_emails": ["not-an-email"]}, headers=admin)
    assert bad.status_code == 422
    too_many = client.patch(f"{API}/customers/{c['id']}", json={"version": r.json()["version"], "notification_emails": [f"p{i}@x.example" for i in range(21)]}, headers=admin)
    assert too_many.status_code == 422
    # making an extra address the primary contact removes it from the extras
    swap = client.patch(f"{API}/customers/{c['id']}", json={"version": r.json()["version"], "contact_email": "it@acme.example"}, headers=admin)
    assert swap.status_code == 200 and swap.json()["notification_emails"] == []
    assert _cust(client, admin, "N2")["notification_emails"] == []


def test_product_vendor_and_details(client, admin):
    r = client.post(f"{API}/products", json={"code": "TPLM", "name": "Textile PLM", "vendor": "WFX", "details": "Design, BOM, tech packs and costing for textile mills."}, headers=admin)
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["vendor"] == "WFX" and p["details"].startswith("Design, BOM")
    r2 = client.patch(f"{API}/products/{p['id']}", json={"version": p["version"], "vendor": " WFX Tech ", "details": ""}, headers=admin)
    assert r2.json()["vendor"] == "WFX Tech" and r2.json()["details"] is None
    assert any(x["code"] == "TPLM" and x["vendor"] == "WFX Tech" for x in client.get(f"{API}/products", headers=admin).json()["items"])


def test_qa_and_implementation_departments_exist(client, admin):
    items = client.get(f"{API}/departments?size=50", headers=admin).json()["items"]
    assert {"QA", "IMPL"} <= {d["code"] for d in items}


def test_project_departments_are_mapped_and_validated(client, admin):
    cust = _cust(client, admin, "D1")
    depts = {d["code"]: d["id"] for d in client.get(f"{API}/departments?size=50", headers=admin).json()["items"]}
    p = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Dept", "department_ids": [depts["QA"], depts["IMPL"], depts["QA"]]}, headers=admin)
    assert p.status_code == 201, p.text
    assert sorted(d["code"] for d in p.json()["departments"]) == ["IMPL", "QA"]  # a repeated department is added once
    one = client.patch(f"{API}/projects/{p.json()['id']}", json={"version": p.json()["version"], "department_ids": [depts["QA"]]}, headers=admin)
    assert one.status_code == 200, one.text
    assert [d["code"] for d in one.json()["departments"]] == ["QA"]
    untouched = client.patch(f"{API}/projects/{p.json()['id']}", json={"version": one.json()["version"], "name": "Dept 2"}, headers=admin)
    assert [d["code"] for d in untouched.json()["departments"]] == ["QA"]  # leaving the field out keeps the mapping
    bad = client.patch(f"{API}/projects/{p.json()['id']}", json={"version": untouched.json()["version"], "department_ids": ["00000000-0000-0000-0000-000000000001"]}, headers=admin)
    assert bad.status_code == 422 and "department_ids" in bad.text
    off = client.patch(f"{API}/departments/{depts['IMPL']}", json={"is_active": False}, headers=admin)
    assert off.status_code == 200, off.text
    new = client.post(f"{API}/projects", json={"customer_id": cust["id"], "name": "Off", "department_ids": [depts["IMPL"]]}, headers=admin)
    assert new.status_code == 422 and "Inactive department" in new.text


def test_the_resource_master_is_gone(client, admin):
    assert client.get(f"{API}/resources", headers=admin).status_code == 404
    assert client.post(f"{API}/resources", json={"full_name": "X"}, headers=admin).status_code in (404, 405)
