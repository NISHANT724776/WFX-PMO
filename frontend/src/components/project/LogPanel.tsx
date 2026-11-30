"use client";

import { ArrowRight, Download, History, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/overlays";
import { BodyPortal } from "@/components/ui/portal";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";

type Entry = { id: string; at: string; who: string; email: string | null; area: string; area_label: string; entity_label: string; entity_id: string | null; title: string | null; line: string | null; grid: string | null; action: string; summary: string; changes: { label: string; from: string; to: string }[]; text: string | null; link: string };
type Res = { items: Entry[]; total: number; page: number; size: number; areas: { key: string; label: string; count: number }[]; people: { email: string; name: string }[] };
const TONE: Record<string, string> = { plan: "bg-lavender-soft text-primary", details: "bg-blue-soft text-primary", approvals: "bg-peach-soft text-primary", delivery: "bg-info-soft text-info", pending: "bg-warning-soft text-warning",
  register: "bg-danger-soft text-danger", rules: "bg-lavender-soft text-primary", uat: "bg-success-soft text-success", reports: "bg-info-soft text-info", trackers: "bg-surface-3 text-fg-muted", files: "bg-surface-3 text-fg-muted", comments: "bg-surface-3 text-fg-muted", project: "bg-peach-soft text-primary" };

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
const exact = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** The standard log: who did what, when, old to new. Used for the whole project (full), for one tab (areas) and for one task's detail grid (entityId). */
export default function LogPanel({ projectId, areas, entityId, actions, full, size = full ? 40 : 12, empty = "Nothing has been changed here yet." }: { projectId: string; areas?: string[]; entityId?: string; actions?: string[]; full?: boolean; size?: number; empty?: string }) {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [meta, setMeta] = useState<Pick<Res, "areas" | "people" | "total"> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pick, setPick] = useState<string[]>([]);
  const [who, setWho] = useState("");
  const [q, setQ] = useState("");
  const [qNow, setQNow] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(false);

  useEffect(() => { const t = setTimeout(() => setQNow(q), 300); return () => clearTimeout(t); }, [q]);
  const params = useMemo(() => {
    const p = new URLSearchParams();
    const a = full ? pick : (areas ?? []);
    if (a.length) p.set("area", a.join(","));
    if (entityId) p.set("entity_id", entityId);
    if (actions?.length) p.set("action", actions.join(","));
    if (who) p.set("who", who);
    if (qNow) p.set("q", qNow);
    if (from) p.set("date_from", from);
    if (to) p.set("date_to", to);
    return p;
  }, [full, pick, areas, entityId, actions, who, qNow, from, to]);
  const key = params.toString();
  useEffect(() => { setPage(1); }, [key]);
  const load = useCallback(async () => {
    try {
      setErr(null);
      const p = new URLSearchParams(params);
      p.set("page", String(page)); p.set("size", String(size));
      const r = await api<Res>(`/projects/${projectId}/log?${p.toString()}`);
      setRows((prev) => (page > 1 && prev ? [...prev, ...r.items] : r.items));
      setMeta({ areas: r.areas, people: r.people, total: r.total });
      setMore(r.page * r.size < r.total);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the log"); }
  }, [params, page, size, projectId]);
  useEffect(() => { void load(); }, [load]);

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!rows) return <Skeleton className="h-40 w-full" />;
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const fld = "h-9 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg outline-none focus:border-brand";

  return (
    <div className="space-y-3">
      {full && meta && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Area">
            <button type="button" onClick={() => setPick([])} aria-pressed={pick.length === 0} className={cn("rounded-full px-3 py-1.5 text-small font-medium", pick.length === 0 ? "bg-primary text-brand-on" : "bg-surface-2 text-fg-muted hover:bg-surface-3")}>All</button>
            {meta.areas.filter((a) => a.count > 0).map((a) => (
              <button key={a.key} type="button" aria-pressed={pick.includes(a.key)} onClick={() => setPick((p) => (p.includes(a.key) ? p.filter((x) => x !== a.key) : [...p, a.key]))}
                className={cn("rounded-full px-3 py-1.5 text-small font-medium", pick.includes(a.key) ? "bg-primary text-brand-on" : "bg-surface-2 text-fg-muted hover:bg-surface-3")}>{a.label} <span className="opacity-70">{a.count}</span></button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the log" aria-label="Search the log" className={cn(fld, "w-60 pl-9")} /></div>
            <select aria-label="Who" value={who} onChange={(e) => setWho(e.target.value)} className={fld}><option value="">Everyone</option>{meta.people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}</select>
            <label className="flex items-center gap-1.5 text-small text-fg-muted">From<input type="date" aria-label="From date" value={from} onChange={(e) => setFrom(e.target.value)} className={fld} /></label>
            <label className="flex items-center gap-1.5 text-small text-fg-muted">To<input type="date" aria-label="To date" value={to} onChange={(e) => setTo(e.target.value)} className={fld} /></label>
            <span className="ml-auto text-small text-fg-muted" aria-live="polite">{meta.total} change{meta.total === 1 ? "" : "s"}</span>
            <Button variant="secondary" size="sm" onClick={() => void downloadFile(`/projects/${projectId}/log?format=csv&${key}`, "project-log.csv")}><Download className="size-4" aria-hidden />Download</Button>
          </div>
        </div>
      )}
      {rows.length === 0 ? <EmptyState title="Nothing to show" description={empty} /> : (
        <ol className="divide-y divide-line rounded-card border-[1.5px] border-card-edge bg-surface">
          {rows.map((e) => {
            const expandable = e.changes.length > 0 || !!e.text;
            return (
              <li key={e.id} className="px-4 py-3">
                <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-lavender-soft text-small font-semibold text-primary" aria-hidden>{e.who.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-body text-fg"><b>{e.who}</b> {e.summary}{e.title && <> · <Link href={e.link} className="font-medium text-primary hover:underline">{e.title}</Link></>}{e.line && <span className="text-fg-muted"> · line “{e.line}”</span>}{e.grid && e.entity_label.includes("detail") && <span className="text-fg-muted"> in {e.grid}</span>}</p>
                    {e.changes.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-small">
                        {(open.has(e.id) ? e.changes : e.changes.slice(0, 2)).map((c, i) => <li key={i} className="flex flex-wrap items-center gap-1.5 text-fg-muted"><span className="font-medium text-fg">{c.label}</span>{c.from && <span className="rounded bg-danger-soft/60 px-1.5 text-danger line-through">{c.from}</span>}{c.from && c.to && <ArrowRight className="size-3" aria-hidden />}{c.to && <span className="rounded bg-success-soft px-1.5 text-success">{c.to}</span>}</li>)}
                      </ul>
                    )}
                    {e.text && <p className="mt-1 text-small text-fg-muted">“{e.text}”</p>}
                    {expandable && e.changes.length > 2 && <button type="button" onClick={() => toggle(e.id)} className="mt-1 text-caption font-medium text-primary hover:underline">{open.has(e.id) ? "Show less" : `Show all ${e.changes.length} changes`}</button>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-right">
                    {full && <Badge tone="neutral" className={cn(TONE[e.area])}>{e.area_label}</Badge>}
                    <time dateTime={e.at} title={exact(e.at)} className="text-small text-fg-muted">{ago(e.at)}</time>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {more && <div className="flex justify-center"><Button variant="secondary" size="sm" onClick={() => setPage((p) => p + 1)}>Show more</Button></div>}
    </div>
  );
}

/** The "Activity log" button that floats over every tab. It opens that tab's own log in a side panel, so the log is always one click away and never takes space on the page. */
export function FloatingLog({ projectId, label, areas, actions }: { projectId: string; label: string; areas?: string[]; actions?: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <BodyPortal><button type="button" onClick={() => setOpen(true)} aria-label={`Activity log of ${label}`} className="brand-gradient fixed bottom-6 right-6 z-[var(--z-header)] inline-flex h-12 items-center gap-2 rounded-full px-5 text-body font-medium text-brand-on shadow-pop transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:shadow-glow print:hidden"><History className="size-[18px]" aria-hidden />Activity log</button></BodyPortal>
      <Drawer open={open} onOpenChange={setOpen} title="Activity log" description={`Who changed what in ${label}, and when.`} width="max-w-xl">
        {open && <div className="p-5"><LogPanel projectId={projectId} areas={areas} actions={actions} full empty={`Nothing has been changed in ${label} yet.`} /></div>}
      </Drawer>
    </>
  );
}

/** A tab's own history, folded away until asked for. */
export function TabHistory({ projectId, label, areas, actions }: { projectId: string; label: string; areas?: string[]; actions?: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={`History of ${label}`} className="mt-8 border-t border-line pt-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-2 rounded-full bg-surface-2 px-4 py-2 text-small font-medium text-fg hover:bg-surface-3"><History className="size-4" aria-hidden />{open ? "Hide" : "Show"} the log of {label}</button>
      {open && <div className="mt-3"><LogPanel projectId={projectId} areas={areas} actions={actions} empty={`Nothing has been changed in ${label} yet.`} /></div>}
    </section>
  );
}
