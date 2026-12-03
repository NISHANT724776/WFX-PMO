"""Every kind Quick add (and the + Add button on each project tab) can create, with the exact body the form sends."""
from datetime import date

from tests.test_access import API, mk_customer, mk_project


def test_every_quick_add_kind_is_accepted(client, admin):
    p = mk_project(client, admin, mk_customer(client, admin, "QAK"), "QAK1")
    b = f"{API}/projects/{p['id']}"
    bodies = {
        "/phases": {"name": "QA phase"},
        "/pending-items": {"pending_with": "customer", "description": "Size chart from the customer", "owner_name": None, "original_target_date": None, "product_id": None, "status": "not_started"},
        "/register": {"kind": "risk", "title": "Key user on leave", "description": None, "impact": "high", "likelihood": "medium", "due_date": None},
        "/records/uat-defects": {"title": "Totals wrong on the PO print", "defect_ref": None, "severity": "medium", "status": "open", "owner_name": None, "target_date": None, "raised_on": date.today().isoformat(), "product_id": None},
        "/records/requirements": {"description": "Multi-currency costing", "brd_serial": None, "module": None, "responsibility": None},
        "/records/helpdesk-items": {"description": "Reset user access", "external_id": None, "category": None, "responsibility": None, "target_date": None},
        "/records/gap-specifications": {"description": "Size curve mapping", "module": None, "team": None, "priority": None, "responsibility": None},
        "/records/scope-decisions": {"customer_feedback": "Add a vendor portal", "original_scope": None, "decision_owner": None, "approval_status": "pending"},
    }
    for path, body in bodies.items():
        r = client.post(b + path, json=body, headers=admin)
        assert r.status_code in (200, 201), (path, r.text)
    for kind in ("issue", "decision", "assumption"):
        assert client.post(b + "/register", json={"kind": kind, "title": f"A {kind}", "description": None, "impact": None, "likelihood": None, "due_date": None}, headers=admin).status_code == 201
    # a file for the whole project
    r = client.post(b + "/attachments", data={"entity_type": "project", "entity_id": p["id"]}, files={"file": ("minutes.txt", b"minutes", "text/plain")}, headers=admin)
    assert r.status_code == 201, r.text
    files = client.get(b + "/attachment-summary", headers=admin).json()["items"]
    assert any(f["filename"] == "minutes.txt" and f["where"] == "Project" for f in files)
    other = mk_project(client, admin, mk_customer(client, admin, "QAL"), "QAL1")
    assert client.post(b + "/attachments", data={"entity_type": "project", "entity_id": other["id"]}, files={"file": ("x.txt", b"x", "text/plain")}, headers=admin).status_code == 404
