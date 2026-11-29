"""Phase 9 (step 2): a holiday calendar on each location, picked automatically for a project, and plan dates that skip weekly offs and holidays."""
from tests.test_access import API, mk_customer


def _calendar(client, admin, name, holidays=(), weekly_offs=(5, 6)):
    c = client.post(f"{API}/calendars", json={"name": name, "weekly_offs": list(weekly_offs)}, headers=admin)
    assert c.status_code == 201, c.text
    cal = c.json()
    if holidays:
        r = client.post(f"{API}/calendars/{cal['id']}/holidays", json={"version": cal["version"], "holidays": list(holidays)}, headers=admin)
        assert r.status_code in (200, 201), r.text
        cal = r.json().get("calendar", r.json()) if isinstance(r.json(), dict) else cal
    return cal


def _location(client, admin, name, calendar_id=None):
    r = client.post(f"{API}/locations", json={"name": name, "calendar_id": calendar_id}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def _project(client, admin, cust, locs, primary=None, **extra):
    for loc in locs:
        client.post(f"{API}/customers/{cust['id']}/locations", json={"ids": [loc["id"]]}, headers=admin)
    body = {"customer_id": cust["id"], "name": "Cal", "location_ids": [x["id"] for x in locs], **extra}
    if primary:
        body["primary_location_id"] = primary["id"]
    r = client.post(f"{API}/projects", json=body, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def test_a_location_has_a_holiday_calendar(client, admin):
    cal = _calendar(client, admin, "India holidays")
    loc = _location(client, admin, "Pune", cal["id"])
    assert loc["calendar_id"] == cal["id"] and loc["calendar_name"] == "India holidays"
    bad = client.post(f"{API}/locations", json={"name": "X", "calendar_id": "00000000-0000-0000-0000-000000000001"}, headers=admin)
    assert bad.status_code == 422
    other = _calendar(client, admin, "UAE holidays")
    r = client.patch(f"{API}/locations/{loc['id']}", json={"version": loc["version"], "calendar_id": other["id"]}, headers=admin)
    assert r.status_code == 200 and r.json()["calendar_name"] == "UAE holidays"
    cleared = client.patch(f"{API}/locations/{loc['id']}", json={"version": r.json()["version"], "calendar_id": None}, headers=admin)
    assert cleared.json()["calendar_id"] is None


def test_project_picks_the_primary_locations_calendar(client, admin):
    cust = mk_customer(client, admin, "LC1")
    india, uae = _calendar(client, admin, "India cal"), _calendar(client, admin, "UAE cal", weekly_offs=(4, 5))
    pune, dubai, plain = _location(client, admin, "Pune", india["id"]), _location(client, admin, "Dubai", uae["id"]), _location(client, admin, "Nowhere")
    p = _project(client, admin, cust, [pune, dubai], primary=dubai)
    assert p["calendar_name"] == "UAE cal"  # the primary location wins
    p2 = _project(client, admin, cust, [plain, pune])
    assert p2["calendar_name"] == "India cal"  # else the first location that has one
    p3 = _project(client, admin, cust, [plain])
    default = next(c for c in client.get(f"{API}/calendars", headers=admin).json()["items"] if c["is_default"])
    assert p3["calendar_id"] == default["id"]  # none of the locations has one: the default calendar
    p4 = _project(client, admin, cust, [pune], calendar_id=uae["id"])
    assert p4["calendar_name"] == "UAE cal"  # an explicit choice is never overridden


def test_plan_dates_skip_weekends_and_location_holidays(client, admin):
    cust = mk_customer(client, admin, "LC2")
    cal = _calendar(client, admin, "Holiday cal")
    loc = _location(client, admin, "Pune", cal["id"])
    r = client.post(f"{API}/calendars/{cal['id']}/holidays", json={"version": client.get(f"{API}/calendars/{cal['id']}", headers=admin).json()["version"],
                                                                      "holidays": [{"date": "2026-12-14", "name": "Pune Day", "type": "LOCATION", "location_id": loc["id"]}]}, headers=admin)
    assert r.status_code in (200, 201), r.text
    p = _project(client, admin, cust, [loc], primary=loc)
    # Sat 12 Dec is a weekly off, Mon 14 Dec is the location holiday: the task starts Tue 15 Dec
    t = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Build", "planned_start": "2026-12-12", "planned_finish": "2026-12-14"}, headers=admin).json()
    assert t["planned_start"] == "2026-12-15" and t["planned_finish"] == "2026-12-15"
    assert {a["field"]: a["because"] for a in t["date_adjustments"]} == {"planned_start": "weekly off", "planned_finish": "Pune Day"}
    fine = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Normal", "planned_start": "2026-12-15", "planned_finish": "2026-12-16"}, headers=admin).json()
    assert fine["date_adjustments"] == [] and fine["planned_finish"] == "2026-12-16"
    # a reschedule and a revision land on working days too
    rs = client.post(f"{API}/projects/{p['id']}/work-items/{fine['id']}/reschedule", json={"finish": "2026-12-19", "reason": "customer delay"}, headers=admin)
    assert rs.status_code == 200, rs.text
    assert rs.json()["date_adjustments"][0]["to"] == "2026-12-21"  # Sat 19 -> Mon 21
    rev = client.post(f"{API}/projects/{p['id']}/work-items/{t['id']}/revisions", json={"field": "planned_finish", "new_date": "2026-12-26", "reason": "customer delay"}, headers=admin)
    assert rev.status_code == 201, rev.text
    assert rev.json()[-1]["new_date"] == "2026-12-28"  # Sat 26 -> Mon 28
    # a holiday of another location does not apply to this project
    other = _location(client, admin, "Elsewhere", cal["id"])
    cust2 = mk_customer(client, admin, "LC3")
    q = _project(client, admin, cust2, [other], primary=other)
    t2 = client.post(f"{API}/projects/{q['id']}/work-items", json={"title": "Free", "planned_start": "2026-12-14", "planned_finish": "2026-12-14"}, headers=admin).json()
    assert t2["planned_start"] == "2026-12-14" and t2["date_adjustments"] == []
