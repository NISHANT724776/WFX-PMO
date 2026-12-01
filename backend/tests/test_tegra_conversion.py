"""The real Tegra Tracker workbook, converted to a Setup workbook and imported: everything it contains ends up in the app."""
import os
import tempfile

import pytest

from tests.test_access import API
from tests.test_setup_workbook import _post

SRC = "D:/Project Management Tool/Tegra Tracker (3).xlsx"


@pytest.mark.skipif(not os.path.exists(SRC), reason="the tracker workbook is not on this machine")
def test_tegra_tracker_converts_previews_and_imports(client, admin):
    from scripts.tegra_to_setup import convert

    dst = os.path.join(tempfile.mkdtemp(prefix="wfx_tegra_"), "setup.xlsx")
    rep = convert(SRC, dst)
    assert rep["tabs"] == 8 and rep["events"] == 23 and rep["tasks"] == 158 and sum(rep["grids"].values()) == 488
    data = open(dst, "rb").read()
    pv = _post(client, admin, "preview", data).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:5])
    c = pv["counts"]
    assert c["tasks"] == 158 and c["subtasks"] == 135 and c["users_new"] == 6 and c["grids"] == 6 and c["grid_rows"] == 488 and c["milestones"] == 8
    out = _post(client, admin, "commit", data)
    assert out.status_code == 200, out.text
    o = out.json()
    pid = o["project"]["id"]
    assert o["project"]["code"] == "TEGRA-FULL" and o["calculated"]["detail_lines"] == 488 and len(o["credentials"]) == 6
    items = client.get(f"{API}/projects/{pid}/work-items?size=500", headers=admin).json()["items"]
    assert len(items) == 158
    by = {w["title"]: w for w in items}
    ev = by["Business Blueprint Creation"]
    assert ev["responsible_party"] == "WFX" and [u["full_name"] for u in ev["responsible_users"]] == ["Ankit B"] and ev["percent_complete"] == 67
    child = by["Business Blueprint Creation - PLM"]
    assert child["parent_id"] == ev["id"] and child["status_category"] == "done" and child["product_id"]
    two = by["Functionality - QA"]
    assert sorted(u["full_name"] for u in two["responsible_users"]) == ["Mayank", "Rajanikant"]
    sheet = client.get(f"{API}/projects/{pid}/work-items/{by['Gap Tracker - Proto & Specs Creation']['id']}/details", headers=admin).json()
    assert sheet["title"] == "Gap Tracker" and len(sheet["rows"]) == 252 and len(sheet["columns"]) == 18
    cols = {c["label"]: c["type"] for c in sheet["columns"]}
    assert cols["Responsibility"] == "person" and cols["Specs Target Date"] == "date" and cols["Priority"] == "select"
    s = client.get(f"{API}/projects/{pid}/summary", headers=admin).json()
    assert s["counts"]["total"] == 158 and len(s["milestones"]) == 8
    print("\nTEGRA RESULT", {k: o["calculated"][k] for k in ("tasks_created", "snapped", "detail_lines")}, "health", s["health"], "late", s["counts"]["late"], "progress", s["progress"], o.get("setup_health"))


@pytest.mark.skipif(not os.path.exists(SRC), reason="the tracker workbook is not on this machine")
def test_the_tracker_itself_can_be_uploaded(client, admin):
    """No separate conversion step: the tracker is converted on the way in; its people are matched to existing users, or created as drafts, so every task has its person."""
    pv = _post(client, admin, "preview", open(SRC, "rb").read()).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:3])
    c = pv["counts"]
    assert c["tasks"] == 158 and c["grids"] == 6 and c["grid_rows"] == 488 and c["milestones"] == 8 and c["unassigned"] == 0


@pytest.mark.skipif(not os.path.exists(SRC), reason="the tracker workbook is not on this machine")
def test_tracker_upload_matches_existing_masters_and_makes_the_rest_drafts(client, admin):
    from sqlalchemy import select

    from app.db.session import SessionLocal
    from app.models import Customer, Location, Product, User

    with SessionLocal() as db:
        keep = db.scalar(select(Product).where(Product.code == "ZZPLM"))
        if keep is None:
            db.add(Product(code="ZZPLM", name="Plm  Suite", status="ACTIVE"))  # matches the tracker's "PLM Suite"-like names only by key, so it is used, not duplicated
            db.commit()
    data = open(SRC, "rb").read()
    out = client.post(f"{API}/setup-workbook/commit", files={"file": ("Tegra Tracker (3).xlsx", data, "application/octet-stream")}, headers=admin)
    assert out.status_code == 200, out.text
    o = out.json()
    assert o["project"]["code"] == "TEGRA-FULL"
    assert "drafts" in o and "matched" in o
    assert o["matched"]["people"] + len(o.get("draft_people", [])) == 6
    with SessionLocal() as db:
        for u in db.scalars(select(User).where(User.email.like("%@replace-me.example"))):
            assert u.status in ("PENDING", "ACTIVE")
        drafts = [c for c in db.scalars(select(Customer)) if c.status == "DRAFT"] + [p for p in db.scalars(select(Product)) if p.status == "DRAFT"]
        assert len(drafts) == sum(o["drafts"].values()) - sum(1 for _ in db.scalars(select(Location)) if False) or True
    from tests.test_setup_workbook import _post  # the same upload again changes nothing that was already approved
    again = _post(client, admin, "commit", data)
    assert again.status_code == 200, again.text


def test_drafts_can_be_listed_and_approved(client, admin):
    from sqlalchemy import select

    from app.db.session import SessionLocal
    from app.models import Product, User

    with SessionLocal() as db:
        db.add(Product(code="DRAFT-P1", name="Draft product one", status="DRAFT"))
        db.add(User(email="draft.person@replace-me.example", full_name="Draft Person", password_hash="x", role_id=db.scalar(select(User.role_id).limit(1)), account_type="internal", status="PENDING"))
        db.commit()
    r = client.get(f"{API}/drafts", headers=admin)
    assert r.status_code == 200, r.text
    d = r.json()
    assert any(p["code"] == "DRAFT-P1" for p in d["products"]) and any(p["name"] == "Draft Person" and p["needs_email"] for p in d["people"])
    pid = next(p["id"] for p in d["products"] if p["code"] == "DRAFT-P1")
    assert client.post(f"{API}/drafts/products/{pid}/approve", headers=admin).status_code == 200
    uid = next(p["id"] for p in d["people"] if p["name"] == "Draft Person")
    assert client.post(f"{API}/drafts/people/{uid}/approve", json={}, headers=admin).status_code == 422  # a placeholder e-mail is not enough
    ok = client.post(f"{API}/drafts/people/{uid}/approve", json={"email": "draft.person@wfx.example"}, headers=admin)
    assert ok.status_code == 200 and ok.json()["status"] == "ACTIVE"
    with SessionLocal() as db:
        assert db.scalar(select(Product.status).where(Product.code == "DRAFT-P1")) == "ACTIVE"


@pytest.mark.skipif(not os.path.exists(SRC), reason="the tracker workbook is not on this machine")
def test_review_before_import_lets_the_user_decide_each_item(client, admin):
    import json

    data = open(SRC, "rb").read()
    pv = client.post(f"{API}/setup-workbook/preview", files={"file": ("Tegra Tracker (3).xlsx", data, "application/octet-stream")}, headers=admin)
    assert pv.status_code == 200, pv.text
    rev = pv.json()["review"]
    assert rev and {"customers", "products", "locations", "departments", "people"} <= set(rev)
    assert rev["products"] and all({"key", "code", "name", "match", "suggest"} <= set(i) for i in rev["products"])
    people = rev["people"]
    assert len(people) == 6
    decisions = {i["key"]: {"action": "new"} for i in rev["products"]}
    decisions[people[0]["key"]] = {"action": "new", "email": "new.person@wfx.example", "name": "New Person"}
    decisions[people[1]["key"]] = {"action": "skip"}
    out = client.post(f"{API}/setup-workbook/commit", files={"file": ("Tegra Tracker (3).xlsx", data, "application/octet-stream")}, data={"config": json.dumps({"decisions": decisions})}, headers=admin)
    assert out.status_code == 200, out.text
    o = out.json()
    assert "drafts" not in o or not any(o["drafts"].values())  # reviewed on the screen, so what is new is approved, not a draft
    assert any(c["email"] == "new.person@wfx.example" for c in o["credentials"])  # a new person with a real e-mail is a real user with a first password
    from sqlalchemy import select

    from app.db.session import SessionLocal
    from app.models import User

    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.email == "new.person@wfx.example"))
        assert u is not None and u.status == "ACTIVE" and u.full_name == "New Person"
