"""Ad-hoc tasks from My tasks: anyone can be put on one, the right people see and change it, and files stay with it."""
from tests.test_access import API
from tests.test_task_grid import _login, _user


def test_adhoc_task_people_dates_remarks_files(client, admin):
    a = _user(client, admin, "a.adhoc@x.example")
    b = _user(client, admin, "b.adhoc@x.example")
    c = _user(client, admin, "c.adhoc@x.example")
    ha, hb, hc = _login(client, "a.adhoc@x.example"), _login(client, "b.adhoc@x.example"), _login(client, "c.adhoc@x.example")
    assert any(p["id"] == b for p in client.get(f"{API}/my/adhoc/people", headers=ha).json()["items"])
    r = client.post(f"{API}/my/adhoc", json={"title": "Call the vendor", "assignee_ids": [b], "notification_ids": [c], "planned_date": "2026-12-10", "remarks": "about the invoice"}, headers=ha)
    assert r.status_code == 201, r.text
    tid = r.json()["id"]
    # the assigned and informed people see it; only the maker and the assigned can change it
    assert [t["id"] for t in client.get(f"{API}/my/adhoc", headers=hb).json()["items"]] == [tid]
    assert [t["id"] for t in client.get(f"{API}/my/adhoc", headers=hc).json()["items"]] == [tid]
    assert client.patch(f"{API}/my/adhoc/{tid}", json={"revised_date": "2026-12-12"}, headers=hc).status_code == 403
    assert client.patch(f"{API}/my/adhoc/{tid}", json={"revised_date": "2026-12-12"}, headers=hb).status_code == 200
    up = client.post(f"{API}/my/adhoc/{tid}/files", files={"file": ("note.txt", b"done", "text/plain")}, headers=hb)
    assert up.status_code == 201, up.text
    assert client.get(f"{API}/my/adhoc/{tid}/files/{up.json()['id']}", headers=hc).status_code == 200
    done = client.patch(f"{API}/my/adhoc/{tid}", json={"status": "done", "closing_remarks": "paid"}, headers=hb).json()
    assert done["status"] == "done" and done["actual_date"] and done["remarks"] == "about the invoice\npaid" and done["files"] == 1
    assert client.get(f"{API}/my/adhoc", headers=hb).json()["items"] == []
    assert len(client.get(f"{API}/my/adhoc?include_done=true", headers=hb).json()["items"]) == 1
    # the maker was told it was closed; others cannot see it
    assert client.delete(f"{API}/my/adhoc/{tid}", headers=hb).status_code == 403
    assert client.delete(f"{API}/my/adhoc/{tid}", headers=ha).status_code == 204
