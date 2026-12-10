import uuid
from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Index, Integer, String, Text, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.db.base import Base, IdMixin, TimestampMixin, utcnow

USER_STATUSES = ("ACTIVE", "SUSPENDED", "DEACTIVATED", "PENDING")


class RolePermission(Base):
    __tablename__ = "role_permissions"
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id", ondelete="CASCADE"), primary_key=True)
    permission_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("permissions.id", ondelete="CASCADE"), primary_key=True
    )


class Permission(IdMixin, Base):
    __tablename__ = "permissions"
    code: Mapped[str] = mapped_column(String(80), unique=True)  # "module:action"
    description: Mapped[str | None] = mapped_column(String(255))


class Role(IdMixin, Base):
    __tablename__ = "roles"
    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str | None] = mapped_column(String(255))
    # Global-scope roles see every project; others only projects they are granted.
    is_global_scope: Mapped[bool] = mapped_column(Boolean, default=False)
    is_system: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")  # built-in sets cannot be deleted
    permissions: Mapped[list[Permission]] = relationship(secondary="role_permissions", lazy="selectin")


class User(IdMixin, TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (Index("uq_users_email_lower", func.lower(text("email")), unique=True),)  # e-mail is unique ignoring case
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(150))
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("roles.id"))  # the user's permission set
    role: Mapped[Role] = relationship(lazy="joined")
    # account model: admin | internal | customer | partner (outside firm; sees only what it is granted). PM, APM and the like are designations, never roles.
    account_type: Mapped[str] = mapped_column(String(12), default="internal", server_default="internal")
    designation: Mapped[str | None] = mapped_column(String(60))
    # product groups (a product's Category in the product master: ERP, PLM, PPC...) whose work this person may change; empty = every product
    product_groups: Mapped[list | None] = mapped_column(JSON)
    whatsapp_number: Mapped[str | None] = mapped_column(String(32))  # international format, digits with a leading +
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id"), index=True)  # required for customer users
    is_customer_admin: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    # authentication state. `is_active` is the older flag and is kept in step with `status` (ACTIVE is the only status that may sign in).
    status: Mapped[str] = mapped_column(String(12), default="ACTIVE", server_default="ACTIVE")
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_failed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    password_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    mfa_secret: Mapped[str | None] = mapped_column(Text)  # encrypted at rest (app/core/mfa.py)
    email_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    access_version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")  # bumped on every access change; a stale editor gets a 409
    access_rules: Mapped[list["AccessRule"]] = relationship(cascade="all, delete-orphan", lazy="selectin", order_by="AccessRule.created_at")

    # is_active and status describe the same fact; setting either one updates the other (the guard stops them calling each other forever)
    @validates("status")
    def _status_sets_active(self, _key: str, value: str) -> str:
        if value not in USER_STATUSES:
            raise ValueError(f"status must be one of {USER_STATUSES}")
        if not self.__dict__.get("_syncing"):
            self.__dict__["_syncing"] = True
            try:
                self.is_active = value == "ACTIVE"
            finally:
                self.__dict__["_syncing"] = False
        return value

    @validates("is_active")
    def _active_sets_status(self, _key: str, value: bool) -> bool:
        if not self.__dict__.get("_syncing"):
            self.__dict__["_syncing"] = True
            try:
                cur = self.__dict__.get("status")
                if value and cur not in (None, "ACTIVE"):
                    self.status = "ACTIVE"
                elif not value and cur in (None, "ACTIVE"):
                    self.status = "DEACTIVATED"
            finally:
                self.__dict__["_syncing"] = False
        return value

    @property
    def is_admin(self) -> bool:
        """Full access to everything, Administration included: admin accounts, and the people on the product team
        (Administration › Hierarchy › Product team), and internal people whose designation carries full access (COO, VP, AVP, AM, Dev and QA
        VP/AVP/AM, Management / Executive, Product specialist). The account type itself is unchanged; use account_type for that."""
        from app.core.permissions import has_full_designation

        return self.account_type == "admin" or (self.account_type == "internal" and has_full_designation(self.designation)) or self.in_product_team

    @property
    def is_global(self) -> bool:
        """Sees every project: platform admins, internal users whose permission set is global, and the product team. Customer users never."""
        return self.is_admin or (self.account_type == "internal" and (self.role.is_global_scope or self.in_product_team))

    @property
    def in_product_team(self) -> bool:
        """On a product team (Administration › Hierarchy › Product team): the central team that can open every project, support customer and
        support task. Worked out once per loaded user."""
        cached = self.__dict__.get("_in_product_team")
        if cached is not None:
            return cached
        from sqlalchemy import select
        from sqlalchemy.orm import object_session
        from app.models.governance import HierarchyTeam, HierarchyTeamMember
        db = object_session(self)
        val = False
        if db is not None and self.account_type != "customer":
            val = db.scalar(select(HierarchyTeamMember.id).join(HierarchyTeam, HierarchyTeam.id == HierarchyTeamMember.team_id)
                            .where(HierarchyTeamMember.user_id == self.id, HierarchyTeam.kind == "product").limit(1)) is not None
        self.__dict__["_in_product_team"] = val
        return val

    @property
    def permission_codes(self) -> set[str]:
        """Matrix cells ("plan.edit") plus the old-style codes derived from them ("projects:write"). Admins hold everything."""
        from app.core.permissions import all_codes, derive_legacy
        if self.is_admin:
            return all_codes()
        from app.core.access import effective_cells
        return effective_cells(self)


class UserProjectAccess(Base):
    __tablename__ = "user_project_access"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    access_level: Mapped[str] = mapped_column(String(10), default="full", server_default="full")  # full | view (read-only on this project)


class UserCustomerAccess(Base):
    """Customer level: the user may open every project of this customer (current and future)."""

    __tablename__ = "user_customer_access"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"), primary_key=True)
    access_level: Mapped[str] = mapped_column(String(10), default="full", server_default="full")


class AuthSession(IdMixin, Base):
    """One sign-in on one device. Its id travels inside the access token (sid); the refresh tokens of the session form its family."""

    __tablename__ = "auth_sessions"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))  # absolute timeout
    idle_minutes: Mapped[int] = mapped_column(Integer, default=30)
    remember: Mapped[bool] = mapped_column(Boolean, default=False)
    device: Mapped[str | None] = mapped_column(String(100))
    browser: Mapped[str | None] = mapped_column(String(100))
    os: Mapped[str | None] = mapped_column(String(100))
    ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(300))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str | None] = mapped_column(String(30))  # logout | logout_all | reuse | idle | expired | suspended | password | admin


class RefreshToken(IdMixin, Base):
    """Opaque, single-use. Only a hash is stored. Presenting a token that was already used revokes the whole session."""

    __tablename__ = "refresh_tokens"
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("auth_sessions.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LoginHistory(IdMixin, Base):
    __tablename__ = "login_history"
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    email_attempted: Mapped[str] = mapped_column(String(255), index=True)
    success: Mapped[bool] = mapped_column(Boolean)
    failure_reason: Mapped[str | None] = mapped_column(String(40))
    ip: Mapped[str | None] = mapped_column(String(64), index=True)
    user_agent: Mapped[str | None] = mapped_column(String(300))
    device: Mapped[str | None] = mapped_column(String(100))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    new_device: Mapped[bool] = mapped_column(Boolean, default=False)
    flag: Mapped[str | None] = mapped_column(String(60))  # new_device | many_failures | ...


class PasswordResetToken(IdMixin, Base):
    __tablename__ = "password_reset_tokens"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # set when an Admin made the link


class MfaBackupCode(IdMixin, Base):
    __tablename__ = "mfa_backup_codes"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AppSetting(Base):
    __tablename__ = "app_settings"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[str] = mapped_column(String(255))


class AccessRule(IdMixin, Base):
    """One override for one person, on top of their permission set. Explicit deny beats everything; otherwise the most specific scope wins."""

    __tablename__ = "access_rules"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    scope_type: Mapped[str] = mapped_column(String(10), default="global", server_default="global")  # global | customer | project
    scope_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    kind: Mapped[str] = mapped_column(String(10))  # module | action | field | record | approval | assign
    key: Mapped[str] = mapped_column(String(120))  # module code, "module.action", "entity.field", or "entity:record-id"
    effect: Mapped[str] = mapped_column(String(6))  # allow | deny
    value: Mapped[str] = mapped_column(String(20), default="", server_default="")  # field: hidden|read|edit; record: view|edit|delete
    reason: Mapped[str | None] = mapped_column(String(300))
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
