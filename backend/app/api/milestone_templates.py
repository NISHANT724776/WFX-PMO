"""Master: milestone templates. A template is an ordered list of milestones (plan stages), each with optional starter tasks.
Applying one to a project adds the milestones the project does not have yet (matched by name) and their starter tasks; nothing is ever removed."""
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.audit import write_audit
from app.core.deps import ensure_project_access, get_db, require
from app.models import MilestoneTemplate, MilestoneTemplateItem, Product, Project, ProjectPhase, ProjectProduct, User, WorkItem

router = APIRouter()  # /milestone-templates (Master)
project_router = APIRouter()  # /projects/{id}/apply-milestone-template

DEFAULT_NAME = "WFX ERP + MES + Finance implementation"
DEFAULT_MILESTONES = [
    "Project Kick Off", "Business Blueprint - Initial Draft", "Business Blueprint - Updated Draft", "Blueprint Submission & Scope Conclusion",
    "Integration & Report / Layout Mapping", "Gaps Scope Documents", "Data Migration", "MES - Current State Assessment & Department Workshops",
    "ERP Configuration & Build", "MES + Finance - Development & Configuration", "UAT - WFX ERP + MES + Finance", "End User Training & Reports",
    "Go-Live & Stabilization - PLM + ERP + PLAN + MES + Actual Costing",
]


def ensure_default_template(db: Session) -> None:
    """The Tegra milestone list, added once when there are no templates. After that the master user owns the list."""
    if db.scalar(select(func.count()).select_from(MilestoneTemplate)):
        return
    t = MilestoneTemplate(name=DEFAULT_NAME, description="The milestone list used on the Tegra project", is_default=True)
    db.add(t)
    db.flush()
    for i, n in enumerate(DEFAULT_MILESTONES, 1):
        db.add(MilestoneTemplateItem(template_id=t.id, name=n, sort_order=i, tasks=[]))
    db.commit()


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    product_id: Optional[uuid.UUID] = None  # a starter task can be tied to a product; it is kept only on projects that have that product


class ItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    tasks: list[TaskIn] = Field(default=[], max_length=100)


class TemplateIn(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    description: Optional[str] = Field(None, max_length=500)
    is_default: bool = False
    items: list[ItemIn] = Field(default=[], max_length=100)


def _out(db: Session, t: MilestoneTemplate) -> dict:
    items = list(db.scalars(select(MilestoneTemplateItem).where(MilestoneTemplateItem.template_id == t.id).order_by(MilestoneTemplateItem.sort_order)))
    return {"id": str(t.id), "name": t.name, "description": t.description, "is_default": t.is_default,
            "items": [{"id": str(i.id), "name": i.name, "tasks": [_task(x) for x in (i.tasks or [])]} for i in items], "milestone_count": len(items)}


def _task(x) -> dict:
    """Older rows hold plain titles; newer ones {title, product_id}."""
    return {"title": x, "product_id": None} if isinstance(x, str) else {"title": x.get("title", ""), "product_id": x.get("product_id")}


def _clean(db: Session, body: TemplateIn) -> list[ItemIn]:
    out, seen = [], set()
    for it in body.items:
        n = " ".join(it.name.split())
        if not n:
            continue
        if n.lower() in seen:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"The milestone '{n}' is listed twice")
        seen.add(n.lower())
        tasks = [TaskIn(title=" ".join(t.title.split()), product_id=t.product_id) for t in it.tasks if t.title.strip()]
        for t in tasks:
            if t.product_id and db.get(Product, t.product_id) is None:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Unknown product on the task '{t.title}'")
        out.append(ItemIn(name=n, tasks=tasks))
    return out


def _get(db: Session, tid: uuid.UUID) -> MilestoneTemplate:
    t = db.get(MilestoneTemplate, tid)
    if t is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Template not found")
    return t


def _name_free(db: Session, name: str, ignore: uuid.UUID | None = None) -> None:
    q = select(MilestoneTemplate.id).where(func.lower(MilestoneTemplate.name) == name.strip().lower())
    if ignore:
        q = q.where(MilestoneTemplate.id != ignore)
    if db.scalar(q):
        raise HTTPException(status.HTTP_409_CONFLICT, "Another template already has this name")


def _one_default(db: Session, keep: MilestoneTemplate) -> None:
    if keep.is_default:
        for o in db.scalars(select(MilestoneTemplate).where(MilestoneTemplate.id != keep.id, MilestoneTemplate.is_default.is_(True))):
            o.is_default = False


def _write_items(db: Session, t: MilestoneTemplate, items: list[ItemIn]) -> None:
    db.query(MilestoneTemplateItem).filter(MilestoneTemplateItem.template_id == t.id).delete()
    db.flush()
    for i, it in enumerate(items, 1):
        db.add(MilestoneTemplateItem(template_id=t.id, name=it.name, sort_order=i, tasks=[{"title": x.title, "product_id": str(x.product_id) if x.product_id else None} for x in it.tasks]))


@router.get("")
def list_templates(db: Session = Depends(get_db), _: User = Depends(require("masters.view"))):
    ensure_default_template(db)
    return {"items": [_out(db, t) for t in db.scalars(select(MilestoneTemplate).order_by(MilestoneTemplate.is_default.desc(), func.lower(MilestoneTemplate.name)))]}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_template(body: TemplateIn, db: Session = Depends(get_db), user: User = Depends(require("masters.create"))):
    _name_free(db, body.name)
    t = MilestoneTemplate(name=body.name.strip(), description=body.description, is_default=body.is_default)
    db.add(t)
    db.flush()
    _write_items(db, t, _clean(db, body))
    _one_default(db, t)
    write_audit(db, user, "create", "milestone_template", t.id, after={"name": t.name, "milestones": [i.name for i in body.items]})
    db.commit()
    return _out(db, t)


@router.put("/{template_id}")
def update_template(template_id: uuid.UUID, body: TemplateIn, db: Session = Depends(get_db), user: User = Depends(require("masters.edit"))):
    """Replaces the name, description and the whole milestone list: add, remove, rename and reorder all end in one save."""
    t = _get(db, template_id)
    _name_free(db, body.name, t.id)
    before = _out(db, t)
    t.name, t.description, t.is_default = body.name.strip(), body.description, body.is_default
    _write_items(db, t, _clean(db, body))
    _one_default(db, t)
    db.flush()
    write_audit(db, user, "update", "milestone_template", t.id, before={"name": before["name"], "milestones": [i["name"] for i in before["items"]]}, after={"name": t.name, "milestones": [i.name for i in body.items]})
    db.commit()
    return _out(db, t)


@router.post("/{template_id}/clone", status_code=status.HTTP_201_CREATED)
def clone_template(template_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("masters.create"))):
    src = _get(db, template_id)
    base, n = f"{src.name} (copy)", 1
    name = base
    while db.scalar(select(MilestoneTemplate.id).where(func.lower(MilestoneTemplate.name) == name.lower())):
        n += 1
        name = f"{base} {n}"
    t = MilestoneTemplate(name=name, description=src.description, is_default=False)
    db.add(t)
    db.flush()
    for i in db.scalars(select(MilestoneTemplateItem).where(MilestoneTemplateItem.template_id == src.id).order_by(MilestoneTemplateItem.sort_order)):
        db.add(MilestoneTemplateItem(template_id=t.id, name=i.name, sort_order=i.sort_order, tasks=list(i.tasks or [])))
    write_audit(db, user, "create", "milestone_template", t.id, after={"cloned_from": str(src.id)})
    db.commit()
    return _out(db, t)


@router.delete("/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_template(template_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require("masters.delete"))):
    t = _get(db, template_id)
    write_audit(db, user, "delete", "milestone_template", t.id, before=_out(db, t))
    db.delete(t)  # projects already made from it keep their milestones: they are copies
    db.commit()


def apply_template(db: Session, project: Project, template_id: uuid.UUID) -> dict:
    """Adds the template's milestones to a project (existing ones are kept, matched by name) and their starter tasks under them."""
    t = _get(db, template_id)
    db.flush()  # the project's own products may have just been added in this request
    items = list(db.scalars(select(MilestoneTemplateItem).where(MilestoneTemplateItem.template_id == t.id).order_by(MilestoneTemplateItem.sort_order)))
    have = {p.name.strip().lower(): p for p in db.scalars(select(ProjectPhase).where(ProjectPhase.project_id == project.id))}
    order = db.scalar(select(func.coalesce(func.max(ProjectPhase.sort_order), 0)).where(ProjectPhase.project_id == project.id)) or 0
    last_wi = db.scalar(select(func.coalesce(func.max(WorkItem.sort_order), 0)).where(WorkItem.project_id == project.id)) or 0
    on_project = {x.product_id for x in db.scalars(select(ProjectProduct).where(ProjectProduct.project_id == project.id))}
    added_m = added_t = 0
    for it in items:
        ph = have.get(it.name.strip().lower())
        if ph is None:
            order += 1
            ph = ProjectPhase(project_id=project.id, name=it.name, sort_order=order)
            db.add(ph)
            db.flush()
            have[it.name.strip().lower()] = ph
            added_m += 1
            for raw in it.tasks or []:  # starter tasks only go into a milestone this call created, so applying twice never doubles them
                x = _task(raw)
                pid = uuid.UUID(x["product_id"]) if x["product_id"] else None
                last_wi += 1
                db.add(WorkItem(project_id=project.id, phase_id=ph.id, title=x["title"], kind="task", match_key="", sort_order=last_wi, status_raw="Not Started", status_category="not_started",
                                product_id=pid if pid in on_project else None))
                added_t += 1
    return {"template": t.name, "milestones_added": added_m, "tasks_added": added_t}


class ApplyIn(BaseModel):
    template_id: uuid.UUID


@project_router.post("/{project_id}/apply-milestone-template")
def apply_to_project(project_id: uuid.UUID, body: ApplyIn, db: Session = Depends(get_db), user: User = Depends(require("projects:write"))):
    ensure_project_access(db, user, project_id)
    p = db.get(Project, project_id)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    r = apply_template(db, p, body.template_id)
    write_audit(db, user, "update", "project", p.id, after={"milestone_template": r})
    db.commit()
    return r
