"""Automation rules: when a task changes, tell people or flag a risk."""
from datetime import date, timedelta

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def _titles(client, headers):
    return [n["title"] for n in client.get(f"{API}/notifications", headers=headers).json()["items"]]


def test_rules_fire_on_status_and_date_changes_and_never_break_the_edit(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "ru1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    # the next Monday (today when it is one): the dates below then fall on working days, whichever weekday the suite runs on (weekend dates move to Monday)
    today = date.today() + timedelta(days=(7 - date.today().weekday()) % 7)
    t = _task(client, admin, p, "Build the interface", planned_start=today.isoformat(), planned_finish=(today + timedelta(days=10)).isoformat(), responsible_user_ids=[c])

    # validation
    assert client.post(f"{base}/rules", json={"name": "x1", "trigger": "never", "action": "notify", "params": {"user_ids": [b]}}, headers=admin).status_code == 422
    assert client.post(f"{base}/rules", json={"name": "Tell nobody", "trigger": "status_changed", "action": "notify", "params": {"user_ids": []}}, headers=admin).status_code == 422
    other, (a2, *_), _ = _project(client, admin, "ru2", with_locations=False)
    r = client.post(f"{base}/rules", json={"name": "Outsider", "trigger": "status_changed", "action": "notify", "params": {"user_ids": [a2]}}, headers=admin)
    assert r.status_code == 422 and "not on this project" in r.text  # says who and why
    assert client.post(f"{base}/rules", json={"name": "Bad days", "trigger": "finish_moved_later", "condition": {"min_days": 0}, "action": "flag_risk"}, headers=admin).status_code == 422
    assert other

    blocked = client.post(f"{base}/rules", json={"name": "Blocked: tell the PM", "trigger": "status_changed", "condition": {"to_category": "blocked"}, "action": "notify", "params": {"user_ids": [b], "message": "Please step in."}}, headers=admin)
    slip = client.post(f"{base}/rules", json={"name": "Date slipped", "trigger": "finish_moved_later", "condition": {"min_days": 5}, "action": "flag_risk", "params": {"title": "Date slipped"}}, headers=admin)
    assert blocked.status_code == 201 and slip.status_code == 201, (blocked.text, slip.text)

    # a status that is not 'blocked' does nothing; 'blocked' tells b (not the person who made the change)
    client.patch(f"{base}/work-items/{t['id']}", json={"status": "in_progress"}, headers=admin)
    assert not any("Blocked: tell the PM" in x for x in _titles(client, _login(client, "b.ru1@x.example")))
    r = client.patch(f"{base}/work-items/{t['id']}", json={"status": "blocked"}, headers=admin)
    assert r.status_code == 200 and r.json()["status_raw"] == "Blocked"
    mine = client.get(f"{API}/notifications", headers=_login(client, "b.ru1@x.example")).json()["items"]
    n = next(x for x in mine if x["kind"] == "rule")
    assert "Blocked: tell the PM: Build the interface" == n["title"] and "Blocked" in n["body"] and "Please step in." in n["body"]

    # dates move through approved reschedules: a small move is below the limit, a big one flags one risk (and only one)
    def move(days):
        r = client.post(f"{base}/work-items/{t['id']}/reschedule", json={"finish": (today + timedelta(days=days)).isoformat(), "reason": "Customer delay", "approve": True}, headers=admin)
        assert r.status_code == 200, r.text

    move(11)
    assert client.get(f"{base}/register?kind=risk", headers=admin).json()["items"] == []
    move(25)
    risks = client.get(f"{base}/register?kind=risk", headers=admin).json()["items"]
    assert len(risks) == 1 and risks[0]["title"] == "Date slipped: Build the interface" and risks[0]["work_item_id"] == t["id"] and risks[0]["owner_user_id"] == c
    move(40)
    assert len(client.get(f"{base}/register?kind=risk", headers=admin).json()["items"]) == 1  # not raised twice while the first is open

    # switching a rule off stops it; the run count is kept
    rules = client.get(f"{base}/rules", headers=admin).json()["items"]
    assert {x["name"]: x["run_count"] for x in rules}["Blocked: tell the PM"] == 1
    assert client.patch(f"{base}/rules/{blocked.json()['id']}", json={"enabled": False}, headers=admin).json()["enabled"] is False
    client.patch(f"{base}/work-items/{t['id']}", json={"status": "in_progress"}, headers=admin)
    client.patch(f"{base}/work-items/{t['id']}", json={"status": "blocked"}, headers=admin)
    assert sum(1 for x in client.get(f"{API}/notifications", headers=_login(client, "b.ru1@x.example")).json()["items"] if x["kind"] == "rule") == 1

    # a new task can trigger a rule too, and a rule on another project does not fire here
    client.post(f"{base}/rules", json={"name": "New task alert", "trigger": "task_created", "action": "notify", "params": {"user_ids": [d]}}, headers=admin)
    _task(client, admin, p, "A brand new task")
    assert any("New task alert: A brand new task" in x for x in _titles(client, _login(client, "d.ru1@x.example")))
    assert client.delete(f"{base}/rules/{slip.json()['id']}", headers=admin).status_code == 204
    assert client.get(f"{API}/projects/{other['id']}/rules", headers=admin).json()["items"] == []
