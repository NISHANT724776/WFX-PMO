"""A project's own organisation: Project → Departments → Teams → each team's organisation chart (nodes, each with a parent) → people.

Every row carries its project, so one project's structure never touches another's; a team belongs to exactly one department of the same project;
a node belongs to exactly one team, and its parent is a node of the same team."""
import uuid
from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TimestampMixin, utcnow


class OrgDepartment(IdMixin, TimestampMixin, Base):
    __tablename__ = "project_org_departments"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(120))
    position: Mapped[int] = mapped_column(Integer, default=0)


class OrgTeam(IdMixin, TimestampMixin, Base):
    __tablename__ = "project_org_teams"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    department_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("project_org_departments.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    position: Mapped[int] = mapped_column(Integer, default=0)


class OrgNode(IdMixin, Base):
    """One box of a team's organisation chart: a designation (Project Manager, Developer A ...) and, optionally, the person in it."""

    __tablename__ = "project_org_nodes"
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)  # a customer's own hierarchy (Customer Hub)
    side: Mapped[str] = mapped_column(String(10), default="wfx", server_default="wfx")  # wfx | customer: the two tabs of a hierarchy
    team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("project_org_teams.id", ondelete="CASCADE"), index=True)  # None: a box of the project's own tree
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("project_org_nodes.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)  # order among its siblings
    designation: Mapped[str] = mapped_column(String(120))
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    color: Mapped[str | None] = mapped_column(String(20))  # the box colour, e.g. "#c7e5f5"
    hierarchy_team_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # the box stands for this team of the Hierarchy master (its people are filled in from it)
    # how the box is drawn on the hierarchy canvas. None of this changes who reports to whom: that is parent_id alone.
    kind: Mapped[str | None] = mapped_column(String(20))  # department | team | subteam | person | role | group (None: older box, worked out from its contents)
    subtitle: Mapped[str | None] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    meta: Mapped[dict | None] = mapped_column(JSON)  # free label -> value pairs shown on the card
    x: Mapped[float | None] = mapped_column(Float)
    y: Mapped[float | None] = mapped_column(Float)
    w: Mapped[float | None] = mapped_column(Float)
    h: Mapped[float | None] = mapped_column(Float)
    collapsed: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    section_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # the canvas section the box sits in (visual grouping only)
    edge: Mapped[dict | None] = mapped_column(JSON)  # how the line up to its parent is drawn: type, arrows, colour, label, anchors, waypoints


LINK_KINDS = ("reporting", "membership", "collaboration", "support", "assigned", "custom")
NODE_KINDS = ("department", "team", "subteam", "person", "role", "group")


class OrgLink(IdMixin, TimestampMixin, Base):
    """A relationship between two boxes that is NOT the hierarchy: a person is also a member of another team, reports to someone on a dotted line,
    works with or supports another team. Links never change who is above whom, so escalation and access keep following the tree."""

    __tablename__ = "project_org_links"
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    side: Mapped[str] = mapped_column(String(10), default="wfx", server_default="wfx")
    source_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("project_org_nodes.id", ondelete="CASCADE"), index=True)
    target_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("project_org_nodes.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    label: Mapped[str | None] = mapped_column(String(120))
    notes: Mapped[str | None] = mapped_column(Text)
    style: Mapped[dict | None] = mapped_column(JSON)  # connector type, arrows, colour, width, dash, label position, anchors, waypoints


class OrgSection(IdMixin, TimestampMixin, Base):
    """A section (a large named area such as "ERP division") or a text note on the hierarchy canvas. Purely visual: boxes inside a section move with it,
    but sitting in a section never makes a box report to anyone."""

    __tablename__ = "project_org_sections"
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    side: Mapped[str] = mapped_column(String(10), default="wfx", server_default="wfx")
    kind: Mapped[str] = mapped_column(String(10), default="section")  # section | note
    name: Mapped[str] = mapped_column(String(150), default="")
    description: Mapped[str | None] = mapped_column(Text)
    color: Mapped[str | None] = mapped_column(String(20))
    x: Mapped[float] = mapped_column(Float, default=0)
    y: Mapped[float] = mapped_column(Float, default=0)
    w: Mapped[float] = mapped_column(Float, default=480)
    h: Mapped[float] = mapped_column(Float, default=320)
    collapsed: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    position: Mapped[int] = mapped_column(Integer, default=0)


class OrgCanvas(Base):
    """One per project: where the project card sits, the saved view, the layout settings, and a revision number so two editors never overwrite
    each other unknowingly."""

    __tablename__ = "project_org_canvas"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    root: Mapped[dict | None] = mapped_column(JSON)  # {x, y}
    viewport: Mapped[dict | None] = mapped_column(JSON)  # {x, y, zoom}
    settings: Mapped[dict | None] = mapped_column(JSON)  # layout direction, grid snapping, default connector styles, mini-map
    revision: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    customer_view: Mapped[dict | None] = mapped_column(JSON)  # the Customer tab's own {root, viewport, settings}; the columns above are the WFX tab's


class CustomerOrgCanvas(Base):
    """The same, for a customer's own hierarchy in the Customer Hub (its Customer and WFX tabs)."""

    __tablename__ = "customer_org_canvas"
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), primary_key=True)
    root: Mapped[dict | None] = mapped_column(JSON)
    viewport: Mapped[dict | None] = mapped_column(JSON)
    settings: Mapped[dict | None] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    customer_view: Mapped[dict | None] = mapped_column(JSON)


class OrgVersion(IdMixin, Base):
    """A saved copy of the whole hierarchy canvas (boxes, links, sections, layout), to look back at or restore."""

    __tablename__ = "project_org_versions"
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), index=True)
    side: Mapped[str] = mapped_column(String(10), default="wfx", server_default="wfx")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    label: Mapped[str | None] = mapped_column(String(120))
    auto: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    summary: Mapped[dict | None] = mapped_column(JSON)  # {boxes, people, links, sections}
    snapshot: Mapped[dict] = mapped_column(JSON)
