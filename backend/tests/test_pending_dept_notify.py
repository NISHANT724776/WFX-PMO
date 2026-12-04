"""Pending items: the WFX department an item is pending with, and a manual reminder before it falls overdue."""
from datetime import date, timedelta

from test_phase2 import get, setup_project

API = "/api/v1"


def test_department_and_reminder(client, admin):
    pid, _ = setup_project(client, admin)
    r = client.post(f"{API}/departments", json={"code": "QA-PD", "name": "Quality"}, headers=admin)
    assert r.status_code in (200, 201), r.text
    dep = r.json()["id"]
    due = (date.today() + timedelta(days=3)).isoformat()

    # a department only goes with WFX
    r = client.post(f"{API}/projects/{pid}/pending-items", json={"pending_with": "customer", "description": "Sign the scope", "department_id": dep}, headers=admin)
    assert r.status_code == 422
    r = client.post(f"{API}/projects/{pid}/pending-items", json={"pending_with": "wfx", "description": "Test the size grid", "department_id": dep, "original_target_date": due}, headers=admin)
    assert r.status_code == 201, r.text
    iid = r.json()["id"]
    assert r.json()["department_name"] == "Quality"
    page = get(client, admin, f"/projects/{pid}/pending-items")
    assert any(d["id"] == dep for d in page["departments"])
    assert [i["id"] for i in get(client, admin, f"/projects/{pid}/pending-items?department_id={dep}")["items"]] == [iid]

    # moving it to the customer drops the department; the grid can set it back with WFX
    act = lambda body: client.post(f"{API}/projects/{pid}/pending-items/actions", json=body, headers=admin)  # noqa: E731
    assert act({"ids": [iid], "action": "update", "pending_with": "customer"}).status_code == 200
    assert get(client, admin, f"/projects/{pid}/pending-items/{iid}")["department_id"] is None
    assert act({"ids": [iid], "action": "update", "pending_with": "wfx", "department_id": dep}).status_code == 200
    assert get(client, admin, f"/projects/{pid}/pending-items/{iid}")["department_name"] == "Quality"

    # remind someone on the project now, three days before it is due
    team = get(client, admin, f"/projects/{pid}/team")["items"]
    assert team, "the project needs someone on it"
    uid = team[0]["id"]
    r = client.post(f"{API}/projects/{pid}/pending-items/{iid}/notify", json={"user_ids": [uid], "message": "Please finish by Friday"}, headers=admin)
    assert r.status_code == 200, r.text
    assert r.json()["sent"] == 1 and r.json()["item"]["notify_count"] == 1 and r.json()["item"]["last_notified_at"]
    assert "Reminder sent to" in r.json()["item"]["remarks"]
    # someone outside the project cannot be picked; a closed item cannot be reminded about
    assert client.post(f"{API}/projects/{pid}/pending-items/{iid}/notify", json={"user_ids": ["00000000-0000-0000-0000-000000000001"]}, headers=admin).status_code == 422
    assert act({"ids": [iid], "action": "close"}).status_code == 200
    assert client.post(f"{API}/projects/{pid}/pending-items/{iid}/notify", json={"user_ids": [uid]}, headers=admin).status_code == 422
