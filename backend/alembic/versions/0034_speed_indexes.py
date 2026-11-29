"""speed: composite indexes for the screens people open most, and trigram search indexes on PostgreSQL

Revision ID: 0034
Revises: 0033
Create Date: 2026-12-14 09:00:00.000000

Only indexes: no data and no columns change. Rollback: `alembic downgrade 0033`.
"""
import sqlalchemy as sa
from alembic import op

revision = "0034"
down_revision = "0033"
branch_labels = None
depends_on = None

# (name, table, columns): each matches a query the app runs on every open of a plan, My Tasks, a dashboard or the bell
INDEXES = [
    ("ix_wi_project_status", "work_items", ["project_id", "status_category"]),
    ("ix_wi_project_phase_order", "work_items", ["project_id", "phase_id", "sort_order"]),
    ("ix_wi_project_finish", "work_items", ["project_id", "planned_finish"]),
    ("ix_wi_project_deleted", "work_items", ["project_id", "deleted_at", "archived_at"]),
    ("ix_wip_user_kind", "work_item_people", ["user_id", "kind"]),
    ("ix_notifications_user_created", "notifications", ["user_id", "created_at"]),
    ("ix_task_approvals_approver_status", "task_approvals", ["approver_user_id", "status"]),
    ("ix_register_project_status", "register_items", ["project_id", "status"]),
    ("ix_date_revisions_project_status", "date_revisions", ["project_id", "status"]),
    ("ix_outbound_emails_created", "outbound_emails", ["created_at"]),
    ("ix_attachments_project_created", "attachments", ["project_id", "created_at"]),
]
# PostgreSQL only: a trigram index makes "contains" searches (the search box, filters) use an index instead of reading every row
TRIGRAM = [("ix_trgm_work_items_title", "work_items", "title"), ("ix_trgm_projects_name", "projects", "name"), ("ix_trgm_users_full_name", "users", "full_name"), ("ix_trgm_customers_name", "customers", "name")]


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    for name, table, cols in INDEXES:
        if not insp.has_table(table):
            continue
        have = {i["name"] for i in insp.get_indexes(table)}
        if name not in have and all(c in {x["name"] for x in insp.get_columns(table)} for c in cols):
            op.create_index(name, table, cols)
    if bind.dialect.name == "postgresql":
        op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
        for name, table, col in TRIGRAM:
            op.execute(f"CREATE INDEX IF NOT EXISTS {name} ON {table} USING gin ({col} gin_trgm_ops)")


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        for name, _, _ in TRIGRAM:
            op.execute(f"DROP INDEX IF EXISTS {name}")
    insp = sa.inspect(bind)
    for name, table, _ in INDEXES:
        if insp.has_table(table) and name in {i["name"] for i in insp.get_indexes(table)}:
            op.drop_index(name, table_name=table)
