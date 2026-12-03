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
