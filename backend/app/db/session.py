from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.config import get_settings

_settings = get_settings()
# PostgreSQL hands back times in the connection's time zone. The app treats every stored time as UTC, so every connection is told to speak UTC (otherwise a server set to local time shifts all times by its offset).
_connect_args = {"check_same_thread": False} if _settings.database_url.startswith("sqlite") else {"options": "-c timezone=UTC"}

_pool = {} if _settings.database_url.startswith("sqlite") else {"pool_size": 10, "max_overflow": 20, "pool_recycle": 1800}  # PostgreSQL: a steady pool, recycled before the server drops idle links
engine = create_engine(_settings.database_url, connect_args=_connect_args, pool_pre_ping=True, **_pool)
if _settings.database_url.startswith("sqlite"):

    @event.listens_for(engine, "connect")
    def _sqlite_fk_on(dbapi_conn, _):  # SQLite ignores foreign keys unless enabled
        dbapi_conn.execute("PRAGMA foreign_keys=ON")


SessionLocal =sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
