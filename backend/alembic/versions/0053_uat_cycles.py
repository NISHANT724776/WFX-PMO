"""UAT to standard: test cycles with entry and exit criteria and sign-off, and a history of every test run

Revision ID: 0053
Revises: 0052
Create Date: 2026-12-03 15:00:00.000000
"""
import sqlalchemy as sa
from alembic import op

revision = "0053"
down_revision = "0052"
branch_labels = None
depends_on = None


def upgrade() -> None:
    have = set(sa.inspect(op.get_bind()).get_table_names())
    if "uat_cycles" not in have:
        op.create_table(
            "uat_cycles",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("name", sa.String(60), nullable=False),
            sa.Column("status", sa.String(10), nullable=False, server_default="planned"),
            sa.Column("start_date", sa.Date()), sa.Column("end_date", sa.Date()),
            sa.Column("entry_criteria", sa.Text()), sa.Column("exit_criteria", sa.Text()),
            sa.Column("target_pass_rate", sa.Integer(), nullable=False, server_default="95"),
            sa.Column("signoff_by", sa.String(150)), sa.Column("signoff_date", sa.Date()), sa.Column("signoff_note", sa.Text()),
            sa.Column("snapshot", sa.JSON()), sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("project_id", "name", name="uq_uat_cycle_name"),
        )
    if "uat_runs" not in have:
        op.create_table(
            "uat_runs",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("project_id", sa.Uuid(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("scenario_id", sa.Uuid(), sa.ForeignKey("uat_scenarios.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("cycle", sa.String(60)), sa.Column("tester", sa.String(150)), sa.Column("executed_date", sa.Date()),
            sa.Column("result", sa.String(15), nullable=False), sa.Column("actual_result", sa.Text()), sa.Column("defect_id", sa.Uuid()),
            sa.Column("recorded_by", sa.String(200)), sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        )


def downgrade() -> None:
    op.drop_table("uat_runs")
    op.drop_table("uat_cycles")
