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
      <div className="mb-4 inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Plan views">
        {SUBS.map((s) => <button key={s.key} role="tab" aria-selected={sub === s.key} onClick={() => setSub(s.key)} className={`whitespace-nowrap rounded-md px-4 py-1 text-sm transition-colors duration-150 ${sub === s.key ? "bg-white font-medium text-blue-950 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>{s.label}</button>)}
      </div>
      {sub === "plan" ? <PlanTab projectId={projectId} products={products} onChanged={onChanged} /> : <Dashboards projectId={projectId} products={products} onChanged={onChanged} kinds={["next-week"]} initialKind="next-week" />}
    </>
  );
}
