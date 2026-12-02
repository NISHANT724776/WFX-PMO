"""Outgoing mail. With SMTP configured it sends; without it the message is logged outside production only (so a reset link is usable in development)."""
import logging
import smtplib
from email.message import EmailMessage

from app.config import get_settings

log = logging.getLogger("wfx.mail")


def send(to: str, subject: str, body: str, attachments: list[tuple[str, bytes, str]] | None = None) -> bool:
    """attachments: (file name, content, MIME type such as 'application/pdf')."""
    s = get_settings()
    if s.smtp_host:
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = s.smtp_from, to, subject
        msg.set_content(body)
        for name, data, mime in attachments or []:
            main, _, sub = (mime or "application/octet-stream").partition("/")
            msg.add_attachment(data, maintype=main or "application", subtype=sub or "octet-stream", filename=name)
        try:
            with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
                smtp.starttls()
                if s.smtp_user:
                    smtp.login(s.smtp_user, s.smtp_password)
                smtp.send_message(msg)
            return True
        except Exception:  # noqa: BLE001  (a mail failure must never reveal whether the account exists)
            log.exception("could not send mail to %s", to)
            return False
    if s.environment != "production":
        log.warning("MAIL (development, not sent) to=%s subject=%s\n%s", to, subject, body)
        print(f"\n=== MAIL to {to}: {subject}\n{body}\n===", flush=True)
    return False
