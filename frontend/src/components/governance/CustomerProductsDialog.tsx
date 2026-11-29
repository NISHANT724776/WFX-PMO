"use client";

import { useEffect, useState } from "react";
import { api, type Page, type Row } from "@/lib/api";
import { BodyPortal } from "@/components/ui/portal";

/** Which products a customer has. A project's product list offers these first, and warns on a product the customer does not have. */
export default function CustomerProductsDialog({ customer, canWrite, onClose }: { customer: Row; canWrite: boolean; onClose: () => void }) {
  const [products, setProducts] = useState<Row[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    Promise.all([api<Page<Row>>("/products?size=200"), api<{ items: { id: string }[] }>(`/customers/${customer.id}/products`)])
      .then(([p, c]) => { setProducts(p.items); setSel(new Set(c.items.map((x) => x.id))); setReady(true); })
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load"));
  }, [customer.id]);
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function save() {
    setBusy(true);
    try { await api(`/customers/${customer.id}/products`, { method: "PUT", body: { product_ids: [...sel] } }); onClose(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); setBusy(false); }
  }
  return (
    <BodyPortal><div role="dialog" aria-modal="true" aria-label="Customer products" className="fixed inset-0 z-[80] grid place-items-center bg-[var(--overlay)] p-4" onClick={onClose}>
      <div className="wfx-enter max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain w-full max-w-sm rounded-xl bg-surface p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-sm font-semibold text-primary">Products of {String(customer.name)}</h3>
        <p className="mb-2 text-xs text-fg-muted">Tick the products this customer has bought.</p>
        {err && <p role="alert" className="mb-2 text-xs text-danger">{err}</p>}
        <ul className="max-h-72 space-y-0.5 overflow-y-auto">
          {!ready && !err && <li className="py-4 text-center text-sm text-fg-subtle">Loading…</li>}
          {products.map((p) => <li key={p.id}><label className="flex cursor-pointer items-center gap-2 rounded-ctl px-2 py-1.5 text-sm hover:bg-surface-2"><input type="checkbox" disabled={!canWrite} checked={sel.has(p.id)} onChange={() => toggle(p.id)} /><b className="font-medium">{String(p.code)}</b><span className="truncate text-fg-muted">{String(p.name)}</span></label></li>)}
        </ul>
        <div className="mt-3 flex justify-end gap-2"><button onClick={onClose} className="rounded-ctl px-3 py-1.5 text-sm text-fg-muted hover:bg-surface-2">{canWrite ? "Cancel" : "Close"}</button>{canWrite && <button disabled={busy || !ready} onClick={() => void save()} className="rounded-ctl bg-primary px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">{busy ? "Saving…" : "Save"}</button>}</div>
      </div>
    </div></BodyPortal>
  );
}
