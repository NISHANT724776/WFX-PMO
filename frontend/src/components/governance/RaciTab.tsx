"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { BodyPortal } from "@/components/ui/portal";

type Subject = { type: string; id: string | null; label: string; stage: string | null };
type Assign = { id: string; subject_type: string; subject_id: string | null; role: string; user_id: string | null; person: string };
type Data = { subjects: Subject[]; people: { id: string; name: string }[]; assignments: Assign[]; no_accountable: string[]; legend: Record<string, string> };
const ROLES = ["R", "A", "C", "I"] as const;
const TONE: Record<string, string> = { R: "bg-info-soft text-primary border-line", A: "bg-violet-100 text-violet-900 border-violet-200", C: "bg-warning-soft text-warning border-warning/30", I: "bg-surface-2 text-fg border-line" };
const NAME: Record<string, string> = { R: "Responsible", A: "Accountable", C: "Consulted", I: "Informed" };

/** RACI matrix: for the project, each stage and each milestone, who is Responsible, Accountable, Consulted and Informed. */
export default function RaciTab({ projectId }: { projectId: string }) {
  const { can } = useAuth();
  const write = can("projects:write");
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [add, setAdd] = useState<{ s: Subject; role: string } | null>(null);
  const [who, setWho] = useState("");
  const [free, setFree] = useState("");
  const [view, setView] = useState<"subjects" | "people">("subjects");
  const load = useCallback(() => api<Data>(`/projects/${projectId}/raci`).then((x) => { setD(x); setErr(null); }).catch((e) => setErr(e instanceof Error ? e.message : "Failed")), [projectId]);
  useEffect(() => { void load(); }, [load]);

  const byKey = useMemo(() => { const m = new Map<string, Assign[]>(); for (const a of d?.assignments ?? []) { const k = `${a.subject_type}:${a.subject_id ?? ""}:${a.role}`; m.set(k, [...(m.get(k) ?? []), a]); } return m; }, [d]);
  const people = useMemo(() => { const m = new Map<string, { name: string; roles: Record<string, number> }>(); for (const a of d?.assignments ?? []) { const e = m.get(a.person) ?? { name: a.person, roles: {} }; e.roles[a.role] = (e.roles[a.role] ?? 0) + 1; m.set(a.person, e); } return [...m.values()].sort((x, y) => x.name.localeCompare(y.name)); }, [d]);

  async function submit() {
    if (!add) return;
    try {
      setErr(null);
      await api(`/projects/${projectId}/raci`, { method: "PUT", body: { subject_type: add.s.type, subject_id: add.s.id, role: add.role, user_id: who || null, person_name: who ? null : free } });
      setAdd(null); setWho(""); setFree(""); await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not add"); }
  }
  async function remove(id: string) { try { await api(`/projects/${projectId}/raci/${id}`, { method: "DELETE" }); await load(); } catch (e) { setErr(e instanceof Error ? e.message : "Could not remove"); } }

  if (!d) return err ? <p role="alert" className="text-sm text-danger">{err}</p> : <Skeleton className="h-64" />;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {ROLES.map((r) => <span key={r} className={`rounded-ctl border px-2 py-0.5 text-xs ${TONE[r]}`} title={d.legend[r]}><b>{r}</b> {NAME[r]}</span>)}
        <span className="text-xs text-fg-muted">One Accountable per item. Responsible does the work, Consulted gives input first, Informed is told afterwards.</span>
        <div className="ml-auto inline-flex rounded-lg bg-surface-2 p-0.5 text-sm">{(["subjects", "people"] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`rounded-ctl px-3 py-1 ${view === v ? "bg-surface font-medium text-primary shadow-sm" : "text-fg-muted"}`}>{v === "subjects" ? "By stage / milestone" : "By person"}</button>)}</div>
      </div>
      {err && <p role="alert" className="mb-2 rounded-ctl border border-danger/30 bg-danger-soft px-3 py-1.5 text-sm text-danger">{err}</p>}
      {view === "people" ? (
        <div className="overflow-x-auto rounded-xl border border-line"><table className="w-full text-left text-sm"><thead><tr className="border-b border-line bg-surface-2 text-[11px] uppercase tracking-wide text-fg-muted"><th className="px-3 py-2 font-medium">Person</th>{ROLES.map((r) => <th key={r} className="px-3 py-2 font-medium">{NAME[r]}</th>)}</tr></thead>
          <tbody>{people.map((p) => <tr key={p.name} className="border-b border-line"><td className="px-3 py-2 font-medium text-fg">{p.name}</td>{ROLES.map((r) => <td key={r} className="px-3 py-2 tabular-nums text-fg-muted">{p.roles[r] ?? "–"}</td>)}</tr>)}{!people.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-fg-muted">No one assigned yet.</td></tr>}</tbody></table></div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead><tr className="border-b border-line bg-surface-2 text-[11px] uppercase tracking-wide text-fg-muted"><th className="px-3 py-2 font-medium">Item</th>{ROLES.map((r) => <th key={r} className="px-3 py-2 font-medium">{r} · {NAME[r]}</th>)}</tr></thead>
            <tbody>
              {d.subjects.map((s) => {
                const noA = d.no_accountable.includes(`${s.type}:${s.id}`);
                return (
                  <tr key={`${s.type}${s.id}`} className="border-b border-line align-top">
                    <td className="px-3 py-2"><div className={`text-fg ${s.type === "milestone" ? "pl-4" : "font-medium"}`}>{s.type === "milestone" && <span className="mr-1 text-warning">★</span>}{s.label}</div>{s.type !== "milestone" && noA && <div className="text-[11px] font-medium text-warning">No Accountable yet</div>}{s.type === "milestone" && s.stage && <div className="pl-4 text-[11px] text-fg-subtle">{s.stage}</div>}</td>
                    {ROLES.map((r) => {
                      const list = byKey.get(`${s.type}:${s.id ?? ""}:${r}`) ?? [];
                      return (
                        <td key={r} className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {list.map((a) => <span key={a.id} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${TONE[r]}`}>{a.person}{write && <button onClick={() => void remove(a.id)} aria-label={`Remove ${a.person}`} className="opacity-60 hover:opacity-100">×</button>}</span>)}
                            {write && <button onClick={() => { setAdd({ s, role: r }); setWho(""); setFree(""); }} aria-label={`Add ${NAME[r]} for ${s.label}`} className="rounded-full border border-dashed border-line-strong px-1.5 text-xs text-fg-subtle hover:border-line-strong hover:text-primary">+</button>}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {add && (
        <BodyPortal><div role="dialog" aria-modal="true" aria-label="Add RACI assignment" className="fixed inset-0 z-[80] grid place-items-center bg-[var(--overlay)] p-4" onClick={() => setAdd(null)}>
          <div className="wfx-enter max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain w-full max-w-sm rounded-xl bg-surface p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-primary">Add {NAME[add.role]}</h3>
            <p className="mb-3 truncate text-xs text-fg-muted">{add.s.label}</p>
            <label className="text-xs text-fg-muted">Person from the project team<select value={who} onChange={(e) => setWho(e.target.value)} className="mt-0.5 block w-full rounded-ctl border border-line-strong bg-surface px-2 py-1.5 text-sm"><option value="">Choose…</option>{d.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="mt-2 block text-xs text-fg-muted">…or type a name<input disabled={!!who} value={free} onChange={(e) => setFree(e.target.value)} className="mt-0.5 block w-full rounded-ctl border border-line-strong px-2 py-1.5 text-sm disabled:bg-surface-2" /></label>
            {err && <p role="alert" className="mt-2 text-xs text-danger">{err}</p>}
            <div className="mt-4 flex justify-end gap-2"><button onClick={() => setAdd(null)} className="rounded-ctl px-3 py-1.5 text-sm text-fg-muted hover:bg-surface-2">Cancel</button><button disabled={!who && !free.trim()} onClick={() => void submit()} className="rounded-ctl bg-primary px-3 py-1.5 text-sm font-medium text-brand-on disabled:opacity-40">Add</button></div>
          </div>
        </div></BodyPortal>
      )}
    </>
  );
}
