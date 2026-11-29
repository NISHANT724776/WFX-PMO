"use client";

import { ChevronRight, Plus, Search, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import SetEditor, { type Catalogue, type PSet } from "./SetEditor";
import UserPermissions from "./UserPermissions";

type Member = { id: string; full_name: string; email: string; account_type: string; status: string; overrides: number };
type TreeSet = PSet & { users: Member[] };
const TYPE_TONE: Record<string, "brand" | "neutral" | "warning" | "success"> = { admin: "brand", internal: "neutral", customer: "warning", partner: "success" };

/** Permission sets as a tree: each set (e.g. QA) with the people who hold it as its children.
 *  A set opens its module x action matrix (applies to everyone in it); a person opens the same matrix with their own exceptions on top. */
export default function PermissionSets({ focusUser }: { focusUser?: string | null }) {
  const { can } = useAuth();
  const toast = useToast();
  const canManage = can("users.manage");
  const [cat, setCat] = useState<Catalogue | null>(null);
  const [tree, setTree] = useState<TreeSet[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<{ kind: "set" | "user"; id: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [q, setQ] = useState("");
  const [newSet, setNewSet] = useState<{ name: string; from: string } | null>(null);

  const loadTree = useCallback(async () => { const t = await api<TreeSet[]>("/access/tree"); setTree(t); return t; }, []);
  useEffect(() => {
    Promise.all([api<Catalogue>("/access/catalogue"), loadTree()])
      .then(([c, t]) => {
        setCat(c);
        const home = (focusUser && t.find((s) => s.users.some((u) => u.id === focusUser))) || t[0];
        if (home) setOpen(new Set([home.id]));
        setSel(focusUser && home ? { kind: "user", id: focusUser } : home ? { kind: "set", id: home.id } : null);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load permission sets"));
  }, [focusUser, loadTree]);

  function choose(next: { kind: "set" | "user"; id: string }) {
    if (sel?.kind === next.kind && sel.id === next.id) return;
    if (dirty && !window.confirm("You have unsaved changes. Switch and discard them?")) return;
    setDirty(false); setSel(next);
  }
  const flip = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function createSet() {
    if (!newSet) return;
    try { const r = await api<PSet>("/access/sets", { method: "POST", body: { name: newSet.name.trim(), copy_from: newSet.from || null, cells: [] } }); setNewSet(null); await loadTree(); setDirty(false); setSel({ kind: "set", id: r.id }); toast.success(`${r.name} created.`); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not create the set"); }
  }

  if (err) return <p role="alert" className="text-small text-danger">{err}</p>;
  if (!cat || !tree) return <div className="space-y-2" role="status" aria-label="Loading permission sets">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-11 w-full max-w-xs" />)}</div>;

  const needle = q.trim().toLowerCase();
  const shown = tree.map((t) => {
    const setHit = !needle || t.name.toLowerCase().includes(needle);
    const users = setHit ? t.users : t.users.filter((u) => `${u.full_name} ${u.email}`.toLowerCase().includes(needle));
    return { ...t, users, show: setHit || users.length > 0, expanded: open.has(t.id) || (!!needle && users.length > 0) };
  }).filter((t) => t.show);
  const curSet = sel?.kind === "set" ? tree.find((t) => t.id === sel.id) ?? null : null;

  return (
    <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <aside aria-label="Permission sets and their people" className="min-w-0">
        <div className="relative mb-2"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Find a set or person" className="pl-9" placeholder="Find a set or person" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {shown.length === 0 ? <p className="px-1 py-2 text-small text-fg-muted">Nothing matches.</p> : (
          <ul role="tree" aria-label="Permission sets" className="max-h-[70vh] space-y-1 overflow-y-auto pr-1">
            {shown.map((t) => {
              const setOn = sel?.kind === "set" && sel.id === t.id;
              return (
                <li key={t.id} role="treeitem" aria-expanded={t.user_count ? t.expanded : undefined} aria-selected={setOn}>
                  <div className={cn("flex items-stretch rounded-ctl border transition-colors duration-[var(--dur-fast)]", setOn ? "border-brand bg-brand-soft" : "border-transparent hover:bg-surface-2")}>
                    <button type="button" aria-label={t.expanded ? `Hide people in ${t.name}` : `Show people in ${t.name}`} disabled={!t.user_count} onClick={() => flip(t.id)} className="grid w-7 shrink-0 place-items-center rounded-l-ctl text-fg-subtle hover:text-fg focus-visible:outline-none focus-visible:shadow-glow disabled:opacity-30">
                      <ChevronRight className={cn("size-4 transition-transform duration-[var(--dur-fast)]", t.expanded && "rotate-90")} aria-hidden="true" />
                    </button>
                    <button type="button" onClick={() => choose({ kind: "set", id: t.id })} className="min-w-0 flex-1 py-2 pr-3 text-left focus-visible:outline-none focus-visible:shadow-glow">
                      <div className="flex items-center gap-1.5"><ShieldCheck className="size-3.5 shrink-0 text-fg-subtle" aria-hidden="true" /><span className="truncate text-small font-semibold">{t.name}</span><span className="ml-auto shrink-0 text-caption text-fg-subtle">{t.user_count} user{t.user_count === 1 ? "" : "s"}</span></div>
                      <div className="truncate pl-5 text-caption text-fg-muted">{t.cells.length} permissions{t.is_global_scope ? " · all projects" : ""}{t.is_system ? " · built-in" : ""}</div>
                    </button>
                  </div>
                  {t.expanded && t.users.length > 0 && (
                    <ul role="group" className="ml-3.5 mt-0.5 space-y-0.5 border-l border-line pl-2">
                      {t.users.map((u) => {
                        const on = sel?.kind === "user" && sel.id === u.id;
                        return (
                          <li key={u.id} role="treeitem" aria-selected={on}>
                            <button type="button" onClick={() => choose({ kind: "user", id: u.id })} className={cn("w-full rounded-ctl border px-2.5 py-1.5 text-left transition-colors duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:shadow-glow", on ? "border-brand bg-brand-soft" : "border-transparent hover:bg-surface-2")}>
                              <div className="flex items-center justify-between gap-2"><span className="truncate text-small font-medium">{u.full_name}</span>{u.overrides > 0 ? <Badge tone="warning">{u.overrides} override{u.overrides === 1 ? "" : "s"}</Badge> : <Badge tone={TYPE_TONE[u.account_type] ?? "neutral"}>{u.account_type}</Badge>}</div>
                              <div className="truncate text-caption text-fg-muted">{u.email}{u.status !== "ACTIVE" ? ` · ${u.status.toLowerCase()}` : ""}</div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {canManage && (newSet ? (
          <div className="mt-2 space-y-2 rounded-ctl border border-line bg-surface-2 p-3">
            <Input autoFocus aria-label="Name of the new set" placeholder="Name of the new set" value={newSet.name} onChange={(e) => setNewSet({ ...newSet, name: e.target.value })} />
            <select aria-label="Start from" value={newSet.from} onChange={(e) => setNewSet({ ...newSet, from: e.target.value })} className="h-9 w-full rounded-ctl border border-line bg-surface px-2 text-small"><option value="">Start empty (nothing allowed)</option>{tree.map((t) => <option key={t.id} value={t.id}>Copy of {t.name}</option>)}</select>
            <div className="flex gap-2"><Button size="sm" disabled={newSet.name.trim().length < 2} onClick={() => void createSet()}>Create</Button><Button size="sm" variant="ghost" onClick={() => setNewSet(null)}>Cancel</Button></div>
          </div>
        ) : <Button variant="ghost" size="sm" className="mt-2 w-full justify-start" onClick={() => setNewSet({ name: "", from: "" })}><Plus className="size-4" aria-hidden="true" />New permission set</Button>)}
      </aside>

      <section aria-label="Permissions" className="min-w-0">
        {curSet && <SetEditor set={curSet} cat={cat} onDirty={setDirty} onSaved={() => void loadTree()} onDeleted={() => { setDirty(false); setSel(null); void loadTree(); }} />}
        {sel?.kind === "user" && <UserPermissions key={sel.id} userId={sel.id} cat={cat} canManage={canManage} onDirty={setDirty} onSaved={() => void loadTree()} />}
        {!sel && <p className="text-small text-fg-muted">Choose a permission set, or open a set and choose a person.</p>}
      </section>
    </div>
  );
}
