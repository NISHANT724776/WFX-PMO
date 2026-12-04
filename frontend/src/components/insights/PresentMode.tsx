"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { fmt } from "@/lib/plan";
import { Bars, Columns, Donut, HealthPill, MiniTimeline, PARTY_COLOR, type Portfolio } from "./parts";

/** Full-screen, read-only slides for a meeting. Arrow keys / space move, Esc leaves, and it advances by itself unless paused. */
export default function PresentMode({ data, onClose }: { data: Portfolio; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [auto, setAuto] = useState(true);
  const t = data.totals;
  const slides = [
    { title: "Portfolio at a glance", body: (
      <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
        {[["Projects", t.projects], ["On track", t.green], ["At risk", t.amber], ["Off track", t.red], ["Progress", `${t.progress_pct ?? 0}%`], ["Late items", t.delayed], ["Open items", t.open], ["Milestones overdue", t.milestones_overdue]].map(([l, v]) => (
          <div key={String(l)} className="rounded-2xl bg-white/10 p-6"><div className="text-5xl font-semibold tabular-nums">{v}</div><div className="mt-2 text-sm text-blue-100">{l}</div></div>
        ))}
      </div>) },
    { title: "Phases and ageing", body: (
      <div className="grid items-center gap-10 md:grid-cols-2">
        <div className="rounded-2xl bg-white p-6 text-slate-800"><Donut data={data.charts.phase_states} centre={`${t.progress_pct ?? 0}%`} /></div>
        <div className="rounded-2xl bg-white p-6 text-slate-800"><div className="mb-3 text-sm font-semibold text-blue-950">Late items by age</div><Columns rows={data.charts.ageing.map((a) => ({ label: a.bucket, value: a.count }))} /></div>
      </div>) },
    { title: "Delay-days: Customer vs WFX", body: (
      <div className="mx-auto max-w-2xl rounded-2xl bg-white p-8 text-slate-800"><Bars unit=" d" rows={data.charts.delay_days_by_party.map((d) => ({ label: `${d.label} (${d.count} items)`, value: d.days, color: PARTY_COLOR[d.party] }))} /></div>) },
    { title: "Project health", body: (
      <div className="space-y-2">
        {data.projects.slice(0, 8).map((p) => (
          <div key={p.project.id} className="grid grid-cols-[10rem_8rem_1fr_6rem] items-center gap-4 rounded-xl bg-white px-4 py-3 text-slate-800">
            <div className="truncate font-semibold text-blue-950">{p.project.code}</div><HealthPill light={p.health.light} /><MiniTimeline ins={p} /><div className="text-right text-sm tabular-nums">{p.progress.pct ?? 0}% · {p.health.delayed} late</div>
          </div>
        ))}
      </div>) },
    { title: "Needs attention", body: (
      <ul className="space-y-2">
        {data.radar.slice(0, 6).map((r) => <li key={`${r.project_id}${r.id}`} className="rounded-xl bg-white px-4 py-3 text-slate-800"><span className="mr-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-800">{r.severity}</span><b>{r.project}</b> · {r.title}</li>)}
        {!data.radar.length && <li className="rounded-xl bg-white px-4 py-3 text-slate-800">No risks found.</li>}
      </ul>) },
  ];
  const n = slides.length;

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); setI((x) => (x + 1) % n); }
      else if (e.key === "ArrowLeft") setI((x) => (x - 1 + n) % n);
    };
    window.addEventListener("keydown", key);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = prev; };
  }, [n, onClose]);
  useEffect(() => { if (!auto) return; const id = setInterval(() => setI((x) => (x + 1) % n), 9000); return () => clearInterval(id); }, [auto, n]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Presentation" className="fixed inset-0 z-[90] flex flex-col bg-gradient-to-br from-blue-950 via-blue-950 to-blue-800 p-8 text-white">
      <div className="flex items-center gap-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/15 text-sm font-bold">W</span>
        <div><div className="text-xs uppercase tracking-wider text-blue-200">WFX Flow · as of {fmt(data.as_of)}</div><h2 className="text-2xl font-semibold tracking-tight">{slides[i].title}</h2></div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setAuto((a) => !a)} className="rounded-md bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20">{auto ? "Pause" : "Auto-play"}</button>
          <button onClick={onClose} aria-label="Exit presentation" className="rounded-md bg-white/10 p-2 hover:bg-white/20"><Icon name="close" size={16} /></button>
        </div>
      </div>
      <div key={i} className="wfx-enter mt-8 flex-1 overflow-y-auto">{slides[i].body}</div>
      <div className="mt-4 flex items-center justify-center gap-2">
        {slides.map((_, k) => <button key={k} onClick={() => setI(k)} aria-label={`Slide ${k + 1}`} className={`h-2 rounded-full transition-all ${k === i ? "w-8 bg-white" : "w-2 bg-white/40 hover:bg-white/60"}`} />)}
        <span className="ml-3 text-xs text-blue-200">← → to move · Esc to exit</span>
      </div>
    </div>
  );
}
