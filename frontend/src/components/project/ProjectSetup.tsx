"use client";

import { Check, CheckCircle2, Circle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Combobox, Input, MultiCombobox, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlays";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

type M = { id: string; code: string; name: string };
type Hit = (M & { score: number }) | null;
type Person = { suggest: Hit; id: string; name: string; email: string; account_type: string; designation: string | null; needs_email: boolean; tasks: number };
type Setup = {
  project: { id: string; code: string; name: string };
  masters: { customers: (M & { suggest: Hit })[]; products: (M & { suggest: Hit })[]; locations: (M & { suggest: Hit })[]; departments: (M & { suggest: Hit })[] };
  people: Person[];
  owner: { id: string; name: string } | null; team: { id: string; name: string } | null;
  customer: { id: string; name: string; email: string | null; email_missing: boolean } | null;
  tasks: { open: number; unassigned: number; groups: { phase_id: string | null; name: string; open: number; unassigned: number }[] };
};
const KINDS = [["customers", "Customer", "customer"], ["products", "Products", "product"], ["locations", "Locations", "location"], ["departments", "Departments", "department"]] as const;

function Step({ n, title, hint, done, children }: { n: number; title: string; hint: string; done: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={cn("rounded-card border-[1.5px] border-l-[6px] bg-surface p-5 shadow-card", done ? "border-card-edge border-l-success" : "border-card-edge border-l-warning")}>
      <div className="mb-3 flex items-start gap-3">
        <span className={cn("grid size-8 shrink-0 place-items-center rounded-full text-small font-semibold", done ? "bg-success-soft text-success" : "bg-brand text-brand-on")} aria-hidden="true">{done ? <Check className="size-4" /> : n}</span>
        <div className="min-w-0 flex-1"><h3 className="text-h3 font-semibold text-fg">{title}</h3><p className="text-small text-fg-muted">{hint}</p></div>
        <Badge tone={done ? "success" : "warning"}>{done ? "Done" : "To do"}</Badge>
      </div>
      {children}
    </section>
  );
}

/**
 * Setup and approval for one project, in order: approve or map the masters an upload created, approve or map its people, choose the owner and team,
 * put people on tasks (by milestone, with Responsible and Notification users), and give the customer a real e-mail. Each step turns green when it is finished.
 */
export default function ProjectSetup({ projectId, onChanged }: { projectId: string; onChanged?: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const edit = can("projects:write"), editMasters = can("master:write");
  const [s, setS] = useState<Setup | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [opts, setOpts] = useState<Record<string, M[]>>({});
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [team, setTeam] = useState<{ id: string; full_name: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [owner, setOwner] = useState(""), [teamId, setTeamId] = useState(""), [cmail, setCmail] = useState("");
  const [resp, setResp] = useState<Record<string, string>>({}), [note, setNote] = useState<Record<string, string[]>>({});
  const [confirm, setConfirm] = useState<{ kind: string; id: string; name: string; target: M } | null>(null);

  const load = useCallback(async () => {
    try {
      setErr(null);
      const d = await api<Setup>(`/projects/${projectId}/setup`);
      setS(d); setOwner(d.owner?.id ?? ""); setTeamId(d.team?.id ?? ""); setCmail(d.customer && !d.customer.email_missing ? d.customer.email ?? "" : "");
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the setup"); }
  }, [projectId]);
  useEffect(() => {
    void load();
    (["customers", "products", "locations", "departments", "people"] as const).forEach((k) => api<{ items: M[] }>(`/drafts/options/${k}`).then((r) => setOpts((o) => ({ ...o, [k]: r.items }))).catch(() => {}));
    api<{ items: { id: string; name: string }[] }>("/hierarchy/teams").then((r) => setTeams(r.items)).catch(() => {});
    api<{ items: { id: string; full_name: string }[] }>(`/projects/${projectId}/team`).then((r) => setTeam(r.items)).catch(() => {});
  }, [load, projectId]);

  async function run<T>(key: string, fn: () => Promise<T>, ok: string, after = true) {
    setBusy(key);
    try { await fn(); toast.success(ok); if (after) { await load(); onChanged?.(); } }
    catch (e) { toast.error(e instanceof Error ? e.message : "That did not work"); } finally { setBusy(null); }
  }
  const approve = (kind: string, id: string, body?: object) => run(id, () => api(`/drafts/${kind}/${id}/approve`, { method: "POST", body: body ?? {} }), "Approved");
  const map = (kind: string, id: string, target: string) => run(id, () => api(`/drafts/${kind}/${id}/map`, { method: "POST", body: { target_id: target } }), "Mapped. Everything that used the draft now uses the existing record.");

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!s) return <div className="space-y-3"><Skeleton className="h-32 w-full" /><Skeleton className="h-48 w-full" /></div>;

  const mastersLeft = KINDS.reduce((n, [k]) => n + s.masters[k].length, 0);
  const steps = [mastersLeft === 0, s.people.length === 0, !!s.owner && !s.people.some((p) => p.id === s.owner!.id) && !!s.team, s.tasks.unassigned === 0, !!s.customer && !s.customer.email_missing];
  const doneCount = steps.filter(Boolean).length;
  const everyone = [...(opts.people ?? [])];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div><h2 className="text-h2 font-semibold text-fg">Setup and approval</h2><p className="text-small text-fg-muted">{s.project.code} · what the upload left for you to decide, step by step. Nothing here changes the plan.</p></div>
        <span className="text-small font-medium text-fg-muted" role="status">{doneCount} of {steps.length} steps done</span>
      </div>

      <Step n={1} done={steps[0]} title="Approve the masters" hint="The customer, products, locations and departments this project uses that the upload created as drafts. Approve each as it is, or map it onto a record you already have.">
        {mastersLeft === 0 ? <p className="flex items-center gap-2 text-small text-fg-muted"><CheckCircle2 className="size-4 text-success" aria-hidden="true" />Every master this project uses is approved.</p> : (
          <div className="space-y-4">
            {KINDS.map(([k, label, one]) => s.masters[k].length > 0 && (
              <div key={k}>
                <div className="mb-1 flex items-center justify-between gap-2"><b className="text-body">{label} <Badge tone="warning">{s.masters[k].length}</Badge></b>
                  {editMasters && s.masters[k].length > 1 && <Button size="sm" variant="secondary" loading={busy === `all-${k}`} onClick={() => void run(`all-${k}`, () => Promise.all(s.masters[k].map((r) => api(`/drafts/${k}/${r.id}/approve`, { method: "POST", body: {} }))), `${label} approved`)}>Approve all</Button>}</div>
                <ul className="divide-y divide-line rounded-ctl border border-line">
                  {s.masters[k].map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0"><b className="text-body">{r.name}</b> <span className="text-caption text-fg-muted">{r.code}</span>
                        {r.suggest && <span className="block text-caption text-fg-muted">Looks like <b className="text-fg">{r.suggest.name}</b> ({r.suggest.code}), which you already have.</span>}</span>
                      {editMasters && <span className="flex flex-wrap items-center gap-2">
                        {r.suggest && <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: k, id: r.id, name: r.name, target: r.suggest! })}>Use {r.suggest.name.length > 18 ? "it" : r.suggest.name}</Button>}
                        <div className="w-56"><Combobox value="" placeholder={`Map to an existing ${one}…`} searchPlaceholder={`Search ${label.toLowerCase()}`} options={(opts[k] ?? []).map((o) => ({ value: o.id, label: `${o.name} (${o.code})` }))} onValueChange={(v) => { const t = (opts[k] ?? []).find((o) => o.id === v); if (t) setConfirm({ kind: k, id: r.id, name: r.name, target: t }); }} /></div>
                        <Button size="sm" loading={busy === r.id} onClick={() => void approve(k, r.id)}>Approve</Button></span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Step>

      <Step n={2} done={steps[1]} title="Approve the people" hint="The tracker only had names. Enter a person's real e-mail to approve them, or map the name onto a user you already have. Their tasks move with them.">
        {s.people.length === 0 ? <p className="flex items-center gap-2 text-small text-fg-muted"><CheckCircle2 className="size-4 text-success" aria-hidden="true" />Everyone on this project is approved.</p> : (
          <ul className="divide-y divide-line rounded-ctl border border-line">
            {s.people.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0"><b className="text-body">{p.name}</b> <span className="text-caption text-fg-muted">{p.account_type === "customer" ? "client" : "WFX"}{p.designation ? ` · ${p.designation}` : ""} · {p.tasks} task{p.tasks === 1 ? "" : "s"}</span>
                  {p.suggest && <span className="block text-caption text-fg-muted">Looks like <b className="text-fg">{p.suggest.name}</b> ({p.suggest.code}), who is already a user.</span>}</span>
                {editMasters && <span className="flex flex-wrap items-center gap-2">
                  {p.suggest && <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "people", id: p.id, name: p.name, target: p.suggest! })}>Use {p.suggest.name.split(" ")[0]}</Button>}
                  <div className="w-52"><Combobox value="" placeholder="Map to an existing user…" searchPlaceholder="Search users" options={everyone.map((o) => ({ value: o.id, label: `${o.name} (${o.code})` }))} onValueChange={(v) => { const t = everyone.find((o) => o.id === v); if (t) setConfirm({ kind: "people", id: p.id, name: p.name, target: t }); }} /></div>
                  <div className="w-52"><Input aria-label={`E-mail for ${p.name}`} type="email" placeholder="or a real e-mail" value={emails[p.id] ?? (p.needs_email ? "" : p.email)} onChange={(e) => setEmails({ ...emails, [p.id]: e.target.value })} /></div>
                  <Button size="sm" loading={busy === p.id} onClick={() => void approve("people", p.id, { email: emails[p.id] ?? (p.needs_email ? "" : p.email) })}>Approve</Button></span>}
              </li>
            ))}
          </ul>
        )}
      </Step>

      <Step n={3} done={steps[2]} title="Project owner and team" hint="Delay notices and date approvals go to the owner. The team gives people access and says who is above whom when work runs late.">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-small font-medium">Project owner{s.owner && s.people.some((p) => p.id === s.owner!.id) && <span className="ml-1 font-normal text-warning">(now {s.owner.name}, not approved yet: approve them in step 2 or choose someone else)</span>}
            <div className="mt-1 flex gap-2"><div className="min-w-0 flex-1"><Combobox value={owner} disabled={!edit} onValueChange={setOwner} placeholder="Choose the owner" searchPlaceholder="Search people" options={everyone.map((o) => ({ value: o.id, label: o.name }))} /></div>
              <Button size="sm" disabled={!edit || !owner || owner === s.owner?.id} loading={busy === "owner"} onClick={() => void run("owner", () => api(`/projects/${projectId}`, { method: "PATCH", body: { owner_user_id: owner } }), "Owner saved")}>Save</Button></div></label>
          <label className="text-small font-medium">Hierarchy team
            <div className="mt-1 flex gap-2"><div className="min-w-0 flex-1"><Select aria-label="Hierarchy team" disabled={!edit} value={teamId || "__none"} onValueChange={(v) => setTeamId(v === "__none" ? "" : v)} placeholder="Choose a team" options={[{ value: "__none", label: "No team yet" }, ...teams.map((t) => ({ value: t.id, label: t.name }))]} /></div>
              <Button size="sm" disabled={!edit || !teamId || teamId === s.team?.id} loading={busy === "team"} onClick={() => void run("team", () => api(`/projects/${projectId}/hierarchy/team`, { method: "PUT", body: { team_id: teamId } }), "Team saved")}>Save</Button></div></label>
        </div>
      </Step>

      <Step n={4} done={steps[3]} title="Put people on tasks" hint={`${s.tasks.unassigned} of ${s.tasks.open} open tasks have nobody responsible. Pick a Responsible person and the Notification users for a milestone, then apply. Each person gets one notice, not one per task.`}>
        {s.tasks.groups.length === 0 ? <p className="text-small text-fg-muted">There are no open tasks.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-left text-body">
              <thead><tr className="bg-surface-2 text-caption uppercase tracking-wide text-fg-muted"><th className="px-3 py-2 font-semibold">Milestone</th><th className="px-3 py-2 font-semibold">Open</th><th className="px-3 py-2 font-semibold">Nobody responsible</th><th className="px-3 py-2 font-semibold">Responsible</th><th className="px-3 py-2 font-semibold">Notification users</th><th className="px-3 py-2"><span className="sr-only">Apply</span></th></tr></thead>
              <tbody>
                {s.tasks.groups.map((g) => {
                  const key = g.phase_id ?? "none";
                  return (
                    <tr key={key} className="border-t border-line align-top">
                      <td className="px-3 py-2 font-medium">{g.name}</td><td className="px-3 py-2 tabular">{g.open}</td>
                      <td className="px-3 py-2">{g.unassigned ? <Badge tone="warning">{g.unassigned}</Badge> : <Badge tone="success">0</Badge>}</td>
                      <td className="w-56 px-3 py-2"><Combobox value={resp[key] ?? ""} disabled={!edit} onValueChange={(v) => setResp({ ...resp, [key]: v })} placeholder="Responsible" searchPlaceholder="Search the team" options={team.map((t) => ({ value: t.id, label: t.full_name }))} /></td>
                      <td className="w-64 px-3 py-2"><MultiCombobox showChips disabled={!edit} values={note[key] ?? []} onValuesChange={(v) => setNote({ ...note, [key]: v })} placeholder="Notification users" searchPlaceholder="Search the team" options={team.map((t) => ({ value: t.id, label: t.full_name }))} /></td>
                      <td className="px-3 py-2"><Button size="sm" disabled={!edit || (!resp[key] && !(note[key] ?? []).length)} loading={busy === `g-${key}`} onClick={() => void run(`g-${key}`, () => api(`/projects/${projectId}/setup/assign`, { method: "POST", body: { phase_id: g.phase_id, responsible_user_id: resp[key] || null, notification_user_ids: note[key] ?? [] } }), "People put on the tasks")}>Apply</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {team.length === 0 && <p className="mt-2 text-small text-warning">Nobody is on the project team yet, so nobody can be chosen. Do step 2 and 3 first.</p>}
          </div>
        )}
      </Step>

      <Step n={5} done={steps[4]} title="Customer contact e-mail" hint="Customer notices are sent to this address.">
        <div className="flex max-w-xl gap-2"><div className="min-w-0 flex-1"><Input aria-label="Customer contact e-mail" type="email" disabled={!editMasters} placeholder="contact@customer.com" value={cmail} onChange={(e) => setCmail(e.target.value)} /></div>
          <Button disabled={!editMasters || !cmail} loading={busy === "cmail"} onClick={() => void run("cmail", () => api(`/projects/${projectId}/setup/customer-email`, { method: "POST", body: { email: cmail } }), "E-mail saved")}>Save</Button></div>
        {s.customer && <p className="mt-1 text-caption text-fg-muted">{s.customer.name}{s.customer.email_missing ? " has no real contact e-mail yet." : ""}</p>}
      </Step>

      {confirm && (
        <ConfirmDialog open onOpenChange={(o) => { if (!o) setConfirm(null); }} title={`Map “${confirm.name}” onto “${confirm.target.name}”?`} confirmLabel="Map it"
          description="Everything that uses the draft will use the existing record instead, and the draft is removed. This cannot be undone." onConfirm={() => { const c = confirm; setConfirm(null); void map(c.kind, c.id, c.target.id); }} />
      )}
      {steps.every(Boolean) && <p className="flex items-center gap-2 rounded-card border border-success bg-success-soft p-3 text-small text-success" role="status"><Circle className="size-3 fill-current" aria-hidden="true" />All five steps are done. People will hear about their work.</p>}
    </div>
  );
}
