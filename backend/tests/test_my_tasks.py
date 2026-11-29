"""My tasks across projects, and the e-mail status / test endpoints."""
from datetime import date, timedelta

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task, _user


def test_my_tasks_groups_by_due_date_across_projects_and_respects_access(client, admin):
    p1, (a1, b1, c1, d1), _ = _project(client, admin, "mt1", with_locations=False)
    p2, (a2, b2, c2, d2), _ = _project(client, admin, "mt2", with_locations=False)
    today = date.today()
    # c1 is on project 1 only; give them tasks in different buckets
    late = _task(client, admin, p1, "Late one", planned_start=(today - timedelta(days=20)).isoformat(), planned_finish=(today - timedelta(days=10)).isoformat(), responsible_user_ids=[c1])
    soon = _task(client, admin, p1, "Soon one", planned_start=today.isoformat(), planned_finish=(today + timedelta(days=3)).isoformat(), notification_user_ids=[c1], responsible_user_ids=[d1])
    far = _task(client, admin, p1, "Far one", planned_start=today.isoformat(), planned_finish=(today + timedelta(days=60)).isoformat(), responsible_user_ids=[c1])
    nodate = _task(client, admin, p1, "Undated one", responsible_user_ids=[c1])
    _task(client, admin, p1, "Not mine", responsible_user_ids=[d1])
    _task(client, admin, p2, "Other project", responsible_user_ids=[c2])
    me = _login(client, "c.mt1@x.example")
    r = client.get(f"{API}/my/tasks", headers=me)
    assert r.status_code == 200, r.text
    d = r.json()
    by = {i["title"]: i for i in d["items"]}
    assert set(by) == {"Late one", "Soon one", "Far one", "Undated one"}  # not other people's tasks, not a project I cannot open
    assert by["Late one"]["bucket"] == "overdue" and by["Late one"]["days_late"] > 0 and "responsible" in by["Late one"]["roles"]
    assert by["Soon one"]["bucket"] == "upcoming" and "notification" in by["Soon one"]["roles"]
    assert by["Far one"]["bucket"] == "later" and by["Undated one"]["bucket"] == "nodate"
    assert d["counts"] == {"overdue": 1, "today": 0, "upcoming": 1, "later": 1, "nodate": 1} and d["total"] == 4
    assert [i["bucket"] for i in d["items"]] == ["overdue", "upcoming", "later", "nodate"]  # soonest first
    assert all(i["project"]["code"] for i in d["items"])
    # closing a task takes it off the list unless done tasks are asked for
    client.patch(f"{API}/projects/{p1['id']}/work-items/{late['id']}", json={"status": "done"}, headers=admin)
    assert "Late one" not in {i["title"] for i in client.get(f"{API}/my/tasks", headers=me).json()["items"]}
    assert "Late one" in {i["title"] for i in client.get(f"{API}/my/tasks?include_done=true", headers=me).json()["items"]}
    assert far and soon and nodate


def test_email_status_and_test_endpoint_are_admin_only_and_report_the_result(client, admin):
    s = client.get(f"{API}/notifications/email-status", headers=admin)
    assert s.status_code == 200 and set(s.json()) == {"configured", "host", "port", "from", "login"} and "password" not in str(s.json()).lower()
    r = client.post(f"{API}/notifications/test-email", json={"to": "someone@x.example"}, headers=admin)
    assert r.status_code == 200 and r.json()["status"] in ("sent", "failed", "not_configured")
    assert client.post(f"{API}/notifications/test-email", json={"to": "not-an-address"}, headers=admin).status_code == 422
    u = _user(client, admin, "plain.mt@x.example")
    assert u
    plain = _login(client, "plain.mt@x.example")
    assert client.get(f"{API}/notifications/email-status", headers=plain).status_code == 403
    assert client.post(f"{API}/notifications/test-email", json={"to": "a@b.example"}, headers=plain).status_code == 403
