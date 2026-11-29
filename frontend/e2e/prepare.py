"""Builds a throw-away database for the browser tests: migrated, seeded, with Gaurav, Nishant and Vaibhav, one project, and the first hand-offs.
Run from the backend folder by playwright.config.ts. Nothing here touches the real dev database."""
import os
import sys

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient

from app.db.session import SessionLocal
from app.main import app
from app.seed import seed
from app.seed_demo import phase_trio

PW = os.environ["DEMO_PASSWORD"]
API = "/api/v1"

command.upgrade(Config("alembic.ini"), "head")
with SessionLocal() as db:
    seed(db)
    phase_trio(db)
    db.commit()

with TestClient(app) as c:
    def login(email):
        r = c.post(f"{API}/auth/login", json={"email": email, "password": PW})
        assert r.status_code == 200, r.text
        c.cookies.clear()
        return {"Authorization": "Bearer " + r.json()["access_token"]}

    g, n = login("gaurav@wfx.test"), login("nishant@wfx.test")
    users = c.get(f"{API}/users?size=100", headers=g).json()["items"]
    ids = {u["email"]: u["id"] for u in users}
    teams = c.get(f"{API}/hierarchy/teams", headers=g).json()
    teams = teams if isinstance(teams, list) else teams["items"]
    team = next(t for t in teams if t["name"] == "Trio team")
    cust = c.post(f"{API}/customers", json={"code": "E2E", "name": "E2E Customer", "contact_email": "e2e@x.example"}, headers=g).json()
    p = c.post(f"{API}/projects", json={"customer_id": cust["id"], "code": "E2E-1", "name": "E2E Project", "team_id": team["id"], "status": "ACTIVE"}, headers=g)
    assert p.status_code == 201, p.text
    pid = p.json()["id"]
    base = f"{API}/projects/{pid}/work-items"
    t1 = c.post(base, json={"title": "Prepare the sign-off pack", "responsible_user_ids": [ids["nishant@wfx.test"]], "notification_user_ids": [ids["vaibhav@wfx.test"]]}, headers=g)
    assert t1.status_code == 201, t1.text
    t2 = c.post(base, json={"title": "Collect the figures", "parent_id": t1.json()["id"], "responsible_user_ids": [ids["vaibhav@wfx.test"]]}, headers=n)
    assert t2.status_code == 201, t2.text
    t3 = c.post(base, json={"title": "Review the totals", "parent_id": t1.json()["id"], "responsible_user_ids": [ids["vaibhav@wfx.test"]]}, headers=n)
    assert t3.status_code == 201, t3.text
    cu = c.post(f"{API}/users", json={"email": "customer@wfx.test", "full_name": "Carla Customer", "password": PW, "account_type": "customer", "customer_id": cust["id"], "is_customer_admin": True}, headers=g)
    assert cu.status_code == 201, cu.text
    from sqlalchemy import select

    from app.models import User

    with SessionLocal() as db:  # accounts made through the API must change their password at first sign-in; this one signs in straight away
        db.scalar(select(User).where(User.email == "customer@wfx.test")).must_change_password = False
        db.commit()
    with open(os.environ["E2E_INFO"], "w") as f:
        f.write(pid)
print("prepared", pid)
sys.stdout.flush()
