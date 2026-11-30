"use client";

import { ArrowUp, Crown } from "lucide-react";
import { cn } from "@/lib/cn";

export type TreePerson = { id: string; full_name: string; designation?: string | null; is_owner?: boolean };
export type TreeLevel = { id?: string; name: string; members: TreePerson[] };

const COLORS = ["#f4b860", "#7cb7a8", "#8f8cf0", "#f2c25a", "#a5b8c9", "#9fd3c7", "#c9b29a", "#b99ad8", "#e0a96d"];
const colorOf = (s: string) => COLORS[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";

function Person({ p, level }: { p: TreePerson; level: string }) {
  return (
    <li className="flex min-w-0 items-center gap-3 rounded-card border-[1.5px] border-card-edge bg-surface px-3 py-2.5 shadow-card">
      <span className="grid size-10 shrink-0 place-items-center rounded-full text-small font-semibold text-white" style={{ background: colorOf(p.full_name) }} aria-hidden="true">{initials(p.full_name)}</span>
      <span className="min-w-0 flex-1">
        <b className="flex items-center gap-1 truncate text-body text-fg">{p.full_name}{p.is_owner && <Crown className="size-3.5 shrink-0 text-warning" aria-label="Project owner" />}</b>
        <small className="block truncate text-caption text-fg-muted">{p.designation || level}</small>
      </span>
    </li>
  );
}

/**
 * The team as an org chart, top down. Each level is a band; the arrow between two bands says what happens when work is late:
 * it is escalated to the level directly above, and the people there are told by notification and e-mail.
 */
export default function HierarchyTree({ levels, className }: { levels: TreeLevel[]; className?: string }) {
  const filled = levels.filter((l) => l.members.length > 0);
  if (filled.length === 0) return <p className="rounded-card border border-dashed border-line p-6 text-center text-small text-fg-muted">Nobody is on this team yet.</p>;
  return (
    <ol className={cn("mx-auto flex max-w-3xl flex-col items-stretch", className)} aria-label="Team hierarchy">
      {filled.map((l, i) => {
        const above = filled[i - 1];
        return (
          <li key={l.id ?? l.name} className="flex flex-col items-stretch">
            {above && (
              <div className="flex flex-col items-center py-1.5" aria-hidden={false}>
                <span className="h-3 w-px bg-line-strong" aria-hidden="true" />
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1 text-caption text-fg-muted">
                  <ArrowUp className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span className="truncate">Delays here are escalated to <b className="text-fg">{above.name}</b>: {above.members.map((m) => m.full_name).join(", ")}</span>
                </span>
                <span className="h-3 w-px bg-line-strong" aria-hidden="true" />
              </div>
            )}
            <section aria-label={`Level ${i + 1}: ${l.name}`} className="rounded-card border border-line bg-surface-2/50 p-3">
              <header className="mb-2 flex items-center gap-2 text-small">
                <span className="grid size-6 place-items-center rounded-full bg-primary text-caption font-semibold text-brand-on">{i + 1}</span>
                <b className="text-fg">{l.name}</b>
                <span className="text-fg-subtle">{l.members.length} {l.members.length === 1 ? "person" : "people"}</span>
                {i === 0 && <span className="ml-auto text-caption text-fg-subtle">Top of the team</span>}
              </header>
              <ul className="grid gap-2 sm:grid-cols-2">{l.members.map((m) => <Person key={m.id} p={m} level={l.name} />)}</ul>
            </section>
          </li>
        );
      })}
    </ol>
  );
}
