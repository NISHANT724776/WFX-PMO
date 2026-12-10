"use client";

import { CheckCheck, Mail, Play } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/overlays";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import NotificationSettings from "./NotificationSettings";

type N = { id: string; kind: string; title: string; body: string | null; link: string | null; created_at: string; read: boolean };
type Report = { dry_run: boolean; moved: { project: string; task: string; from: string | null; to: string[]; level: string; days_late: number; step: number }[]; at_top: { project: string; task: string }[]; reset: number; skipped_projects: { project: string; reason: string }[] };
type Outbox = { items: { id: string; to: string; subject: string; kind: string; status: string; created_at: string }[]; counts: Record<string, number> };
const KIND: Record<string, { label: string; tone: "warning" | "brand" | "neutral" }> = { escalation: { label: "Escalation", tone: "warning" }, digest: { label: "Weekly digest", tone: "brand" }, info: { label: "Info", tone: "neutral" } };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Notifications: what happened to you (escalations, the Monday digest), and for an Admin the controls for the delay escalation and the e-mail outbox. */
export default function NotificationsPage() {
  const { me } = useAuth();
  const toast = useToast();
  const isAdmin = me?.is_admin ?? me?.account_type === "admin";
  const [items, setItems] = useState<N[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [only, setOnly] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [rep, setRep] = useState<Report | null>(null);
  const [outbox, setOutbox] = useState<Outbox | null>(null);
  const [mailInfo, setMailInfo] = useState<{ configured: boolean; host: string | null; port: number; from: string } | null>(null);
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setErr(null); const r = await api<{ items: N[]; unread: number }>(`/notifications${only ? "?unread=true" : ""}`); setItems(r.items); setUnread(r.unread); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load notifications"); }
  }, [only]);
  useEffect(() => { void load(); }, [load]);
  const loadOutbox = useCallback(() => { if (isAdmin) api<Outbox>("/notifications/outbox").then(setOutbox).catch(() => setOutbox(null)); }, [isAdmin]);
  useEffect(() => { loadOutbox(); }, [loadOutbox]);
  useEffect(() => { if (isAdmin) api<NonNullable<typeof mailInfo>>("/notifications/email-status").then(setMailInfo).catch(() => setMailInfo(null)); }, [isAdmin]);
  async function sendTest() {
    setTesting(true);
    try {
      const r = await api<{ status: string; to: string }>("/notifications/test-email", { method: "POST", body: { to: testTo } });
      if (r.status === "sent") toast.success(`A test e-mail was sent to ${r.to}.`);
      else if (r.status === "failed") toast.error("The mail server refused the message. Check the host, port, login and sender address.");
      else toast.error("No mail server is set up, so nothing was sent. The message is saved in the outbox below.");
      loadOutbox();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not send the test"); } finally { setTesting(false); }
  }

  const changed = () => window.dispatchEvent(new Event("wfx:notifications-read"));
  async function read(n: N) { if (!n.read) { await api(`/notifications/${n.id}/read`, { method: "POST" }).catch(() => {}); changed(); await load(); } }
  async function readAll() { await api("/notifications/read-all", { method: "POST" }); changed(); toast.success("All marked as read."); await load(); }
  async function run(dry: boolean) {
    setBusy(true);
    try { setRep(await api<Report>("/notifications/escalation/run", { method: "POST", body: { dry_run: dry } })); if (!dry) { toast.success("Escalation run done."); loadOutbox(); await load(); } }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not run"); } finally { setBusy(false); }
  }

  return (
    <PageContainer title="Notifications" description="Delayed tasks escalated to you, and the Monday digest. Each one is also e-mailed."
      actions={unread > 0 ? <Button variant="secondary" onClick={() => void readAll()}><CheckCheck className="size-4" aria-hidden="true" />Mark all read ({unread})</Button> : undefined}>
      <div className="space-y-8">
        <NotificationSettings />
        <section aria-label="Your notifications">
          <div className="mb-3 inline-flex rounded-lg bg-slate-100 p-0.5 text-sm" role="tablist">
            {([[false, "All"], [true, `Unread (${unread})`]] as const).map(([v, l]) => <button key={l} role="tab" aria-selected={only === v} onClick={() => setOnly(v)} className={cn("rounded-md px-3 py-1 transition-colors", only === v ? "bg-white font-medium text-blue-950 shadow-sm" : "text-slate-600 hover:text-slate-900")}>{l}</button>)}
          </div>
          {err ? <ErrorState description={err} onRetry={() => void load()} /> : !items ? <Skeleton className="h-40 w-full" /> : items.length === 0 ? <EmptyState title={only ? "Nothing unread" : "No notifications yet"} description="When a task you hold is delayed and moves up, or a delay digest is sent, it appears here." /> : (
            <ul className="divide-y divide-line rounded-card border border-line bg-surface">
              {items.map((n) => (
                <li key={n.id} className={cn("p-3", !n.read && "bg-brand-soft/40")}>
                  <button type="button" className="flex w-full items-start gap-3 text-left" aria-expanded={open === n.id} onClick={() => { setOpen(open === n.id ? null : n.id); void read(n); }}>
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand")} aria-label={n.read ? "Read" : "Unread"} />
                    <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2"><Badge tone={(KIND[n.kind] ?? KIND.info).tone}>{(KIND[n.kind] ?? KIND.info).label}</Badge><span className={cn("text-small", !n.read && "font-semibold")}>{n.title}</span></span>
                      {open === n.id && n.body && <span className="mt-2 block whitespace-pre-line text-small text-fg-muted">{n.body}</span>}</span>
                    <span className="shrink-0 text-caption text-fg-subtle">{when(n.created_at)}</span>
                  </button>
                  {open === n.id && n.link && <div className="mt-2 pl-5"><Link href={n.link} className="text-small text-brand-fg underline">Open the project</Link></div>}
                </li>
              ))}
            </ul>
          )}
        </section>

        {isAdmin && (
          <section aria-labelledby="esc-admin" className="space-y-3">
            <div><h2 id="esc-admin" className="text-h4 font-semibold">Delay escalation (Admin)</h2>
              <p className="text-small text-fg-muted">Runs by itself every day at 18:00 (India time) for Active projects that have a hierarchy team. A delayed task moves one level up; after 2 more working days, one more. On Mondays at 09:00 the top level gets a digest. Run it now to see what it would do.</p></div>
            <div className="flex flex-wrap gap-2"><Button variant="secondary" loading={busy} onClick={() => void run(true)}><Play className="size-4" aria-hidden="true" />Preview now</Button><Button variant="ghost" disabled={busy || !rep || rep.moved.length === 0} onClick={() => setConfirm(true)}>Run for real…</Button></div>
            {rep && (
              <div className="rounded-card border border-line bg-surface p-3 text-small">
                <p className="font-medium">{rep.dry_run ? "Preview: nothing was changed." : "Done."} {rep.moved.length} task(s) {rep.dry_run ? "would move" : "moved"}, {rep.at_top.length} already at the top, {rep.reset} cleared.</p>
                {rep.moved.length > 0 && <ul className="mt-2 space-y-1">{rep.moved.map((m, i) => <li key={i}>{m.project} · <b>{m.task}</b>: {m.from ?? "nobody"} → {m.to.join(", ")} ({m.level}, step {m.step}, {m.days_late} d late)</li>)}</ul>}
                {rep.skipped_projects.length > 0 && <ul className="mt-2 space-y-0.5 text-fg-muted">{rep.skipped_projects.map((s, i) => <li key={i}>Skipped {s.project}: {s.reason}.</li>)}</ul>}
              </div>
            )}
            <div>
              <h3 className="mb-1 flex items-center gap-2 text-small font-semibold"><Mail className="size-4" aria-hidden="true" />E-mail outbox</h3>
              {mailInfo && (
                <div className="mb-3 flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface-2/60 p-3">
                  <p className="min-w-0 flex-1 text-small"><b>{mailInfo.configured ? "Mail server connected" : "Mail server not set up"}</b><span className="block text-fg-muted">{mailInfo.configured ? `${mailInfo.host}:${mailInfo.port}, sending as ${mailInfo.from}` : "Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD and SMTP_FROM in the server settings, then restart. Until then e-mails wait in this list."}</span></p>
                  <label className="text-caption text-fg-muted">Send a test e-mail to<input type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@company.com" className="mt-0.5 block h-9 w-64 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-small text-fg" /></label>
                  <Button size="sm" loading={testing} disabled={!testTo.includes("@")} onClick={() => void sendTest()}>Send test</Button>
                </div>
              )}
              {outbox && (outbox.counts.not_configured ?? 0) > 0 && <p className="mb-2 rounded-ctl border border-warning-line bg-warning-soft px-3 py-2 text-small text-warning">No mail server is set up, so {outbox.counts.not_configured} e-mail(s) were saved here but not sent. Set SMTP_HOST, SMTP_USER, SMTP_PASSWORD and SMTP_FROM on the server to send them.</p>}
              {!outbox || outbox.items.length === 0 ? <p className="text-small text-fg-muted">No e-mails yet.</p> : (
                <div className="overflow-x-auto rounded-card border border-line"><table className="w-full min-w-[640px] text-left text-small"><thead className="bg-surface-2 text-caption uppercase text-fg-subtle"><tr><th className="px-3 py-1.5">To</th><th>Subject</th><th>Status</th><th className="pr-3">When</th></tr></thead>
                  <tbody>{outbox.items.map((m) => <tr key={m.id} className="border-t border-line"><td className="px-3 py-1.5">{m.to}</td><td className="max-w-md truncate pr-3">{m.subject}</td><td><Badge tone={m.status === "sent" ? "success" as never : m.status === "failed" ? "warning" : "neutral"}>{m.status === "not_configured" ? "not sent (no mail server)" : m.status}</Badge></td><td className="whitespace-nowrap pr-3 text-fg-muted">{when(m.created_at)}</td></tr>)}</tbody></table></div>
              )}
            </div>
          </section>
        )}
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Run the escalation for real?" confirmLabel="Run now" description={`${rep?.moved.length ?? 0} task(s) will move up a level, their new owners will be notified and e-mailed, and the earlier owners stay on as helpers.`} onConfirm={() => run(false)} />
    </PageContainer>
  );
}
