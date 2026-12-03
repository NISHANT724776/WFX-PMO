"""A project's own organisation: Project → Departments → Teams → each team's organisation chart (nodes, each with a parent) → people.

Every row carries its project, so one project's structure never touches another's; a team belongs to exactly one department of the same project;
a node belongs to exactly one team, and its parent is a node of the same team."""
import uuid

from sqlalchemy import ForeignKey, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, IdMixin, TimestampMixin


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
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("project_org_teams.id", ondelete="CASCADE"), index=True)  # None: a box of the project's own tree
    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("project_org_nodes.id", ondelete="CASCADE"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)  # order among its siblings
    designation: Mapped[str] = mapped_column(String(120))
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    color: Mapped[str | None] = mapped_column(String(20))  # the box colour, e.g. "#c7e5f5"
    hierarchy_team_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # the box stands for this team of the Hierarchy master (its people are filled in from it)
