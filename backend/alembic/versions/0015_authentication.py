"""authentication: user status and security columns, sessions, refresh tokens, login history, reset tokens, MFA backup codes, settings

Revision ID: 0015
Revises: 0014
Create Date: 2026-11-26 18:00:00.000000

Additive. Existing users keep working: status is derived from is_active (ACTIVE or DEACTIVATED), nothing is removed.
Rollback: `alembic downgrade 0014` drops the new tables and columns (sessions and login history are lost, accounts are not).
"""
from alembic import op
import sqlalchemy as sa

revision = "0015"
down_revision = "0014"
branch_labels = None
depends_on = None


def _ts(name, nullable=True, default=False):
    return sa.Column(name, sa.DateTime(timezone=True), nullable=nullable)


def upgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("status", sa.String(length=12), nullable=False, server_default="ACTIVE"))
        b.add_column(_ts("last_login_at"))
        b.add_column(sa.Column("failed_login_count", sa.Integer(), nullable=False, server_default="0"))
        b.add_column(_ts("last_failed_at"))
        b.add_column(_ts("locked_until"))
        b.add_column(_ts("password_changed_at"))
        b.add_column(sa.Column("must_change_password", sa.Boolean(), nullable=False, server_default=sa.false()))
        b.add_column(sa.Column("mfa_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
        b.add_column(sa.Column("mfa_secret", sa.Text(), nullable=True))
        b.add_column(_ts("email_verified_at"))
    op.execute("UPDATE users SET status = 'DEACTIVATED' WHERE is_active = " + ("false" if op.get_bind().dialect.name == "postgresql" else "0"))
    op.execute("UPDATE users SET password_changed_at = created_at")
    # email is unique ignoring case, at the database level
    op.create_index("uq_users_email_lower", "users", [sa.text("lower(email)")], unique=True)

    op.create_table("auth_sessions", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False),
                    _ts("created_at", False), _ts("last_seen_at", False), _ts("expires_at", False),
                    sa.Column("idle_minutes", sa.Integer(), nullable=False, server_default="30"), sa.Column("remember", sa.Boolean(), nullable=False, server_default=sa.false()),
                    sa.Column("device", sa.String(100)), sa.Column("browser", sa.String(100)), sa.Column("os", sa.String(100)), sa.Column("ip", sa.String(64)), sa.Column("user_agent", sa.String(300)),
                    _ts("revoked_at"), sa.Column("revoked_reason", sa.String(30)),
                    sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"), sa.PrimaryKeyConstraint("id"))
    op.create_index("ix_auth_sessions_user_id", "auth_sessions", ["user_id"])
    op.create_table("refresh_tokens", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("session_id", sa.Uuid(), nullable=False),
                    sa.Column("token_hash", sa.String(64), nullable=False), _ts("created_at", False), _ts("used_at"),
                    sa.ForeignKeyConstraint(["session_id"], ["auth_sessions.id"], ondelete="CASCADE"), sa.PrimaryKeyConstraint("id"))
    op.create_index("ix_refresh_tokens_session_id", "refresh_tokens", ["session_id"])
    op.create_index("ix_refresh_tokens_token_hash", "refresh_tokens", ["token_hash"], unique=True)
    op.create_table("login_history", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid()),
                    sa.Column("email_attempted", sa.String(255), nullable=False), sa.Column("success", sa.Boolean(), nullable=False), sa.Column("failure_reason", sa.String(40)),
                    sa.Column("ip", sa.String(64)), sa.Column("user_agent", sa.String(300)), sa.Column("device", sa.String(100)), _ts("at", False),
                    sa.Column("new_device", sa.Boolean(), nullable=False, server_default=sa.false()), sa.Column("flag", sa.String(60)),
                    sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"), sa.PrimaryKeyConstraint("id"))
    for c in ("user_id", "email_attempted", "ip", "at"):
        op.create_index(f"ix_login_history_{c}", "login_history", [c])
    op.create_table("password_reset_tokens", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False),
                    sa.Column("token_hash", sa.String(64), nullable=False), _ts("created_at", False), _ts("expires_at", False), _ts("used_at"), sa.Column("created_by", sa.Uuid()),
                    sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"), sa.PrimaryKeyConstraint("id"))
    op.create_index("ix_password_reset_tokens_user_id", "password_reset_tokens", ["user_id"])
    op.create_index("ix_password_reset_tokens_token_hash", "password_reset_tokens", ["token_hash"], unique=True)
    op.create_table("mfa_backup_codes", sa.Column("id", sa.Uuid(), nullable=False), sa.Column("user_id", sa.Uuid(), nullable=False),
                    sa.Column("code_hash", sa.String(64), nullable=False), _ts("used_at"),
                    sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"), sa.PrimaryKeyConstraint("id"))
    op.create_index("ix_mfa_backup_codes_user_id", "mfa_backup_codes", ["user_id"])
    op.create_table("app_settings", sa.Column("key", sa.String(60), nullable=False), sa.Column("value", sa.String(255), nullable=False), sa.PrimaryKeyConstraint("key"))


def downgrade() -> None:
    op.drop_table("app_settings")
    op.drop_table("mfa_backup_codes")
    op.drop_table("password_reset_tokens")
    op.drop_table("login_history")
    op.drop_table("refresh_tokens")
    op.drop_table("auth_sessions")
    op.drop_index("uq_users_email_lower", table_name="users")
    with op.batch_alter_table("users") as b:
        for c in ("email_verified_at", "mfa_secret", "mfa_enabled", "must_change_password", "password_changed_at", "locked_until", "last_failed_at", "failed_login_count", "last_login_at", "status"):
            b.drop_column(c)
