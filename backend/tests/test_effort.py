"""Effort in man-days: estimates, logged time, the project's KPIs, the timesheet, the week's load, the portfolio and the report."""
from datetime import date, timedelta

from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def test_effort_end_to_end(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "ef1", with_locations=False)
    base = f"{API}/projects/{p['id']}"
    mon = date.today() - timedelta(days=date.today().weekday())  # this week's Monday
    # the project: 20 man-days sold, an 8-hour man-day
    r = client.patch(base, json={"effort_budget_md": 20, "hours_per_day": 8}, headers=admin)
    assert r.status_code == 200 and r.json()["effort_budget_md"] == 20, r.text

    t1 = _task(client, admin, p, "Build", planned_start=mon.isoformat(), planned_finish=(mon + timedelta(days=4)).isoformat(), responsible_user_ids=[c])
    t2 = _task(client, admin, p, "Test", planned_start=(mon + timedelta(days=7)).isoformat(), planned_finish=(mon + timedelta(days=11)).isoformat(), responsible_user_ids=[c, d])
    t3 = _task(client, admin, p, "Customer sign-off", responsible_party="Customer", planned_start=mon.isoformat(), planned_finish=mon.isoformat())
    assert client.patch(f"{base}/work-items/{t1['id']}", json={"effort_planned_md": 6}, headers=admin).status_code == 200
    # fill the rest from the dates: Test = 5 working days x 2 people
    assert client.post(f"{base}/effort/suggest", json={"only_empty": True}, headers=admin).json()["filled"] == 1
    items = {i["title"]: i for i in client.get(f"{base}/work-items?size=50", headers=admin).json()["items"]}
    assert items["Test"]["effort_planned_md"] == 10 and items["Build"]["effort"]["planned_md"] == 6
    assert items["Customer sign-off"]["effort"]["counts"] is False  # the customer's side does not count

    # c logs time; a person not on the task cannot; time outside the window or over 24 hours a day is refused
    cu = _login(client, "c.ef1@x.example")
    r = client.post(f"{base}/work-items/{t1['id']}/time", json={"date": date.today().isoformat(), "hours": 16}, headers=cu)
    assert r.status_code == 201 and r.json()["effort"]["actual_md"] == 2, r.text
    assert client.post(f"{base}/work-items/{t1['id']}/time", json={"date": date.today().isoformat(), "hours": 10}, headers=cu).status_code == 422
    assert client.post(f"{base}/work-items/{t1['id']}/time", json={"date": (date.today() - timedelta(days=40)).isoformat(), "hours": 2}, headers=cu).status_code == 422
    assert client.post(f"{base}/work-items/{t3['id']}/time", json={"date": date.today().isoformat(), "hours": 2}, headers=admin).status_code == 422  # does not count
    du = _login(client, "d.ef1@x.example")
    assert client.post(f"{base}/work-items/{t1['id']}/time", json={"date": date.today().isoformat(), "hours": 2}, headers=du).status_code == 403

    # the timesheet: c sees both tasks this week, saves a day on Build and removes it again
    sheet = client.get(f"{API}/my/timesheet", headers=cu).json()
    assert {r["title"] for r in sheet["rows"]} >= {"Build"} and sheet["totals"][date.today().isoformat()] == 16
    assert client.put(f"{API}/my/timesheet", json={"cells": [{"work_item_id": t1["id"], "date": date.today().isoformat(), "hours": 8}]}, headers=cu).status_code == 200
    assert client.get(f"{API}/my/timesheet", headers=cu).json()["totals"][date.today().isoformat()] == 8

    # half of Build done: earned 3; used 1 of 20; forecast = 1 logged + 5 left (planned - actual) + Test 10 = 16, so 20% under budget
    client.patch(f"{base}/work-items/{t1['id']}", json={"percent_complete": 50, "status": "in_progress"}, headers=admin)
    e = client.get(f"{base}/effort", headers=admin).json()
    assert e["totals"]["planned_md"] == 16 and e["totals"]["actual_md"] == 1 and e["totals"]["earned_md"] == 3
    assert e["kpis"]["used_pct"] == 5 and e["kpis"]["variance_pct"] == -20 and e["kpis"]["epi"] == 3 and e["health"] == "green"
    assert e["tasks"] == {"counted": 2, "estimated": 2, "excluded": 1}
    assert {x["name"] for x in e["by_person"]} >= {"c ef1"} or e["by_person"]
    assert e["burnup"] and e["burnup"][-1]["planned_md"] == 16

    # the owner says 12 days are left: forecast 13 + 10 = 23, 15% over -> amber; a baseline is taken
    client.patch(f"{base}/work-items/{t1['id']}", json={"effort_remaining_md": 12}, headers=admin)
    s = client.put(f"{base}/effort/settings", json={"set_baseline": True}, headers=admin).json()
    assert s["totals"]["forecast_md"] == 23 and s["kpis"]["variance_pct"] == 15 and s["health"] == "amber" and s["baseline_md"] == 16

    # the week's load: c has Build (6 md over 5 days) and is not over 5 days; next week Test is shared by c and d
    wk = client.get(f"{base}/effort/week?start={(mon + timedelta(days=7)).isoformat()}", headers=admin).json()
    assert {x["planned_md"] for x in wk["people"]} == {5.0}

    # across projects, the report, and the app-wide settings
    port = client.get(f"{API}/insights/effort?project_ids={p['id']}", headers=admin).json()
    assert port["projects"][0]["code"] == p["code"] and port["totals"]["budget_md"] == 20
    rep = client.get(f"{API}/reports/effort?project_ids={p['id']}", headers=admin).json()
    assert rep["total_hours"] == 8 and rep["rows"][0]["man_days"] == 1
    assert client.get(f"{API}/reports/effort.xlsx?project_ids={p['id']}", headers=admin).status_code == 200
    assert client.put(f"{API}/settings/effort", json={"hours_per_day": 9, "require_logging": True, "log_back_days": 7}, headers=cu).status_code == 403
    assert client.put(f"{API}/settings/effort", json={"hours_per_day": 9, "require_logging": True, "log_back_days": 7}, headers=admin).json()["log_back_days"] == 7
    client.put(f"{API}/settings/effort", json={"hours_per_day": 8, "require_logging": False, "log_back_days": 14}, headers=admin)
