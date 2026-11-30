"use client";

import { AnimatePresence, m } from "motion/react";
import { ChevronLeft, ChevronRight, Copy, FileUp, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Combobox, FormField, Input, Select, Textarea } from "@/components/ui/form";
import { ConfirmDialog, Dialog, DialogContent, Drawer } from "@/components/ui/overlays";
import { PageShell } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { CountUp } from "@/components/ui";
import { useDirtyGuard } from "@/components/Unsaved";
import { api, ApiError, qs, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { MONTHS, WEEKDAYS, type CalendarFull, type CalendarSummary, type HolidayRow } from "@/lib/planning";
import { spring } from "@/lib/motion";
import { addDays, toIso, weekday, type DayType } from "@/lib/workdays";

const TYPE_CLASS: Record<DayType, string> = {
  WORKING: "bg-surface-2 text-fg-muted", WEEKLY_OFF: "bg-fg-subtle/25 text-fg-subtle", PUBLIC: "bg-danger text-white", CUSTOMER: "bg-warning text-white", LOCATION: "bg-info text-white", PROJECT: "bg-brand text-brand-on",
};
const TYPE_NAME: Record<DayType, string> = { WORKING: "Working day", WEEKLY_OFF: "Weekly off", PUBLIC: "Public holiday", CUSTOMER: "Customer holiday", LOCATION: "Location holiday", PROJECT: "Project holiday" };
const conflictOf = (e: unknown) => e instanceof ApiError && (e.detail as { code?: string } | undefined)?.code === "version_conflict";

/** One month as a small grid. Colour says what each day is; hover or focus shows the name; click opens the holiday drawer. */
function MiniMonth({ year, month, offs, byDate, onPick }: { year: number; month: number; offs: Set<number>; byDate: Map<string, HolidayRow>; onPick: (iso: string) => void }) {
  const first = toIso(new Date(Date.UTC(year, month, 1)));
  const lead = weekday(first);
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => addDays(first, i))];
  return (
    <div role="group" aria-label={`${MONTHS[month]} ${year}`} className="rounded-card border border-line bg-surface p-2.5">
      <h4 className="mb-1.5 text-small font-semibold">{MONTHS[month]}</h4>
      <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] text-fg-subtle" aria-hidden="true">{WEEKDAYS.map((d) => <span key={d}>{d[0]}</span>)}</div>
      <div className="mt-0.5 grid grid-cols-7 gap-0.5">
        {cells.map((iso, i) => {
          if (!iso) return <span key={i} />;
          const h = byDate.get(iso);
          const type: DayType = h ? h.type : offs.has(weekday(iso)) ? "WEEKLY_OFF" : "WORKING";
          const label = `${iso}: ${h ? `${TYPE_NAME[type]}, ${h.name}` : TYPE_NAME[type]}`;
          return (
            <button key={iso} type="button" onClick={() => onPick(iso)} title={label} aria-label={label}
              className={cn("grid aspect-square place-items-center rounded-[4px] text-[10px] font-medium transition-transform duration-[var(--dur-fast)] hover:scale-125 focus-visible:z-10 focus-visible:outline-none focus-visible:shadow-glow", TYPE_CLASS[type])}>
              {Number(iso.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function HolidayDrawer({ cal, date, existing, customers, locations, canEdit, onClose, onSaved }: { cal: CalendarFull; date: string; existing: HolidayRow | null; customers: Row[]; locations: Row[]; canEdit: boolean; onClose: () => void; onSaved: (c: CalendarFull) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ date, name: existing?.name ?? "", type: (existing?.type ?? "PUBLIC") as string, customer_id: existing?.customer_id ?? "", location_id: existing?.location_id ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = f.name !== (existing?.name ?? "") || f.date !== date || (!existing && !!f.name);
  useDirtyGuard(dirty && canEdit);
  async function save() {
    if (!f.name.trim()) { setErr("Enter the holiday name"); return; }
    setBusy(true); setErr(null);
    try {
      const r = existing
        ? await api<CalendarFull>(`/calendars/${cal.id}/holidays/${existing.id}`, { method: "PATCH", body: { version: cal.version, name: f.name, date: f.date } })
        : await api<CalendarFull>(`/calendars/${cal.id}/holidays`, { method: "POST", body: { version: cal.version, holidays: [{ date: f.date, name: f.name, type: f.type, customer_id: f.type === "CUSTOMER" ? f.customer_id || null : null, location_id: f.type === "LOCATION" ? f.location_id || null : null }] } });
      toast.success(existing ? "Holiday saved" : "Holiday added"); onSaved(r); onClose();
    } catch (e) { if (conflictOf(e)) { toast.warning("Someone else changed this calendar. The latest version is shown."); onSaved(await api<CalendarFull>(`/calendars/${cal.id}`)); onClose(); } else setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  async function remove() {
    if (!existing) return;
    try { onSaved(await api<CalendarFull>(`/calendars/${cal.id}/holidays/${existing.id}${qs({ version: cal.version })}`, { method: "DELETE" })); toast.success("Holiday removed"); onClose(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not remove"); }
  }
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={existing ? "Edit holiday" : "Add a holiday"} description={cal.name}
      footer={canEdit ? <>{existing && <Button variant="ghost" className="mr-auto text-danger" onClick={remove}><Trash2 className="size-4" aria-hidden="true" />Remove</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>{existing ? "Save" : "Add holiday"}</Button></> : undefined}>
      <div className="space-y-4">
        <FormField label="Date" required><Input type="date" value={f.date} disabled={!canEdit} onChange={(e) => setF({ ...f, date: e.target.value })} /></FormField>
        <FormField label="Name" required error={err}><Input value={f.name} disabled={!canEdit} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
        <FormField label="Applies to" helper="Public holidays apply to every project. Customer and location holidays only to projects of that customer or location."><Select value={f.type} disabled={!canEdit || !!existing} onValueChange={(v) => setF({ ...f, type: v })} options={[{ value: "PUBLIC", label: "Everyone (public holiday)" }, { value: "CUSTOMER", label: "One customer" }, { value: "LOCATION", label: "One location" }]} /></FormField>
        {f.type === "CUSTOMER" && <FormField label="Customer" required><Combobox value={f.customer_id} disabled={!canEdit || !!existing} onValueChange={(v) => setF({ ...f, customer_id: v })} placeholder="Choose a customer" options={customers.map((c) => ({ value: c.id, label: String(c.name) }))} /></FormField>}
        {f.type === "LOCATION" && <FormField label="Location" required><Combobox value={f.location_id} disabled={!canEdit || !!existing} onValueChange={(v) => setF({ ...f, location_id: v })} placeholder="Choose a location" options={locations.map((c) => ({ value: c.id, label: String(c.name) }))} /></FormField>}
      </div>
    </Drawer>
  );
}

/** Reads a Google Calendar export (.ics): every all-day event becomes a holiday row. Nothing leaves the browser. */
function icsToCsv(ics: string, type: "PUBLIC" | "LOCATION", locationCode: string): string {
  const text = ics.replace(/\r?\n[ \t]/g, ""); // folded lines are joined
  const rows: string[] = ["date,name,type,customer_code,location_code"];
  for (const block of text.split("BEGIN:VEVENT").slice(1)) {
    const start = /DTSTART[^:\n]*:(\d{4})(\d{2})(\d{2})/.exec(block);
    const name = /SUMMARY[^:\n]*:(.*)/.exec(block)?.[1]?.trim().replace(/\\,/g, ",").replace(/\\;/g, ";");
    if (!start || !name) continue;
    rows.push(`${start[1]}-${start[2]}-${start[3]},"${name.replace(/"/g, '""')}",${type},,${type === "LOCATION" ? locationCode : ""}`);
  }
  return rows.join("\n") + "\n";
}

type Preview = { rows: { line: number; date: string | null; name: string | null; type: string; status: "ok" | "duplicate" | "error"; note: string | null }[]; summary: { ok: number; duplicate: number; error: number } };
function CsvDialog({ cal, locations, onClose, onSaved }: { cal: CalendarFull; locations: Row[]; onClose: () => void; onSaved: (c: CalendarFull) => void }) {
  const toast = useToast();
  const [text, setText] = useState("date,name,type,customer_code,location_code\n");
  const [prev, setPrev] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [gLoc, setGLoc] = useState("");
  const run = async (dry: boolean, csv = text) => {
    setBusy(true); setErr(null);
    try {
      const r = await api<Preview & { calendar?: CalendarFull }>(`/calendars/${cal.id}/holidays/import-csv`, { method: "POST", body: { version: cal.version, csv, dry_run: dry } });
      if (dry) setPrev(r); else { toast.success(`${r.summary.ok} holiday${r.summary.ok === 1 ? "" : "s"} imported`); if (r.calendar) onSaved(r.calendar); onClose(); }
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not read the CSV"); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Import holidays (Google Calendar or CSV)" description="Columns: date (YYYY-MM-DD), name, and optionally type, customer_code, location_code. Check the preview before importing." className="max-w-3xl">
        <div className="space-y-3">
          <div className="rounded-card border border-line bg-surface-2/60 p-3">
            <p className="text-small font-medium">From Google Calendar, by location</p>
            <p className="mt-0.5 text-caption text-fg-muted">In Google Calendar open the holiday calendar of the country (or any calendar), choose Settings, then Export or the iCal address, and pick the downloaded .ics file here. Choose which location the holidays belong to.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <div className="w-64"><Combobox value={gLoc} onValueChange={setGLoc} placeholder="Location (or everyone)" searchPlaceholder="Search locations" options={[{ value: "", label: "Everyone (public holidays)" }, ...locations.map((l) => ({ value: String(l.code), label: `${l.name} (${l.code})` }))]} /></div>
              <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-ctl border border-line-strong bg-surface px-3 text-small font-medium shadow-soft hover:bg-surface-2 focus-within:shadow-glow"><FileUp className="size-4" aria-hidden="true" />Choose a Google Calendar (.ics) file
                <input type="file" accept=".ics,text/calendar" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; const csv = icsToCsv(await f.text(), gLoc ? "LOCATION" : "PUBLIC", gLoc); setText(csv); setPrev(null); await run(true, csv); }} /></label>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-ctl border border-line-strong bg-surface px-3 text-small font-medium shadow-soft hover:bg-surface-2 focus-within:shadow-glow"><FileUp className="size-4" aria-hidden="true" />Choose a CSV file
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); setPrev(null); } }} /></label>
            <span className="text-caption text-fg-muted">or paste the rows below</span>
          </div>
          <Textarea rows={6} aria-label="CSV text" value={text} onChange={(e) => { setText(e.target.value); setPrev(null); }} className="font-mono text-small" />
          {err && <p role="alert" className="text-small text-danger">{err}</p>}
          {prev && (
            <div>
              <p className="mb-1 text-small" aria-live="polite"><b>{prev.summary.ok}</b> will be imported, <b>{prev.summary.duplicate}</b> already exist, <b className={prev.summary.error ? "text-danger" : ""}>{prev.summary.error}</b> have errors.</p>
              <div className="max-h-56 overflow-auto rounded-card border border-line">
                <table className="w-full text-small"><thead className="sticky top-0 bg-surface-2"><tr><th className="px-2 py-1.5 text-left">Line</th><th className="px-2 py-1.5 text-left">Date</th><th className="px-2 py-1.5 text-left">Name</th><th className="px-2 py-1.5 text-left">Result</th></tr></thead>
                  <tbody>{prev.rows.map((r) => <tr key={r.line} className="border-t border-line"><td className="px-2 py-1 tabular">{r.line}</td><td className="px-2 py-1">{r.date}</td><td className="px-2 py-1">{r.name}</td><td className="px-2 py-1"><Badge tone={r.status === "ok" ? "success" : r.status === "duplicate" ? "neutral" : "danger"}>{r.status === "ok" ? "will import" : r.status}</Badge> <span className="text-fg-muted">{r.note}</span></td></tr>)}</tbody></table>
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="secondary" loading={busy && !prev} onClick={() => void run(true)}>Preview</Button><Button loading={busy && !!prev} disabled={!prev || prev.summary.error > 0 || prev.summary.ok === 0} onClick={() => void run(false)}>Import {prev?.summary.ok || ""}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BulkDialog({ cal, onClose, onSaved }: { cal: CalendarFull; onClose: () => void; onSaved: (c: CalendarFull) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState([{ date: "", name: "" }, { date: "", name: "" }, { date: "", name: "" }]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const filled = rows.filter((r) => r.date && r.name.trim());
  async function save() {
    setBusy(true); setErr(null);
    try { onSaved(await api<CalendarFull>(`/calendars/${cal.id}/holidays`, { method: "POST", body: { version: cal.version, holidays: filled.map((r) => ({ date: r.date, name: r.name, type: "PUBLIC" })) } })); toast.success(`${filled.length} holiday${filled.length === 1 ? "" : "s"} added`); onClose(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not add"); } finally { setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Add several public holidays" description="Fill a row for each holiday. Empty rows are ignored." className="max-w-lg">
        <div className="space-y-2">
          {rows.map((r, i) => <div key={i} className="flex gap-2"><Input type="date" aria-label={`Date ${i + 1}`} value={r.date} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} className="w-40" /><Input aria-label={`Name ${i + 1}`} placeholder="Holiday name" value={r.name} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></div>)}
          <Button variant="ghost" size="sm" onClick={() => setRows([...rows, { date: "", name: "" }])}><Plus className="size-4" aria-hidden="true" />Another row</Button>
          {err && <p role="alert" className="text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!filled.length} onClick={save}>Add {filled.length || ""}</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SimpleDialog({ title, description, initial, confirm, onClose, onSubmit }: { title: string; description?: string; initial: { name: string; description?: string }; confirm: string; onClose: () => void; onSubmit: (v: { name: string; description: string }) => Promise<void> }) {
  const [name, setName] = useState(initial.name);
  const [desc, setDesc] = useState(initial.description ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={title} description={description} className="max-w-md">
        <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return setErr("Enter a name"); setBusy(true); setErr(null); try { await onSubmit({ name, description: desc }); onClose(); } catch (x) { setErr(x instanceof Error ? x.message : "Failed"); } finally { setBusy(false); } }}>
          <FormField label="Name" required error={err}><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></FormField>
          <FormField label="Description"><Input value={desc} maxLength={300} onChange={(e) => setDesc(e.target.value)} /></FormField>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>{confirm}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Working calendars: weekly offs, the year heatmap, the holiday table, bulk add and CSV import. */
export default function CalendarsPage({ embedded }: { embedded?: boolean } = {}) {
  const { can } = useAuth();
  const toast = useToast();
  const canView = can("masters.view"), canCreate = can("masters.create"), canEdit = can("masters.edit");
  const [list, setList] = useState<CalendarSummary[] | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [cal, setCal] = useState<CalendarFull | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [year, setYear] = useState(new Date().getFullYear());
  const [dir, setDir] = useState(1);
  const [offs, setOffs] = useState<number[]>([]);
  const [customers, setCustomers] = useState<Row[]>([]);
  const [locations, setLocations] = useState<Row[]>([]);
  const [drawer, setDrawer] = useState<{ date: string; existing: HolidayRow | null } | null>(null);
  const [dialog, setDialog] = useState<"csv" | "bulk" | "new" | "clone" | "rename" | null>(null);
  const [q, setQ] = useState(""), [type, setType] = useState("ALL");
  const [month, setMonth] = useState(new Date().getMonth());
  const [busy, setBusy] = useState(false);
  const [deactivate, setDeactivate] = useState(false);

  const loadList = useCallback(async (pick?: string) => {
    try { setErr(null); const r = await api<{ items: CalendarSummary[] }>("/calendars"); setList(r.items); setSel((s) => pick ?? s ?? r.items[0]?.id ?? null); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load calendars"); }
  }, []);
  useEffect(() => { if (canView) void loadList(); }, [canView, loadList]);
  useEffect(() => {
    if (!canView) return;
    api<Page<Row>>("/customers?size=200").then((r) => setCustomers(r.items)).catch(() => {});
    api<Page<Row>>("/locations?size=200").then((r) => setLocations(r.items)).catch(() => {});
  }, [canView]);
  const loadCal = useCallback(async (id: string) => { try { const c = await api<CalendarFull>(`/calendars/${id}`); setCal(c); setOffs(c.weekly_offs); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the calendar"); } }, []);
  useEffect(() => { if (sel) { setCal(null); void loadCal(sel); } }, [sel, loadCal]);
  const applyCal = (c: CalendarFull) => { setCal(c); setOffs(c.weekly_offs); void loadList(); };

  const dirtyOffs = !!cal && JSON.stringify([...offs].sort()) !== JSON.stringify([...cal.weekly_offs].sort());
  useDirtyGuard(dirtyOffs && canEdit);
  const byDate = useMemo(() => new Map((cal?.holidays ?? []).map((h) => [h.date, h])), [cal]);
  const offSet = useMemo(() => new Set(offs), [offs]);
  // working days, counting weekly offs and PUBLIC holidays only (customer and location holidays belong to particular projects)
  const counters = useMemo(() => {
    const pub = new Set((cal?.holidays ?? []).filter((h) => h.type === "PUBLIC").map((h) => h.date));
    const count = (from: string, to: string) => { let n = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (!offSet.has(weekday(d)) && !pub.has(d)) n++; return n; };
    const mFirst = toIso(new Date(Date.UTC(year, month, 1))), mLast = toIso(new Date(Date.UTC(year, month + 1, 0)));
    return { month: count(mFirst, mLast), year: count(`${year}-01-01`, `${year}-12-31`) };
  }, [cal, offSet, year, month]);

  async function saveOffs() {
    if (!cal) return;
    setBusy(true);
    try { applyCal(await api<CalendarFull>(`/calendars/${cal.id}`, { method: "PATCH", body: { version: cal.version, weekly_offs: offs } })); toast.success("Weekly offs saved"); }
    catch (e) { if (conflictOf(e)) { toast.warning("Someone else changed this calendar. The latest version is shown."); void loadCal(cal.id); } else toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  async function patch(body: object, msg: string) {
    if (!cal) return;
    try { applyCal(await api<CalendarFull>(`/calendars/${cal.id}`, { method: "PATCH", body: { version: cal.version, ...body } })); toast.success(msg); }
    catch (e) { if (conflictOf(e)) { toast.warning("Someone else changed this calendar. The latest version is shown."); void loadCal(cal.id); } else toast.error(e instanceof Error ? e.message : "Could not save"); }
  }
  const holidays = useMemo(() => (cal?.holidays ?? []).filter((h) => h.date.startsWith(String(year)) && (type === "ALL" || h.type === type) && (!q || h.name.toLowerCase().includes(q.toLowerCase()))), [cal, year, type, q]);

  if (!canView) return <PermissionDenied description="Master data needs the Master data: View permission. Ask an Admin." />;
  if (err && !list) return <ErrorState description={err} onRetry={() => void loadList()} />;
  const pick = (iso: string) => setDrawer({ date: iso, existing: byDate.get(iso) ?? null });

  return (
    <PageShell embedded={embedded} title="Calendars" description="Weekly offs and holidays that decide what a working day is. Each project uses one calendar." breadcrumbs={[{ label: "Masters", href: "/masters" }, { label: "Calendars" }]}
      actions={canCreate && <Button onClick={() => setDialog("new")}><Plus className="size-4" aria-hidden="true" />New calendar</Button>}>
      <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <aside aria-label="Calendars" className="min-w-0">
          {!list ? <div className="space-y-2" role="status" aria-label="Loading calendars">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div> : (
            <ul role="listbox" aria-label="Calendar list" className="space-y-1">
              {list.map((c, i) => (
                <m.li key={c.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.gentle, delay: i * 0.03 }}>
                  <button type="button" role="option" aria-selected={c.id === sel} onClick={() => setSel(c.id)} className={cn("w-full rounded-ctl border px-3 py-2 text-left focus-visible:outline-none focus-visible:shadow-glow", c.id === sel ? "border-brand bg-brand-soft" : "border-transparent hover:bg-surface-2")}>
                    <div className="flex items-center justify-between gap-2"><span className="truncate text-small font-medium">{c.name}</span>{c.is_default && <Badge tone="brand">Default</Badge>}{c.status === "INACTIVE" && <Badge>inactive</Badge>}</div>
                    <div className="text-caption text-fg-muted">{c.holiday_count} holidays · {c.project_count} project{c.project_count === 1 ? "" : "s"}</div>
                  </button>
                </m.li>
              ))}
            </ul>
          )}
        </aside>

        <section aria-label="Calendar editor" className="min-w-0 space-y-5">
          {!cal ? <div className="space-y-3" role="status" aria-label="Loading calendar"><Skeleton className="h-10 w-72" /><Skeleton className="h-64 w-full" /></div> : (
            <>
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><h2 className="truncate text-h2 font-semibold">{cal.name} {cal.is_default && <Badge tone="brand">Default</Badge>}</h2>{cal.description && <p className="text-small text-fg-muted">{cal.description}</p>}</div>
                <div className="flex flex-wrap gap-2">
                  {canEdit && <Button variant="secondary" size="sm" onClick={() => setDialog("rename")}>Rename</Button>}
                  {canCreate && <Button variant="secondary" size="sm" onClick={() => setDialog("clone")}><Copy className="size-4" aria-hidden="true" />Clone</Button>}
                  {canEdit && !cal.is_default && cal.status === "ACTIVE" && <Button variant="secondary" size="sm" onClick={() => void patch({ is_default: true }, "Now the default calendar")}>Make default</Button>}
                  {canEdit && !cal.is_default && (cal.status === "ACTIVE" ? <Button variant="ghost" size="sm" className="text-danger" onClick={() => setDeactivate(true)}>Deactivate</Button> : <Button variant="secondary" size="sm" onClick={() => void patch({ status: "ACTIVE" }, "Calendar activated")}>Activate</Button>)}
                </div>
              </header>

              <section aria-labelledby="offs" className="space-y-2">
                <h3 id="offs" className="text-h4 font-semibold">Weekly offs</h3>
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Days of the week that are off">
                  {WEEKDAYS.map((d, i) => { const on = offs.includes(i); return (
                    <button key={d} type="button" aria-pressed={on} disabled={!canEdit} onClick={() => setOffs(on ? offs.filter((x) => x !== i) : [...offs, i])} className={cn("h-9 min-w-12 rounded-full border px-3 text-small font-medium transition-[background-color,transform] duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:shadow-glow active:scale-95 disabled:cursor-default", on ? "border-brand bg-brand text-brand-on" : "border-line bg-surface text-fg-muted hover:bg-surface-2")}>{d}</button>); })}
                  {canEdit && dirtyOffs && <><Button size="sm" loading={busy} onClick={saveOffs}>Save</Button><Button variant="ghost" size="sm" onClick={() => setOffs(cal.weekly_offs)}>Discard</Button></>}
                </div>
                {offs.length >= 7 && <p role="alert" className="text-small text-danger">A calendar cannot have every weekday off.</p>}
              </section>

              <section aria-labelledby="year" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon-sm" aria-label="Previous year" onClick={() => { setDir(-1); setYear(year - 1); }}><ChevronLeft className="size-4" aria-hidden="true" /></Button>
                    <h3 id="year" className="w-16 text-center text-h3 font-semibold tabular">{year}</h3>
                    <Button variant="ghost" size="icon-sm" aria-label="Next year" onClick={() => { setDir(1); setYear(year + 1); }}><ChevronRight className="size-4" aria-hidden="true" /></Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-small" aria-live="polite">
                    <label className="flex items-center gap-1.5 text-fg-muted">Month <Select aria-label="Month for the counter" value={String(month)} onValueChange={(v) => setMonth(Number(v))} options={MONTHS.map((n, i) => ({ value: String(i), label: n }))} className="w-32" /></label>
                    <span>Working days in {MONTHS[month]}: <b className="tabular text-brand-fg"><CountUp value={counters.month} ms={400} /></b></span>
                    <span>in {year}: <b className="tabular text-brand-fg"><CountUp value={counters.year} ms={600} /></b></span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3 text-caption text-fg-muted" aria-label="Legend">
                  {(["WORKING", "WEEKLY_OFF", "PUBLIC", "CUSTOMER", "LOCATION"] as DayType[]).map((t) => <span key={t} className="inline-flex items-center gap-1.5"><span className={cn("size-3 rounded-[3px]", TYPE_CLASS[t])} />{TYPE_NAME[t]}</span>)}
                </div>
                <AnimatePresence mode="wait" initial={false}>
                  <m.div key={year} initial={{ opacity: 0, x: 24 * dir }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 * dir }} transition={{ duration: 0.18 }} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {MONTHS.map((_, mo) => <MiniMonth key={mo} year={year} month={mo} offs={offSet} byDate={byDate} onPick={pick} />)}
                  </m.div>
                </AnimatePresence>
                <p className="text-caption text-fg-muted">Click a day to add or edit its holiday.</p>
              </section>

              <section aria-labelledby="hol" className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 id="hol" className="mr-auto text-h4 font-semibold">Holidays in {year}</h3>
                  <Input aria-label="Search holidays" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="w-40" />
                  <div className="w-44"><Select aria-label="Type" value={type} onValueChange={setType} options={[{ value: "ALL", label: "All types" }, { value: "PUBLIC", label: "Public" }, { value: "CUSTOMER", label: "Customer" }, { value: "LOCATION", label: "Location" }]} /></div>
                  {canEdit && <><Button variant="secondary" size="sm" onClick={() => setDialog("bulk")}><Plus className="size-4" aria-hidden="true" />Add several</Button><Button variant="secondary" size="sm" onClick={() => setDialog("csv")}><FileUp className="size-4" aria-hidden="true" />Import CSV</Button></>}
                </div>
                {holidays.length === 0 ? <EmptyState title="No holidays" description={canEdit ? "Click a day above, add several, or import a CSV." : `Nothing is listed for ${year}.`} /> : (
                  <div className="overflow-x-auto rounded-card border border-line">
                    <table className="w-full min-w-[34rem] text-small">
                      <thead className="bg-surface-2"><tr><th className="px-3 py-2 text-left font-semibold">Date</th><th className="px-3 py-2 text-left font-semibold">Holiday</th><th className="px-3 py-2 text-left font-semibold">Applies to</th></tr></thead>
                      <tbody>{holidays.map((h) => (
                        <tr key={h.id} className="border-t border-line hover:bg-surface-2 motion-safe:animate-[fade-up_var(--dur-slow)_var(--ease-out)_both]">
                          <td className="px-3 py-2 tabular"><button type="button" onClick={() => pick(h.date)} className="rounded-md text-brand-fg hover:underline focus-visible:outline-none focus-visible:shadow-glow">{h.date}</button></td>
                          <td className="px-3 py-2">{h.name}</td>
                          <td className="px-3 py-2"><Badge tone={h.type === "PUBLIC" ? "danger" : h.type === "CUSTOMER" ? "warning" : "info"}>{h.type === "PUBLIC" ? "Everyone" : h.type === "CUSTOMER" ? `Customer: ${h.customer_name ?? ""}` : h.type === "LOCATION" ? `Location: ${h.location_name ?? ""}` : "Project"}</Badge></td>
                        </tr>))}</tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </section>
      </div>

      {drawer && cal && <HolidayDrawer cal={cal} date={drawer.date} existing={drawer.existing} customers={customers} locations={locations} canEdit={canEdit} onClose={() => setDrawer(null)} onSaved={applyCal} />}
      {dialog === "csv" && cal && <CsvDialog cal={cal} locations={locations} onClose={() => setDialog(null)} onSaved={applyCal} />}
      {dialog === "bulk" && cal && <BulkDialog cal={cal} onClose={() => setDialog(null)} onSaved={applyCal} />}
      {dialog === "new" && <SimpleDialog title="New calendar" description="Starts with Saturday and Sunday off. Change that after creating it." initial={{ name: "" }} confirm="Create" onClose={() => setDialog(null)}
        onSubmit={async (v) => { const c = await api<CalendarFull>("/calendars", { method: "POST", body: { name: v.name, description: v.description || null } }); toast.success("Calendar created"); await loadList(c.id); }} />}
      {dialog === "clone" && cal && <SimpleDialog title={`Clone ${cal.name}`} description="Copies the weekly offs and all holidays." initial={{ name: `${cal.name} (copy)` }} confirm="Clone" onClose={() => setDialog(null)}
        onSubmit={async (v) => { const c = await api<CalendarFull>(`/calendars/${cal.id}/clone`, { method: "POST", body: { name: v.name } }); toast.success("Calendar cloned"); await loadList(c.id); }} />}
      {dialog === "rename" && cal && <SimpleDialog title="Rename calendar" initial={{ name: cal.name, description: cal.description ?? "" }} confirm="Save" onClose={() => setDialog(null)}
        onSubmit={async (v) => { applyCal(await api<CalendarFull>(`/calendars/${cal.id}`, { method: "PATCH", body: { version: cal.version, name: v.name, description: v.description } })); toast.success("Saved"); }} />}
      <ConfirmDialog open={deactivate} onOpenChange={setDeactivate} destructive title={`Deactivate ${cal?.name}?`} confirmLabel="Deactivate" description="Projects keep using it until they close, but it can no longer be chosen for new projects. A calendar used by an open project cannot be deactivated." onConfirm={() => patch({ status: "INACTIVE" }, "Calendar deactivated")} />
    </PageShell>
  );
}
