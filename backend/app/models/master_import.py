import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, JSON, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TimestampMixin


class MasterImportBatch(IdMixin, TimestampMixin, Base):
    """One 'create masters from Excel' run. Remembers exactly what it created and what it changed so it can be undone."""

    __tablename__ = "master_import_batches"
    filename: Mapped[str] = mapped_column(String(300))
    mode: Mapped[str] = mapped_column(String(20), default="masters")  # masters | derive
    status: Mapped[str] = mapped_column(String(20), default="committed")  # committed | rolled_back
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    summary: Mapped[dict | None] = mapped_column(JSON)
    created: Mapped[dict | None] = mapped_column(JSON)  # {entity: [id, ...]}
    updated: Mapped[dict | None] = mapped_column(JSON)  # {entity: {id: {field: previous value}}}
    rolled_back_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
