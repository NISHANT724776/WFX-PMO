"use client";

import { AnimatePresence, m } from "motion/react";
import { AlertTriangle, CalendarDays, Check, Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Combobox, FormField, Input, Select, Textarea } from "@/components/ui/form";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, PermissionDenied } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import TeamEscalationFields, { type EscDraft } from "@/components/hierarchy/TeamEscalationFields";
import { api, ApiError, qs, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import type { CalendarSummary, Chip, OwnerOpt, ProjectRow } from "@/lib/planning";
import { addDays, addWorkingDays, calFromPreview, countWorkingDays, diffDays, type DayType } from "@/lib/workdays";

type Form = { name: string; description: string; customer_id: string; owner_user_id: string; product_ids: string[]; location_ids: string[]; department_ids: string[]; primary_location_id: string; start_date: string; go_live_date: string; grace_days: string; calendar_id: string; status: string; effort_budget_md: string; hours_per_day: string };
const BLANK: Form = { name: "", description: "", customer_id: "", owner_user_id: "", product_ids: [], location_ids: [], department_ids: [], primary_location_id: "", start_date: "", go_live_date: "", grace_days: "0", calendar_id: "", status: "DRAFT", effort_budget_md: "", hours_per_day: "" };
type Loc = { id: string; code: string; name: string; city: string | null; flag?: string; calendar_id?: string | null };
type Tpl = { id: string; name: string; is_default: boolean; milestone_count: number };
type Day = { date: string; type: DayType; name: string | null };
const HOLIDAY_TONE: Record<string, string> = { PUBLIC: "border-danger-line bg-danger-soft text-danger", CUSTOMER: "border-warning-line bg-warning-soft text-warning", LOCATION: "border-info-line bg-info-soft text-info", PROJECT: "border-brand bg-brand-soft text-brand-fg" };
const short = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const nice = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Section({ n, title, hint, children, delay }: { n: number; title: string; hint?: string; children: React.ReactNode; delay: number }) {
  return (
    <m.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.gentle, delay }} aria-labelledby={`sec-${n}`} className="rounded-card border border-line bg-surface p-5 shadow-card">
      <h2 id={`sec-${n}`} className="mb-1 flex items-center gap-2 text-h4 font-semibold"><span className="grid size-6 place-items-center rounded-full bg-brand-soft text-caption font-bold text-brand-fg" aria-hidden="true">{n}</span>{title}</h2>
      {hint && <p className="mb-4 text-small text-fg-muted">{hint}</p>}
      <div className={hint ? "" : "mt-3"}>{children}</div>
    </m.section>
  );
}

/** Live schedule preview: working days, go-live including grace, the holidays inside the window, a timeline, and warnings. */
function Preview({ f, cal, customerId }: { f: Form; cal: CalendarSummary | undefined; customerId: string }) {
  const [days, setDays] = useState<Day[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const grace = /^\d+$/.test(f.grace_days) ? Number(f.grace_days) : NaN;
  const ready = !!f.start_date && !!f.go_live_date && f.go_live_date >= f.start_date && !!f.calendar_id && Number.isFinite(grace);
  const to = ready ? addDays(f.go_live_date, Math.min(Math.max(grace * 2 + 21, 21), 400)) : "";
  const span = ready ? diffDays(f.start_date, to) : 0;
  const locKey = f.location_ids.join(",");
  useEffect(() => {
    if (!ready) { setDays(null); setErr(null); return; }
    if (span > 780) { setDays(null); setErr("The window is longer than two years: the preview shows shorter schedules."); return; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const q = new URLSearchParams({ from: f.start_date, to });
        if (customerId) q.set("customer_id", customerId);
        f.location_ids.forEach((l) => q.append("location_id", l));
        const r = await api<{ days: Day[] }>(`/calendars/${f.calendar_id}/preview?${q}`);
        if (live) { setDays(r.days); setErr(null); }
      } catch (e) { if (live) { setErr(e instanceof Error ? e.message : "Could not load the calendar"); setDays(null); } }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [ready, span, f.start_date, to, f.calendar_id, customerId, locKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const calc = useMemo(() => {
    if (!days || !ready) return null;
    const c = calFromPreview(days);
    const typeOf = (iso: string) => days.find((d) => d.date === iso);
    const workingDays = countWorkingDays(f.start_date, f.go_live_date, c);
    const withGrace = addWorkingDays(f.go_live_date, grace, c);
    const holidays = days.filter((d) => d.date >= f.start_date && d.date <= f.go_live_date && d.type !== "WORKING" && d.type !== "WEEKLY_OFF");
    const warnings: string[] = [];
    const gl = typeOf(f.go_live_date), st = typeOf(f.start_date);
    if (gl && gl.type !== "WORKING") warnings.push(gl.type === "WEEKLY_OFF" ? "Go-Live falls on a weekly off." : `Go-Live falls on a holiday (${gl.name}).`);
    if (st && st.type !== "WORKING") warnings.push(st.type === "WEEKLY_OFF" ? "Start falls on a weekly off." : `Start falls on a holiday (${st.name}).`);
    if (f.start_date === f.go_live_date) warnings.push("Start and Go-Live are the same day.");
    if (workingDays < 5) warnings.push("Fewer than 5 working days between Start and Go-Live.");
    return { workingDays, withGrace, holidays, warnings };
  }, [days, ready, f.start_date, f.go_live_date, grace]);

  const total = ready && calc ? Math.max(1, diffDays(f.start_date, calc.withGrace)) : 1;
  const mainPct = ready && calc ? Math.min(100, (diffDays(f.start_date, f.go_live_date) / total) * 100) : 0;
  return (
    <aside aria-label="Schedule preview" className="rounded-card border border-line bg-surface p-5 shadow-card lg:sticky lg:top-20">
      <h2 className="mb-3 flex items-center gap-2 text-h4 font-semibold"><CalendarDays className="size-4 text-brand-fg" aria-hidden="true" />Schedule preview</h2>
      {!ready ? <p className="text-small text-fg-muted">{f.go_live_date && f.start_date && f.go_live_date < f.start_date ? "Go-Live is before Start. Fix the dates to see the preview." : "Choose Start, Go-Live and a calendar to see the working days, grace and holidays."}</p>
        : err ? <p role="alert" className="text-small text-danger">{err}</p> : !calc ? <div className="space-y-2" role="status" aria-label="Calculating"><Skeleton className="h-10" /><Skeleton className="h-16" /></div> : (
          <div className="space-y-4" aria-live="polite">
            <dl className="grid grid-cols-2 gap-3">
              <div className="rounded-ctl bg-surface-2 p-3"><dt className="text-caption text-fg-muted">Working days</dt><dd className="text-h2 font-semibold tabular text-brand-fg">{calc.workingDays}</dd><dd className="text-caption text-fg-subtle">Start to Go-Live</dd></div>
              <div className="rounded-ctl bg-surface-2 p-3"><dt className="text-caption text-fg-muted">Go-Live with grace</dt><dd className="text-body font-semibold">{nice(calc.withGrace)}</dd><dd className="text-caption text-fg-subtle">+{grace} working day{grace === 1 ? "" : "s"}</dd></div>
            </dl>
            <div>
              <div className="flex h-3 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`Timeline: ${calc.workingDays} working days, then ${grace} grace working days`}>
                <m.div initial={{ width: 0 }} animate={{ width: `${mainPct}%` }} transition={spring.gentle} className="h-full bg-brand" />
                <m.div initial={{ width: 0 }} animate={{ width: `${100 - mainPct}%` }} transition={spring.gentle} className="h-full bg-warning" />
              </div>
              <div className="mt-1 flex justify-between text-caption text-fg-muted"><span>{nice(f.start_date)}</span><span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-brand" />plan <span className="size-2 rounded-full bg-warning" />grace</span><span>{nice(calc.withGrace)}</span></div>
            </div>
            <div>
              <h3 className="mb-1 text-small font-semibold">Holidays in the window <Badge>{calc.holidays.length}</Badge></h3>
              {calc.holidays.length === 0 ? <p className="text-small text-fg-muted">None.</p> : <ul className="flex flex-wrap gap-1.5">{calc.holidays.map((h) => <li key={h.date} className={cn("rounded-full border px-2 py-0.5 text-caption", HOLIDAY_TONE[h.type])}>{short(h.date)}: {h.name}</li>)}</ul>}
            </div>
            <AnimatePresence initial={false}>{calc.warnings.map((w) => <m.p key={w} role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-start gap-2 rounded-ctl border border-warning-line bg-warning-soft px-3 py-2 text-small text-warning"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{w}</m.p>)}</AnimatePresence>
            {cal && <p className="text-caption text-fg-subtle">Calendar: {cal.name}. Weekly offs and holidays of the customer and chosen locations are included.</p>}
          </div>
        )}
    </aside>
  );
}

/** Create or edit a project: basics, products, locations, schedule, with a live schedule preview. */
export default function ProjectForm({ projectId }: { projectId?: string }) {
  const { can } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const editing = !!projectId;
  const allowed = editing ? can("projects:write") : can("projects:create");
  const [f, setF] = useState<Form>(BLANK);
  const [orig, setOrig] = useState<Form>(BLANK);
  const [proj, setProj] = useState<ProjectRow | null>(null);
  const [customers, setCustomers] = useState<Row[]>([]);
  const [owners, setOwners] = useState<OwnerOpt[]>([]);
  const [cals, setCals] = useState<CalendarSummary[]>([]);
  const [prods, setProds] = useState<Chip[]>([]);
  const [locs, setLocs] = useState<Loc[]>([]);
  const [tpls, setTpls] = useState<Tpl[]>([]);
  const [tplId, setTplId] = useState<string>("");
  const [calPicked, setCalPicked] = useState(false); // the user chose the calendar by hand: stop auto-picking it
  const [depts, setDepts] = useState<{ id: string; code: string; name: string; active: boolean }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ code: string; id: string } | null>(null);
  const first = useRef<HTMLFormElement>(null);
  const [team, setTeam] = useState<string[]>([]);
  const [teamId, setTeamId] = useState<string>("");
  const [esc, setEsc] = useState<EscDraft | null>(null); // null = the matrix is built from the owner and team

  const boot = useCallback(async () => {
    try {
      setLoadErr(null);
      const [c, o, k] = await Promise.all([api<Page<Row>>(`/customers${qs({ size: 200, status: "ACTIVE" })}`), api<{ items: OwnerOpt[] }>("/projects/owners"), api<{ items: CalendarSummary[] }>("/calendars")]);
      if (!projectId) api<{ items: Tpl[] }>("/milestone-templates").then((t) => { setTpls(t.items); setTplId(t.items.find((x) => x.is_default)?.id ?? ""); }).catch(() => {});
      api<Page<Row>>("/departments?size=200").then((d) => setDepts(d.items.map((x) => ({ id: String(x.id), code: String(x.code), name: String(x.name), active: x.is_active !== false })))).catch(() => {});
      setCustomers(c.items); setOwners(o.items); const active = k.items.filter((x) => x.status === "ACTIVE"); setCals(active);
      let base: Form = { ...BLANK, calendar_id: active.find((x) => x.is_default)?.id ?? active[0]?.id ?? "" };
      if (projectId) {
        const p = await api<ProjectRow>(`/projects/${projectId}`);
        setProj(p);
        base = { name: p.name, description: p.description ?? "", customer_id: p.customer_id, owner_user_id: p.owner_user_id ?? "", product_ids: p.product_chips.map((x) => x.id), location_ids: p.locations.map((x) => x.id), department_ids: (p.departments ?? []).map((x) => x.id),
          primary_location_id: p.primary_location_id ?? "", start_date: p.start_date ?? "", go_live_date: p.go_live_date ?? "", grace_days: String(p.grace_days ?? 0), calendar_id: p.calendar_id ?? base.calendar_id, status: p.status,
          effort_budget_md: p.effort_budget_md != null ? String(p.effort_budget_md) : "", hours_per_day: p.hours_per_day != null ? String(p.hours_per_day) : "" };
        if (p.calendar_id && !active.some((x) => x.id === p.calendar_id)) { const all = k.items.find((x) => x.id === p.calendar_id); if (all) setCals([...active, all]); }
        if (p.owner_user_id && !o.items.some((x) => x.id === p.owner_user_id) && p.owner_name) setOwners([{ id: p.owner_user_id, full_name: `${p.owner_name} (not eligible)`, email: "", designation: null, account_type: "internal" }, ...o.items]);
      }
      setF(base); setOrig(base);
    } catch (e) { setLoadErr(e instanceof Error ? e.message : "Could not load the form"); } finally { setLoading(false); }
  }, [projectId]);
  useEffect(() => { void boot(); }, [boot]);

  // the customer's mapped products and locations
  useEffect(() => {
    if (!f.customer_id) { setProds([]); setLocs([]); return; }
    let live = true;
    Promise.all([api<{ items: Chip[] }>(`/customers/${f.customer_id}/products`), api<{ items: Loc[] }>(`/customers/${f.customer_id}/locations`)])
      .then(([p, l]) => { if (!live) return; setProds(p.items); setLocs(l.items); setF((x) => { const pi = x.product_ids.filter((id) => p.items.some((i) => i.id === id)); const li = x.location_ids.filter((id) => l.items.some((i) => i.id === id)); return pi.length === x.product_ids.length && li.length === x.location_ids.length ? x : { ...x, product_ids: pi, location_ids: li, primary_location_id: li.includes(x.primary_location_id) ? x.primary_location_id : "" }; }); })
      .catch(() => { if (live) { setProds([]); setLocs([]); } });
    return () => { live = false; };
  }, [f.customer_id]);

  // the calendar follows the project's location: the primary one, else the first chosen location that has a calendar
  useEffect(() => {
    if (editing || calPicked) return;
    const order = [f.primary_location_id, ...f.location_ids].filter(Boolean);
    const hit = order.map((id) => locs.find((l) => l.id === id)).find((l) => l?.calendar_id);
    if (hit?.calendar_id && hit.calendar_id !== f.calendar_id && cals.some((c) => c.id === hit.calendar_id)) setF((x) => ({ ...x, calendar_id: hit.calendar_id! }));
  }, [editing, calPicked, f.primary_location_id, f.location_ids, f.calendar_id, locs, cals]);
  const pickedCal = !editing && !calPicked ? (f.primary_location_id ? locs.find((l) => l.id === f.primary_location_id) : locs.find((l) => f.location_ids.includes(l.id) && l.calendar_id)) : null;

  const dirty = JSON.stringify(f) !== JSON.stringify(orig);
  useDirtyGuard((dirty || team.length > 0 || esc !== null) && !saved);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF((x) => ({ ...x, [k]: v })); setErrs((e) => { const n = { ...e }; delete n[k]; return n; }); };

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "Enter the project name";
    if (!f.customer_id) e.customer_id = "Choose a customer";
    if (!f.owner_user_id) e.owner_user_id = "Choose the project owner";
    if (!f.start_date) e.start_date = "Choose the start date";
    if (!f.go_live_date) e.go_live_date = "Choose the go-live date";
    else if (f.start_date && f.go_live_date < f.start_date) e.go_live_date = "Go-Live cannot be before the start date";
    if (!/^\d+$/.test(f.grace_days.trim())) e.grace_days = "Grace days must be a whole number, 0 or more";
    if (f.primary_location_id && !f.location_ids.includes(f.primary_location_id)) e.primary_location_id = "The primary location must be one of the selected locations";
    if (!f.calendar_id) e.calendar_id = "Choose a calendar";
    if (f.effort_budget_md.trim() && !(Number(f.effort_budget_md) >= 0)) e.effort_budget_md = "Enter the man-days as a number, 0 or more";
    if (f.hours_per_day.trim() && !(Number(f.hours_per_day) > 0 && Number(f.hours_per_day) <= 24)) e.hours_per_day = "Hours in a man-day must be between 1 and 24";
    return e;
  }
  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const e = validate();
    setErrs(e);
    if (Object.keys(e).length) { requestAnimationFrame(() => first.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    setBusy(true);
    const body = { name: f.name, description: f.description || null, customer_id: f.customer_id, owner_user_id: f.owner_user_id, product_ids: f.product_ids, location_ids: f.location_ids, department_ids: f.department_ids,
      primary_location_id: f.primary_location_id || null, start_date: f.start_date, go_live_date: f.go_live_date, grace_days: Number(f.grace_days), calendar_id: f.calendar_id, effort_budget_md: f.effort_budget_md.trim() ? Number(f.effort_budget_md) : null, hours_per_day: f.hours_per_day.trim() ? Number(f.hours_per_day) : null, ...(editing ? { status: f.status, version: proj?.version, ...(teamId ? { team_id: teamId } : {}) } : { team_user_ids: team, ...(teamId ? { team_id: teamId } : {}), ...(tplId ? { milestone_template_id: tplId } : {}), ...(esc ? { escalation: Object.entries(esc).map(([level_id, user_ids]) => ({ level_id, user_ids })) } : {}) }) };
    try {
      const r = editing ? await api<ProjectRow>(`/projects/${projectId}`, { method: "PATCH", body }) : await api<ProjectRow>("/projects", { method: "POST", body });
      setOrig(f);
      if (editing) { toast.success("Project saved"); router.push(`/projects/${r.id}`); }
      else { setSaved({ code: r.code, id: r.id }); window.setTimeout(() => router.push(`/projects/${r.id}?tab=Hierarchy`), window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 500 : 1500); }
    } catch (x) {
      const d = x instanceof ApiError ? (x.detail as { code?: string; errors?: Record<string, string>; message?: string } | undefined) : undefined;
      if (d?.errors) { setErrs(d.errors); requestAnimationFrame(() => first.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); }
      else if (d?.code === "version_conflict") { toast.warning("Someone else changed this project. The latest version is shown."); setOrig(BLANK); void boot(); }
      else if (d?.code === "has_activity") setErrs({ customer_id: d.message ?? "The customer cannot be changed" });
      else toast.error(x instanceof Error ? x.message : "Could not save the project");
    } finally { setBusy(false); }
  }

  if (!allowed) return <PermissionDenied description={editing ? "Editing a project needs the Projects: Edit permission." : "Creating a project needs the Projects: Create permission. Ask an Admin."} />;
  if (loadErr) return <ErrorState description={loadErr} onRetry={() => { setLoading(true); void boot(); }} />;
  const toggle = (key: "product_ids" | "location_ids" | "department_ids", id: string) => setF((x) => { const has = x[key].includes(id); const next = has ? x[key].filter((i) => i !== id) : [...x[key], id]; return { ...x, [key]: next, primary_location_id: key === "location_ids" && has && x.primary_location_id === id ? "" : x.primary_location_id }; });
  const cal = cals.find((c) => c.id === f.calendar_id);

  return (
    <PageContainer title={editing ? `Edit ${proj?.name ?? "project"}` : "New project"} description={editing ? undefined : "The project code is generated when you save."} breadcrumbs={[{ label: "Projects", href: "/projects" }, { label: editing ? "Edit" : "New project" }]}>
      {loading ? <div className="grid gap-5 lg:grid-cols-[1fr_22rem]" role="status" aria-label="Loading"><Skeleton className="h-96" /><Skeleton className="h-64" /></div> : (
        <form ref={first} onSubmit={submit} noValidate className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-5">
            <Section n={1} title="Basics" delay={0}>
              <div className="grid gap-4 sm:grid-cols-2">
                {proj && <FormField label="Project code" helper="Set by the system. It cannot be changed."><Input value={proj.code} readOnly disabled /></FormField>}
                <FormField label="Project name" required error={errs.name} className={proj ? "" : "sm:col-span-2"}><Input autoComplete="off" value={f.name} aria-invalid={!!errs.name || undefined} onChange={(e) => set("name", e.target.value)} /></FormField>
                <FormField label="Customer" required error={errs.customer_id} helper={editing ? "Cannot be changed once the project has plan tasks, pending items or date revisions." : undefined}>
                  <Combobox value={f.customer_id} invalid={!!errs.customer_id} onValueChange={(v) => { set("customer_id", v); setF((x) => ({ ...x, product_ids: [], location_ids: [], primary_location_id: "" })); }} placeholder="Search customers" searchPlaceholder="Search customers" options={customers.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }))} />
                </FormField>
                <FormField label="Owner" required error={errs.owner_user_id} helper="Active internal and admin users only. The owner is added to the project automatically.">
                  <Combobox value={f.owner_user_id} invalid={!!errs.owner_user_id} onValueChange={(v) => set("owner_user_id", v)} placeholder="Search people" searchPlaceholder="Search people" options={owners.map((o) => ({ value: o.id, label: `${o.full_name}${o.designation ? ` (${o.designation})` : ""}` }))} />
                </FormField>
                <FormField label="Description" className="sm:col-span-2"><Textarea rows={2} maxLength={1000} value={f.description} onChange={(e) => set("description", e.target.value)} /></FormField>
                {editing && <FormField label="Status"><Select value={f.status} onValueChange={(v) => set("status", v)} options={[{ value: "DRAFT", label: "Draft" }, { value: "ACTIVE", label: "Active" }, { value: "ON_HOLD", label: "On hold" }, { value: "CLOSED", label: "Closed" }]} /></FormField>}
              </div>
            </Section>

            <Section n={2} title="Products" hint={f.customer_id ? "Only products mapped to this customer can be chosen." : "Choose a customer first. Then its mapped products appear here."} delay={0.05}>
              {!f.customer_id ? <p className="rounded-ctl border border-dashed border-line px-3 py-4 text-small text-fg-muted">Products are disabled until a customer is chosen.</p>
                : prods.length === 0 ? <p className="text-small text-fg-muted">This customer has no mapped products. Map them in Master management first.</p>
                : <ul className="flex flex-wrap gap-2" aria-label="Products">{prods.map((p) => { const on = f.product_ids.includes(p.id); return (
                  <li key={p.id}><button type="button" aria-pressed={on} onClick={() => toggle("product_ids", p.id)} className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-small transition-[background-color,border-color] duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:shadow-glow", on ? "border-brand bg-brand-soft text-brand-fg" : "border-line bg-surface hover:bg-surface-2")}>
                    {on && <Check className="size-3.5" aria-hidden="true" />}<span className="font-semibold">{p.code}</span><span className="text-fg-muted">{p.name}</span>{(p.color_count ?? 0) > 0 && <span className="text-caption text-fg-subtle">{p.color_count} colors, {p.size_count} sizes</span>}
                  </button></li>); })}</ul>}
              {errs.product_ids && <p role="alert" className="mt-2 animate-shake text-caption font-medium text-danger">{errs.product_ids}</p>}
            </Section>

            <Section n={3} title="Locations" hint={f.customer_id ? "Optional. Choose where the project runs, then mark one as primary with the star." : "Choose a customer first. Then its mapped locations appear here."} delay={0.1}>
              {!f.customer_id ? <p className="rounded-ctl border border-dashed border-line px-3 py-4 text-small text-fg-muted">Locations are disabled until a customer is chosen.</p>
                : locs.length === 0 ? <p className="text-small text-fg-muted">This customer has no mapped locations.</p>
                : <ul className="flex flex-wrap gap-2" aria-label="Locations">{locs.map((l) => { const on = f.location_ids.includes(l.id); const primary = f.primary_location_id === l.id; return (
                  <li key={l.id} className={cn("inline-flex items-center rounded-full border transition-[background-color,border-color] duration-[var(--dur-fast)]", on ? "border-brand bg-brand-soft" : "border-line bg-surface")}>
                    <button type="button" aria-pressed={on} onClick={() => toggle("location_ids", l.id)} className="inline-flex items-center gap-2 rounded-full py-1.5 pl-3 pr-2 text-small focus-visible:outline-none focus-visible:shadow-glow">
                      {on && <Check className="size-3.5 text-brand-fg" aria-hidden="true" />}<span className={on ? "text-brand-fg" : ""}>{l.name}</span>{l.city && <span className="text-caption text-fg-muted">{l.city}</span>}
                    </button>
                    {on && <button type="button" aria-pressed={primary} aria-label={primary ? `${l.name} is the primary location` : `Make ${l.name} the primary location`} title={primary ? "Primary location" : "Make primary"} onClick={() => set("primary_location_id", primary ? "" : l.id)} className="mr-1.5 grid size-7 place-items-center rounded-full focus-visible:outline-none focus-visible:shadow-glow"><Star className={cn("size-4 transition-colors", primary ? "fill-warning text-warning" : "text-fg-subtle")} aria-hidden="true" /></button>}
                  </li>); })}</ul>}
              {errs.location_ids && <p role="alert" className="mt-2 animate-shake text-caption font-medium text-danger">{errs.location_ids}</p>}
              {errs.primary_location_id && <p role="alert" className="mt-2 animate-shake text-caption font-medium text-danger">{errs.primary_location_id}</p>}
            </Section>

            <Section n={4} title="Departments" hint="Which departments work on this project, for example QA and Implementation." delay={0.12}>
              {depts.length === 0 ? <p className="text-small text-fg-muted">No departments yet. Add them in Master management first.</p>
                : <ul className="flex flex-wrap gap-2" aria-label="Departments">{depts.filter((d) => d.active || f.department_ids.includes(d.id)).map((d) => { const on = f.department_ids.includes(d.id); return (
                  <li key={d.id}><button type="button" aria-pressed={on} onClick={() => toggle("department_ids", d.id)} className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-small transition-[background-color,border-color] duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:shadow-glow", on ? "border-brand bg-brand-soft text-brand-fg" : "border-line bg-surface hover:bg-surface-2")}>
                    {on && <Check className="size-3.5" aria-hidden="true" />}<span className="font-semibold">{d.code}</span><span className="text-fg-muted">{d.name}</span>{!d.active && <span className="text-caption text-warning">inactive</span>}
                  </button></li>); })}</ul>}
              {errs.department_ids && <p role="alert" className="mt-2 animate-shake text-caption font-medium text-danger">{errs.department_ids}</p>}
            </Section>

            {!editing && (
              <Section n={5} title="Milestones" hint="The plan starts with these milestones, in order. Edit templates under Masters → Milestone templates." delay={0.14}>
                {tpls.length === 0 ? <p className="text-small text-fg-muted">No templates yet. The plan starts empty.</p> : (
                  <FormField label="Milestone template">
                    <Select value={tplId || "__none"} onValueChange={(v) => setTplId(v === "__none" ? "" : v)} options={[{ value: "__none", label: "No template (start with an empty plan)" }, ...tpls.map((t) => ({ value: t.id, label: `${t.name} (${t.milestone_count} milestones)${t.is_default ? " · default" : ""}` }))]} />
                  </FormField>
                )}
              </Section>
            )}

            <Section n={editing ? 5 : 6} title="Schedule" delay={0.15}>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Start date" required error={errs.start_date}><Input type="date" value={f.start_date} aria-invalid={!!errs.start_date || undefined} onChange={(e) => set("start_date", e.target.value)} /></FormField>
                <FormField label="Go-Live date" required error={errs.go_live_date}><Input type="date" value={f.go_live_date} min={f.start_date || undefined} aria-invalid={!!errs.go_live_date || undefined} onChange={(e) => set("go_live_date", e.target.value)} /></FormField>
                <FormField label="Grace days" required error={errs.grace_days} helper="Working days allowed after a target date before something counts as late."><Input inputMode="numeric" value={f.grace_days} aria-invalid={!!errs.grace_days || undefined} onChange={(e) => set("grace_days", e.target.value.replace(/[^\d-]/g, ""))} /></FormField>
                <FormField label="Calendar" required error={errs.calendar_id} helper={pickedCal?.calendar_id && pickedCal.calendar_id === f.calendar_id ? `Picked from ${pickedCal.name}. Plan dates skip its weekly offs and holidays.` : cal ? `Weekly offs: ${cal.weekly_offs.length ? cal.weekly_offs.map((d) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d]).join(", ") : "none"}` : undefined}>
                  <Select value={f.calendar_id} onValueChange={(v) => { setCalPicked(true); set("calendar_id", v); }} placeholder="Choose a calendar" invalid={!!errs.calendar_id} options={cals.map((c) => ({ value: c.id, label: `${c.name}${c.is_default ? " (default)" : ""}` }))} />
                </FormField>
                <FormField label="Effort budget (man-days)" error={errs.effort_budget_md} helper="The man-days sold to the customer. Effort used and the forecast are measured against it."><Input inputMode="decimal" placeholder="e.g. 120" value={f.effort_budget_md} aria-invalid={!!errs.effort_budget_md || undefined} onChange={(e) => set("effort_budget_md", e.target.value.replace(/[^\d.]/g, ""))} /></FormField>
                <FormField label="Hours in a man-day" error={errs.hours_per_day} helper="Leave empty to use the company default (usually 8)."><Input inputMode="decimal" placeholder="8" value={f.hours_per_day} aria-invalid={!!errs.hours_per_day || undefined} onChange={(e) => set("hours_per_day", e.target.value.replace(/[^\d.]/g, ""))} /></FormField>
              </div>
            </Section>

            {!editing && (
              <Section n={7} title="Team and escalation" hint="Who works on this project, and who to escalate to. Optional: leave it as it is and the matrix is built from the owner and team." delay={0.2}>
                <TeamEscalationFields customerId={f.customer_id} ownerId={f.owner_user_id} team={team} onTeam={setTeam} esc={esc} onEsc={setEsc} teamId={teamId} onTeamId={setTeamId} />
              </Section>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => router.push(editing ? `/projects/${projectId}` : "/projects")}>Cancel</Button>
              <Button type="submit" loading={busy}>{editing ? "Save changes" : "Create project"}</Button>
            </div>
          </div>
          <Preview f={f} cal={cal} customerId={f.customer_id} />
        </form>
      )}
      <AnimatePresence>
        {saved && (
          <m.div role="status" aria-live="polite" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[var(--z-modal)] grid place-items-center bg-app/90 backdrop-blur-sm">
            <m.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={spring.bouncy} className="rounded-card border border-line bg-elevated p-8 text-center shadow-modal">
              <m.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ ...spring.bouncy, delay: 0.1 }} className="mx-auto mb-3 grid size-14 place-items-center rounded-full bg-success text-white"><Check className="size-8" aria-hidden="true" /></m.span>
              <h2 className="text-h2 font-semibold">Project created</h2>
              <p className="mt-1 text-small text-fg-muted">Project code</p>
              <p className="mt-0.5 rounded-ctl bg-surface-2 px-4 py-1.5 text-h3 font-semibold tabular">{saved.code}</p>
              <p className="mt-3 text-small text-fg-muted">Opening its hierarchy and escalation matrix…</p>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </PageContainer>
  );
}
