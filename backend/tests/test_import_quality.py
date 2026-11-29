"""Import data-quality: Excel placeholder dates are not real dates, and issues can be grouped by kind."""
from datetime import date, datetime

from tests.test_master_import import API, XLSX, book


def test_placeholder_dates_are_stored_empty_and_reported_grouped(client, admin):
    cust = client.post(f"{API}/customers", json={"contact_email": "ops@example.com", "code": "Q", "name": "Q"}, headers=admin).json()
    proj = client.post(f"{API}/projects", json={"customer_id": cust["id"], "code": "QP", "name": "Q"}, headers=admin).json()
    data = book({"Project Plan": [["Project Stage", "Task", "Start Date", "End Date", "Responsible Party"],
                                  ["Build", "Real task", datetime(2026, 12, 1), datetime(2026, 12, 9), "WFX"],
                                  ["Build", "Placeholder task", datetime(1899, 12, 27), datetime(1899, 12, 27), "WFX"],
                                  ["Build", "Another real one", datetime(2026, 12, 3), datetime(2026, 12, 4), "Customer"]]})
    b = client.post(f"{API}/imports", files={"file": ("q.xlsx", data, XLSX)}, headers=admin).json()
    batch = client.get(f"{API}/imports/{b['id']}", headers=admin).json()
    assert batch["status"] == "ready"
    v = client.post(f"{API}/imports/{b['id']}/validate", headers=admin)
    assert v.status_code == 200, v.text
    q = client.get(f"{API}/imports/{b['id']}/quality", headers=admin).json()
    ph = next(i for i in q["items"] if i["code"] == "placeholder_date")
    assert ph["count"] == 2 and ph["severity"] == "info" and "1899" in ph["example"]
    # filtering the issue list by that kind returns just those rows
    rows = client.get(f"{API}/imports/{b['id']}/errors?code=placeholder_date", headers=admin).json()
    assert rows["total"] == 2
    c = client.post(f"{API}/imports/{b['id']}/commit", json={"project_id": proj["id"], "mode": "create_only", "confirm_rejected": True}, headers=admin)
    assert c.status_code == 200, c.text
    items = {w["title"]: w for w in client.get(f"{API}/projects/{proj['id']}/work-items?size=50", headers=admin).json()["items"]}
    assert items["Real task"]["planned_start"] == "2026-12-01"
    assert items["Placeholder task"]["planned_start"] is None and items["Placeholder task"]["planned_finish"] is None
