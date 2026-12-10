"""Customers in support and implementation: which departments each customer uses, who is allocated to each role (the support hierarchy),
and the support tasks that follow from it. A support department has no project; an implementation department has projects as before."""

import uuid
from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TimestampMixin, utcnow

ENGAGEMENTS = ("implementation", "support", "on_hold", "drop")
SUPPORT_TYPES = ("straight", "low", "med", "high", "complex")
SIDES = ("support", "implementation", "management")
TASK_STATUSES = ("open", "in_progress", "waiting_customer", "done", "cancelled")
TASK_OPEN = ("open", "in_progress", "waiting_customer")
# The support dashboard's vocabulary: what kind of issue, who raised it, whose court it is in, which team handles it.
ISSUE_TYPES = ("alert_improvement", "bug", "ccr", "configuration", "data_update", "explanation", "new_development", "performance", "product_improvement")
RAISED_BY = ("client", "impl")
PENDING_WITH = ("support", "tech", "client", "impl")
TEAMS = ("impl", "support")
REPORT_PRIORITIES = ("low", "med", "high", "on_hold")
PRIORITIES = ("low", "medium", "high", "critical")


class SupportRole(IdMixin, TimestampMixin, Base):
    """One allocation slot, like a column of the allocation sheet: Support Execution 1, Escalation Manager, BI Consultant ...
    level orders the chain (1 does the work, higher levels are above it); function groups people in the workload view."""

    __tablename__ = "support_roles"
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(80))
    function: Mapped[str] = mapped_column(String(80))
    side: Mapped[str] = mapped_column(String(16), default="support", server_default="support")  # support | implementation | management
    level: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")


class CustomerDepartment(IdMixin, TimestampMixin, Base):
    """A department (Base, ERP, PLM, PPC, Finance ...) a customer uses, and whether it is in implementation or support."""

    __tablename__ = "customer_departments"
    __table_args__ = (UniqueConstraint("customer_id", "department_id"),)
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    department_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("departments.id", ondelete="CASCADE"), index=True)
    engagement: Mapped[str] = mapped_column(String(16), default="support", server_default="support")
    support_type: Mapped[str | None] = mapped_column(String(12))
    report_priority: Mapped[str | None] = mapped_column(String(12))  # low | med | high | on_hold (the sheet's "Report Priority")
    team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("hierarchy_teams.id", ondelete="SET NULL"), index=True)  # the team that serves it, if any
    notes: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class SupportAssignment(IdMixin, TimestampMixin, Base):
    """Who holds a role. Exactly one scope: a customer department (a dedicated person), a whole customer (every department),
    or a team (the team's default for every customer it serves). The most specific one wins."""

    __tablename__ = "support_assignments"
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("support_roles.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="CASCADE"), index=True)  # with customer_id: that department only
    team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("hierarchy_teams.id", ondelete="CASCADE"), index=True)


class SupportTask(IdMixin, TimestampMixin, Base):
    """A support task for a customer (and one of its departments). ref is unique and never reused: CUSTOMERCODE-S-0001.
    No assignee = it waits in the queue of whoever holds its role for that customer department."""

    __tablename__ = "support_tasks"
    ref: Mapped[str] = mapped_column(String(60), unique=True)
    seq: Mapped[int] = mapped_column(Integer)
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    department_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("departments.id", ondelete="SET NULL"), index=True)
    role_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("support_roles.id", ondelete="SET NULL"), index=True)
    title: Mapped[str] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    external_ref: Mapped[str | None] = mapped_column(String(60))  # a helpdesk or issue number, if any
    status: Mapped[str] = mapped_column(String(20), default="open", server_default="open")
    priority: Mapped[str] = mapped_column(String(10), default="medium", server_default="medium")
    assignee_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    due_date: Mapped[date | None] = mapped_column(Date)
    done_on: Mapped[date | None] = mapped_column(Date)
    effort_estimate_h: Mapped[float | None] = mapped_column(Float)
    effort_logged_h: Mapped[float | None] = mapped_column(Float)
    customer_visible: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # the support dashboard
    issue_type: Mapped[str | None] = mapped_column(String(24), index=True)
    raised_by: Mapped[str | None] = mapped_column(String(10))
    pending_with: Mapped[str | None] = mapped_column(String(10))
    assigned_team: Mapped[str | None] = mapped_column(String(10))
    remarks: Mapped[str | None] = mapped_column(Text)
    report_priority: Mapped[str | None] = mapped_column(String(12))
    # plan dates, as on a project plan: due_date is the planned finish and done_on the actual finish
    planned_start: Mapped[date | None] = mapped_column(Date)
    revised_finish: Mapped[date | None] = mapped_column(Date)
    actual_start: Mapped[date | None] = mapped_column(Date)
    people: Mapped[dict | None] = mapped_column(JSON)  # {role_id: user_id} named on this task, over the customer's allocation
    extra: Mapped[dict | None] = mapped_column(JSON)  # values of the customer's own columns, {column key: value}


class SupportFile(IdMixin, Base):
    """Proof and other files on a support task; a task is completed by attaching its proof."""

    __tablename__ = "support_files"
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("support_tasks.id", ondelete="CASCADE"), index=True)
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str | None] = mapped_column(String(120))
    size_bytes: Mapped[int] = mapped_column(Integer)
    storage_name: Mapped[str] = mapped_column(String(80))
    uploaded_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
