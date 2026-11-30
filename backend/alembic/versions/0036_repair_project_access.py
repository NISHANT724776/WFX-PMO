"""repair: people already on a project's team or given its tasks can open the project

Revision ID: 0036
Revises: 0035
Create Date: 2026-12-15 12:00:00.000000

Until now a person added to a hierarchy team AFTER a project was linked to it, or handed a task, was listed on the project (and could be assigned) but had no access,
so the project never appeared for them. This gives full access to every such person (staff and partners; admins, global roles and customer accounts need none).
No columns change. Rollback does nothing: access that was rightly given stays.
"""
import sqlalchemy as sa
from alembic import op

revision = "0036"
down_revision = "0035"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    need = {"users", "roles", "projects", "user_project_access", "hierarchy_team_members", "project_escalations", "work_items", "work_item_people"}
    if not need <= set(insp.get_table_names()):
        return
    q = sa.text("""
        SELECT DISTINCT cand.user_id, cand.project_id FROM (
            SELECT htm.user_id AS user_id, p.id AS project_id FROM projects p JOIN hierarchy_team_members htm ON htm.team_id = p.team_id
            UNION SELECT pe.user_id, pe.project_id FROM project_escalations pe
            UNION SELECT p.manager_id, p.id FROM projects p WHERE p.manager_id IS NOT NULL
            UNION SELECT wip.user_id, w.project_id FROM work_item_people wip JOIN work_items w ON w.id = wip.work_item_id
        ) cand
        JOIN users u ON u.id = cand.user_id
        JOIN roles r ON r.id = u.role_id
        WHERE u.status = 'ACTIVE' AND u.account_type NOT IN ('admin', 'customer') AND r.is_global_scope = :no
          AND NOT EXISTS (SELECT 1 FROM user_project_access a WHERE a.user_id = cand.user_id AND a.project_id = cand.project_id)
          AND NOT EXISTS (SELECT 1 FROM user_customer_access c JOIN projects pp ON pp.customer_id = c.customer_id WHERE c.user_id = cand.user_id AND pp.id = cand.project_id)
    """)
    try:
        rows = bind.execute(q, {"no": False}).all()
    except Exception:  # noqa: BLE001  (a table the repair relies on is missing on this database: nothing to repair)
        return
    for uid, pid in rows:
        bind.execute(sa.text("INSERT INTO user_project_access (user_id, project_id, access_level) VALUES (:u, :p, 'full')"), {"u": uid, "p": pid})


def downgrade() -> None:
    pass
