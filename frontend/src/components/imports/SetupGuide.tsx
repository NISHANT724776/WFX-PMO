"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { api, qs, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Step = { n: number; title: string; text: string; done: boolean; icon: IconName; action: { label: string; href?: string; onClick?: () => void } };

/** The four steps from an empty system to a working project, with each step ticked from what actually exists. */
export default function SetupGuide({ onMasters, onWorkbook }: { onMasters: () => void; onWorkbook: () => void }) {
  const { can } = useAuth();
  const [s, setS] = useState<{ masters: number; projects: number; planned: number; firstProject: string | null } | null>(null);

  const [tick, setTick] = useState(0);
  useEffect(() => { const f = () => setTick((t) => t + 1); window.addEventListener("wfx-setup-changed", f); return () => window.removeEventListener("wfx-setup-changed", f); }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const count = (p: string) => api<Page<Row>>(`${p}${qs({ size: 1 })}`).then((r) => r.total).catch(() => 0);
      const [c, p, l] = await Promise.all([count("/customers"), count("/products"), count("/locations")]);
      const projects = await api<Page<Row>>(`/projects${qs({ size: 50 })}`).catch(() => ({ items: [] as Row[], total: 0 }));
      let planned = 0;
      for (const pr of projects.items.slice(0, 20)) {
        const r = await api<{ total: number }>(`/projects/${pr.id}/work-items${qs({ size: 1 })}`).catch(() => ({ total: 0 }));
        if (r.total > 0) { planned = 1; break; }
      }
      if (live) setS({ masters: Math.min(c, p, l), projects: projects.total, planned, firstProject: projects.items[0] ? String(projects.items[0].id) : null });
    })();
    return () => { live = false; };
  }, [tick]);
  if (!s) return null;
  const steps: Step[] = [
    { n: 1, title: "Masters", text: "Customers, products and locations", done: s.masters > 0, icon: "customers", action: can("master:write") ? { label: "Create from Excel", onClick: onMasters } : { label: "Open Master Data", href: "/master/customers" } },
    { n: 2, title: "Project", text: "Pick the customer, products and sites", done: s.projects > 0, icon: "projects", action: { label: "Open Projects", href: "/projects" } },
    { n: 3, title: "Workbook", text: "Plan, trackers, pending items, UAT", done: s.planned > 0, icon: "import", action: { label: "Upload workbook", onClick: onWorkbook } },
    { n: 4, title: "Insights", text: "Dashboards, delays, week plan", done: false, icon: "dashboards", action: s.firstProject ? { label: "Open dashboards", href: `/projects/${s.firstProject}` } : { label: "Needs a project", href: "/projects" } },
  ];
  const current = steps.find((x) => !x.done)?.n ?? 4;
  return (
    <ol className="mb-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Setup steps">
      {steps.map((x, i) => (
        <li key={x.n} style={{ animationDelay: `${i * 60}ms` }} className={`wfx-enter flex flex-col gap-1.5 rounded-xl border p-3 text-sm transition-colors ${x.done ? "border-green-200 bg-green-50/60" : x.n === current ? "border-blue-300 bg-blue-50/60 shadow-sm" : "border-slate-200 bg-white"}`}>
          <div className="flex items-center gap-2">
            <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-semibold ${x.done ? "bg-green-600 text-white" : x.n === current ? "bg-blue-900 text-white" : "bg-slate-200 text-slate-600"}`}>{x.done ? "✓" : x.n}</span>
            <span className="font-semibold text-blue-950">{x.title}</span>
            <Icon name={x.icon} size={15} className="ml-auto text-slate-400" />
          </div>
          <p className="text-xs text-slate-600">{x.text}</p>
          {x.action.href ? <Link href={x.action.href} className="text-xs font-medium text-blue-900 hover:underline">{x.action.label} →</Link> : <button className="w-fit text-xs font-medium text-blue-900 hover:underline" onClick={x.action.onClick}>{x.action.label} →</button>}
        </li>
      ))}
    </ol>
  );
}
