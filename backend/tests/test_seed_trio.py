from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import HierarchyTeam, User
from app.seed_demo import phase_trio
from tests.test_access import API


def test_trio_seed_is_safe_to_repeat_and_the_three_can_sign_in(client, monkeypatch):
    monkeypatch.setenv("DEMO_PASSWORD", "Trio-Seed-Pass-1")
    with SessionLocal() as db:
        first = phase_trio(db)
        db.commit()
        assert any("gaurav@wfx.test" in x for x in first) and any("Trio team" in x for x in first)
    with SessionLocal() as db:
        assert phase_trio(db) == []  # nothing new the second time
        assert len(list(db.scalars(select(User).where(User.email.in_(["gaurav@wfx.test", "nishant@wfx.test", "vaibhav@wfx.test"]))))) == 3
        assert db.scalar(select(HierarchyTeam.id).where(HierarchyTeam.name == "Trio team"))
    for email in ("gaurav@wfx.test", "nishant@wfx.test", "vaibhav@wfx.test"):
        assert client.post(f"{API}/auth/login", json={"email": email, "password": "Trio-Seed-Pass-1"}).status_code == 200, email
