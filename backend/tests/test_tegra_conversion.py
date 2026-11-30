"""The real Tegra Tracker workbook, converted to a Setup workbook and imported: everything it contains ends up in the app."""
import os
import tempfile

import pytest

from tests.test_access import API
from tests.test_setup_workbook import _post

SRC = "D:/Project Management Tool/Tegra Tracker (3).xlsx"


@pytest.mark.skipif(not os.path.exists(SRC), reason="the tracker workbook is not on this machine")
def test_tegra_tracker_converts_previews_and_imports(client, admin):
    from scripts.tegra_to_setup import convert

    dst = os.path.join(tempfile.mkdtemp(prefix="wfx_tegra_"), "setup.xlsx")
    rep = convert(SRC, dst)
    assert rep["tabs"] == 8 and rep["events"] == 23 and rep["tasks"] == 158 and sum(rep["grids"].values()) == 488
    data = open(dst, "rb").read()
    pv = _post(client, admin, "preview", data).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:5])
    c = pv["counts"]
    assert c["tasks"] == 158 and c["subtasks"] == 135 and c["users_new"] == 6 and c["grids"] == 6 and c["grid_rows"] == 488 and c["milestones"] == 8
    out = _post(client, admin, "commit", data)
    assert out.status_code == 200, out.text
    o = out.json()
    pid = o["project"]["id"]
    assert o["project"]["code"] == "TEGRA-FULL" and o["calculated"]["detail_lines"] == 488 and len(o["credentials"]) == 6
    items = client.get(f"{API}/projects/{pid}/work-items?size=500", headers=admin).json()["items"]
    assert len(items) == 158
    by = {w["title"]: w for w in items}
    ev = by["Business Blueprint Creation"]
    assert ev["responsible_party"] == "WFX" and [u["full_name"] for u in ev["responsible_users"]] == ["Ankit B"] and ev["percent_complete"] == 67
    child = by["Business Blueprint Creation - PLM"]
    assert child["parent_id"] == ev["id"] and child["status_category"] == "done" and child["product_id"]
    two = by["Functionality - QA"]
    assert sorted(u["full_name"] for u in two["responsible_users"]) == ["Mayank", "Rajanikant"]
    sheet = client.get(f"{API}/projects/{pid}/work-items/{by['Gap Tracker - Proto & Specs Creation']['id']}/details", headers=admin).json()
    assert sheet["title"] == "Gap Tracker" and len(sheet["rows"]) == 252 and len(sheet["columns"]) == 18
    cols = {c["label"]: c["type"] for c in sheet["columns"]}
    assert cols["Responsibility"] == "person" and cols["Specs Target Date"] == "date" and cols["Priority"] == "select"
    s = client.get(f"{API}/projects/{pid}/summary", headers=admin).json()
    assert s["counts"]["total"] == 158 and len(s["milestones"]) == 8
    print("\nTEGRA RESULT", {k: o["calculated"][k] for k in ("tasks_created", "snapped", "detail_lines")}, "health", s["health"], "late", s["counts"]["late"], "progress", s["progress"], o.get("setup_health"))


@pytest.mark.skipif(not os.path.exists(SRC), reason="the tracker workbook is not on this machine")
def test_the_tracker_itself_can_be_uploaded(client, admin):
    """No separate conversion step: the tracker is converted on the way in, and people who are not users yet are left unassigned."""
    pv = _post(client, admin, "preview", open(SRC, "rb").read()).json()
    assert pv["can_commit"], (pv["blocking"], pv["issues"][:3])
    c = pv["counts"]
    assert c["tasks"] == 158 and c["grids"] == 6 and c["grid_rows"] == 488 and c["milestones"] == 8 and c["unassigned"] == 158 and c["users_new"] == 0
