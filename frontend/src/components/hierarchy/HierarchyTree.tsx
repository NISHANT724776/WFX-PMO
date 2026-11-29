"use client";

import "./hierarchy-tree.css";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

export type TreePerson = { id: string; full_name: string; designation?: string | null; reports_to?: string | null };
export type TreeLevel = { id?: string; name: string; members: TreePerson[] };

type Node = { p: TreePerson; level: number; levelName: string; kids: Node[]; total: number };

const COLORS = ["#f4b860", "#7cb7a8", "#8f8cf0", "#f2c25a", "#a5b8c9", "#9fd3c7", "#c9b29a", "#b99ad8", "#e0a96d"];
const colorOf = (s: string) => COLORS[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

/** Builds the tree: a person hangs under the one they report to; with nobody named they hang under the first person of the level above. */
export function buildTree(levels: TreeLevel[]): Node[] {
  const nodes = new Map<string, Node>();
  levels.forEach((l, i) => l.members.forEach((p) => nodes.set(p.id, { p, level: i, levelName: l.name, kids: [], total: 0 })));
  const roots: Node[] = [];
  levels.forEach((l, i) => l.members.forEach((p) => {
    const me = nodes.get(p.id)!;
    let boss = p.reports_to ? nodes.get(p.reports_to) : undefined;
    if (!boss || boss.level >= i) {
      const above = levels.slice(0, i).reverse().find((x) => x.members.length > 0);
      boss = above ? nodes.get(above.members[0].id) : undefined;
    }
    if (boss) boss.kids.push(me); else roots.push(me);
  }));
  const count = (n: Node): number => (n.total = n.kids.reduce((s, k) => s + 1 + count(k), 0));
  roots.forEach(count);
  return roots;
}

function Card({ n, selected, onPick }: { n: Node; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" data-node={n.p.id} aria-pressed={selected} onClick={onPick} className={`ht-card${selected ? " is-selected" : ""}`}>
      <span className="ht-avatar" style={{ background: colorOf(n.p.full_name) }} aria-hidden="true">{initials(n.p.full_name)}</span>
      <span className="ht-text"><b>{n.p.full_name}</b><small>{n.p.designation || n.levelName}</small></span>
    </button>
  );
}

/** The team as a tree that opens column by column: pick a person and the people who report to them appear on the right. */
export default function HierarchyTree({ levels, className }: { levels: TreeLevel[]; className?: string }) {
  const roots = useMemo(() => buildTree(levels), [levels]);
  const byId = useMemo(() => { const m = new Map<string, Node>(); const walk = (n: Node) => { m.set(n.p.id, n); n.kids.forEach(walk); }; roots.forEach(walk); return m; }, [roots]);
  const first = useMemo(() => { const out: string[] = []; let cur = roots[0]; while (cur) { out.push(cur.p.id); cur = cur.kids[0]; } return out; }, [roots]);
  const [picked, setPicked] = useState<string[] | null>(null);
  const path = useMemo(() => (picked ?? first).filter((id) => byId.has(id)), [picked, first, byId]);
  const box = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ d: string; strong: boolean }[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // columns: the roots, then the people under each picked person
  const cols: Node[][] = [roots];
  path.forEach((id) => { const n = byId.get(id); if (n && n.kids.length) cols.push(n.kids); });

  const pick = (depth: number, id: string) => setPicked([...path.slice(0, depth), id]);

  const draw = useCallback(() => {
    const el = box.current; if (!el) return;
    const o = el.getBoundingClientRect();
    const next: { d: string; strong: boolean }[] = [];
    path.forEach((id, i) => {
      const n = byId.get(id); if (!n || !n.kids.length) return;
      const out = el.querySelector<HTMLElement>(`[data-count="${CSS.escape(id)}"]`);
      if (!out) return;
      const r = out.getBoundingClientRect();
      const x1 = r.right - o.left + el.scrollLeft, y1 = r.top + r.height / 2 - o.top;
      const kids = n.kids.map((k) => el.querySelector<HTMLElement>(`[data-node="${CSS.escape(k.p.id)}"]`)).filter((x): x is HTMLElement => !!x);
      if (!kids.length) return;
      const x2 = kids[0].getBoundingClientRect().left - o.left + el.scrollLeft, sx = x1 + (x2 - x1) / 2;
      const ys = kids.map((k) => k.getBoundingClientRect().top + k.getBoundingClientRect().height / 2 - o.top);
      const top = Math.min(y1, ...ys), bottom = Math.max(y1, ...ys);
      next.push({ d: `M${x1} ${y1}H${sx}`, strong: true }, { d: `M${sx} ${top}V${bottom}`, strong: true });
      kids.forEach((k, j) => next.push({ d: `M${sx} ${ys[j]}H${x2}`, strong: path[i + 1] === k.dataset.node }));
    });
    setLines(next);
    setSize({ w: el.scrollWidth, h: el.scrollHeight });
  }, [path, byId]);

  useLayoutEffect(() => {
    draw();
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, [draw, levels]);

  if (roots.length === 0) return <p className="ht-empty">Nobody is on this team yet.</p>;

  return (
    <div ref={box} className={`ht ${className ?? ""}`} role="tree" aria-label="Team hierarchy">
      <svg className="ht-lines" width={size.w} height={size.h} aria-hidden="true">
        {lines.map((l, i) => <path key={i} d={l.d} className={l.strong ? "is-strong" : ""} pathLength={1} style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }} />)}
      </svg>
      {cols.map((col, depth) => (
        <div className="ht-col" key={depth} style={{ ["--d" as string]: depth }}>
          {col.map((n, i) => {
            const selected = path[depth] === n.p.id;
            return (
              <div className="ht-row" key={n.p.id} role="treeitem" aria-expanded={n.kids.length ? selected : undefined} aria-selected={selected} style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                <Card n={n} selected={selected} onPick={() => pick(depth, n.p.id)} />
                {n.kids.length > 0 && (
                  <button type="button" data-count={n.p.id} className={`ht-count${selected ? " is-selected" : ""}`} onClick={() => pick(depth, n.p.id)} title={`${n.total} ${n.total === 1 ? "person" : "people"} under ${n.p.full_name}`} aria-label={`${n.total} under ${n.p.full_name}`}>{n.total}</button>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
