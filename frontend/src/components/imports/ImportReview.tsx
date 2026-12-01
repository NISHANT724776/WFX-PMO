"use client";

import { Check } from "lucide-react";
import { useEffect } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { cn } from "@/lib/cn";

export type Hit = { code: string; name: string; score?: number } | null;
export type ReviewItem = { key: string; code: string; name: string; uses: number | null; match: Hit; suggest: Hit; account_type?: string; designation?: string | null };
export type Review = { customers: ReviewItem[]; products: ReviewItem[]; locations: ReviewItem[]; departments: ReviewItem[]; people: ReviewItem[] };
export type Decision = { action: "map" | "new" | "skip"; target?: string; name?: string; email?: string };
export type Decisions = Record<string, Decision>;

const GROUPS = [["customers", "Customer"], ["products", "Products"], ["locations", "Locations"], ["departments", "Departments"], ["people", "People"]] as const;

/** What the upload will do with each item, as a starting point: an exact match is used, a likely match is offered (and used until you change it), the rest is new. */
export function initialDecisions(r: Review): Decisions {
  const d: Decisions = {};
  GROUPS.forEach(([k]) => r[k].forEach((i) => { d[i.key] = i.match ? { action: "map", target: i.match.code } : i.suggest ? { action: "map", target: i.suggest.code } : { action: "new" }; }));
  return d;
}

/**
 * Review before the import: one list of everything the file brings in, each with what happens to it. Use the record you already have, create it new (you can rename it,
 * and give a person their real e-mail), or leave it out. Nothing is created until you press Create.
 */
export default function ImportReview({ review, decisions, setDecisions, drafts, setDrafts }: { review: Review; decisions: Decisions; setDecisions: (d: Decisions) => void; drafts: boolean; setDrafts: (b: boolean) => void }) {
  useEffect(() => { if (Object.keys(decisions).length === 0) setDecisions(initialDecisions(review)); }, [review, decisions, setDecisions]);
  const set = (key: string, d: Decision) => setDecisions({ ...decisions, [key]: d });
  const all = GROUPS.flatMap(([k]) => review[k]);
  const counts = all.reduce((n, i) => { const a = decisions[i.key]?.action; n[a ?? "new"] = (n[a ?? "new"] ?? 0) + 1; return n; }, {} as Record<string, number>);
  const acceptSuggestions = () => { const d = { ...decisions }; all.forEach((i) => { if (i.suggest && !i.match) d[i.key] = { action: "map", target: i.suggest.code }; }); setDecisions(d); };
  const allNew = () => { const d = { ...decisions }; all.forEach((i) => { if (!i.match) d[i.key] = { action: "new" }; }); setDecisions(d); };

  return (
    <section aria-label="Review before import" className="rounded-card border-[1.5px] border-card-edge bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl"><h3 className="text-h3 font-semibold">Review before the import</h3>
          <p className="mt-1 text-small text-fg-muted">This is everything the file brings in. For each item choose to <b>use a record you already have</b>, <b>create it new</b>, or <b>leave it out</b>. A green tick is an exact match; amber is a likely match to check. Nothing is created until you press Create.</p></div>
        <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={acceptSuggestions}><Check className="size-4" aria-hidden="true" />Use the suggestions</Button><Button size="sm" variant="secondary" onClick={allNew}>Create the rest as new</Button></div>
      </div>
      <p className="mt-2 text-small" role="status"><Badge tone="success">{counts.map ?? 0} use existing</Badge> <Badge tone="info">{counts.new ?? 0} new</Badge> <Badge tone="neutral">{counts.skip ?? 0} left out</Badge></p>
      <div className="mt-3 space-y-4">
        {GROUPS.map(([k, label]) => review[k].length > 0 && (
          <div key={k} className="overflow-x-auto">
            <h4 className="mb-1 text-body font-semibold">{label} <span className="text-caption font-normal text-fg-muted">({review[k].length})</span></h4>
            <table className="w-full min-w-[44rem] text-left text-body">
              <thead><tr className="bg-surface-2 text-caption uppercase tracking-wide text-fg-muted"><th className="px-3 py-2 font-semibold">In the file</th><th className="px-3 py-2 font-semibold">Used by</th><th className="px-3 py-2 font-semibold">What happens</th><th className="px-3 py-2 font-semibold">Details</th></tr></thead>
              <tbody>
                {review[k].map((i) => {
                  const d = decisions[i.key] ?? { action: "new" as const };
                  const target = i.match ?? i.suggest;
                  return (
                    <tr key={i.key} className="border-t border-line align-top">
                      <td className="px-3 py-2"><b>{i.name}</b>{k !== "people" && i.code !== i.name ? <span className="ml-1 text-caption text-fg-muted">{i.code}</span> : null}{k === "people" && <span className="block text-caption text-fg-muted">{i.account_type === "customer" ? "client" : "WFX"}{i.designation ? ` · ${i.designation}` : ""}</span>}</td>
                      <td className="px-3 py-2 tabular text-fg-muted">{i.uses === null ? "–" : `${i.uses} task${i.uses === 1 ? "" : "s"}`}</td>
                      <td className="px-3 py-2">
                        <select aria-label={`What happens to ${i.name}`} value={d.action} onChange={(e) => { const a = e.target.value as Decision["action"]; set(i.key, a === "map" ? { action: "map", target: target?.code } : { action: a }); }} className="h-9 w-full rounded-ctl border border-line-strong bg-surface px-2 text-small">
                          {target && <option value="map">Use {target.name}{i.match ? " (exact match)" : " (likely match)"}</option>}
                          <option value="new">Create new</option>
                          <option value="skip">Leave out</option>
                        </select>
                        {target && d.action === "map" && <span className={cn("mt-1 inline-block rounded-full px-2 py-0.5 text-caption", i.match ? "bg-success-soft text-success" : "bg-warning-soft text-warning")}>{i.match ? "Exact match" : `Likely match${target.score ? ` (${Math.round(target.score * 100)}%)` : ""}: please check`}</span>}
                      </td>
                      <td className="px-3 py-2">
                        {d.action === "new" && k !== "people" && <Input aria-label={`Name for ${i.name}`} value={d.name ?? i.name} onChange={(e) => set(i.key, { ...d, name: e.target.value })} />}
                        {d.action === "new" && k === "people" && (<div className="space-y-1"><Input aria-label={`E-mail for ${i.name}`} type="email" placeholder="real e-mail address" value={d.email ?? ""} onChange={(e) => set(i.key, { ...d, email: e.target.value })} />
                          <span className="block text-caption text-fg-muted">{d.email ? "A real user with a first password." : "No e-mail yet: saved as a draft person you can approve later."}</span></div>)}
                        {d.action === "skip" && <span className="text-small text-fg-muted">Not created. Tasks that used it are left without it.</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <label className="mt-4 flex items-center gap-2 text-small"><input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} />Save what is new as drafts instead (approve it later under Masters, Drafts)</label>
    </section>
  );
}
