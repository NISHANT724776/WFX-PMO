# Moving from SQLite to PostgreSQL

SQLite is fine for one person developing. With several people editing at once it locks and slows down, so production should run on PostgreSQL.
The app is already built for it (`DATABASE_URL`, the psycopg driver, `docker-compose.yml`, `render.yaml`).

## One-time move

1. **Back up first.** Copy `backend/dev.db` somewhere safe.
2. **Create an empty PostgreSQL database** (docker compose `db`, Neon, Render, or your own server).
3. **Build the empty tables** on it. This also adds the speed indexes and, on PostgreSQL only, the trigram search indexes (migration 0034):

   ```powershell
   cd backend
   $env:DATABASE_URL = "postgresql://USER:PASSWORD@HOST/DBNAME"
   .venv\Scripts\python.exe -m alembic upgrade head
   ```
4. **Copy the data** (the source is only read):

   ```powershell
   .venv\Scripts\python.exe -m scripts.sqlite_to_postgres --source sqlite:///./dev.db --target "postgresql://USER:PASSWORD@HOST/DBNAME" --truncate
   ```
   `--truncate` is needed because the tables made by step 3 already hold the migrations' built-in rows; it empties each target table first, so use it only on a database made for this move. It copies parents before children, prints each table, and ends with `OK: N rows in M tables match.`. Run it again with `--truncate` to start over, or `--check-only` to compare counts.
5. **Point the app at it**: set `DATABASE_URL` in `backend/.env` and restart. The app now applies new migrations by itself at start.
6. **Uploaded files** are not in the database: copy the `backend/uploads` folder to the new server (or point the storage setting at shared storage).

## What was tested, and what was not

Tested for real on **PostgreSQL 16.4** (Windows, official build) in a throw-away server:

- All migrations (0001 to the latest) run on an empty database and give the same tables as the models; the `pg_trgm` extension and the trigram search indexes are created.
- The copy tool copies a real dev database (11,351 rows in 93 tables) and the row counts match. The same questions (every project summary, the portfolio report, search, users, tasks, detail grids) give identical answers on SQLite and on PostgreSQL.
- The whole automated test suite was run on PostgreSQL (set `WFX_TEST_DATABASE_URL` to a PostgreSQL URL): it found two real problems, both fixed:
  1. **Time zones.** PostgreSQL returns times in the connection's own time zone; the app treats every stored time as UTC. On a server set to local time every time was shifted by its offset (idle timeouts and import times failed). Every connection now sets `timezone=UTC`.
  2. **The copy tool refused to start** on a database built by the migrations (they add built-in roles, statuses and the default calendar). It now says so and needs `--truncate` for the first copy.
  After the fixes the PostgreSQL run of the affected tests passes, and the tests for the newest features (project log, chat, access repair, setup workbook, speed) pass on PostgreSQL.
- A search for a rare word on 39,000 tasks takes 0.07 ms with the trigram index and 16 ms without it.

Not tested: a hosted PostgreSQL (Neon, Render) with its own limits, and several app servers running at once. Do steps 2 to 4 on a throw-away database first and check the final `OK` line before you switch.
- The pool is sized for PostgreSQL automatically (10 connections, 20 extra under load, recycled every 30 minutes).

## What is faster already, on any database

- Composite indexes for the plan, My Tasks, the bell, approvals, the register and attachments (migration 0034).
- The project summary and the portfolio report are cached for up to 60 seconds, and cleared the moment anyone saves anything.
- JSON answers are compressed on the wire; the Files list loads in pages of 60.
