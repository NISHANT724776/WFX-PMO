"""A small background loop: once a day at the escalation hour it runs the delay escalation, and on Mondays at the digest hour it sends the digest.
The day is claimed in app_settings before the work starts, so two workers never do the same run twice."""
import asyncio
import logging
from datetime import date, datetime
from zoneinfo import ZoneInfo

from app.config import get_settings
from app.core.escalation import run_escalations, send_delay_notices, send_weekly_digest, send_weekly_team_mail
from app.db.session import SessionLocal
from app.models import AppSetting

log = logging.getLogger("wfx.scheduler")


def _claim(key: str, today: date) -> bool:
    with SessionLocal() as db:
        row = db.get(AppSetting, key)
        if row is not None and row.value == today.isoformat():
            return False
        if row is None:
            db.add(AppSetting(key=key, value=today.isoformat()))
        else:
            row.value = today.isoformat()
        db.commit()
        return True


def tick(now: datetime | None = None) -> dict:
    s = get_settings()
    now = now or datetime.now(ZoneInfo(s.escalation_timezone))
    today, did = now.date(), {}
    if now.hour >= s.escalation_run_hour and _claim("escalation_last_run", today):
        with SessionLocal() as db:
            did["escalation"] = {k: (len(v) if isinstance(v, list) else v) for k, v in run_escalations(db, today).items() if k in ("moved", "reset", "at_top")}
            db.commit()
    if now.hour >= s.escalation_run_hour and _claim("delay_notice_last_run", today):
        with SessionLocal() as db:
            did["delay_notices"] = len(send_delay_notices(db, today)["sent"])
            db.commit()
        from app.core.automation import run_rule_followups

        with SessionLocal() as db:  # rules that tell the project manager or top management after a wait
            did["rule_followups"] = len(run_rule_followups(db, today)["sent"])
            db.commit()
    if _claim("trash_purge_last_run", today):  # records stay in the trash for 30 days, then go for good
        from app.api.lifecycle import purge_expired_trash

        with SessionLocal() as db:
            gone = purge_expired_trash(db)
            db.commit()
            if gone:
                did["trash_purged"] = gone
    if now.weekday() == 0 and now.hour >= s.digest_hour and _claim("weekly_team_last_run", today):
        with SessionLocal() as db:
            did["weekly_mail"] = len(send_weekly_team_mail(db, today)["mails"])
            db.commit()
    if now.weekday() == 0 and now.hour >= s.digest_hour and _claim("weekly_completed_last_run", today):  # who finished what last week, told to the level above and the notification users
        from app.core.escalation import send_weekly_completed

        with SessionLocal() as db:
            did["completed_notices"] = len(send_weekly_completed(db, today)["notices"])
            db.commit()
    if now.weekday() == 0 and now.hour >= s.digest_hour and _claim("weekly_logs_last_run", today):  # draft last week's customer update and management review for each customer
        from datetime import timedelta

        from app.core.kpis import draft_logs, monday

        with SessionLocal() as db:
            did["weekly_logs"] = len(draft_logs(db, monday(today) - timedelta(days=7)))
            db.commit()
    if now.weekday() == 0 and now.hour >= s.digest_hour and _claim("digest_last_run", today):
        with SessionLocal() as db:
            did["digest"] = len(send_weekly_digest(db, today)["digests"])
            db.commit()
    return did


async def loop() -> None:
    while True:
        try:
            did = await asyncio.get_running_loop().run_in_executor(None, tick)
            if did:
                log.info("scheduler ran: %s", did)
        except Exception:  # noqa: BLE001  (a failed run must not stop the loop; the next day tries again)
            log.exception("scheduler run failed")
        await asyncio.sleep(60)
