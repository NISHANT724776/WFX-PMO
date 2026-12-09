from functools import lru_cache
from pathlib import Path

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_INSECURE_KEY = "dev-only-change-me-dev-only-change-me"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parents[1] / ".env", extra="ignore")

    environment: str = "development"  # development | test | production
    database_url: str = "sqlite:///./dev.db"
    secret_key: str = _INSECURE_KEY
    access_token_minutes: int = 15  # short-lived; the refresh cookie renews it while the session lives

    # product item master limits (a 10 x 25 = 250 variant grid by default)
    max_product_colors: int = 10
    max_product_sizes: int = 25

    # sessions
    idle_timeout_minutes: int = 30
    absolute_timeout_hours: int = 12
    remember_idle_hours: int = 7 * 24     # "remember this device": stays signed in for the whole 7 days, nights included
    remember_absolute_days: int = 7
    # cookies. Secure defaults to on in production, off for http://localhost.
    cookie_secure: bool | None = None
    cookie_samesite: str = "lax"
    cookie_domain: str = ""
    trust_proxy: bool = False             # read the real client address from X-Forwarded-For (set true behind Render / Vercel)
    frontend_url: str = "http://localhost:3000"  # base of the links in reset emails
    # brute-force protection
    login_max_failures: int = 5
    login_lock_minutes: int = 15
    login_ip_max_failures: int = 30       # failed attempts from one address per lock window, whatever the account
    login_progressive_delay: bool = True
    reset_token_minutes: int = 30
    mfa_encryption_key: str = ""          # Fernet key; derived from SECRET_KEY when empty
    # optional email. Without SMTP the reset link is only logged, and only outside production.
    # delay escalation: one run each day at this hour (local time of this zone), a weekly digest on Mondays
    escalation_timezone: str = "Asia/Kolkata"
    escalation_run_hour: int = 18
    escalation_step_days: int = 2  # working days between one move up and the next
    digest_hour: int = 9
    scheduler_enabled: bool = True
    smtp_host: str = ""
    whatsapp_provider: str = ""  # empty = not connected: WhatsApp messages wait in the outbox
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "WFX Flow <no-reply@localhost>"
    cors_origins: str = "http://localhost:3000"
    upload_dir: str = ""  # default: backend/uploads
    max_upload_mb: int = 25

    # Dev convenience only. Production uses Alembic migrations.
    auto_create_tables: bool = False
    auto_migrate: bool = True  # on start, bring the database up to the latest migration (skipped in tests and when tables are created from the models)
    seed_on_startup: bool = True
    # Bootstrap super admin. No default password: if empty, no admin is created.
    admin_email: str = "admin@example.com"
    admin_password: str = ""

    @field_validator("database_url")
    @classmethod
    def _driver(cls, v: str) -> str:
        """Hosted databases (Neon, Render, Supabase) hand out postgres:// or postgresql:// links; the app uses the psycopg 3 driver."""
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @model_validator(mode="after")
    def _guard_production(self):
        if self.environment == "production":
            if self.secret_key == _INSECURE_KEY or len(self.secret_key) < 32:
                raise ValueError("SECRET_KEY must be set to a strong value in production")
            if self.auto_create_tables:
                raise ValueError("AUTO_CREATE_TABLES must be false in production")
        return self

    @property
    def secure_cookies(self) -> bool:
        return self.cookie_secure if self.cookie_secure is not None else self.environment == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
