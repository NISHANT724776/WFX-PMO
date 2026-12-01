"""Importing into a project that already exists: add on to its data, or overwrite it with the old plan kept as Version 0, 1, 2 ..."""
import io
import json

import openpyxl

from test_phase2 import get, setup_project
from test_phase3 import new_item

API = "/api/v1"


def wb(rows):
    book = openpyxl.Workbook()
    ws = book.active
    ws.title = "Tasks"
    ws.append(["Milestone", "Task"])
    for r in rows:
        ws.append(r)
    buf = io.BytesIO()
    book.save(buf)
    return buf.getvalue()


def go(client, admin, pid, rows, mode):
    return client.post(f"{API}/setup-workbook/commit", files={"file": ("plan.xlsx", wb(rows), "application/octet-stream")}, data={"config": json.dumps({"project_id": pid, "mode": mode})}, headers=admin)


def titles(client, admin, pid):
    return sorted(w["title"] for w in get(client, admin, f"/projects/{pid}/work-items?size=200")["items"] if w["kind"] == "task")


def test_add_on_keeps_what_is_there_and_overwrite_saves_it_as_versions(client, admin):
    pid, _ = setup_project(client, admin)
    new_item(client, admin, pid, title="Old one")
    new_item(client, admin, pid, title="Old two")
    r = go(client, admin, pid, [["Phase A", "Added one"], ["Phase A", "Added two"]], "add")
    assert r.status_code == 200, r.text
    assert "version_saved" not in r.json()
    assert titles(client, admin, pid) == ["Added one", "Added two", "Old one", "Old two"]  # added on, nothing lost
    assert get(client, admin, f"/projects/{pid}/versions")["items"] == []

    r = go(client, admin, pid, [["Phase B", "Fresh one"]], "overwrite")  # replaces everything; the four tasks become Version 0
    assert r.status_code == 200, r.text
    assert r.json()["version_saved"]["version"] == 0 and r.json()["version_saved"]["rows"]["work_items"] >= 4
    assert titles(client, admin, pid) == ["Fresh one"]

    r = go(client, admin, pid, [["Phase C", "Second one"], ["Phase C", "Third one"]], "overwrite")  # the Fresh plan becomes Version 1
    assert r.status_code == 200, r.text
    assert r.json()["version_saved"]["version"] == 1
    assert titles(client, admin, pid) == ["Second one", "Third one"]
    v = get(client, admin, f"/projects/{pid}/versions")
    assert [x["version"] for x in v["items"]] == [0, 1] and v["next"] == 2
    assert v["items"][0]["tasks"] >= 4 and v["items"][1]["tasks"] >= 1  # the counts include milestones
    assert "Fresh one" in {t["title"] for t in get(client, admin, f"/projects/{pid}/versions/1")["tasks_list"]}
    one = get(client, admin, f"/projects/{pid}/versions/0")
    assert {"Old one", "Old two", "Added one", "Added two"} <= {t["title"] for t in one["tasks_list"]}
