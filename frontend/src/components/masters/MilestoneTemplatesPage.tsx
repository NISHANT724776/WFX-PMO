"use client";

import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Copy, GripVertical, Plus, Star, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlays";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useDirtyGuard } from "@/components/Unsaved";
import { api, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type Task = { title: string; product_id: string | null };
type Item = { name: string; tasks: Task[]; open?: boolean };
type Template = { id: string; name: string; description: string | null; is_default: boolean; items: { id: string; name: string; tasks: Task[] }[]; milestone_count: number };
type Draft = { name: string; description: string; is_default: boolean; items: Item[] };

const toDraft = (t: Template): Draft => ({ name: t.name, description: t.description ?? "", is_default: t.is_default, items: t.items.map((i) => ({ name: i.name, tasks: i.tasks.map((x) => ({ ...x })) })) });
const plain = (d: Draft) => JSON.stringify({ ...d, items: d.items.map(({ name, tasks }) => ({ name, tasks })) });
type Stage = { current: string | null; phases: { name: string; total: number; done: number; pct: number }[] };
type ProjectRef = { id: string; code: string; name: string };
const BLANK: Draft = { name: "", description: "", is_default: false, items: [{ name: "", tasks: [] }] };

/** Masters → Milestone templates. A template is the ordered list of milestones a new project starts from, each with optional starter tasks. */
export default function MilestoneTemplatesPage() {
  const { can } = useAuth();
  const toast = useToast();
  const canCreate = can("masters.create"), canEdit = can("masters.edit"), canDelete = can("masters.delete");
  const [list, setList] = useState<Template[] | null>(null);
  const [products, setProducts] = useState<Row[]>([]);
  const [sel, setSel] = useState<string | "new" | null>(null);
  const [d, setD] = useState<Draft>(BLANK);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [scope, setScope] = useState<string>("all"); // "all" = the templates; otherwise a project id: that project's own milestones
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  useEffect(() => { if (can("projects:read")) api<Page<Row>>("/projects?size=200").then((r) => setProjects(r.items.map((x) => ({ id: String(x.id), code: String(x.code), name: String(x.name) })))).catch(() => {}); }, [can]);

  const load = useCallback(async () => {
    try { setErr(null); const r = await api<{ items: Template[] }>("/milestone-templates"); setList(r.items); return r.items; }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load the templates"); return null; }
  }, []);
  useEffect(() => { void load().then((items) => { if (items?.length) { setSel(items[0].id); setD(toDraft(items[0])); } }); api<Page<Row>>("/products?size=200&status=ACTIVE").then((r) => setProducts(r.items)).catch(() => {}); }, [load]);

  const cur = list?.find((t) => t.id === sel) ?? null;
  const base = useMemo(() => (sel === "new" ? BLANK : cur ? toDraft(cur) : null), [sel, cur]);
  const dirty = !!base && plain(d) !== plain(base);
  useDirtyGuard(dirty);
  const writable = sel === "new" ? canCreate : canEdit;

  function changeScope(v: string) {
    if (dirty && !window.confirm("You have unsaved changes. Switch and discard them?")) return;
    if (dirty && base) setD(base);
    setScope(v);
  }
  function choose(id: string | "new") {
    setScope("all");
    if (dirty && !window.confirm("You have unsaved changes. Switch and discard them?")) return;
    setSel(id);
    setD(id === "new" ? { ...BLANK, items: [{ name: "", tasks: [] }] } : toDraft(list!.find((t) => t.id === id)!));
  }
  const setItem = (i: number, p: Partial<Item>) => setD((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, ...p } : it)) }));
  const move = (i: number, to: number) => setD((x) => { if (to < 0 || to >= x.items.length || to === i) return x; const n = [...x.items]; const [a] = n.splice(i, 1); n.splice(to, 0, a); return { ...x, items: n }; });

  async function save() {
    setBusy(true); setErr(null);
    const body = { name: d.name.trim(), description: d.description.trim() || null, is_default: d.is_default, items: d.items.filter((i) => i.name.trim()).map((i) => ({ name: i.name.trim(), tasks: i.tasks.filter((t) => t.title.trim()).map((t) => ({ title: t.title.trim(), product_id: t.product_id || null })) })) };
    try {
      const r = sel === "new" ? await api<Template>("/milestone-templates", { method: "POST", body }) : await api<Template>(`/milestone-templates/${sel}`, { method: "PUT", body });
      const items = await load();
      setSel(r.id); setD(toDraft(items?.find((t) => t.id === r.id) ?? r));
      toast.success(`${r.name} saved.`);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save"); } finally { setBusy(false); }
  }
  async function clone() {
    if (!cur) return;
    try { const r = await api<Template>(`/milestone-templates/${cur.id}/clone`, { method: "POST" }); const items = await load(); setSel(r.id); setD(toDraft(items?.find((t) => t.id === r.id) ?? r)); toast.success("Copied. Rename it and change what you need."); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not copy"); }
  }
  async function remove() {
    if (!cur) return;
    await api(`/milestone-templates/${cur.id}`, { method: "DELETE" });
    toast.success(`${cur.name} deleted. Projects made from it keep their milestones.`);
    const items = await load();
    if (items?.length) { setSel(items[0].id); setD(toDraft(items[0])); } else { setSel(null); setD(BLANK); }
  }

  if (!can("masters.view")) return <PermissionDenied description="Master data needs the Master data: View permission. Ask an Admin." />;
  if (err && !list) return <ErrorState description={err} onRetry={() => void load()} />;

  return (
    <PageContainer title="Milestone templates" description="The milestones a new project starts from, in order. Add, remove, rename and reorder them here; projects already made keep their own copy."
      breadcrumbs={[{ label: "Masters", href: "/masters" }, { label: "Milestone templates" }]}
      actions={<div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-small text-fg-muted" htmlFor="ms-scope">View
          <span className="w-64"><Select id="ms-scope" aria-label="View milestones" value={scope} onValueChange={changeScope} options={[{ value: "all", label: "All (the templates)" }, ...projects.map((p) => ({ value: p.id, label: `Project: ${p.code} · ${p.name}` }))]} /></span></label>
        {canCreate && <Button onClick={() => choose("new")}><Plus className="size-4" aria-hidden="true" />New template</Button>}</div>}>
      {scope !== "all" ? <ProjectMilestones key={scope} project={projects.find((x) => x.id === scope) ?? null} projectId={scope} templates={list ?? []} canSave={canCreate} onSaved={async (id) => { const items = await load(); const t = items?.find((x) => x.id === id); setScope("all"); if (t) { setSel(t.id); setD(toDraft(t)); } }} />
      : !list ? <Skeleton className="h-72 w-full" /> : (
        <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <aside aria-label="Templates"><ul className="space-y-1">
            {list.map((t) => (
              <li key={t.id}><button type="button" aria-current={t.id === sel} onClick={() => choose(t.id)} className={cn("w-full rounded-ctl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:shadow-glow", t.id === sel ? "border-brand bg-brand-soft" : "border-transparent hover:bg-surface-2")}>
                <span className="flex items-center gap-1.5 text-small font-semibold">{t.is_default && <Star className="size-3.5 fill-warning text-warning" aria-label="Default" />}<span className="truncate">{t.name}</span></span>
                <span className="text-caption text-fg-muted">{t.milestone_count} milestones</span>
              </button></li>
            ))}
            {sel === "new" && <li className="rounded-ctl border border-brand bg-brand-soft px-3 py-2 text-small font-semibold">New template</li>}
            {list.length === 0 && sel !== "new" && <li><EmptyState title="No templates" description={canCreate ? "Create the first one." : undefined} /></li>}
          </ul></aside>

          <section aria-label="Template editor" className="min-w-0">
            {!sel ? <EmptyState title="Choose a template" /> : (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-small font-medium">Name *<Input className="mt-1" disabled={!writable} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
                  <label className="text-small font-medium">Description<Input className="mt-1" disabled={!writable} value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} /></label>
                </div>
                <label className="flex items-center gap-2 text-small"><input type="checkbox" className="size-4 accent-[var(--brand)]" disabled={!writable} checked={d.is_default} onChange={(e) => setD({ ...d, is_default: e.target.checked })} />Use this template for new projects unless another is chosen</label>
                {err && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{err}</p>}

                <div>
                  <div className="mb-2 flex items-center justify-between"><h2 className="text-h4 font-semibold">Milestones <Badge tone="neutral">{d.items.filter((i) => i.name.trim()).length}</Badge></h2>
                    {writable && <Button variant="secondary" size="sm" onClick={() => setD({ ...d, items: [...d.items, { name: "", tasks: [], open: true }] })}><Plus className="size-4" aria-hidden="true" />Add milestone</Button>}</div>
                  <ol className="space-y-2">
                    {d.items.map((it, i) => (
                      <li key={i} draggable={writable} onDragStart={() => setDrag(i)} onDragOver={(e) => { if (drag !== null) e.preventDefault(); }} onDrop={() => { if (drag !== null) move(drag, i); setDrag(null); }} onDragEnd={() => setDrag(null)}
                        className={cn("rounded-card border border-line bg-surface", drag === i && "opacity-60")}>
                        <div className="flex items-center gap-2 p-2">
                          {writable && <GripVertical className="size-4 shrink-0 cursor-grab text-fg-subtle" aria-hidden="true" />}
                          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-caption font-semibold text-brand-fg">{i + 1}</span>
                          <Input aria-label={`Milestone ${i + 1} name`} disabled={!writable} value={it.name} placeholder="Milestone name" onChange={(e) => setItem(i, { name: e.target.value })} />
                          <button type="button" aria-expanded={!!it.open} aria-label={`Starter tasks of ${it.name || "milestone"}`} onClick={() => setItem(i, { open: !it.open })} className="flex shrink-0 items-center gap-1 rounded-ctl px-2 py-1 text-caption text-fg-muted hover:bg-surface-2">{it.open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}{it.tasks.length} task{it.tasks.length === 1 ? "" : "s"}</button>
                          {writable && <span className="flex shrink-0">
                            <button type="button" aria-label={`Move ${it.name || "milestone"} up`} disabled={i === 0} onClick={() => move(i, i - 1)} className="rounded p-1 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowUp className="size-4" /></button>
                            <button type="button" aria-label={`Move ${it.name || "milestone"} down`} disabled={i === d.items.length - 1} onClick={() => move(i, i + 1)} className="rounded p-1 text-fg-muted hover:bg-surface-2 disabled:opacity-30"><ArrowDown className="size-4" /></button>
                            <button type="button" aria-label={`Remove ${it.name || "milestone"}`} onClick={() => setD({ ...d, items: d.items.filter((_, j) => j !== i) })} className="rounded p-1 text-danger hover:bg-danger-soft"><Trash2 className="size-4" /></button>
                          </span>}
                        </div>
                        {it.open && (
                          <div className="border-t border-line bg-surface-2/40 p-3">
                            <p className="mb-2 text-caption text-fg-muted">Starter tasks go under this milestone on a new project. Tie a task to a product if it belongs to one; it is kept only on projects that have that product.</p>
                            <ul className="space-y-1.5">
                              {it.tasks.map((t, k) => (
                                <li key={k} className="flex flex-wrap items-center gap-2">
                                  <Input aria-label={`Task ${k + 1} of ${it.name}`} className="min-w-48 flex-1" disabled={!writable} value={t.title} placeholder="Task title" onChange={(e) => setItem(i, { tasks: it.tasks.map((x, j) => (j === k ? { ...x, title: e.target.value } : x)) })} />
                                  <select aria-label={`Product of task ${k + 1}`} disabled={!writable} value={t.product_id ?? ""} onChange={(e) => setItem(i, { tasks: it.tasks.map((x, j) => (j === k ? { ...x, product_id: e.target.value || null } : x)) })} className="h-9 rounded-ctl border border-line bg-surface px-2 text-small"><option value="">All products</option>{products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)}</option>)}</select>
                                  {writable && <button type="button" aria-label={`Remove task ${k + 1}`} onClick={() => setItem(i, { tasks: it.tasks.filter((_, j) => j !== k) })} className="rounded p-1 text-danger hover:bg-danger-soft"><Trash2 className="size-4" /></button>}
                                </li>
                              ))}
                            </ul>
                            {writable && <Button className="mt-2" variant="ghost" size="sm" onClick={() => setItem(i, { tasks: [...it.tasks, { title: "", product_id: null }] })}><Plus className="size-4" aria-hidden="true" />Add task</Button>}
                          </div>
                        )}
                      </li>
                    ))}
                    {d.items.length === 0 && <li className="rounded-card border border-dashed border-line p-4 text-small text-fg-muted">No milestones. Add the first one.</li>}
                  </ol>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {writable && <Button loading={busy} disabled={!dirty || d.name.trim().length < 2} onClick={() => void save()}>{sel === "new" ? "Create template" : "Save changes"}</Button>}
                  {dirty && <Button variant="ghost" onClick={() => setD(base ?? BLANK)}>Discard</Button>}
                  {cur && canCreate && <Button variant="secondary" onClick={() => void clone()}><Copy className="size-4" aria-hidden="true" />Make a copy</Button>}
                  {cur && canDelete && <Button variant="ghost" className="ml-auto text-danger" onClick={() => setDel(true)}>Delete template</Button>}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
      <ConfirmDialog open={del} onOpenChange={setDel} destructive title={`Delete “${cur?.name ?? ""}”?`} confirmLabel="Delete" description="Projects already made from it keep their milestones. This cannot be undone." onConfirm={remove} />
    </PageContainer>
  );
}

/** One project's own milestones with progress. "Save as a template" copies their names; "Add from a template" adds the ones the project lacks. */
function ProjectMilestones({ project, projectId, templates, canSave, onSaved }: { project: ProjectRef | null; projectId: string; templates: Template[]; canSave: boolean; onSaved: (templateId: string) => void | Promise<void> }) {
  const { can } = useAuth();
  const toast = useToast();
  const [st, setSt] = useState<Stage | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [tpl, setTpl] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Stage>(`/projects/${projectId}/stage`).then((r) => { setSt(r); setErr(null); }).catch((e) => setErr(e instanceof Error ? e.message : "Could not load the milestones")), [projectId]);
  useEffect(() => { void load(); }, [load]);

  async function saveAsTemplate() {
    if (!st) return;
    setSaving(true);
    try { const r = await api<Template>("/milestone-templates", { method: "POST", body: { name: name.trim(), description: project ? `Copied from ${project.code}` : null, items: st.phases.map((p) => ({ name: p.name, tasks: [] })) } }); toast.success(`${r.name} created from this project's milestones.`); setName(""); await onSaved(r.id); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not save the template"); } finally { setSaving(false); }
  }
  async function apply() {
    setBusy(true);
    try { const r = await api<{ milestones_added: number; tasks_added: number }>(`/projects/${projectId}/apply-milestone-template`, { method: "POST", body: { template_id: tpl } }); toast.success(r.milestones_added ? `${r.milestones_added} milestone(s) and ${r.tasks_added} task(s) added.` : "Nothing to add: the project already has all of them."); await load(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not apply the template"); } finally { setBusy(false); }
  }

  if (err && !st) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!st) return <Skeleton className="h-60 w-full" />;
  return (
    <div className="space-y-4" aria-label="Project milestones">
      <div><h2 className="text-h3 font-semibold">{project ? `${project.code} · ${project.name}` : "Project"}</h2><p className="text-small text-fg-muted">{st.phases.length} milestone{st.phases.length === 1 ? "" : "s"}{st.current ? <> · current stage <b className="text-fg">{st.current}</b></> : ""}. These are this project&rsquo;s own copy; changing a template does not change them.</p></div>
      {err && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{err}</p>}
      {st.phases.length === 0 ? <EmptyState title="This project has no milestones yet" description={can("projects:write") ? "Add a template's milestones below." : undefined} /> : (
        <div className="overflow-x-auto rounded-card border border-line">
          <table className="w-full min-w-[560px] text-left text-small">
            <thead className="bg-surface-2 text-caption uppercase text-fg-subtle"><tr><th className="px-3 py-2">#</th><th>Milestone</th><th>Tasks</th><th className="pr-3">Progress</th></tr></thead>
            <tbody>
              {st.phases.map((ph, i) => (
                <tr key={ph.name} className={cn("border-t border-line", ph.name === st.current && "bg-brand-soft/40")}>
                  <td className="px-3 py-2 text-fg-muted">{i + 1}</td>
                  <td className="py-2 pr-3 font-medium">{ph.total > 0 && ph.done === ph.total ? "✓ " : ""}{ph.name}{ph.name === st.current && <Badge tone="brand">current</Badge>}</td>
                  <td className="whitespace-nowrap pr-3 tabular-nums">{ph.done} / {ph.total}</td>
                  <td className="w-48 pr-3"><div className="flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-brand" style={{ width: `${ph.pct}%` }} /></div><span className="w-9 text-right text-caption text-fg-muted">{ph.pct}%</span></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {canSave && st.phases.length > 0 && (
          <div className="rounded-card border border-line bg-surface p-3">
            <h3 className="text-small font-semibold">Save these milestones as a template</h3>
            <p className="mb-2 text-caption text-fg-muted">Makes a new template with the same milestones, in this order.</p>
            <div className="flex gap-2"><Input aria-label="Name of the new template" value={name} placeholder="Template name" onChange={(e) => setName(e.target.value)} /><Button loading={saving} disabled={name.trim().length < 2} onClick={() => void saveAsTemplate()}>Save</Button></div>
          </div>
        )}
        {can("projects:write") && templates.length > 0 && (
          <div className="rounded-card border border-line bg-surface p-3">
            <h3 className="text-small font-semibold">Add milestones from a template</h3>
            <p className="mb-2 text-caption text-fg-muted">Adds only the milestones this project does not have yet. Nothing is removed.</p>
            <div className="flex gap-2"><div className="min-w-0 flex-1"><Select aria-label="Template to add" value={tpl} onValueChange={setTpl} placeholder="Choose a template" options={templates.map((t) => ({ value: t.id, label: `${t.name} (${t.milestone_count})` }))} /></div><Button loading={busy} disabled={!tpl} onClick={() => void apply()}>Add</Button></div>
          </div>
        )}
      </div>
    </div>
  );
}
