"""The hierarchy tree: who reports to whom inside a team."""
from tests.test_access import API
from tests.test_task_grid import _user


def test_team_reports_to_is_kept_and_only_points_up(client, admin):
    a, b, c, d = (_user(client, admin, f"{n}.tree@x.example") for n in "abcd")
    body = {"name": "Tree team", "levels": [
        {"name": "Top", "user_ids": [a]},
        {"name": "Mid", "user_ids": [b, c], "reports_to": {b: a, c: a}},
        {"name": "Devs", "user_ids": [d], "reports_to": {d: c}},
    ]}
    t = client.post(f"{API}/hierarchy/teams", json=body, headers=admin)
    assert t.status_code == 201, t.text
    lv = t.json()["levels"]
    assert lv[0]["members"][0]["reports_to"] is None
    assert {m["id"]: m["reports_to"] for m in lv[1]["members"]} == {b: a, c: a}
    assert lv[2]["members"][0]["reports_to"] == c
    # a person cannot report to someone on their own level, or to someone below
    bad = {"name": "Tree team", "levels": [
        {"name": "Top", "user_ids": [a]},
        {"name": "Mid", "user_ids": [b, c], "reports_to": {b: c}},
        {"name": "Devs", "user_ids": [d], "reports_to": {d: d}},
    ]}
    r = client.put(f"{API}/hierarchy/teams/{t.json()['id']}", json=bad, headers=admin)
    assert r.status_code == 200, r.text
    lv = r.json()["levels"]
    assert all(m["reports_to"] is None for m in lv[1]["members"]) and lv[2]["members"][0]["reports_to"] is None
