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
    assert set(by) == {"Late one", "Far one", "Undated one"}  # work he only follows ("Soon one") is not in My tasks;  # not other people's tasks, not a project I cannot open
    assert by["Late one"]["bucket"] == "overdue" and by["Late one"]["days_late"] > 0 and "responsible" in by["Late one"]["roles"]
    assert by["Far one"]["bucket"] == "later" and by["Undated one"]["bucket"] == "nodate"
    assert d["counts"] == {"overdue": 1, "today": 0, "upcoming": 0, "later": 1, "nodate": 1} and d["total"] == 3
    assert [i["bucket"] for i in d["items"]] == ["overdue", "later", "nodate"]  # soonest first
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


def test_done_and_the_actual_dates_go_together(client, admin):
    p, _, _ = _project(client, admin, "dn1", with_locations=False)
    today = date.today().isoformat()
    t = _task(client, admin, p, "Finish me", planned_start=(date.today() - timedelta(days=5)).isoformat(), planned_finish=today)
    url = f"{API}/projects/{p['id']}/work-items/{t['id']}"
    # ticking it done fills the actual finish with today, and the actual start from the plan
    r = client.patch(url, json={"status": "done"}, headers=admin).json()
    assert r["status_category"] == "done" and r["actual_finish"] == today and r["actual_start"]
    # taking it off done clears the finish again
    r = client.patch(url, json={"status": "not_started"}, headers=admin).json()
    assert r["status_category"] != "done" and r["actual_finish"] is None
    # typing an actual finish marks it done
    r = client.patch(url, json={"actual_finish": today}, headers=admin).json()
    assert r["status_category"] == "done" and r["actual_start"]
    # clearing the finish takes it off done
    r = client.patch(url, json={"actual_finish": None}, headers=admin).json()
    assert r["status_category"] != "done"


def test_progress_flows_up_and_a_task_waits_for_what_it_depends_on(client, admin):
    p, _, _ = _project(client, admin, "fl1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    ms = _task(client, admin, p, "Milestone A", kind="milestone")
    t1 = _task(client, admin, p, "Task one", parent_id=ms["id"])
    t2 = _task(client, admin, p, "Task two", parent_id=ms["id"])
    get = lambda i: next(x for x in client.get(f"{base}/work-items?size=200", headers=admin).json()["items"] if x["id"] == i["id"])
    # a task cannot be completed while the task it waits for is open
    assert client.post(f"{base}/work-items/{t2['id']}/dependencies", json={"predecessor_id": t1["id"]}, headers=admin).status_code == 201
    r = client.patch(f"{base}/work-items/{t2['id']}", json={"status": "done"}, headers=admin)
    assert r.status_code == 422 and "Task one" in r.text
    assert get(t2)["status_category"] != "done"
    # finishing the first starts its milestone; finishing both completes the milestone, with dates filled
    assert client.patch(f"{base}/work-items/{t1['id']}", json={"status": "done"}, headers=admin).status_code == 200
    assert get(ms)["status_category"] == "in_progress"
    assert client.patch(f"{base}/work-items/{t2['id']}", json={"status": "done"}, headers=admin).status_code == 200
    m = get(ms)
    assert m["status_category"] == "done" and m["actual_finish"]
    # reopening a task reopens the milestone
    assert client.patch(f"{base}/work-items/{t2['id']}", json={"status": "in_progress"}, headers=admin).status_code == 200
    assert get(ms)["status_category"] == "in_progress"
    # detail lines drive the task: all lines done -> task done
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "status", "label": "Status", "type": "select", "options": ["Open", "Done"]}]
    assert client.put(f"{base}/work-items/{t1['id']}/details", json={"title": "Lines", "columns": cols}, headers=admin).status_code == 200
    r1 = client.post(f"{base}/work-items/{t1['id']}/details/rows", json={"data": {"item": "a", "status": "Open"}}, headers=admin).json()
    r2 = client.post(f"{base}/work-items/{t1['id']}/details/rows", json={"data": {"item": "b", "status": "Open"}}, headers=admin).json()
    assert client.patch(f"{base}/work-items/{t1['id']}/details/rows/{r1['id']}", json={"data": {"status": "Done"}}, headers=admin).status_code == 200
    assert get(t1)["status_category"] == "in_progress"
    assert client.patch(f"{base}/work-items/{t1['id']}/details/rows/{r2['id']}", json={"data": {"status": "Done"}}, headers=admin).status_code == 200
    assert get(t1)["status_category"] == "done" and get(t1)["actual_finish"]


def test_every_detail_line_can_be_ticked_done_even_without_a_status_column(client, admin):
    p, _, _ = _project(client, admin, "tk1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    t = _task(client, admin, p, "Gap list")
    cols = [{"key": "no", "label": "S.NO.", "type": "text"}, {"key": "issue", "label": "Issue", "type": "text"}]
    assert client.put(f"{base}/work-items/{t['id']}/details", json={"title": "Gaps", "columns": cols}, headers=admin).status_code == 200
    ids = [client.post(f"{base}/work-items/{t['id']}/details/rows", json={"data": {"no": str(i)}}, headers=admin).json()["id"] for i in (1, 2)]
    get = lambda: next(x for x in client.get(f"{base}/work-items?size=200", headers=admin).json()["items"] if x["id"] == t["id"])
    tick = lambda rid, on: client.patch(f"{base}/work-items/{t['id']}/details/rows/{rid}", json={"data": {"_done": on, "_done_on": "2026-11-30" if on else None}}, headers=admin)
    r = tick(ids[0], True)
    assert r.status_code == 200 and get()["status_category"] == "in_progress"
    assert tick(ids[1], True).status_code == 200
    assert get()["status_category"] == "done" and get()["actual_finish"]
    assert tick(ids[1], False).status_code == 200 and get()["status_category"] == "in_progress"
    rows = client.get(f"{base}/work-items/{t['id']}/details", headers=admin).json()["rows"]
    assert [bool(x["data"].get("_done")) for x in rows] == [True, False]


def test_a_grid_can_name_any_date_column_as_the_completion_date(client, admin):
    p, _, _ = _project(client, admin, "dd1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    t = _task(client, admin, p, "Named dates")
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "d1", "label": "Planned", "type": "date"}, {"key": "d2", "label": "Handed to customer", "type": "date", "done_date": True}, {"key": "d3", "label": "Other", "type": "date", "done_date": True}]
    r = client.put(f"{base}/work-items/{t['id']}/details", json={"title": "G", "columns": cols}, headers=admin)
    assert r.status_code == 200
    got = client.get(f"{base}/work-items/{t['id']}/details", headers=admin).json()["columns"]
    assert [c["key"] for c in got if c.get("done_date")] == ["d2"]  # only one, the first named


def test_closing_remarks_are_added_to_the_earlier_ones(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "clo")
    t = _task(client, admin, p, "Close me", responsible_user_ids=[c], remarks="First note")
    cu = _login(client, "c.clo@x.example")
    r = client.patch(f"{API}/projects/{p['id']}/my-work/{t['id']}", json={"status": "done", "percent_complete": 100, "remarks": "Signed off by the customer"}, headers=cu)
    assert r.status_code == 200, r.text
    got = client.get(f"{API}/projects/{p['id']}/work-items/{t['id']}", headers=admin).json()
    assert got["remarks"] == "First note" + chr(10) + "Signed off by the customer" and got["status_category"] == "done"
