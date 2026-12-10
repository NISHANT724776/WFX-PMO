import uuid
from collections.abc import Iterator

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core import sessions
from app.core.security import decode_access
from app.db.session import SessionLocal
from app.models import AppSetting, AuthSession, User, UserProjectAccess

_bearer = HTTPBearer(auto_error=False)


def get_db() -> Iterator[Session]:
    with SessionLocal() as db:
        yield db


def current_user(
    request: Request, creds: HTTPAuthorizationCredentials | None = Depends(_bearer), db: Session = Depends(get_db)
) -> User:
    """Who is calling. The access token is the httpOnly cookie, or a Bearer header for API clients (an explicit header wins).
    The session behind it is checked on every request: revoked, absolute limit, idle limit; the account must be ACTIVE.
    Cookie-authenticated writes also need a valid CSRF token. Phase hook: the permission engine builds on this (require(), project_gate)."""
    via_cookie = False
    token = creds.credentials if creds else None
    if not token:
        token = request.cookies.get(sessions.AT_COOKIE)
        via_cookie = token is not None
    if not token:
        raise sessions.unauthorized("missing")
    claims, state = decode_access(token)
    if claims is None:
        raise sessions.unauthorized("expired" if state == "expired" else "invalid")
    try:
        user = db.get(User, uuid.UUID(claims["sub"]))
        sid = uuid.UUID(claims["sid"]) if claims.get("sid") else None
    except (ValueError, KeyError):
        raise sessions.unauthorized("invalid")
    sess = db.get(AuthSession, sid) if sid else None
    if user is None or sess is None or sess.user_id != user.id:
        raise sessions.unauthorized("invalid")
    if user.status != "ACTIVE":  # suspended or deactivated: the very next request fails, whatever the token says
        sessions.revoke(db, sess, "suspended"); db.commit()
        raise sessions.unauthorized("inactive")
    sessions.check(db, sess)
    if via_cookie and request.method not in sessions.SAFE_METHODS:
        sessions.verify_csrf(request, sess.id)
    if not request.headers.get("x-background"):  # polling calls must not keep an idle session alive
        sessions.touch(db, sess)
    request.state.auth_session = sess
    if user.must_change_password and "/auth/" not in request.url.path:  # first sign-in of an admin-created account: change the password before anything else
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You must choose a new password before continuing.", headers={"X-Auth-Code": "password_change_required"})
    _enforce_admin_mfa(request, db, user)
    return user


def _enforce_admin_mfa(request: Request, db: Session, user: User) -> None:
    """When "MFA required for Admins" is on, an Admin without MFA can only reach the auth and MFA endpoints until they enrol."""
    if not user.is_admin or user.mfa_enabled or "/auth/" in request.url.path:
        return
    row = db.get(AppSetting, "mfa_required_for_admin")
    if row is not None and row.value == "true":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Multi-factor authentication is required for Admin accounts. Set it up under Settings > Security.", headers={"X-Auth-Code": "mfa_enrollment_required"})


def require_active(user: User = Depends(current_user)) -> User:
    """Explicit marker for routes that must never serve a non-ACTIVE account (current_user already enforces it)."""
    return user


def internal_only(user: User = Depends(current_user)) -> User:
    """Customers never see the internal workspace (registers, rules, files); everyone else passes."""
    if user.account_type == "customer":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This part of the project is internal")
    return user


def require_account_type(*types: str):
    """403 unless the signed-in account is one of the given types ("admin", "internal", "customer", "partner")."""
    def dep(user: User = Depends(current_user)) -> User:
        if user.account_type not in types:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "This area is not available for your account type")
        return user
    return dep


def _project_ctx(request: Request, db: Session, user: User):
    """(project_id, customer_id) of the project this request is about, looked up only when the person has scoped rules."""
    from app.core.access import customer_of, has_scoped_rules
    if user.is_admin or not has_scoped_rules(user):
        return None, None
    pid = request.path_params.get("project_id")
    try:
        pid = uuid.UUID(pid) if isinstance(pid, str) else pid
    except ValueError:
        return None, None
    return pid, customer_of(db, pid)


def require(*perms: str):
    """Backend permission gate. The frontend hiding buttons is never the control. Project or customer rules apply on project routes."""

    def dep(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)) -> User:
        from app.core.access import effective_cells
        pid, cid = _project_ctx(request, db, user)
        held = effective_cells(user, pid, cid) if pid else user.permission_codes
        missing = [p for p in perms if p not in held]
        if missing:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Missing permission: {', '.join(missing)}")
        return user

    return dep


def accessible_project_ids(db: Session, user: User) -> set[uuid.UUID] | None:
    """None = all projects (global-scope role); otherwise the explicit grant set."""
    if user.is_global:
        return None
    grants = {r[0] for r in db.query(UserProjectAccess.project_id).filter(UserProjectAccess.user_id == user.id).all()}
    if user.account_type != "customer":
        from app.models import Project, UserCustomerAccess
        cids = [r[0] for r in db.query(UserCustomerAccess.customer_id).filter(UserCustomerAccess.user_id == user.id).all()]
        if cids:
            grants |= {r[0] for r in db.query(Project.id).filter(Project.customer_id.in_(cids)).all()}
    if user.account_type == "customer":
        # a customer user never sees another customer's project, whatever was granted
        if user.customer_id is None:
            return set()
        from app.models import Project
        own = {r[0] for r in db.query(Project.id).filter(Project.customer_id == user.customer_id).all()}
        return own if user.is_customer_admin else grants & own
    return grants


def ensure_project_access(db: Session, user: User, project_id: uuid.UUID) -> None:
    allowed = accessible_project_ids(db, user)
    if allowed is not None and project_id not in allowed:
        # 404, not 403: do not reveal that the project exists.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")


# ----------------------------------------------------------------------------------- module gate for project routes
# first path segment after /projects/{id}/ -> module. Records use their kind.
SEGMENT_MODULE = {
    "work-items": "plan", "plan-export": "plan", "phases": "plan", "dependencies": "plan", "dependency-suggestions": "plan", "revisions": "plan", "stage": "projects", "grace": "plan",
    "products": "projects", "sites": "projects", "detailed": "dashboards",
    "pending-items": "pending", "pending-summary": "pending",
    "uat": "uat", "deliverables": "reports", "approval-gates": "trackers", "gap-specifications": "trackers", "tracker-events": "trackers",
    "links": "delivery", "link-suggestions": "delivery",
    "dashboards": "dashboards", "dashboard-exports": "dashboards", "dashboard-pref": "dashboards", "exports": "dashboards", "view-export": "dashboards", "widgets": "dashboards",
    "raci": "raci", "apply-milestone-template": "plan", "team": "plan", "escalations": "plan", "hierarchy": "raci", "escalation": "raci", "comments": "comments", "attachments": "comments",
}
KIND_MODULE = {
    "delivery-items": "delivery", "requirements": "delivery", "helpdesk-items": "delivery", "discussions": "delivery", "scope-decisions": "delivery", "action-items": "delivery",
    "gap-specifications": "trackers", "approval-gates": "trackers", "coverage-activities": "plan", "week-plan-items": "plan",
    "uat-scenarios": "uat", "uat-defects": "uat", "integration-items": "reports", "report-items": "reports",
}
READ_ONLY_POSTS = {"widgets"}  # POSTs that only read


def route_module_action(method: str, path: str) -> tuple[str | None, str | None]:
    """(module, action) a project-scoped request needs, or (None, None) when the route is not module-gated."""
    parts = [p for p in path.split("/") if p]
    try:
        rest = parts[parts.index("projects") + 2:]
    except (ValueError, IndexError):
        return None, None
    if not rest:
        return None, None  # /projects/{id} itself: guarded by projects:read / projects:write
    seg = rest[0]
    if method == "PUT" and seg == "plan-columns":
        return "plan_columns", "configure"  # the plan's task-level columns
    if method == "PUT" and seg == "work-items" and len(rest) == 3 and rest[2] == "details":
        return "detail_columns", "configure"  # the columns of a task's detail grid
    if (seg == "work-items" and len(rest) == 3 and rest[2] == "time") or seg == "time":
        return None, None  # logging time: the people on the task may, without plan.edit (the route checks who)
    if method != "GET" and seg == "work-items" and len(rest) >= 4 and rest[2] == "details" and rest[3] == "rows":
        return "plan_details", "edit"  # the lines of a task's detailed view
    module = KIND_MODULE.get(rest[1]) if seg == "records" and len(rest) > 1 else SEGMENT_MODULE.get(seg)
    if module is None:
        return None, None
    last = rest[-1]
    if method == "GET":
        action = "export" if seg in ("exports", "dashboard-exports", "view-export") else "view"
    elif seg in READ_ONLY_POSTS:
        action = "view"
    elif last == "decision":
        action = "approve"
    elif seg in ("raci", "hierarchy", "escalation"):
        action = "assign" if method in ("PUT", "POST") else "edit"
    elif method == "POST" and (len(rest) <= 2 or last in ("bulk", "revisions")):
        action = "create" if last != "revisions" else "edit"
    elif method == "DELETE":
        action = "delete"
    else:
        action = "edit"
    if module == "dashboards" and action not in ("view", "export"):
        action = "manage" if seg == "dashboards" else "view"  # a dashboard preference is the user's own
    if module == "comments" and action == "edit":
        action = "create"
    return module, action


def project_gate(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)) -> None:
    """Runs on every project-scoped route: the user needs <module>.<action> for what the request does, and a view-only grant cannot write."""
    pid = request.path_params.get("project_id")
    if isinstance(pid, str):
        try:
            pid = uuid.UUID(pid)
        except ValueError:
            pid = None  # the route's own validation reports the bad id
    module, action = route_module_action(request.method, request.url.path)
    from app.core.access import effective_cells
    cx, cc = _project_ctx(request, db, user)
    held = effective_cells(user, cx, cc) if cx else user.permission_codes
    if module is not None and f"{module}.{action}" not in held:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Missing permission: {module}.{action}")
    if pid is not None and request.method not in ("GET", "HEAD", "OPTIONS") and not (module in ("dashboards",) and action == "view"):
        if project_access_level(db, user, pid) == "view":
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You have read-only access to this project")
    from app.core.product_scope import check as product_check
    product_check(db, user, request.method, request.url.path)  # product-wise: only their own products' tasks


def project_access_level(db: Session, user: User, project_id) -> str:
    """full | view, for a project the user can already open. Admins and global users always have full. An Account Manager sees every project but
    works only on the ones assigned to them (a grant, the project owner, or a place in the project's tree): every other project is view."""
    if user.is_admin:
        return "full"
    if user.account_type == "internal" and user.role.code == "account_manager":
        row = db.query(UserProjectAccess.access_level).filter(UserProjectAccess.user_id == user.id, UserProjectAccess.project_id == project_id).first()
        if row is not None:
            return row[0]
        from app.core import project_tree as pt
        from app.models import Project

        if db.query(Project.manager_id).filter(Project.id == project_id).scalar() == user.id or user.id in pt.people(db, project_id):
            return "full"
        return "view"
    if user.is_global:
        return "full"
    row = db.query(UserProjectAccess.access_level).filter(UserProjectAccess.user_id == user.id, UserProjectAccess.project_id == project_id).first()
    if row is not None:
        return row[0]
    from app.models import Project, UserCustomerAccess
    cid = db.query(Project.customer_id).filter(Project.id == project_id).scalar()
    crow = db.query(UserCustomerAccess.access_level).filter(UserCustomerAccess.user_id == user.id, UserCustomerAccess.customer_id == cid).first()
    return crow[0] if crow else "full"
