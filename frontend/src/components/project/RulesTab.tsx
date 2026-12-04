"use client";

import { Plus, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MultiCombobox } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type Rule = { id: string; name: string; trigger: string; condition: { to_category?: string; min_days?: number; phase_id?: string }; action: string; params: { user_ids?: string[]; message?: string; title?: string; pm_after?: string; top_after?: string }; enabled: boolean; run_count: number; last_run_at: string | null };
type Member = { id: string; full_name: string };
type Draft = { id?: string; name: string; trigger: string; to_category: string; min_days: number; phase_id: string; action: string; user_ids: string[]; message: string; title: string; pm_after: string; top_after: string };

const CATS: [string, string][] = [["", "any status"], ["done", "Done"], ["in_progress", "In progress"], ["blocked", "Blocked"], ["not_started", "Not started"], ["cancelled", "Cancelled"]];
const field = "h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-body text-fg outline-none focus:border-brand";
const blank = (): Draft => ({ name: "", trigger: "status_changed", to_category: "blocked", min_days: 5, phase_id: "", action: "notify", user_ids: [], message: "", title: "Date slipped", pm_after: "3", top_after: "5" });
/** How long to wait. Days are working days of the project calendar; a week and a month are calendar time. */
const WAITS: [string, string][] = [["0", "Straight away"], ["1", "1 day"], ["2", "2 days"], ["3", "3 days"], ["4", "4 days"], ["5", "5 days"], ["6", "6 days"], ["1w", "1 week"], ["2w", "2 weeks"], ["1m", "1 month"], ["off", "Never"]];
const waitLabel = (k?: string) => WAITS.find(([v]) => v === (k ?? "off"))?.[1] ?? "Never";
const LATE_WAITS = WAITS.filter(([v]) => v !== "0");
const PRESETS: { label: string; hint: string; d: Partial<Draft> }[] = [
  { label: "Task blocked", hint: "Tell someone the moment a task is blocked", d: { name: "Task blocked", trigger: "status_changed", to_category: "blocked", action: "notify" } },
  { label: "Task done", hint: "Tell someone when a task is finished", d: { name: "Task done", trigger: "status_changed", to_category: "done", action: "notify", pm_after: "0", top_after: "off" } },
  { label: "Date slips", hint: "Flag a risk when a finish date moves 5+ days later", d: { name: "Finish date slipped", trigger: "finish_moved_later", min_days: 5, action: "flag_risk", title: "Date slipped" } },
  { label: "New task", hint: "Tell someone when a task is added", d: { name: "New task added", trigger: "task_created", action: "notify", pm_after: "off", top_after: "off" } },
];

/** "When this happens, do that." Rules run by themselves when a task changes; they never block the change. */
export default function RulesTab({ projectId }: { projectId: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const canWrite = can("projects:write");
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [team, setTeam] = useState<Member[]>([]);
  const [phases, setPhases] = useState<{ id: string; name: string }[]>([]);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => { try { setErr(null); setRules((await api<{ items: Rule[] }>(`/projects/${projectId}/rules`)).items); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the rules"); } }, [projectId]);
  useEffect(() => { void load(); }, [load]);
  const [dateRule, setDateRule] = useState("pm_applies");
  useEffect(() => { api<{ mode: string }>(`/projects/${projectId}/date-rule`).then((r) => setDateRule(r.mode)).catch(() => {}); }, [projectId]);
  async function saveRule(mode: string) {
    const was = dateRule;
    setDateRule(mode);
    try { await api(`/projects/${projectId}/date-rule`, { method: "PUT", body: { mode } }); toast.success("Date rule saved."); }
    catch (e) { setDateRule(was); toast.error(e instanceof Error ? e.message : "Only the project manager can change this rule"); }
  }
  const [waits, setWaits] = useState<{ pm_after: string; top_after: string }>({ pm_after: "3", top_after: "5" });
  useEffect(() => { api<{ pm_after: string; top_after: string }>(`/projects/${projectId}/delay-notices`).then(setWaits).catch(() => {}); }, [projectId]);
  async function saveWaits(next: { pm_after: string; top_after: string }) {
    const was = waits;
    setWaits(next);
    try { await api(`/projects/${projectId}/delay-notices`, { method: "PUT", body: next }); toast.success("Saved. Late tasks follow the new waits from the next daily run."); }
    catch (e) { setWaits(was); toast.error(e instanceof Error ? e.message : "Only the project manager can change this"); }
  }
  useEffect(() => {
    api<{ items: Member[] }>(`/projects/${projectId}/team`).then((r) => setTeam(r.items)).catch(() => {});
    api<{ id: string; name: string }[]>(`/projects/${projectId}/phases`).then((r) => setPhases(r.map((p) => ({ id: String(p.id), name: String(p.name) })))).catch(() => {});
  }, [projectId]);
  const who = useMemo(() => new Map(team.map((m) => [m.id, m.full_name])), [team]);
  const phaseName = useMemo(() => new Map(phases.map((p) => [p.id, p.name])), [phases]);

  const sentence = (r: Rule) => {
    const when = r.trigger === "status_changed" ? `a task becomes ${CATS.find(([k]) => k === (r.condition.to_category ?? ""))?.[1] ?? "any status"}` : r.trigger === "finish_moved_later" ? `a finish date moves ${r.condition.min_days ?? 1}+ days later` : "a task is added";
    const scope = r.condition.phase_id ? ` in ${phaseName.get(r.condition.phase_id) ?? "a milestone"}` : "";
    const then = r.action === "notify" ? `tell ${(r.params.user_ids ?? []).map((id) => who.get(id) ?? "someone").join(", ") || "nobody"}` : `flag a risk (“${r.params.title ?? "Needs attention"}”)`;
    const also = [r.params.pm_after && r.params.pm_after !== "off" ? `the project manager ${r.params.pm_after === "0" ? "straight away" : `after ${waitLabel(r.params.pm_after)}`}` : "", r.params.top_after && r.params.top_after !== "off" ? `top management ${r.params.top_after === "0" ? "straight away" : `after ${waitLabel(r.params.top_after)}`}` : ""].filter(Boolean).join(" and ");
    return { when: `${when}${scope}`, then: also ? `${then}; also tell ${also}` : then };
  };

  function fromRule(r: Rule): Draft { return { id: r.id, name: r.name, trigger: r.trigger, to_category: r.condition.to_category ?? "", min_days: r.condition.min_days ?? 1, phase_id: r.condition.phase_id ?? "", action: r.action, user_ids: r.params.user_ids ?? [], message: r.params.message ?? "", title: r.params.title ?? "Date slipped", pm_after: r.params.pm_after ?? "off", top_after: r.params.top_after ?? "off" }; }
  async function save() {
    if (!edit) return;
    setBusy(true); setFormErr(null);
    const condition: Record<string, unknown> = { ...(edit.trigger === "status_changed" && edit.to_category ? { to_category: edit.to_category } : {}), ...(edit.trigger === "finish_moved_later" ? { min_days: edit.min_days } : {}), ...(edit.phase_id ? { phase_id: edit.phase_id } : {}) };
    const params = { ...(edit.action === "notify" ? { user_ids: edit.user_ids, message: edit.message } : { title: edit.title }), pm_after: edit.pm_after, top_after: edit.top_after };
    try {
      if (edit.id) await api(`/projects/${projectId}/rules/${edit.id}`, { method: "PATCH", body: { name: edit.name, condition, params } });
      else await api(`/projects/${projectId}/rules`, { method: "POST", body: { name: edit.name, trigger: edit.trigger, condition, action: edit.action, params } });
      setEdit(null); toast.success("Rule saved."); await load();
    } catch (e) { setFormErr(e instanceof Error ? e.message : "Could not save the rule"); } finally { setBusy(false); }
  }
  async function toggle(r: Rule) { try { await api(`/projects/${projectId}/rules/${r.id}`, { method: "PATCH", body: { enabled: !r.enabled } }); await load(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not change the rule"); } }
  async function remove(r: Rule) { if (!window.confirm(`Delete the rule “${r.name}”?`)) return; try { await api(`/projects/${projectId}/rules/${r.id}`, { method: "DELETE" }); await load(); } catch (e) { toast.error(e instanceof Error ? e.message : "Could not delete"); } }

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!rules) return <div className="space-y-3" role="status" aria-label="Loading the rules"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>;

  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-body text-fg-muted">Rules work for you in the background. When a task changes the way you describe, the rule tells the right people or flags a risk, so nobody has to remember. A rule never blocks or undoes an edit.</p>
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Start from an example">
          <span className="text-small text-fg-muted">Start from</span>
          {PRESETS.map((p) => <button key={p.label} type="button" title={p.hint} onClick={() => { setFormErr(null); setEdit({ ...blank(), ...p.d }); }} className="rounded-full bg-surface-2 px-3.5 py-1.5 text-small font-medium transition-colors hover:bg-brand hover:text-brand-on"><Zap className="mr-1 inline size-3.5" aria-hidden="true" />{p.label}</button>)}
          <Button size="sm" variant="secondary" className="ml-auto" onClick={() => { setFormErr(null); setEdit(blank()); }}><Plus className="size-4" aria-hidden="true" />New rule</Button>
        </div>
      )}
      <section aria-label="Always on" className="rounded-card border-[1.5px] border-card-edge bg-lavender-soft p-5">
        <h3 className="text-body font-semibold text-primary">Always on for every project</h3>
        <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-small text-fg sm:grid-cols-2">
          <li className="flex flex-wrap items-center gap-1.5 sm:col-span-2"><b>The task&rsquo;s owner and the project manager</b> are told when a task is late by
            <select aria-label="Late by how much before the owner and project manager are told" value={waits.pm_after} disabled={!canWrite} onChange={(e) => void saveWaits({ ...waits, pm_after: e.target.value })} className="h-8 rounded-ctl border-[1.5px] border-line-strong bg-surface px-2 text-small">{LATE_WAITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
</li>
          <li className="flex flex-wrap items-center gap-1.5 sm:col-span-2"><b>Top management</b> is told when a task is late by
            <select aria-label="Late by how much before top management is told" value={waits.top_after} disabled={!canWrite} onChange={(e) => void saveWaits({ ...waits, top_after: e.target.value })} className="h-8 rounded-ctl border-[1.5px] border-line-strong bg-surface px-2 text-small">{LATE_WAITS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
</li>
          <li><b>Keeps slipping:</b> the task moves up the escalation matrix one level every few days.</li>
          <li><b>Every Monday:</b> each person gets a mail with what is overdue, due next week and done last week.</li>
          <li><b>Every Monday:</b> management gets the delay digest.</li>
          <li><b>A detail date moves:</b> the task and the tasks that follow it move with it.</li>
        </ul>
        <p className="mt-2 text-caption text-fg-muted">Days are working days of the project calendar; a week and a month are calendar time. Your own rules below add to these.</p>
        <label className="mt-3 flex flex-wrap items-center gap-2 text-small text-fg">
          <b>When a date on a detail line changes:</b>
          <select aria-label="Date rule" value={dateRule} disabled={!canWrite} onChange={(e) => void saveRule(e.target.value)} className="h-10 rounded-ctl border-[1.5px] border-line-strong bg-surface px-3 text-body">
            <option value="pm_applies">The project manager&rsquo;s change moves the task at once; anyone else&rsquo;s is a request</option>
            <option value="always_request">Every change is a request for the project manager to approve</option>
          </select>
        </label>
      </section>
      {rules.length === 0 ? (
        <EmptyState title="No rules yet" description="Pick an example above. For instance: when a task is blocked, tell the project manager straight away." />
      ) : (
        <ul className="space-y-3">
          {rules.map((r, n) => { const s = sentence(r); return (
            <li key={r.id} className={cn("wfx-row rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card transition-opacity", !r.enabled && "opacity-60")} style={{ animationDelay: `${Math.min(n, 8) * 30}ms` }}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-lavender-soft text-primary"><Zap className="size-5" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <button type="button" disabled={!canWrite} onClick={() => { setFormErr(null); setEdit(fromRule(r)); }} className="block max-w-full truncate text-left text-body font-semibold enabled:hover:underline">{r.name}</button>
                  <p className="text-small text-fg-muted"><b className="text-fg">When</b> {s.when}, <b className="text-fg">then</b> {s.then}.</p>
                  <p className="text-caption text-fg-subtle">{r.run_count ? `Ran ${r.run_count} time${r.run_count === 1 ? "" : "s"}` : "Has not run yet"}{r.last_run_at ? `, last on ${new Date(r.last_run_at).toLocaleDateString()}` : ""}</p>
                </div>
                {canWrite && (
                  <span className="flex items-center gap-2">
                    <label className="flex items-center gap-1.5 text-small text-fg-muted"><input type="checkbox" role="switch" checked={r.enabled} onChange={() => void toggle(r)} aria-label={`Rule ${r.name} is on`} />{r.enabled ? "On" : "Off"}</label>
                    <button type="button" onClick={() => void remove(r)} aria-label={`Delete ${r.name}`} className="grid size-9 place-items-center rounded-full text-fg-muted transition-colors hover:bg-danger-soft hover:text-danger"><Trash2 className="size-4" aria-hidden="true" /></button>
                  </span>
                )}
              </div>
            </li>); })}
        </ul>
      )}

      {edit && (
        <Dialog open onOpenChange={(o) => { if (!o && !busy) setEdit(null); }}>
          <DialogContent title={edit.id ? "Edit rule" : "New rule"} description="Describe what to watch for and what should happen." className="max-h-[92vh] max-w-xl overflow-y-auto">
            <div className="space-y-3">
              <label className="block text-small font-medium">Name *<Input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className="mt-1" maxLength={200} /></label>
              <div className="rounded-card bg-surface-2/60 p-3">
                <p className="mb-2 text-small font-semibold">When</p>
                <select aria-label="When" disabled={!!edit.id} value={edit.trigger} onChange={(e) => setEdit({ ...edit, trigger: e.target.value })} className={field}>
                  <option value="status_changed">a task changes status</option><option value="finish_moved_later">a finish date moves later</option><option value="task_created">a task is added</option>
                </select>
                {edit.trigger === "status_changed" && <label className="mt-2 block text-small">…to<select value={edit.to_category} onChange={(e) => setEdit({ ...edit, to_category: e.target.value })} className={`${field} mt-1`}>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
                {edit.trigger === "finish_moved_later" && <label className="mt-2 block text-small">by at least (days)<input type="number" min={1} max={365} value={edit.min_days} onChange={(e) => setEdit({ ...edit, min_days: Number(e.target.value) })} className={`${field} mt-1 w-28`} /></label>}
                <label className="mt-2 block text-small">Only in milestone (optional)<select value={edit.phase_id} onChange={(e) => setEdit({ ...edit, phase_id: e.target.value })} className={`${field} mt-1`}><option value="">Any milestone</option>{phases.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              </div>
              <div className="rounded-card bg-surface-2/60 p-3">
                <p className="mb-2 text-small font-semibold">Then</p>
                <select aria-label="Then" disabled={!!edit.id} value={edit.action} onChange={(e) => setEdit({ ...edit, action: e.target.value })} className={field}><option value="notify">tell people</option><option value="flag_risk">flag a risk in the register</option></select>
                {edit.action === "notify" ? (
                  <>
                    <fieldset className="mt-2"><legend className="text-small">Who to tell *</legend>
                      <div className="mt-1">
                        {team.length > 0 && edit.user_ids.filter((id) => !who.has(id)).map((id) => <button type="button" key={id} title="This person is no longer on the project's team, so cannot be told. Click to remove." onClick={() => setEdit({ ...edit, user_ids: edit.user_ids.filter((x) => x !== id) })} className="mb-1.5 mr-1.5 rounded-full bg-danger-soft px-3 py-1 text-small text-danger line-through">Someone no longer on this project ✕</button>)}
                        <MultiCombobox showChips values={edit.user_ids.filter((id) => who.has(id))} onValuesChange={(v) => setEdit({ ...edit, user_ids: [...edit.user_ids.filter((id) => !who.has(id)), ...v] })} placeholder="Choose the people to tell" searchPlaceholder="Search the team" options={team.map((m) => ({ value: m.id, label: m.full_name }))} />
                      </div>
                    </fieldset>
                    <label className="mt-2 block text-small">Message (optional)<Input value={edit.message} onChange={(e) => setEdit({ ...edit, message: e.target.value })} className="mt-1" maxLength={500} /></label>
                  </>
                ) : <label className="mt-2 block text-small">Risk title<Input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} className="mt-1" maxLength={200} /><span className="text-caption text-fg-muted">The task&rsquo;s name is added. It is not raised twice while the first one is open.</span></label>}
              </div>
              <div className="rounded-card bg-surface-2/60 p-3">
                <p className="mb-2 text-small font-semibold">Also tell, if it is still the case</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block text-small">The project manager<select aria-label="When to tell the project manager" value={edit.pm_after} onChange={(e) => setEdit({ ...edit, pm_after: e.target.value })} className={`${field} mt-1`}>{WAITS.map(([v, l]) => <option key={v} value={v}>{v === "0" || v === "off" ? l : `After ${l}`}</option>)}</select></label>
                  <label className="block text-small">Top management<select aria-label="When to tell top management" value={edit.top_after} onChange={(e) => setEdit({ ...edit, top_after: e.target.value })} className={`${field} mt-1`}>{WAITS.map(([v, l]) => <option key={v} value={v}>{v === "0" || v === "off" ? l : `After ${l}`}</option>)}</select></label>
                </div>
                <p className="mt-1.5 text-caption text-fg-muted">Counted from when the rule fired. Nobody is chased if the task has moved on by then (for example it is no longer blocked, or it is finished).</p>
              </div>
              {formErr && <p role="alert" className="rounded-ctl border border-danger bg-danger-soft px-3 py-1.5 text-small text-danger">{formErr}</p>}
              <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} disabled={edit.name.trim().length < 2 || (edit.action === "notify" && edit.user_ids.length === 0)} onClick={() => void save()}>Save rule</Button></div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
