"use client";

import { ArrowDown, ArrowUp, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Combobox, FormField, Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlays";
import { PageShell } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import { api, ApiError, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Blocking, Country, Location } from "@/lib/masters";

type Draft = { name: string; address: string; city: string; country_id: string; timezone: string; calendar_id: string; status: string };
const blank: Draft = { name: "", address: "", city: "", country_id: "", timezone: "", calendar_id: "", status: "ACTIVE" };

function LocationDrawer({ loc, countries, canEdit, onClose, onSaved }: { loc: Location | "new"; countries: Country[]; canEdit: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const cur = loc === "new" ? null : loc;
  const [f, setF] = useState<Draft>(cur ? { name: cur.name, address: cur.address ?? "", city: cur.city ?? "", country_id: cur.country_id ?? "", timezone: cur.timezone ?? "", calendar_id: cur.calendar_id ?? "", status: cur.status } : blank);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  const [cals, setCals] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { api<{ items: { id: string; name: string; status: string }[] }>("/calendars").then((r) => setCals(r.items.filter((c) => c.status === "ACTIVE"))).catch(() => {}); }, []);
  useEffect(() => { if (cur) api<{ items: { id: string; name: string }[] }>(`/locations/${cur.id}/customers`).then((r) => setUsers(r.items)).catch(() => {}); }, [cur]);
  const dirty = JSON.stringify(f) !== JSON.stringify(cur ? { name: cur.name, address: cur.address ?? "", city: cur.city ?? "", country_id: cur.country_id ?? "", timezone: cur.timezone ?? "", calendar_id: cur.calendar_id ?? "", status: cur.status } : blank);
  useDirtyGuard(dirty && canEdit);
  async function save() {
    if (!f.name.trim()) { setErr("Enter the location name"); return; }
    setBusy(true); setErr(null);
    try {
      const body = { name: f.name, address: f.address || null, city: f.city || null, country_id: f.country_id || null, timezone: f.timezone || null, calendar_id: f.calendar_id || null };
      if (cur) await api(`/locations/${cur.id}`, { method: "PATCH", body: { ...body, status: f.status, version: cur.version } }); else await api("/locations", { method: "POST", body });
      toast.success(cur ? "Location saved" : "Location created"); onSaved(); onClose();
    } catch (e) {
      const d = e instanceof ApiError ? (e.detail as { code?: string; blocking_projects?: Blocking[] } | undefined) : undefined;
      if (d?.code === "version_conflict") { toast.warning("Someone else changed this location. The latest version is shown."); onSaved(); onClose(); }
      else setErr(e instanceof Error ? e.message : "Could not save");
    } finally { setBusy(false); }
  }
  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} title={cur ? `${cur.code}  ${cur.name}` : "New location"} description={cur ? undefined : "The location code is generated when you save."}
      footer={canEdit ? <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!dirty} onClick={save}>{cur ? "Save changes" : "Create location"}</Button></> : undefined}>
      <div className="space-y-4">
        {cur && <FormField label="Location code" helper="Set automatically. It cannot be changed."><Input value={cur.code} readOnly disabled /></FormField>}
        <FormField label="Name" required error={err && !f.name.trim() ? err : null}><Input value={f.name} disabled={!canEdit} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
        <FormField label="Address"><Input value={f.address} disabled={!canEdit} onChange={(e) => setF({ ...f, address: e.target.value })} /></FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="City"><Input value={f.city} disabled={!canEdit} onChange={(e) => setF({ ...f, city: e.target.value })} /></FormField>
          <FormField label="Time zone" helper="For example Asia/Kolkata."><Input value={f.timezone} disabled={!canEdit} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></FormField>
        </div>
        <FormField label="Holiday calendar" helper="Weekly offs and holidays for this location. A new project at this location starts with this calendar, and plan dates skip its days off."><Select value={f.calendar_id || "__none"} disabled={!canEdit} onValueChange={(v) => setF({ ...f, calendar_id: v === "__none" ? "" : v })} placeholder="Choose a calendar" options={[{ value: "__none", label: "None (use the default calendar)" }, ...cals.map((c) => ({ value: c.id, label: c.name }))]} /></FormField>
        <FormField label="Country"><Combobox value={f.country_id} disabled={!canEdit} onValueChange={(v) => setF({ ...f, country_id: v })} placeholder="Choose a country" searchPlaceholder="Search countries" options={countries.map((c) => ({ value: c.id, label: `${c.flag} ${c.name}` }))} /></FormField>
        {cur && <FormField label="Status" helper="A location used by an active project cannot be deactivated."><Select value={f.status} disabled={!canEdit} onValueChange={(v) => setF({ ...f, status: v })} options={[{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }]} /></FormField>}
        {cur && <div className="text-small"><span className="text-fg-muted">Used by </span><Badge tone={users.length ? "brand" : "neutral"}>{users.length} customer{users.length === 1 ? "" : "s"}</Badge> {users.map((u) => <span key={u.id} className="mr-1 text-fg-muted">{u.name}</span>)}</div>}
        {err && f.name.trim() && <p role="alert" className="text-small text-danger">{err}</p>}
      </div>
    </Drawer>
  );
}

/** The global location list: search, filters, sorting, paging, create and edit. */
export default function LocationsPage({ embedded }: { embedded?: boolean } = {}) {
  const { can } = useAuth();
  const [rows, setRows] = useState<Location[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(""), [qd, setQd] = useState("");
  const [status, setStatus] = useState("ACTIVE"), [country, setCountry] = useState("");
  const [countries, setCountries] = useState<Country[]>([]);
  const [sort, setSort] = useState("name"), [dir, setDir] = useState<"asc" | "desc">("asc");
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Location | "new" | null>(null);
  const size = 20;
  useEffect(() => { const t = setTimeout(() => { setQd(q); setPage(1); }, 250); return () => clearTimeout(t); }, [q]);
  useEffect(() => { api<{ items: Country[] }>("/countries").then((r) => setCountries(r.items)).catch(() => {}); }, []);
  const load = useCallback(async () => {
    try { setErr(null); const r = await api<Page<Location>>(`/locations${qs({ q: qd || undefined, status: status === "ALL" ? undefined : status, country_id: country || undefined, sort, dir, page, size })}`); setRows(r.items); setTotal(r.total); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load locations"); }
  }, [qd, status, country, sort, dir, page]);
  useEffect(() => { void load(); }, [load]);

  if (!can("masters.view")) return <PermissionDenied description="Master data needs the Master data: View permission. Ask an Admin." />;
  const pages = Math.max(1, Math.ceil(total / size));
  const head = (k: string, label: string) => (
    <th key={k} scope="col" aria-sort={sort === k ? (dir === "asc" ? "ascending" : "descending") : "none"} className="px-3 py-2 text-left font-semibold">
      <button type="button" onClick={() => { if (sort === k) setDir(dir === "asc" ? "desc" : "asc"); else { setSort(k); setDir("asc"); } setPage(1); }} className="inline-flex items-center gap-1 rounded-md hover:text-brand-fg focus-visible:outline-none focus-visible:shadow-glow">{label}{sort === k && (dir === "asc" ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" />)}</button>
    </th>
  );
  return (
    <PageShell embedded={embedded} title="Locations" description="The global location list. Map locations to customers from the Masters screen." breadcrumbs={[{ label: "Masters", href: "/masters" }, { label: "Locations" }]}
      actions={can("masters.create") && <Button onClick={() => setOpen("new")}><Plus className="size-4" aria-hidden="true" />New location</Button>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Search locations" className="pl-9" placeholder="Search locations" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="w-40"><Select aria-label="Status" value={status} onValueChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }, { value: "ALL", label: "All statuses" }]} /></div>
        <div className="w-56"><Combobox value={country} onValueChange={(v) => { setCountry(v === country ? "" : v); setPage(1); }} placeholder="All countries" searchPlaceholder="Search countries" options={countries.map((c) => ({ value: c.id, label: `${c.flag} ${c.name}` }))} /></div>
        {country && <Button variant="ghost" size="sm" onClick={() => setCountry("")}>Clear country</Button>}
        <span className="ml-auto text-small text-fg-muted" aria-live="polite">{total} location{total === 1 ? "" : "s"}</span>
      </div>
      {err ? <ErrorState description={err} onRetry={() => void load()} /> : !rows ? <Skeleton className="h-72 w-full" /> : rows.length === 0 ? <EmptyState title="No locations" description={can("masters.create") ? "Create the first location." : "Nothing matches your filters."} actionLabel={can("masters.create") ? "New location" : undefined} onAction={() => setOpen("new")} /> : (
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full min-w-[44rem] text-small">
            <thead className="bg-surface-2"><tr>{head("code", "Code")}{head("name", "Name")}{head("city", "City")}<th scope="col" className="px-3 py-2 text-left font-semibold">Country</th>{head("status", "Status")}<th scope="col" className="px-3 py-2 text-left font-semibold">Customers</th></tr></thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id} className="border-t border-line hover:bg-surface-2 motion-safe:animate-[fade-up_var(--dur-slow)_var(--ease-out)_both]">
                  <td className="px-3 py-2 font-medium"><button type="button" onClick={() => setOpen(l)} className="rounded-md text-brand-fg hover:underline focus-visible:outline-none focus-visible:shadow-glow">{l.code}</button></td>
                  <td className="px-3 py-2">{l.name}</td>
                  <td className="px-3 py-2">{l.city ? <span className="rounded-full bg-surface-2 px-2 py-0.5 text-caption">{l.city}</span> : <span className="text-fg-subtle">—</span>}</td>
                  <td className="px-3 py-2 text-fg-muted">{l.flag} {l.country ?? "—"}</td>
                  <td className="px-3 py-2"><Badge tone={l.status === "ACTIVE" ? "success" : "neutral"}>{l.status.toLowerCase()}</Badge></td>
                  <td className="px-3 py-2"><Badge tone={l.customer_count ? "brand" : "neutral"}>used by {l.customer_count} customer{l.customer_count === 1 ? "" : "s"}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && <nav aria-label="Pages" className="mt-3 flex items-center justify-end gap-2 text-small"><Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="tabular">Page {page} of {pages}</span><Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button></nav>}
      {open && <LocationDrawer loc={open} countries={countries} canEdit={open === "new" ? can("masters.create") : can("masters.edit")} onClose={() => setOpen(null)} onSaved={() => void load()} />}
    </PageShell>
  );
}
