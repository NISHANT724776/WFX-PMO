from fastapi import APIRouter, HTTPException, status

from app.api import support, support_import, effort, project_org, kpis, adhoc, views, drafts, project_versions, setup_approval, chat, project_log, setup_workbook, reports_portfolio, search, summary, approvals, automation, calendar_feed, register, my_tasks, task_details, prefs, calendars, hierarchy, masters, milestone_templates, notifications, access, access_users, auth, builder, dashboards, flex_values, governance, imports, insights, lifecycle, master_import, pending, plan, platform, project_data, project_workbook, projects, records, uat, users, workspace
from app.api.crud import build_crud
from app.core.deps import internal_only, project_gate
from fastapi import Depends
from app.models import Customer, Department, Location, Product, StatusConfig
from app.schemas.master import (
    CustomerCreate,
    DepartmentCreate,
    LocationCreate,
    ProductCreate,
    StatusConfigCreate,
)

api = APIRouter(prefix="/api/v1")
api.include_router(auth.router, prefix="/auth", tags=["auth"])
api.include_router(users.router, prefix="/users", tags=["users"])
api.include_router(prefs.router, prefix="/prefs", tags=["preferences"])
api.include_router(kpis.router, prefix="/kpis", tags=["kpis"])
api.include_router(project_org.project_router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["project-org"])
api.include_router(adhoc.router, prefix="/my/adhoc", tags=["my tasks"])
api.include_router(my_tasks.router, prefix="/my", tags=["my tasks"])
api.include_router(support.router, prefix="/support", tags=["support"])
api.include_router(support_import.router, prefix="/support", tags=["support"])
api.include_router(calendar_feed.router, prefix="/calendar-feed", tags=["calendar feed"])
api.include_router(calendar_feed.public, prefix="/public", tags=["public"])
api.include_router(reports_portfolio.router, prefix="/reports", tags=["reports"])
api.include_router(search.router, prefix="/search", tags=["search"])
api.include_router(chat.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["chat"])
api.include_router(chat.admin_router, prefix="/chats", tags=["chat-admin"])
api.include_router(project_log.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["log"])
api.include_router(summary.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["summary"])
api.include_router(register.router, prefix="/projects", dependencies=[Depends(project_gate), Depends(internal_only)], tags=["register"])
api.include_router(approvals.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["approvals"])
api.include_router(automation.router, prefix="/projects", dependencies=[Depends(project_gate), Depends(internal_only)], tags=["automation"])
api.include_router(effort.router, prefix="/projects", dependencies=[Depends(project_gate), Depends(internal_only)], tags=["effort"])
api.include_router(effort.my_router, prefix="/my", dependencies=[Depends(internal_only)], tags=["effort"])
api.include_router(effort.admin_router, prefix="/settings", tags=["effort"])
api.include_router(effort.portfolio_router, prefix="/insights", dependencies=[Depends(internal_only)], tags=["effort"])
api.include_router(effort.report_router, prefix="/reports", dependencies=[Depends(internal_only)], tags=["effort"])
api.include_router(approvals.mine, prefix="/my", tags=["approvals"])
api.include_router(access.router, prefix="/access", tags=["access"])
api.include_router(calendars.router, prefix="/calendars", tags=["calendars"])
api.include_router(hierarchy.router, prefix="/hierarchy", tags=["hierarchy"])
api.include_router(notifications.router, prefix="/notifications", tags=["notifications"])
api.include_router(milestone_templates.router, prefix="/milestone-templates", tags=["master-data"])
api.include_router(masters.countries_router, prefix="/countries", tags=["master-data"])
api.include_router(masters.customers_router, prefix="/customers", tags=["master-data"])
api.include_router(masters.products_router, prefix="/products", tags=["master-data"])
api.include_router(masters.locations_router, prefix="/locations", tags=["master-data"])
api.include_router(access_users.router, prefix="/access", tags=["access"])
api.include_router(projects.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["projects"])
api.include_router(dashboards.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["dashboards"])
api.include_router(uat.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["uat"])
api.include_router(builder.router, tags=["dashboard-builder"])
api.include_router(plan.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["plan"])
api.include_router(task_details.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["task details"])
api.include_router(pending.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["pending"])
api.include_router(records.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["records"])
api.include_router(project_data.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["project-data"])
api.include_router(lifecycle.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["lifecycle"])
api.include_router(setup_approval.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["setup"])
api.include_router(project_versions.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["versions"])
api.include_router(workspace.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["workspace"])
api.include_router(flex_values.router, prefix="/custom-field-values", tags=["custom-fields"])
api.include_router(imports.router, prefix="/imports", tags=["excel-intelligence"])
api.include_router(master_import.router, prefix="/master-import", tags=["master-import"])
api.include_router(setup_workbook.router, prefix="/setup-workbook", tags=["setup-workbook"])
api.include_router(drafts.router, prefix="/drafts", tags=["drafts"])
api.include_router(project_workbook.router, prefix="/project-workbook", tags=["project-workbook"])
api.include_router(governance.router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["governance"])
api.include_router(hierarchy.project_router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["hierarchy"])
api.include_router(notifications.project_router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["notifications"])
api.include_router(milestone_templates.project_router, prefix="/projects", dependencies=[Depends(project_gate)], tags=["milestone-templates"])
api.include_router(governance.customers_router, prefix="/customers", tags=["governance"])
api.include_router(insights.router, prefix="/insights", tags=["insights"])
api.include_router(imports.templates_router, prefix="/import-templates", tags=["excel-intelligence"])
api.include_router(platform.audit_router, prefix="/audit-logs", tags=["audit"])
api.include_router(platform.custom_fields_router, prefix="/custom-fields", tags=["custom-fields"])

_master = dict(read_perm="master:read", write_perm="master:write")


def _customer_rule(obj) -> None:
    """Every customer save needs a primary contact email (older customers are flagged until someone fills it)."""
    obj.contact_email = (obj.contact_email or "").strip().lower() or None  # optional now


RULES = {"customers": _customer_rule}
for path, model, schema, entity, search in [
    ("departments", Department, DepartmentCreate, "department", ["code", "name"]),
    ("status-configs", StatusConfig, StatusConfigCreate, "status_config", ["code", "label", "entity_type"]),
]:
    api.include_router(
        build_crud(model, schema, entity=entity, search_fields=search, rule=RULES.get(path), super_admin_writes=path == "status-configs", **_master),
        prefix=f"/{path}",
        tags=["master-data"],
    )
