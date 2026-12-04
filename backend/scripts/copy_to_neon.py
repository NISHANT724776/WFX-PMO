"""Copy everything from the local SQLite database (dev.db) into the hosted database (Neon), once.

    $env:TARGET_DATABASE_URL = "<the Neon connection string>"     # PowerShell; never put it in a file in the project
    .venv\\Scripts\\python scripts\\copy_to_neon.py --dry-run           # checks only, writes nothing
    .venv\\Scripts\\python scripts\\copy_to_neon.py                     # empties the target, then copies

What it does
- Both databases must be on the same migration (alembic_version), so the tables match column for column.
- The target is EMPTIED first (every app table), then every row is copied in an order that keeps links valid.
- Sign-in sessions, refresh tokens and reset links are not copied: they belong to this machine's secret key.
- Two-step sign-in is switched off for the copied users (the secrets are locked with this machine's key); people who
  need it set it up again on the live site. Passwords are copied as they are, so everyone keeps their password.
- Uploaded files are not in the database and are not copied.
- Rows whose links point at something missing are reported: an optional link is cleared, a required one skips the row.
The target address is never printed in full.
"""
import argparse
import os
import sys
import warnings
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import String, create_engine, delete, func, select, text  # noqa: E402

from app.db.base import Base  # noqa: E402
import app.models  # noqa: E402,F401  (registers every table)

SKIP = {"auth_sessions", "refresh_tokens", "password_reset_tokens"}
CHUNK = 500


def norm(url: str) -> str:
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def where(url: str) -> str:
    u = urlparse(url)
    return f"{u.scheme.split('+')[0]}://{u.hostname or ''}{u.path if u.scheme.startswith('sqlite') else ''}"


def version(conn) -> str | None:
    try:
        return conn.execute(text("select version_num from alembic_version")).scalar()
    except Exception:  # noqa: BLE001
        return None


def tables():
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        return [t for t in Base.metadata.sorted_tables if t.name not in SKIP]


def order_self(rows: list[dict], col: str, pk: str) -> list[dict]:
    """Parents before children for a table that points at itself; a loop or a missing parent clears the link."""
    ids = {r[pk] for r in rows}
    done: set = set()
    out: list[dict] = []
    pending = rows
    while pending:
        nxt = [r for r in pending if r[col] is not None and r[col] in ids and r[col] not in done]
        ready = [r for r in pending if not (r[col] is not None and r[col] in ids and r[col] not in done)]
        if not ready:  # a loop: break it
            for r in nxt:
                r[col] = None
            ready, nxt = nxt, []
        for r in ready:
            if r[col] is not None and r[col] not in ids:
                r[col] = None
            out.append(r)
            done.add(r[pk])
        pending = nxt
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", default=str(Path(__file__).resolve().parents[1] / "dev.db"), help="the SQLite file to copy from")
    ap.add_argument("--dry-run", action="store_true", help="check everything and report, write nothing")
    ap.add_argument("--yes", action="store_true", help="do not ask before emptying the target")
    a = ap.parse_args()

    target_url = os.environ.get("TARGET_DATABASE_URL", "").strip().strip('"').strip("'")
    if not target_url:
        print("Set TARGET_DATABASE_URL to the Neon connection string first (see the top of this file).")
        return 2
    src_path = Path(a.source)
    if not src_path.exists():
        print(f"No source database at {src_path}")
        return 2
    src = create_engine(f"sqlite:///{src_path.as_posix()}")
    dst = create_engine(norm(target_url), pool_pre_ping=True)
    pg = dst.dialect.name == "postgresql"
    print(f"From: {src_path}\nTo:   {where(norm(target_url))}")

    with src.connect() as s, dst.connect() as d:
        sv, dv = version(s), version(d)
        print(f"Migration: source {sv}, target {dv}")
        if sv is None or sv != dv:
            print("The two databases are not on the same migration. Start the live backend once (it brings Neon up to date) "
                  "and run the local backend once, so both are on the newest version, then try again.")
            return 1

        # 1. read and check everything
        tabs = tables()
        data: dict[str, list[dict]] = {}
        seen: dict[tuple[str, str], set] = defaultdict(set)  # (table, column) -> values present after the copy
        problems: list[str] = []
        cleared = skipped = 0
        for t in tabs:
            rows = [dict(r._mapping) for r in s.execute(select(t))]
            pk = [c.name for c in t.primary_key.columns]
            selfref = [fk for fk in t.foreign_keys if fk.column.table is t]
            keep = []
            for r in rows:
                ok = True
                for fk in t.foreign_keys:
                    if fk.column.table is t:
                        continue
                    v = r.get(fk.parent.name)
                    if v is None or v in seen[(fk.column.table.name, fk.column.name)]:
                        continue
                    if fk.parent.nullable:
                        r[fk.parent.name] = None
                        cleared += 1
                    else:
                        ok = False
                        break
                if not ok:
                    skipped += 1
                    continue
                for c in t.columns:
                    v = r.get(c.name)
                    if isinstance(v, str):
                        if "\x00" in v:
                            r[c.name] = v = v.replace("\x00", "")
                        if isinstance(c.type, String) and c.type.length and len(v) > c.type.length:
                            problems.append(f"{t.name}.{c.name}: a value is {len(v)} characters, the limit is {c.type.length}")
                keep.append(r)
            if selfref and len(pk) == 1:
                for fk in selfref:
                    keep = order_self(keep, fk.parent.name, pk[0])
            if t.name == "users":
                for r in keep:
                    if "mfa_enabled" in r:
                        r["mfa_enabled"] = False
                    if "mfa_secret" in r:
                        r["mfa_secret"] = None
            if t.name == "mfa_backup_codes":
                keep = []
            data[t.name] = keep
            for c in t.columns:
                if c.primary_key or c.unique or any(fk.column is c for tt in tabs for fk in tt.foreign_keys):
                    seen[(t.name, c.name)].update(r[c.name] for r in keep if r.get(c.name) is not None)

        total = sum(len(v) for v in data.values())
        print(f"Rows to copy: {total} in {sum(1 for v in data.values() if v)} tables (of {len(tabs)})")
        if cleared or skipped:
            print(f"Broken links: {cleared} optional link(s) will be cleared, {skipped} row(s) skipped (a required link points at nothing)")
        if problems:
            print("These values do not fit the hosted database; shorten them in the app first:")
            for p in sorted(set(problems))[:40]:
                print("  -", p)
            return 1
        existing = sum(d.execute(select(func.count()).select_from(t)).scalar() or 0 for t in tabs)
        print(f"The target holds {existing} row(s) now; they will be removed.")
        if a.dry_run:
            print("Dry run: nothing was written.")
            return 0
        if not a.yes and input("Type COPY to empty the target and copy: ").strip() != "COPY":
            print("Stopped. Nothing was written.")
            return 1

    # 2. empty the target and copy, in one transaction
    with dst.begin() as d:
        if pg:
            d.execute(text("TRUNCATE " + ", ".join(f'"{t.name}"' for t in tabs + [x for x in Base.metadata.sorted_tables if x.name in SKIP]) + " RESTART IDENTITY CASCADE"))
        else:
            for t in reversed(Base.metadata.sorted_tables):
                d.execute(delete(t))
        for t in tabs:
            rows = data[t.name]
            for i in range(0, len(rows), CHUNK):
                d.execute(t.insert(), rows[i:i + CHUNK])
            if rows:
                print(f"  {t.name}: {len(rows)}")
        if pg:  # counters behind number keys carry on after the copied rows
            for t in tabs:
                for c in t.primary_key.columns:
                    if c.autoincrement is True or (c.autoincrement == "auto" and c.type.python_type is int and len(t.primary_key.columns) == 1):
                        d.execute(text(f"SELECT setval(pg_get_serial_sequence('\"{t.name}\"', '{c.name}'), COALESCE((SELECT MAX(\"{c.name}\") FROM \"{t.name}\"), 0) + 1, false)"))
    print(f"Done: {total} rows copied. Sign in on the live site with the same e-mail and password as on this computer.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
