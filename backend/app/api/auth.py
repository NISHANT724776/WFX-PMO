"""Sign-in, sessions, password, MFA and security settings."""
import uuid
from datetime import timedelta
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.core import mail, mfa, passwords, sessions
from app.core.audit import write_audit
from app.core.deps import current_user, get_db, require_account_type
from app.core.security import create_mfa_ticket, decode_mfa_ticket, hash_password, needs_rehash, verify_password
from app.db.base import utcnow
from app.models import AppSetting, AuthSession, Customer, LoginHistory, MfaBackupCode, PasswordResetToken, RefreshToken, User

router = APIRouter()

# One message for every way a sign-in can fail, so the answer never reveals whether an account exists, is locked or is suspended.
GENERIC = "Invalid email or password, or the account is temporarily unavailable."
MFA_SETTING = "mfa_required_for_admin"


# ----------------------------------------------------------------------------------------------------------------- schemas
class LoginIn(BaseModel):
    email: EmailStr
    password: str
    remember: bool = False


class MfaVerifyIn(BaseModel):
    ticket: str
    code: Optional[str] = None
    backup_code: Optional[str] = None


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(max_length=200)


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    token: str
    new_password: str = Field(max_length=200)


class PasswordIn(BaseModel):
    password: str


class CodeIn(BaseModel):
    code: str


class SettingsIn(BaseModel):
    mfa_required_for_admin: bool


# ----------------------------------------------------------------------------------------------------------------- helpers
def _lock_state(db: Session, email: str, now):
    """(failures inside the current window, is the account locked, when the lock ends). Counted by the e-mail typed, so a made-up address behaves exactly like a real one."""
    s = get_settings()
    win = timedelta(minutes=s.login_lock_minutes)
    last_lock = db.scalar(select(func.max(LoginHistory.at)).where(LoginHistory.email_attempted == email, LoginHistory.flag == "locked"))
    last_ok = db.scalar(select(func.max(LoginHistory.at)).where(LoginHistory.email_attempted == email, LoginHistory.success.is_(True)))
    last_lock, last_ok = sessions.aware(last_lock), sessions.aware(last_ok)
    floor = max([t for t in (last_lock, last_ok, now - win) if t is not None])
    fails = sorted([sessions.aware(t) for t in db.scalars(select(LoginHistory.at).where(LoginHistory.email_attempted == email, LoginHistory.success.is_(False), LoginHistory.at > floor))], reverse=True)
    locked = last_lock is not None and now - last_lock < win and (last_ok is None or last_ok < last_lock)
    return fails, locked, (last_lock + win if locked else None)


def _record(db: Session, request: Request, email: str, user: User | None, ok: bool, reason: str | None = None, flag: str | None = None, new_device: bool = False) -> None:
    info = sessions.device_info(request)
    db.add(LoginHistory(user_id=user.id if user else None, email_attempted=email, success=ok, failure_reason=reason, ip=sessions.client_ip(request),
                        user_agent=info["user_agent"], device=info["device"], at=utcnow(), new_device=new_device, flag=flag))


def _fail(db: Session, request: Request, email: str, user: User | None, reason: str, fails_before: int) -> HTTPException:
    """Record a failed attempt, lock the account on the 5th, and answer with the generic message."""
    s = get_settings()
    now = utcnow()
    if reason == "locked":  # already locked: note the attempt, change nothing else (the lock keeps its end time)
        _record(db, request, email, user, False, reason)
        write_audit(db, None, "login_failed", "user", user.id if user else None, email=email)
        db.commit()
        return HTTPException(status.HTTP_401_UNAUTHORIZED, GENERIC)
    n = fails_before + 1
    locks = n >= s.login_max_failures
    _record(db, request, email, user, False, reason, flag="locked" if locks else None)
    if user is not None:
        user.failed_login_count, user.last_failed_at = n, now
        if locks:
            user.locked_until = now + timedelta(minutes=s.login_lock_minutes)
    write_audit(db, None, "login_failed", "user", user.id if user else None, email=email)
    db.commit()
    return HTTPException(status.HTTP_401_UNAUTHORIZED, GENERIC)


def _gate(db: Session, request: Request, email: str):
    """Rate limits that run before any password work: per address, and a growing wait between failures for one account."""
    s = get_settings()
    sessions.check_origin(request)
    now = utcnow()
    ip = sessions.client_ip(request)
    if ip:
        n_ip = db.scalar(select(func.count()).select_from(LoginHistory).where(LoginHistory.ip == ip, LoginHistory.success.is_(False), LoginHistory.at > now - timedelta(minutes=s.login_lock_minutes))) or 0
        if n_ip >= s.login_ip_max_failures:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts from this address. Try again later.", headers={"Retry-After": str(s.login_lock_minutes * 60)})
    fails, locked, until = _lock_state(db, email, now)
    if s.login_progressive_delay and not locked and len(fails) >= 3:
        wait = min(2 ** (len(fails) - 2), 8)  # 3rd failure: 2 s, 4th: 4 s
        if (now - fails[0]).total_seconds() < wait:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts. Wait a few seconds and try again.", headers={"Retry-After": str(wait)})
    return fails, locked


def _finish(db: Session, request: Request, response: Response, user: User, remember: bool) -> dict:
    now = utcnow()
    sess = sessions.create_session(db, user, request, remember)
    access, refresh = sessions.issue(db, sess)
    seen_before = db.scalar(select(func.count()).select_from(LoginHistory).where(LoginHistory.user_id == user.id, LoginHistory.success.is_(True))) or 0
    seen_device = db.scalar(select(func.count()).select_from(LoginHistory).where(LoginHistory.user_id == user.id, LoginHistory.success.is_(True), LoginHistory.device == sess.device)) or 0
    new_device = seen_before > 0 and seen_device == 0
    _record(db, request, user.email, user, True, flag="new_device" if new_device else None, new_device=new_device)
    user.last_login_at, user.failed_login_count, user.locked_until = now, 0, None
    write_audit(db, user, "login", "user", user.id)
    db.commit()
    sessions.set_cookies(response, sess, access, refresh)
    # access_token is returned for API clients and tests; the web app ignores it and relies on the httpOnly cookie
    return {"access_token": access, "mfa_required": False, "must_change_password": user.must_change_password, "new_device": new_device}


def _mfa_setting(db: Session) -> bool:
    row = db.get(AppSetting, MFA_SETTING)
    return row is not None and row.value == "true"


def _me(db: Session, user: User, sess: AuthSession | None) -> dict:
    cust = db.get(Customer, user.customer_id) if user.customer_id else None
    required = user.is_admin and _mfa_setting(db)
    return {
        "id": str(user.id), "email": user.email, "full_name": user.full_name, "role": user.role.code, "is_global_scope": user.is_global,
        "permissions": sorted(user.permission_codes), "account_type": user.account_type,
        "is_admin": user.is_admin, "in_product_team": user.in_product_team, "designation": user.designation,
        "customer_id": str(user.customer_id) if user.customer_id else None, "customer": {"id": str(cust.id), "name": cust.name} if cust else None,
        "is_customer_admin": user.is_customer_admin, "status": user.status, "must_change_password": user.must_change_password,
        "last_login_at": sessions.aware(user.last_login_at), "password_changed_at": sessions.aware(user.password_changed_at),
        "mfa": {"enabled": user.mfa_enabled, "required": required, "must_enroll": required and not user.mfa_enabled},
        "session": _session_out(sess) if sess else None,
    }


def _session_out(sess: AuthSession) -> dict:
    return {"id": str(sess.id), "idle_expires_at": sessions.aware(sess.last_seen_at) + timedelta(minutes=sess.idle_minutes), "idle_minutes": sess.idle_minutes,
            "absolute_expires_at": sessions.aware(sess.expires_at), "remember": sess.remember, "server_time": utcnow()}


def _check_new_password(db: Session, user: User, new: str, current: str | None = None) -> None:
    try:
        passwords.check(new, passwords.inputs_for(user.email, user.full_name))
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e)) from e
    if current is not None and new == current:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose a password you have not just used.")


def _set_password(user: User, new: str) -> None:
    user.password_hash = hash_password(new)
    user.password_changed_at = utcnow()
    user.must_change_password = False
    user.failed_login_count, user.locked_until = 0, None


# ----------------------------------------------------------------------------------------------------------------- sign in
@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    email = body.email.strip().lower()
    fails, locked = _gate(db, request, email)
    user = db.scalar(select(User).where(func.lower(User.email) == email))
    ok = verify_password(body.password, user.password_hash if user else None)  # always one verification: unknown and known cost the same
    if locked:
        raise _fail(db, request, email, user, "locked", len(fails))
    if not ok or user is None:
        raise _fail(db, request, email, user, "bad_credentials", len(fails))
    if user.status != "ACTIVE":
        raise _fail(db, request, email, user, user.status.lower(), len(fails))
    if needs_rehash(user.password_hash):  # older hashing parameters: upgrade silently now that we hold the password
        user.password_hash = hash_password(body.password)
    if user.mfa_enabled:
        return {"mfa_required": True, "mfa_ticket": create_mfa_ticket(str(user.id), body.remember)}
    return _finish(db, request, response, user, body.remember)


@router.post("/mfa/verify")
def mfa_verify(body: MfaVerifyIn, request: Request, response: Response, db: Session = Depends(get_db)):
    ticket = decode_mfa_ticket(body.ticket)
    user = db.get(User, uuid.UUID(ticket["sub"])) if ticket else None
    if user is None or user.status != "ACTIVE" or not user.mfa_enabled or not user.mfa_secret:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "This sign-in step has expired. Start again.")
    email = user.email.lower()
    fails, locked = _gate(db, request, email)
    if locked:
        raise _fail(db, request, email, user, "locked", len(fails))
    secret = mfa.decrypt(user.mfa_secret)
    good = False
    if body.code and secret:
        good = mfa.verify(secret, body.code)
    elif body.backup_code:
        h = mfa.hash_code(body.backup_code)
        row = db.scalar(select(MfaBackupCode).where(MfaBackupCode.user_id == user.id, MfaBackupCode.code_hash == h, MfaBackupCode.used_at.is_(None)))
        if row is not None:
            row.used_at = utcnow()
            good = True
    if not good:
        raise _fail(db, request, email, user, "mfa_failed", len(fails))
    return _finish(db, request, response, user, bool(ticket.get("remember")))


@router.post("/refresh")
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    plain = request.cookies.get(sessions.RT_COOKIE)
    if not plain:
        raise sessions.unauthorized("missing")
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == sessions.hash_token(plain)))
    if row is not None:
        sessions.verify_csrf(request, row.session_id)  # before rotating, so a forged request cannot burn the token
    try:
        sess, access, new_plain = sessions.rotate(db, plain)
        user = db.get(User, sess.user_id)
        if user is None or user.status != "ACTIVE":
            sessions.revoke(db, sess, "suspended")
            raise sessions.unauthorized("inactive")
    except HTTPException:
        db.commit()  # keep a revocation made while rejecting (reuse, idle, expired)
        raise
    db.commit()
    sessions.set_cookies(response, sess, access, new_plain)
    return {"ok": True, "access_token": access, "session": _session_out(sess)}


def _session_from_request(db: Session, request: Request) -> AuthSession | None:
    plain = request.cookies.get(sessions.RT_COOKIE)
    if plain:
        row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == sessions.hash_token(plain)))
        if row is not None:
            return db.get(AuthSession, row.session_id)
    return None


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    """Ends this session on the server and clears the cookies. Works even when the access token has already expired."""
    sessions.check_origin(request)
    sess = getattr(request.state, "auth_session", None) or _session_from_request(db, request)
    if sess is not None:
        sessions.revoke(db, sess, "logout")
        write_audit(db, db.get(User, sess.user_id), "logout", "user", sess.user_id)
        db.commit()
    sessions.clear_cookies(response)
    return {"ok": True}


@router.post("/logout-all")
def logout_all(request: Request, response: Response, db: Session = Depends(get_db), user: User = Depends(current_user)):
    n = sessions.revoke_all(db, user.id, "logout_all")
    write_audit(db, user, "logout_all", "user", user.id, after={"sessions": n})
    db.commit()
    sessions.clear_cookies(response)
    return {"ok": True, "revoked": n}


# ----------------------------------------------------------------------------------------------------------------- who am I, keep alive
@router.get("/me")
def me(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    return _me(db, user, request.state.auth_session)


@router.get("/session")
def session_info(request: Request, user: User = Depends(current_user)):
    """Deadlines for the idle warning. Does not count as activity when sent with X-Background."""
    return _session_out(request.state.auth_session)


@router.post("/keepalive")
def keepalive(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    sess = request.state.auth_session
    sess.last_seen_at = utcnow()
    db.commit()
    return _session_out(sess)


# ----------------------------------------------------------------------------------------------------------------- password
@router.post("/change-password")
def change_password(body: ChangePasswordIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Your current password is not correct.")
    _check_new_password(db, user, body.new_password, body.current_password)
    _set_password(user, body.new_password)
    n = sessions.revoke_all(db, user.id, "password", keep=request.state.auth_session.id)  # every other device signs in again
    write_audit(db, user, "password_change", "user", user.id, after={"other_sessions_ended": n})
    db.commit()
    return {"ok": True, "other_sessions_ended": n}


def _reset_url(plain: str) -> str:
    return f"{get_settings().frontend_url.rstrip('/')}/reset-password?token={plain}"


def make_reset_token(db: Session, user: User, created_by: uuid.UUID | None = None) -> tuple[str, PasswordResetToken]:
    for old in db.scalars(select(PasswordResetToken).where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))):
        old.used_at = utcnow()  # only the newest link works
    plain = sessions.new_token()
    row = PasswordResetToken(user_id=user.id, token_hash=sessions.hash_token(plain), expires_at=utcnow() + timedelta(minutes=get_settings().reset_token_minutes), created_by=created_by)
    db.add(row)
    db.flush()
    return plain, row


@router.post("/forgot")
def forgot(body: ForgotIn, request: Request, db: Session = Depends(get_db)):
    """Always answers the same, so it cannot be used to find out which addresses have accounts."""
    sessions.check_origin(request)
    email = body.email.strip().lower()
    user = db.scalar(select(User).where(func.lower(User.email) == email))
    if user is not None and user.status == "ACTIVE":
        recent = db.scalar(select(func.count()).select_from(PasswordResetToken).where(PasswordResetToken.user_id == user.id, PasswordResetToken.created_at > utcnow() - timedelta(hours=1))) or 0
        if recent < 5:
            plain, _ = make_reset_token(db, user)
            write_audit(db, user, "password_reset_requested", "user", user.id)
            db.commit()
            mail.send(user.email, "Reset your WFX Flow password", f"Use this link within {get_settings().reset_token_minutes} minutes to choose a new password:\n\n{_reset_url(plain)}\n\nIf you did not ask for this, ignore this message.")
    return {"ok": True}


@router.post("/reset")
def reset(body: ResetIn, request: Request, db: Session = Depends(get_db)):
    sessions.check_origin(request)
    row = db.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == sessions.hash_token(body.token)))
    bad = HTTPException(status.HTTP_400_BAD_REQUEST, "This reset link is not valid any more. Ask for a new one.")
    if row is None or row.used_at is not None or utcnow() >= sessions.aware(row.expires_at):
        raise bad
    user = db.get(User, row.user_id)
    if user is None or user.status in ("DEACTIVATED",):
        raise bad
    _check_new_password(db, user, body.new_password)
    _set_password(user, body.new_password)
    row.used_at = utcnow()  # single use
    sessions.revoke_all(db, user.id, "password")
    write_audit(db, user, "password_reset", "user", user.id)
    db.commit()
    return {"ok": True}


# ----------------------------------------------------------------------------------------------------------------- sessions and history
@router.get("/sessions")
def my_sessions(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    now = utcnow()
    rows = db.scalars(select(AuthSession).where(AuthSession.user_id == user.id, AuthSession.revoked_at.is_(None), AuthSession.expires_at > now).order_by(AuthSession.last_seen_at.desc())).all()
    cur = request.state.auth_session.id
    return [{"id": str(r.id), "device": r.device, "browser": r.browser, "os": r.os, "ip": r.ip, "created_at": sessions.aware(r.created_at), "last_seen_at": sessions.aware(r.last_seen_at), "expires_at": sessions.aware(r.expires_at), "remember": r.remember, "current": r.id == cur}
            for r in rows if now - sessions.aware(r.last_seen_at) < timedelta(minutes=r.idle_minutes)]


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: uuid.UUID, request: Request, response: Response, db: Session = Depends(get_db), user: User = Depends(current_user)):
    sess = db.get(AuthSession, session_id)
    if sess is None or sess.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    sessions.revoke(db, sess, "logout")
    write_audit(db, user, "session_revoked", "user", user.id, after={"session": str(sess.id)})
    db.commit()
    if sess.id == request.state.auth_session.id:
        sessions.clear_cookies(response)
    return {"ok": True}


def _history_out(r: LoginHistory) -> dict:
    return {"id": str(r.id), "at": sessions.aware(r.at), "email": r.email_attempted, "success": r.success, "reason": r.failure_reason, "ip": r.ip, "device": r.device, "new_device": r.new_device, "flag": r.flag, "user_id": str(r.user_id) if r.user_id else None}


@router.get("/login-history")
def my_login_history(page: int = 1, size: int = 25, db: Session = Depends(get_db), user: User = Depends(current_user)):
    size = max(1, min(size, 100))
    q = select(LoginHistory).where((LoginHistory.user_id == user.id) | (LoginHistory.email_attempted == user.email.lower()))
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    rows = db.scalars(q.order_by(LoginHistory.at.desc()).offset((max(page, 1) - 1) * size).limit(size)).all()
    return {"items": [_history_out(r) for r in rows], "total": total, "page": page, "size": size}


@router.get("/login-history/all")
def all_login_history(page: int = 1, size: int = 50, email: Optional[str] = None, only_flagged: bool = False, failures_only: bool = False,
                      db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    size = max(1, min(size, 200))
    q = select(LoginHistory)
    if email:
        q = q.where(LoginHistory.email_attempted.ilike(f"%{email.strip().lower()}%"))
    if only_flagged:
        q = q.where(LoginHistory.flag.is_not(None))
    if failures_only:
        q = q.where(LoginHistory.success.is_(False))
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    rows = db.scalars(q.order_by(LoginHistory.at.desc()).offset((max(page, 1) - 1) * size).limit(size)).all()
    return {"items": [_history_out(r) for r in rows], "total": total, "page": page, "size": size}


# ----------------------------------------------------------------------------------------------------------------- MFA
@router.post("/mfa/setup")
def mfa_setup(db: Session = Depends(get_db), user: User = Depends(current_user)):
    if user.mfa_enabled:
        raise HTTPException(status.HTTP_409_CONFLICT, "Multi-factor authentication is already on. Turn it off first to set it up again.")
    secret = mfa.new_secret()
    user.mfa_secret = mfa.encrypt(secret)  # pending until the first code is confirmed
    db.commit()
    return {"secret": secret, "otpauth_uri": mfa.provisioning_uri(user.email, secret)}


def _new_backup_codes(db: Session, user: User) -> list[str]:
    for old in db.scalars(select(MfaBackupCode).where(MfaBackupCode.user_id == user.id)):
        db.delete(old)
    codes = mfa.new_backup_codes()
    for c in codes:
        db.add(MfaBackupCode(user_id=user.id, code_hash=mfa.hash_code(c)))
    return codes


@router.post("/mfa/enable")
def mfa_enable(body: CodeIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    secret = mfa.decrypt(user.mfa_secret) if user.mfa_secret else None
    if user.mfa_enabled or not secret:
        raise HTTPException(status.HTTP_409_CONFLICT, "Start the setup first.")
    if not mfa.verify(secret, body.code):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That code is not right. Check the time on your phone and try the next code.")
    user.mfa_enabled = True
    codes = _new_backup_codes(db, user)
    write_audit(db, user, "mfa_enabled", "user", user.id)
    db.commit()
    return {"ok": True, "backup_codes": codes}  # shown once; only hashes are kept


@router.post("/mfa/disable")
def mfa_disable(body: PasswordIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Your password is not correct.")
    if user.is_admin and _mfa_setting(db):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Multi-factor authentication is required for Admin accounts.")
    user.mfa_enabled, user.mfa_secret = False, None
    for old in db.scalars(select(MfaBackupCode).where(MfaBackupCode.user_id == user.id)):
        db.delete(old)
    write_audit(db, user, "mfa_disabled", "user", user.id)
    db.commit()
    return {"ok": True}


@router.post("/mfa/backup-codes")
def mfa_new_codes(body: PasswordIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not user.mfa_enabled:
        raise HTTPException(status.HTTP_409_CONFLICT, "Turn on multi-factor authentication first.")
    if not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Your password is not correct.")
    codes = _new_backup_codes(db, user)
    write_audit(db, user, "mfa_backup_codes", "user", user.id)
    db.commit()
    return {"backup_codes": codes}


# ----------------------------------------------------------------------------------------------------------------- settings (Admin)
@router.get("/settings")
def get_settings_(db: Session = Depends(get_db), _: User = Depends(require_account_type("admin"))):
    return {"mfa_required_for_admin": _mfa_setting(db)}


@router.put("/settings")
def put_settings(body: SettingsIn, db: Session = Depends(get_db), actor: User = Depends(require_account_type("admin"))):
    row = db.get(AppSetting, MFA_SETTING)
    before = row.value if row else "false"
    if row is None:
        db.add(AppSetting(key=MFA_SETTING, value="true" if body.mfa_required_for_admin else "false"))
    else:
        row.value = "true" if body.mfa_required_for_admin else "false"
    write_audit(db, actor, "settings", "app_setting", None, before={MFA_SETTING: before}, after={MFA_SETTING: "true" if body.mfa_required_for_admin else "false"})
    db.commit()
    return {"mfa_required_for_admin": body.mfa_required_for_admin}
