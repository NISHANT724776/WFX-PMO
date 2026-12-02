"use client";

import { Check } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

type Row = { id: string; code: string; name: string };
type Person = { id: string; name: string; email: string; account_type: string; designation: string | null; needs_email: boolean };
type Drafts = { customers: Row[]; products: Row[]; locations: Row[]; departments: Row[]; people: Person[]; total: number };
const SECTIONS = [["customers", "Customers"], ["products", "Products"], ["locations", "Locations"], ["departments", "Departments"]] as const;

/** What an Excel upload created is a draft until someone approves it. People need a real e-mail first, because the tracker only had their names. */
export default function DraftsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const [d, setD] = useState<Drafts | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => { try { setErr(null); setD(await api<Drafts>("/drafts")); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the drafts"); } }, []);
  useEffect(() => { void load(); }, [load]);
  const edit = can("master:write");

  async function approve(kind: string, id: string, body?: object) {
    setBusy(id);
    try { await api(`/drafts/${kind}/${id}/approve`, { method: "POST", body: body ?? {} }); toast.success("Approved"); await load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not approve"); } finally { setBusy(null); }
  }
  async function approveAll(kind: string) {
    setBusy(kind);
    try { const r = await api<{ approved: number }>(`/drafts/${kind}/approve-all`, { method: "POST", body: {} }); toast.success(`${r.approved} approved`); await load(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not approve"); } finally { setBusy(null); }
  }

  return (
    <PageContainer title="Drafts to review" description="Customers, products, locations, departments and people that an Excel upload created. They are drafts: people cannot sign in or be notified until you approve them." breadcrumbs={[{ label: "Masters", href: "/masters" }, { label: "Drafts" }]}>
      {err ? <ErrorState description={err} onRetry={() => void load()} /> : !d ? <Skeleton className="h-64 w-full" /> : d.total === 0 ? <EmptyState title="Nothing to review" description="Drafts appear here after you upload a tracker workbook that brings in new customers, products, locations, departments or people." /> : (
        <div className="space-y-5">
          {SECTIONS.map(([k, label]) => d[k].length > 0 && (
            <section key={k} aria-label={label} className="rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card">
              <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-h3 font-semibold">{label} <Badge tone="warning">{d[k].length} draft{d[k].length === 1 ? "" : "s"}</Badge></h2>
                {edit && <Button size="sm" variant="secondary" loading={busy === k} onClick={() => void approveAll(k)}><Check className="size-4" aria-hidden="true" />Approve all</Button>}</div>
              <ul className="divide-y divide-line">
                {d[k].map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0"><b className="text-body">{r.name}</b> <span className="text-caption text-fg-muted">{r.code}</span></span>
                    {edit && <Button size="sm" loading={busy === r.id} onClick={() => void approve(k, r.id)}>Approve</Button>}</li>
                ))}
              </ul>
            </section>
          ))}
          {d.people.length > 0 && (
            <section aria-label="People" className="rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card">
              <h2 className="mb-1 text-h3 font-semibold">People <Badge tone="warning">{d.people.length} draft{d.people.length === 1 ? "" : "s"}</Badge></h2>
              <p className="mb-2 text-small text-fg-muted">The tracker only had their names. Enter each person&apos;s real e-mail address to approve them; they then sign in with Forgot password. Their tasks are already linked to them.</p>
              <ul className="divide-y divide-line">
                {d.people.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <span className="min-w-0"><b className="text-body">{p.name}</b> <span className="text-caption text-fg-muted">{p.account_type === "customer" ? "client" : "WFX"}{p.designation ? ` · ${p.designation}` : ""}</span></span>
                    {edit && <span className="flex items-center gap-2"><div className="w-64"><Input aria-label={`E-mail for ${p.name}`} type="email" placeholder="real e-mail address" value={emails[p.id] ?? (p.needs_email ? "" : p.email)} onChange={(e) => setEmails({ ...emails, [p.id]: e.target.value })} /></div>
                      <Button size="sm" loading={busy === p.id} onClick={() => void approve("people", p.id, { email: emails[p.id] ?? (p.needs_email ? "" : p.email) })}>Approve</Button></span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </PageContainer>
  );
}
