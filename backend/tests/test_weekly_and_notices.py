from datetime import date

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def test_weekly_mail_and_delay_notices(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "wkm")
    assert client.patch(f"{API}/projects/{p['id']}", json={"status": "ACTIVE"}, headers=admin).status_code == 200
    _task(client, admin, p, "Very late", planned_start="2020-01-06", planned_finish="2020-01-10", responsible_user_ids=[c])
    r = client.post(f"{API}/notifications/weekly/run", json={"as_of": "2020-01-14", "dry_run": False}, headers=admin)
    assert r.status_code == 200, r.text
    assert any(m["overdue"] == 1 for m in r.json()["mails"])
    r = client.post(f"{API}/notifications/delay-notices/run", json={"as_of": "2020-01-20", "dry_run": False}, headers=admin)
    assert r.status_code == 200, r.text
    sent = r.json()["sent"]
    assert sent and all(s["days"] == 5 for s in sent)  # 8 working days late: the 5-day stage is the one sent
    again = client.post(f"{API}/notifications/delay-notices/run", json={"as_of": "2020-01-21", "dry_run": False}, headers=admin).json()
    assert again["sent"] == []  # once per task
    cu = _login(client, "c.wkm@x.example")
    assert "Your week" in str(client.get(f"{API}/notifications", headers=cu).json())
