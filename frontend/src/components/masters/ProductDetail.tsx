"use client";

import { ArrowLeft, ArrowRight, Check, Plus, Tag, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { FormField, Input, Select, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent, Drawer } from "@/components/ui/overlays";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/navigation";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { cellKey, onColor, SIZE_PRESETS, type Color, type Grid, type ProductDetail as PD, type Size } from "@/lib/masters";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A product: Details, Colors (up to the limit), Sizes (with presets) and the Variants grid (color rows x size columns). */
export default function ProductDetail({ id, canEdit, canCreate, onClose, onChanged }: { id: string | null; canEdit: boolean; canCreate: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [p, setP] = useState<PD | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState("details");
  const load = useCallback(async (pid: string) => { try { setErr(null); setP(await api<PD>(`/products/${pid}`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the product"); } }, []);
  useEffect(() => { if (id) void load(id); }, [id, load]);

  const conflict = (e: unknown) => {
    if (e instanceof ApiError && (e.detail as { code?: string })?.code === "version_conflict") { toast.warning("Someone else changed this product. The latest version is shown."); if (p) void load(p.id); return true; }
    return false;
  };
  const saved = (r: PD, msg: string) => { setP(r); toast.success(msg); onChanged(); };

  return (
    <Drawer open onOpenChange={(o) => !o && onClose()} width="max-w-5xl" title={id ? (p ? `${p.code}  ${p.name}` : "Product") : "New product"} description={id ? undefined : "The product code is generated when you save."}>
      {id && err ? <ErrorState description={err} onRetry={() => void load(id)} /> : id && !p ? <div className="space-y-3" role="status" aria-label="Loading"><Skeleton className="h-10 w-64" /><Skeleton className="h-64 w-full" /></div> : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList aria-label="Product sections"><TabsTrigger value="details">Details</TabsTrigger><TabsTrigger value="colors" disabled={!p}>Colors {p && <Badge>{p.colors.length}</Badge>}</TabsTrigger><TabsTrigger value="sizes" disabled={!p}>Sizes {p && <Badge>{p.sizes.length}</Badge>}</TabsTrigger><TabsTrigger value="variants" disabled={!p}>Variants</TabsTrigger></TabsList>
          <TabsContent value="details"><Details p={p} canEdit={p ? canEdit : canCreate} onSaved={(r, created) => { setP(r); toast.success(created ? `Product ${r.code} created` : "Product saved"); onChanged(); if (created) setTab("colors"); }} conflict={conflict} /></TabsContent>
          {p && <TabsContent value="colors"><Colors p={p} canEdit={canEdit} onSaved={(r) => saved(r, "Colors saved")} conflict={conflict} /></TabsContent>}
          {p && <TabsContent value="sizes"><Sizes p={p} canEdit={canEdit} onSaved={(r) => saved(r, "Sizes saved")} conflict={conflict} /></TabsContent>}
          {p && <TabsContent value="variants"><Variants p={p} canEdit={canEdit} /></TabsContent>}
        </Tabs>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------------------------- Details
function Details({ p, canEdit, onSaved, conflict }: { p: PD | null; canEdit: boolean; onSaved: (p: PD, created: boolean) => void; conflict: (e: unknown) => boolean }) {
  const [f, setF] = useState({ code: "", name: p?.name ?? "", category: p?.category ?? "", vendor: p?.vendor ?? "", details: p?.details ?? "", description: p?.description ?? "", status: (p?.status ?? "ACTIVE") as string });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { if (p) { setF({ code: "", name: p.name, category: p.category ?? "", vendor: p.vendor ?? "", details: p.details ?? "", description: p.description ?? "", status: p.status }); api<{ items: { id: string; name: string }[] }>(`/products/${p.id}/customers`).then((r) => setUsers(r.items)).catch(() => {}); } }, [p]);
  const dirty = !p ? !!f.name : f.name !== p.name || f.category !== (p.category ?? "") || f.vendor !== (p.vendor ?? "") || f.details !== (p.details ?? "") || f.description !== (p.description ?? "") || f.status !== p.status;
  useDirtyGuard(dirty && canEdit);
  async function save() {
    if (!f.name.trim()) { setErr("Enter the product name"); return; }
    setBusy(true); setErr(null);
    try {
      const body = { name: f.name, category: f.category, vendor: f.vendor, details: f.details, description: f.description, ...(!p && f.code.trim() ? { code: f.code.trim() } : {}) };
      const r = p ? await api<PD>(`/products/${p.id}`, { method: "PATCH", body: { ...body, status: f.status, version: p.version } }) : await api<PD>("/products", { method: "POST", body });
      onSaved(r, !p);
    } catch (e) { if (!conflict(e)) setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  return (
    <div className="max-w-xl space-y-4">
      {p && <FormField label="Product ID" helper="Set automatically. It cannot be changed."><Input value={p.code} readOnly disabled /></FormField>}
      {!p && <FormField label="Product ID" helper="Optional, for example TPLM or ERP. Leave empty to get PRD-0001, PRD-0002 and so on."><Input value={f.code} maxLength={50} onChange={(e) => setF({ ...f, code: e.target.value })} /></FormField>}
      <FormField label="Name" required error={err && !f.name.trim() ? err : null}><Input value={f.name} disabled={!canEdit} onChange={(e) => setF({ ...f, name: e.target.value })} /></FormField>
      <FormField label="Category" helper="For example PLM, ERP, MES, Finance."><Input value={f.category} disabled={!canEdit} onChange={(e) => setF({ ...f, category: e.target.value })} /></FormField>
      <FormField label="Vendor" helper="Who makes or supplies the product."><Input value={f.vendor} disabled={!canEdit} maxLength={120} onChange={(e) => setF({ ...f, vendor: e.target.value })} /></FormField>
      <FormField label="Short description"><Textarea value={f.description} disabled={!canEdit} maxLength={500} rows={2} onChange={(e) => setF({ ...f, description: e.target.value })} /></FormField>
      <FormField label="Product in detail" helper="What it covers: modules, scope notes, who uses it."><Textarea value={f.details} disabled={!canEdit} maxLength={4000} rows={6} onChange={(e) => setF({ ...f, details: e.target.value })} /></FormField>
      {p && <FormField label="Status" helper="Inactive products cannot be mapped to customers. A product used by an active project cannot be deactivated."><Select value={f.status} disabled={!canEdit} onValueChange={(v) => setF({ ...f, status: v })} options={[{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }]} /></FormField>}
      {p && <div className="text-small"><span className="text-fg-muted">Used by </span><Badge tone={users.length ? "brand" : "neutral"}>{users.length} customer{users.length === 1 ? "" : "s"}</Badge> {users.map((u) => <span key={u.id} className="mr-1 text-fg-muted">{u.name}</span>)}</div>}
      {err && f.name.trim() && <p role="alert" className="text-small text-danger">{err}</p>}
      {canEdit && <Button onClick={save} loading={busy} disabled={!dirty}>{p ? "Save changes" : "Create product"}</Button>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- Colors
function useDraft<T>(server: T[]) {
  const [draft, setDraft] = useState<T[]>(server);
  useEffect(() => setDraft(server), [server]);
  const dirty = !same(draft.map((x) => ({ ...x, id: undefined })), server.map((x) => ({ ...x, id: undefined })));
  useDirtyGuard(dirty);
  return { draft, setDraft, dirty };
}
function Chips<T extends { id?: string }>({ items, label, text, swatch, canEdit, onMove, onRemove }: { items: T[]; label: string; text: (t: T) => string; swatch?: (t: T) => React.ReactNode; canEdit: boolean; onMove: (from: number, to: number) => void; onRemove: (i: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  return (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {items.map((t, i) => (
        <li key={(t.id ?? "") + i + text(t)} draggable={canEdit} onDragStart={() => setDrag(i)} onDragOver={(e) => canEdit && e.preventDefault()} onDrop={() => { if (drag !== null && drag !== i) onMove(drag, i); setDrag(null); }}
          className={cn("inline-flex items-center gap-1 rounded-full border border-line bg-surface py-1 pl-2 pr-1 text-small shadow-soft", canEdit && "cursor-grab", drag === i && "opacity-50")}>
          {swatch?.(t)}<span>{text(t)}</span>
          {canEdit && <>
            <button type="button" aria-label={`Move ${text(t)} earlier`} disabled={i === 0} onClick={() => onMove(i, i - 1)} className="grid size-6 place-items-center rounded-full text-fg-muted hover:bg-surface-2 disabled:opacity-30 focus-visible:outline-none focus-visible:shadow-glow"><ArrowLeft className="size-3.5" aria-hidden="true" /></button>
            <button type="button" aria-label={`Move ${text(t)} later`} disabled={i === items.length - 1} onClick={() => onMove(i, i + 1)} className="grid size-6 place-items-center rounded-full text-fg-muted hover:bg-surface-2 disabled:opacity-30 focus-visible:outline-none focus-visible:shadow-glow"><ArrowRight className="size-3.5" aria-hidden="true" /></button>
            <button type="button" aria-label={`Remove ${text(t)}`} onClick={() => onRemove(i)} className="grid size-6 place-items-center rounded-full text-fg-muted hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:shadow-glow"><X className="size-3.5" aria-hidden="true" /></button>
          </>}
        </li>
      ))}
    </ul>
  );
}
const move = <T,>(a: T[], from: number, to: number) => { const n = [...a]; const [x] = n.splice(from, 1); n.splice(to, 0, x); return n; };

function Colors({ p, canEdit, onSaved, conflict }: { p: PD; canEdit: boolean; onSaved: (p: PD) => void; conflict: (e: unknown) => boolean }) {
  const { draft, setDraft, dirty } = useDraft<Color>(p.colors);
  const [n, setN] = useState({ color_name: "", color_code: "", hex: "#2f5a7a" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const limit = p.limits.colors;
  function add() {
    const name = n.color_name.trim();
    const code = (n.color_code.trim() || name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4)).toUpperCase();
    if (!name) return setErr("Enter a color name");
    if (!code) return setErr("Enter a color code");
    if (draft.some((c) => c.color_code.toLowerCase() === code.toLowerCase())) return setErr(`The code ${code} is already used by another color`);
    if (draft.length >= limit) return setErr(`A product can have at most ${limit} colors`);
    setErr(null); setDraft([...draft, { color_name: name, color_code: code, hex: n.hex }]); setN({ ...n, color_name: "", color_code: "" });
  }
  async function save() {
    setBusy(true); setErr(null);
    try { onSaved(await api<PD>(`/products/${p.id}/colors`, { method: "PUT", body: { version: p.version, colors: draft.map(({ color_code, color_name, hex }) => ({ color_code, color_name, hex })) } })); }
    catch (e) { if (!conflict(e)) setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4">
      <p className="text-small text-fg-muted"><span className="tabular font-semibold text-fg">{draft.length}</span> of {limit} colors. Drag chips or use the arrows to reorder. Removing a color also removes its variants.</p>
      {draft.length === 0 ? <EmptyState title="No colors yet" description={canEdit ? "Add the first color below." : undefined} /> : <Chips items={draft} label="Colors" text={(c) => `${c.color_name} (${c.color_code})`} swatch={(c) => <span aria-hidden="true" className="size-4 rounded-full border border-line-strong" style={{ background: c.hex }} />} canEdit={canEdit} onMove={(a, b) => setDraft(move(draft, a, b))} onRemove={(i) => setDraft(draft.filter((_, j) => j !== i))} />}
      {canEdit && (
        <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface-2/60 p-3">
          <FormField label="Color"><input type="color" aria-label="Pick a color" value={n.hex} onChange={(e) => setN({ ...n, hex: e.target.value })} className="h-9 w-12 cursor-pointer rounded-ctl border border-line-strong bg-surface p-0.5" /></FormField>
          <FormField label="Name"><Input value={n.color_name} onChange={(e) => setN({ ...n, color_name: e.target.value })} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} className="w-44" /></FormField>
          <FormField label="Code" helper="Optional"><Input value={n.color_code} onChange={(e) => setN({ ...n, color_code: e.target.value })} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} className="w-28" /></FormField>
          <Button variant="secondary" onClick={add} disabled={draft.length >= limit}><Plus className="size-4" aria-hidden="true" />Add color</Button>
        </div>
      )}
      {err && <p role="alert" className="text-small text-danger">{err}</p>}
      {canEdit && <div className="flex gap-2"><Button onClick={save} loading={busy} disabled={!dirty}>Save colors</Button>{dirty && <Button variant="ghost" onClick={() => setDraft(p.colors)}>Discard</Button>}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- Sizes
function Sizes({ p, canEdit, onSaved, conflict }: { p: PD; canEdit: boolean; onSaved: (p: PD) => void; conflict: (e: unknown) => boolean }) {
  const { draft, setDraft, dirty } = useDraft<Size>(p.sizes);
  const [n, setN] = useState({ size_code: "", size_label: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const limit = p.limits.sizes;
  function addMany(list: Size[]) {
    const have = new Set(draft.map((s) => s.size_code.toLowerCase()));
    const fresh = list.filter((s) => !have.has(s.size_code.toLowerCase()));
    const room = limit - draft.length;
    if (fresh.length > room) setErr(`Only ${room} more size${room === 1 ? "" : "s"} fit (the limit is ${limit}). ${room > 0 ? "The first ones were added." : ""}`); else setErr(null);
    if (room > 0) setDraft([...draft, ...fresh.slice(0, room)]);
  }
  function addOne() {
    const code = n.size_code.trim();
    if (!code) return setErr("Enter a size code");
    if (draft.some((s) => s.size_code.toLowerCase() === code.toLowerCase())) return setErr(`The code ${code} is already used by another size`);
    addMany([{ size_code: code, size_label: n.size_label.trim() || code }]); setN({ size_code: "", size_label: "" });
  }
  async function save() {
    setBusy(true); setErr(null);
    try { onSaved(await api<PD>(`/products/${p.id}/sizes`, { method: "PUT", body: { version: p.version, sizes: draft.map(({ size_code, size_label }) => ({ size_code, size_label })) } })); }
    catch (e) { if (!conflict(e)) setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4">
      <p className="text-small text-fg-muted"><span className="tabular font-semibold text-fg">{draft.length}</span> of {limit} sizes. Drag chips or use the arrows to reorder.</p>
      {canEdit && <div className="flex flex-wrap items-center gap-2"><span className="text-small font-medium">Presets</span>{SIZE_PRESETS.map((pr) => <Button key={pr.label} variant="secondary" size="sm" onClick={() => addMany(pr.sizes)}><Plus className="size-3.5" aria-hidden="true" />{pr.label}</Button>)}</div>}
      {draft.length === 0 ? <EmptyState title="No sizes yet" description={canEdit ? "Add a preset or a custom size." : undefined} /> : <Chips items={draft} label="Sizes" text={(s) => s.size_label === s.size_code ? s.size_code : `${s.size_code} · ${s.size_label}`} canEdit={canEdit} onMove={(a, b) => setDraft(move(draft, a, b))} onRemove={(i) => setDraft(draft.filter((_, j) => j !== i))} />}
      {canEdit && (
        <div className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface-2/60 p-3">
          <FormField label="Code"><Input value={n.size_code} onChange={(e) => setN({ ...n, size_code: e.target.value })} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addOne())} className="w-28" /></FormField>
          <FormField label="Label" helper="Optional"><Input value={n.size_label} onChange={(e) => setN({ ...n, size_label: e.target.value })} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addOne())} className="w-44" /></FormField>
          <Button variant="secondary" onClick={addOne} disabled={draft.length >= limit}><Plus className="size-4" aria-hidden="true" />Add size</Button>
        </div>
      )}
      {err && <p role="alert" className="text-small text-danger">{err}</p>}
      {canEdit && <div className="flex gap-2"><Button onClick={save} loading={busy} disabled={!dirty}>Save sizes</Button>{dirty && <Button variant="ghost" onClick={() => setDraft(p.sizes)}>Discard</Button>}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- Variants: color rows x size columns
function Variants({ p, canEdit }: { p: PD; canEdit: boolean }) {
  const toast = useToast();
  const [g, setG] = useState<Grid | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<"toggle" | "sku">("toggle");
  const [skuCell, setSkuCell] = useState<{ c: string; s: string } | null>(null);
  const [sku, setSku] = useState("");
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<[number, number]>([0, 0]);
  const [root, attach] = useState<HTMLDivElement | null>(null);
  const load = useCallback(async () => { try { setErr(null); setG(await api<Grid>(`/products/${p.id}/variants`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the variants"); } }, [p.id]);
  useEffect(() => { void load(); }, [load, p.version]);

  const map = useMemo(() => new Map((g?.cells ?? []).map((c) => [cellKey(c.color_id, c.size_id), c])), [g]);
  const active = (c: string, s: string) => map.get(cellKey(c, s))?.active ?? false;

  async function change(changes: { color_id: string; size_id: string; active?: boolean; sku?: string | null; clear_sku?: boolean }[]) {
    if (!g || !changes.length) return;
    const before = g;
    const next = new Map(map);
    for (const ch of changes) { const k = cellKey(ch.color_id, ch.size_id); const cur = next.get(k) ?? { color_id: ch.color_id, size_id: ch.size_id, active: true, sku: null }; next.set(k, { ...cur, active: ch.active ?? cur.active, sku: ch.clear_sku ? null : ch.sku ?? cur.sku }); }
    const cells = [...next.values()];
    setG({ ...g, cells, active_count: cells.filter((c) => c.active).length }); // optimistic
    try { setG(await api<Grid>(`/products/${p.id}/variants`, { method: "PUT", body: { changes } })); }
    catch (e) { setG(before); toast.error(e instanceof Error ? e.message : "Could not save the change"); }
  }
  async function generate() {
    setBusy(true);
    try { const r = await api<Grid & { created: number; skus_filled: number }>(`/products/${p.id}/variants/generate`, { method: "POST", body: { fill_skus: true, activate_missing: true } }); setG(r); toast.success(`${r.created} variant${r.created === 1 ? "" : "s"} created, ${r.skus_filled} SKU${r.skus_filled === 1 ? "" : "s"} generated`); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not generate"); } finally { setBusy(false); }
  }
  const onKey = (e: React.KeyboardEvent) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-r]");
    if (!t) return;
    const r = Number(t.dataset.r), c = Number(t.dataset.c);
    const go = (nr: number, nc: number) => { const el = root?.querySelector<HTMLElement>(`[data-r="${nr}"][data-c="${nc}"]`); if (el) { e.preventDefault(); el.focus(); } };
    if (e.key === "ArrowRight") go(r, c + 1); else if (e.key === "ArrowLeft") go(r, c - 1); else if (e.key === "ArrowDown") go(r + 1, c); else if (e.key === "ArrowUp") go(r - 1, c);
  };

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!g) return <Skeleton className="h-72 w-full" />;
  if (!g.colors.length || !g.sizes.length) return <EmptyState title="Add colors and sizes first" description="The variant grid appears once the product has at least one color and one size." />;
  const rowAll = (cid: string) => g.sizes.map((s) => ({ color_id: cid, size_id: s.id, active: !g.sizes.every((x) => active(cid, x.id)) }));
  const colAll = (sid: string) => g.colors.map((c) => ({ color_id: c.id, size_id: sid, active: !g.colors.every((x) => active(x.id, sid)) }));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-body font-semibold tabular" aria-live="polite"><span className="text-brand-fg">{g.active_count}</span> of {g.total} active <span className="text-small font-normal text-fg-muted">· {g.sku_count} with a SKU</span></p>
        {canEdit && <>
          <div role="radiogroup" aria-label="Click action" className="inline-flex rounded-ctl border border-line bg-surface-2 p-0.5">
            {([["toggle", "Toggle active"], ["sku", "Edit SKU"]] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)} className={cn("rounded-md px-2.5 py-1 text-small font-medium focus-visible:outline-none focus-visible:shadow-glow", mode === k ? "bg-surface shadow-soft" : "text-fg-muted hover:text-fg")}>{l}</button>)}
          </div>
          <Button variant="secondary" size="sm" loading={busy} onClick={generate}><Tag className="size-4" aria-hidden="true" />Generate SKUs</Button>
        </>}
      </div>
      <div ref={attach} onKeyDown={onKey} role="grid" aria-label="Variants: colors by sizes" className="max-h-[60vh] overflow-auto rounded-card border border-line">
        <table className="border-separate border-spacing-0 text-caption">
          <thead>
            <tr role="row">
              <th scope="col" className="sticky left-0 top-0 z-30 min-w-40 border-b border-r border-line bg-surface-2 px-2 py-1.5 text-left text-small font-semibold">Color \ Size</th>
              {g.sizes.map((s) => (
                <th key={s.id} scope="col" className="sticky top-0 z-20 border-b border-line bg-surface-2 p-0">
                  <button type="button" disabled={!canEdit} title={`${s.size_label}: toggle the whole column`} aria-label={`Toggle all ${s.size_label}`} onClick={() => void change(colAll(s.id))} className="h-8 min-w-9 px-1.5 font-semibold hover:bg-brand-soft hover:text-brand-fg focus-visible:outline-none focus-visible:shadow-glow disabled:pointer-events-none">{s.size_code}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.colors.map((c, ri) => (
              <tr key={c.id} role="row">
                <th scope="row" className="sticky left-0 z-10 border-b border-r border-line bg-surface p-0 text-left">
                  <button type="button" disabled={!canEdit} aria-label={`Toggle all ${c.color_name}`} title="Toggle the whole row" onClick={() => void change(rowAll(c.id))} className="flex h-8 w-full items-center gap-2 px-2 text-small font-medium hover:bg-brand-soft focus-visible:outline-none focus-visible:shadow-glow disabled:pointer-events-none">
                    <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded-full border border-line-strong text-[9px] font-bold" style={{ background: c.hex, color: onColor(c.hex) }} />
                    <span className="truncate">{c.color_name}</span>
                  </button>
                </th>
                {g.sizes.map((s, ci) => {
                  const cell = map.get(cellKey(c.id, s.id));
                  const on = cell?.active ?? false;
                  return (
                    <td key={s.id} role="gridcell" className="border-b border-line p-0.5 text-center">
                      <button type="button" data-r={ri} data-c={ci} tabIndex={pos[0] === ri && pos[1] === ci ? 0 : -1} disabled={!canEdit} onFocus={() => setPos([ri, ci])}
                        aria-label={`${c.color_name}, ${s.size_label}: ${cell ? (on ? "active" : "inactive") : "not generated"}${cell?.sku ? `, SKU ${cell.sku}` : ""}`} aria-pressed={on} title={cell?.sku ?? undefined}
                        onClick={() => { if (mode === "sku") { setSkuCell({ c: c.id, s: s.id }); setSku(cell?.sku ?? ""); } else void change([{ color_id: c.id, size_id: s.id, active: !on }]); }}
                        className={cn("grid size-8 place-items-center rounded-md border transition-[background-color,transform] duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:shadow-glow active:scale-90 disabled:cursor-default", on ? "border-brand bg-brand-soft text-brand-fg" : cell ? "border-line bg-surface-2 text-fg-subtle" : "border-dashed border-line text-transparent")}>
                        {on ? <Check className="size-3.5" aria-hidden="true" /> : cell ? <X className="size-3 opacity-60" aria-hidden="true" /> : "·"}
                        {mode === "sku" && cell?.sku && <span aria-hidden="true" className="sr-only">{cell.sku}</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-caption text-fg-muted">Dashed cells are not generated yet: click one to switch it on, or press Generate SKUs to create them all. Click a size or color name to toggle its whole column or row.</p>
      <Dialog open={!!skuCell} onOpenChange={(o) => !o && setSkuCell(null)}>
        <DialogContent title="SKU" description={skuCell ? `${g.colors.find((x) => x.id === skuCell.c)?.color_name}, ${g.sizes.find((x) => x.id === skuCell.s)?.size_label}` : undefined} className="max-w-sm">
          <FormField label="SKU" helper="Leave empty to remove it."><Input value={sku} maxLength={80} onChange={(e) => setSku(e.target.value)} autoFocus /></FormField>
          <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => setSkuCell(null)}>Cancel</Button><Button onClick={async () => { if (skuCell) { await change([{ color_id: skuCell.c, size_id: skuCell.s, ...(sku.trim() ? { sku: sku.trim() } : { clear_sku: true }) }]); setSkuCell(null); } }}>Save SKU</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
