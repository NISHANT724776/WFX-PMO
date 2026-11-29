"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Rows3, Rows4 } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";
import { Checkbox } from "./form";
import { Skeleton } from "./skeleton";
import { EmptyState } from "./states";

export type Column<T> = {
  key: string;
  header: string;
  cell?: (row: T) => React.ReactNode;
  sortValue?: (row: T) => string | number; // makes the header sortable
  align?: "left" | "right";
  width?: string;
};

/** Table shell: sticky header, row hover, selection, density toggle, sortable headers, pagination, loading and empty rows.
 *  Sorting and paging happen in the browser here; pass `onSortChange` / `onPageChange` + `total` to drive them from the server instead. */
export function DataTable<T>({ columns, rows, rowKey, label, selectable, selected, onSelectedChange, loading, pageSize = 0, emptyTitle = "Nothing to show", emptyDescription, className, maxHeight = "28rem" }: {
  columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string; label: string; selectable?: boolean; selected?: Set<string>; onSelectedChange?: (s: Set<string>) => void;
  loading?: boolean; pageSize?: number; emptyTitle?: string; emptyDescription?: string; className?: string; maxHeight?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [dense, setDense] = useState(false);
  const [page, setPage] = useState(0);
  const [own, setOwn] = useState<Set<string>>(new Set());
  const sel = selected ?? own;
  const setSel = onSelectedChange ?? setOwn;

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sort?.key);
    if (!col?.sortValue || !sort) return rows;
    const f = col.sortValue;
    return [...rows].sort((a, b) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0) * (sort.dir === "asc" ? 1 : -1));
  }, [rows, columns, sort]);
  const pages = pageSize ? Math.max(1, Math.ceil(sorted.length / pageSize)) : 1;
  const cur = Math.min(page, pages - 1);
  const view = pageSize ? sorted.slice(cur * pageSize, cur * pageSize + pageSize) : sorted;
  const allOn = view.length > 0 && view.every((r) => sel.has(rowKey(r)));
  const someOn = view.some((r) => sel.has(rowKey(r)));
  const toggleAll = () => { const n = new Set(sel); view.forEach((r) => (allOn ? n.delete(rowKey(r)) : n.add(rowKey(r)))); setSel(n); };
  const toggle = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n); };
  const pad = dense ? "px-3 py-1.5" : "px-5 py-[18px]"; // comfortable rows are about 56px tall
  const span = columns.length + (selectable ? 1 : 0);

  return (
    <div className={cn("overflow-hidden rounded-card border-[1.5px] border-card-edge bg-surface shadow-card", className)}>
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
        <span className="text-small text-fg-muted" aria-live="polite">{selectable && sel.size > 0 ? `${sel.size} selected` : `${sorted.length} row${sorted.length === 1 ? "" : "s"}`}</span>
        <Button variant="ghost" size="sm" onClick={() => setDense((d) => !d)} aria-pressed={dense} aria-label={dense ? "Switch to comfortable rows" : "Switch to compact rows"}>
          {dense ? <Rows3 className="size-4" aria-hidden="true" /> : <Rows4 className="size-4" aria-hidden="true" />}{dense ? "Comfortable" : "Compact"}
        </Button>
      </div>
      <div className="overflow-auto" style={{ maxHeight }}>
        <table aria-label={label} aria-busy={loading || undefined} className="w-full border-collapse text-left text-body">
          <thead className="sticky top-0 z-10 bg-surface-2 shadow-[0_1px_0_var(--line)]">
            <tr>
              {selectable && <th scope="col" className="w-10 px-4 py-2.5"><Checkbox aria-label="Select all rows on this page" checked={allOn ? true : someOn ? "indeterminate" : false} onCheckedChange={toggleAll} /></th>}
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th key={c.key} scope="col" style={{ width: c.width }} aria-sort={active ? (sort!.dir === "asc" ? "ascending" : "descending") : undefined} className={cn("px-5 py-3 text-small font-medium text-fg-subtle", c.align === "right" && "text-right")}>
                    {c.sortValue ? (
                      <button onClick={() => setSort(active && sort!.dir === "asc" ? { key: c.key, dir: "desc" } : active ? null : { key: c.key, dir: "asc" })} className="inline-flex items-center gap-1 rounded transition-colors hover:text-fg focus-visible:outline-none focus-visible:shadow-glow">
                        {c.header}
                        {active ? (sort!.dir === "asc" ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" />) : <ArrowUpDown className="size-3.5 opacity-50" aria-hidden="true" />}
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading ? Array.from({ length: pageSize || 5 }).map((_, i) => (
              <tr key={i} className="border-b border-line last:border-0">{Array.from({ length: span }).map((__, j) => <td key={j} className={pad}><Skeleton className="h-3.5 w-3/4" /></td>)}</tr>
            )) : view.length === 0 ? (
              <tr><td colSpan={span}><EmptyState title={emptyTitle} description={emptyDescription} /></td></tr>
            ) : view.map((r) => {
              const id = rowKey(r);
              const on = sel.has(id);
              return (
                <tr key={id} aria-selected={selectable ? on : undefined} className={cn("border-b-[1.5px] border-line transition-colors duration-[var(--dur-base)] last:border-0 hover:bg-brand/[0.04]", on && "bg-brand-soft")}>
                  {selectable && <td className={cn("w-10", pad)}><Checkbox aria-label="Select row" checked={on} onCheckedChange={() => toggle(id)} /></td>}
                  {columns.map((c) => <td key={c.key} className={cn(pad, "text-fg", c.align === "right" && "text-right tabular")}>{c.cell ? c.cell(r) : String((r as Record<string, unknown>)[c.key] ?? "")}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pageSize > 0 && !loading && sorted.length > 0 && (
        <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2">
          <span className="text-small text-fg-muted tabular">{cur * pageSize + 1}–{Math.min(sorted.length, cur * pageSize + pageSize)} of {sorted.length}</span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={cur === 0} onClick={() => setPage(cur - 1)}><ChevronLeft className="size-4" /></Button>
            <span className="px-2 text-small text-fg-muted tabular">Page {cur + 1} / {pages}</span>
            <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}><ChevronRight className="size-4" /></Button>
          </div>
        </div>
      )}
    </div>
  );
}
