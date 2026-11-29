"""Phase 9 (step 5): the Plan grid's backend. Several responsible people, notification users and locations on a task; add below, copy below,
reorder; an attachment preview."""
from tests.conftest import settle
from tests.test_access import API, mk_customer

PW = "Some-Long-Password-1"


def _user(client, admin, email, role="developer"):
    r = client.post(f"{API}/users", json={"email": email, "full_name": email.split("@")[0], "password": PW, "account_type": "internal", "role_code": role}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _login(client, email):
    settle(email)
    return {"Authorization": "Bearer " + client.post(f"{API}/auth/login", json={"email": email, "password": PW}).json()["access_token"]}


def _project(client, admin, code, with_locations=True):
    a, b = _user(client, admin, f"a.{code}@x.example", "project_manager"), _user(client, admin, f"b.{code}@x.example", "assistant_pm")
    c, d = _user(client, admin, f"c.{code}@x.example"), _user(client, admin, f"d.{code}@x.example")
    team = client.post(f"{API}/hierarchy/teams", json={"name": f"T {code}", "levels": [{"name": "Top", "user_ids": [a]}, {"name": "Mid", "user_ids": [b]}, {"name": "Devs", "user_ids": [c, d]}]}, headers=admin).json()
    cust = mk_customer(client, admin, code.upper())
    locs = []
    if with_locations:
        for n in ("Pune", "Dubai", "Dhaka"):
            loc = client.post(f"{API}/locations", json={"name": f"{n} {code}"}, headers=admin).json()
            client.post(f"{API}/customers/{cust['id']}/locations", json={"ids": [loc["id"]]}, headers=admin)
            locs.append(loc["id"])
    body = {"customer_id": cust["id"], "name": "Grid", "team_id": team["id"], "location_ids": locs[:2]}
    p = client.post(f"{API}/projects", json=body, headers=admin)
    assert p.status_code == 201, p.text
    return p.json(), (a, b, c, d), locs


def _task(client, admin, p, title="T", **extra):
    r = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": title, **extra}, headers=admin)
    assert r.status_code == 201, r.text
    return r.json()


def _items(client, admin, p, **q):
    qs = "&".join(f"{k}={v}" for k, v in q.items())
    return client.get(f"{API}/projects/{p['id']}/work-items?size=200{'&' + qs if qs else ''}", headers=admin).json()["items"]


def test_several_responsible_people_notification_users_and_locations(client, admin):
    p, (a, b, c, d), locs = _project(client, admin, "g1")
    t = _task(client, admin, p, "Multi", responsible_user_ids=[c, d], notification_user_ids=[a, b], location_ids=locs[:2])
    assert [x["id"] for x in t["responsible_users"]] == [c, d] and [x["id"] for x in t["notification_users"]] == [a, b] and len(t["locations"]) == 2
    row = next(i for i in _items(client, admin, p) if i["id"] == t["id"])
    assert [x["id"] for x in row["responsible_users"]] == [c, d] and sorted(x["name"] for x in row["locations"]) == ["Dubai g1", "Pune g1"]
    assert row["location_label"] == "Dubai g1, Pune g1" and row["responsible_user_id"] == c and row["notification_user_id"] == a  # the older fields mirror the first
    r = client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"responsible_user_ids": [d], "location_ids": [], "notification_user_ids": []}, headers=admin)
    assert r.status_code == 200, r.text
    assert [x["id"] for x in r.json()["responsible_users"]] == [d] and r.json()["locations"] == [] and r.json()["notification_users"] == [] and r.json()["location_label"] is None
    old = client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"responsible_user_id": c}, headers=admin).json()  # the single-value form still works
    assert [x["id"] for x in old["responsible_users"]] == [c]


def test_the_lists_follow_the_hierarchy_and_the_project(client, admin):
    p, (a, b, c, d), locs = _project(client, admin, "g2")
    stranger = _user(client, admin, "stranger.g2@x.example")
    r = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "X", "responsible_user_ids": [stranger]}, headers=admin)
    assert r.status_code == 422 and "project team" in r.text
    r = client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "X", "location_ids": [locs[2]]}, headers=admin)  # Dhaka is not a location of this project
    assert r.status_code == 422 and "locations of this project" in r.text
    t = _task(client, admin, p, "Down")
    mid = _login(client, "b.g2@x.example")  # the Mid level may give work to Devs, not to the Top
    assert client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"responsible_user_ids": [c, d]}, headers=mid).status_code == 200
    bad = client.patch(f"{API}/projects/{p['id']}/work-items/{t['id']}", json={"responsible_user_ids": [c, a]}, headers=mid)
    assert bad.status_code == 422 and "lower level" in bad.text


def test_my_work_includes_any_of_several_responsible_people(client, admin):
    p, (a, b, c, d), locs = _project(client, admin, "g3")
    _task(client, admin, p, "Shared", responsible_user_ids=[c, d])
    _task(client, admin, p, "Not mine")
    for who in ("c.g3@x.example", "d.g3@x.example"):
        mine = client.get(f"{API}/projects/{p['id']}/work-items?mine=true", headers=_login(client, who)).json()["items"]
        assert [i["title"] for i in mine] == ["Shared"]


def test_add_below_copy_below_and_reorder(client, admin):
    p, (a, b, c, d), locs = _project(client, admin, "g4")
    one, two, three = (_task(client, admin, p, n) for n in ("One", "Two", "Three"))
    below = _task(client, admin, p, "Below One", after_id=one["id"])
    order = lambda: [i["title"] for i in sorted(_items(client, admin, p), key=lambda i: i["sort_order"])]  # noqa: E731
    assert order() == ["One", "Below One", "Two", "Three"]
    full = _task(client, admin, p, "Full", responsible_user_ids=[c, d], location_ids=locs[:1], planned_start="2026-12-14", planned_finish="2026-12-16", product_id=None)
    cp = client.post(f"{API}/projects/{p['id']}/work-items/{full['id']}/copy", headers=admin)
    assert cp.status_code == 201, cp.text
    cp = cp.json()
    assert cp["title"] == "Full (copy)" and [x["id"] for x in cp["responsible_users"]] == [c, d] and len(cp["locations"]) == 1 and cp["planned_finish"] == "2026-12-16" and cp["status_raw"] == "Not Started"
    assert order()[-2:] == ["Full", "Full (copy)"]  # right below the original
    sub = [_task(client, admin, p, f"Sub {n}", parent_id=two["id"]) for n in "ABC"]
    r = client.post(f"{API}/projects/{p['id']}/work-items/reorder", json={"ids": [sub[2]["id"], sub[0]["id"], sub[1]["id"]]}, headers=admin)
    assert r.status_code == 200, r.text
    kids = [i["title"] for i in sorted(_items(client, admin, p, parent_id=two["id"]), key=lambda i: i["sort_order"])]
    assert kids == ["Sub C", "Sub A", "Sub B"]
    assert client.post(f"{API}/projects/{p['id']}/work-items/reorder", json={"ids": [sub[0]["id"], three["id"]]}, headers=admin).status_code == 422  # not siblings
    assert client.post(f"{API}/projects/{p['id']}/work-items/reorder", json={"ids": [sub[0]["id"], sub[0]["id"]]}, headers=admin).status_code == 422
    assert client.post(f"{API}/projects/{p['id']}/work-items", json={"title": "Bad", "after_id": "00000000-0000-0000-0000-000000000001"}, headers=admin).status_code == 422


def test_attachment_preview_serves_only_safe_types_inline(client, admin):
    p, *_ = _project(client, admin, "g5", with_locations=False)
    t = _task(client, admin, p, "With files")
    base = f"{API}/projects/{p['id']}/attachments"
    up = lambda name, data, ctype: client.post(base, data={"entity_type": "work_item", "entity_id": t["id"]}, files={"file": (name, data, ctype)}, headers=admin)  # noqa: E731
    png = up("pic.png", b"\x89PNG\r\n\x1a\n" + b"0" * 20, "image/png").json()
    txt = up("note.txt", b"hello preview", "text/plain").json()
    zp = up("pack.zip", b"PK\x03\x04", "application/zip").json()
    assert next(i for i in _items(client, admin, p) if i["id"] == t["id"])["attachment_count"] == 3
    r = client.get(f"{base}/{png['id']}/preview", headers=admin)
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.headers["content-disposition"] == "inline" and r.headers["x-content-type-options"] == "nosniff"
    r = client.get(f"{base}/{txt['id']}/preview", headers=admin)
    assert r.status_code == 200 and r.text == "hello preview" and r.headers["content-type"].startswith("text/plain") and "sandbox" in r.headers["content-security-policy"]
    assert client.get(f"{base}/{zp['id']}/preview", headers=admin).status_code == 415  # no preview for an archive
    assert client.get(f"{base}/{zp['id']}/download", headers=admin).headers["content-type"] == "application/octet-stream"  # downloads are unchanged


def test_milestone_placement_reorder_delete_and_prefs(client, admin):
    p, *_ = _project(client, admin, "g6", with_locations=False)
    base = f"{API}/projects/{p['id']}/phases"
    mk = lambda n, **k: client.post(base, json={"name": n, **k}, headers=admin).json()["id"]  # noqa: E731
    a, c = mk("A"), mk("C")
    b = mk("B", after_id=a)
    z = mk("Z", before_id=a)
    names = lambda: [x["name"] for x in client.get(base, headers=admin).json()]  # noqa: E731
    assert names() == ["Z", "A", "B", "C"]
    assert client.post(f"{base}/reorder", json={"ids": [c, z]}, headers=admin).status_code == 200
    assert names() == ["C", "Z", "A", "B"]
    assert client.post(f"{base}/reorder", json={"ids": [c, c]}, headers=admin).status_code == 422
    t = _task(client, admin, p, "In B", phase_id=b)
    assert client.delete(f"{base}/{b}", headers=admin).status_code == 409  # still has a task
    assert client.delete(f"{base}/{b}?with_tasks=true", headers=admin).status_code == 204
    assert names() == ["C", "Z", "A"] and t["id"] not in [i["id"] for i in _items(client, admin, p)]
    cols = ["task", "status", "product"]
    assert client.get(f"{API}/prefs/plan.columns", headers=admin).json()["value"] is None
    assert client.put(f"{API}/prefs/plan.columns", json={"value": cols}, headers=admin).json()["value"] == cols
    assert client.get(f"{API}/prefs/plan.columns", headers=admin).json()["value"] == cols
    _user(client, admin, "other.g6@x.example")
    other = _login(client, "other.g6@x.example")
    assert client.get(f"{API}/prefs/plan.columns", headers=other).json()["value"] is None  # kept per login
    assert client.put(f"{API}/prefs/bad key!", json={"value": 1}, headers=admin).status_code in (404, 422)
