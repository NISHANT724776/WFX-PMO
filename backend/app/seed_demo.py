"""Demo data, added phase by phase. Additive and safe to run again: nothing is changed or removed that already exists.

    python -m app.seed_demo            # every phase so far
    python -m app.seed_demo phase1     # one phase
    python -m app.seed_demo auth       # the six sign-in demo accounts (development only)

All demo people use the reserved example.com / *.example domains. The password for every demo user comes from the
DEMO_PASSWORD environment variable; without it no demo users are created (customers still are).
"""
import os
import sys

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.security import MIN_PASSWORD_LENGTH, hash_password
from app.db.session import SessionLocal
from app.models import Customer, Role, User

DEMO_CUSTOMERS = [
    ("AURORA", "Aurora Apparel Pvt Ltd", "India", "Ravi Mehta", "ravi.mehta@aurora.example"),
    ("NORDIC", "Nordic Knitwear AB", "Sweden", "Elin Berg", "elin.berg@nordic.example"),
]
# email, name, account type, designation, permission set, customer code, customer admin
DEMO_USERS = [
    ("priya.pm@example.com", "Priya Sharma", "internal", "PM", "project_manager", None, False),
    ("arjun.apm@example.com", "Arjun Rao", "internal", "APM", "project_manager", None, False),
    ("meera.dev@example.com", "Meera Nair", "internal", "Developer", "developer", None, False),
    ("ravi.mehta@aurora.example", "Ravi Mehta", "customer", "Customer contact", "customer_user", "AURORA", True),
    ("sana.qa@aurora.example", "Sana Iqbal", "customer", "Customer contact", "customer_user", "AURORA", False),
]


def phase1(db: Session) -> list[str]:
    done: list[str] = []
    custs = {c.code: c for c in db.scalars(select(Customer))}
    for code, name, country, contact, email in DEMO_CUSTOMERS:
        c = custs.get(code)
        if c is None:
            c = custs[code] = Customer(code=code, name=name, country=country, contact_name=contact, contact_email=email)
            db.add(c); done.append(f"customer {code}")
        elif not c.contact_email:
            c.contact_email, c.contact_name = email, c.contact_name or contact
            done.append(f"contact email for {code}")
    db.flush()
    pw = os.environ.get("DEMO_PASSWORD", "")
    if len(pw) < MIN_PASSWORD_LENGTH:
        done.append(f"no demo users (set DEMO_PASSWORD, {MIN_PASSWORD_LENGTH}+ characters)")
        return done
    roles = {r.code: r for r in db.scalars(select(Role))}
    for email, name, acct, desig, role, ccode, cadmin in DEMO_USERS:
        if db.scalar(select(User.id).where(User.email == email)):
            continue
        db.add(User(email=email, full_name=name, password_hash=hash_password(pw), role_id=roles[role].id, account_type=acct,
                    designation=desig, customer_id=custs[ccode].id if ccode else None, is_customer_admin=cadmin))
        done.append(f"user {email}")
    return done


# --------------------------------------------------------------------------- authentication demo accounts (development only)
DEMO_MFA_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"  # a fixed, public, development-only authenticator key so mfa@wfx.test can be used by anyone running the demo
AUTH_USERS = [
    # email, name, account type, designation, permission set, status, customer code
    ("admin@wfx.test", "Demo Admin", "admin", None, "super_admin", "ACTIVE", None),
    ("pm@wfx.test", "Demo PM", "internal", "PM", "project_manager", "ACTIVE", None),
    ("apm@wfx.test", "Demo APM", "internal", "APM", "assistant_pm", "ACTIVE", None),
    ("customer@acme.test", "Demo Customer", "customer", "Customer contact", "customer_user", "ACTIVE", "ACME"),
    ("suspended@wfx.test", "Demo Suspended", "internal", "Coordinator", "developer", "SUSPENDED", None),
    ("mfa@wfx.test", "Demo Admin (2-step)", "admin", None, "super_admin", "ACTIVE", None),
]


def phase_auth(db: Session) -> list[str]:
    """Six sign-in demo accounts. Refuses to run in production. All share the DEMO_PASSWORD environment value."""
    from app.config import get_settings
    from app.core import mfa
    from app.db.base import utcnow
    from app.models import MfaBackupCode

    if get_settings().environment == "production":
        raise RuntimeError("Demo accounts are for development only and are never created in production.")
    pw = os.environ.get("DEMO_PASSWORD", "")
    if len(pw) < MIN_PASSWORD_LENGTH:
        return [f"no demo accounts (set DEMO_PASSWORD, {MIN_PASSWORD_LENGTH}+ characters)"]
    done: list[str] = []
    roles = {r.code: r for r in db.scalars(select(Role))}
    cust = db.scalar(select(Customer).where(Customer.code == "ACME"))
    if cust is None:
        cust = Customer(code="ACME", name="Acme Industries (demo)", country="India", contact_name="Demo Customer", contact_email="ops@acme.test")
        db.add(cust); db.flush(); done.append("customer ACME")
    for email, name, acct, desig, role, status, ccode in AUTH_USERS:
        if db.scalar(select(User.id).where(func.lower(User.email) == email)):
            continue
        u = User(email=email, full_name=name, password_hash=hash_password(pw), role_id=roles[role].id, account_type=acct, designation=desig, status=status,
                 customer_id=cust.id if ccode else None, must_change_password=False, password_changed_at=utcnow())
        if email == "mfa@wfx.test":
            u.mfa_enabled, u.mfa_secret = True, mfa.encrypt(os.environ.get("DEMO_MFA_SECRET", DEMO_MFA_SECRET))
        db.add(u); db.flush(); done.append(f"{acct} {email} ({status})")
        if email == "mfa@wfx.test":
            codes = mfa.new_backup_codes()
            for c in codes:
                db.add(MfaBackupCode(user_id=u.id, code_hash=mfa.hash_code(c)))
            done.append("backup codes for mfa@wfx.test (shown once): " + " ".join(codes))
    return done


# --------------------------------------------------------------------------- master management demo (customers, products, locations)
DEMO_LOCATIONS = [("Bengaluru Head Office", "Bengaluru", "IN"), ("Tiruppur Knitting Unit", "Tiruppur", "IN"), ("Stockholm Design Studio", "Stockholm", "SE"),
                  ("Dhaka Garment Plant", "Dhaka", "BD"), ("San Pedro Sula Plant", "San Pedro Sula", "HN")]


def phase6(db: Session) -> list[str]:
    """3 customers with e-mails, 5 locations and a few location mappings. Products are the existing ones (ERP, PLM, ...): none are invented."""
    from app.core.master_rules import next_code
    from app.models import Country, CustomerLocation, CustomerProduct, Location, Product, ProductColor, ProductSize, ProductVariant
    from app.seed import seed_countries

    done: list[str] = []
    seed_countries(db)
    phase1(db)
    apm_role = db.scalar(select(Role).where(Role.code == "assistant_pm"))
    for u in db.scalars(select(User).where(func.lower(User.email) == "apm@wfx.test")):
        if apm_role is not None and u.role.code == "project_manager":
            u.role_id = apm_role.id; done.append("apm@wfx.test now uses the Assistant Project Manager set")
    if db.scalar(select(Customer.id).where(Customer.code == "ACME")) is None:
        db.add(Customer(code="ACME", name="Acme Industries (demo)", country="India", contact_name="Demo Customer", contact_email="ops@acme.test")); done.append("customer ACME")
    db.flush()
    cc = {c.code: c for c in db.scalars(select(Customer))}
    by_code = {c.code: c for c in db.scalars(select(Country))}
    for c in cc.values():
        if c.country_id is None and c.country:
            hit = next((x for x in by_code.values() if x.name.lower() == c.country.lower()), None)
            if hit:
                c.country_id = hit.id
    locs: dict[str, Location] = {x.name: x for x in db.scalars(select(Location))}
    for name, city, cc2 in DEMO_LOCATIONS:
        if name not in locs:
            c = by_code[cc2]
            locs[name] = Location(code=next_code(db, Location, "LOC"), name=name, city=city, country_id=c.id, country=c.name, address=f"{city} industrial area")
            db.add(locs[name]); db.flush(); done.append(f"location {locs[name].code} {name}")
    maps_l = {"AURORA": ["Bengaluru Head Office", "Tiruppur Knitting Unit"], "NORDIC": ["Stockholm Design Studio", "Dhaka Garment Plant"], "ACME": ["San Pedro Sula Plant"]}
    have_l = {(x.customer_id, x.location_id) for x in db.scalars(select(CustomerLocation))}
    for code, names in maps_l.items():
        for n in names:
            if code in cc and (cc[code].id, locs[n].id) not in have_l:
                db.add(CustomerLocation(customer_id=cc[code].id, location_id=locs[n].id)); done.append(f"map {code} <- {n}")
    return done


# --------------------------------------------------------------------------- calendars and projects demo
def _easter(year: int):
    from datetime import date
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


def phase7(db: Session) -> list[str]:
    """The default calendar with 10 holidays for this year, one customer calendar, and 4 projects across 2 customers (Aurora and Nordic)."""
    from datetime import date, timedelta

    from app.api.calendars import ensure_default_calendar
    from app.core.master_rules import next_code
    from app.models import (
        Calendar, CalendarHoliday, CalendarWeeklyOff, CustomerLocation, CustomerProduct, Location, Product, Project, ProjectLocation, ProjectProduct, ProjectWorkspace, UserProjectAccess,
    )

    done: list[str] = []
    phase6(db)
    year = date.today().year
    cal = ensure_default_calendar(db)
    if not cal.holidays:
        easter = _easter(year)
        fixed = [("New Year's Day", date(year, 1, 1)), ("Republic Day", date(year, 1, 26)), ("Good Friday", easter - timedelta(days=2)), ("Easter Monday", easter + timedelta(days=1)),
                 ("Labour Day", date(year, 5, 1)), ("Independence Day", date(year, 8, 15)), ("Gandhi Jayanti", date(year, 10, 2)), ("Christmas Day", date(year, 12, 25)),
                 ("Boxing Day", date(year, 12, 26)), ("Year-end holiday", date(year, 12, 31))]
        cal.holidays = [CalendarHoliday(date=d, name=n, type="PUBLIC") for n, d in fixed]
        done.append(f"{len(fixed)} public holidays for {year}")
    custs = {c.code: c for c in db.scalars(select(Customer))}
    aur, nor = custs.get("AURORA"), custs.get("NORDIC")
    if aur is None or nor is None:
        return done + ["customers AURORA and NORDIC are missing: run phase1 first"]
    prods = {p.code: p for p in db.scalars(select(Product))}
    for c in (aur, nor):  # map the real products to both demo customers so projects can use them
        have = {x.product_id for x in db.scalars(select(CustomerProduct).where(CustomerProduct.customer_id == c.id))}
        for code in ("ERP", "PLM", "FINANCE", "MES"):
            if code in prods and prods[code].id not in have:
                db.add(CustomerProduct(customer_id=c.id, product_id=prods[code].id)); done.append(f"map {c.code} <- {code}")
    ccal = db.scalar(select(Calendar).where(Calendar.name == "Aurora factory calendar"))
    tir = db.scalar(select(Location).where(Location.name == "Tiruppur Knitting Unit"))
    if ccal is None:
        ccal = Calendar(name="Aurora factory calendar", description="Aurora works Monday to Saturday; Sunday is the weekly off")
        ccal.weekly_offs = [CalendarWeeklyOff(weekday=6)]
        ccal.holidays = [CalendarHoliday(date=date(year, 3, 15), name="Aurora foundation day", type="CUSTOMER", customer_id=aur.id)]
        if tir is not None:
            ccal.holidays.append(CalendarHoliday(date=date(year, 4, 14), name="Tiruppur local festival", type="LOCATION", location_id=tir.id))
        db.add(ccal); db.flush(); done.append("calendar Aurora factory calendar")
    owner = db.scalar(select(User).where(User.account_type == "internal", User.status == "ACTIVE").order_by(User.created_at)) or db.scalar(select(User).where(User.account_type == "admin", User.status == "ACTIVE"))
    if owner is None:
        return done + ["no active internal or admin user to own the demo projects"]
    plan = [("Aurora ERP Rollout", aur, "ACTIVE", -60, 180, 5, ccal, ["ERP", "FINANCE"]), ("Aurora PLM Implementation", aur, "DRAFT", 30, 240, 10, ccal, ["PLM"]),
            ("Nordic ERP and MES", nor, "ON_HOLD", -120, 90, 3, cal, ["ERP", "MES"]), ("Nordic Finance Close", nor, "CLOSED", -300, -30, 0, cal, ["FINANCE"])]
    locs = {c.code: set(db.scalars(select(CustomerLocation.location_id).where(CustomerLocation.customer_id == c.id))) for c in (aur, nor)}
    existing = {p.name for p in db.scalars(select(Project))}
    for name, c, st, s_off, g_off, grace, pcal, pcodes in plan:
        if name in existing:
            continue
        p = Project(code=next_code(db, Project, "PRJ"), name=name, customer_id=c.id, manager_id=owner.id, status=st, start_date=date.today() + timedelta(days=s_off),
                    target_go_live=date.today() + timedelta(days=g_off), delay_grace_days=grace, calendar_id=pcal.id, created_by=owner.id)
        db.add(p); db.flush()
        for code in pcodes:
            if code in prods:
                p.products.append(ProjectProduct(project_id=p.id, product_id=prods[code].id))
        mine = sorted(locs[c.code])[:2]
        for lid in mine:
            db.add(ProjectLocation(project_id=p.id, location_id=lid))
        p.primary_location_id = mine[0] if mine else None
        db.add(ProjectWorkspace(project_id=p.id))
        if not owner.is_global and db.get(UserProjectAccess, (owner.id, p.id)) is None:
            db.add(UserProjectAccess(user_id=owner.id, project_id=p.id, access_level="full"))
        done.append(f"project {p.code} {name} ({st})")
    return done


def phase_trio(db: Session) -> list[str]:
    """Gaurav (admin), Nishant (project manager) and Vaibhav (team member), each with their own sign-in, and a team Nishant > Vaibhav.
    Development only; the password is DEMO_PASSWORD. Then: sign in as Gaurav, create a project on this team, assign a task to Nishant, and so on."""
    from app.config import get_settings
    from app.db.base import utcnow
    from app.models import HierarchyTeam, HierarchyTeamLevel, HierarchyTeamMember

    if get_settings().environment == "production":
        raise RuntimeError("Demo accounts are for development only and are never created in production.")
    pw = os.environ.get("DEMO_PASSWORD", "")
    if len(pw) < MIN_PASSWORD_LENGTH:
        return [f"no accounts (set DEMO_PASSWORD, {MIN_PASSWORD_LENGTH}+ characters)"]
    done: list[str] = []
    roles = {r.code: r for r in db.scalars(select(Role))}
    people = {}
    for email, name, acct, desig, role in (("gaurav@wfx.test", "Gaurav", "admin", None, "super_admin"), ("nishant@wfx.test", "Nishant", "internal", "PM", "project_manager"),
                                           ("vaibhav@wfx.test", "Vaibhav", "internal", "Team member", "team_member")):
        u = db.scalar(select(User).where(func.lower(User.email) == email))
        if u is None:
            u = User(email=email, full_name=name, password_hash=hash_password(pw), role_id=roles[role].id, account_type=acct, designation=desig, must_change_password=False, password_changed_at=utcnow())
            db.add(u); db.flush(); done.append(f"{acct} {email}")
        people[name] = u
    if db.scalar(select(HierarchyTeam.id).where(HierarchyTeam.name == "Trio team")) is None:
        t = HierarchyTeam(name="Trio team", description="Nishant manages, Vaibhav builds")
        db.add(t); db.flush()
        for pos, (lvl, who) in enumerate((("Manager", "Nishant"), ("Developer", "Vaibhav")), 1):
            lv = HierarchyTeamLevel(team_id=t.id, name=lvl, position=pos)
            db.add(lv); db.flush()
            db.add(HierarchyTeamMember(team_id=t.id, level_id=lv.id, user_id=people[who].id, position=1))
        done.append("team Trio team")
    return done


PHASES = {"phase1": phase1, "auth": phase_auth, "phase6": phase6, "phase7": phase7, "trio": phase_trio}


def main(argv: list[str]) -> None:
    names = argv or list(PHASES)
    with SessionLocal() as db:
        for n in names:
            print(n, "->", ", ".join(PHASES[n](db)) or "nothing new")
        db.commit()


if __name__ == "__main__":
    main(sys.argv[1:])
