"use client";

import { AnimatePresence, m } from "motion/react";
import { GripVertical, MapPin, Package, Plus, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/form";
import { ConfirmDialog, Dialog, DialogContent, Drawer } from "@/components/ui/overlays";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, qs, type Page } from "@/lib/api";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import type { Blocking, Location, Product } from "@/lib/masters";

type Kind = "products" | "locations";
type Item = (Product | Location) & { id: string };
const LABEL = { products: { one: "product", many: "products", Icon: Package }, locations: { one: "location", many: "locations", Icon: MapPin } } as const;

function ItemCard({ item, kind, draggable, onDragStart, action }: { item: Item; kind: Kind; draggable?: boolean; onDragStart?: (e: React.DragEvent) => void; action?: React.ReactNode }) {
  const loc = item as Location;
  const prod = item as Product;
  return (
    <m.li initial={{ opacity: 0, scale: 0.92, y: 6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.9 }} transition={spring.snappy}>
    <div draggable={draggable} onDragStart={onDragStart} data-item={item.id}
      className={cn("flex items-center gap-2 rounded-ctl border border-line bg-surface px-2.5 py-2 shadow-soft", draggable && "cursor-grab active:cursor-grabbing")}>
      {draggable && <GripVertical className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5"><span className="truncate text-small font-medium">{item.name}</span><span className="shrink-0 text-caption text-fg-subtle">{item.code}</span></div>
        {kind === "products" ? <div className="truncate text-caption text-fg-muted">{prod.category ?? "No category"}{prod.color_count ? ` · ${prod.color_count} colors, ${prod.size_count} sizes` : ""}</div>
          : <div className="flex flex-wrap items-center gap-1 text-caption text-fg-muted">{loc.flag && <span aria-hidden="true">{loc.flag}</span>}{loc.city && <span className="rounded-full bg-surface-2 px-1.5 py-0.5">{loc.city}</span>}<span>{loc.country}</span></div>}
      </div>
      {action}
    </div>
    </m.li>
  );
}

/** Mapped list + available list. Drag an available item into the mapped list (or use the buttons / "Add" drawer); everything is optimistic and has an Undo. */
export default function MappingPanel({ customerId, kind, canEdit, onChanged }: { customerId: string; kind: Kind; canEdit: boolean; onChanged: () => void }) {
  const toast = useToast();
  const L = LABEL[kind];
  const [mapped, setMapped] = useState<Item[] | null>(null);
  const [all, setAll] = useState<Item[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [over, setOver] = useState<"mapped" | "available" | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<Item[] | null>(null);
  const [blocked, setBlocked] = useState<{ message: string; projects: Blocking[] } | null>(null);

  const load = useCallback(async () => {
    try {
      setErr(null);
      const [mp, ap] = await Promise.all([api<{ items: Item[] }>(`/customers/${customerId}/${kind}`), api<Page<Item>>(`/${kind}${qs({ size: 200, status: "ACTIVE" })}`)]);
      setMapped(mp.items); setAll(ap.items);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load"); }
  }, [customerId, kind]);
  useEffect(() => { setMapped(null); void load(); }, [load]);

  const mappedIds = useMemo(() => new Set((mapped ?? []).map((x) => x.id)), [mapped]);
  const available = useMemo(() => all.filter((x) => !mappedIds.has(x.id) && (!q || `${x.name} ${x.code}`.toLowerCase().includes(q.toLowerCase()))), [all, mappedIds, q]);

  function explain(e: unknown) {
    if (e instanceof ApiError && e.status === 409) {
      const d = e.detail as { code?: string; message?: string; blocking_projects?: Blocking[] } | undefined;
      if (d?.code === "in_use") { setBlocked({ message: d.message ?? "In use", projects: d.blocking_projects ?? [] }); return; }
    }
    toast.error(e instanceof Error ? e.message : "That did not work");
  }

  async function map(items: Item[], fromUndo = false) {
    if (!items.length) return;
    const before = mapped ?? [];
    setMapped([...before, ...items.filter((i) => !mappedIds.has(i.id))]); // optimistic
    try {
      await api(`/customers/${customerId}/${kind}`, { method: "POST", body: { ids: items.map((i) => i.id) } });
      onChanged();
      if (!fromUndo) toast.success(`${items.length} ${items.length === 1 ? L.one : L.many} added`, { action: { label: "Undo", onClick: () => void unmap(items, true) } });
    } catch (e) { setMapped(before); explain(e); void load(); }
  }
  async function unmap(items: Item[], fromUndo = false) {
    const before = mapped ?? [];
    const ids = new Set(items.map((i) => i.id));
    setMapped(before.filter((x) => !ids.has(x.id))); // optimistic
    try {
      await api(`/customers/${customerId}/${kind}/unmap`, { method: "POST", body: { ids: [...ids] } });
      onChanged();
      if (!fromUndo) toast.success(`${items.length} ${items.length === 1 ? L.one : L.many} removed`, { action: { label: "Undo", onClick: () => void map(items, true) } });
    } catch (e) { setMapped(before); explain(e); }
  }

  const drop = (to: "mapped" | "available") => (e: React.DragEvent) => {
    e.preventDefault(); setOver(null);
    const id = e.dataTransfer.getData("text/plain");
    if (!canEdit || !id) return;
    if (to === "mapped") { const it = all.find((x) => x.id === id); if (it && !mappedIds.has(id)) void map([it]); }
    else { const it = (mapped ?? []).find((x) => x.id === id); if (it) setConfirm([it]); } // dropping back to "available" removes it, after a confirmation
  };
  const dragStart = (id: string) => (e: React.DragEvent) => { e.dataTransfer.setData("text/plain", id); e.dataTransfer.effectAllowed = "move"; };

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!mapped) return <div className="grid gap-4 md:grid-cols-2" role="status" aria-label="Loading"><Skeleton className="h-56" /><Skeleton className="h-56" /></div>;

  const zone = (name: "mapped" | "available") => cn("min-h-40 rounded-card border-2 border-dashed p-3 transition-colors duration-[var(--dur-fast)]", over === name ? "border-brand bg-brand-soft" : "border-line bg-surface-2/50");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-small text-fg-muted">{canEdit ? `Drag ${L.many} from Available (left) into Mapped (right), or use the buttons.` : `${L.many[0].toUpperCase() + L.many.slice(1)} mapped to this customer. Press Edit to change them.`}</p>
        {canEdit && <Button size="sm" onClick={() => { setPicked(new Set()); setDrawer(true); }}><Plus className="size-4" aria-hidden="true" />Add {L.many}</Button>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label={`Available ${L.many}`} onDragOver={(e) => { if (canEdit) { e.preventDefault(); setOver("available"); } }} onDragLeave={() => setOver(null)} onDrop={drop("available")} className={zone("available")}>
          <h3 className="mb-2 flex items-center gap-2 text-small font-semibold">Available <Badge>{available.length}</Badge></h3>
          <Input aria-label={`Search available ${L.many}`} placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="mb-2" />
          {available.length === 0 ? <p className="py-4 text-center text-small text-fg-muted">{all.length === mapped.length ? `Every ${L.one} is already mapped.` : "Nothing matches."}</p> : (
            <ul className="max-h-80 space-y-2 overflow-y-auto pr-1"><AnimatePresence initial={false}>{available.map((i) => <ItemCard key={i.id} item={i} kind={kind} draggable={canEdit} onDragStart={dragStart(i.id)} action={canEdit && <Button variant="secondary" size="sm" aria-label={`Add ${i.name}`} onClick={() => void map([i])}>Add</Button>} />)}</AnimatePresence></ul>
          )}
        </section>
        <section aria-label={`Mapped ${L.many}`} onDragOver={(e) => { if (canEdit) { e.preventDefault(); setOver("mapped"); } }} onDragLeave={() => setOver(null)} onDrop={drop("mapped")} className={zone("mapped")}>
          <h3 className="mb-2 flex items-center gap-2 text-small font-semibold">Mapped <Badge tone="brand" aria-live="polite">{mapped.length}</Badge></h3>
          {mapped.length === 0 ? <EmptyState title={`No ${L.many} yet`} description={canEdit ? `Drop a ${L.one} here or press Add.` : undefined} className="py-4" /> : (
            <ul className="space-y-2"><AnimatePresence initial={false}>{mapped.map((i) => <ItemCard key={i.id} item={i} kind={kind} draggable={canEdit} onDragStart={dragStart(i.id)} action={canEdit && <Button variant="ghost" size="icon-sm" aria-label={`Remove ${i.name}`} onClick={() => setConfirm([i])}><X className="size-4" aria-hidden="true" /></Button>} />)}</AnimatePresence></ul>
          )}
        </section>
      </div>

      <Drawer open={drawer} onOpenChange={setDrawer} title={`Add ${L.many}`} description="Tick everything to map to this customer, then add them together."
        footer={<><Button variant="ghost" onClick={() => setDrawer(false)}>Cancel</Button><Button disabled={!picked.size} onClick={() => { void map(all.filter((x) => picked.has(x.id))); setDrawer(false); }}>Add {picked.size || ""} {picked.size === 1 ? L.one : L.many}</Button></>}>
        <Input aria-label="Search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="mb-3" />
        {available.length === 0 ? <p className="text-small text-fg-muted">Nothing left to add.</p> : (
          <ul className="space-y-1">{available.map((i) => (
            <li key={i.id} className="rounded-ctl px-2 py-1.5 hover:bg-surface-2">
              <Checkbox label={`${i.name} (${i.code})`} checked={picked.has(i.id)} onCheckedChange={(v) => setPicked((s) => { const n = new Set(s); if (v === true) n.add(i.id); else n.delete(i.id); return n; })} />
            </li>))}</ul>
        )}
      </Drawer>
      <ConfirmDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)} destructive confirmLabel="Remove" title={`Remove ${confirm?.length === 1 ? confirm[0].name : `${confirm?.length} ${L.many}`}?`}
        description={`It stops being available for this customer's projects. You can undo this right after.`} onConfirm={async () => { if (confirm) await unmap(confirm); }} />
      <Dialog open={!!blocked} onOpenChange={(o) => !o && setBlocked(null)}>
        <DialogContent title="Still in use" description={blocked?.message} className="max-w-md">
          <ul className="mb-4 divide-y divide-line rounded-card border border-line">{blocked?.projects.map((p) => <li key={p.id} className="flex justify-between px-3 py-2 text-small"><span className="font-medium">{p.name}</span><span className="text-fg-muted">{p.code} · {p.status}</span></li>)}</ul>
          <div className="flex justify-end"><Button onClick={() => setBlocked(null)}>OK</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
