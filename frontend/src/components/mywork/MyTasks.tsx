"use client";

import { CheckCircle2, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Bucket = "overdue" | "today" | "upcoming" | "later" | "nodate";
type Item = { id: string; title: string; kind: string; parent_id: string | null; project: { id: string; code: string; name: string }; phase_name: string | null; status: string | null; status_category: string | null; is_closed: boolean; start: string | null; finish: string | null; overdue: boolean; days_late: number; bucket: Bucket; roles: string[] };
type Res = { as_of: string; counts: Record<Bucket, number>; total: number; items: Item[] };

const BUCKETS: { key: Bucket; label: string; hint: string; tone: string }[] = [
  { key: "overdue", label: "Overdue", hint: "Past their date. Start here.", tone: "bg-danger-soft text-danger" },
  { key: "today", label: "Today", hint: "Due today", tone: "bg-warning-soft text-warning" },
  { key: "upcoming", label: "Next 7 days", hint: "Coming up this week", tone: "bg-info-soft text-info" },
  { key: "later", label: "Later", hint: "Dated further out", tone: "bg-lavender-soft text-primary" },
  { key: "nodate", label: "No date", hint: "Set a date so it can be tracked", tone: "bg-surface-3 text-fg-muted" },
];
const ROLE: Record<string, string> = { responsible: "Responsible", notification: "Following", assigned: "Assigned" };

function when(i: Item, asOf: string): string {
  if (i.overdue) return `${i.days_late} day${i.days_late === 1 ? "" : "s"} late`;
  if (!i.finish) return "No date";
  const d = Math.round((Date.parse(`${i.finish}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / 864e5);
  return d <= 0 ? "Today" : d === 1 ? "Tomorrow" : `In ${d} days`;
}

/** Everything that is mine, across every project, grouped by when it is due. Click a task to open it in its plan. */
export default function MyTasks() {
  const router = useRouter();
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [bucket, setBucket] = useState<Bucket | "all">("all");
  const [project, setProject] = useState("");
  const [role, setRole] = useState("");
  const [q, setQ] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setRes(null);
    api<Res>(`/my/tasks${done ? "?include_done=true" : ""}`).then((r) => { if (live) { setRes(r); setErr(null); } }).catch((e) => { if (live) setErr(e instanceof Error ? e.message : "Could not load your tasks"); });
    return () => { live = false; };
  }, [done, tick]);

  const projects = useMemo(() => { const m = new Map<string, string>(); res?.items.forEach((i) => m.set(i.project.id, `${i.project.code} · ${i.project.name}`)); return [...m]; }, [res]);
  const shown = useMemo(() => (res?.items ?? []).filter((i) =>
    (bucket === "all" || i.bucket === bucket) && (!project || i.project.id === project) && (!role || i.roles.includes(role)) && (!q.trim() || `${i.title} ${i.project.code} ${i.phase_name ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [res, bucket, project, role, q]);

  if (err) return <ErrorState description={err} onRetry={() => setTick((n) => n + 1)} />;

  return (
    <PageContainer title="My tasks" description="Everything that is yours, across every project, in the order it needs you." breadcrumbs={[{ label: "My tasks" }]}>
      {!res ? (
        <div className="space-y-3" role="status" aria-label="Loading your tasks"><div className="grid gap-3 sm:grid-cols-5">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-64" /></div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Filter by when it is due">
            {BUCKETS.map((b) => (
              <button key={b.key} type="button" aria-pressed={bucket === b.key} onClick={() => setBucket(bucket === b.key ? "all" : b.key)}
                className={cn("wfx-tile px-4 py-3.5 text-left transition-shadow", bucket === b.key && "ring-2 ring-brand")}>
                <span className="text-3xl font-normal leading-none"><span className="tabular">{res.counts[b.key]}</span></span>
                <span className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{b.label}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my tasks" aria-label="Search my tasks" className="h-10 w-64 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 pl-9 pr-3 text-small text-fg outline-none focus:border-brand" /></div>
            <select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)} className="h-10 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg"><option value="">All projects</option>{projects.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
            <select aria-label="My role" value={role} onChange={(e) => setRole(e.target.value)} className="h-10 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg"><option value="">Any role</option><option value="responsible">I am responsible</option><option value="notification">I am following</option><option value="assigned">Assigned to me</option></select>
            <label className="flex items-center gap-2 text-small text-fg-muted"><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />Show completed</label>
            <span className="ml-auto text-small text-fg-muted" aria-live="polite">{shown.length} of {res.total} task{res.total === 1 ? "" : "s"}</span>
          </div>

          {res.total === 0 ? (
            <EmptyState title="Nothing is assigned to you" description="When someone makes you responsible for a task, or adds you to follow one, it shows up here with its due date." actionLabel="Open the projects" onAction={() => router.push("/projects")} />
          ) : shown.length === 0 ? (
            <EmptyState title="No task matches" description="Try a different filter, or clear the search." actionLabel="Clear filters" onAction={() => { setBucket("all"); setProject(""); setRole(""); setQ(""); }} />
          ) : (
            BUCKETS.map((b) => {
              const rows = shown.filter((i) => i.bucket === b.key);
              if (!rows.length) return null;
              return (
                <section key={b.key} aria-label={b.label} className="rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
                  <header className="flex flex-wrap items-center gap-3 border-b-[1.5px] border-line px-5 py-3">
                    <span className={cn("rounded-chip px-2.5 py-0.5 text-caption font-semibold", b.tone)}>{b.label}</span>
                    <span className="text-small text-fg-muted">{b.hint}</span><span className="ml-auto text-small font-medium tabular">{rows.length}</span>
                  </header>
                  <ul>
                    {rows.map((i, n) => (
                      <li key={i.id} className="wfx-row border-b border-line/70 last:border-0" style={{ animationDelay: `${Math.min(n, 10) * 25}ms` }}>
                        <Link href={`/projects/${i.project.id}?tab=Plan&task=${i.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-brand/[0.04] focus-visible:outline-none focus-visible:shadow-glow">
                          <CheckCircle2 className={cn("size-5 shrink-0", i.is_closed ? "text-success" : "text-line-strong")} aria-hidden="true" />
                          <span className="min-w-0 flex-1"><span className={cn("block truncate text-body font-medium", i.is_closed && "text-fg-muted line-through")}>{i.kind === "milestone" ? "◆ " : ""}{i.title}</span>
                            <span className="block truncate text-small text-fg-muted">{i.phase_name ?? "No milestone"}{i.status ? ` · ${i.status}` : ""}</span></span>
                          <Badge tone="brand">{i.project.code}</Badge>
                          {i.roles.map((r) => <Badge key={r} tone="neutral">{ROLE[r] ?? r}</Badge>)}
                          <span className={cn("w-28 shrink-0 text-right text-small", i.overdue ? "font-semibold text-danger" : "text-fg-muted")}><span className="block">{when(i, res.as_of)}</span>{i.finish && <span className="block text-caption">{fmt(i.finish)}</span>}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </div>
      )}
    </PageContainer>
  );
}
