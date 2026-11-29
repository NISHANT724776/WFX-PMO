"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Subject = { type: string; id: string | null; label: string; stage: string | null };
type Assign = { id: string; subject_type: string; subject_id: string | null; role: string; user_id: string | null; person: string };
type Data = { subjects: Subject[]; people: { id: string; name: string }[]; assignments: Assign[]; no_accountable: string[]; legend: Record<string, string> };
const ROLES = ["R", "A", "C", "I"] as const;
const TONE: Record<string, string> = { R: "bg-blue-100 text-blue-900 border-blue-200", A: "bg-violet-100 text-violet-900 border-violet-200", C: "bg-amber-100 text-amber-900 border-amber-200", I: "bg-slate-100 text-slate-700 border-slate-200" };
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

  if (!d) return err ? <p role="alert" className="text-sm text-red-700">{err}</p> : <Skeleton className="h-64" />;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {ROLES.map((r) => <span key={r} className={`rounded-md border px-2 py-0.5 text-xs ${TONE[r]}`} title={d.legend[r]}><b>{r}</b> {NAME[r]}</span>)}
        <span className="text-xs text-slate-500">One Accountable per item. Responsible does the work, Consulted gives input first, Informed is told afterwards.</span>
        <div className="ml-auto inline-flex rounded-lg bg-slate-100 p-0.5 text-sm">{(["subjects", "people"] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`rounded-md px-3 py-1 ${view === v ? "bg-white font-medium text-blue-950 shadow-sm" : "text-slate-600"}`}>{v === "subjects" ? "By stage / milestone" : "By person"}</button>)}</div>
      </div>
      {err && <p role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-800">{err}</p>}
      {view === "people" ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full text-left text-sm"><thead><tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><th className="px-3 py-2 font-medium">Person</th>{ROLES.map((r) => <th key={r} className="px-3 py-2 font-medium">{NAME[r]}</th>)}</tr></thead>
          <tbody>{people.map((p) => <tr key={p.name} className="border-b border-slate-100"><td className="px-3 py-2 font-medium text-slate-900">{p.name}</td>{ROLES.map((r) => <td key={r} className="px-3 py-2 tabular-nums text-slate-600">{p.roles[r] ?? "–"}</td>)}</tr>)}{!people.length && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">No one assigned yet.</td></tr>}</tbody></table></div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead><tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><th className="px-3 py-2 font-medium">Item</th>{ROLES.map((r) => <th key={r} className="px-3 py-2 font-medium">{r} · {NAME[r]}</th>)}</tr></thead>
            <tbody>
              {d.subjects.map((s) => {
                const noA = d.no_accountable.includes(`${s.type}:${s.id}`);
                return (
                  <tr key={`${s.type}${s.id}`} className="border-b border-slate-100 align-top">
                    <td className="px-3 py-2"><div className={`text-slate-900 ${s.type === "milestone" ? "pl-4" : "font-medium"}`}>{s.type === "milestone" && <span className="mr-1 text-amber-500">★</span>}{s.label}</div>{s.type !== "milestone" && noA && <div className="text-[11px] font-medium text-amber-700">No Accountable yet</div>}{s.type === "milestone" && s.stage && <div className="pl-4 text-[11px] text-slate-400">{s.stage}</div>}</td>
                    {ROLES.map((r) => {
                      const list = byKey.get(`${s.type}:${s.id ?? ""}:${r}`) ?? [];
                      return (
                        <td key={r} className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {list.map((a) => <span key={a.id} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${TONE[r]}`}>{a.person}{write && <button onClick={() => void remove(a.id)} aria-label={`Remove ${a.person}`} className="opacity-60 hover:opacity-100">×</button>}</span>)}
                            {write && <button onClick={() => { setAdd({ s, role: r }); setWho(""); setFree(""); }} aria-label={`Add ${NAME[r]} for ${s.label}`} className="rounded-full border border-dashed border-slate-300 px-1.5 text-xs text-slate-400 hover:border-blue-400 hover:text-blue-900">+</button>}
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
        <div role="dialog" aria-modal="true" aria-label="Add RACI assignment" className="fixed inset-0 z-[80] grid place-items-center bg-slate-900/40 p-4" onClick={() => setAdd(null)}>
          <div className="wfx-enter w-full max-w-sm rounded-xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-blue-950">Add {NAME[add.role]}</h3>
            <p className="mb-3 truncate text-xs text-slate-500">{add.s.label}</p>
            <label className="text-xs text-slate-500">Person from the project team<select value={who} onChange={(e) => setWho(e.target.value)} className="mt-0.5 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"><option value="">Choose…</option>{d.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="mt-2 block text-xs text-slate-500">…or type a name<input disabled={!!who} value={free} onChange={(e) => setFree(e.target.value)} className="mt-0.5 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm disabled:bg-slate-50" /></label>
            {err && <p role="alert" className="mt-2 text-xs text-red-700">{err}</p>}
            <div className="mt-4 flex justify-end gap-2"><button onClick={() => setAdd(null)} className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">Cancel</button><button disabled={!who && !free.trim()} onClick={() => void submit()} className="rounded-md bg-blue-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">Add</button></div>
          </div>
        </div>
      )}
    </>
  );
}
