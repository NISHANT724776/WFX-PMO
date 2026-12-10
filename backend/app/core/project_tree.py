"""The project's own tree (Project → Hierarchy) as the source of who is above whom.

Once a project's tree has people in it, it decides: who works on the project, who may give work to whom (to the people below you), where late work
goes (to the nearest person above, box by box), who is management (the first person at the top of each branch) and who is on the customer side
(everyone under a box that stands for a customer team of the Hierarchy master). Projects without a tree keep the older team / designation rules."""
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import HierarchyTeam, User
from app.models.org import OrgNode


def boxes(db: Session, project_id: uuid.UUID) -> list[OrgNode]:
    return list(db.scalars(select(OrgNode).where(OrgNode.project_id == project_id, OrgNode.team_id.is_(None)).order_by(OrgNode.position)))


def has_tree(db: Session, project_id: uuid.UUID) -> bool:
    return db.scalar(select(OrgNode.id).where(OrgNode.project_id == project_id, OrgNode.team_id.is_(None), OrgNode.user_id.is_not(None)).limit(1)) is not None


def people(db: Session, project_id: uuid.UUID) -> set[uuid.UUID]:
    return {n.user_id for n in boxes(db, project_id) if n.user_id}


def _active(db: Session, ids: set[uuid.UUID]) -> set[uuid.UUID]:
    return set(db.scalars(select(User.id).where(User.id.in_(ids), User.status == "ACTIVE"))) if ids else set()


def depth_map(db: Session, project_id: uuid.UUID) -> dict[uuid.UUID, tuple[int, str]]:
    """person -> (how many people are above them + 1, the box's role); 1 = the top of a branch."""
    bs = boxes(db, project_id)
    by = {b.id: b for b in bs}
    out: dict[uuid.UUID, tuple[int, str]] = {}
    for b in bs:
        if not b.user_id:
            continue
        d, cur = 1, by.get(b.parent_id) if b.parent_id else None
        while cur is not None:
            d += 1 if cur.user_id else 0
            cur = by.get(cur.parent_id) if cur.parent_id else None
        if b.user_id not in out or d < out[b.user_id][0]:
            out[b.user_id] = (d, b.designation or "Team")
    return out


def above(db: Session, project_id: uuid.UUID, holder: uuid.UUID) -> tuple[str, list[uuid.UUID]] | None:
    """The nearest active person above the holder's box, box by box up the line. None at the top."""
    bs = boxes(db, project_id)
    by = {b.id: b for b in bs}
    for b in (x for x in bs if x.user_id == holder):
        cur = by.get(b.parent_id) if b.parent_id else None
        while cur is not None:
            if cur.user_id and cur.user_id != holder and _active(db, {cur.user_id}):
                u = db.get(User, cur.user_id)
                return (cur.designation or u.full_name), [cur.user_id]
            cur = by.get(cur.parent_id) if cur.parent_id else None
    return None


def below(db: Session, project_id: uuid.UUID, actor: uuid.UUID) -> set[uuid.UUID]:
    """Everyone under the actor's boxes."""
    bs = boxes(db, project_id)
    kids: dict = {}
    for b in bs:
        kids.setdefault(b.parent_id, []).append(b)
    out: set[uuid.UUID] = set()
    stack = [b for b in bs if b.user_id == actor]
    while stack:
        for k in kids.get(stack.pop().id, []):
            if k.user_id:
                out.add(k.user_id)
            stack.append(k)
    return out - {actor}


def sides(db: Session, project_id: uuid.UUID) -> dict[uuid.UUID, str]:
    """box id -> "customer" when it is on the project's Customer tab, or sits under (or is) a box standing for a customer team of the Hierarchy master, else "wfx"."""
    bs = boxes(db, project_id)
    by = {b.id: b for b in bs}
    kinds = {t.id: t.kind for t in db.scalars(select(HierarchyTeam).where(HierarchyTeam.id.in_([b.hierarchy_team_id for b in bs if b.hierarchy_team_id])))} if any(b.hierarchy_team_id for b in bs) else {}
    out = {}
    for b in bs:
        if getattr(b, "side", "wfx") == "customer":  # the project's Customer tab
            out[b.id] = "customer"
            continue
        cur, side = b, "wfx"
        while cur is not None:
            if cur.hierarchy_team_id and kinds.get(cur.hierarchy_team_id):
                side = "customer" if kinds[cur.hierarchy_team_id] == "customer" else "wfx"
                break
            cur = by.get(cur.parent_id) if cur.parent_id else None
        out[b.id] = side
    return out


def side_people(db: Session, project_id: uuid.UUID, side: str) -> set[uuid.UUID]:
    s = sides(db, project_id)
    return _active(db, {b.user_id for b in boxes(db, project_id) if b.user_id and s.get(b.id) == side})


def heads(db: Session, project_id: uuid.UUID, side: str) -> set[uuid.UUID]:
    """Management of one side: the first person at the top of each branch (nobody with a person above them)."""
    bs = boxes(db, project_id)
    by = {b.id: b for b in bs}
    s = sides(db, project_id)
    out = set()
    for b in bs:
        if not b.user_id or s.get(b.id) != side:
            continue
        cur, top = by.get(b.parent_id) if b.parent_id else None, True
        while cur is not None:
            if cur.user_id:
                top = False
                break
            cur = by.get(cur.parent_id) if cur.parent_id else None
        if top:
            out.add(b.user_id)
    return _active(db, out)
