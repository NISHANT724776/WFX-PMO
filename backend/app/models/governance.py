"""Project stage history, customer-product links and the RACI matrix. All additive."""
import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, Date, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TimestampMixin

RACI_ROLES = ("R", "A", "C", "I")
RACI_SUBJECTS = ("project", "phase", "task", "milestone")


class CustomerProduct(IdMixin, TimestampMixin, Base):
    """Which products a customer has. Projects pick from these."""

    __tablename__ = "customer_products"
    __table_args__ = (UniqueConstraint("customer_id", "product_id"),)
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)


class CustomerLocation(IdMixin, TimestampMixin, Base):
    """Which locations a customer operates from."""

    __tablename__ = "customer_locations"
    __table_args__ = (UniqueConstraint("customer_id", "location_id"),)
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("locations.id", ondelete="CASCADE"), index=True)


class ProjectStageHistory(IdMixin, TimestampMixin, Base):
    __tablename__ = "project_stage_history"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    stage: Mapped[str] = mapped_column(String(200))
    note: Mapped[str | None] = mapped_column(Text)
    changed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)


class RaciAssignment(IdMixin, TimestampMixin, Base):
    """One person in one role (R, A, C or I) for one subject. A subject is the project, a phase, a task or a milestone.
    The person is a Resource when one exists, else a free name, so the matrix works before masters are complete."""

    __tablename__ = "raci_assignments"
    __table_args__ = (UniqueConstraint("project_id", "subject_type", "subject_id", "person_key", "role"),)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    subject_type: Mapped[str] = mapped_column(String(12))
    subject_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # None for the whole project
    role: Mapped[str] = mapped_column(String(1))
    person_name: Mapped[str] = mapped_column(String(150))
    person_key: Mapped[str] = mapped_column(String(160))  # resource id or lower-cased name: makes the uniqueness work for both


# ---------------------------------------------------------------------------------------------- hierarchy and escalation (phase 8)
class HierarchyLevel(IdMixin, TimestampMixin, Base):
    """One rung of the organisation ladder, set once by an Admin (rank 1 = top). A person sits on the rung whose `designations` list holds their designation."""

    __tablename__ = "hierarchy_levels"
    name: Mapped[str] = mapped_column(String(120), unique=True)
    rank: Mapped[int] = mapped_column(Integer, index=True)
    description: Mapped[str | None] = mapped_column(String(300))
    designations: Mapped[list | None] = mapped_column(JSON)  # e.g. ["PM"]; matched against users.designation, case-insensitive


class EscalationLevel(IdMixin, TimestampMixin, Base):
    """A step of the escalation matrix (L1, L2, ...). `hierarchy_level_id` says which rung is auto-picked into it for a new project."""

    __tablename__ = "escalation_levels"
    name: Mapped[str] = mapped_column(String(120), unique=True)
    rank: Mapped[int] = mapped_column(Integer, index=True)
    response_hours: Mapped[int | None] = mapped_column(Integer)
    description: Mapped[str | None] = mapped_column(String(300))
    hierarchy_level_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("hierarchy_levels.id", ondelete="SET NULL"))


class ProjectEscalation(IdMixin, TimestampMixin, Base):
    """One person at one escalation step of one project. `position` orders people inside a step (first is called first)."""

    __tablename__ = "project_escalations"
    __table_args__ = (UniqueConstraint("project_id", "escalation_level_id", "user_id"),)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    escalation_level_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("escalation_levels.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)


class HierarchyTeam(IdMixin, TimestampMixin, Base):
    """A named team: levels from the top down (Management, PM, APM, Developers ...), each holding one or more people. A project picks a team."""

    __tablename__ = "hierarchy_teams"
    name: Mapped[str] = mapped_column(String(150), unique=True)
    description: Mapped[str | None] = mapped_column(String(500))
    kind: Mapped[str] = mapped_column(String(10), default="wfx", server_default="wfx")  # wfx: our people | customer: the customer's own people
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="SET NULL"), index=True)  # the customer this team belongs to (always set for a customer team)
    tree: Mapped[list | None] = mapped_column(JSON)  # the boxes as drawn in the master: [{key, parent_key, label, user_id, color}]; levels are rebuilt from it


class HierarchyTeamLevel(IdMixin, Base):
    __tablename__ = "hierarchy_team_levels"
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("hierarchy_teams.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    position: Mapped[int] = mapped_column(Integer, default=1)  # 1 = top
    is_management: Mapped[bool] = mapped_column(default=False, server_default="0")  # the level gets the management review and counts as management in the KPIs


class HierarchyTeamMember(IdMixin, Base):
    __tablename__ = "hierarchy_team_members"
    __table_args__ = (UniqueConstraint("team_id", "user_id"),)
    team_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("hierarchy_teams.id", ondelete="CASCADE"), index=True)
    level_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("hierarchy_team_levels.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    reports_to_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))  # who this person reports to (someone on a higher level); drawn as the tree


class WorkItemPerson(IdMixin, Base):
    """People on a task besides its assignees: several responsible people and several notification users."""

    __tablename__ = "work_item_people"
    __table_args__ = (UniqueConstraint("work_item_id", "user_id", "kind"),)
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(12))  # responsible | notification
    position: Mapped[int] = mapped_column(Integer, default=0)


class WorkItemLocation(IdMixin, Base):
    """The locations a task is carried out at (a task can span several)."""

    __tablename__ = "work_item_locations"
    __table_args__ = (UniqueConstraint("work_item_id", "location_id"),)
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("locations.id", ondelete="CASCADE"), index=True)


class MilestoneTemplate(IdMixin, TimestampMixin, Base):
    """A reusable list of milestones (plan stages) that a new project starts from. Kept by whoever manages master data."""

    __tablename__ = "milestone_templates"
    name: Mapped[str] = mapped_column(String(150), unique=True)
    description: Mapped[str | None] = mapped_column(String(500))
    is_default: Mapped[bool] = mapped_column(default=False, server_default="0")


class MilestoneTemplateItem(IdMixin, Base):
    """One milestone of a template, in order, with optional starter tasks (titles) that go under it."""

    __tablename__ = "milestone_template_items"
    template_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("milestone_templates.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(300))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    tasks: Mapped[list | None] = mapped_column(JSON)


class WorkItemAssignee(IdMixin, TimestampMixin, Base):
    """Who a task is assigned to: one owner and any number of helpers. The owner's name is mirrored into work_items.owner_name for the older screens."""

    __tablename__ = "work_item_assignees"
    __table_args__ = (UniqueConstraint("work_item_id", "user_id"),)
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(10), default="helper")  # owner | helper


class UserPref(IdMixin, TimestampMixin, Base):
    """A person's own screen settings (for example the order of the Plan columns), kept per login under a key."""

    __tablename__ = "user_prefs"
    __table_args__ = (UniqueConstraint("user_id", "key"),)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    key: Mapped[str] = mapped_column(String(120))
    value: Mapped[dict | list | None] = mapped_column(JSON)


class TaskDetailSheet(IdMixin, TimestampMixin, Base):
    """The detailed view of a task: a small grid with its own columns (for example the Blueprint sign-off sheet), one per task."""

    __tablename__ = "task_detail_sheets"
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), unique=True)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    columns: Mapped[list] = mapped_column(JSON, default=list)  # [{key,label,type: text|date|select|number|longtext,options?}]


class ViewDef(IdMixin, TimestampMixin, Base):
    """The Views master. A saved set of columns for the plan's task view (kind 'plan') or for a task's detailed view (kind 'detail'): which columns show, and which must be filled."""

    __tablename__ = "view_defs"
    kind: Mapped[str] = mapped_column(String(8), index=True)  # plan | detail
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(String(300))
    columns: Mapped[list] = mapped_column(JSON, default=list)  # [{key, label, type, options?, visible: bool, required: bool}]
    is_default: Mapped[bool] = mapped_column(default=False)  # the plan view projects use unless they pick another; the detail view new task grids start from
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class TaskDetailRow(IdMixin, TimestampMixin, Base):
    __tablename__ = "task_detail_rows"
    sheet_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("task_detail_sheets.id", ondelete="CASCADE"), index=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    data: Mapped[dict] = mapped_column(JSON, default=dict)


class RegisterItem(IdMixin, TimestampMixin, Base):
    """The project's risk, issue, decision and assumption log: written by people, not computed."""

    __tablename__ = "register_items"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(12))  # risk | issue | decision | assumption
    title: Mapped[str] = mapped_column(String(300))
    description: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16))
    impact: Mapped[str | None] = mapped_column(String(8))  # low | medium | high
    likelihood: Mapped[str | None] = mapped_column(String(8))  # low | medium | high (risks)
    owner_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    due_date: Mapped[date | None] = mapped_column(Date)
    response: Mapped[str | None] = mapped_column(Text)  # the mitigation, the fix or the decision taken
    work_item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("work_items.id", ondelete="SET NULL"))
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class CalendarFeed(IdMixin, TimestampMixin, Base):
    """A private link that shows a person's dated tasks in Outlook or Google Calendar. Whoever holds the link sees those tasks, so it can be reset."""

    __tablename__ = "calendar_feeds"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True)
    token: Mapped[str] = mapped_column(String(80), unique=True, index=True)


class TaskApproval(IdMixin, TimestampMixin, Base):
    """Someone asks a person to approve a task; that person approves or rejects it with a note."""

    __tablename__ = "task_approvals"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), index=True)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    approver_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(12), default="pending")  # pending | approved | rejected | cancelled
    request_note: Mapped[str | None] = mapped_column(Text)
    decision_note: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AutomationRule(IdMixin, TimestampMixin, Base):
    """When something happens to a task, do something: tell people, or flag a risk. Written by a project editor."""

    __tablename__ = "automation_rules"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    trigger: Mapped[str] = mapped_column(String(24))  # status_changed | finish_moved_later | task_created
    condition: Mapped[dict | None] = mapped_column(JSON)  # {to_category, phase_id, product_id, min_days}
    action: Mapped[str] = mapped_column(String(24))  # notify | flag_risk
    params: Mapped[dict | None] = mapped_column(JSON)  # {user_ids, message}
    enabled: Mapped[bool] = mapped_column(Integer, default=1)
    run_count: Mapped[int] = mapped_column(Integer, default=0)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))


class TimeEntry(IdMixin, TimestampMixin, Base):
    """Hours one person spent on one task on one day. The source of actual effort."""

    __tablename__ = "time_entries"
    __table_args__ = (UniqueConstraint("work_item_id", "user_id", "entry_date"),)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    entry_date: Mapped[date] = mapped_column(Date, index=True)
    hours: Mapped[float] = mapped_column(Float)
    note: Mapped[str | None] = mapped_column(String(300))


class RuleFollowup(IdMixin, TimestampMixin, Base):
    """A rule fired on a task: the project manager and top management are told later (the waits are on the rule), while what fired it still holds."""

    __tablename__ = "rule_followups"
    rule_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("automation_rules.id", ondelete="CASCADE"), index=True)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    work_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("work_items.id", ondelete="CASCADE"), index=True)
    fired_on: Mapped[date] = mapped_column(Date)
    what: Mapped[str] = mapped_column(String(300))  # "changed from X to Blocked", for the message
    state: Mapped[str | None] = mapped_column(String(100))  # the status it moved to, so we know it still holds
    pm_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    top_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
