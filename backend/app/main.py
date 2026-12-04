import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.gzip import GZipMiddleware

from app.api.router import api
from app.config import get_settings
from app.db.base import Base
from app.db.session import SessionLocal, engine
import app.models  # noqa: F401  (register tables)
from app.seed import seed


def _migrate() -> None:
    """Applies any migration the code expects but the database does not have yet, so a new column never takes sign-in down."""
    import logging
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    log = logging.getLogger("wfx.migrate")
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    try:
        command.upgrade(cfg, "head")
    except Exception:  # noqa: BLE001
        log.exception("Database migration failed. Back up the database, then run: alembic upgrade head")
        raise


@asynccontextmanager
async def lifespan(_: FastAPI):
    s = get_settings()
    if s.auto_create_tables:
        Base.metadata.create_all(engine)
    elif s.auto_migrate and s.environment != "test":
        _migrate()
    if s.seed_on_startup:
        with SessionLocal() as db:
            seed(db)
    task = None
    if s.scheduler_enabled and s.environment != "test":
        from app.core.scheduler import loop

        task = asyncio.create_task(loop())  # the daily delay escalation and the Monday digest
    yield
    if task is not None:
        task.cancel()


def create_app() -> FastAPI:
    s = get_settings()
    if s.environment != "production":
        import email_validator
        email_validator.TEST_ENVIRONMENT = True  # development and tests may use reserved example domains such as *.test; production never does
    app = FastAPI(title="WFX Flow Platform API", version="0.1.0", lifespan=lifespan)
    app.add_middleware(GZipMiddleware, minimum_size=1024)  # the plan's JSON shrinks to a fraction on the wire
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "X-Background"],
        expose_headers=["X-Auth-Code", "Content-Disposition", "X-Warning", "Retry-After"],
    )
    app.include_router(api)

    @app.get("/health")
    def health():
        return {"status": "ok"}

    return app


app = create_app()
