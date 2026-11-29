"""Password rules: at least 10 characters, not common, not guessable (zxcvbn score 2 or more), not built from the person's own details."""
from zxcvbn import zxcvbn

from app.core.security import MIN_PASSWORD_LENGTH

MAX_LENGTH = 128
MIN_SCORE = 2


def inputs_for(email: str, name: str = "") -> list[str]:
    """Words a password must not be built from: the e-mail address, its parts and the person's name."""
    local, _, domain = email.lower().partition("@")
    parts = [email.lower(), local, *[d for d in domain.replace("-", ".").split(".") if d], *name.lower().split()]
    return [p for p in dict.fromkeys(parts) if p]


def problems(password: str, user_inputs: list[str] | None = None) -> list[str]:
    out: list[str] = []
    if len(password) < MIN_PASSWORD_LENGTH:
        out.append(f"Use at least {MIN_PASSWORD_LENGTH} characters.")
    if len(password) > MAX_LENGTH:
        out.append(f"Use at most {MAX_LENGTH} characters.")
    low = password.lower()
    if not out and any(len(u) >= 4 and u in low for u in (x.lower() for x in (user_inputs or []))):
        out.append("Do not build the password from your name or e-mail address.")
    if not out:
        res = zxcvbn(password[:72], user_inputs=[u for u in (user_inputs or []) if u])
        if res["score"] < MIN_SCORE:
            tip = (res.get("feedback", {}).get("warning") or "").strip()
            out.append("This password is too easy to guess" + (f" ({tip.rstrip('.').lower()})" if tip else "") + ". Try a longer phrase of unrelated words.")
    return out


def check(password: str, user_inputs: list[str] | None = None) -> None:
    """Raises ValueError with a readable message when the password is not acceptable."""
    p = problems(password, user_inputs)
    if p:
        raise ValueError(" ".join(p))
