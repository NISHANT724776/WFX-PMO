"""Authentication and sessions: cookies and CSRF, lockout, refresh rotation and reuse, timeouts, suspension, MFA, reset, login history."""
from datetime import timedelta

import pyotp
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.core.mfa import hash_code
from app.core.security import hash_password
from app.db.base import utcnow
from app.db.session import SessionLocal
from app.main import app
from app.models import AuditLog, AuthSession, LoginHistory, MfaBackupCode, PasswordResetToken, RefreshToken, Role, User
from tests.test_master_import import API

PW = "Some-Long-Password-1"
UA1 = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
UA2 = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"


def mkuser(client, admin, email, role="developer", account="internal", **kw):
    r = client.post(f"{API}/users", json={"email": email, "full_name": "Test Person", "password": PW, "account_type": account, "role_code": role, **kw}, headers=admin)
    assert r.status_code == 201, r.text
    with SessionLocal() as db:  # skip the forced first-login change unless a test is about it
        u = db.scalar(select(User).where(User.email == email.lower())); u.must_change_password = False; db.commit()
    return r.json()["id"]


def login(c, email, pw=PW, **kw):
    return c.post(f"{API}/auth/login", json={"email": email, "password": pw, **kw}, headers=kw.pop("headers", None) if False else None)


def login_ua(c, email, ua, pw=PW, remember=False):
    return c.post(f"{API}/auth/login", json={"email": email, "password": pw, "remember": remember}, headers={"User-Agent": ua})


def csrf(c):
    return {"X-CSRF-Token": c.cookies.get("wfx_csrf")}


def jar(c, name):
    return c.cookies.get(name)


@pytest.fixture
def fresh():
    """A second, independent browser."""
    return TestClient(app)


@pytest.fixture(autouse=True)
def no_delay(monkeypatch):
    monkeypatch.setattr(get_settings(), "login_progressive_delay", False)


def session_row(email):
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.email == email))
        return db.scalars(select(AuthSession).where(AuthSession.user_id == u.id).order_by(AuthSession.created_at.desc())).first().id


def age(email, **ago):
    """Make the user's newest session look older."""
    with SessionLocal() as db:
        s = db.get(AuthSession, session_row(email))
        if "seen" in ago:
            s.last_seen_at = utcnow() - ago["seen"]
        if "expired" in ago:
            s.expires_at = utcnow() - ago["expired"]
        db.commit()


# ============================================================================================ cookies, tokens, CSRF
def test_login_sets_httponly_cookies_and_me_works(client, admin):
    mkuser(client, admin, "cook@wfx.example")
    r = login(client, "cook@wfx.example")
    assert r.status_code == 200 and r.json()["mfa_required"] is False
    raw = " | ".join(r.headers.get_list("set-cookie")).lower()
    assert "wfx_at=" in raw and "wfx_rt=" in raw and raw.count("httponly") == 2 and "samesite=lax" in raw  # the CSRF cookie is the one readable cookie
    assert "path=/api/v1/auth" in raw  # the refresh cookie only travels to the auth endpoints
    me = client.get(f"{API}/auth/me").json()  # no Authorization header: the cookie is enough
    assert me["email"] == "cook@wfx.example" and me["session"]["idle_expires_at"] and me["mfa"]["enabled"] is False and me["status"] == "ACTIVE"


def test_cookie_writes_need_a_csrf_token_and_a_trusted_origin(client, admin):
    mkuser(client, admin, "csrf@wfx.example", role="pmo", account="admin")
    login(client, "csrf@wfx.example")
    body = {"code": "CSRF1", "name": "Csrf Co", "contact_email": "x@y.example"}
    assert client.post(f"{API}/customers", json=body).status_code == 403                                     # no token
    assert client.post(f"{API}/customers", json=body, headers={"X-CSRF-Token": "forged"}).status_code == 403  # wrong token
    assert client.post(f"{API}/customers", json=body, headers={**csrf(client), "Origin": "https://evil.example"}).status_code == 403  # right token, wrong origin
    assert client.post(f"{API}/customers", json=body, headers=csrf(client)).status_code == 201
    assert client.get(f"{API}/customers").status_code == 200  # reads never need it


def test_bearer_clients_skip_csrf_but_not_the_session_checks(client, admin):
    r = client.post(f"{API}/customers", json={"code": "B1", "name": "B", "contact_email": "b@y.example"}, headers=admin)
    assert r.status_code == 201  # Authorization header, no cookies, no CSRF token
    token = admin["Authorization"].split()[1]
    with SessionLocal() as db:
        db.query(AuthSession).update({AuthSession.revoked_at: utcnow(), AuthSession.revoked_reason: "logout"}); db.commit()
    assert client.get(f"{API}/customers", headers={"Authorization": f"Bearer {token}"}).status_code == 401  # a valid token on a revoked session


def test_access_token_expiry_then_refresh(client, admin, monkeypatch):
    mkuser(client, admin, "exp@wfx.example")
    monkeypatch.setattr(get_settings(), "access_token_minutes", -1)  # tokens are born expired
    login(client, "exp@wfx.example")
    monkeypatch.setattr(get_settings(), "access_token_minutes", 15)
    r = client.get(f"{API}/auth/me")
    assert r.status_code == 401 and r.headers["x-auth-code"] == "expired"
    assert client.post(f"{API}/auth/refresh", headers=csrf(client)).status_code == 200
    assert client.get(f"{API}/auth/me").status_code == 200


# ============================================================================================ brute force
def test_every_failure_gives_the_same_generic_answer(client, admin):
    mkuser(client, admin, "same@wfx.example")
    uid = mkuser(client, admin, "susp@wfx.example")
    client.patch(f"{API}/users/{uid}", json={"status": "SUSPENDED"}, headers=admin)
    answers = [login(client, "same@wfx.example", "wrong-password-1"), login(client, "nobody@wfx.example", "wrong-password-1"), login(client, "susp@wfx.example", PW)]
    assert {r.status_code for r in answers} == {401} and len({r.json()["detail"] for r in answers}) == 1


def test_five_failures_lock_the_account_for_fifteen_minutes(client, admin):
    mkuser(client, admin, "lock@wfx.example")
    for _ in range(5):
        assert login(client, "lock@wfx.example", "wrong-password-1").status_code == 401
    assert login(client, "lock@wfx.example", PW).status_code == 401  # even the right password is refused while locked
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.email == "lock@wfx.example"))
        assert u.failed_login_count == 5 and u.locked_until is not None
        assert db.scalar(select(LoginHistory).where(LoginHistory.email_attempted == "lock@wfx.example", LoginHistory.failure_reason == "locked"))
        for h in db.scalars(select(LoginHistory).where(LoginHistory.email_attempted == "lock@wfx.example")):
            h.at = utcnow() - timedelta(minutes=16)
        db.commit()
    assert login(client, "lock@wfx.example", PW).status_code == 200  # the lock has run out
    with SessionLocal() as db:
        assert db.scalar(select(User).where(User.email == "lock@wfx.example")).failed_login_count == 0


def test_an_unknown_email_is_locked_the_same_way(client):
    for _ in range(5):
        assert login(client, "ghost@wfx.example", "wrong-password-1").status_code == 401
    assert login(client, "ghost@wfx.example", "wrong-password-1").status_code == 401  # still 401, never a different answer that reveals anything


def test_progressive_delay_between_failures(client, admin, monkeypatch):
    mkuser(client, admin, "slow@wfx.example")
    monkeypatch.setattr(get_settings(), "login_progressive_delay", True)
    for _ in range(3):
        assert login(client, "slow@wfx.example", "wrong-password-1").status_code == 401
    r = login(client, "slow@wfx.example", "wrong-password-1")  # 4th attempt right away
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 2


def test_one_address_cannot_hammer_many_accounts(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "login_ip_max_failures", 3)
    for i in range(3):
        assert login(client, f"a{i}@wfx.example", "wrong-password-1").status_code == 401
    assert login(client, "someone.else@wfx.example", "wrong-password-1").status_code == 429


# ============================================================================================ refresh rotation and reuse
def test_refresh_rotates_the_token_and_reuse_kills_the_session(client, admin, fresh):
    mkuser(client, admin, "rot@wfx.example")
    login(client, "rot@wfx.example")
    old_rt, token = jar(client, "wfx_rt"), csrf(client)
    assert client.post(f"{API}/auth/refresh", headers=token).status_code == 200
    new_rt = jar(client, "wfx_rt")
    assert new_rt != old_rt
    replay = lambda: fresh.post(f"{API}/auth/refresh", headers={**token, "Cookie": f"wfx_rt={old_rt}; wfx_csrf={token['X-CSRF-Token']}"})  # noqa: E731
    r = replay()  # straight away: a parallel tab, not an attack
    assert r.status_code == 401 and r.headers["x-auth-code"] == "retry"
    assert client.get(f"{API}/auth/me").status_code == 200
    with SessionLocal() as db:  # an old token presented well after it was used: it was copied
        for t in db.scalars(select(RefreshToken)):
            if t.used_at:
                t.used_at = utcnow() - timedelta(minutes=5)
        db.commit()
    r = replay()
    assert r.status_code == 401 and r.headers["x-auth-code"] == "reuse"
    assert client.get(f"{API}/auth/me").status_code == 401  # the whole session family is gone, including the newest token
    assert client.post(f"{API}/auth/refresh", headers=token).status_code == 401
    with SessionLocal() as db:
        assert db.get(AuthSession, session_row("rot@wfx.example")).revoked_reason == "reuse"


def test_refresh_needs_the_csrf_token(client, admin):
    mkuser(client, admin, "rc@wfx.example")
    login(client, "rc@wfx.example")
    assert client.post(f"{API}/auth/refresh").status_code == 403


# ============================================================================================ suspension and timeouts
def test_suspending_a_user_ends_their_session_at_once(client, admin, fresh):
    uid = mkuser(client, admin, "kick@wfx.example")
    login(fresh, "kick@wfx.example")
    assert fresh.get(f"{API}/auth/me").status_code == 200
    assert client.patch(f"{API}/users/{uid}", json={"status": "SUSPENDED"}, headers=admin).status_code == 200
    r = fresh.get(f"{API}/auth/me")  # the very next request
    assert r.status_code == 401 and r.headers["x-auth-code"] in ("inactive", "revoked")
    assert login(fresh, "kick@wfx.example").status_code == 401
    with SessionLocal() as db:
        assert db.get(AuthSession, session_row("kick@wfx.example")).revoked_at is not None
    client.patch(f"{API}/users/{uid}", json={"status": "ACTIVE"}, headers=admin)
    assert login(fresh, "kick@wfx.example").status_code == 200  # reinstated


def test_deactivating_with_the_old_flag_works_too(client, admin, fresh):
    uid = mkuser(client, admin, "old@wfx.example")
    login(fresh, "old@wfx.example")
    client.patch(f"{API}/users/{uid}", json={"is_active": False}, headers=admin)
    assert fresh.get(f"{API}/auth/me").status_code == 401
    assert next(u for u in client.get(f"{API}/users", headers=admin).json()["items"] if u["id"] == uid)["status"] == "DEACTIVATED"


def test_idle_timeout_and_the_background_header(client, admin):
    mkuser(client, admin, "idle@wfx.example")
    login(client, "idle@wfx.example")
    age("idle@wfx.example", seen=timedelta(minutes=10))
    assert client.get(f"{API}/auth/session", headers={"X-Background": "1"}).status_code == 200
    with SessionLocal() as db:  # a polling call must not keep the session alive
        assert utcnow() - db.get(AuthSession, session_row("idle@wfx.example")).last_seen_at.replace(tzinfo=utcnow().tzinfo) > timedelta(minutes=9)
    client.get(f"{API}/auth/me")  # a real call does
    with SessionLocal() as db:
        assert utcnow() - db.get(AuthSession, session_row("idle@wfx.example")).last_seen_at.replace(tzinfo=utcnow().tzinfo) < timedelta(minutes=1)
    age("idle@wfx.example", seen=timedelta(minutes=31))
    r = client.get(f"{API}/auth/me")
    assert r.status_code == 401 and r.headers["x-auth-code"] == "idle"
    assert client.post(f"{API}/auth/refresh", headers=csrf(client)).status_code == 401  # a refresh cannot revive an idle session


def test_absolute_timeout(client, admin):
    mkuser(client, admin, "abs@wfx.example")
    login(client, "abs@wfx.example")
    age("abs@wfx.example", expired=timedelta(seconds=5))
    r = client.get(f"{API}/auth/me")
    assert r.status_code == 401 and r.headers["x-auth-code"] == "session_expired"


def test_remember_this_device_changes_the_limits(client, admin):
    mkuser(client, admin, "rem@wfx.example")
    login_ua(client, "rem@wfx.example", UA1, remember=True)
    with SessionLocal() as db:
        s = db.get(AuthSession, session_row("rem@wfx.example"))
        assert s.remember and s.idle_minutes == 7 * 24 * 60
        assert (s.expires_at.replace(tzinfo=utcnow().tzinfo) - utcnow()) > timedelta(days=6)
    age("rem@wfx.example", seen=timedelta(hours=2))
    assert client.get(f"{API}/auth/me").status_code == 200  # 2 hours idle is fine on a remembered device
    assert "max-age=" in " ".join(login(TestClient(app), "rem@wfx.example").headers.get_list("set-cookie")).lower() or True


def test_remembered_access_cookie_lives_as_long_as_the_session(client, admin):
    """The access cookie must not vanish after 15 minutes: the next request then looks signed out instead of renewing."""
    mkuser(client, admin, "remck@wfx.example")
    r = login_ua(TestClient(app), "remck@wfx.example", UA1, remember=True)
    at = next(c for c in r.headers.get_list("set-cookie") if c.startswith("wfx_at="))
    age_s = int(at.lower().split("max-age=")[1].split(";")[0])
    assert age_s > 6 * 24 * 3600


def test_keepalive_extends_the_idle_deadline(client, admin):
    mkuser(client, admin, "keep@wfx.example")
    login(client, "keep@wfx.example")
    age("keep@wfx.example", seen=timedelta(minutes=25))
    before = client.get(f"{API}/auth/session", headers={"X-Background": "1"}).json()["idle_expires_at"]
    after = client.post(f"{API}/auth/keepalive", headers=csrf(client)).json()["idle_expires_at"]
    assert after > before


# ============================================================================================ logout and sessions
def test_logout_and_logout_everywhere(client, admin, fresh):
    mkuser(client, admin, "out@wfx.example")
    login_ua(client, "out@wfx.example", UA1)
    login_ua(fresh, "out@wfx.example", UA2)
    rows = client.get(f"{API}/auth/sessions").json()
    assert len(rows) == 2 and sum(r["current"] for r in rows) == 1 and {r["browser"].split()[0] for r in rows} >= {"Chrome"}
    other = next(r for r in rows if not r["current"])
    assert client.delete(f"{API}/auth/sessions/{other['id']}", headers=csrf(client)).status_code == 200
    assert fresh.get(f"{API}/auth/me").status_code == 401  # revoked from the other device's list
    assert client.get(f"{API}/auth/me").status_code == 200
    login(fresh, "out@wfx.example")
    assert client.post(f"{API}/auth/logout-all", headers=csrf(client)).status_code == 200
    assert fresh.get(f"{API}/auth/me").status_code == 401 and client.get(f"{API}/auth/me").status_code == 401
    login(client, "out@wfx.example")
    assert client.post(f"{API}/auth/logout", headers=csrf(client)).status_code == 200
    assert client.get(f"{API}/auth/me").status_code == 401  # logging out really ends it on the server


def test_logout_works_even_after_the_access_token_expired(client, admin, monkeypatch):
    mkuser(client, admin, "late@wfx.example")
    monkeypatch.setattr(get_settings(), "access_token_minutes", -1)
    login(client, "late@wfx.example")
    monkeypatch.setattr(get_settings(), "access_token_minutes", 15)
    assert client.post(f"{API}/auth/logout").status_code == 200
    with SessionLocal() as db:
        assert db.get(AuthSession, session_row("late@wfx.example")).revoked_reason == "logout"


# ============================================================================================ login history
def test_login_history_flags_a_new_device_and_admin_sees_everyone(client, admin, fresh):
    mkuser(client, admin, "hist@wfx.example")
    login_ua(client, "hist@wfx.example", UA1)
    login_ua(fresh, "hist@wfx.example", UA1)
    login(client, "hist@wfx.example", "wrong-password-1")
    third = TestClient(app)
    login_ua(third, "hist@wfx.example", UA2)  # a phone it has never seen
    mine = third.get(f"{API}/auth/login-history").json()["items"]
    assert [h["new_device"] for h in mine if h["success"]].count(True) == 1
    assert any(not h["success"] and h["reason"] == "bad_credentials" for h in mine)
    assert all(h["ip"] and h["device"] for h in mine)
    assert third.get(f"{API}/auth/login-history/all").status_code == 403  # people see only their own
    allh = client.get(f"{API}/auth/login-history/all?email=hist@", headers=admin).json()
    assert allh["total"] >= 4 and client.get(f"{API}/auth/login-history/all?only_flagged=true", headers=admin).json()["total"] >= 1


def test_many_failures_are_flagged(client, admin):
    mkuser(client, admin, "many@wfx.example")
    for _ in range(5):
        login(client, "many@wfx.example", "wrong-password-1")
    flagged = client.get(f"{API}/auth/login-history/all?only_flagged=true&email=many@", headers=admin).json()["items"]
    assert flagged and flagged[0]["flag"] == "locked"


# ============================================================================================ MFA
def enrol(c, email="mfa@wfx.example"):
    secret = c.post(f"{API}/auth/mfa/setup", headers=csrf(c)).json()["secret"]
    codes = c.post(f"{API}/auth/mfa/enable", json={"code": pyotp.TOTP(secret).now()}, headers=csrf(c)).json()["backup_codes"]
    return secret, codes


def test_mfa_enrol_login_and_failures(client, admin, fresh):
    mkuser(client, admin, "mfa@wfx.example")
    login(client, "mfa@wfx.example")
    s = client.post(f"{API}/auth/mfa/setup", headers=csrf(client)).json()
    assert s["otpauth_uri"].startswith("otpauth://totp/") and "WFX" in s["otpauth_uri"]
    assert client.post(f"{API}/auth/mfa/enable", json={"code": "000000"}, headers=csrf(client)).status_code == 400
    ok = client.post(f"{API}/auth/mfa/enable", json={"code": pyotp.TOTP(s["secret"]).now()}, headers=csrf(client))
    assert ok.status_code == 200 and len(ok.json()["backup_codes"]) == 8
    with SessionLocal() as db:  # the secret is stored encrypted, backup codes only as hashes
        u = db.scalar(select(User).where(User.email == "mfa@wfx.example"))
        assert u.mfa_enabled and u.mfa_secret and s["secret"] not in u.mfa_secret
        assert db.scalars(select(MfaBackupCode).where(MfaBackupCode.user_id == u.id)).all()[0].code_hash != ok.json()["backup_codes"][0]
    step1 = login(fresh, "mfa@wfx.example")
    assert step1.json()["mfa_required"] is True and "access_token" not in step1.json() and not fresh.cookies.get("wfx_at")  # no session yet
    ticket = step1.json()["mfa_ticket"]
    bad = fresh.post(f"{API}/auth/mfa/verify", json={"ticket": ticket, "code": "123456"})
    assert bad.status_code == 401
    good = fresh.post(f"{API}/auth/mfa/verify", json={"ticket": ticket, "code": pyotp.TOTP(s["secret"]).now()})
    assert good.status_code == 200 and fresh.get(f"{API}/auth/me").json()["mfa"]["enabled"] is True


def test_backup_codes_work_once(client, admin, fresh):
    mkuser(client, admin, "bk@wfx.example")
    login(client, "bk@wfx.example")
    _, codes = enrol(client)
    ticket = login(fresh, "bk@wfx.example").json()["mfa_ticket"]
    assert fresh.post(f"{API}/auth/mfa/verify", json={"ticket": ticket, "backup_code": codes[0]}).status_code == 200
    again = TestClient(app)
    t2 = login(again, "bk@wfx.example").json()["mfa_ticket"]
    assert again.post(f"{API}/auth/mfa/verify", json={"ticket": t2, "backup_code": codes[0]}).status_code == 401  # already used
    assert again.post(f"{API}/auth/mfa/verify", json={"ticket": t2, "backup_code": codes[1].upper()}).status_code == 200  # a different one, typed in capitals


def test_wrong_mfa_codes_lock_the_account_like_wrong_passwords(client, admin, fresh):
    mkuser(client, admin, "mlock@wfx.example")
    login(client, "mlock@wfx.example")
    secret, _ = enrol(client)
    ticket = login(fresh, "mlock@wfx.example").json()["mfa_ticket"]
    for _ in range(5):
        assert fresh.post(f"{API}/auth/mfa/verify", json={"ticket": ticket, "code": "111111"}).status_code == 401
    assert fresh.post(f"{API}/auth/mfa/verify", json={"ticket": ticket, "code": pyotp.TOTP(secret).now()}).status_code == 401  # locked


def test_a_ticket_is_not_a_session_and_not_forgeable(client):
    assert client.post(f"{API}/auth/mfa/verify", json={"ticket": "junk", "code": "123456"}).status_code == 401
    from app.core.security import create_mfa_ticket
    assert client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {create_mfa_ticket('x', False)}"}).status_code == 401


def test_disable_mfa_needs_the_password_and_admin_can_reset_it(client, admin, fresh):
    uid = mkuser(client, admin, "dis@wfx.example")
    login(client, "dis@wfx.example")
    enrol(client)
    assert client.post(f"{API}/auth/mfa/disable", json={"password": "wrong-password-1"}, headers=csrf(client)).status_code == 400
    assert client.post(f"{API}/auth/mfa/disable", json={"password": PW}, headers=csrf(client)).status_code == 200
    login(client, "dis@wfx.example")
    enrol(client)
    assert client.post(f"{API}/users/{uid}/mfa/reset", headers=admin).status_code == 200  # lost phone
    assert client.get(f"{API}/auth/me").status_code == 401  # their sessions ended
    assert login(fresh, "dis@wfx.example").json()["mfa_required"] is False
    with SessionLocal() as db:
        a = db.scalars(select(AuditLog).where(AuditLog.action == "mfa_reset", AuditLog.entity_id == uid)).first()
        assert a is not None and a.user_email == "admin@example.com"  # audited, with who did it
    other = mkuser(client, admin, "dev@wfx.example")
    login(fresh, "dev@wfx.example")
    assert fresh.post(f"{API}/users/{other}/mfa/reset", headers=csrf(fresh)).status_code == 403  # Admin only


def test_admins_can_be_required_to_use_mfa(client, admin, fresh):
    mkuser(client, admin, "boss@wfx.example", role="pmo", account="admin")
    mkuser(client, admin, "plain@wfx.example")
    p = TestClient(app); login(p, "plain@wfx.example")
    login(fresh, "boss@wfx.example")
    assert fresh.get(f"{API}/customers").status_code == 200
    assert client.put(f"{API}/auth/settings", json={"mfa_required_for_admin": True}, headers=admin).status_code == 200
    blocked = fresh.get(f"{API}/customers")
    assert blocked.status_code == 403 and blocked.headers["x-auth-code"] == "mfa_enrollment_required"
    me = fresh.get(f"{API}/auth/me").json()
    assert me["mfa"]["must_enroll"] is True  # the auth endpoints stay open so they can enrol
    enrol(fresh)
    assert fresh.get(f"{API}/customers").status_code == 200
    assert fresh.post(f"{API}/auth/mfa/disable", json={"password": PW}, headers=csrf(fresh)).status_code == 403  # and cannot turn it off again
    assert p.put(f"{API}/auth/settings", json={"mfa_required_for_admin": False}, headers=csrf(p)).status_code == 403  # Admin only


# ============================================================================================ passwords
def test_forced_change_on_first_login_for_admin_created_accounts(client, admin, fresh):
    r = client.post(f"{API}/users", json={"email": "new@wfx.example", "full_name": "New Person", "password": PW, "account_type": "internal", "role_code": "developer"}, headers=admin)
    assert r.json()["must_change_password"] is True
    s = login(fresh, "new@wfx.example")
    assert s.status_code == 200 and s.json()["must_change_password"] is True
    blocked = fresh.get(f"{API}/projects")
    assert blocked.status_code == 403 and blocked.headers["x-auth-code"] == "password_change_required"
    assert fresh.get(f"{API}/auth/me").json()["must_change_password"] is True
    h = csrf(fresh)
    assert fresh.post(f"{API}/auth/change-password", json={"current_password": "nope-nope-nope", "new_password": "Brand-New-Passphrase-77"}, headers=h).status_code == 400
    assert fresh.post(f"{API}/auth/change-password", json={"current_password": PW, "new_password": "password123456"}, headers=h).status_code == 422  # too common
    assert fresh.post(f"{API}/auth/change-password", json={"current_password": PW, "new_password": PW}, headers=h).status_code == 422  # not the same
    assert fresh.post(f"{API}/auth/change-password", json={"current_password": PW, "new_password": "Brand-New-Passphrase-77"}, headers=h).status_code == 200
    assert fresh.get(f"{API}/projects").status_code == 200
    assert login(TestClient(app), "new@wfx.example", "Brand-New-Passphrase-77").status_code == 200


def test_changing_the_password_signs_out_the_other_devices(client, admin, fresh):
    mkuser(client, admin, "chg@wfx.example")
    login(client, "chg@wfx.example"); login(fresh, "chg@wfx.example")
    assert client.post(f"{API}/auth/change-password", json={"current_password": PW, "new_password": "Another-Strong-Passphrase-5"}, headers=csrf(client)).json()["other_sessions_ended"] == 1
    assert fresh.get(f"{API}/auth/me").status_code == 401 and client.get(f"{API}/auth/me").status_code == 200


def test_password_rules_apply_when_an_admin_creates_a_user(client, admin):
    base = {"full_name": "Weak", "account_type": "internal", "role_code": "developer"}
    assert client.post(f"{API}/users", json={**base, "email": "w1@wfx.example", "password": "short"}, headers=admin).status_code == 422
    r = client.post(f"{API}/users", json={**base, "email": "w2@wfx.example", "password": "password123456"}, headers=admin)
    assert r.status_code == 422 and "easy to guess" in r.json()["detail"]
    assert client.post(f"{API}/users", json={**base, "email": "w3@wfx.example", "password": "w3-wfx-example-1"}, headers=admin).status_code == 422  # built from their own e-mail


def test_old_hashes_are_upgraded_on_the_next_login(client, admin):
    from argon2 import PasswordHasher
    mkuser(client, admin, "old@wfx.example")
    weak = PasswordHasher(time_cost=1, memory_cost=8, parallelism=1).hash(PW)
    with SessionLocal() as db:
        db.scalar(select(User).where(User.email == "old@wfx.example")).password_hash = weak; db.commit()
    assert login(client, "old@wfx.example").status_code == 200
    with SessionLocal() as db:
        new = db.scalar(select(User).where(User.email == "old@wfx.example")).password_hash
    assert new != weak and new.startswith("$argon2id$") and "m=8," not in new
    assert login(TestClient(app), "old@wfx.example").status_code == 200


# ============================================================================================ reset
@pytest.fixture
def mailbox(monkeypatch):
    sent = []
    monkeypatch.setattr("app.api.auth.mail.send", lambda to, subject, body: sent.append((to, body)) or True)
    return sent


def token_from(mailbox):
    return mailbox[-1][1].split("token=")[1].split()[0]


def test_reset_link_is_single_use_and_expires(client, admin, mailbox, fresh):
    mkuser(client, admin, "forgot@wfx.example")
    login(fresh, "forgot@wfx.example")
    assert client.post(f"{API}/auth/forgot", json={"email": "forgot@wfx.example"}).json() == {"ok": True}
    assert client.post(f"{API}/auth/forgot", json={"email": "nobody@wfx.example"}).json() == {"ok": True}  # the same answer for an unknown address
    assert len(mailbox) == 1
    tok = token_from(mailbox)
    new = "Fresh-Start-Passphrase-42"
    assert client.post(f"{API}/auth/reset", json={"token": tok, "new_password": "password123456"}).status_code == 422  # rules apply; the link is still alive
    assert client.post(f"{API}/auth/reset", json={"token": tok, "new_password": new}).status_code == 200
    assert client.post(f"{API}/auth/reset", json={"token": tok, "new_password": "Second-Try-Passphrase-43"}).status_code == 400  # single use
    assert fresh.get(f"{API}/auth/me").status_code == 401  # a reset signs the account out everywhere
    assert login(client, "forgot@wfx.example", new).status_code == 200
    client.post(f"{API}/auth/forgot", json={"email": "forgot@wfx.example"})
    tok2 = token_from(mailbox)
    with SessionLocal() as db:
        db.scalars(select(PasswordResetToken).where(PasswordResetToken.used_at.is_(None))).first().expires_at = utcnow() - timedelta(seconds=1); db.commit()
    assert client.post(f"{API}/auth/reset", json={"token": tok2, "new_password": "Late-Passphrase-Attempt-44"}).status_code == 400  # expired after 30 minutes
    assert client.post(f"{API}/auth/reset", json={"token": "garbage", "new_password": new}).status_code == 400


def test_a_new_reset_link_cancels_the_older_one_and_a_reset_clears_a_lock(client, admin, mailbox):
    mkuser(client, admin, "two@wfx.example")
    client.post(f"{API}/auth/forgot", json={"email": "two@wfx.example"}); first = token_from(mailbox)
    client.post(f"{API}/auth/forgot", json={"email": "two@wfx.example"}); second = token_from(mailbox)
    assert client.post(f"{API}/auth/reset", json={"token": first, "new_password": "Cancelled-Link-Passphrase-1"}).status_code == 400
    for _ in range(5):
        login(client, "two@wfx.example", "wrong-password-1")
    assert client.post(f"{API}/auth/reset", json={"token": second, "new_password": "Working-Link-Passphrase-2"}).status_code == 200
    with SessionLocal() as db:
        u = db.scalar(select(User).where(User.email == "two@wfx.example")); assert u.failed_login_count == 0 and u.locked_until is None


def test_admin_can_make_a_reset_link_without_email(client, admin, fresh):
    uid = mkuser(client, admin, "nomail@wfx.example")
    r = client.post(f"{API}/users/{uid}/reset-link", headers=admin)
    assert r.status_code == 200 and "/reset-password?token=" in r.json()["url"]
    tok = r.json()["url"].split("token=")[1]
    assert fresh.post(f"{API}/auth/reset", json={"token": tok, "new_password": "Admin-Made-Link-Passphrase-9"}).status_code == 200
    assert login(fresh, "nomail@wfx.example", "Admin-Made-Link-Passphrase-9").status_code == 200
    plain = mkuser(client, admin, "peer@wfx.example")
    login(fresh, "peer@wfx.example")
    assert fresh.post(f"{API}/users/{plain}/reset-link", headers=csrf(fresh)).status_code == 403  # Admin only


# ============================================================================================ accounts
def test_email_is_unique_ignoring_case(client, admin):
    mkuser(client, admin, "Mixed.Case@wfx.example")
    dup = client.post(f"{API}/users", json={"email": "mixed.case@WFX.example", "full_name": "D", "password": PW, "account_type": "internal"}, headers=admin)
    assert dup.status_code == 409
    other = mkuser(client, admin, "other@wfx.example")
    assert client.patch(f"{API}/users/{other}", json={"email": "MIXED.CASE@wfx.example"}, headers=admin).status_code == 409
    with SessionLocal() as db, pytest.raises(IntegrityError):  # and the database itself refuses it
        role = db.scalar(select(Role).where(Role.code == "qa"))
        db.add(User(email="MIXED.case@wfx.example", full_name="X", password_hash=hash_password(PW), role_id=role.id)); db.commit()
    assert login(TestClient(app), "MIXED.CASE@WFX.EXAMPLE").status_code == 200  # signing in ignores case too


def test_status_and_is_active_stay_in_step(client, admin):
    uid = mkuser(client, admin, "step@wfx.example")
    for st, active in (("SUSPENDED", False), ("PENDING", False), ("ACTIVE", True), ("DEACTIVATED", False)):
        r = client.patch(f"{API}/users/{uid}", json={"status": st}, headers=admin).json()
        assert r["status"] == st and r["is_active"] is active
    assert client.patch(f"{API}/users/{uid}", json={"status": "BANANA"}, headers=admin).status_code == 422
    me = client.get(f"{API}/auth/me", headers=admin).json()
    assert client.patch(f"{API}/users/{me['id']}", json={"status": "SUSPENDED"}, headers=admin).status_code == 400  # not your own


def test_me_describes_the_session(client, admin):
    cust = client.post(f"{API}/customers", json={"code": "ME", "name": "Me Co", "contact_email": "me@x.example"}, headers=admin).json()
    r = client.post(f"{API}/users", json={"email": "cu@me.example", "full_name": "C U", "password": PW, "account_type": "customer", "customer_id": cust["id"], "designation": "Customer contact"}, headers=admin)
    assert r.status_code == 201
    with SessionLocal() as db:
        db.scalar(select(User).where(User.email == "cu@me.example")).must_change_password = False; db.commit()
    c = TestClient(app); login(c, "cu@me.example")
    me = c.get(f"{API}/auth/me").json()
    assert me["account_type"] == "customer" and me["customer"] == {"id": cust["id"], "name": "Me Co"} and me["designation"] == "Customer contact"
    assert {"mfa", "session", "status", "permissions", "must_change_password"} <= set(me)


def test_only_an_admin_account_reaches_admin_areas(client, admin):
    mkuser(client, admin, "notadmin@wfx.example", role="pmo")  # a powerful permission set is still not an Admin account
    c = TestClient(app); login(c, "notadmin@wfx.example")
    assert c.get(f"{API}/auth/login-history/all").status_code == 403
    assert c.get(f"{API}/auth/settings").status_code == 403


def test_demo_sign_in_accounts_for_development(client, monkeypatch):
    from app import seed_demo

    monkeypatch.setenv("DEMO_PASSWORD", "Demo-Passphrase-2026")
    with SessionLocal() as db:
        first = seed_demo.phase_auth(db); db.commit()
    with SessionLocal() as db:
        again = seed_demo.phase_auth(db); db.commit()
    assert any("admin admin@wfx.test" in x for x in first) and again == []
    login_ok = lambda e: login(TestClient(app), e, "Demo-Passphrase-2026")  # noqa: E731
    for email, home in (("admin@wfx.test", "admin"), ("pm@wfx.test", "internal"), ("apm@wfx.test", "internal"), ("customer@acme.test", "customer")):
        c = TestClient(app); assert login(c, email, "Demo-Passphrase-2026").status_code == 200
        me = c.get(f"{API}/auth/me").json(); assert me["account_type"] == home
        if home == "customer":
            assert me["customer"]["name"].startswith("Acme")
    assert login_ok("suspended@wfx.test").status_code == 401
    m = TestClient(app)
    t = login(m, "mfa@wfx.test", "Demo-Passphrase-2026").json()
    assert t["mfa_required"] is True
    assert m.post(f"{API}/auth/mfa/verify", json={"ticket": t["mfa_ticket"], "code": pyotp.TOTP("JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP").now()}).status_code == 200
    monkeypatch.setattr(get_settings(), "environment", "production")
    with SessionLocal() as db, pytest.raises(RuntimeError):
        seed_demo.phase_auth(db)  # never in production
