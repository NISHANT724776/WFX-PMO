from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.config import get_settings

_ph = PasswordHasher()
_DUMMY_HASH = _ph.hash("not-a-real-password")
MIN_PASSWORD_LENGTH = 10
ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    """Always does one hash verification, so unknown users cost the same as wrong passwords."""
    try:
        return _ph.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    """True when the stored hash uses older argon2 parameters than we use now, so it is upgraded on the next sign-in."""
    try:
        return _ph.check_needs_rehash(password_hash)
    except InvalidHashError:
        return True


def create_access_token(user_id: str, session_id: str | None = None) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    claims = {"sub": user_id, "iat": now, "exp": now + timedelta(minutes=s.access_token_minutes)}
    if session_id:
        claims["sid"] = session_id
    return jwt.encode(claims, s.secret_key, algorithm=ALGORITHM)


def decode_access(token: str) -> tuple[dict | None, str]:
    """(claims, "ok") for a good token, (None, "expired") for one that only ran out of time, (None, "invalid") otherwise."""
    try:
        payload = jwt.decode(token, get_settings().secret_key, algorithms=[ALGORITHM], options={"require": ["exp", "sub"]})
    except jwt.ExpiredSignatureError:
        return None, "expired"
    except jwt.PyJWTError:
        return None, "invalid"
    if payload.get("purpose"):  # an MFA ticket is not an access token
        return None, "invalid"
    return payload, "ok"


def decode_access_token(token: str) -> str | None:
    payload, state = decode_access(token)
    sub = payload.get("sub") if payload else None
    return sub if state == "ok" and isinstance(sub, str) else None


def create_mfa_ticket(user_id: str, remember: bool) -> str:
    """Proof that the password step passed. Five minutes, good only for the MFA step."""
    exp = datetime.now(timezone.utc) + timedelta(minutes=5)
    return jwt.encode({"sub": user_id, "exp": exp, "purpose": "mfa", "remember": remember}, get_settings().secret_key, algorithm=ALGORITHM)


def decode_mfa_ticket(ticket: str) -> dict | None:
    try:
        p = jwt.decode(ticket, get_settings().secret_key, algorithms=[ALGORITHM], options={"require": ["exp", "sub"]})
    except jwt.PyJWTError:
        return None
    return p if p.get("purpose") == "mfa" else None
