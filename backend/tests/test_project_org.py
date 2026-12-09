"""A project's own Departments → Teams → team charts: built, moved and saved independently, and kept apart from other teams and projects."""
from tests.test_access import API, mk_customer, mk_project
from tests.test_task_grid import _login, _user


def _ov(client, h, pid):
    return client.get(f"{API}/projects/{pid}/org", headers=h).json()


def test_departments_teams_and_independent_charts(client, admin):
    cust = mk_customer(client, admin, "ORG")
    p1, p2 = mk_project(client, admin, cust, "ORG1"), mk_project(client, admin, cust, "ORG2")
    base = f"{API}/projects/{p1['id']}/org"
    for name in ("ERP", "PLM"):
        assert client.post(f"{base}/departments", json={"name": name}, headers=admin).status_code == 201
    assert client.post(f"{base}/departments", json={"name": "erp"}, headers=admin).status_code == 409  # one ERP per project
    ov = _ov(client, admin, p1["id"])
    erp, plm = (next(d for d in ov["departments"] if d["name"] == n) for n in ("ERP", "PLM"))
    assert "Finance" in ov["suggestions"] and "ERP" not in ov["suggestions"]
    client.post(f"{base}/departments/{erp['id']}/teams", json={"name": "Team Anupam"}, headers=admin)
    client.post(f"{base}/departments/{erp['id']}/teams", json={"name": "Team ERP Integration"}, headers=admin)
    client.post(f"{base}/departments/{plm['id']}/teams", json={"name": "Team PLM"}, headers=admin)
    ov = _ov(client, admin, p1["id"])
    teams = {t["name"]: t for d in ov["departments"] for t in d["teams"]}
    assert [t["name"] for t in next(d for d in ov["departments"] if d["name"] == "ERP")["teams"]] == ["Team Anupam", "Team ERP Integration"]
    assert [t["name"] for t in next(d for d in ov["departments"] if d["name"] == "PLM")["teams"]] == ["Team PLM"]
    # Team Anupam's chart: PM > APM > (Consultant A, Technical Lead > Developer A)
    pm = _user(client, admin, "pm.org@x.example", "project_manager")
    tree = [{"key": "pm", "parent_key": None, "designation": "Project Manager", "user_id": pm},
            {"key": "apm", "parent_key": "pm", "designation": "Assistant Project Manager"},
            {"key": "ca", "parent_key": "apm", "designation": "Consultant A"},
            {"key": "tl", "parent_key": "apm", "designation": "Technical Lead"},
            {"key": "da", "parent_key": "tl", "designation": "Developer A"}]
    r = client.put(f"{base}/teams/{teams['Team Anupam']['id']}/tree", json={"nodes": tree}, headers=admin)
    assert r.status_code == 200, r.text
    nodes = {n["designation"]: n for n in r.json()["nodes"]}
    assert nodes["Developer A"]["parent_id"] == nodes["Technical Lead"]["id"] and nodes["Project Manager"]["user_name"] == "pm.org"
    # a loop is refused; another team's chart is untouched; another project's team is not found here
    bad = [{"key": "a", "parent_key": "b", "designation": "A"}, {"key": "b", "parent_key": "a", "designation": "B"}]
    assert client.put(f"{base}/teams/{teams['Team PLM']['id']}/tree", json={"nodes": bad}, headers=admin).status_code == 422
    assert client.get(f"{base}/teams/{teams['Team PLM']['id']}", headers=admin).json()["nodes"] == []
    assert client.get(f"{API}/projects/{p2['id']}/org/teams/{teams['Team Anupam']['id']}", headers=admin).status_code == 404
    assert _ov(client, admin, p2["id"])["departments"] == []
    # move a whole branch: Developer A now reports straight to the APM; saving again keeps everything else
    moved = [dict(n, parent_key="apm") if n["key"] == "da" else n for n in tree]
    r2 = client.put(f"{base}/teams/{teams['Team Anupam']['id']}/tree", json={"nodes": moved}, headers=admin).json()
    by = {n["designation"]: n for n in r2["nodes"]}
    assert by["Developer A"]["parent_id"] == by["Assistant Project Manager"]["id"] and len(r2["nodes"]) == 5
    # move the team to PLM, rename it, then delete ERP with what is left in it
    assert client.patch(f"{base}/teams/{teams['Team ERP Integration']['id']}", json={"department_id": plm["id"], "name": "Team Integration"}, headers=admin).status_code == 200
    ov = _ov(client, admin, p1["id"])
    assert "Team Integration" in [t["name"] for t in next(d for d in ov["departments"] if d["name"] == "PLM")["teams"]]
    assert client.delete(f"{base}/departments/{erp['id']}", headers=admin).status_code == 200
    assert [d["name"] for d in _ov(client, admin, p1["id"])["departments"]] == ["PLM"]
    # only a Super Admin edits; others may read
    _user(client, admin, "dev.org@x.example", "project_manager")
    h = _login(client, "dev.org@x.example")
    client.post(f"{API}/projects/{p1['id']}/access", json={"user_id": None}, headers=admin)
    assert client.post(f"{base}/departments", json={"name": "Finance"}, headers=h).status_code in (403, 404)


def test_project_tree_is_drawn_directly_under_the_project(client, admin):
    cust = mk_customer(client, admin, "TRE")
    p1, p2 = mk_project(client, admin, cust, "TRE1"), mk_project(client, admin, cust, "TRE2")
    u = _user(client, admin, "anupam.tree@x.example", "project_manager")
    nodes = [{"key": "a", "parent_key": None, "designation": "", "user_id": u, "color": "#c7e5f5"},
             {"key": "g", "parent_key": "a", "designation": "Gaurav Sharma"},
             {"key": "n", "parent_key": "g", "designation": "Nishant"}, {"key": "ar", "parent_key": "g", "designation": "Arun"},
             {"key": "pmo", "parent_key": None, "designation": "Tegra PMO", "color": "#f3d3ee", "hierarchy_team_id": "8d5346a5-a2f3-4cef-9a97-ac1dcf21bae2"}]
    r = client.put(f"{API}/projects/{p1['id']}/org/tree", json={"nodes": nodes}, headers=admin)
    assert r.status_code == 200, r.text
    t = r.json()
    assert len(t["nodes"]) == 5 and t["project"]["code"] == "TRE1"
    assert next(n for n in t["nodes"] if n["designation"] == "Tegra PMO")["hierarchy_team_id"] == "8d5346a5-a2f3-4cef-9a97-ac1dcf21bae2"
    top = [n for n in t["nodes"] if n["parent_id"] is None]
    assert [n["user_name"] or n["designation"] for n in top][1] == "Tegra PMO" and top[0]["color"] == "#c7e5f5"
    assert client.get(f"{API}/projects/{p2['id']}/org/tree", headers=admin).json()["nodes"] == []  # other projects untouched
    # loops and empty boxes are refused
    bad = [{"key": "x", "parent_key": "y", "designation": "X"}, {"key": "y", "parent_key": "x", "designation": "Y"}]
    assert client.put(f"{API}/projects/{p1['id']}/org/tree", json={"nodes": bad}, headers=admin).status_code == 422
    assert client.put(f"{API}/projects/{p1['id']}/org/tree", json={"nodes": [{"key": "e", "designation": ""}]}, headers=admin).status_code == 422
    # someone who is not a Super Admin cannot change it
    h = _login(client, "anupam.tree@x.example")
    assert client.put(f"{API}/projects/{p1['id']}/org/tree", json={"nodes": []}, headers=h).status_code in (403, 404)


def test_the_project_tree_decides_escalation_assignment_and_management(client, admin):
    import uuid as _uuid

    from app.api.hierarchy import assignable_ids, level_map, team_users
    from app.core import kpis as K
    from app.core import project_tree as pt
    from app.db.session import SessionLocal
    from app.models import Project, User

    cust = mk_customer(client, admin, "ALN")
    p = mk_project(client, admin, cust, "ALN1")
    a, b, c = (_user(client, admin, f"{x}.aln@x.example", "project_manager") for x in ("a", "b", "c"))
    nodes = [{"key": "t", "parent_key": None, "designation": "Team Anupam"}, {"key": "a", "parent_key": "t", "designation": "PM", "user_id": a},
             {"key": "b", "parent_key": "a", "designation": "APM", "user_id": b}, {"key": "c", "parent_key": "b", "designation": "Consultant", "user_id": c}]
    assert client.put(f"{API}/projects/{p['id']}/org/tree", json={"nodes": nodes}, headers=admin).status_code == 200
    with SessionLocal() as db:
        proj = db.get(Project, _uuid.UUID(p["id"]))
        ua, ub, uc = (_uuid.UUID(x) for x in (a, b, c))
        assert pt.above(db, proj.id, uc) == ("APM", [ub]) and pt.above(db, proj.id, ua) is None  # late work goes one box up; the top has nobody above
        assert {ua, ub, uc} <= {u.id for u in team_users(db, proj)}
        assert level_map(db, proj)[uc] == (3, "Consultant")
        assert assignable_ids(db, proj, db.get(User, ub)) == {ub, uc}  # work goes down only
        assert [u.id for u in K.management_users(db, proj)] == [ua]  # the top of the branch
    h = _login(client, "c.aln@x.example")
    assert client.get(f"{API}/projects/{p['id']}", headers=h).status_code == 200  # placed in the tree, so they can open it


def _canvas(client, admin, pid):
    r = client.get(f"{API}/projects/{pid}/org/canvas", headers=admin)
    assert r.status_code == 200, r.text
    return r.json()


def _put(client, admin, pid, doc, **extra):
    body = {"revision": doc["revision"], "nodes": doc["nodes"], "links": doc.get("links", []), "sections": doc.get("sections", []),
            "root": doc.get("root"), "viewport": doc.get("viewport"), "settings": doc.get("settings"), **extra}
    return client.put(f"{API}/projects/{pid}/org/canvas", json=body, headers=admin)


def _keyed(nodes):
    return [{"key": n["id"], "parent_key": n["parent_id"], "designation": n["designation"], "user_id": n["user_id"], "color": n["color"],
             "hierarchy_team_id": n["hierarchy_team_id"], "kind": n["kind"], "x": n["x"], "y": n["y"], "section_key": n["section_id"], "edge": n["edge"]} for n in nodes]


def test_hierarchy_canvas_keeps_ids_layout_links_sections_and_versions(client, admin):
    cust = mk_customer(client, admin, "CNV")
    p = mk_project(client, admin, cust, "CNV1")
    a = _user(client, admin, "anupam.cnv@x.example", "project_manager")
    b = _user(client, admin, "bina.cnv@x.example", "team_member")
    doc = _canvas(client, admin, p["id"])
    assert doc["nodes"] == [] and doc["revision"] == 0
    first = {"revision": 0, "nodes": [
        {"key": "erp", "parent_key": None, "designation": "ERP", "kind": "department", "x": 0, "y": 140, "section_key": "s1"},
        {"key": "ta", "parent_key": "erp", "designation": "Team Anupam", "kind": "team", "x": 0, "y": 260},
        {"key": "pa", "parent_key": "ta", "designation": "Lead", "user_id": a, "kind": "person", "x": 0, "y": 380, "edge": {"type": "elbow"}},
        {"key": "fin", "parent_key": None, "designation": "Finance", "kind": "department", "x": 400, "y": 140},
        {"key": "ft", "parent_key": "fin", "designation": "Finance Team", "kind": "team", "x": 400, "y": 260},
        {"key": "pb", "parent_key": "ft", "designation": "", "user_id": b, "kind": "person", "x": 400, "y": 380}],
        "links": [{"key": "l1", "source_key": "pa", "target_key": "ft", "kind": "membership", "label": "Member of"},
                  {"key": "l2", "source_key": "ta", "target_key": "ft", "kind": "collaboration", "style": {"type": "curved", "dash": True}}],
        "sections": [{"key": "s1", "name": "ERP Division", "x": -40, "y": 100, "w": 300, "h": 360}],
        "root": {"x": 200, "y": 0}, "settings": {"direction": "DOWN"}}
    r = _put(client, admin, p["id"], first)
    assert r.status_code == 200, r.text
    d1 = r.json()
    assert d1["revision"] == 1 and len(d1["nodes"]) == 6 and len(d1["links"]) == 2 and d1["sections"][0]["name"] == "ERP Division"
    by = {n["designation"] or n["user_name"]: n for n in d1["nodes"]}
    assert by["ERP"]["section_id"] == d1["sections"][0]["id"] and by["Lead"]["edge"] == {"type": "elbow"} and by["ERP"]["y"] == 140
    # the older tree endpoint keeps ids and leaves the canvas layout alone
    old = [{"key": n["id"], "parent_key": n["parent_id"], "designation": n["designation"], "user_id": n["user_id"]} for n in d1["nodes"]]
    assert client.put(f"{API}/projects/{p['id']}/org/tree", json={"nodes": old}, headers=admin).status_code == 200
    d2 = _canvas(client, admin, p["id"])
    assert {n["id"] for n in d2["nodes"]} == {n["id"] for n in d1["nodes"]} and len(d2["links"]) == 2
    assert next(n for n in d2["nodes"] if n["designation"] == "ERP")["x"] == 0 and d2["revision"] == 2
    # a stale revision is refused, a fresh one saves; moving boxes alone is not a hierarchy change
    nodes = _keyed(d2["nodes"])
    for n in nodes:
        n["x"] = (n["x"] or 0) + 10
    links = [{"key": k["id"], "source_key": k["source_id"], "target_key": k["target_id"], "kind": k["kind"], "label": k["label"], "style": k["style"]} for k in d2["links"]]
    secs = [{"key": s["id"], "name": s["name"], "x": s["x"], "y": s["y"], "w": s["w"], "h": s["h"]} for s in d2["sections"]]
    assert _put(client, admin, p["id"], {**d2, "revision": 1, "nodes": nodes, "links": links, "sections": secs}).status_code == 409
    r = _put(client, admin, p["id"], {**d2, "nodes": nodes, "links": links, "sections": secs})
    assert r.status_code == 200, r.text
    d3 = r.json()
    assert next(n for n in d3["nodes"] if n["designation"] == "ERP")["x"] == 10 and {k["id"] for k in d3["links"]} == {k["id"] for k in d2["links"]}
    # the same person cannot be put in a second box: that is a membership link
    lead = next(n for n in d3["nodes"] if n["user_id"] == a)
    dup = _keyed(d3["nodes"]) + [{"key": "copy", "parent_key": next(n["id"] for n in d3["nodes"] if n["designation"] == "Finance Team"), "designation": "", "user_id": a, "kind": "person"}]
    r = _put(client, admin, p["id"], {**d3, "nodes": dup, "links": links, "sections": secs})
    assert r.status_code == 422 and "already in the tree" in r.text
    # loops, self-parent, bad links are refused
    loop = _keyed(d3["nodes"])
    loop[0]["parent_key"] = loop[0]["key"]
    assert _put(client, admin, p["id"], {**d3, "nodes": loop, "links": links, "sections": secs}).status_code == 422
    bad = links + [{"key": "x", "source_key": lead["id"], "target_key": lead["id"], "kind": "collaboration"}]
    assert _put(client, admin, p["id"], {**d3, "nodes": _keyed(d3["nodes"]), "links": bad, "sections": secs}).status_code == 422
    team = next(n for n in d3["nodes"] if n["designation"] == "Team Anupam")
    bad = links + [{"key": "x", "source_key": team["id"], "target_key": lead["id"], "kind": "membership"}]
    assert _put(client, admin, p["id"], {**d3, "nodes": _keyed(d3["nodes"]), "links": bad, "sections": secs}).status_code == 422
    # removing a box removes its links but not the boxes they pointed at
    keep = [n for n in _keyed(d3["nodes"]) if n["designation"] != "Team Anupam"]
    for n in keep:
        if n["parent_key"] == team["id"]:
            n["parent_key"] = next(x["id"] for x in d3["nodes"] if x["designation"] == "ERP")
    r = _put(client, admin, p["id"], {**d3, "nodes": keep, "links": [k for k in links if k["source_key"] != team["id"]], "sections": secs})
    assert r.status_code == 200, r.text
    d4 = r.json()
    assert len(d4["nodes"]) == 5 and [k["kind"] for k in d4["links"]] == ["membership"] and any(n["user_id"] == a for n in d4["nodes"])
    # a new box keyed by a fresh UUID keeps that id, so the editor never swaps keys after saving
    import uuid as _u
    fresh = str(_u.uuid4())
    r = _put(client, admin, p["id"], {**d4, "nodes": _keyed(d4["nodes"]) + [{"key": fresh, "parent_key": None, "designation": "QA", "kind": "team"}],
                                      "links": [{"key": k["id"], "source_key": k["source_id"], "target_key": k["target_id"], "kind": k["kind"]} for k in d4["links"]], "sections": secs})
    assert r.status_code == 200, r.text
    d4 = r.json()
    assert any(n["id"] == fresh for n in d4["nodes"]), [(n["id"], n["designation"]) for n in d4["nodes"]] + [fresh]
    # versions: the state before a hierarchy change is kept and can be read back; a named one can be added
    vs = client.get(f"{API}/projects/{p['id']}/org/canvas/versions", headers=admin).json()["items"]
    assert vs and all(v["auto"] for v in vs)
    snaps = [client.get(f"{API}/projects/{p['id']}/org/canvas/versions/{v['id']}", headers=admin).json()["snapshot"] for v in vs]
    assert any(n["designation"] == "Team Anupam" for s in snaps for n in s["nodes"])
    assert client.post(f"{API}/projects/{p['id']}/org/canvas/versions", json={"label": "Before go-live"}, headers=admin).status_code == 200
    assert client.get(f"{API}/projects/{p['id']}/org/canvas/versions", headers=admin).json()["items"][0]["label"] == "Before go-live"
    # only a Super Admin can change it; anyone on the project can read it
    h = _login(client, "anupam.cnv@x.example")
    assert client.get(f"{API}/projects/{p['id']}/org/canvas", headers=h).status_code == 200
    assert _put(client, h, p["id"], {**d4, "nodes": _keyed(d4["nodes"]), "links": [], "sections": secs}).status_code == 403
