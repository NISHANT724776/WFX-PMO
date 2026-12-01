"use client";

import { AnimatePresence, m } from "motion/react";
import { Crown } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";

export type TreePerson = { id: string; full_name: string; designation?: string | null; is_owner?: boolean; reports_to?: string | null };
export type TreeLevel = { id?: string; name: string; members: TreePerson[] };

const COLORS = ["#4f46e5", "#0891b2", "#059669", "#b45309", "#db2777", "#7c3aed", "#0d9488", "#2563eb"];
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
type Node = { p: TreePerson; level: string; depth: number; kids: Node[] };

/** Turns levels (top first) into a tree. A person hangs under the person they report to; with none chosen, under the first person of the level above. */
function build(levels: TreeLevel[]): Node[] {
  const filled = levels.filter((l) => l.members.length > 0);
  const byId = new Map<string, Node>();
  const roots: Node[] = [];
  filled.forEach((l, depth) => {
    l.members.forEach((p) => {
      const n: Node = { p, level: l.name, depth, kids: [] };
      byId.set(p.id, n);
      const boss = depth > 0 ? (p.reports_to && (byId.get(p.reports_to)?.depth ?? 99) < depth ? byId.get(p.reports_to) : byId.get(filled[depth - 1].members[0].id)) : undefined;
      (boss ? boss.kids : roots).push(n);
    });
  });
  return roots;
}
const count = (n: Node): number => n.kids.reduce((s, k) => s + 1 + count(k), 0);

function Card({ node, index, open, onToggle, under }: { node: Node; index: number; open: boolean; onToggle: () => void; under: number }) {
  const color = COLORS[node.depth % COLORS.length];
  return (
    <m.button type="button" onClick={onToggle} aria-expanded={node.kids.length ? open : undefined}
      title={node.kids.length ? (open ? "Click to fold the people under this person" : "Click to show the people under this person") : undefined}
      initial={{ opacity: 0, scale: 0.8, y: -10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 22, delay: node.depth * 0.18 + index * 0.05 }} whileHover={{ y: -3 }}
      className={cn("relative z-10 flex w-44 flex-col items-center gap-1 rounded-card border-[1.5px] bg-surface px-3 pb-3 pt-6 text-center shadow-card", node.kids.length ? "cursor-pointer" : "cursor-default")} style={{ borderColor: `color-mix(in srgb, ${color} 45%, var(--line))` }}>
      <span className="absolute -top-5 grid size-10 place-items-center rounded-full text-small font-semibold text-white shadow-card ring-4 ring-surface" style={{ background: color }} aria-hidden="true">{initials(node.p.full_name)}</span>
      <b className="flex max-w-full items-center justify-center gap-1 text-body leading-tight text-fg"><span className="truncate">{node.p.full_name}</span>{node.p.is_owner && <Crown className="size-3.5 shrink-0 text-warning" aria-label="Project owner" />}</b>
      <small className="max-w-full truncate text-caption text-fg-muted">{node.p.designation || node.level}</small>
      <span className="mt-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}>{node.level}</span>
      {node.kids.length > 0 && <span className="absolute -bottom-2.5 grid min-w-6 place-items-center rounded-full bg-surface px-1.5 text-[11px] font-semibold text-fg-muted ring-1 ring-line">{open ? under : `+${under}`}</span>}
    </m.button>
  );
}

function Branch({ node, index }: { node: Node; index: number }) {
  const [open, setOpen] = useState(true);
  const under = count(node);
  return (
    <li style={{ ["--d" as string]: `${node.depth * 0.18 + index * 0.05}s` }}>
      <Card node={node} index={index} open={open} onToggle={() => node.kids.length && setOpen(!open)} under={under} />
      <AnimatePresence initial={false}>
        {open && node.kids.length > 0 && (
          <m.ul initial={{ opacity: 0, scaleY: 0.6 }} animate={{ opacity: 1, scaleY: 1 }} exit={{ opacity: 0, scaleY: 0.6 }} style={{ originY: 0 }} transition={{ duration: 0.28 }}>
            {node.kids.map((k, i) => <Branch key={k.p.id} node={k} index={i} />)}
          </m.ul>
        )}
      </AnimatePresence>
    </li>
  );
}

/** Several people on the top level: they sit side by side on one bar, and the people under any of them form one tree below the bar. */
function TopRow({ roots }: { roots: Node[] }) {
  const [open, setOpen] = useState(true);
  const kids = roots.flatMap((r) => r.kids);
  const under = kids.reduce((s, k) => s + 1 + count(k), 0);
  return (
    <ul className="mx-auto w-max">
      <li>
        <div className="relative z-10 flex items-start gap-4 rounded-card border-2 border-dashed border-line-strong/50 bg-surface-2/40 px-4 pb-4 pt-8">
          {roots.map((r, i) => <Card key={r.p.id} node={r} index={i} open={open} under={count(r)} onToggle={() => kids.length && setOpen(!open)} />)}
          {kids.length > 0 && <span className="absolute -bottom-2.5 left-1/2 grid min-w-6 -translate-x-1/2 place-items-center rounded-full bg-surface px-1.5 text-[11px] font-semibold text-fg-muted ring-1 ring-line">{open ? under : `+${under}`}</span>}
        </div>
        <AnimatePresence initial={false}>
          {open && kids.length > 0 && (
            <m.ul initial={{ opacity: 0, scaleY: 0.6 }} animate={{ opacity: 1, scaleY: 1 }} exit={{ opacity: 0, scaleY: 0.6 }} style={{ originY: 0 }} transition={{ duration: 0.28 }}>
              {kids.map((k, i) => <Branch key={k.p.id} node={k} index={i} />)}
            </m.ul>
          )}
        </AnimatePresence>
      </li>
    </ul>
  );
}

/**
 * The team as a tree, top down, with connecting lines. It builds itself level by level; click a person to fold or unfold the people under them.
 * Delays escalate to the level directly above, so the lines are also the escalation path.
 */
export default function HierarchyTree({ levels, className }: { levels: TreeLevel[]; className?: string }) {
  const roots = useMemo(() => build(levels), [levels]);
  if (roots.length === 0) return <p className="rounded-card border border-dashed border-line p-6 text-center text-small text-fg-muted">Nobody is on this team yet.</p>;
  return (
    <div className={cn("org-tree overflow-x-auto px-2 pb-6 pt-8", className)} role="tree" aria-label="Team hierarchy">
      {roots.length === 1 ? <ul className="mx-auto w-max"><Branch node={roots[0]} index={0} /></ul> : <TopRow roots={roots} />}
    </div>
  );
}
