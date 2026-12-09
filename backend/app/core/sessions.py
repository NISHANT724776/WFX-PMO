"""Sessions, refresh tokens and cookies.

One sign-in = one AuthSession. Its id rides in the 15-minute access token (sid). A long-lived, opaque refresh token (httpOnly cookie, hash stored)
renews the access token and is replaced on every use. Presenting a refresh token that was already used means it was copied, so the whole session
is revoked. Idle and absolute timeouts are enforced here, on the server, on every request.
"""
import hashlib
import hmac
import ipaddress
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

from fastapi import HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from user_agents import parse as parse_ua

from app.config import get_settings
from app.db.base import utcnow
from app.models import AuthSession, RefreshToken, User
from app.core.security import create_access_token

AT_COOKIE, RT_COOKIE, CSRF_COOKIE = "wfx_at", "wfx_rt", "wfx_csrf"
RT_PATH = "/api/v1/auth"  # the refresh cookie is only ever sent to the auth endpoints
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")
TOUCH_EVERY_SECONDS = 30
REFRESH_GRACE_SECONDS = 10  # two tabs refreshing at once is not an attack


def aware(dt: datetime | None) -> datetime | None:
    """SQLite hands back naive datetimes; treat them as UTC so comparisons work on every database."""
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(48)


def unauthorized(code: str, message: str = "Not authenticated") -> HTTPException:
    """401 with a machine-readable reason in X-Auth-Code (expired, idle, session_expired, revoked, reuse, inactive, missing, invalid)."""
    return HTTPException(status.HTTP_401_UNAUTHORIZED, message, headers={"WWW-Authenticate": "Bearer", "X-Auth-Code": code})


# ----------------------------------------------------------------------------------------------- who is calling
def client_ip(request: Request) -> str | None:
    if get_settings().trust_proxy:
        fwd = request.headers.get("x-forwarded-for", "")
        if fwd:
            return fwd.split(",")[0].strip()[:64]
    return request.client.host[:64] if request.client else None


def device_info(request: Request) -> dict:
    ua_text = (request.headers.get("user-agent") or "")[:300]
    ua = parse_ua(ua_text)
    kind = "Phone" if ua.is_mobile else "Tablet" if ua.is_tablet else "Computer" if ua.is_pc else "Bot" if ua.is_bot else "Device"
    browser = f"{ua.browser.family} {ua.browser.version_string.split('.')[0]}".strip()
    os_ = f"{ua.os.family} {ua.os.version_string}".strip()
    return {"user_agent": ua_text, "browser": browser[:100], "os": os_[:100], "device": f"{browser} on {ua.os.family} ({kind})"[:100]}


# ----------------------------------------------------------------------------------------------- csrf
def csrf_for(session_id: uuid.UUID | str) -> str:
    return hmac.new(get_settings().secret_key.encode(), f"csrf:{session_id}".encode(), hashlib.sha256).hexdigest()


def allowed_origins() -> set[str]:
    s = get_settings()
    return {o.rstrip("/") for o in [*s.cors_origin_list, s.frontend_url] if o}


def _lan_origin(origin: str) -> bool:
    """Outside production, an app opened by this machine's local-network address (another device on the same Wi-Fi) is ours too."""
    if get_settings().environment == "production":
        return False
    try:
        host = urlparse(origin).hostname or ""
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    return ip.is_private and not ip.is_loopback


def check_origin(request: Request) -> None:
    """A browser always sends Origin on cross-site writes. If it is present it must be one of ours."""
    origin = request.headers.get("origin")
    if origin and origin.rstrip("/") not in allowed_origins():
        host = urlparse(origin).netloc
        if host != request.headers.get("host") and not _lan_origin(origin):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Request blocked: unexpected origin")


def verify_csrf(request: Request, session_id: uuid.UUID) -> None:
    check_origin(request)
    sent = request.headers.get("x-csrf-token", "")
    cookie = request.cookies.get(CSRF_COOKIE, "")
    want = csrf_for(session_id)
    if not (sent and hmac.compare_digest(sent, want) and hmac.compare_digest(cookie, want)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing or invalid CSRF token")


# ----------------------------------------------------------------------------------------------- lifecycle
def create_session(db: Session, user: User, request: Request, remember: bool) -> AuthSession:
    s = get_settings()
    now = utcnow()
    info = device_info(request)
    sess = AuthSession(
        user_id=user.id, created_at=now, last_seen_at=now, remember=remember,
        expires_at=now + (timedelta(days=s.remember_absolute_days) if remember else timedelta(hours=s.absolute_timeout_hours)),
        idle_minutes=s.remember_idle_hours * 60 if remember else s.idle_timeout_minutes,
        ip=client_ip(request), device=info["device"], browser=info["browser"], os=info["os"], user_agent=info["user_agent"],
    )
    db.add(sess)
    db.flush()
    return sess


def issue(db: Session, sess: AuthSession) -> tuple[str, str]:
    """(access_jwt, refresh_plain): a fresh pair for this session."""
    plain = new_token()
    db.add(RefreshToken(session_id=sess.id, token_hash=hash_token(plain), created_at=utcnow()))
    db.flush()
    return create_access_token(str(sess.user_id), str(sess.id)), plain


def revoke(db: Session, sess: AuthSession, reason: str) -> None:
    if sess.revoked_at is None:
        sess.revoked_at, sess.revoked_reason = utcnow(), reason


def revoke_all(db: Session, user_id: uuid.UUID, reason: str, keep: uuid.UUID | None = None) -> int:
    q = update(AuthSession).where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
    if keep is not None:
        q = q.where(AuthSession.id != keep)
    return db.execute(q.values(revoked_at=utcnow(), revoked_reason=reason)).rowcount or 0


def check(db: Session, sess: AuthSession, now: datetime | None = None) -> None:
    """Raises 401 when the session is revoked, past its absolute limit, or idle for too long. Marks the reason so My Sessions can say why."""
    now = now or utcnow()
    if sess.revoked_at is not None:
        raise unauthorized("revoked", "This session was signed out")
    if now >= aware(sess.expires_at):
        revoke(db, sess, "expired"); db.commit()
        raise unauthorized("session_expired", "Your session has ended. Please sign in again.")
    if now - aware(sess.last_seen_at) >= timedelta(minutes=sess.idle_minutes):
        revoke(db, sess, "idle"); db.commit()
        raise unauthorized("idle", "You were signed out after a period of inactivity.")


def touch(db: Session, sess: AuthSession, now: datetime | None = None) -> None:
    now = now or utcnow()
    if (now - aware(sess.last_seen_at)).total_seconds() >= TOUCH_EVERY_SECONDS:
        sess.last_seen_at = now
        db.commit()


def rotate(db: Session, plain: str) -> tuple[AuthSession, str, str]:
    """Exchange a refresh token for a new pair. Reuse of an already-used token revokes the whole session (the token was copied)."""
    row = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(plain)))
    if row is None:
        raise unauthorized("invalid", "Please sign in again")
    sess = db.get(AuthSession, row.session_id)
    if sess is None:
        raise unauthorized("invalid", "Please sign in again")
    now = utcnow()
    if row.used_at is not None:
        if (now - aware(row.used_at)).total_seconds() <= REFRESH_GRACE_SECONDS:
            raise unauthorized("retry", "Session is being renewed; try again")  # a parallel tab already renewed it
        revoke(db, sess, "reuse"); db.commit()
        raise unauthorized("reuse", "This sign-in was used twice and has been ended for your safety. Please sign in again.")
    check(db, sess, now)
    row.used_at = now
    access, new_plain = issue(db, sess)
    return sess, access, new_plain


# ----------------------------------------------------------------------------------------------- cookies
def _cookie_args() -> dict:
    s = get_settings()
    return {"secure": s.secure_cookies, "samesite": s.cookie_samesite, "domain": s.cookie_domain or None}


def set_cookies(response: Response, sess: AuthSession, access: str, refresh: str) -> None:
    s = get_settings()
    remaining = max(1, int((aware(sess.expires_at) - utcnow()).total_seconds()))
    persist = sess.remember  # not remembered: cookies vanish when the browser closes
    common = _cookie_args()
    # The cookie lives as long as the session; the token inside still expires after access_token_minutes and is renewed with the
    # refresh cookie. A cookie that vanished with the token made the next request look signed out ("missing") instead of "expired".
    response.set_cookie(AT_COOKIE, access, httponly=True, path="/", max_age=remaining if persist else None, **common)
    response.set_cookie(RT_COOKIE, refresh, httponly=True, path=RT_PATH, max_age=remaining if persist else None, **common)
    response.set_cookie(CSRF_COOKIE, csrf_for(sess.id), httponly=False, path="/", max_age=remaining if persist else None, **common)


def clear_cookies(response: Response) -> None:
    common = _cookie_args()
    response.delete_cookie(AT_COOKIE, path="/", **common)
    response.delete_cookie(RT_COOKIE, path=RT_PATH, **common)
    response.delete_cookie(CSRF_COOKIE, path="/", **common)
