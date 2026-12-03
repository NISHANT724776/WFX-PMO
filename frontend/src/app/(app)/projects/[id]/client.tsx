"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Dashboards from "@/components/dash/Dashboards";
import FilesTab from "@/components/project/FilesTab";
import ProjectSummary from "@/components/project/ProjectSummary";
import { Icon, type IconName } from "@/components/icons";
import DeliveryTab from "@/components/delivery/DeliveryTab";
import ProjectHierarchyTab from "@/components/hierarchy/ProjectHierarchyTab";
import ChatTab from "@/components/project/ChatTab";
import { FloatingLog } from "@/components/project/LogPanel";
import PendingTab from "@/components/project/PendingTab";
import RegisterTab from "@/components/project/RegisterTab";
import PlanSection from "@/components/project/PlanSection";
import { ProjectImportButton, ProjectVersionsButton } from "@/components/project/ProjectImport";
import ShareProjectButton from "@/components/project/ShareProject";
import TabAdd, { SUB_FOR } from "@/components/project/TabAdd";
import ArchiveTab from "@/components/manage/ArchiveTab";
import DeliverablesTab from "@/components/qa/DeliverablesTab";
import UatTab from "@/components/qa/UatTab";
import { ErrorBox, PageHeader, Loading } from "@/components/ui";
import { PermissionDenied } from "@/components/ui/states";
import { useQuickAdd, useQuickContext } from "@/components/QuickAdd";
import { useToast } from "@/components/Toast";
import { useUnsaved } from "@/components/Unsaved";
import { api, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmt } from "@/lib/plan";
import { projectColor } from "@/lib/project-color";

type Project = {
  id: string; code: string; name: string; status: string; start_date: string | null; target_go_live: string | null; delay_grace_days: number; current_stage: string | null; customer_id: string;
  products: { id: string; go_live_date: string | null; product: { code: string; name: string } }[];
  sites: { id: string; entity_name: string | null; location: { code: string; name: string; country: string | null } }[];
};
const TABS = ["Summary", "Dashboard", "Plan", "Delivery", "Pending", "Register", "UAT", "Reports & integrations", "Files", "Chat", "Archive"] as const;
/** Older links and bookmarks: the tabs that were folded into others. */
const TAB_ALIAS: Record<string, string> = { Log: "Summary", Rules: "Summary", Dashboards: "Dashboard", Overview: "Dashboard", Trackers: "Dashboard", RACI: "Dashboard" };
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, IconName> = { Summary: "overview", Files: "box", Chat: "users", Dashboard: "dashboards", Plan: "plan", Delivery: "delivery", Pending: "pending", Register: "reports", UAT: "uat", "Reports & integrations": "reports", Archive: "archive" };

/** What each tab's own activity log shows (Summary shows everything). */
const HISTORY: Partial<Record<Tab, { label: string; areas?: string[]; actions?: string[] }>> = {
  Summary: { label: "the whole project" }, Dashboard: { label: "the trackers", areas: ["trackers"] }, Plan: { label: "the plan", areas: ["plan", "details", "approvals", "comments"] },
  Delivery: { label: "delivery", areas: ["delivery"] }, Pending: { label: "pending items", areas: ["pending"] }, Register: { label: "the register", areas: ["register"] },
  UAT: { label: "UAT", areas: ["uat"] }, "Reports & integrations": { label: "reports and integrations", areas: ["reports"] }, Files: { label: "files", areas: ["files"] }, Archive: { label: "the archive", actions: ["archive", "restore", "delete", "purge"] },
};

/** A person only sees the tabs that are theirs: customers get the project's progress, not the internal registers, rules and files. */
function tabAllowed(t: Tab, can: (p: string) => boolean, customer: boolean): boolean {
  switch (t) {
    case "Dashboard": return can("dashboards.view") || can("projects:read");
    case "Plan": return can("plan.view") || can("projects:read");
    case "Delivery": return !customer && (can("delivery.view") || can("projects:read"));
    case "Pending": return can("pending.view") || can("projects:read");
    case "UAT": return can("uat.view") || can("projects:read");
    case "Reports & integrations": return can("reports.view") || can("projects:read");
    case "Register": case "Files": case "Chat": return !customer;
    case "Archive": return !customer && can("projects:write");
    default: return true;
  }
}

export default function ProjectWorkspace() {
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [ind, setInd] = useState({ left: 0, width: 0 });
  const { id } = useParams<{ id: string }>();
  const { can, me } = useAuth();
  const customer = me?.account_type === "customer";
  const [p, setP] = useState<Project | null>(null);
  const [tab, setTab] = useState<Tab>("Summary");
  const [hier, setHier] = useState(false); // the Hierarchy screen, opened from the button beside Edit project
  const [chatUnread, setChatUnread] = useState({ unread: 0, mentions: 0 });
  const [planSub, setPlanSub] = useState<"plan" | "weekly">("plan");
  const [initialKind, setInitialKind] = useState<string | undefined>();
  useEffect(() => {
    // Deep links from the Home dashboard and alerts: /projects/<id>?tab=Dashboards&kind=delays
    const q = new URLSearchParams(window.location.search);
    const raw = q.get("tab");
    const k = q.get("kind"); if (k) setInitialKind(k);
    if (raw === "Hierarchy") setHier(true);
    else if (raw) { const t = (TAB_ALIAS[raw] ?? raw) as Tab; if ((TABS as readonly string[]).includes(t)) setTab(t); }
    if (k === "next-week") { setTab("Plan"); setPlanSub("weekly"); }  // the old "Week plan" dashboard link
  }, []);
  /** Switching tabs keeps the address in step (so a refresh or a shared link opens the same tab) but is not a page visit: Back and Forward move between pages, not between tabs. */
  const go = useCallback((next: { tab?: Tab; hier?: boolean }) => {
    const h = next.hier ?? false, t = next.tab ?? tab;
    setHier(h); if (next.tab) setTab(next.tab);
    try { const u = new URL(window.location.href); u.searchParams.set("tab", h ? "Hierarchy" : t); window.history.replaceState(window.history.state, "", u); } catch { /* history is optional */ }
  }, [tab]);
  useEffect(() => {
    const onPop = () => {
      const raw = new URLSearchParams(window.location.search).get("tab");
      if (raw === "Hierarchy") { setHier(true); return; }
      setHier(false);
      const t = (TAB_ALIAS[raw ?? ""] ?? raw ?? "Summary") as Tab;
      setTab((TABS as readonly string[]).includes(t) ? t : "Summary");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useLayoutEffect(() => {
    const place = () => { const el = tabRefs.current[tab]; if (el) setInd({ left: el.offsetLeft, width: el.offsetWidth }); };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [tab, p]);
  const [products, setProducts] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setError(null); setP(await api<Project>(`/projects/${id}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed to load"); }
  }, [id]);
  const loadKpi = useCallback(async () => { await load(); }, [load]); // something changed on a tab: redraw the project header
  useEffect(() => { void load(); void loadKpi(); }, [load, loadKpi]);
  useQuickContext(id);
  useEffect(() => {  // the Chat tab's unread badge: asked every 20 seconds while another tab is open
    if (customer) return;
    if (tab === "Chat") { setChatUnread({ unread: 0, mentions: 0 }); return; }
    const ask = () => { if (document.visibilityState === "visible") api<{ unread: number; mentions: number }>(`/projects/${id}/chat/unread`).then(setChatUnread).catch(() => {}); };
    ask();
    const t = setInterval(ask, 20000);
    return () => clearInterval(t);
  }, [id, tab, customer]);
  const { version, last } = useQuickAdd();
  const sub = last ? SUB_FOR[last] : undefined; // the tab opens on the view that holds what was just added
  const unsaved = useUnsaved();
  const toast = useToast();
  const [shown, setShown] = useState(version);
  useEffect(() => {
    if (version === shown) return;
    if (!unsaved.anyDirty()) { setShown(version); void loadKpi(); }  // something was added with Quick Add: redraw this view
    else toast.ok("Created. Save or discard your edits, then refresh to see it.", { label: "Refresh now", onClick: () => { setShown(version); void loadKpi(); } });
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (can("master:read")) api<Page<Row>>("/products?size=200").then((r) => setProducts(r.items)).catch(() => {}); }, [can]);

  if (!p) return <><ErrorBox message={error} />{!error && <Loading />}<Link className="text-sm text-blue-900 underline" href="/projects">Back to projects</Link></>;
  const scoped = products.filter((x) => p.products.some((pp) => pp.product.code === x.code));

  const hue = projectColor(p.id);
  const canAdd = !customer && can("projects:write") && (p as { my_access?: string }).my_access !== "view";
  return (
    <>
      <div aria-hidden="true" className="mb-4 h-1.5 w-full rounded-full" style={{ background: `linear-gradient(90deg, ${hue}, color-mix(in srgb, ${hue} 12%, transparent))` }} />
      <PageHeader title={`${p.code} · ${p.name}`} subtitle={`${p.status}${p.current_stage ? ` · Stage: ${p.current_stage}` : ""} · ${fmt(p.start_date)} → ${fmt(p.target_go_live)}`} actions={<><Link className="inline-flex h-10 items-center gap-1.5 rounded-btn border-[1.5px] border-line-strong bg-surface px-4 text-small font-medium text-fg transition-colors hover:bg-surface-2" href="/projects">← Projects</Link>{(p as { my_access?: string }).my_access === "view" && <span className="inline-flex h-10 items-center rounded-btn bg-surface-2 px-3 text-small font-medium text-fg-muted" title="You can see this project but not change it">View only</span>}{can("projects.share") && (p as { my_access?: string }).my_access !== "view" && <ShareProjectButton projectId={p.id} />}{can("projects:write") && (p as { my_access?: string }).my_access !== "view" && <Link className="inline-flex h-10 items-center gap-1.5 rounded-btn border-[1.5px] border-line-strong bg-surface px-4 text-small font-medium text-fg transition-colors hover:bg-surface-2" href={`/projects/${p.id}/edit`}>Edit project</Link>}{can("projects:write") && <ProjectImportButton projectId={p.id} onDone={() => window.location.reload()} />}<ProjectVersionsButton projectId={p.id} />{can("projects:read") && !customer && <button type="button" onClick={() => go({ hier: true })} className="inline-flex h-10 items-center gap-1.5 rounded-btn border-[1.5px] border-line-strong bg-surface px-4 text-small font-medium text-fg transition-colors hover:bg-surface-2"><Icon name="users" size={15} />Hierarchy</button>}</>} />
      <ErrorBox message={error} />
      <div hidden={hier} className="mb-6 flex items-end gap-3 border-b border-line">
      <div className="relative flex min-w-0 flex-1 gap-1 overflow-x-auto overflow-y-hidden" role="tablist">
        <span aria-hidden="true" className="pointer-events-none absolute bottom-0 h-0.5 rounded-full transition-[left,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]" style={{ left: ind.left, width: ind.width, opacity: ind.width ? 1 : 0, background: hue }} />
        {TABS.filter((t) => tabAllowed(t, can, customer)).map((t) => <button key={t} ref={(el) => { tabRefs.current[t] = el; }} onClick={() => { if (unsaved.confirmLeave()) go({ tab: t }); }} role="tab" aria-selected={tab === t} className={`-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-small transition-colors duration-150 ${tab === t ? "border-transparent font-semibold" : "border-transparent text-fg-muted hover:border-line hover:text-fg"}`}><Icon name={TAB_ICON[t]} size={15} />{t === "Delivery" ? "Delivered" : t}{t === "Chat" && tab !== "Chat" && chatUnread.unread > 0 && <span className={`ml-1 grid min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold ${chatUnread.mentions ? "bg-danger-solid text-white" : "bg-primary text-brand-on"}`} aria-label={`${chatUnread.unread} unread message${chatUnread.unread === 1 ? "" : "s"}${chatUnread.mentions ? `, ${chatUnread.mentions} tag you` : ""}`}>{chatUnread.unread > 99 ? "99+" : chatUnread.unread}</span>}</button>)}
      </div>
      {canAdd && <TabAdd tab={tab} />}
      </div>
      <div key={shown} className="wfx-enter">
      {hier && (
        <div>
          <button type="button" onClick={() => { if (unsaved.confirmLeave()) go({ hier: false }); }} className="mb-4 inline-flex h-10 items-center gap-1.5 rounded-btn border-[1.5px] border-line-strong bg-surface px-4 text-small font-medium text-fg transition-colors hover:bg-surface-2">← Back to project</button>
          <ProjectHierarchyTab projectId={id} />
        </div>
      )}
      {!hier && !tabAllowed(tab, can, customer) && <PermissionDenied title="This tab is not part of your access" description="Your account does not include this part of the project." />}
      {!hier && tabAllowed(tab, can, customer) && tab === "Chat" && <ChatTab projectId={id} />}
      {!hier && tabAllowed(tab, can, customer) && tab === "Summary" && <ProjectSummary projectId={id} onTab={(t) => { if (unsaved.confirmLeave()) go({ tab: t as Tab }); }} onHierarchy={() => { if (unsaved.confirmLeave()) go({ hier: true }); }} />}
      {!hier && tab === "Files" && <FilesTab projectId={id} />}
      {!hier && tab === "Dashboard" && <Dashboards projectId={id} initialKind={initialKind} onTab={(t) => go({ tab: t as Tab })} products={scoped.length ? scoped : products} onChanged={loadKpi} />}
      {!hier && tab === "Plan" && <PlanSection projectId={id} products={scoped.length ? scoped : products} onChanged={loadKpi} initialSub={planSub} onTab={(t) => { if (unsaved.confirmLeave()) go({ tab: t as Tab }); }} />}
      {!hier && tab === "Register" && <RegisterTab projectId={id} onChanged={loadKpi} />}
      {!hier && tab === "Delivery" && <DeliveryTab projectId={id} onChanged={loadKpi} initialKind={sub} />}
      {!hier && tab === "Pending" && <PendingTab projectId={id} products={scoped.length ? scoped : products} onChanged={loadKpi} />}
      {!hier && tab === "UAT" && <UatTab projectId={id} onChanged={loadKpi} initialSub={sub} />}
      {!hier && tab === "Reports & integrations" && <DeliverablesTab projectId={id} onChanged={loadKpi} initialSub={sub} />}
      {!hier && tab === "Archive" && <ArchiveTab projectId={id} onChanged={loadKpi} />}
      {!customer && (hier ? <FloatingLog projectId={id} label="the hierarchy and rules" areas={["rules", "project"]} /> : HISTORY[tab] && <FloatingLog projectId={id} label={HISTORY[tab]!.label} areas={HISTORY[tab]!.areas} actions={HISTORY[tab]!.actions} />)}
      </div>
    </>
  );
}
