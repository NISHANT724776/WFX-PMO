"use client";

import { useState } from "react";
import Dashboards from "@/components/dash/Dashboards";
import PlanTab from "@/components/project/PlanTab";
import type { Row } from "@/lib/api";

const SUBS = [{ key: "plan", label: "Plan" }, { key: "weekly", label: "Weekly plan" }] as const;

/** The Plan tab: the plan itself, and the Weekly plan (what is due this week, next week or next month). */
export default function PlanSection({ projectId, products, onChanged, initialSub = "plan" }: { projectId: string; products: Row[]; onChanged: () => void; initialSub?: "plan" | "weekly" }) {
  const [sub, setSub] = useState<"plan" | "weekly">(initialSub);
  return (
    <>
      <div className="mb-4 inline-flex rounded-lg bg-surface-2 p-0.5" role="tablist" aria-label="Plan views">
        {SUBS.map((s) => <button key={s.key} role="tab" aria-selected={sub === s.key} onClick={() => setSub(s.key)} className={`whitespace-nowrap rounded-ctl px-4 py-1 text-sm transition-colors duration-150 ${sub === s.key ? "bg-surface font-medium text-primary shadow-sm" : "text-fg-muted hover:text-fg"}`}>{s.label}</button>)}
      </div>
      {sub === "plan" ? <PlanTab projectId={projectId} products={products} onChanged={onChanged} /> : <><p className="mb-3 rounded-ctl border border-line bg-surface-2/60 px-3 py-2 text-small text-fg-muted">This week, next week and next month come straight from the Plan and follow it as it changes. Anything you add here yourself stays in the weekly plan and the dashboard; it is not added to the Plan.</p><Dashboards projectId={projectId} products={products} onChanged={onChanged} kinds={["next-week"]} initialKind="next-week" /></>}
    </>
  );
}
