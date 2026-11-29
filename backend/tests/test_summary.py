from tests.test_access import API
from tests.test_task_grid import _project, _task


def test_summary_and_attachment_summary(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "sum")
    pid = p["id"]
    _task(client, admin, p, "Late one", planned_start="2020-01-06", planned_finish="2020-01-10", responsible_user_ids=[c])
    _task(client, admin, p, "Future", planned_start="2031-03-03", planned_finish="2031-03-07")
    r = client.get(f"{API}/projects/{pid}/summary", headers=admin)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["counts"]["total"] == 2 and j["counts"]["late"] == 1 and j["health"] in ("amber", "red")
    assert j["late"][0]["title"] == "Late one" and j["people"][0]["late"] == 1
    r = client.get(f"{API}/projects/{pid}/attachment-summary", headers=admin)
    assert r.status_code == 200 and r.json()["total"] == 0
