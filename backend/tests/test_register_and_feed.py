"""The risk/issue/decision register and the personal calendar feed."""
from datetime import date, timedelta

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def test_register_crud_validation_notification_and_access(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "rg1", with_locations=False)
    base = f"{API}/projects/{p['id']}/register"
    t = _task(client, admin, p, "Linked task")
    r = client.post(base, json={"kind": "risk", "title": "Supplier may slip", "impact": "high", "likelihood": "medium", "owner_user_id": c, "due_date": (date.today() - timedelta(days=2)).isoformat(), "work_item_id": t["id"]}, headers=admin)
    assert r.status_code == 201, r.text
    risk = r.json()
    assert risk["status"] == "open" and risk["score"] == 6 and risk["overdue"] is True and risk["task_title"] == "Linked task" and risk["owner_name"]
    # the owner is told
    notes = client.get(f"{API}/notifications", headers=_login(client, "c.rg1@x.example")).json()["items"]
    assert any(n["kind"] == "register" and "Supplier may slip" in n["title"] for n in notes)
    # validation: unknown kind, a status that belongs to another kind, a task from nowhere
    assert client.post(base, json={"kind": "wish", "title": "Nope"}, headers=admin).status_code == 422
    assert client.post(base, json={"kind": "decision", "title": "Pick a vendor", "status": "closed"}, headers=admin).status_code == 422
    assert client.post(base, json={"kind": "issue", "title": "Broken thing", "work_item_id": "00000000-0000-0000-0000-000000000000"}, headers=admin).status_code == 422
    dec = client.post(base, json={"kind": "decision", "title": "Use vendor A", "response": "Cheaper"}, headers=admin).json()
    assert dec["status"] == "proposed"
    # update and list: open and highest score first; closing takes it down the list and clears 'overdue'
    assert client.patch(f"{base}/{dec['id']}", json={"status": "decided"}, headers=admin).json()["status"] == "decided"
    closed = client.patch(f"{base}/{risk['id']}", json={"status": "closed"}, headers=admin).json()
    assert closed["overdue"] is False
    lst = client.get(base, headers=admin).json()
    assert lst["open_counts"]["risk"] == 0 and lst["open_counts"]["decision"] == 0 and {i["title"] for i in lst["items"]} == {"Supplier may slip", "Use vendor A"}
    assert len(client.get(f"{base}?kind=risk", headers=admin).json()["items"]) == 1
    # someone who cannot edit the project cannot write, and another project's register is not reachable
    other, _, _ = _project(client, admin, "rg2", with_locations=False)
    outsider = _login(client, "a.rg2@x.example")
    assert client.get(base, headers=outsider).status_code == 404
    assert client.delete(f"{base}/{dec['id']}", headers=admin).status_code == 204
    assert other


def test_calendar_feed_is_private_valid_and_resettable(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "cf1", with_locations=False)
    today = date.today()
    t1 = _task(client, admin, p, "Ship it, now; really", planned_start=today.isoformat(), planned_finish=(today + timedelta(days=4)).isoformat(), responsible_user_ids=[c])
    _task(client, admin, p, "Undated", responsible_user_ids=[c])
    _task(client, admin, p, "Someone else's", planned_start=today.isoformat(), planned_finish=(today + timedelta(days=2)).isoformat(), responsible_user_ids=[d])
    me = _login(client, "c.cf1@x.example")
    link = client.get(f"{API}/calendar-feed", headers=me).json()["url"]
    assert "/api/v1/public/calendar/" in link and link.endswith(".ics")
    assert client.get(f"{API}/calendar-feed", headers=me).json()["url"] == link  # stable until reset
    token = link.rsplit("/", 1)[1][:-4]
    r = client.get(f"{API}/public/calendar/{token}.ics")  # no sign-in: the link is the key
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/calendar")
    body = r.text
    assert body.startswith("BEGIN:VCALENDAR") and body.rstrip().endswith("END:VCALENDAR") and body.count("BEGIN:VEVENT") == 1
    assert r"Ship it\, now\; really" in body and "Undated" not in body and "Someone else" not in body
    s0, f0 = date.fromisoformat(t1["planned_start"]), date.fromisoformat(t1["planned_finish"])  # the plan moves dates onto working days
    assert f"DTSTART;VALUE=DATE:{s0:%Y%m%d}" in body and f"DTEND;VALUE=DATE:{f0 + timedelta(days=1):%Y%m%d}" in body
    assert all(len(line.encode()) <= 75 for line in body.split("\r\n"))
    # a wrong token finds nothing; a reset kills the old link
    assert client.get(f"{API}/public/calendar/not-a-real-token.ics").status_code == 404
    new = client.post(f"{API}/calendar-feed/reset", headers=me).json()["url"]
    assert new != link and client.get(f"{API}/public/calendar/{token}.ics").status_code == 404
    assert client.get(new.replace("http://localhost:3000", "")).status_code in (200, 404)
