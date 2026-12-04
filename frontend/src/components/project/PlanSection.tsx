"use client";

import { EffortWeek } from "./EffortPanel";
import { useState } from "react";
import Dashboards from "@/components/dash/Dashboards";
import PlanTab from "@/components/project/PlanTab";
import type { Row } from "@/lib/api";

const SUBS = [{ key: "plan", label: "Plan" }, { key: "weekly", label: "Weekly plan" }] as const;

/** The Plan tab: the plan itself, and the Weekly plan (what is due this week, next week or next month). */
export default function PlanSection({ projectId, products, onChanged, initialSub = "plan", onTab }: { projectId: string; products: Row[]; onChanged: () => void; initialSub?: "plan" | "weekly"; onTab?: (tab: string) => void }) {
  const [sub, setSub] = useState<"plan" | "weekly">(initialSub);
  return (
    <>
      <div className="mb-4 inline-flex rounded-lg bg-surface-2 p-0.5" role="tablist" aria-label="Plan views">
        {SUBS.map((s) => <button key={s.key} role="tab" aria-selected={sub === s.key} onClick={() => setSub(s.key)} className={`whitespace-nowrap rounded-ctl px-4 py-1 text-sm transition-colors duration-150 ${sub === s.key ? "bg-surface font-medium text-primary shadow-sm" : "text-fg-muted hover:text-fg"}`}>{s.label}</button>)}
      </div>
      {sub === "plan" ? <PlanTab projectId={projectId} products={products} onChanged={onChanged} /> : <><p className="mb-3 rounded-ctl border border-line bg-surface-2/60 px-3 py-2 text-small text-fg-muted">The weekly plan is built from the Plan, the trackers, Pending, Delivered, UAT and Reports & integrations, and follows them as they change. Activities you add here yourself stay on the weekly plan; one put on the week from a plan task follows that task, so finishing it on the Plan finishes it here too.</p><EffortWeek projectId={projectId} /><Dashboards projectId={projectId} products={products} onChanged={onChanged} kinds={["next-week"]} initialKind="next-week" onTab={onTab} /></>}
    </>
  );
}
