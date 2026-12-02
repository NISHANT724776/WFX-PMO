"""The dashboard KPIs and the weekly logs: a closure is recorded with its proof, the customer update goes out with the files, management reviews it."""
from datetime import date, timedelta

from app.db.session import SessionLocal
from app.models import OutboundEmail, TaskClosure
from tests.test_access import API
from tests.test_three_people import notes, task, world


def _kpi(client, h, week=None):
    r = client.get(f"{API}/kpis" + (f"?week={week}" if week else ""), headers=h)
    assert r.status_code == 200, r.text
    return {k["key"]: k for g in r.json()["groups"].values() for k in g}


def test_closure_proof_weekly_mail_with_files_and_management_review(client, admin):
    w = world(client, admin)  # team: Manager (Nishant) above Developer (Vaibhav); Gaurav is the admin
    pid, base = w["pid"], f"{API}/projects/{w['pid']}"
    monday = date.today() - timedelta(days=date.today().weekday())
    later = (date.today() + timedelta(days=7)).isoformat()  # due next week: closing it today is on time
    t1 = task(client, w, w["g"], "With proof", responsible_user_ids=[w["vid"]], planned_start=date.today().isoformat(), planned_finish=later)
    t2 = task(client, w, w["g"], "Without proof", responsible_user_ids=[w["vid"]])
    # the team closes them: one with remarks and a file, one bare
    up = client.post(f"{base}/attachments", data={"entity_type": "work_item", "entity_id": t1["id"]}, files={"file": ("signoff.pdf", b"%PDF-1.4 proof", "application/pdf")}, headers=w["g"])
    assert up.status_code == 201, up.text
    assert client.patch(f"{base}/my-work/{t1['id']}", json={"status": "done", "remarks": "Signed in the review call"}, headers=w["v"]).status_code == 200
    assert client.patch(f"{base}/work-items/{t2['id']}", json={"status": "done"}, headers=w["g"]).status_code == 200
    with SessionLocal() as db:
        rows = {r.work_item_id.hex: r for r in db.query(TaskClosure).all()}
    r1 = rows[t1["id"].replace("-", "")]
    assert r1.remarks == "Signed in the review call" and r1.files == 1 and r1.on_time is True
    k = _kpi(client, w["g"])
    assert (k["closed_proof"]["value"], k["closed_proof"]["total"]) == (1, 2)
    assert (k["on_time"]["value"], k["on_time"]["total"]) == (1, 1)  # the bare one had no due date, so it is not counted for timeliness
    # the weekly logs for this week: drafted, then the customer update is sent with the CSV and the proof file
    d = client.post(f"{API}/kpis/weekly-logs/draft", json={"week": monday.isoformat()}, headers=w["g"])
    assert d.status_code == 200, d.text
    logs = {l["kind"]: l for l in d.json()["items"]}
    assert logs["customer_update"]["summary"]["totals"]["closed"] == 2 and logs["customer_update"]["summary"]["totals"]["with_proof"] == 1
    s = client.post(f"{API}/kpis/weekly-logs/{logs['customer_update']['id']}/send", json={"note": "Good week."}, headers=w["g"])
    assert s.status_code == 200, s.text
    assert s.json()["status"] == "sent" and s.json()["attachments"] == 2 and s.json()["mails"]["total"] >= 1
    with SessionLocal() as db:
        mails = [m for m in db.query(OutboundEmail).all() if m.weekly_log_id and m.weekly_log_id.hex == logs["customer_update"]["id"].replace("-", "")]
    assert mails and all(m.attachment_count == 2 for m in mails)
    assert client.post(f"{API}/kpis/weekly-logs/{logs['customer_update']['id']}/send", json={}, headers=w["g"]).status_code == 409  # once
    # the management review goes to management (the top level: Nishant), who is asked to review it, and reviews it
    m = client.post(f"{API}/kpis/weekly-logs/{logs['management_review']['id']}/send", json={}, headers=w["g"])
    assert m.status_code == 200 and m.json()["recipients"]
    assert any("Please review" in n["title"] for n in notes(client, w["n"]))
    assert client.post(f"{API}/kpis/weekly-logs/{logs['management_review']['id']}/review", json={"comment": "OK"}, headers=w["v"]).status_code == 403  # not management
    rv = client.post(f"{API}/kpis/weekly-logs/{logs['management_review']['id']}/review", json={"comment": "Approve the new UAT date", "decision_open": True}, headers=w["n"])
    assert rv.status_code == 200 and rv.json()["status"] == "reviewed" and rv.json()["reviewed_by"] == "Nishant"
    # next week the mail and management KPIs report on these logs
    nk = _kpi(client, w["g"], (monday + timedelta(days=7)).isoformat())
    assert (nk["updates_on_time"]["value"], nk["updates_on_time"]["total"]) == (1, 1)
    assert nk["mails_with_files"]["value"] == nk["mails_with_files"]["total"] > 0
    assert (nk["reviews_in_time"]["value"], nk["reviews_in_time"]["total"]) == (1, 1)
    assert nk["mails_delivered"]["note"]  # no mail server here: it says so instead of pretending
    lst = client.get(f"{API}/kpis/weekly-logs?week={monday.isoformat()}", headers=w["n"]).json()
    assert lst["can_review"] is True and len(lst["items"]) == 2


def test_draft_projects_count_and_the_pm_evaluation_has_both_criteria(client, admin):
    w = world(client, admin)
    client.patch(f"{API}/projects/{w['pid']}", json={"status": "DRAFT"}, headers=w["g"])
    r = client.get(f"{API}/kpis", headers=w["g"]).json()
    assert r["projects"] >= 1 and r["statuses"].get("DRAFT", 0) >= 1  # a project in Draft is counted
    row = next(x for x in r["pm_evaluation"] if x["project_id"] == w["pid"])
    assert row["update"]["status"] == "missing" and row["review"]["status"] == "missing" and row["score"] == 0


def test_weekly_table_customer_tasks_team_management(client, admin):
    w = world(client, admin)
    monday = date.today() - timedelta(days=date.today().weekday())
    base = f"{API}/projects/{w['pid']}"
    t = task(client, w, w["g"], "Blueprint sign-off", responsible_user_ids=[w["vid"]])
    client.post(f"{base}/attachments", data={"entity_type": "work_item", "entity_id": t["id"]}, files={"file": ("bp.pdf", b"%PDF-1.4", "application/pdf")}, headers=w["g"])
    assert client.patch(f"{base}/my-work/{t['id']}", json={"status": "done", "remarks": "Signed"}, headers=w["v"]).status_code == 200
    d = client.post(f"{base}/org/departments", json={"name": "ERP"}, headers=w["g"])
    assert d.status_code in (200, 201), d.text
    dep = d.json() if "id" in d.json() else client.get(f"{base}/org", headers=w["g"]).json()["departments"][0]
    assert client.post(f"{base}/org/departments/{dep['id']}/teams", json={"name": "Team Anupam"}, headers=w["g"]).status_code in (200, 201)
    logs = {l["kind"]: l for l in client.post(f"{API}/kpis/weekly-logs/draft", json={"week": monday.isoformat()}, headers=w["g"]).json()["items"]}
    assert client.post(f"{API}/kpis/weekly-logs/{logs['customer_update']['id']}/send", json={"note": "Blueprint signed"}, headers=w["g"]).status_code == 200
    r = client.get(f"{API}/kpis/weekly-table?week={monday.isoformat()}", headers=w["g"])
    assert r.status_code == 200, r.text
    row = next(x for x in r.json()["rows"] if x["closed"] >= 1)
    assert row["tasks"][0]["items"][0]["files_list"][0]["name"] == "bp.pdf"
    assert any(t["name"] == "Team Anupam" for t in row["teams"])
    assert row["team_mail"]["status"] == "sent" and row["team_mail"]["remarks"] == "Blueprint signed" and row["team_mail"]["attachments"] == 2
    assert row["management_mail"]["status"] == "draft" and row["management"]
    c = client.get(f"{API}/kpis/weekly-logs/{logs['customer_update']['id']}/csv", headers=w["g"])
    assert c.status_code == 200 and "Blueprint sign-off" in c.text
