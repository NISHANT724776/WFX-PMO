"use client";

import { AnimatePresence, m } from "motion/react";
import { ChevronDown, Crown } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";

export type TreePerson = { id: string; full_name: string; designation?: string | null; is_owner?: boolean; reports_to?: string | null };
export type TreeLevel = { id?: string; name: string; members: TreePerson[] };

const COLORS = ["#1f2a44", "#2f5a7a", "#3e6b5c", "#4a6488", "#5d5683", "#7a3b3b", "#4a5568", "#2e5e5a"];
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

function Person({ p, level, color, delay }: { p: TreePerson; level: string; color: string; delay: number }) {
  return (
    <m.div initial={{ opacity: 0, scale: 0.85, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 22, delay }} whileHover={{ y: -3 }}
      className="relative flex w-44 flex-col items-center gap-1 rounded-card border-[1.5px] bg-surface px-3 pb-3 pt-6 text-center shadow-card" style={{ borderColor: `color-mix(in srgb, ${color} 45%, var(--line))` }}>
      <span className="absolute -top-5 grid size-10 place-items-center rounded-full text-small font-semibold text-white shadow-card ring-4 ring-surface" style={{ background: color }} aria-hidden="true">{initials(p.full_name)}</span>
      <b className="flex max-w-full items-center justify-center gap-1 text-body leading-tight text-fg"><span className="truncate" title={p.full_name}>{p.full_name}</span>{p.is_owner && <Crown className="size-3.5 shrink-0 text-warning" aria-label="Project owner" />}</b>
      <small className="max-w-full truncate text-caption text-fg-muted">{p.designation || level}</small>
    </m.div>
  );
}

/**
 * The team from the top down, one row per level: everyone on the same level sits together in that level's box, and the boxes are joined top to bottom.
 * A late task is escalated to the level directly above. Click a level's name to fold or unfold the levels under it.
 */
export default function HierarchyTree({ levels, className }: { levels: TreeLevel[]; className?: string }) {
  const filled = useMemo(() => levels.filter((l) => l.members.length > 0), [levels]);
  const [foldAt, setFoldAt] = useState<number | null>(null);
  if (filled.length === 0) return <p className="rounded-card border border-dashed border-line p-6 text-center text-small text-fg-muted">Nobody is on this team yet.</p>;
  const shown = foldAt === null ? filled : filled.slice(0, foldAt + 1);
  return (
    <div className={cn("overflow-x-auto px-2 pb-6 pt-4", className)} role="tree" aria-label="Team hierarchy">
      <ol className="mx-auto flex w-max min-w-full flex-col items-center">
        <AnimatePresence initial={false}>
          {shown.map((l, i) => {
            const color = COLORS[i % COLORS.length];
            const below = filled.length - 1 - i;
            const folded = foldAt === i && below > 0;
            return (
              <m.li key={l.id ?? `${l.name}-${i}`} role="treeitem" aria-expanded={below > 0 ? !folded : undefined} initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.25, delay: i * 0.08 }} className="flex flex-col items-center">
                {i > 0 && <span aria-hidden="true" className="h-8 w-0.5 bg-line-strong" />}
                <section className="relative rounded-card border-2 border-dashed px-5 pb-5 pt-3" style={{ borderColor: `color-mix(in srgb, ${color} 35%, var(--line))`, background: `color-mix(in srgb, ${color} 5%, transparent)` }}>
                  <button type="button" disabled={below === 0} onClick={() => setFoldAt(folded ? null : i)} title={below ? (folded ? "Show the levels below" : "Fold the levels below") : undefined}
                    className="mx-auto mb-6 flex items-center gap-1.5 rounded-full px-3 py-0.5 text-[12px] font-semibold disabled:cursor-default" style={{ background: `color-mix(in srgb, ${color} 14%, transparent)`, color }}>
                    {l.name}<span className="font-normal opacity-80">· {l.members.length}</span>{below > 0 && <ChevronDown className={cn("size-3.5 transition-transform", folded && "-rotate-90")} aria-hidden="true" />}
                  </button>
                  <div className="flex flex-wrap justify-center gap-x-4 gap-y-8">
                    {l.members.map((p, j) => <Person key={p.id} p={p} level={l.name} color={color} delay={i * 0.12 + j * 0.04} />)}
                  </div>
                </section>
                {folded && <span className="mt-2 text-caption text-fg-muted">{below} level{below === 1 ? "" : "s"} folded</span>}
              </m.li>
            );
          })}
        </AnimatePresence>
      </ol>
    </div>
  );
}
