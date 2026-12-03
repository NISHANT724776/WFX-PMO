"use client";

import { ChevronDown, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuickAdd, type QType } from "@/components/QuickAdd";

/** What each project tab adds: the first is the main button, the rest are in its menu. */
export const TAB_ADDS: Record<string, QType[]> = {
  Summary: ["task", "milestone", "pending", "risk", "issue", "file"],
  Dashboard: ["task", "weekly", "pending", "risk", "issue"],
  Plan: ["task", "milestone", "phase", "dependency", "weekly"],
  Delivery: ["delivery", "requirement", "helpdesk", "gap", "discussion", "scope", "activity"],
  Pending: ["pending", "dependency"],
  Register: ["risk", "issue", "decision", "assumption"],
  UAT: ["uat", "defect"],
  "Reports & integrations": ["integration", "report"],
  Files: ["file"],
  Chat: ["activity", "file"],
  Archive: [],
};

/** The record view inside a tab that shows a newly added item, so the tab opens on it. */
export const SUB_FOR: Partial<Record<QType, string>> = {
  delivery: "delivery-items", requirement: "requirements", helpdesk: "helpdesk-items", gap: "gap-specifications", discussion: "discussions", scope: "scope-decisions", activity: "action-items",
  uat: "uat-scenarios", defect: "uat-defects", integration: "integration-items", report: "report-items",
};

/** The Add button at the end of the project's tab bar: the same place and look on every tab. */
export default function TabAdd({ tab }: { tab: string }) {
  const { open, labelOf } = useQuickAdd();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [menu]);
  const list = TAB_ADDS[tab] ?? [];
  const main = list[0];
  return (
    <div ref={ref} className="relative mb-1.5 flex shrink-0 items-stretch print:hidden">
      <button type="button" onClick={() => (main ? open(main) : open())} title={main ? `Add a ${labelOf(main).toLowerCase()} to this project` : "Add something to this project"}
        className="inline-flex h-8 items-center gap-1 rounded-l-btn bg-primary pl-2.5 pr-3 text-small font-semibold text-brand-on shadow-sm transition-colors hover:bg-primary/90">
        <Plus className="size-4" aria-hidden="true" />{main ? labelOf(main) : "Add"}
      </button>
      <button type="button" aria-label="More things to add" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}
        className="inline-flex h-8 items-center rounded-r-btn border-l border-white/25 bg-primary px-1.5 text-brand-on shadow-sm transition-colors hover:bg-primary/90">
        <ChevronDown className="size-4" aria-hidden="true" />
      </button>
      {menu && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-1 w-56 overflow-hidden rounded-card border border-line bg-surface py-1 shadow-pop">
          {list.slice(1).map((t) => (
            <button key={t} role="menuitem" type="button" onClick={() => { setMenu(false); open(t); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-small text-fg hover:bg-surface-2">
              <Plus className="size-3.5 text-fg-muted" aria-hidden="true" />{labelOf(t)}
            </button>
          ))}
          {list.length > 1 && <div className="my-1 border-t border-line" />}
          <button role="menuitem" type="button" onClick={() => { setMenu(false); open(); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-small text-fg-muted hover:bg-surface-2">Something else…</button>
        </div>
      )}
    </div>
  );
}
