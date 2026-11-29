"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/navigation";
import { cn } from "@/lib/cn";

export type MOption = { value: string; label: string; hint?: string; disabled?: boolean };

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

/** A drop-down where you tick several. The cell shows the first choice and "+2"; nothing is saved until the list closes, then once. */
export default function MultiSelect({ options, value, onCommit, label, disabled, placeholder = "—", className }: {
  options: MOption[]; value: string[]; onCommit: (next: string[]) => unknown; label: string; disabled?: boolean; placeholder?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(value);
  const [q, setQ] = useState("");
  useEffect(() => { if (!open) setDraft(value); }, [value, open]);
  const names = useMemo(() => value.map((v) => options.find((o) => o.value === v)?.label).filter((x): x is string => !!x), [value, options]);
  const shown = options.filter((o) => !q || `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q.toLowerCase()));

  function change(o: boolean) {
    setOpen(o);
    if (o) setQ("");
    else if (!same(draft, value)) void onCommit(draft);
  }
  const toggle = (v: string) => setDraft((d) => (d.includes(v) ? d.filter((x) => x !== v) : [...d, v]));

  const summary = names.length === 0 ? <span className="text-fg-subtle">{placeholder}</span> : <span className="truncate">{names[0]}{names.length > 1 && <span className="ml-1 rounded-full bg-brand-soft px-1.5 text-[10px] font-semibold text-brand-fg">+{names.length - 1}</span>}</span>;
  if (disabled) return <span title={names.join(", ")} className={cn("flex h-7 items-center px-1 text-xs", className)}>{summary}</span>;
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`${label}: ${names.join(", ") || "none"}`} title={names.join(", ") || `Choose ${label.toLowerCase()}`} className={cn("flex h-7 w-full items-center justify-between gap-1 rounded-md px-1 text-left text-xs transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:shadow-glow", open && "bg-surface-2", className)}>
          {summary}<ChevronDown className="size-3 shrink-0 text-fg-subtle opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        {options.length > 6 && <div className="relative mb-2"><Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><input autoFocus aria-label={`Find in ${label}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-8 w-full rounded-ctl border border-line bg-surface pl-7 pr-2 text-small outline-none focus:border-brand" /></div>}
        <ul role="listbox" aria-multiselectable="true" aria-label={label} className="max-h-60 space-y-0.5 overflow-y-auto">
          {shown.length === 0 && <li className="px-2 py-3 text-center text-small text-fg-muted">{options.length === 0 ? "Nobody to choose from yet." : "No match."}</li>}
          {shown.map((o) => {
            const on = draft.includes(o.value);
            return (
              <li key={o.value} role="option" aria-selected={on} aria-disabled={o.disabled}>
                <button type="button" disabled={o.disabled && !on} onClick={() => toggle(o.value)} className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-small transition-colors disabled:opacity-40", on ? "bg-brand-soft text-brand-fg" : "hover:bg-surface-2")}>
                  <span className={cn("grid size-4 shrink-0 place-items-center rounded border transition-colors", on ? "border-brand bg-brand text-brand-on" : "border-line-strong")}>{on && <Check className="size-3" aria-hidden="true" />}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate">{o.label}</span>{o.hint && <span className="block truncate text-caption text-fg-muted">{o.hint}</span>}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-caption text-fg-muted">
          <span>{draft.length} chosen</span>
          <span className="flex gap-3"><button type="button" className="hover:text-fg" onClick={() => setDraft([])}>Clear</button><button type="button" className="font-medium text-brand-fg hover:underline" onClick={() => change(false)}>Done</button></span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
