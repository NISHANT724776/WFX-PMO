"""A detail row's person is told, and its planned date moves the task and the tasks that follow it."""
from datetime import date

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def test_row_person_notified_and_dates_roll_up(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "rol")
    pid = p["id"]
    t1 = _task(client, admin, p, "Sign off", planned_start="2031-03-03", planned_finish="2031-03-07")
    t2 = _task(client, admin, p, "Build", planned_start="2031-03-10", planned_finish="2031-03-14")
    cols = [{"key": "item", "label": "Item", "type": "text"}, {"key": "who", "label": "Responsibility", "type": "person"},
            {"key": "planned", "label": "Planned date", "type": "date"}]
    assert client.put(f"{API}/projects/{pid}/work-items/{t1['id']}/details", json={"title": "D", "columns": cols}, headers=admin).status_code == 200
    r = client.post(f"{API}/projects/{pid}/work-items/{t2['id']}/dependencies", json={"predecessor_id": t1["id"], "lag_days": 0}, headers=admin)
    assert r.status_code == 201, r.text
    r = client.post(f"{API}/projects/{pid}/work-items/{t1['id']}/details/rows", json={"data": {"item": "Scope", "who": c, "planned": "2031-03-05"}}, headers=admin)
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    cu = _login(client, "c.rol@x.example")
    mine = client.get(f"{API}/my/detail-items", headers=cu).json()
    assert mine["open"] == 1 and mine["items"][0]["item"] == "Scope"
    notes = client.get(f"{API}/notifications", headers=cu).json()
    assert "Detail item assigned" in str(notes)
    r2 = client.patch(f"{API}/projects/{pid}/work-items/{t1['id']}/details/rows/{rid}", json={"data": {"planned": "2031-03-24"}}, headers=admin)
    assert r2.status_code == 200, r2.text
    imp = r2.json()["impact"]
    assert imp and imp["applied"] and imp["finish"] == "2031-03-24" and imp["moved"]
    got = client.get(f"{API}/projects/{pid}/work-items/{t2['id']}", headers=admin).json()
    start = got.get("revised_start") or got.get("planned_start")
    assert date.fromisoformat(start[:10]) >= date(2031, 3, 24)
