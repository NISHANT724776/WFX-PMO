"""The project's setup and approval screen: draft masters and people are approved or mapped onto existing ones, and people go onto tasks in groups."""
import uuid

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import Product, ProjectProduct, User, WorkItemPerson
from test_phase2 import get, setup_project
from test_phase3 import new_item

API = "/api/v1"


def test_setup_lists_drafts_and_mapping_moves_everything_onto_the_existing_record(client, admin):
    pid, prods = setup_project(client, admin)
    t = new_item(client, admin, pid, title="Kick off")
    with SessionLocal() as db:
        draft = Product(code="NEWPLM", name="Plm suite", status="DRAFT")
        ghost = User(email="ghost.person@replace-me.example", full_name="Ghost Person", password_hash="x", role_id=db.scalar(select(User.role_id).limit(1)), account_type="internal", status="PENDING")
        db.add_all([draft, ghost])
        db.flush()
        db.add(ProjectProduct(project_id=uuid.UUID(pid), product_id=draft.id))
        db.add(WorkItemPerson(work_item_id=uuid.UUID(t["id"]), user_id=ghost.id, kind="responsible", position=0))
        db.commit()
        draft_id, ghost_id = str(draft.id), str(ghost.id)
    s = get(client, admin, f"/projects/{pid}/setup")
    assert any(p["code"] == "NEWPLM" for p in s["masters"]["products"]) and any(p["name"] == "Ghost Person" and p["tasks"] == 1 for p in s["people"])
    # map the draft product onto the approved PLM, and the draft person onto a real user
    assert client.post(f"{API}/drafts/products/{draft_id}/map", json={"target_id": prods["PLM"]}, headers=admin).status_code == 200
    me = client.get(f"{API}/auth/me", headers=admin).json()["id"]
    assert client.post(f"{API}/drafts/people/{ghost_id}/map", json={"target_id": me}, headers=admin).status_code == 200
    s = get(client, admin, f"/projects/{pid}/setup")
    assert not s["masters"]["products"] and not s["people"]
    with SessionLocal() as db:
        assert db.get(Product, uuid.UUID(draft_id)) is None
        assert db.scalar(select(ProjectProduct.id).where(ProjectProduct.project_id == uuid.UUID(pid), ProjectProduct.product_id == uuid.UUID(prods["PLM"]))) is not None
        assert db.scalar(select(WorkItemPerson.user_id).where(WorkItemPerson.work_item_id == uuid.UUID(t["id"]))) == uuid.UUID(me)
    # a draft cannot be mapped onto another draft or onto itself
    r = client.post(f"{API}/drafts/products/{prods['ERP']}/map", json={"target_id": prods["ERP"]}, headers=admin)
    assert r.status_code == 422


def test_group_assign_needs_a_responsible_or_notification_user(client, admin):
    pid, _ = setup_project(client, admin)
    new_item(client, admin, pid, title="One")
    r = client.post(f"{API}/projects/{pid}/setup/assign", json={"all_milestones": True}, headers=admin)
    assert r.status_code == 422
    e = client.post(f"{API}/projects/{pid}/setup/customer-email", json={"email": "needs-email+x@placeholder.invalid"}, headers=admin)
    assert e.status_code == 422
    ok = client.post(f"{API}/projects/{pid}/setup/customer-email", json={"email": "real.contact@tegra.example"}, headers=admin)
    assert ok.status_code == 200
    assert get(client, admin, f"/projects/{pid}/setup")["customer"]["email_missing"] is False


def test_setup_suggests_the_existing_record_a_draft_looks_like(client, admin):
    pid, prods = setup_project(client, admin)  # PLM, ERP and the others exist and are approved
    with SessionLocal() as db:
        near = Product(code="NEW-PLM", name="plm.", status="DRAFT")  # same word, different case and punctuation
        other = Product(code="ZZ-GIZMO", name="Gizmo Workshop", status="DRAFT")  # nothing like it
        db.add_all([near, other])
        db.flush()
        db.add_all([ProjectProduct(project_id=uuid.UUID(pid), product_id=near.id), ProjectProduct(project_id=uuid.UUID(pid), product_id=other.id)])
        db.commit()
    by = {p["code"]: p for p in get(client, admin, f"/projects/{pid}/setup")["masters"]["products"]}
    assert by["NEW-PLM"]["suggest"] and by["NEW-PLM"]["suggest"]["code"] == "PLM"
    assert by["ZZ-GIZMO"]["suggest"] is None
