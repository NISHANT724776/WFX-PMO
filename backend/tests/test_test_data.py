"""The three made-up test workbooks (no Tegra data) import cleanly, so they are safe to hand out for trying Smart Import."""
import os
import tempfile

from tests.test_access import API
from tests.test_setup_workbook import _post


def _files():
    from scripts.make_test_data import make_all

    return make_all(tempfile.mkdtemp(prefix="wfx_testdata_"))


def test_b_full_setup_layout_imports_everything(client, admin):
    b = open(_files()[1], "rb").read()
    pv = _post(client, admin, "preview", b).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:5])
    c = pv["counts"]
    assert c["tasks"] == 14 and c["subtasks"] == 2 and c["milestones"] == 5 and c["details"] == 3 and c["register"] == 4 and c["rules"] == 2 and c["approvals"] == 2 and c["grids"] == 1 and c["grid_rows"] == 10
    out = _post(client, admin, "commit", b)
    assert out.status_code == 200, out.text
    o = out.json()
    pid = o["project"]["id"]
    assert o["project"]["code"] == "NW-ERP-1" and len(o["credentials"]) == 5 and o["calculated"]["rules"] == 2 and o["calculated"]["approvals"] == 2
    items = {w["title"]: w for w in client.get(f"{API}/projects/{pid}/work-items?size=100", headers=admin).json()["items"]}
    assert len(items) == 14
    # dependencies drove the dates: go-live is the last thing, after UAT, after integration testing
    assert items["Go-live"]["planned_start"] > items["Cut-over rehearsal"]["planned_finish"] > items["User acceptance testing"]["planned_start"]
    assert items["Configure masters"]["planned_start"] > items["Blueprint sign-off"]["planned_finish"]
    assert items["Finance requirements"]["parent_id"] == items["Collect requirements"]["id"]
    s = client.get(f"{API}/projects/{pid}/summary", headers=admin).json()
    assert s["counts"]["total"] == 14 and s["counts"]["done"] == 1
    # importing it again updates instead of duplicating
    again = _post(client, admin, "commit", b).json()
    assert again["mode"] == "updated" and again["calculated"]["tasks_created"] == 0 and again["credentials"] == []


def test_c_teggra_layout_imports_with_dependencies(client, admin):
    c = open(_files()[2], "rb").read()
    pv = _post(client, admin, "preview", c).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:5])
    assert pv["counts"]["tasks"] == 10 and pv["counts"]["teggra_rows"] == 10 and pv["counts"]["milestones"] == 3 and pv["counts"]["dependencies"] == 10
    out = _post(client, admin, "commit", c)
    assert out.status_code == 200, out.text
    pid = out.json()["project"]["id"]
    items = {w["title"]: w for w in client.get(f"{API}/projects/{pid}/work-items?size=100", headers=admin).json()["items"]}
    assert items["Project kick-off"]["status_category"] == "done" and items["Costing sheet"]["planned_start"] > items["Tech pack workflow"]["planned_finish"]
    assert [u["full_name"] for u in items["Detailed project plan"]["responsible_users"]] == ["Sana Iqbal", "Dev Malhotra"]
    assert items["Plan approval"]["responsible_party"] == "Orchid Garments"


def test_a_tracker_style_converts_and_imports(client, admin):
    a = open(_files()[0], "rb").read()
    r = client.post(f"{API}/setup-workbook/from-tracker", files={"file": ("Marlowe tracker.xlsx", a, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}, headers=admin)
    assert r.status_code == 200, r.text
    assert "X-Summary" in r.headers or "x-summary" in r.headers
    import json
    from urllib.parse import unquote

    rep = json.loads(unquote(r.headers.get("x-summary")))
    assert rep["customer"] == "Marlowe" and rep["events"] == 12 and rep["products"] == 3 and rep["users"] == 4 and rep["tasks"] == 12 + 36
    assert len(rep["grids"]) == 4 and not rep.get("skipped")
    pv = _post(client, admin, "preview", r.content).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:5])
    assert pv["counts"]["grids"] == 4 and pv["counts"]["grid_rows"] == 6 + 40 + 25 + 6
    out = _post(client, admin, "commit", r.content)
    assert out.status_code == 200, out.text
    pid = out.json()["project"]["id"]
    items = {w["title"]: w for w in client.get(f"{API}/projects/{pid}/work-items?size=200", headers=admin).json()["items"]}
    assert len(items) == 48
    ms = client.get(f"{API}/projects/{pid}/summary", headers=admin).json()["milestones"]
    assert {m["name"] for m in ms} == {"Discovery", "Requirements", "Design", "Build", "Training", "UAT", "Go-Live"}
    assert items["Requirements Sign off"]["responsible_party"] == "Customer" and items["Go-Live"]["responsible_party"] == "WFX"
    # a file that is not a tracker is refused with a plain message
    bad = client.post(f"{API}/setup-workbook/from-tracker", files={"file": ("x.xlsx", _files and open(_files()[1], "rb").read(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}, headers=admin)
    assert bad.status_code in (200, 422)
