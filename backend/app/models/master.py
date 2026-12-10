import uuid
from datetime import date, datetime

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, IdMixin, TimestampMixin


class Customer(IdMixin, TimestampMixin, Base):
    __tablename__ = "customers"
    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    country: Mapped[str | None] = mapped_column(String(100))
    contact_name: Mapped[str | None] = mapped_column(String(150))
    contact_email: Mapped[str | None] = mapped_column(String(255))  # mandatory on every save; older rows are flagged until filled
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    country_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("countries.id"), index=True)  # `country` (text) is kept in step for older code
    phone: Mapped[str | None] = mapped_column(String(40))
    whatsapp_number: Mapped[str | None] = mapped_column(String(32))  # international format, digits with a leading +
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE", server_default="ACTIVE")  # ACTIVE | INACTIVE (soft delete); is_active follows
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")  # optimistic concurrency
    customer_type: Mapped[str | None] = mapped_column(String(40), index=True)  # Textile / Fabric, Apparel, Vertical, Sourcing, ... (see CUSTOMER_TYPES)
    country_ids: Mapped[list | None] = mapped_column(JSON)  # every country the customer works in (ids); the first is also country_id
    notification_emails: Mapped[list | None] = mapped_column(JSON)  # more addresses that get notifications, besides the primary contact
    wfx_team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("hierarchy_teams.id", ondelete="SET NULL", use_alter=True, name="fk_customer_wfx_team"))  # the WFX team (Hierarchy master) that works with this customer
    customer_team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("hierarchy_teams.id", ondelete="SET NULL", use_alter=True, name="fk_customer_customer_team"))  # the customer's own team (Hierarchy master)
    engagement: Mapped[str | None] = mapped_column(String(16), index=True)  # implementation | support | on_hold | drop (the customer as a whole)
    support_type: Mapped[str | None] = mapped_column(String(12))  # straight | low | med | high | complex
    report_priority: Mapped[str | None] = mapped_column(String(12))  # low | med | high | on_hold: how urgent its BI reports are
    support_columns: Mapped[dict | None] = mapped_column(JSON)  # its support task table: own columns and renamed/hidden built-ins


class Country(IdMixin, Base):
    __tablename__ = "countries"
    code: Mapped[str] = mapped_column(String(2), unique=True)
    name: Mapped[str] = mapped_column(String(100), index=True)


class Product(IdMixin, TimestampMixin, Base):
    __tablename__ = "products"
    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(String(500))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    category: Mapped[str | None] = mapped_column(String(100), index=True)
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE", server_default="ACTIVE")
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    vendor: Mapped[str | None] = mapped_column(String(120))  # who makes or supplies the product
    details: Mapped[str | None] = mapped_column(Text)  # the product in detail: what it covers, modules, scope notes
    colors: Mapped[list["ProductColor"]] = relationship(cascade="all, delete-orphan", order_by="ProductColor.sort_order", lazy="selectin")
    sizes: Mapped[list["ProductSize"]] = relationship(cascade="all, delete-orphan", order_by="ProductSize.sort_order", lazy="selectin")


class ProductColor(IdMixin, Base):
    __tablename__ = "product_colors"
    __table_args__ = (UniqueConstraint("product_id", "color_code"),)
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    color_code: Mapped[str] = mapped_column(String(30))
    color_name: Mapped[str] = mapped_column(String(80))
    hex: Mapped[str] = mapped_column(String(7), default="#808080")
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class ProductSize(IdMixin, Base):
    __tablename__ = "product_sizes"
    __table_args__ = (UniqueConstraint("product_id", "size_code"),)
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    size_code: Mapped[str] = mapped_column(String(30))
    size_label: Mapped[str] = mapped_column(String(60))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class ProductVariant(IdMixin, Base):
    """One color x size combination, created on demand. A missing row means the combination is not offered."""

    __tablename__ = "product_variants"
    __table_args__ = (UniqueConstraint("product_id", "color_id", "size_id"),)
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    color_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("product_colors.id", ondelete="CASCADE"))
    size_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("product_sizes.id", ondelete="CASCADE"))
    sku: Mapped[str | None] = mapped_column(String(80), index=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Department(IdMixin, TimestampMixin, Base):
    __tablename__ = "departments"
    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE", server_default="ACTIVE")  # ACTIVE | INACTIVE | DRAFT


class Location(IdMixin, TimestampMixin, Base):
    __tablename__ = "locations"
    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    country: Mapped[str | None] = mapped_column(String(100))
    timezone: Mapped[str | None] = mapped_column(String(64))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    address: Mapped[str | None] = mapped_column(String(300))
    city: Mapped[str | None] = mapped_column(String(100), index=True)
    country_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("countries.id"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE", server_default="ACTIVE")
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    calendar_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("calendars.id", ondelete="SET NULL"), index=True)  # this location's holiday calendar


class StatusConfig(IdMixin, TimestampMixin, Base):
    """Per-entity status dictionary. `category` drives KPI logic (done / in progress / ...)."""

    __tablename__ = "status_configs"
    __table_args__ = (
        UniqueConstraint("entity_type", "code"),
        CheckConstraint("category in ('not_started','in_progress','done','cancelled','blocked')", name="category"),
    )
    entity_type: Mapped[str] = mapped_column(String(50))
    code: Mapped[str] = mapped_column(String(50))
    label: Mapped[str] = mapped_column(String(100))
    category: Mapped[str] = mapped_column(String(20))
    color: Mapped[str | None] = mapped_column(String(20))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class Project(IdMixin, TimestampMixin, Base):
    __tablename__ = "projects"
    customer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("customers.id"), index=True)
    code: Mapped[str] = mapped_column(String(50), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(String(1000))
    status: Mapped[str] = mapped_column(String(30), default="Planned")
    start_date: Mapped[date | None] = mapped_column(Date)
    target_go_live: Mapped[date | None] = mapped_column(Date)
    manager_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    # an item is "delayed" only after its date + this many days (rule still to be decided by the business)
    delay_grace_days: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    date_rule: Mapped[str] = mapped_column(String(20), default="pm_applies", server_default="pm_applies")  # pm_applies | always_request: what a changed date on a detail line does
    # how late a task is before the owner and project manager are told, and before top management is told: 1..6 (working days), 1w, 2w, 1m or off
    notice_pm_after: Mapped[str] = mapped_column(String(4), default="3", server_default="3")
    notice_top_after: Mapped[str] = mapped_column(String(4), default="5", server_default="5")
    # effort: man-days sold, the length of a man-day (empty = the app default), and the baseline taken from the plan
    effort_budget_md: Mapped[float | None] = mapped_column(Float)
    hours_per_day: Mapped[float | None] = mapped_column(Float)
    effort_baseline_md: Mapped[float | None] = mapped_column(Float)
    effort_baseline_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    current_stage: Mapped[str | None] = mapped_column(String(200))
    # phase 7: owner is manager_id, go-live is target_go_live and grace is delay_grace_days (now counted in WORKING days); the names are kept for older code
    calendar_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("calendars.id"), index=True)
    primary_location_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("locations.id"))
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    plan_columns: Mapped[list | None] = mapped_column(JSON)  # columns added to this project's plan: [{key, label, type: text|number|date|select, options?}]
    plan_layout: Mapped[dict | None] = mapped_column(JSON)  # built-in plan columns renamed or hidden for everyone: {"labels": {col: label}, "hidden": [col]}
    plan_view_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("view_defs.id", ondelete="SET NULL"))  # the Views master entry that sets the plan columns
    team_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("hierarchy_teams.id", ondelete="SET NULL"), index=True)  # the hierarchy team this project works with
    needs_review: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")  # an older project that breaks the new rules: listed in the Data Fix report
    review_notes: Mapped[str | None] = mapped_column(String(500))
    products: Mapped[list["ProjectProduct"]] = relationship(
        back_populates="project", cascade="all, delete-orphan", lazy="selectin"
    )
    sites: Mapped[list["ProjectSite"]] = relationship(
        back_populates="project", cascade="all, delete-orphan", lazy="selectin"
    )


class ProjectProduct(IdMixin, Base):
    __tablename__ = "project_products"
    __table_args__ = (UniqueConstraint("project_id", "product_id"),)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("products.id"))
    go_live_date: Mapped[date | None] = mapped_column(Date)
    project: Mapped[Project] = relationship(back_populates="products")
    product: Mapped[Product] = relationship(lazy="joined")


class ProjectSite(IdMixin, Base):
    """A location/entity where a project is implemented (e.g. Decotex, Arena)."""

    __tablename__ = "project_sites"
    __table_args__ = (UniqueConstraint("project_id", "location_id"),)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("locations.id"))
    entity_name: Mapped[str | None] = mapped_column(String(200))
    project: Mapped[Project] = relationship(back_populates="sites")
    location: Mapped[Location] = relationship(lazy="joined")


class ProjectLocation(IdMixin, Base):
    """The customer locations a project covers (one may be the primary location)."""

    __tablename__ = "project_locations"
    __table_args__ = (UniqueConstraint("project_id", "location_id"),)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    location_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("locations.id"), index=True)


class ProjectDepartment(IdMixin, Base):
    """The departments that work on a project (for example QA and Implementation)."""

    __tablename__ = "project_departments"
    __table_args__ = (UniqueConstraint("project_id", "department_id"),)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    department_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("departments.id"), index=True)


class ProjectWorkspace(IdMixin, TimestampMixin, Base):
    """Placeholder record created with every project. Phase 8 builds the workspace on top of it."""

    __tablename__ = "project_workspaces"
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), unique=True)
