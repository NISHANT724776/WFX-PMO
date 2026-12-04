"""TOTP (authenticator app) helpers. The secret is encrypted at rest; backup codes are stored as hashes and work once."""
import base64
import hashlib
import hmac
import secrets

import pyotp
from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings

ISSUER = "WFX Flow"


def _fernet() -> Fernet:
    s = get_settings()
    key = s.mfa_encryption_key.encode() if s.mfa_encryption_key else base64.urlsafe_b64encode(hashlib.sha256(("mfa:" + s.secret_key).encode()).digest())
    return Fernet(key)


def encrypt(secret: str) -> str:
    return _fernet().encrypt(secret.encode()).decode()


def decrypt(blob: str) -> str | None:
    try:
        return _fernet().decrypt(blob.encode()).decode()
    except (InvalidToken, ValueError):
        return None


def new_secret() -> str:
    return pyotp.random_base32()


def provisioning_uri(email: str, secret: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=ISSUER)


def verify(secret: str, code: str) -> bool:
    code = "".join(ch for ch in code if ch.isdigit())
    return len(code) == 6 and pyotp.TOTP(secret).verify(code, valid_window=1)  # one step either side for clock drift


def _norm(code: str) -> str:
    return "".join(ch for ch in code.lower() if ch.isalnum())


def hash_code(code: str) -> str:
    return hmac.new(get_settings().secret_key.encode(), _norm(code).encode(), hashlib.sha256).hexdigest()


def new_backup_codes(n: int = 8) -> list[str]:
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"  # no look-alike characters
    return ["".join(secrets.choice(alphabet) for _ in range(5)) + "-" + "".join(secrets.choice(alphabet) for _ in range(5)) for _ in range(n)]
