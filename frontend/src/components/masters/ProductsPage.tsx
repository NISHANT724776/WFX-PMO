"use client";

import { ArrowDown, ArrowUp, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import MasterExportButton from "@/components/imports/MasterExportButton";
import MasterImportButton from "@/components/imports/MasterImportButton";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Product } from "@/lib/masters";
import ProductDetail from "./ProductDetail";

const COLS: [string, string][] = [["code", "Code"], ["name", "Name"], ["category", "Category"], ["status", "Status"]];

/** The global product list: search, filters, sorting, paging, create and edit. A row opens the product (details, colors, sizes, variants). */
export default function ProductsPage() {
  const { can } = useAuth();
  const [rows, setRows] = useState<Product[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState(""), [qd, setQd] = useState("");
  const [status, setStatus] = useState("ACTIVE"), [category, setCategory] = useState("");
  const [cats, setCats] = useState<string[]>([]);
  const [sort, setSort] = useState("name"), [dir, setDir] = useState<"asc" | "desc">("asc");
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const size = 20;

  useEffect(() => { const t = setTimeout(() => { setQd(q); setPage(1); }, 250); return () => clearTimeout(t); }, [q]);
  const load = useCallback(async () => {
    try {
      setErr(null);
      const r = await api<Page<Product>>(`/products${qs({ q: qd || undefined, status: status === "ALL" ? undefined : status, category: category || undefined, sort, dir, page, size })}`);
      setRows(r.items); setTotal(r.total);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load products"); }
  }, [qd, status, category, sort, dir, page]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<{ items: string[] }>("/products/categories").then((r) => setCats(r.items)).catch(() => {}); }, [rows]);

  if (!can("masters.view")) return <PermissionDenied description="Master data needs the Master data: View permission. Ask an Admin." />;
  const pages = Math.max(1, Math.ceil(total / size));
  const head = (k: string, label: string) => (
    <th key={k} scope="col" aria-sort={sort === k ? (dir === "asc" ? "ascending" : "descending") : "none"} className="px-3 py-2 text-left font-semibold">
      <button type="button" onClick={() => { if (sort === k) setDir(dir === "asc" ? "desc" : "asc"); else { setSort(k); setDir("asc"); } setPage(1); }} className="inline-flex items-center gap-1 rounded-md hover:text-brand-fg focus-visible:outline-none focus-visible:shadow-glow">{label}{sort === k && (dir === "asc" ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" />)}</button>
    </th>
  );
  return (
    <PageContainer title="Products" description="The global product list. Colors, sizes and the variant grid live inside each product." breadcrumbs={[{ label: "Masters", href: "/masters" }, { label: "Products" }]}
      actions={<><MasterExportButton entity="products" /><MasterImportButton />{can("masters.create") && <Button onClick={() => setOpen("new")}><Plus className="size-4" aria-hidden="true" />New product</Button>}</>}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Search products" className="pl-9" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="w-40"><Select aria-label="Status" value={status} onValueChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }, { value: "ALL", label: "All statuses" }]} /></div>
        <div className="w-44"><Select aria-label="Category" value={category || "ALL"} onValueChange={(v) => { setCategory(v === "ALL" ? "" : v); setPage(1); }} options={[{ value: "ALL", label: "All categories" }, ...cats.map((c) => ({ value: c, label: c }))]} /></div>
        <span className="ml-auto text-small text-fg-muted" aria-live="polite">{total} product{total === 1 ? "" : "s"}</span>
      </div>
      {err ? <ErrorState description={err} onRetry={() => void load()} /> : !rows ? <Skeleton className="h-72 w-full" /> : rows.length === 0 ? <EmptyState title="No products" description={can("masters.create") ? "Create the first product." : "Nothing matches your filters."} actionLabel={can("masters.create") ? "New product" : undefined} onAction={() => setOpen("new")} /> : (
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full min-w-[44rem] text-small">
            <thead className="bg-surface-2"><tr>{COLS.map(([k, l]) => head(k, l))}<th scope="col" className="px-3 py-2 text-left font-semibold">Customers</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="border-t border-line hover:bg-surface-2 motion-safe:animate-[fade-up_var(--dur-slow)_var(--ease-out)_both]">
                  <td className="px-3 py-2 font-medium"><button type="button" onClick={() => setOpen(p.id)} className="rounded-md text-brand-fg hover:underline focus-visible:outline-none focus-visible:shadow-glow">{p.code}</button></td>
                  <td className="px-3 py-2">{p.name}</td>
                  <td className="px-3 py-2 text-fg-muted">{p.category ?? "—"}</td>
                  <td className="px-3 py-2"><Badge tone={p.status === "ACTIVE" ? "success" : "neutral"}>{p.status.toLowerCase()}</Badge></td>
                  <td className="px-3 py-2"><Badge tone={p.customer_count ? "brand" : "neutral"}>used by {p.customer_count} customer{p.customer_count === 1 ? "" : "s"}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav aria-label="Pages" className="mt-3 flex items-center justify-end gap-2 text-small">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span className="tabular">Page {page} of {pages}</span><Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </nav>
      )}
      {open && <ProductDetail id={open === "new" ? null : open} canEdit={can("masters.edit")} canCreate={can("masters.create")} onClose={() => setOpen(null)} onChanged={() => void load()} />}
    </PageContainer>
  );
}
