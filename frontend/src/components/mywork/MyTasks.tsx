"use client";

import { CalendarPlus, CheckCircle2, Copy, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { DecideBar, type Approval } from "@/components/project/ApprovalsPanel";
import { cn } from "@/lib/cn";
import { fmt } from "@/lib/plan";

type Bucket = "overdue" | "today" | "upcoming" | "later" | "nodate";
type Item = { id: string; title: string; kind: string; parent_id: string | null; project: { id: string; code: string; name: string }; phase_name: string | null; status: string | null; status_category: string | null; is_closed: boolean; start: string | null; finish: string | null; overdue: boolean; days_late: number; bucket: Bucket; roles: string[] };
type Extra = { waiting_count?: number; waiting?: string[]; status_category?: string | null };
type Res = { as_of: string; counts: Record<Bucket, number>; total: number; items: (Item & Extra)[] };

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

/** A private link that puts my dated tasks into Outlook or Google Calendar. Anyone holding the link sees those tasks, so it can be replaced. */
function CalendarLink() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function show() { setOpen(true); if (!url) try { setUrl((await api<{ url: string }>("/calendar-feed")).url); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not get the link"); } }
  async function renew() {
    if (!window.confirm("Make a new link? The old one stops working, so calendars using it must be set up again.")) return;
    setBusy(true);
    try { setUrl((await api<{ url: string }>("/calendar-feed/reset", { method: "POST" })).url); toast.success("New link ready."); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not make a new link"); } finally { setBusy(false); }
  }
  return (
    <>
      <Button variant="secondary" onClick={() => void show()}><CalendarPlus className="size-4" aria-hidden="true" />Add to my calendar</Button>
      {open && (
        <Dialog open onOpenChange={(o) => { if (!o) setOpen(false); }}>
          <DialogContent title="Add my tasks to my calendar" description="Your dated tasks appear as all-day events and update by themselves." className="max-w-xl">
            <div className="space-y-3 text-small">
              <label className="block font-medium">Your private link
                <span className="mt-1 flex gap-2"><input readOnly value={url ?? "Getting your link…"} onFocus={(e) => e.currentTarget.select()} className="h-10 min-w-0 flex-1 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg" aria-label="Calendar link" />
                  <Button disabled={!url} onClick={() => { if (url) void navigator.clipboard?.writeText(url).then(() => toast.success("Link copied."), () => toast.error("Could not copy. Select the link and copy it.")); }}><Copy className="size-4" aria-hidden="true" />Copy</Button></span></label>
              <ol className="list-decimal space-y-1 pl-5 text-fg-muted">
                <li><b className="text-fg">Outlook:</b> Add calendar, then Subscribe from web, and paste the link.</li>
                <li><b className="text-fg">Google Calendar:</b> Other calendars, then From URL, and paste the link.</li>
                <li>Calendar apps refresh it every few hours, so a change in the plan can take a while to show.</li>
              </ol>
              <p className="rounded-ctl bg-warning-soft px-3 py-2 text-warning">Keep this link to yourself: anyone who has it can see your task names and dates.</p>
              <div className="flex justify-between gap-2"><Button variant="ghost" loading={busy} onClick={() => void renew()}>Make a new link</Button><Button variant="ghost" onClick={() => setOpen(false)}>Close</Button></div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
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
  const toast = useToast();
  const [mode, setMode] = useState<"list" | "week">("list");
  const [weekAt, setWeekAt] = useState(0); // weeks from this one
  const [blockFor, setBlockFor] = useState<(Item & Extra) | null>(null);
  const [reason, setReason] = useState("");
  async function setBlocked(i: Item & Extra, why?: string) {
    try {
      await api(`/projects/${i.project.id}/my-work/${i.id}`, { method: "PATCH", body: why ? { status: "blocked", reason: why } : { status: "in_progress" } });
      toast.success(why ? "Marked as blocked. The people who follow this task have been told." : "Unblocked.");
      setBlockFor(null); setReason(""); setTick((n) => n + 1);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not update the task"); }
  }
  async function markDone(i: Item) {
    try { await api(`/projects/${i.project.id}/my-work/${i.id}`, { method: "PATCH", body: { status: "done", percent_complete: 100 } }); toast.success(`Marked done: ${i.title}`); setTick((n) => n + 1); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not update the task"); }
  }
  const [rows, setRows] = useState<{ items: { row_id: string; item: string | null; planned: string | null; status: string | null; done: boolean; task_id: string; task: string; project: { id: string; code: string } }[]; open: number } | null>(null);
  useEffect(() => { api<NonNullable<typeof rows>>("/my/detail-items").then(setRows).catch(() => setRows(null)); }, [tick]);
  const [appr, setAppr] = useState<{ waiting_for_me: Approval[]; asked_by_me: Approval[] } | null>(null);
  const loadAppr = () => api<NonNullable<typeof appr>>("/my/approvals").then(setAppr).catch(() => setAppr(null));
  useEffect(() => { void loadAppr(); }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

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
    <PageContainer title="My tasks" description="Everything that is yours, across every project, in the order it needs you." breadcrumbs={[{ label: "My tasks" }]} actions={<CalendarLink />}>
      {!res ? (
        <div className="space-y-3" role="status" aria-label="Loading your tasks"><div className="grid gap-3 sm:grid-cols-5">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-64" /></div>
      ) : (
        <div className="space-y-5">
          {appr && appr.waiting_for_me.length > 0 && (
            <section aria-label="Waiting for your approval" className="rounded-card border-[1.5px] border-card-edge bg-peach-soft p-5 shadow-card">
              <h2 className="text-body font-semibold text-primary">Waiting for your approval ({appr.waiting_for_me.length})</h2>
              <ul className="mt-2 divide-y divide-primary/10">
                {appr.waiting_for_me.map((a) => (
                  <li key={a.id} className="py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link href={`/projects/${a.project?.id}?tab=Plan&task=${a.work_item_id}`} className="min-w-0 flex-1 truncate text-body font-medium text-primary hover:underline">{a.task_title}</Link>
                      <Badge tone="brand">{a.project?.code}</Badge><span className="text-small text-fg-muted">asked by {a.requested_by ?? "someone"}</span>
                    </div>
                    {a.request_note && <p className="text-small text-fg-muted">&ldquo;{a.request_note}&rdquo;</p>}
                    <DecideBar projectId={a.project!.id} approval={a} onDone={() => { void loadAppr(); setTick((n) => n + 1); }} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {rows && rows.open > 0 && (
            <section aria-label="Detail items for you" className="rounded-card border-[1.5px] border-card-edge bg-blue-soft p-5 shadow-card">
              <h2 className="text-body font-semibold text-primary">Detail items for you ({rows.open})</h2>
              <p className="text-small text-fg-muted">Lines inside a task&rsquo;s detail grid where you are the responsible person.</p>
              <ul className="mt-2 divide-y divide-primary/10">
                {rows.items.filter((r) => !r.done).slice(0, 8).map((r) => (
                  <li key={r.row_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <Link href={`/projects/${r.project.id}?tab=Plan&task=${r.task_id}`} className="min-w-0 flex-1 truncate text-body font-medium text-primary hover:underline">{r.item || "Untitled item"}</Link>
                    <span className="text-small text-fg-muted">{r.task}</span>
                    <Badge tone="brand">{r.project.code}</Badge>
                    {r.planned && <span className="text-small text-fg-muted">{new Date(r.planned + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {appr && appr.asked_by_me.length > 0 && <p className="text-small text-fg-muted">You are waiting on {appr.asked_by_me.length} approval{appr.asked_by_me.length === 1 ? "" : "s"}: {appr.asked_by_me.slice(0, 3).map((a) => `${a.task_title} (${a.approver})`).join(", ")}{appr.asked_by_me.length > 3 ? " and more" : ""}.</p>}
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
            <span role="group" aria-label="View" className="inline-flex rounded-full bg-surface-2 p-0.5">{(["list", "week"] as const).map((m) => <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cn("rounded-full px-3.5 py-1.5 text-small font-medium", mode === m ? "bg-primary text-brand-on" : "text-fg-muted")}>{m === "list" ? "List" : "My week"}</button>)}</span>
            <span className="ml-auto text-small text-fg-muted" aria-live="polite">{shown.length} of {res.total} task{res.total === 1 ? "" : "s"}</span>
          </div>

          {res.total === 0 ? (
            <EmptyState title="Nothing is assigned to you" description="When someone makes you responsible for a task, or adds you to follow one, it shows up here with its due date." actionLabel="Open the projects" onAction={() => router.push("/projects")} />
          ) : shown.length === 0 ? (
            <EmptyState title="No task matches" description="Try a different filter, or clear the search." actionLabel="Clear filters" onAction={() => { setBucket("all"); setProject(""); setRole(""); setQ(""); }} />
          ) : mode === "week" ? (
            <WeekView items={shown} at={weekAt} onAt={setWeekAt} asOf={res.as_of} />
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
                      <li key={i.id} className="wfx-row flex items-center border-b border-line/70 last:border-0" style={{ animationDelay: `${Math.min(n, 10) * 25}ms` }}>
                        <Link href={`/projects/${i.project.id}?tab=Plan&task=${i.id}`} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-brand/[0.04] focus-visible:outline-none focus-visible:shadow-glow">
                          <CheckCircle2 className={cn("size-5 shrink-0", i.is_closed ? "text-success" : "text-line-strong")} aria-hidden="true" />
                          <span className="min-w-0 flex-1"><span className={cn("block truncate text-body font-medium", i.is_closed && "text-fg-muted line-through")}>{i.kind === "milestone" ? "◆ " : ""}{i.title}</span>
                            <span className="block truncate text-small text-fg-muted">{i.phase_name ?? "No milestone"}{i.status ? ` · ${i.status}` : ""}{(i.waiting_count ?? 0) > 0 && <b className="ml-2 font-medium text-warning" title={(i.waiting ?? []).join(", ")}>{i.waiting_count} waiting on this</b>}</span></span>
                          <Badge tone="brand">{i.project.code}</Badge>
                          {i.roles.map((r) => <Badge key={r} tone="neutral">{ROLE[r] ?? r}</Badge>)}
                          <span className={cn("w-28 shrink-0 text-right text-small", i.overdue ? "font-semibold text-danger" : "text-fg-muted")}><span className="block">{when(i, res.as_of)}</span>{i.finish && <span className="block text-caption">{fmt(i.finish)}</span>}</span>
                        </Link>
                        {!i.is_closed && i.kind !== "milestone" && (i.roles.includes("responsible") || i.roles.includes("assigned")) && (i.status_category === "blocked"
                          ? <button type="button" onClick={() => void setBlocked(i)} className="mr-2 shrink-0 rounded-full bg-warning-soft px-3.5 py-1.5 text-small font-medium text-warning hover:opacity-80" aria-label={`Unblock ${i.title}`}>Unblock</button>
                          : <button type="button" onClick={() => { setBlockFor(i); setReason(""); }} className="mr-2 shrink-0 rounded-full bg-surface-2 px-3.5 py-1.5 text-small font-medium text-fg-muted hover:bg-warning-soft hover:text-warning" aria-label={`I am blocked on ${i.title}`}>I&rsquo;m blocked</button>)}
                        {!i.is_closed && i.kind !== "milestone" && (i.roles.includes("responsible") || i.roles.includes("assigned")) && (
                          <button type="button" onClick={() => void markDone(i)} className="mr-4 shrink-0 rounded-full bg-success-soft px-3.5 py-1.5 text-small font-medium text-success transition-colors hover:bg-success hover:text-brand-on" aria-label={`Mark ${i.title} done`}>Done</button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </div>
      )}
      <Dialog open={!!blockFor} onOpenChange={(o) => { if (!o) setBlockFor(null); }}>
        <DialogContent title="What is blocking you?" description={blockFor ? `${blockFor.title}. The people who follow this task, and the project manager, are told with your reason.` : undefined}>
          <textarea autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={3} aria-label="Reason" placeholder="For example: waiting for the customer to approve the scope" className="w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 p-3 text-body outline-none focus:border-brand" />
          <div className="mt-4 flex justify-end gap-2"><Button variant="secondary" onClick={() => setBlockFor(null)}>Cancel</Button><Button disabled={reason.trim().length < 3} onClick={() => blockFor && void setBlocked(blockFor, reason.trim())}>Mark as blocked</Button></div>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}

/** My week: Monday to Sunday, each task on the day it is due. Earlier open work sits in its own lane so nothing is forgotten. */
function WeekView({ items, at, onAt, asOf }: { items: (Item & Extra)[]; at: number; onAt: (n: number) => void; asOf: string }) {
  const base = new Date(asOf + "T00:00:00Z");
  const dow = (base.getUTCDay() + 6) % 7;
  const mon = new Date(base); mon.setUTCDate(base.getUTCDate() - dow + at * 7);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(mon); d.setUTCDate(mon.getUTCDate() + i); return d; });
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const lo = iso(days[0]), hi = iso(days[6]);
  const before = items.filter((i) => !i.is_closed && i.finish && i.finish < lo && at === 0);
  const lane = (list: (Item & Extra)[]) => (list.length === 0 ? <p className="text-caption text-fg-subtle">—</p> : <ul className="space-y-1.5">{list.map((i) => (
    <li key={i.id}><Link href={`/projects/${i.project.id}?tab=Plan&task=${i.id}`} className={cn("block rounded-ctl px-2.5 py-1.5 text-small transition-colors hover:brightness-95", i.overdue ? "bg-danger-soft text-danger" : i.status_category === "blocked" ? "bg-warning-soft text-warning" : "bg-lavender-soft text-primary", i.is_closed && "line-through opacity-60")}>
      <span className="block truncate font-medium">{i.title}</span><span className="block truncate text-caption opacity-80">{i.project.code}</span></Link></li>))}</ul>);
  return (
    <section aria-label="My week" className="rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card">
      <div className="mb-3 flex items-center gap-2">
        <button type="button" onClick={() => onAt(at - 1)} className="rounded-full bg-surface-2 px-3 py-1.5 text-small font-medium hover:bg-surface-3" aria-label="Previous week">←</button>
        <button type="button" onClick={() => onAt(0)} className="rounded-full bg-surface-2 px-3 py-1.5 text-small font-medium hover:bg-surface-3">This week</button>
        <button type="button" onClick={() => onAt(at + 1)} className="rounded-full bg-surface-2 px-3 py-1.5 text-small font-medium hover:bg-surface-3" aria-label="Next week">→</button>
        <span className="ml-2 text-small text-fg-muted">{fmt(lo)} – {fmt(hi)}</span>
      </div>
      {before.length > 0 && <div className="mb-3 rounded-ctl border border-danger/30 p-3"><div className="mb-1.5 text-small font-semibold text-danger">Earlier and still open ({before.length})</div>{lane(before)}</div>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
        {days.map((d) => (
          <div key={iso(d)} className={cn("min-h-28 rounded-ctl bg-surface-2 p-2.5", iso(d) === asOf && "ring-2 ring-primary")}>
            <div className="mb-1.5 text-small font-semibold">{d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</div>
            {lane(items.filter((i) => i.finish === iso(d)))}
          </div>
        ))}
      </div>
    </section>
  );
}
