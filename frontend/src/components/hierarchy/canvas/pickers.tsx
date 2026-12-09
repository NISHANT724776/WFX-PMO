"use client";

import { Check, Search, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/navigation";
import { cn } from "@/lib/cn";
import { initials } from "./model";

export type PickPerson = { id: string; name: string; designation?: string | null };

/**
 * Pick one or more people to put under a box, in one step. Someone who is already in the tree is not copied: they are linked to this team as a
 * member, which is what "one person, one box" means in practice. The list says so before you add them.
 */
export function PeoplePicker({ people, placedIn, linkedHere, onAdd, children, align = "start" }: {
  people: PickPerson[]; placedIn: Map<string, string>; linkedHere: Set<string>; onAdd: (ids: string[]) => void; children: React.ReactNode; align?: "start" | "center" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return people.filter((p) => !s || p.name.toLowerCase().includes(s) || (p.designation ?? "").toLowerCase().includes(s)).slice(0, 80);
  }, [people, q]);
  const toggle = (id: string) => setPicked((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));
  const links = picked.filter((id) => placedIn.has(id)).length;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setQ(""); setPicked([]); } }}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-80 p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="border-b border-line p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people by name or role…" aria-label="Search people"
              className="h-9 w-full rounded-md border border-line bg-surface pl-8 pr-2 text-small outline-none focus:border-primary" />
          </div>
        </div>
        <ul className="max-h-72 overflow-y-auto p-1" role="listbox" aria-multiselectable="true" aria-label="People">
          {list.length === 0 && <li className="px-2 py-3 text-center text-small text-fg-muted">Nobody matches.</li>}
          {list.map((p) => {
            const on = picked.includes(p.id), here = linkedHere.has(p.id), where = placedIn.get(p.id);
            return (
              <li key={p.id}>
                <button type="button" role="option" aria-selected={on} disabled={here} onClick={() => toggle(p.id)}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-2 disabled:opacity-45 disabled:hover:bg-transparent", on && "bg-brand-soft")}>
                  <span className={cn("grid size-4 shrink-0 place-items-center rounded border", on ? "border-primary bg-primary text-white" : "border-line-strong")}>{on && <Check className="size-3" />}</span>
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-[10px] font-semibold">{initials(p.name)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-small font-medium">{p.name}</span>
                    <span className="block truncate text-[11px] text-fg-muted">
                      {here ? "Already in this team" : where ? `In ${where} · will join as a member` : p.designation || " "}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between gap-2 border-t border-line p-2">
          <span className="text-[11px] text-fg-muted">{picked.length ? `${picked.length} picked${links ? `, ${links} as member${links === 1 ? "" : "s"}` : ""}` : "Pick one or more"}</span>
          <Button size="sm" disabled={!picked.length} onClick={() => { onAdd(picked); setOpen(false); setPicked([]); setQ(""); }}>
            <Users className="size-4" />Add {picked.length || ""}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** For a person: pick the other teams they also work in. Each pick is a membership link; their place in the hierarchy does not change. */
export function TeamPicker({ teams, onPick, children }: { teams: { key: string; name: string; path: string }[]; onPick: (key: string) => void; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const list = teams.filter((t) => !q.trim() || `${t.name} ${t.path}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0" onOpenAutoFocus={(e) => e.preventDefault()}>
        <p className="px-3 pt-2.5 text-[11px] text-fg-muted">They stay where they are in the hierarchy and also show as a member of the team you pick.</p>
        <div className="p-2">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search teams…" aria-label="Search teams"
            className="h-9 w-full rounded-md border border-line bg-surface px-2 text-small outline-none focus:border-primary" />
        </div>
        <ul className="max-h-64 overflow-y-auto p-1 pt-0">
          {list.length === 0 && <li className="px-2 py-3 text-center text-small text-fg-muted">No other team to add them to.</li>}
          {list.map((t) => (
            <li key={t.key}>
              <button type="button" onClick={() => { onPick(t.key); setOpen(false); }} className="w-full rounded-md px-2 py-1.5 text-left hover:bg-surface-2">
                <span className="block truncate text-small font-medium">{t.name}</span>
                {t.path && <span className="block truncate text-[11px] text-fg-muted">{t.path}</span>}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
