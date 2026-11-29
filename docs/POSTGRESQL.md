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
   .venv\Scripts\python.exe -m scripts.sqlite_to_postgres --source sqlite:///./dev.db --target "postgresql://USER:PASSWORD@HOST/DBNAME"
   ```
   It copies parents before children, prints each table, and ends with `OK: N rows in M tables match.`. Run it again with `--truncate` to start over, or `--check-only` to compare counts.
5. **Point the app at it**: set `DATABASE_URL` in `backend/.env` and restart. The app now applies new migrations by itself at start.
6. **Uploaded files** are not in the database: copy the `backend/uploads` folder to the new server (or point the storage setting at shared storage).

## What was tested, and what was not

- The copy tool is tested SQLite to SQLite (every table, row counts, re-run with `--truncate`).
- The migrations and the copy have **not** been run against a real PostgreSQL server from this machine (none is installed). Do steps 2 to 4 on a throw-away database first and check the final `OK` line before you switch.
- The pool is sized for PostgreSQL automatically (10 connections, 20 extra under load, recycled every 30 minutes).

## What is faster already, on any database

- Composite indexes for the plan, My Tasks, the bell, approvals, the register and attachments (migration 0034).
- The project summary and the portfolio report are cached for up to 60 seconds, and cleared the moment anyone saves anything.
- JSON answers are compressed on the wire; the Files list loads in pages of 60.
