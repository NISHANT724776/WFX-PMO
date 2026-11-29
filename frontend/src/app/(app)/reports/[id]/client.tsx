"use client";

import { Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Task = { id: string; title: string; phase: string | null; finish: string | null; days_late: number; who: string | null };
type Sum = {
  as_of: string; health: "green" | "amber" | "red"; health_reasons: string[]; progress: number; go_live: string | null;
  counts: { total: number; done: number; in_progress: number; not_started: number; late: number; due_soon: number };
  late: Task[]; due_soon: Task[]; milestones: { id: string; name: string; total: number; done: number; late: number; finish: string | null; pct: number }[];
  register: Record<string, number>;
};
type Proj = { code: string; name: string; status: string; customer_name?: string | null; start_date: string | null };
const H = { green: ["On track", "#1f7a4a"], amber: ["At risk", "#a2561a"], red: ["Late", "#b33a35"] } as const;

/** A clean one-page status report for a single project: open it and print, or save it as a PDF from the browser. */
export default function StatusReport() {
  const { id } = useParams<{ id: string }>();
  const [s, setS] = useState<Sum | null>(null);
  const [p, setP] = useState<Proj | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api<Sum>(`/projects/${id}/summary`), api<Proj>(`/projects/${id}`)]).then(([a, b]) => { setS(a); setP(b); }).catch((e) => setErr(e instanceof Error ? e.message : "Could not load the report"));
  }, [id]);
  if (err) return <ErrorState description={err} />;
  if (!s || !p) return <Skeleton className="h-96 w-full" />;
  const [label, color] = H[s.health];
  const risks = Object.values(s.register).reduce((a, b) => a + b, 0);
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <Link href="/reports" className="text-small text-primary hover:underline">← All reports</Link>
        <Button onClick={() => window.print()}><Printer className="size-4" aria-hidden />Print or save as PDF</Button>
      </div>
      <article className="rounded-card border-[1.5px] border-card-edge bg-surface p-8 shadow-card print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div><div className="text-small text-fg-muted">Project status report · as of {fmt(s.as_of)}</div><h1 className="text-h1 font-semibold">{p.code} · {p.name}</h1>
            <div className="text-small text-fg-muted">{p.customer_name ? `${p.customer_name} · ` : ""}{p.status}{s.go_live ? ` · Go-live ${fmt(s.go_live)}` : ""}</div></div>
          <div className="text-right"><div className="text-h2 font-semibold" style={{ color }}>{label}</div><div className="text-small text-fg-muted">{s.progress}% complete</div></div>
        </header>
        <p className="mt-4 text-body">{s.health_reasons.join(" · ").replace(/^./, (c) => c.toUpperCase())}. {s.counts.done} of {s.counts.total} tasks are done{s.counts.in_progress ? `, ${s.counts.in_progress} in progress` : ""}{s.counts.not_started ? `, ${s.counts.not_started} not started` : ""}.{risks ? ` ${risks} open risk${risks === 1 ? "" : "s"} or issue${risks === 1 ? "" : "s"}.` : ""}</p>

        <h2 className="mt-6 text-h3 font-semibold">Milestones</h2>
        <table className="mt-2 w-full text-left text-small"><thead><tr className="border-b border-line text-fg-muted"><th className="py-1.5 font-medium">Milestone</th><th className="py-1.5 font-medium">Done</th><th className="py-1.5 font-medium">Ends</th><th className="py-1.5 text-right font-medium">Late</th></tr></thead>
          <tbody className="divide-y divide-line">{s.milestones.map((m) => <tr key={m.id}><td className="py-1.5">{m.name}</td><td className="py-1.5 tabular-nums">{m.done}/{m.total} ({m.pct}%)</td><td className="py-1.5">{m.finish ? fmt(m.finish) : "—"}</td><td className={cn("py-1.5 text-right tabular-nums", m.late && "font-semibold")} style={m.late ? { color: "#b33a35" } : undefined}>{m.late || ""}</td></tr>)}</tbody></table>

        {s.late.length > 0 && (<><h2 className="mt-6 text-h3 font-semibold">Needs attention</h2>
          <ul className="mt-2 space-y-1 text-small">{s.late.map((t) => <li key={t.id}><b>{t.title}</b>{t.phase ? ` (${t.phase})` : ""} — {t.days_late} days late{t.who ? `, ${t.who}` : ""}</li>)}</ul></>)}
        {s.due_soon.length > 0 && (<><h2 className="mt-6 text-h3 font-semibold">Coming up in the next two weeks</h2>
          <ul className="mt-2 space-y-1 text-small">{s.due_soon.map((t) => <li key={t.id}>{fmt(t.finish)} — <b>{t.title}</b>{t.who ? `, ${t.who}` : ""}</li>)}</ul></>)}
      </article>
    </div>
  );
}
