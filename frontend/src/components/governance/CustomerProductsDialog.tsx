"use client";

import { useEffect, useState } from "react";
import { api, type Page, type Row } from "@/lib/api";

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
    <div role="dialog" aria-modal="true" aria-label="Customer products" className="fixed inset-0 z-[80] grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div className="wfx-enter w-full max-w-sm rounded-xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-sm font-semibold text-blue-950">Products of {String(customer.name)}</h3>
        <p className="mb-2 text-xs text-slate-500">Tick the products this customer has bought.</p>
        {err && <p role="alert" className="mb-2 text-xs text-red-700">{err}</p>}
        <ul className="max-h-72 space-y-0.5 overflow-y-auto">
          {!ready && !err && <li className="py-4 text-center text-sm text-slate-400">Loading…</li>}
          {products.map((p) => <li key={p.id}><label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50"><input type="checkbox" disabled={!canWrite} checked={sel.has(p.id)} onChange={() => toggle(p.id)} /><b className="font-medium">{String(p.code)}</b><span className="truncate text-slate-500">{String(p.name)}</span></label></li>)}
        </ul>
        <div className="mt-3 flex justify-end gap-2"><button onClick={onClose} className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">{canWrite ? "Cancel" : "Close"}</button>{canWrite && <button disabled={busy || !ready} onClick={() => void save()} className="rounded-md bg-blue-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">{busy ? "Saving…" : "Save"}</button>}</div>
      </div>
    </div>
  );
}
