import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api
from app.config import get_settings
from app.db.base import Base
from app.db.session import SessionLocal, engine
import app.models  # noqa: F401  (register tables)
from app.seed import seed


@asynccontextmanager
async def lifespan(_: FastAPI):
    s = get_settings()
    if s.auto_create_tables:
        Base.metadata.create_all(engine)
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
    app = FastAPI(title="WFX PMO Platform API", version="0.1.0", lifespan=lifespan)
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
