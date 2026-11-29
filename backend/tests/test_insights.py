"""Home dashboard, project health light, risk radar and delay-days by party."""
from datetime import datetime

from tests.test_master_import import API, XLSX, book


def _project(client, admin, code, rows):
    cust = client.post(f"{API}/customers", json={"contact_email": f"ops-{code.lower()}@example.com", "code": f"C{code}", "name": f"Cust {code}"}, headers=admin).json()
    proj = client.post(f"{API}/projects", json={"customer_id": cust["id"], "code": code, "name": f"Proj {code}"}, headers=admin).json()
    if rows:
        data = book({"Project Plan": [["Project Stage", "Task", "Start Date", "End Date", "Responsible Party"], *rows]})
        b = client.post(f"{API}/imports", files={"file": ("p.xlsx", data, XLSX)}, headers=admin).json()
        client.post(f"{API}/imports/{b['id']}/validate", headers=admin)
        c = client.post(f"{API}/imports/{b['id']}/commit", json={"project_id": proj["id"], "mode": "create_only", "confirm_rejected": True}, headers=admin)
        assert c.status_code == 200, c.text
    return proj


def test_health_party_days_and_radar(client, admin):
    late = _project(client, admin, "LATE", [["Build", "A", datetime(2026, 1, 1), datetime(2026, 1, 10), "Cust LATE"],
                                            ["Build", "B", datetime(2026, 1, 1), datetime(2026, 1, 20), "WFX"],
                                            ["Build", "C", datetime(2026, 12, 1), datetime(2026, 12, 20), "WFX"]])
    ok = _project(client, admin, "OKAY", [["Build", "A", datetime(2026, 12, 1), datetime(2026, 12, 20), "WFX"]])
    empty = _project(client, admin, "NONE", [])
    q = "?as_of=2026-02-01"
    r = client.get(f"{API}/insights/projects/{late['id']}{q}", headers=admin).json()
    assert r["health"]["light"] == "red" and r["health"]["delayed"] == 2 and r["health"]["open"] == 3
    parties = {p["party"]: p for p in r["delay"]["by_party"]}
    assert parties["customer"]["days"] == 22 and parties["wfx"]["days"] == 12  # 1 Feb minus 10 Jan, minus 20 Jan
    assert {x["id"] for x in r["radar"]} >= {"customer_late", "wfx_late"}
    assert r["radar"][0]["severity"] == "high"
    assert client.get(f"{API}/insights/projects/{ok['id']}{q}", headers=admin).json()["health"]["light"] == "green"
    assert client.get(f"{API}/insights/projects/{empty['id']}{q}", headers=admin).json()["health"]["light"] == "none"
    # the delay dashboard carries the same days, additively
    d = client.get(f"{API}/projects/{late['id']}/dashboards/delays{q}", headers=admin).json()
    assert {p["party"]: p["days"] for p in d["by_party_days"]} == {"customer": 22, "wfx": 12}


def test_portfolio_totals_filters_and_alerts(client, admin):
    a = _project(client, admin, "PA", [["Build", "A", datetime(2026, 1, 1), datetime(2026, 1, 10), "Cust PA"]])
    _project(client, admin, "PB", [["Build", "A", datetime(2026, 12, 1), datetime(2026, 12, 20), "WFX"]])
    q = "?as_of=2026-02-01"
    p = client.get(f"{API}/insights/portfolio{q}", headers=admin).json()
    assert p["totals"]["projects"] == 2 and p["totals"]["red"] == 1 and p["totals"]["green"] == 1
    assert p["charts"]["delay_days_by_party"][0]["party"] == "customer"
    only = client.get(f"{API}/insights/portfolio{q}&customer_id={a['customer_id']}", headers=admin).json()
    assert only["totals"]["projects"] == 1 and only["projects"][0]["project"]["code"] == "PA"
    al = client.get(f"{API}/insights/alerts{q}", headers=admin).json()
    assert al["count"] >= 1 and al["red"] == 1
    assert client.get(f"{API}/insights/portfolio").status_code in (401, 403)
