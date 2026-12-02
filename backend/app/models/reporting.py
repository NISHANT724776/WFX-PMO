"""Records behind the weekly visibility KPIs: one row per task closure, and one row per weekly log (customer update or management review)."""
import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, JSON, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, utcnow


class TaskClosure(IdMixin, Base):
    """A task was closed: who closed it, when, whether it was on time, and the proof given (closing remarks and files). One row per close; reopening and
    closing again adds another row, so the history stays."""

    __tablename__ = "task_closures"
    __table_args__ = (Index("ix_task_closures_project_on", "project_id", "closed_on"),)
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="SET NULL"), index=True)
    product_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    closed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    closed_on: Mapped[date] = mapped_column(Date)
    closed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    due_date: Mapped[date | None] = mapped_column(Date)
    on_time: Mapped[bool | None] = mapped_column(Boolean)  # None when the task had no due date
    remarks: Mapped[str | None] = mapped_column(Text)  # only what was written when closing
    files: Mapped[int] = mapped_column(Integer, default=0)  # files on the task when it was closed
    responsible_ids: Mapped[list | None] = mapped_column(JSON)  # who held it (for "by user" KPIs)


class WeeklyLog(IdMixin, Base):
    """One weekly record per customer: the customer update (kind 'customer_update') or the management review (kind 'management_review').
    Drafted on Monday from last week's closures, sent by the PM (with the proof files attached), and reviewed by management."""

    __tablename__ = "weekly_logs"
    __table_args__ = (UniqueConstraint("kind", "customer_id", "week_start"),)
    kind: Mapped[str] = mapped_column(String(20))  # customer_update | management_review
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    week_start: Mapped[date] = mapped_column(Date, index=True)  # the Monday of the week it covers
    status: Mapped[str] = mapped_column(String(12), default="draft")  # draft | sent | reviewed
    summary: Mapped[dict | None] = mapped_column(JSON)  # frozen once sent: closed tasks, slipped, next week, health per project
    note: Mapped[str | None] = mapped_column(Text)  # the PM's narrative
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    recipients: Mapped[list | None] = mapped_column(JSON)
    attachments: Mapped[int] = mapped_column(Integer, default=0)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    review_comment: Mapped[str | None] = mapped_column(Text)
    decision_open: Mapped[bool] = mapped_column(Boolean, default=False)  # the review asked for a decision that is not taken yet
