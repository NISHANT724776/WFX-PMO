"use client";

import { m } from "motion/react";
import { AlertTriangle, Mail, Pencil, Phone, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar, Badge } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/overlays";
import MasterExportButton from "@/components/imports/MasterExportButton";
import MasterImportButton from "@/components/imports/MasterImportButton";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/navigation";
import { useToast } from "@/components/ui/toast";
import { CountUp } from "@/components/ui";
import { api, ApiError, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { spring } from "@/lib/motion";
import type { Blocking, Country, Customer } from "@/lib/masters";
import CustomerForm from "./CustomerForm";
import MappingPanel from "./MappingPanel";

type Person = { id: string; full_name: string; email: string; status: string; is_customer_admin: boolean; designation: string | null };
type Proj = { id: string; code: string; name: string; status: string };

function Count({ n }: { n: number }) {
  return <span className="tabular rounded-full bg-surface-2 px-1.5 py-0.5 text-caption font-medium text-fg-muted"><CountUp value={n} ms={500} /></span>;
}

/** Master management: customers on the left, the selected customer (with its products, locations and users) on the right. */
export default function MastersScreen() {
  const { can, me } = useAuth();
  const toast = useToast();
  const isCustomerUser = me?.account_type === "customer";
  const canView = isCustomerUser || can("masters.view");
  const canCreate = can("masters.create");
  const canEdit = can("masters.edit");

  const [list, setList] = useState<Customer[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [qDeb, setQDeb] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [cur, setCur] = useState<Customer | null>(null);
  const [tab, setTab] = useState("overview");
  const [countries, setCountries] = useState<Country[]>([]);
  const [form, setForm] = useState<"new" | "edit" | null>(null);
  const [toggle, setToggle] = useState(false);
  const [blocked, setBlocked] = useState<Blocking[] | null>(null);
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => { const t = setTimeout(() => { setQDeb(q); setPage(1); }, 250); return () => clearTimeout(t); }, [q]);
  const load = useCallback(async (reset = true) => {
    try {
      setErr(null);
      const r = await api<Page<Customer>>(`/customers${qs({ q: qDeb || undefined, status: status === "ALL" ? undefined : status, page, size: 30, sort: "name" })}`);
      setTotal(r.total);
      setList((old) => (page > 1 && !reset ? [...(old ?? []), ...r.items] : r.items));
      setSel((s) => s ?? r.items[0]?.id ?? null);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load customers"); }
  }, [qDeb, status, page]);
  useEffect(() => { void load(page === 1); }, [load, page]);
  useEffect(() => { if (canView) api<{ items: Country[] }>("/countries").then((r) => setCountries(r.items)).catch(() => {}); }, [canView]);

  const loadOne = useCallback(async (id: string) => {
    try { setCur(await api<Customer>(`/customers/${id}`)); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load"); }
  }, []);
  useEffect(() => { if (sel) { setCur(null); void loadOne(sel); } }, [sel, loadOne]);

  const refresh = useCallback(async () => { if (page === 1) await load(true); else setPage(1); if (sel) await loadOne(sel); }, [load, loadOne, page, sel]);

  async function setActive(active: boolean) {
    if (!cur) return;
    try { setCur(await api<Customer>(`/customers/${cur.id}`, { method: "PATCH", body: { version: cur.version, status: active ? "ACTIVE" : "INACTIVE" } })); toast.success(active ? "Customer activated" : "Customer deactivated"); await load(true); }
    catch (e) {
      if (e instanceof ApiError && (e.detail as { code?: string })?.code === "in_use") setBlocked((e.detail as { blocking_projects: Blocking[] }).blocking_projects);
      else toast.error(e instanceof Error ? e.message : "Could not change the status");
    }
  }

  if (!canView) return <PermissionDenied description="Master data needs the Master data: View permission. Ask an Admin." />;
  const pickCustomer = (id: string) => { setSel(id); setTab("overview"); detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  return (
    <PageContainer title="Master management" description="Customers, and the products and locations each one works with."
      breadcrumbs={[{ label: "Masters" }, { label: "Customers" }]}
      actions={<><MasterExportButton entity="customers" /><MasterImportButton />{canCreate && <Button onClick={() => setForm("new")}><Plus className="size-4" aria-hidden="true" />New customer</Button>}</>}>
      <div className="grid gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
        {/* ------------------------------------------------------------ left: customers */}
        <aside aria-label="Customers" className="min-w-0 space-y-2">
          {!isCustomerUser && <>
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" /><Input aria-label="Search customers" className="pl-9" placeholder="Search customers" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <Select aria-label="Status" value={status} onValueChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: "ACTIVE", label: "Active" }, { value: "INACTIVE", label: "Inactive" }, { value: "ALL", label: "All" }]} />
          </>}
          {err && !list ? <ErrorState description={err} onRetry={() => void load(true)} /> : !list ? (
            <div className="space-y-2" role="status" aria-label="Loading customers">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
          ) : list.length === 0 ? <EmptyState title="No customers" description={canCreate ? "Create the first customer." : "Nothing matches your filters."} actionLabel={canCreate ? "New customer" : undefined} onAction={() => setForm("new")} /> : (
            <>
              <ul role="listbox" aria-label="Customer list" className="max-h-[68vh] space-y-1 overflow-y-auto pr-1">
                {list.map((c, i) => (
                  <m.li key={c.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring.gentle, delay: Math.min(i, 10) * 0.02 }}>
                    <button type="button" role="option" aria-selected={c.id === sel} onClick={() => pickCustomer(c.id)} className={cn("flex w-full items-center gap-3 rounded-ctl border px-2.5 py-2 text-left transition-colors duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:shadow-glow", c.id === sel ? "border-brand bg-brand-soft" : "border-transparent hover:bg-surface-2")}>
                      <Avatar name={c.name} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5"><span className="truncate text-small font-medium">{c.name}</span>{c.status === "INACTIVE" && <Badge>inactive</Badge>}{c.email_missing && <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-label="Contact e-mail missing" />}</span>
                        <span className="flex items-center gap-2 text-caption text-fg-muted"><span>{c.code}</span>{c.customer_type && <span className="truncate" title="Customer type">{c.customer_type}</span>}<span title="Products">{c.product_count} prod</span><span title="Locations">{c.location_count} loc</span></span>
                      </span>
                    </button>
                  </m.li>
                ))}
              </ul>
              {list.length < total && <Button variant="ghost" size="sm" className="w-full" onClick={() => setPage((p) => p + 1)}>Load more ({total - list.length} left)</Button>}
            </>
          )}
        </aside>

        {/* ------------------------------------------------------------ right: the selected customer */}
        <section ref={detailRef} aria-label="Customer details" className="min-w-0 scroll-mt-20">
          {!sel && list && <EmptyState title="Choose a customer" description="Pick one on the left to see its products, locations and users." />}
          {sel && !cur && <div className="space-y-3" role="status" aria-label="Loading customer"><Skeleton className="h-16 w-96 max-w-full" /><Skeleton className="h-64 w-full" /></div>}
          {cur && form === "edit" && <CustomerForm inline open customer={cur} countries={countries} onOpenChange={(o) => !o && setForm(null)}
            onSaved={async (c) => { toast.success("Customer saved"); setSel(c.id); await load(true); setCur(c); }}
            onConflict={() => { toast.warning("Someone else changed this customer. The latest version is shown."); void refresh(); }} />}
          {cur && form !== "edit" && (
            <div className="space-y-4">
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={cur.name} size="lg" />
                  <div className="min-w-0">
                    <h2 className="truncate text-h2 font-semibold">{cur.name} {cur.status === "INACTIVE" && <Badge>inactive</Badge>}</h2>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-small text-fg-muted">
                      <span className="font-medium text-fg">{cur.code}</span>
                      {cur.customer_type && <Badge tone="brand">{cur.customer_type}</Badge>}
                      {cur.country && <span>{cur.countries?.length ? cur.countries.map((x) => `${x.flag} ${x.name}`).join(" · ") : `${cur.flag} ${cur.country}`}</span>}
                      {cur.contact_email && (cur.email_missing ? <span className="inline-flex items-center gap-1 text-warning"><AlertTriangle className="size-3.5" aria-hidden="true" />E-mail missing</span> : <a href={`mailto:${cur.contact_email}`} className="inline-flex items-center gap-1 text-brand-fg hover:underline"><Mail className="size-3.5" aria-hidden="true" />{cur.contact_email}</a>)}
                    </p>
                  </div>
                </div>
                {canEdit && !isCustomerUser && (
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setForm("edit")}><Pencil className="size-4" aria-hidden="true" />Edit</Button>
                    {cur.status === "ACTIVE" ? <Button variant="ghost" size="sm" className="text-danger" onClick={() => setToggle(true)}>Deactivate</Button> : <Button variant="secondary" size="sm" onClick={() => void setActive(true)}>Activate</Button>}
                  </div>
                )}
              </header>
              {cur.email_missing && canEdit && <p role="status" className="flex items-center gap-2 rounded-ctl border border-warning-line bg-warning-soft px-3 py-2 text-small text-warning"><AlertTriangle className="size-4" aria-hidden="true" />This customer has no contact e-mail. <button type="button" className="font-semibold underline" onClick={() => setForm("edit")}>Add it now</button></p>}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="Customer at a glance">
                {([["products", "Products", cur.product_count], ["locations", "Locations", cur.location_count], ...(isCustomerUser ? [] : [["users", "Users", cur.user_count], ["projects", "Projects", cur.project_count]])] as [string, string, number][]).map(([key, label, n]) => (
                  <button key={key} type="button" onClick={() => setTab(key)} className="wfx-tile px-5 py-4 text-left">
                    <span className="block text-4xl font-normal leading-tight">{n}</span>
                    <span className="mt-1 block text-small font-medium text-fg-muted">{label}</span>
                  </button>
                ))}
              </div>
              {canEdit && !isCustomerUser && cur.status === "ACTIVE" && (cur.product_count === 0 || cur.location_count === 0) && (
                <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-card border-[1.5px] border-card-edge bg-peach-soft px-5 py-4 text-body text-primary">
                  <p><b>Next step.</b> {cur.product_count === 0 ? "Choose the products this customer works with, so projects can use them." : "Add the locations this customer works from, so tasks can be placed."}</p>
                  <Button size="sm" onClick={() => setTab(cur.product_count === 0 ? "products" : "locations")}>{cur.product_count === 0 ? "Add products" : "Add locations"}</Button>
                </div>
              )}
              <Tabs value={tab} onValueChange={setTab}>
                <div className="overflow-x-auto"><TabsList aria-label="Customer sections">
                  <TabsTrigger value="overview">Overview</TabsTrigger>
                  <TabsTrigger value="products">Products <Count n={cur.product_count} /></TabsTrigger>
                  <TabsTrigger value="locations">Locations <Count n={cur.location_count} /></TabsTrigger>
                  {!isCustomerUser && <TabsTrigger value="users">Users <Count n={cur.user_count} /></TabsTrigger>}
                  {!isCustomerUser && <TabsTrigger value="projects">Projects <Count n={cur.project_count} /></TabsTrigger>}
                </TabsList></div>
                <TabsContent value="overview">
                  <dl className="grid gap-x-8 gap-y-4 rounded-card border-[1.5px] border-card-edge bg-elevated p-6 text-small shadow-raised sm:grid-cols-2">
                    {([["Customer code", cur.code], ["Customer type", cur.customer_type], ["Countries", cur.countries?.length ? cur.countries.map((x) => `${x.flag} ${x.name}`).join(", ") : cur.country ? `${cur.flag ?? ""} ${cur.country}` : null], ["Primary contact", cur.contact_name], ["Contact e-mail", cur.email_missing ? null : cur.contact_email], ["More notification e-mails", cur.notification_emails?.length ? cur.notification_emails.join(", ") : null], ["Phone", cur.phone], ["Status", cur.status ? cur.status.toLowerCase() : null]] as const).map(([k, v]) => (
                      <div key={k}><dt className="text-caption text-fg-muted">{k}</dt><dd className="mt-0.5 flex items-center gap-1.5 font-medium">{k === "Phone" && v && <Phone className="size-3.5 text-fg-subtle" aria-hidden="true" />}{v || <span className="font-normal text-fg-subtle">Not set</span>}</dd></div>
                    ))}
                  </dl>
                </TabsContent>
                <TabsContent value="products"><MappingPanel customerId={cur.id} kind="products" canEdit={canEdit && !isCustomerUser && cur.status === "ACTIVE"} onChanged={() => void refresh()} /></TabsContent>
                <TabsContent value="locations"><MappingPanel customerId={cur.id} kind="locations" canEdit={canEdit && !isCustomerUser && cur.status === "ACTIVE"} onChanged={() => void refresh()} /></TabsContent>
                {!isCustomerUser && <TabsContent value="users"><UsersTab customer={cur} canCreate={can("users.create")} /></TabsContent>}
                {!isCustomerUser && <TabsContent value="projects"><ProjectsTab customerId={cur.id} /></TabsContent>}
              </Tabs>
            </div>
          )}
        </section>
      </div>

      <CustomerForm open={form === "new"} onOpenChange={(o) => !o && setForm(null)} customer={null} countries={countries}
        onSaved={async (c) => { toast.success(`Customer ${c.code} created`); setSel(c.id); await load(true); setCur(c); }}
        onConflict={() => { toast.warning("Someone else changed this customer. The latest version is shown."); void refresh(); }} />
      <ConfirmDialog open={toggle} onOpenChange={setToggle} destructive title={`Deactivate ${cur?.name}?`} confirmLabel="Deactivate" description="The customer stays in the system with its history but is hidden from active lists. It cannot be deactivated while it has active projects." onConfirm={() => setActive(false)} />
      <ConfirmDialog open={!!blocked} onOpenChange={(o) => !o && setBlocked(null)} title="Still in use" confirmLabel="OK" description={`Active projects: ${(blocked ?? []).map((b) => b.name).join(", ")}. Close or complete them first.`} onConfirm={() => setBlocked(null)} />
    </PageContainer>
  );
}

function UsersTab({ customer, canCreate }: { customer: Customer; canCreate: boolean }) {
  const [users, setUsers] = useState<Person[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setUsers(null); api<{ items: Person[] }>(`/customers/${customer.id}/users`).then((r) => setUsers(r.items)).catch((e) => setErr(e instanceof Error ? e.message : "Could not load users")); }, [customer.id]);
  if (err) return <p role="alert" className="text-small text-danger">{err}</p>;
  if (!users) return <Skeleton className="h-24 w-full" />;
  return (
    <div className="space-y-3">
      {canCreate && <Link href={`/admin/users?new=customer&customer=${customer.id}`} className="inline-flex h-8 items-center gap-2 rounded-ctl bg-brand px-3 text-small font-medium text-brand-on shadow-soft hover:brightness-110"><Plus className="size-4" aria-hidden="true" />New user for {customer.name}</Link>}
      {users.length === 0 ? <EmptyState title="No users yet" description="Customer users sign in to the portal and see only this customer." /> : (
        <ul className="divide-y divide-line rounded-card border border-line">{users.map((u) => <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2.5"><div className="flex min-w-0 items-center gap-2.5"><Avatar name={u.full_name} size="sm" /><div className="min-w-0"><div className="truncate text-small font-medium">{u.full_name}</div><div className="truncate text-caption text-fg-muted">{u.email}</div></div></div><div className="flex gap-1.5">{u.is_customer_admin && <Badge tone="brand">Customer admin</Badge>}<Badge tone={u.status === "ACTIVE" ? "success" : "neutral"}>{u.status.toLowerCase()}</Badge></div></li>)}</ul>
      )}
    </div>
  );
}

function ProjectsTab({ customerId }: { customerId: string }) {
  const [rows, setRows] = useState<Proj[] | null>(null);
  useEffect(() => { setRows(null); api<{ items: Proj[] }>(`/customers/${customerId}/projects`).then((r) => setRows(r.items)).catch(() => setRows([])); }, [customerId]);
  if (!rows) return <Skeleton className="h-24 w-full" />;
  if (!rows.length) return <EmptyState title="No projects yet" description="Projects for this customer will be listed here." />;
  return <ul className="divide-y divide-line rounded-card border border-line">{rows.map((p) => <li key={p.id}><Link href={`/projects/${p.id}`} className="flex items-center justify-between px-3 py-2.5 text-small hover:bg-surface-2"><span className="font-medium">{p.name}</span><span className="text-fg-muted">{p.code} · {p.status}</span></Link></li>)}</ul>;
}
