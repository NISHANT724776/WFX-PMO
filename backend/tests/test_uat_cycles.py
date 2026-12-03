"""UAT to standard: cycles with exit criteria and sign-off, running a scenario (history kept, a failure raises its defect), retest, carry-over."""
from datetime import date, timedelta

from test_phase2 import get, setup_project

API = "/api/v1"
TODAY = date.today().isoformat()


def scen(client, hdr, pid, title, cycle="Cycle 1", **kw):
    r = client.post(f"{API}/projects/{pid}/records/uat-scenarios", json={"title": title, "cycle": cycle, "tester": "Asha", **kw}, headers=hdr)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def run(client, hdr, pid, sid, **body):
    return client.post(f"{API}/projects/{pid}/uat/scenarios/{sid}/run", json={"tester": "Asha", "executed_date": TODAY, **body}, headers=hdr)


def test_cycle_run_defect_retest_signoff_and_carry(client, admin):
    pid, _ = setup_project(client, admin)
    c = client.post(f"{API}/projects/{pid}/uat/cycles", json={"name": "Cycle 1", "status": "active", "target_pass_rate": 100}, headers=admin)
    assert c.status_code == 201, c.text
    cid = c.json()["id"]
    assert client.post(f"{API}/projects/{pid}/uat/cycles", json={"name": "Cycle 1"}, headers=admin).status_code == 409
    a, b = scen(client, admin, pid, "Create a style"), scen(client, admin, pid, "Approve a costing")

    # the queue: both still to run
    q = get(client, admin, f"/projects/{pid}/uat/queue?cycle=Cycle 1")
    assert q["total"] == 2

    # pass one; fail the other and raise its defect in the same step
    assert run(client, admin, pid, a, result="passed").status_code == 200
    assert run(client, admin, pid, b, result="failed").status_code == 422  # what went wrong is required
    r = run(client, admin, pid, b, result="failed", actual_result="Totals do not add up", defect={"title": "Costing totals wrong", "severity": "high"})
    assert r.status_code == 200, r.text
    d = r.json()["defect"]
    assert d["defect_ref"] == "DEF-001" and d["scenario_id"] == b and d["status"] == "open"
    assert run(client, admin, pid, b, result="passed").status_code == 422  # an open defect blocks Passed

    # the exit check fails: a high defect is open and the pass rate is 50%
    cyc = get(client, admin, f"/projects/{pid}/uat/cycles")["cycles"][0]
    assert not cyc["stats"]["exit_ok"] and cyc["stats"]["pass_rate"] == 50.0
    assert client.post(f"{API}/projects/{pid}/uat/cycles/{cid}/signoff", json={"signoff_by": "Customer QA", "signoff_date": TODAY}, headers=admin).status_code == 422

    # fixing the defect puts the scenario back to Retest
    rr = client.patch(f"{API}/projects/{pid}/records/uat-defects/{d['id']}", json={"status": "closed", "closed_on": TODAY, "resolution": "Rounding fixed"}, headers=admin)
    assert rr.status_code == 200, rr.text
    assert get(client, admin, f"/projects/{pid}/records/uat-scenarios/{b}")["result"] == "retest"
    assert run(client, admin, pid, b, result="passed").status_code == 200
    h = get(client, admin, f"/projects/{pid}/uat/scenarios/{b}/runs")
    assert [x["result"] for x in h["runs"]] == ["passed", "failed"] and h["runs"][1]["defect_ref"] == "DEF-001"

    # exit criteria met: sign off
    s = client.post(f"{API}/projects/{pid}/uat/cycles/{cid}/signoff", json={"signoff_by": "Customer QA", "signoff_date": TODAY}, headers=admin)
    assert s.status_code == 200, s.text
    assert s.json()["status"] == "closed" and s.json()["snapshot"]["pass_rate"] == 100.0
    assert run(client, admin, pid, a, result="failed", actual_result="x").status_code == 422  # a signed-off cycle is not run again

    # regression round: carry everything into Cycle 2, back to Not run, the history kept
    k = client.post(f"{API}/projects/{pid}/uat/cycles/{cid}/carry", json={"to_name": "Cycle 2", "which": "all"}, headers=admin)
    assert k.status_code == 200, k.text
    assert k.json()["moved"] == 2 and k.json()["cycle"]["stats"]["by_result"]["not_run"] == 2
    assert len(get(client, admin, f"/projects/{pid}/uat/scenarios/{a}/runs")["runs"]) == 1
    summ = get(client, admin, f"/projects/{pid}/uat/summary?cycle=Cycle 2")
    assert summ["scenarios"]["total"] == 2


def test_signoff_with_exceptions_needs_a_note(client, admin):
    pid, _ = setup_project(client, admin)
    cid = client.post(f"{API}/projects/{pid}/uat/cycles", json={"name": "UAT 1"}, headers=admin).json()["id"]
    scen(client, admin, pid, "Not run yet", cycle="UAT 1", planned_date=(date.today() - timedelta(days=3)).isoformat())
    body = {"signoff_by": "Customer QA", "signoff_date": TODAY, "with_exceptions": True}
    assert client.post(f"{API}/projects/{pid}/uat/cycles/{cid}/signoff", json=body, headers=admin).status_code == 422
    r = client.post(f"{API}/projects/{pid}/uat/cycles/{cid}/signoff", json={**body, "note": "Accepted: the last scenario moves to go-live support"}, headers=admin)
    assert r.status_code == 200 and r.json()["signoff_note"].startswith("Signed off with exceptions")
    # a cycle with scenarios cannot be deleted
    assert client.delete(f"{API}/projects/{pid}/uat/cycles/{cid}", headers=admin).status_code == 409
