"""Pending grid actions: close, reopen, status and field changes on one or many rows, with the closure date kept in step."""
from datetime import date

from test_phase2 import get, setup_project

API = "/api/v1"


def item(client, hdr, pid, text, **kw):
    r = client.post(f"{API}/projects/{pid}/pending-items", json={"pending_with": "customer", "description": text, **kw}, headers=hdr)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_grid_actions(client, admin):
    pid, _ = setup_project(client, admin)
    a, b = item(client, admin, pid, "Price list from finance"), item(client, admin, pid, "Size charts")
    act = lambda body: client.post(f"{API}/projects/{pid}/pending-items/actions", json=body, headers=admin)  # noqa: E731

    r = act({"ids": [a, b], "action": "close", "note": "Received by mail"})
    assert r.status_code == 200 and r.json()["done"] == 2, r.text
    x = get(client, admin, f"/projects/{pid}/pending-items/{a}")
    assert x["is_closed"] and x["actual_closure_date"] == date.today().isoformat() and "Received by mail" in x["remarks"]
    assert act({"ids": [a], "action": "close"}).json()["skipped"] == 1  # already closed

    assert act({"ids": [a], "action": "reopen"}).status_code == 200
    x = get(client, admin, f"/projects/{pid}/pending-items/{a}")
    assert not x["is_closed"] and x["actual_closure_date"] is None

    assert act({"ids": [a, b], "action": "update", "pending_with": "wfx", "owner_name": "Ravi"}).status_code == 200
    x = get(client, admin, f"/projects/{pid}/pending-items/{a}")
    assert x["pending_with"] == "wfx" and x["owner_name"] == "Ravi"
    assert act({"ids": [a], "action": "update"}).status_code == 422
    assert act({"ids": [a], "action": "close", "closure_date": "2999-01-01"}).status_code == 422  # not in the future

    # setting Done on one row through the status fills the closure date; a single PATCH keeps them in step too
    assert act({"ids": [b], "action": "reopen"}).status_code == 200
    assert act({"ids": [b], "action": "status", "status": "done"}).status_code == 200
    assert get(client, admin, f"/projects/{pid}/pending-items/{b}")["actual_closure_date"] == date.today().isoformat()
    r = client.patch(f"{API}/projects/{pid}/pending-items/{b}", json={"status": "in_progress"}, headers=admin)
    assert r.status_code == 200 and r.json()["actual_closure_date"] is None and not r.json()["is_closed"]
