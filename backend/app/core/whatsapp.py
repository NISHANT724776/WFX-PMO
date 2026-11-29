"""WhatsApp as a second channel next to e-mail. No provider is connected yet (WHATSAPP_PROVIDER is empty), so messages are recorded in the outbox
with status 'not_configured' and can be read there. Connecting a provider means implementing `_send` below; nothing else changes."""
import re

from sqlalchemy.orm import Session

from app.config import get_settings
from app.db.base import utcnow
from app.models import OutboundWhatsApp

NUMBER = re.compile(r"^\+[1-9]\d{7,14}$")
# only what matters is sent to a phone: assignments, delays, escalations, approvals, weekly summary
KINDS = {"assignment", "delay3", "delay5", "escalation", "approval", "weekly", "mention"}


def clean_number(v: str | None) -> str | None:
    """'+91 98765-43210' -> '+919876543210'. None for blank. ValueError when it is not an international number."""
    if v is None or not str(v).strip():
        return None
    n = re.sub(r"[\s().-]", "", str(v))
    if not NUMBER.match(n):
        raise ValueError("Use an international WhatsApp number such as +919876543210")
    return n


def _send(number: str, text: str) -> bool:  # a provider (Meta Cloud API, Twilio, ...) plugs in here
    return False


def queue_whatsapp(db: Session, number: str | None, text: str, kind: str, notification_id=None) -> OutboundWhatsApp | None:
    if not number or kind not in KINDS:
        return None
    row = OutboundWhatsApp(to_number=number, body=text[:1500], kind=kind, notification_id=notification_id)
    provider = get_settings().whatsapp_provider
    ok = bool(provider) and _send(number, text)
    row.status = "sent" if ok else ("failed" if provider else "not_configured")
    row.sent_at = utcnow() if ok else None
    db.add(row)
    return row
