"""Approvals on a task."""
from tests.test_access import API
from tests.test_task_grid import _login, _project, _task


def test_approval_request_decision_rules_and_notifications(client, admin):
    p, (a, b, c, d), _ = _project(client, admin, "ap1", with_locations=False)
    base = f"{API}/projects/{p['id']}/approvals"
    t = _task(client, admin, p, "Sign the blueprint")
    me_b, me_c = _login(client, "b.ap1@x.example"), _login(client, "c.ap1@x.example")

    # asking: the approver is told by notification and e-mail
    r = client.post(base, json={"work_item_id": t["id"], "approver_user_id": b, "note": "Please check section 4"}, headers=admin)
    assert r.status_code == 201, r.text
    ap = r.json()
    assert ap["status"] == "pending" and ap["approver"] and ap["task_title"] == "Sign the blueprint"
    nb = client.get(f"{API}/notifications", headers=me_b).json()["items"]
    assert nb[0]["kind"] == "approval" and "asks you to approve" in nb[0]["title"]
    mails = client.get(f"{API}/notifications/outbox?size=30", headers=admin).json()["items"]
    assert any(m["to"] == "b.ap1@x.example" and "approve" in m["subject"] for m in mails)

    # rules: no second pending request to the same person, not yourself, not someone outside the project
    assert client.post(base, json={"work_item_id": t["id"], "approver_user_id": b}, headers=admin).status_code == 409
    other, (a2, *_rest), _ = _project(client, admin, "ap2", with_locations=False)
    assert client.post(base, json={"work_item_id": t["id"], "approver_user_id": a2}, headers=admin).status_code == 422
    assert client.post(base, json={"work_item_id": "00000000-0000-0000-0000-000000000000", "approver_user_id": c}, headers=admin).status_code == 422
    assert other

    # my approvals across projects
    mine = client.get(f"{API}/my/approvals", headers=me_b).json()
    assert [x["task_title"] for x in mine["waiting_for_me"]] == ["Sign the blueprint"] and mine["waiting_for_me"][0]["project"]["code"]
    assert [x["task_title"] for x in client.get(f"{API}/my/approvals", headers=admin).json()["asked_by_me"]] == ["Sign the blueprint"]

    # only the person asked can decide; a rejection needs a reason
    assert client.post(f"{base}/{ap['id']}/decide", json={"decision": "approved"}, headers=me_c).status_code == 403
    assert client.post(f"{base}/{ap['id']}/decide", json={"decision": "rejected"}, headers=me_b).status_code == 422
    rej = client.post(f"{base}/{ap['id']}/decide", json={"decision": "rejected", "note": "Section 4 is missing the totals"}, headers=me_b)
    assert rej.status_code == 200 and rej.json()["status"] == "rejected" and rej.json()["decided_at"]
    assert client.post(f"{base}/{ap['id']}/decide", json={"decision": "approved"}, headers=me_b).status_code == 409  # already decided
    na = client.get(f"{API}/notifications", headers=admin).json()["items"]
    assert any(n["kind"] == "approval" and "rejected" in n["title"] and "totals" in (n["body"] or "") for n in na)

    # ask again, approve, and see the trail in the activity feed
    ap2 = client.post(base, json={"work_item_id": t["id"], "approver_user_id": b}, headers=admin).json()
    assert client.post(f"{base}/{ap2['id']}/decide", json={"decision": "approved", "note": "Looks good"}, headers=me_b).json()["status"] == "approved"
    hist = client.get(f"{base}?work_item_id={t['id']}", headers=admin).json()["items"]
    assert [h["status"] for h in hist] == ["approved", "rejected"]
    feed = client.get(f"{API}/projects/{p['id']}/activity?entity_type=work_item&entity_id={t['id']}", headers=admin).json()["items"]
    text = " | ".join(i["summary"] for i in feed)
    assert "approved this" in text and "rejected this" in text and "to approve this" in text

    # a request can be withdrawn while it is still open
    ap3 = client.post(base, json={"work_item_id": t["id"], "approver_user_id": c}, headers=admin).json()
    assert client.post(f"{base}/{ap3['id']}/cancel", headers=admin).json()["status"] == "cancelled"
    assert client.post(f"{base}/{ap3['id']}/cancel", headers=admin).status_code == 409
