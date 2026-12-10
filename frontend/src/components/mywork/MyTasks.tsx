"use client";

import { CalendarPlus, Check, Copy, Plus, Search } from "lucide-react";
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
import CloseTaskDialog from "@/components/project/CloseTaskDialog";
import AdhocTasks from "./AdhocTasks";
import Timesheet from "./Timesheet";
import SupportTasks from "@/components/support/SupportTasks";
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
  const [addingAdhoc, setAddingAdhoc] = useState(false);
  type Tab = "individual" | "project" | "support" | "timesheet";
  const [tab, setTabState] = useState<Tab>("individual");
  useEffect(() => {
    const ok = (v: string | null): v is Tab => v === "individual" || v === "project" || v === "support" || v === "timesheet";
    const asked = new URLSearchParams(window.location.search).get("tab");  // a link such as /my-tasks?tab=support opens that tab
    if (ok(asked)) { setTabState(asked); return; }
    try { const v = localStorage.getItem("wfx.mytasks.tab"); if (ok(v)) setTabState(v); } catch { /* only a convenience */ }
  }, []);
  const setTab = (v: Tab) => { setTabState(v); try { localStorage.setItem("wfx.mytasks.tab", v); } catch { /* ignore */ } };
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
  const [group, setGroup] = useState<"project" | "due">("project");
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
  const [closeFor, setCloseFor] = useState<Item | null>(null);
  const markDone = (i: Item) => setCloseFor(i); // closing asks for remarks and files first
  async function finishDone(i: Item, remarks: string) {
    await api(`/projects/${i.project.id}/my-work/${i.id}`, { method: "PATCH", body: { status: "done", percent_complete: 100, remarks } });
    toast.success(`Done: ${i.title}`); setCloseFor(null); setTick((n) => n + 1);
  }
  async function reopen(i: Item) {
    try { await api(`/projects/${i.project.id}/my-work/${i.id}`, { method: "PATCH", body: { status: "in_progress" } }); toast.success(`Reopened: ${i.title}`); setTick((n) => n + 1); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not reopen the task"); }
  }
  type LineRef = { row_id: string; item: string | null; project: { id: string } };
  const [closeLine, setCloseLine] = useState<LineRef | null>(null);
  async function tickLine(r: LineRef, on: boolean, remarks?: string) {
    if (on && remarks === undefined) { setCloseLine(r); return; } // closing a line asks for remarks and files first
    try { await api(`/my/detail-items/${r.row_id}/done`, { method: "POST", body: { done: on, ...(remarks ? { remarks } : {}) } }); toast.success(on ? `Done: ${r.item ?? "the line"}` : "Reopened."); setTick((n) => n + 1); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not update the line"); }
  }
  const [rows, setRows] = useState<{ items: { row_id: string; item: string | null; planned: string | null; status: string | null; done: boolean; task_id: string; task: string; project: { id: string; code: string; name?: string } }[]; open: number } | null>(null);
  useEffect(() => { api<NonNullable<typeof rows>>(`/my/detail-items${done ? "?include_done=true" : ""}`).then(setRows).catch(() => setRows(null)); }, [tick, done]);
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

  const asOf = res?.as_of ?? "";
  const renderTask = (i: Item & Extra, n: number) => (
          <li key={i.id} className="wfx-row flex items-center border-b border-line/70 last:border-0" style={{ animationDelay: `${Math.min(n, 10) * 25}ms` }}>
            {i.kind !== "milestone" && (i.roles.includes("responsible") || i.roles.includes("assigned")) && (
              <button type="button" role="checkbox" aria-checked={i.is_closed} onClick={() => void (i.is_closed ? reopen(i) : markDone(i))} title={i.is_closed ? "Done. Click to reopen it" : "Mark as done. It is done in the project too"} aria-label={`${i.is_closed ? "Reopen" : "Mark as done"}: ${i.title}`}
                className={cn("ml-5 grid size-6 shrink-0 place-items-center rounded-md border-2 transition-colors focus-visible:outline-none focus-visible:shadow-glow", i.is_closed ? "border-success bg-success text-brand-on" : "border-line-strong bg-surface hover:border-success")}>
                {i.is_closed && <Check className="size-4" aria-hidden="true" />}
              </button>
            )}
            <Link href={`/projects/${i.project.id}?tab=Plan&task=${i.id}`} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 transition-colors hover:bg-brand/[0.04] focus-visible:outline-none focus-visible:shadow-glow">
              <span className="min-w-0 flex-1"><span className={cn("block truncate text-body font-medium", i.is_closed && "text-fg-muted line-through")}>{i.kind === "milestone" ? "◆ " : ""}{i.title}</span>
                <span className="block truncate text-small text-fg-muted">{i.phase_name ?? "No milestone"}{i.status ? ` · ${i.status}` : ""}{(i.waiting_count ?? 0) > 0 && <b className="ml-2 font-medium text-warning" title={(i.waiting ?? []).join(", ")}>{i.waiting_count} waiting on this</b>}</span></span>
              <Badge tone="brand">{i.project.code}</Badge>
              {i.roles.map((r) => <Badge key={r} tone="neutral">{ROLE[r] ?? r}</Badge>)}
              <span className={cn("w-28 shrink-0 text-right text-small", i.overdue ? "font-semibold text-danger" : "text-fg-muted")}><span className="block">{when(i, asOf)}</span>{i.finish && <span className="block text-caption">{fmt(i.finish)}</span>}</span>
            </Link>
            {!i.is_closed && i.kind !== "milestone" && (i.roles.includes("responsible") || i.roles.includes("assigned")) && (i.status_category === "blocked"
              ? <button type="button" onClick={() => void setBlocked(i)} className="mr-2 shrink-0 rounded-full bg-warning-soft px-3.5 py-1.5 text-small font-medium text-warning hover:opacity-80" aria-label={`Unblock ${i.title}`}>Unblock</button>
              : <button type="button" onClick={() => { setBlockFor(i); setReason(""); }} className="mr-2 shrink-0 rounded-full bg-surface-2 px-3.5 py-1.5 text-small font-medium text-fg-muted hover:bg-warning-soft hover:text-warning" aria-label={`I am blocked on ${i.title}`}>I&rsquo;m blocked</button>)}
          </li>
  );
  const lineRow = (r: NonNullable<typeof rows>["items"][number]) => (
    <li key={r.row_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line/70 px-5 py-2.5 last:border-0">
      <button type="button" role="checkbox" aria-checked={r.done} onClick={() => void tickLine(r, !r.done)} title={r.done ? "Done. Click to reopen it" : "Mark as done. It is done in the project too"} aria-label={`${r.done ? "Reopen" : "Mark as done"}: ${r.item ?? "line"}`}
        className={cn("grid size-6 shrink-0 place-items-center rounded-md border-2 transition-colors focus-visible:outline-none focus-visible:shadow-glow", r.done ? "border-success bg-success text-brand-on" : "border-line-strong bg-surface hover:border-success")}>{r.done && <Check className="size-4" aria-hidden="true" />}</button>
      <Link href={`/projects/${r.project.id}?tab=Plan&task=${r.task_id}`} className={cn("min-w-0 flex-1 truncate text-body font-medium hover:underline", r.done ? "text-fg-muted line-through" : "text-primary")}>{r.item || "Untitled line"}</Link>
      <span className="text-small text-fg-muted">in {r.task}</span>
      {r.planned && <span className="text-small text-fg-muted">{new Date(r.planned + "T00:00:00").toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span>}
    </li>
  );
  const myLines = (rows?.items ?? []).filter((r) => !project || r.project.id === project);
  const byProject = useMemo(() => {
    const m = new Map<string, { id: string; code: string; name: string; tasks: (Item & Extra)[]; lines: NonNullable<typeof rows>["items"] }>();
    const get = (pr: { id: string; code: string; name?: string }) => { if (!m.has(pr.id)) m.set(pr.id, { id: pr.id, code: pr.code, name: pr.name ?? "", tasks: [], lines: [] }); return m.get(pr.id)!; };
    shown.forEach((i) => get(i.project).tasks.push(i));
    myLines.forEach((r) => get(r.project).lines.push(r));
    return [...m.values()].sort((a, b) => a.code.localeCompare(b.code));
  }, [shown, myLines]);

  if (err) return <ErrorState description={err} onRetry={() => setTick((n) => n + 1)} />;

  return (
    <PageContainer title="My tasks" description="Everything that is yours, across every project, in the order it needs you." breadcrumbs={[{ label: "My tasks" }]} actions={<><Button onClick={() => { setTab("individual"); setAddingAdhoc(true); }}><Plus className="size-4" aria-hidden="true" />Add task</Button><CalendarLink /></>}>
      <div role="tablist" aria-label="My tasks" className="mb-5 inline-flex rounded-ctl border border-line bg-surface-2 p-1">
        {([["individual", "Individual tasks"], ["project", "Project tasks"], ["support", "Support tasks"], ["timesheet", "Timesheet"]] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded-md px-4 py-1.5 text-small font-medium transition-colors", tab === k ? "bg-brand text-brand-on shadow-soft" : "text-fg-muted hover:text-fg")}>{l}</button>)}
      </div>
      {tab === "individual" ? <AdhocTasks adding={addingAdhoc} setAdding={setAddingAdhoc} /> : tab === "timesheet" ? <Timesheet /> : tab === "support" ? <SupportTasks /> : !res ? (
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
          {group === "due" && rows && myLines.length > 0 && (
            <section aria-label="Detail lines for you" className="rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
              <header className="flex flex-wrap items-center gap-3 border-b-[1.5px] border-line px-5 py-3"><span className="rounded-chip bg-info-soft px-2.5 py-0.5 text-caption font-semibold text-info">Detail lines</span><span className="text-small text-fg-muted">Lines inside a task&rsquo;s detail view where you are the responsible person</span><span className="ml-auto text-small font-medium tabular">{myLines.length}</span></header>
              <ul>{myLines.map((r) => lineRow(r))}</ul>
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

          {projects.length > 1 && (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by project">
              <span className="text-small text-fg-muted">Project</span>
              <button type="button" aria-pressed={!project} onClick={() => setProject("")} className={cn("rounded-full px-3 py-1 text-small font-medium transition-colors", !project ? "bg-brand text-brand-on" : "bg-surface-2 text-fg-muted hover:bg-surface-3")}>All ({res.items.length})</button>
              {projects.map(([id, label]) => <button key={id} type="button" aria-pressed={project === id} onClick={() => setProject(project === id ? "" : id)} title={label} className={cn("rounded-full px-3 py-1 text-small font-medium transition-colors", project === id ? "bg-brand text-brand-on" : "bg-surface-2 text-fg-muted hover:bg-surface-3")}>{label.split(" · ")[0]} ({res.items.filter((x) => x.project.id === id).length})</button>)}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my tasks" aria-label="Search my tasks" className="h-10 w-64 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 pl-9 pr-3 text-small text-fg outline-none focus:border-brand" /></div>
            <select aria-label="My role" value={role} onChange={(e) => setRole(e.target.value)} className="h-10 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg"><option value="">Any role</option><option value="responsible">I am responsible</option><option value="notification">I am following</option><option value="assigned">Assigned to me</option></select>
            <label className="flex items-center gap-2 text-small text-fg-muted"><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />Show completed</label>
            <span role="group" aria-label="View" className="inline-flex rounded-full bg-surface-2 p-0.5">{(["list", "week"] as const).map((m) => <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={cn("rounded-full px-3.5 py-1.5 text-small font-medium", mode === m ? "bg-primary text-brand-on" : "text-fg-muted")}>{m === "list" ? "List" : "My week"}</button>)}</span>
            <span role="group" aria-label="Group by" className="inline-flex rounded-full bg-surface-2 p-0.5">{([["project", "By project"], ["due", "By due date"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={group === k} onClick={() => setGroup(k)} className={cn("rounded-full px-3 py-1 text-small font-medium transition-colors", group === k ? "bg-surface text-primary shadow-sm" : "text-fg-muted hover:text-fg")}>{l}</button>)}</span>
            <span className="ml-auto text-small text-fg-muted" aria-live="polite">{shown.length} of {res.total} task{res.total === 1 ? "" : "s"}</span>
          </div>

          {res.total === 0 ? (
            <EmptyState title="Nothing is assigned to you" description="When someone makes you responsible for a task, or adds you to follow one, it shows up here with its due date." actionLabel="Open the projects" onAction={() => router.push("/projects")} />
          ) : shown.length === 0 ? (
            <EmptyState title="No task matches" description="Try a different filter, or clear the search." actionLabel="Clear filters" onAction={() => { setBucket("all"); setProject(""); setRole(""); setQ(""); }} />
          ) : mode === "week" ? (
            <WeekView items={shown} at={weekAt} onAt={setWeekAt} asOf={res.as_of} />
          ) : group === "project" ? (
            byProject.length === 0 ? <EmptyState title="Nothing here" description="No task or detail line matches. Try a different filter." actionLabel="Clear filters" onAction={() => { setBucket("all"); setProject(""); setRole(""); setQ(""); }} /> : (
              byProject.map((g) => (
                <section key={g.id} aria-label={g.code} className="rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
                  <header className="flex flex-wrap items-center gap-3 border-b-[1.5px] border-line px-5 py-3">
                    <Badge tone="brand">{g.code}</Badge><Link href={`/projects/${g.id}?tab=Plan`} className="text-body font-semibold hover:underline">{g.name || g.code}</Link>
                    <span className="ml-auto text-small text-fg-muted">{g.tasks.filter((t) => !t.is_closed).length} open{g.tasks.some((t) => t.overdue) ? <b className="ml-2 font-medium text-danger">{g.tasks.filter((t) => t.overdue).length} overdue</b> : null}{g.lines.length ? ` · ${g.lines.filter((l) => !l.done).length} detail lines` : ""}</span>
                  </header>
                  {g.tasks.length > 0 && <ul>{g.tasks.map((i, n) => renderTask(i, n))}</ul>}
                  {g.lines.length > 0 && <div className="border-t border-line"><p className="px-5 pt-2.5 text-caption font-semibold uppercase tracking-wide text-fg-muted">Detail lines</p><ul>{g.lines.map((r) => lineRow(r))}</ul></div>}
                </section>
              ))
            )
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
                    {rows.map((i, n) => renderTask(i, n))}
                  </ul>
                </section>
              );
            })
          )}
        </div>
      )}
      {closeLine && <CloseTaskDialog projectId={closeLine.project.id} entityType="detail_row" heading="Close this line" task={{ id: closeLine.row_id, title: closeLine.item ?? "Line" }} onCancel={() => setCloseLine(null)} onConfirm={async (rm) => { await tickLine(closeLine, true, rm); setCloseLine(null); }} />}
      {closeFor && <CloseTaskDialog projectId={closeFor.project.id} task={{ id: closeFor.id, title: closeFor.title }} onCancel={() => setCloseFor(null)} onConfirm={(r) => finishDone(closeFor, r)} />}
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
