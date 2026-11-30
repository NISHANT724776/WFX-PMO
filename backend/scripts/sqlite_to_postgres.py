"""Copy every row from one database into another with the same schema: the SQLite dev database -> PostgreSQL.

    1. Create the empty schema on PostgreSQL:   DATABASE_URL=postgresql://...  alembic upgrade head
    2. Copy the data:                           python -m scripts.sqlite_to_postgres --source sqlite:///./dev.db --target postgresql://user:pw@host/db --truncate
    3. Compare the row counts:                  add --check-only to any run (it copies nothing and exits 1 when a table differs)

A target made by `alembic upgrade head` is not empty (the migrations add built-in roles, statuses, the default calendar), so the first copy needs --truncate, which empties each
target table before copying. Without it the tool refuses when the target holds rows. Source rows are only read. Tables are copied parents first; a table that points at itself
(tasks and their sub-tasks) is copied level by level so every parent exists before its children.
"""
import argparse
import sys
from collections import defaultdict

from sqlalchemy import create_engine, delete, func, inspect, insert, select

import app.models  # noqa: F401  (registers every table)
from app.db.base import Base

CHUNK = 500


def _url(u: str) -> str:
    for prefix in ("postgres://", "postgresql://"):
        if u.startswith(prefix):
            return "postgresql+psycopg://" + u[len(prefix):]
    return u


def _order_self_referencing(table, rows: list[dict]) -> list[dict]:
    """Parents before children for a table whose foreign key points at its own primary key."""
    selfcols = [c.name for c in table.columns for fk in c.foreign_keys if fk.column.table is table]
    if not selfcols or not rows:
        return rows
    pk = [c.name for c in table.primary_key.columns][0]
    ids = {r[pk] for r in rows}
    out, placed = [], set()
    pending = list(rows)
    while pending:
        nxt = []
        for r in pending:
            if all(r[c] is None or r[c] not in ids or r[c] in placed for c in selfcols):
                out.append(r)
                placed.add(r[pk])
            else:
                nxt.append(r)
        if len(nxt) == len(pending):  # a loop: write what is left as it is
            out.extend(nxt)
            break
        pending = nxt
    return out


def counts(engine) -> dict[str, int]:
    have = set(inspect(engine).get_table_names())
    out = {}
    with engine.connect() as c:
        for t in Base.metadata.sorted_tables:
            if t.name in have:
                out[t.name] = c.scalar(select(func.count()).select_from(t)) or 0
    return out


def copy_database(source: str, target: str, truncate: bool = False, only: list[str] | None = None, log=print) -> dict[str, int]:
    src, dst = create_engine(_url(source)), create_engine(_url(target))
    s_have, d_have = set(inspect(src).get_table_names()), set(inspect(dst).get_table_names())
    tables = [t for t in Base.metadata.sorted_tables if t.name in s_have and (not only or t.name in only)]
    missing = [t.name for t in tables if t.name not in d_have]
    if missing:
        raise SystemExit("The target has no table(s): " + ", ".join(missing) + ". Run `alembic upgrade head` against it first.")
    if not truncate:
        have_rows = {t.name: n for t in tables if (n := counts(dst).get(t.name, 0))}
        if have_rows:
            shown = ", ".join(f"{k} ({v})" for k, v in list(have_rows.items())[:8])
            raise SystemExit("The target already holds rows: " + shown + ". A database made with `alembic upgrade head` is not empty (the migrations add the built-in roles, statuses and the default calendar). "
                             "Run again with --truncate to replace everything in the target with the source's rows. Never do that on a database that holds data you want to keep.")
    copied: dict[str, int] = {}
    with dst.begin() as out:
        if truncate:
            for t in reversed(tables):
                out.execute(delete(t))
        for t in tables:
            with src.connect() as c:
                rows = [dict(r._mapping) for r in c.execute(select(t))]
            rows = _order_self_referencing(t, rows)
            for i in range(0, len(rows), CHUNK):
                out.execute(insert(t), rows[i:i + CHUNK])
            copied[t.name] = len(rows)
            log(f"{t.name}: {len(rows)} rows")
    return copied


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", required=True)
    ap.add_argument("--target", required=True)
    ap.add_argument("--truncate", action="store_true", help="empty each target table before copying")
    ap.add_argument("--check-only", action="store_true", help="only compare row counts")
    a = ap.parse_args(argv)
    if not a.check_only:
        copy_database(a.source, a.target, a.truncate)
    s, d = counts(create_engine(_url(a.source))), counts(create_engine(_url(a.target)))
    diff = {t: (n, d.get(t)) for t, n in s.items() if d.get(t) != n and t != "alembic_version"}
    if diff:
        print("Row counts differ (source, target):")
        for t, v in diff.items():
            print(f"  {t}: {v}")
        return 1
    print(f"OK: {sum(s.values())} rows in {len(s)} tables match.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
