"""Working calendars: weekly offs plus holidays (public, customer, location, project)."""
import uuid
from datetime import date

from sqlalchemy import Boolean, Date, ForeignKey, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, IdMixin, TimestampMixin

HOLIDAY_TYPES = ("PUBLIC", "CUSTOMER", "LOCATION", "PROJECT")


class Calendar(IdMixin, TimestampMixin, Base):
    __tablename__ = "calendars"
    name: Mapped[str] = mapped_column(String(120), unique=True)
    description: Mapped[str | None] = mapped_column(String(300))
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE", server_default="ACTIVE")  # ACTIVE | INACTIVE
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    weekly_offs: Mapped[list["CalendarWeeklyOff"]] = relationship(cascade="all, delete-orphan", lazy="selectin", order_by="CalendarWeeklyOff.weekday")
    holidays: Mapped[list["CalendarHoliday"]] = relationship(cascade="all, delete-orphan", lazy="selectin", order_by="CalendarHoliday.date")


class CalendarWeeklyOff(Base):
    __tablename__ = "calendar_weekly_offs"
    calendar_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calendars.id", ondelete="CASCADE"), primary_key=True)
    weekday: Mapped[int] = mapped_column(Integer, primary_key=True)  # 0 = Monday ... 6 = Sunday


class CalendarHoliday(IdMixin, Base):
    __tablename__ = "calendar_holidays"
    __table_args__ = (UniqueConstraint("calendar_id", "date", "type", "customer_id", "location_id", "project_id", name="uq_calendar_holiday"),)
    calendar_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("calendars.id", ondelete="CASCADE"), index=True)
    date: Mapped[date] = mapped_column(Date, index=True)
    name: Mapped[str] = mapped_column(String(150))
    type: Mapped[str] = mapped_column(String(10), default="PUBLIC")
    customer_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("customers.id", ondelete="CASCADE"))
    location_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("locations.id", ondelete="CASCADE"))
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
