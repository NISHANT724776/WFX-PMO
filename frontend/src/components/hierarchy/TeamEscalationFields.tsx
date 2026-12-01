"use client";

import { Check, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { api, type Page } from "@/lib/api";
import { cn } from "@/lib/cn";

type U = { id: string; full_name: string; email: string; designation: string | null; account_type: string; status: string; customer_id: string | null };
type H = { levels: { id: string; designations: string[] }[]; escalation_levels: { id: string; name: string; response_hours: number | null; hierarchy_level_id: string | null }[] };
export type EscDraft = Record<string, string[]>; // escalation level id -> user ids; null in the parent = "build it automatically"

/** Project form step: who is on the team, and the escalation matrix. Left alone, the matrix is built from the owner and team by level; "Customise" lets the creator draw it. */
type HTeam = { id: string; name: string; levels: { id: string; name: string; members: { id: string; full_name: string }[] }[]; member_count: number };

export default function TeamEscalationFields({ customerId, ownerId, team, onTeam, esc, onEsc, teamId, onTeamId }: { customerId: string; ownerId: string; team: string[]; onTeam: (ids: string[]) => void; esc: EscDraft | null; onEsc: (e: EscDraft | null) => void; teamId: string; onTeamId: (id: string) => void }) {
  const [hteams, setHteams] = useState<HTeam[]>([]);
  useEffect(() => { api<{ items: HTeam[] }>("/hierarchy/teams?kind=wfx").then((r) => setHteams(r.items)).catch(() => {}); }, []);
  const chosen = hteams.find((t) => t.id === teamId) ?? null;
  const [people, setPeople] = useState<U[] | null>(null);
  const [h, setH] = useState<H | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    api<Page<U>>("/users?size=200").then((r) => setPeople(r.items)).catch(() => api<{ items: U[] }>("/projects/owners").then((r) => setPeople(r.items.map((x) => ({ ...x, status: "ACTIVE", customer_id: null })))).catch(() => setPeople([])));
    api<H>("/hierarchy").then(setH).catch(() => { setH(null); setNote("The escalation matrix will be filled automatically after the project is created."); });
  }, []);

  const eligible = useMemo(() => (people ?? []).filter((p) => p.status === "ACTIVE" && p.id !== ownerId && (p.account_type !== "customer" || (!!customerId && p.customer_id === customerId))), [people, ownerId, customerId]);
  const byId = useMemo(() => new Map((people ?? []).map((p) => [p.id, p])), [people]);
  const rung = (p: U) => h?.levels.find((l) => l.designations.some((d) => d.toLowerCase() === (p.designation ?? "").toLowerCase()))?.id ?? null;
  const auto = useMemo<EscDraft>(() => {
    if (chosen) { // from the team: L1 is the level just above the bottom one, then upwards
      const lv = chosen.levels; const order = lv.length > 1 ? [...lv.slice(0, -1)].reverse() : lv;
      return Object.fromEntries((h?.escalation_levels ?? []).map((s, i) => [s.id, order[i]?.members.map((m) => m.id) ?? []]));
    }
    const members = [ownerId, ...team].map((id) => byId.get(id)).filter((x): x is U => !!x);
    return Object.fromEntries((h?.escalation_levels ?? []).map((s) => [s.id, s.hierarchy_level_id ? members.filter((m) => rung(m) === s.hierarchy_level_id).map((m) => m.id) : []]));
  }, [h, team, ownerId, byId, chosen]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = esc ?? auto;
  const toggle = (id: string) => onTeam(team.includes(id) ? team.filter((x) => x !== id) : [...team, id]);
  const everyone = [ownerId, ...eligible.map((p) => p.id)].filter(Boolean);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="mb-1 text-small font-semibold">Hierarchy team</h3>
        <p className="mb-2 text-caption text-fg-muted">The team that works on this project, from the top level down. Its people get access, tasks are handed down its levels, and delays escalate up it. Teams are built under Administration → Hierarchy.</p>
        {hteams.length === 0 ? <p className="rounded-ctl border border-dashed border-line px-3 py-3 text-small text-fg-muted">No teams yet. Add one under Administration → Hierarchy, then come back. You can also set it on the project afterwards.</p> : (
          <select aria-label="Hierarchy team" value={teamId} onChange={(e) => onTeamId(e.target.value)} className="h-9 w-full max-w-md rounded-ctl border border-line bg-surface px-2 text-small"><option value="">No team yet</option>{hteams.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.member_count} people)</option>)}</select>
        )}
        {chosen && <ol className="mt-2 space-y-1 text-small">{chosen.levels.map((l, i) => <li key={l.id} className="flex gap-2"><span className="w-5 shrink-0 text-fg-muted">{i + 1}</span><span className="w-40 shrink-0 font-medium">{l.name}</span><span className="text-fg-muted">{l.members.map((m) => m.full_name).join(", ") || "nobody yet"}</span></li>)}</ol>}
      </div>
      <div>
        <h3 className="mb-1 text-small font-semibold">Other team members</h3>
        <p className="mb-2 text-caption text-fg-muted">The owner is on the team already. Everyone you tick gets access to the project.</p>
        {people === null ? <p className="text-small text-fg-muted">Loading people…</p> : eligible.length === 0 ? <p className="text-small text-fg-muted">No other people to add yet.</p> : (
          <ul className="flex flex-wrap gap-2" aria-label="Team members">
            {eligible.map((p) => { const on = team.includes(p.id); return (
              <li key={p.id}><button type="button" aria-pressed={on} onClick={() => toggle(p.id)} className={cn("inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-small transition-colors focus-visible:outline-none focus-visible:shadow-glow", on ? "border-brand bg-brand-soft text-brand-fg" : "border-line bg-surface hover:bg-surface-2")}>
                {on && <Check className="size-3.5" aria-hidden="true" />}<span className="font-medium">{p.full_name}</span>{p.designation && <span className="text-caption text-fg-muted">{p.designation}</span>}
              </button></li>); })}
          </ul>
        )}
      </div>

      <div>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-small font-semibold">Escalation matrix</h3>
          {h && (esc ? <Button type="button" variant="ghost" size="sm" onClick={() => onEsc(null)}><Sparkles className="size-4" aria-hidden="true" />Back to automatic</Button> : <Button type="button" variant="secondary" size="sm" onClick={() => onEsc({ ...auto })}>Customise</Button>)}
        </div>
        <p className="mb-2 text-caption text-fg-muted">{esc ? "Your matrix. Add or remove people on each step." : "Picked automatically from the owner and team by level. You can fine-tune it by drag and drop on the project's Hierarchy tab afterwards."}</p>
        {note && <p className="text-caption text-fg-muted">{note}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          {(h?.escalation_levels ?? []).map((s) => {
            const ids = shown[s.id] ?? [];
            const addable = everyone.filter((id) => !ids.includes(id));
            return (
              <div key={s.id} className="rounded-card border border-line bg-surface-2/50 p-3">
                <div className="text-small font-semibold">{s.name}</div>
                {s.response_hours ? <div className="mb-2 text-caption text-fg-muted">respond within {s.response_hours}h</div> : <div className="mb-2" />}
                <ul className="space-y-1">
                  {ids.map((id) => <li key={id} className="flex items-center gap-1 rounded-ctl border border-line bg-surface px-2 py-1 text-caption"><span className="min-w-0 flex-1 truncate">{byId.get(id)?.full_name ?? "…"}</span>{esc && <button type="button" aria-label={`Remove ${byId.get(id)?.full_name ?? "person"} from ${s.name}`} onClick={() => onEsc({ ...esc, [s.id]: ids.filter((x) => x !== id) })} className="rounded p-0.5 text-danger hover:bg-danger-soft"><X className="size-3" /></button>}</li>)}
                  {ids.length === 0 && <li className="text-caption text-fg-muted">Nobody yet</li>}
                </ul>
                {esc && addable.length > 0 && (
                  <select aria-label={`Add a person to ${s.name}`} value="" onChange={(e) => e.target.value && onEsc({ ...esc, [s.id]: [...ids, e.target.value] })} className="mt-2 h-8 w-full rounded-ctl border border-line bg-surface px-1.5 text-caption text-fg">
                    <option value="">Add a person…</option>{addable.map((id) => <option key={id} value={id}>{byId.get(id)?.full_name}</option>)}
                  </select>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
