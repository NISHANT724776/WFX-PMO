"""Project health, the risk radar and the portfolio roll-up.

Read-only: every figure is derived from the SAME snapshot functions the dashboards use (metrics.overall / metrics.delays),
so the Home dashboard can never disagree with a project's own dashboards. Rules are deterministic and each carries its reason.

Health light (per project)
  none   = nothing dated has been loaded yet
  red    = more than 25% of open items are late, or the go-live date has passed with work still open
  amber  = at least one late item, or date changes waiting for approval
  green  = nothing late
Risk radar rules (severity high / medium / low): customer-held late items, WFX-held late items, overdue sign-off dates,
spec backlog (gap specifications past target and not signed off), items whose date moved two or more times, owner overload
(12+ open items due in the next 7 days), open pending items with no date, date changes awaiting approval, and the next milestone.
"""
import uuid
from collections import Counter, defaultdict
from datetime import date, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import accessible_project_ids
from app.models import Customer, Project, ProjectProduct, User
from app.models.canonical import DateRevision
from app.modules.dashboards import metrics
from app.modules.dashboards.trackers import DEFECT_OPEN, UAT_NOT_DONE, deliverable_state
from app.modules.delivery.lifecycle import delivery_extras
from app.modules.planning.gates import gate_closed, gate_overdue

LATE_SHARE_RED = 0.25
OVERLOAD = 12
SEV_ORDER = {"high": 0, "medium": 1, "low": 2}
PARTY_LABEL = {"customer": "Customer", "wfx": "WFX", "joint": "Joint", "other": "Other / third party", "unassigned": "Unassigned"}


def _open_count(snap: metrics.Snapshot) -> int:
    """Everything that can be late, still open: the denominator of the late share."""
    n = sum(1 for i in metrics.activity_items(snap) if not i["closed"])
    n += sum(1 for p in snap.pending if not (p.status_category in ("done", "cancelled") or p.actual_closure_date))
    n += sum(1 for g in snap.gaps if not (g.signoff_date or (g.approval_status or "").lower().startswith("approved")))
    n += sum(1 for d in snap.deliveries if not delivery_extras(d, snap.as_of, snap.grace)["is_closed"])
    n += sum(1 for g in snap.gates if not gate_closed(g))
    n += sum(1 for u in snap.uat if u.result in UAT_NOT_DONE)
    n += sum(1 for d in snap.defects if d.status in DEFECT_OPEN)
    n += sum(1 for o in (*snap.integrations, *snap.reports) if not deliverable_state(o, snap.as_of, snap.grace)[0])
    return n


def _milestones(snap: metrics.Snapshot) -> dict[str, Any]:
    ms = [i for i in metrics.activity_items(snap) if metrics._is_milestone(i)]
    open_future = sorted([i for i in ms if not i["closed"] and i["finish"] and i["finish"] >= snap.as_of], key=lambda i: i["finish"])
    nxt = open_future[0] if open_future else None
    return {"total": len(ms), "done": sum(1 for i in ms if i["closed"]), "overdue": sum(1 for i in ms if i["overdue"]), "upcoming": len(open_future),
            "next": {"title": nxt["title"], "date": nxt["finish"].isoformat(), "days": (nxt["finish"] - snap.as_of).days} if nxt else None}


def _revised_twice(db: Session, project_id: uuid.UUID) -> int:
    sub = (select(DateRevision.entity_type, DateRevision.entity_id)
           .where(DateRevision.project_id == project_id, DateRevision.status == "approved")
           .group_by(DateRevision.entity_type, DateRevision.entity_id).having(func.count() >= 2).subquery())
    return db.scalar(select(func.count()).select_from(sub)) or 0


def _radar(db: Session, snap: metrics.Snapshot, dl: dict) -> list[dict]:
    out: list[dict] = []
    rows = dl["rows"]
    pid = str(snap.project.id)

    def add(sev, rid, title, detail, count, tab="Dashboards", kind="delays"):
        out.append({"id": rid, "severity": sev, "title": title, "detail": detail, "count": count, "project_id": pid, "project": snap.project.code, "target": {"tab": tab, "kind": kind}})

    cust = [r for r in rows if r["party"] == "customer"]
    if cust:
        add("high", "customer_late", f"{len(cust)} late item(s) held by the customer", f"{sum(r['days_late'] for r in cust)} delay-days in total. Reportable separately from WFX delays.", len(cust))
    wfx = [r for r in rows if r["party"] == "wfx"]
    if wfx:
        add("high", "wfx_late", f"{len(wfx)} late item(s) held by WFX", f"Average {round(sum(r['days_late'] for r in wfx) / len(wfx))} days late.", len(wfx))
    gates = [g for g in snap.gates if gate_overdue(g, snap.as_of, snap.grace)]
    if gates:
        add("high", "gates_overdue", f"{len(gates)} sign-off date(s) overdue", ", ".join(g.name for g in gates[:3]) + ("…" if len(gates) > 3 else ""), len(gates), "Dashboards", "gates")
    gaps_late = [r for r in rows if r["source"] == "gap_specification"]
    if gaps_late:
        add("high", "spec_backlog", f"Spec backlog: {len(gaps_late)} gap specification(s) past target and not signed off", "Specifications that block development and UAT.", len(gaps_late), "Trackers", "gaps")
    twice = _revised_twice(db, snap.project.id)
    if twice:
        add("medium", "revised_twice", f"{twice} item(s) had their date moved two or more times", "Repeated slippage usually points to a cause that has not been fixed.", twice, "Plan", "table")
    load: Counter = Counter()
    horizon = snap.as_of + timedelta(days=7)
    for i in metrics.activity_items(snap):
        if not i["closed"] and i["finish"] and snap.as_of <= i["finish"] <= horizon and i["owner"]:
            load[i["owner"].strip()] += 1
    for p in snap.pending:
        due = p.revised_target_date or p.original_target_date
        if not (p.status_category in ("done", "cancelled") or p.actual_closure_date) and due and snap.as_of <= due <= horizon and p.owner_name:
            load[p.owner_name.strip()] += 1
    for name, n in load.most_common(3):
        if n >= OVERLOAD:
            add("medium", f"overload_{name}", f"{name} has {n} open items due in the next 7 days", "Consider rebalancing or moving dates with a recorded reason.", n, "Pending", "all")
    nodate = [p for p in snap.pending if not (p.status_category in ("done", "cancelled") or p.actual_closure_date) and not (p.revised_target_date or p.original_target_date)]
    if nodate:
        add("medium", "pending_no_date", f"{len(nodate)} open pending item(s) have no target date", "They cannot be monitored or reported late.", len(nodate), "Pending", "all")
    if snap.proposed:
        add("medium", "awaiting_approval", f"{len(snap.proposed)} date change(s) are waiting for approval", "Dates only move when a revision is approved.", len(snap.proposed), "Plan", "table")
    return out


def weighted_progress(items: list[dict[str, Any]]) -> int | None:
    """Percent complete over several projects, by the same rule as one project: done, plus half of what is in progress, over everything dated."""
    total = sum(i["progress"]["total"] for i in items)
    if not total:
        return None
    return round(sum(i["progress"]["done"] + 0.5 * i["progress"].get("in_progress", 0) for i in items) / total * 100)


def project_insight(db: Session, snap: metrics.Snapshot, with_radar: bool = True) -> dict[str, Any]:
    ov = metrics.overall(snap)
    dl = metrics.delays(snap)
    open_total = _open_count(snap)
    delayed = dl["total"]
    share = delayed / open_total if open_total else 0.0
    p = snap.project
    days_to_go = (p.target_go_live - snap.as_of).days if p.target_go_live else None
    has_data = bool(ov["rows"]) or dl["available"] or open_total > 0
    reasons: list[str] = []
    if not has_data:
        light = "none"; reasons.append("Nothing dated has been loaded yet.")
    elif share > LATE_SHARE_RED or (days_to_go is not None and days_to_go < 0 and open_total):
        light = "red"
        if share > LATE_SHARE_RED:
            reasons.append(f"{delayed} of {open_total} open items are late ({round(share * 100)}%, red above {round(LATE_SHARE_RED * 100)}%).")
        if days_to_go is not None and days_to_go < 0 and open_total:
            reasons.append(f"The go-live date passed {-days_to_go} day(s) ago and {open_total} items are still open.")
    elif delayed or snap.proposed:
        light = "amber"
        if delayed:
            reasons.append(f"{delayed} of {open_total} open items are late ({round(share * 100)}%).")
        if snap.proposed:
            reasons.append(f"{len(snap.proposed)} date change(s) are waiting for approval.")
    else:
        light = "green"; reasons.append("No late items.")
    if has_data:  # the same light everywhere (Home, Summary, Reports): two more checks that used to live only on the Summary tab
        ends = [r["end"] for r in ov["rows"] if r.get("end")]
        last = max(ends) if ends else None
        last = date.fromisoformat(last) if isinstance(last, str) else last
        if p.target_go_live and last and last > p.target_go_live:
            if light == "green":
                reasons.clear()
            light = "red"
            reasons.append(f"The plan ends {(last - p.target_go_live).days} day(s) after the target go-live.")
        from app.models import RegisterItem

        hot = db.scalar(select(func.count()).select_from(RegisterItem).where(RegisterItem.project_id == p.id, RegisterItem.kind.in_(["risk", "issue"]),
                                                                            RegisterItem.impact == "high", RegisterItem.status.in_(["open", "mitigating", "in_progress"]))) or 0
        if hot:
            if light == "green":
                light = "amber"; reasons.clear()
            reasons.append(f"{hot} high-impact risk(s) or issue(s) are open on the Register.")
    days_by_party: dict[str, dict[str, int]] = defaultdict(lambda: {"count": 0, "days": 0})
    for r in dl["rows"]:
        days_by_party[r["party"]]["count"] += 1
        days_by_party[r["party"]]["days"] += max(0, r["days_late"])
    by_party = [{"party": k, "label": PARTY_LABEL.get(k, k), "count": v["count"], "days": v["days"], "avg": round(v["days"] / v["count"], 1) if v["count"] else 0}
                for k, v in sorted(days_by_party.items(), key=lambda kv: -kv[1]["days"])]
    states = Counter(r["state"] for r in ov["rows"])
    phases = sorted([r for r in ov["rows"] if r["start"] and r["end"]], key=lambda r: (r["start"], r["label"]))
    radar = _radar(db, snap, dl) if with_radar else []
    radar.sort(key=lambda r: (SEV_ORDER[r["severity"]], -r["count"]))
    ms = _milestones(snap)
    if ms["next"] and with_radar:
        radar.append({"id": "next_milestone", "severity": "low", "title": f"Next milestone in {ms['next']['days']} day(s): {ms['next']['title']}", "detail": ms["next"]["date"],
                      "count": 1, "project_id": str(p.id), "project": p.code, "target": {"tab": "Dashboards", "kind": "overall"}})
    starts = [r["start"] for r in phases]
    ends = [r["end"] for r in phases]
    return {
        "project": {"id": str(p.id), "code": p.code, "name": p.name, "customer": snap.customer.name if snap.customer else None, "customer_id": str(p.customer_id),
                    "status": p.status, "current_stage": p.current_stage, "grace_days": p.delay_grace_days or 0, "start": p.start_date.isoformat() if p.start_date else (min(starts) if starts else None),
                    "go_live": p.target_go_live.isoformat() if p.target_go_live else None, "days_to_go_live": days_to_go},
        "as_of": snap.as_of.isoformat(),
        "progress": {"pct": ov["kpis"]["overall"]["pct_display"], "done": ov["kpis"]["overall"]["done"], "in_progress": ov["kpis"]["overall"]["in_progress"], "total": ov["kpis"]["overall"]["total"]},
        "health": {"light": light, "reasons": reasons, "delayed": delayed, "open": open_total, "delayed_pct": round(share * 100, 1)},
        "phases": {"done": states["done"], "in_progress": states["in_progress"], "overdue": states["overdue"], "upcoming": states["upcoming"]},
        "milestones": ms,
        "delay": {"total": delayed, "by_party": by_party,
                  "by_source": [{"key": s["key"], "label": s["label"], "count": s["count"]} for s in dl["sources"] if s["available"] and s["count"]],
                  "ageing": dl["ageing"], "by_product": dl["by_product"]},
        "radar": radar,
        "timeline": {"start": min(starts) if starts else None, "end": max(ends + ([p.target_go_live.isoformat()] if p.target_go_live else [])) if (ends or p.target_go_live) else None,
                     "phases": [{"label": r["label"], "start": r["start"], "end": r["end"], "state": r["state"], "pct": r["pct"]} for r in phases[:14]],
                     "stars": [{"title": s["title"], "date": s["date"]} for r in ov["rows"] for s in r["stars"] if s["date"]][:30]},
    }


def portfolio(db: Session, user: User, as_of: date, customer_id: uuid.UUID | None = None, product_id: uuid.UUID | None = None) -> dict[str, Any]:
    allowed = accessible_project_ids(db, user)
    from app.core.kpis import OPEN

    stmt = select(Project).where(Project.status.in_(OPEN)).order_by(Project.code)  # the same projects as the KPIs: every project that is not closed
    if allowed is not None:
        stmt = stmt.where(Project.id.in_(allowed))
    if customer_id:
        stmt = stmt.where(Project.customer_id == customer_id)
    if product_id:
        stmt = stmt.where(Project.id.in_(select(ProjectProduct.project_id).where(ProjectProduct.product_id == product_id)))
    projects = list(db.scalars(stmt.limit(300)))  # a high safety cap; the KPIs have none
    items = [project_insight(db, metrics.load(db, p, as_of)) for p in projects]
    # for grouping on the dashboard: the products and the people of each project (customer and project are already on it)
    from app.api.hierarchy import team_users
    from app.models import Product
    for p, i in zip(projects, items):
        i["products"] = [{"id": str(x.id), "name": x.name} for x in db.scalars(select(Product).join(ProjectProduct, ProjectProduct.product_id == Product.id).where(ProjectProduct.project_id == p.id).order_by(Product.name))]
        i["people"] = [{"id": str(u.id), "name": u.full_name} for u in team_users(db, p) if u.account_type != "customer"]
    light = Counter(i["health"]["light"] for i in items)
    src: Counter = Counter(); ageing: Counter = Counter(); prod: Counter = Counter(); phase_states: Counter = Counter(); party: dict[str, dict] = defaultdict(lambda: {"count": 0, "days": 0})
    src_label: dict[str, str] = {}
    for i in items:
        for s in i["delay"]["by_source"]:
            src[s["key"]] += s["count"]; src_label[s["key"]] = s["label"]
        for a in i["delay"]["ageing"]:
            ageing[a["bucket"]] += a["count"]
        for b in i["delay"]["by_product"]:
            prod[b["name"]] += b["count"]
        for k, v in i["phases"].items():
            phase_states[k] += v
        for pp in i["delay"]["by_party"]:
            party[pp["party"]]["count"] += pp["count"]; party[pp["party"]]["days"] += pp["days"]
    done = sum(i["progress"]["done"] for i in items); total = sum(i["progress"]["total"] for i in items)
    radar = sorted([r for i in items for r in i["radar"]], key=lambda r: (SEV_ORDER[r["severity"]], -r["count"]))
    return {
        "as_of": as_of.isoformat(),
        "totals": {"projects": len(items), "green": light["green"], "amber": light["amber"], "red": light["red"], "none": light["none"],
                   "open": sum(i["health"]["open"] for i in items), "delayed": sum(i["health"]["delayed"] for i in items),
                   "progress_pct": weighted_progress(items), "milestones_done": sum(i["milestones"]["done"] for i in items),
                   "milestones_total": sum(i["milestones"]["total"] for i in items), "milestones_overdue": sum(i["milestones"]["overdue"] for i in items)},
        "projects": items,
        "charts": {"phase_states": dict(phase_states),
                   "delay_by_source": [{"key": k, "label": src_label[k], "count": v} for k, v in src.most_common()],
                   "ageing": [{"bucket": b, "count": ageing.get(b, 0)} for b in ("1-7", "8-14", "15-30", "31-60", "60+")],
                   "delay_days_by_party": [{"party": k, "label": PARTY_LABEL.get(k, k), "count": v["count"], "days": v["days"]} for k, v in sorted(party.items(), key=lambda kv: -kv[1]["days"])],
                   "by_product": [{"name": k, "count": v} for k, v in prod.most_common(8)]},
        "radar": radar[:40],
        "filters": {"customers": [{"id": str(c.id), "name": c.name} for c in db.scalars(select(Customer).order_by(Customer.name))]},
    }


# ------------------------------------------------------------------ Detailed view: one row per plan task / milestone with its grace days
def detailed(db: Session, snap: metrics.Snapshot) -> dict[str, Any]:
    from app.modules.governance.grace import grace_state

    reasons: dict[str, str] = {}
    for r in db.scalars(select(DateRevision).where(DateRevision.project_id == snap.project.id, DateRevision.entity_type == "work_item", DateRevision.status == "approved").order_by(DateRevision.requested_at)):
        reasons[str(r.entity_id)] = r.reason  # the latest approved reason wins
    rows = []
    for w in snap.tasks:
        it = metrics.task_item(snap, w)
        allowed = metrics.item_grace(snap, w)
        ph = snap.phases.get(w.phase_id) if w.phase_id else None
        g = grace_state(it["finish"], w.actual_finish, snap.as_of, allowed)
        rows.append({"id": str(w.id), "stage": ph.name if ph else "(no phase)", "title": w.title, "kind": w.kind or "task", "owner": w.owner_name, "responsible": w.responsible_party,
                     "status": w.status_raw, "planned_start": w.planned_start, "planned_finish": w.planned_finish, "revised_finish": w.revised_finish,
                     "due": it["finish"], "actual_finish": w.actual_finish, "days_late": it["days_late"], "slippage": it["slippage"], "closed": it["closed"],
                     "grace_allowed": allowed, "grace_own": w.grace_days, "grace_used": g["used"], "grace_remaining": g["remaining"], "grace_over_by": g.get("over_by", 0), "grace_state": g["state"],
                     "reason": w.delay_reason or reasons.get(str(w.id)), "remarks": w.remarks})
    for r in rows:  # JSON-friendly dates
        for k in ("planned_start", "planned_finish", "revised_finish", "due", "actual_finish"):
            r[k] = r[k].isoformat() if r[k] else None
    states = Counter(r["grace_state"] for r in rows)
    stages = []
    seen: dict[str, dict] = {}
    for r in rows:
        s = seen.get(r["stage"])
        if s is None:
            s = seen[r["stage"]] = {"stage": r["stage"], "total": 0, "done": 0, "approaching": 0, "delayed": 0}
            stages.append(s)
        s["total"] += 1; s["done"] += 1 if r["closed"] else 0
        s["approaching"] += 1 if r["grace_state"] == "approaching" else 0
        s["delayed"] += 1 if r["grace_state"] == "delayed" else 0
    return {"as_of": snap.as_of.isoformat(), "project_grace_days": snap.grace, "current_stage": snap.project.current_stage,
            "summary": {"on_track": states["on_track"], "approaching": states["approaching"], "delayed": states["delayed"], "no_date": states["no_date"], "total": len(rows)},
            "stages": stages, "rows": rows}
