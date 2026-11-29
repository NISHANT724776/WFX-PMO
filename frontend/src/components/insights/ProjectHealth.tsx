"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmt } from "@/lib/plan";
import { Bars, HealthPill, MiniTimeline, PARTY_COLOR, RadarList, type Insight } from "./parts";

/** Health light with its reasons, delay-days by party and the risk radar, shown at the top of a project's Overview. */
export default function ProjectHealth({ projectId }: { projectId: string }) {
  const [d, setD] = useState<Insight | null>(null);
  useEffect(() => { api<Insight>(`/insights/projects/${projectId}`).then(setD).catch(() => setD(null)); }, [projectId]);
  if (!d) return null;
  const h = d.health;
  return (
    <section className="wfx-enter mb-6 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <HealthPill light={h.light} />
        <span className="text-sm text-slate-700">{h.reasons.join(" ")}</span>
        {d.milestones.next && <span className="ml-auto text-xs text-slate-500">Next milestone: <b className="text-slate-700">{d.milestones.next.title}</b> in {d.milestones.next.days} d ({fmt(d.milestones.next.date)})</span>}
      </div>
      <div className="mt-3"><MiniTimeline ins={d} /></div>
      <div className="mt-4 grid gap-5 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-400">Delay-days by who holds the item</h3>
          <Bars unit=" d" rows={d.delay.by_party.map((p) => ({ label: `${p.label} (${p.count})`, value: p.days, color: PARTY_COLOR[p.party] }))} />
          <p className="mt-2 text-[11px] text-slate-400">Days past each due date (plus grace days), added up. Customer-held delays are shown apart from WFX.</p>
        </div>
        <div className="lg:col-span-3">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-400">Risk radar</h3>
          <RadarList items={d.radar} limit={4} empty="No risks found for this project." />
        </div>
      </div>
    </section>
  );
}
