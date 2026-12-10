"use client";
import { createPortal } from "react-dom";
import { zodResolver } from "@hookform/resolvers/zod";
import { Ban, Ellipsis, FolderKey, KeyRound, Link as LinkIcon, Pause, Play, Shield, ShieldOff, Smartphone, UserCheck, UserPlus, UserX } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import PermissionSets from "@/components/governance/PermissionSets";
import ProjectAccessDialog from "@/components/governance/ProjectAccessDialog";
import { Badge, Button, Empty, ErrorBox, Input, Label, PageHeader, Pager, Select, Loading } from "@/components/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/navigation";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/overlays";
import { api, qs, type Page, type Row } from "@/lib/api";
import { useToast } from "@/components/ui/toast";
import { useAuth } from "@/lib/auth";
import { ACCOUNT_TYPES, DESIGNATIONS, userSchema, type UserForm } from "@/lib/validation";

type Role = { id: string; code: string; name: string };
type AccountType = "admin" | "internal" | "customer" | "partner";
type User = { id: string; email: string; full_name: string; is_active: boolean; role: Role; account_type: AccountType; designation: string | null; customer_id: string | null; is_customer_admin: boolean; in_product_team?: boolean; is_admin?: boolean; product_groups?: string[] | null; status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED" | "PENDING"; mfa_enabled: boolean; must_change_password: boolean; last_login_at: string | null; locked_until: string | null };
type Confirm = { title: string; description: string; label: string; destructive?: boolean; run: () => Promise<void> };
const STATUS_TONE = { ACTIVE: "green", SUSPENDED: "amber", DEACTIVATED: "slate", PENDING: "blue" } as const;
const SIZE = 20;
const TYPE_TONE = { admin: "blue", internal: "slate", customer: "amber", partner: "green" } as const;
const TYPE_LABEL = { admin: "Admin", internal: "Internal user", customer: "Customer user", partner: "Partner" } as const;

export default function UsersPage() {
  const { can, me } = useAuth();
  const canWrite = can("users:write");
  const isAdmin = me?.is_admin ?? me?.account_type === "admin";
  const canManageAccess = can("users.manage");
  const [tab, setTab] = useState<"people" | "sets">("people");
  const [permUser, setPermUser] = useState<string | null>(null); // open the Permission sets tab on this person
  const toast = useToast();
  const [data, setData] = useState<Page<User> | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [customers, setCustomers] = useState<Row[]>([]);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [prefill, setPrefill] = useState<string | null>(null); // customer id when the form is opened from Masters
  useEffect(() => { const q = new URLSearchParams(window.location.search); if (q.get("new") === "customer" && q.get("customer")) { setPrefill(q.get("customer")); setCreating(true); } }, []);
  const [access, setAccess] = useState<User | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null); // row whose action menu is open (⋯ button or right-click)
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // the user just created, highlighted in the grid

  const load = useCallback(async () => {
    try { setError(null); setData(await api<Page<User>>(`/users${qs({ page, size: SIZE })}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed to load"); }
  }, [page]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { api<Role[]>("/users/roles").then(setRoles).catch(() => {}); }, []);
  const [groups, setGroups] = useState<string[]>(["ERP", "PLM", "PPC"]);
  useEffect(() => { api<Page<{ category: string | null }>>("/products?size=200").then((r) => { const g = [...new Set(r.items.map((p) => (p.category ?? "").trim().toUpperCase()).filter(Boolean))].sort(); if (g.length) setGroups(g); }).catch(() => {}); }, []);
  useEffect(() => { if (can("master:read")) api<Page<Row>>("/customers?size=200").then((r) => setCustomers(r.items)).catch(() => {}); }, [can]);
  const cname = (id: string | null) => (id ? String(customers.find((c) => c.id === id)?.name ?? "Unknown customer") : "");

  async function resetLink(u: User) {
    try {
      const r = await api<{ url: string; expires_at: string }>(`/users/${u.id}/reset-link`, { method: "POST" });
      await navigator.clipboard.writeText(r.url).catch(() => {});
      toast.success(`Reset link for ${u.full_name} copied. It works once and expires in 30 minutes. Send it to them privately.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not make the link"); }
  }
  async function resetMfa(u: User) {
    try { await api(`/users/${u.id}/mfa/reset`, { method: "POST" }); toast.success(`Two-step verification reset for ${u.full_name}.`); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not reset"); }
  }
  async function patch(u: User, body: object, done?: string) {
    try { setError(null); await api(`/users/${u.id}`, { method: "PATCH", body }); if (done) toast.success(done); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Update failed"); }
  }

  function userMenu(u: User, editable: boolean, self: boolean) {
    const ask = (c: Confirm) => setConfirm(c);
    const items = [
      u.account_type !== "admin" && { key: "access", icon: FolderKey, label: "Choose customer and projects", on: () => setAccess(u) },
      canManageAccess && { key: "perms", icon: KeyRound, label: "Permissions", on: () => { setPermUser(u.id); setTab("sets"); } },
      isAdmin && !self && u.account_type !== "admin" && { key: "mk", icon: Shield, label: "Make admin", on: () => ask({ title: `Make ${u.full_name} an Admin?`, description: "Admins have full access to every customer, project and setting.", label: "Make admin", run: () => patch(u, { account_type: "admin" }, `${u.full_name} is now an Admin.`) }) },
      isAdmin && !self && u.account_type === "admin" && { key: "rm", icon: ShieldOff, label: "Remove admin", on: () => ask({ title: `Remove Admin from ${u.full_name}?`, description: "They become an internal user and keep only what their permission set and project grants allow.", label: "Remove admin", destructive: true, run: () => patch(u, { account_type: "internal" }, `${u.full_name} is no longer an Admin.`) }) },
      u.account_type === "customer" && editable && { key: "ca", icon: u.is_customer_admin ? UserX : UserCheck, label: u.is_customer_admin ? "Unset customer admin" : "Set customer admin", on: () => patch(u, { is_customer_admin: !u.is_customer_admin }) },
      "sep",
      editable && u.status !== "ACTIVE" && { key: "act", icon: Play, label: "Activate", on: () => patch(u, { status: "ACTIVE" }, `${u.full_name} is active.`) },
      editable && u.status === "ACTIVE" && { key: "sus", icon: Pause, label: "Suspend", on: () => ask({ title: `Suspend ${u.full_name}?`, description: "They are signed out at once and cannot sign in until you activate them again.", label: "Suspend", destructive: true, run: () => patch(u, { status: "SUSPENDED" }, `${u.full_name} is suspended.`) }) },
      editable && u.status === "ACTIVE" && { key: "deact", icon: Ban, label: "Deactivate", destructive: true, on: () => ask({ title: `Deactivate ${u.full_name}?`, description: "They are signed out and the account is switched off. You can activate it again later.", label: "Deactivate", destructive: true, run: () => patch(u, { status: "DEACTIVATED" }, `${u.full_name} is deactivated.`) }) },
      "sep",
      isAdmin && !self && u.status !== "DEACTIVATED" && { key: "link", icon: LinkIcon, label: "Copy password reset link", on: () => void resetLink(u) },
      isAdmin && !self && u.mfa_enabled && { key: "mfa", icon: Smartphone, label: "Reset 2-step verification", on: () => ask({ title: `Reset 2-step for ${u.full_name}?`, description: "Use this when they have lost their phone. They are signed out and can set it up again.", label: "Reset 2-step", destructive: true, run: () => resetMfa(u) }) },
    ].filter(Boolean) as ("sep" | { key: string; icon: typeof Shield; label: string; destructive?: boolean; on: () => void })[];
    // drop separators that would sit at the start, the end, or next to another separator
    const shown = items.filter((it, i) => it !== "sep" || (i > 0 && items[i - 1] !== "sep" && items.slice(i + 1).some((x) => x !== "sep")));
    const actions = shown.filter((x) => x !== "sep");
    if (actions.length === 0) return null;
    return (
      <DropdownMenu open={menuFor === u.id} onOpenChange={(o) => setMenuFor(o ? u.id : null)} modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`Actions for ${u.full_name}`} className="grid size-8 place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><Ellipsis className="size-4" /></button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>{u.full_name}</DropdownMenuLabel>
          {shown.map((it, i) => it === "sep" ? <DropdownMenuSeparator key={`s${i}`} /> : (
            <DropdownMenuItem key={it.key} destructive={it.destructive} onSelect={() => it.on()}><it.icon className="size-4" />{it.label}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <>
      <PageHeader title="Users" subtitle="Admin, internal, customer and partner accounts. PM, APM and the like are designations; access comes from the permission set." actions={canWrite && <Button onClick={() => setCreating(true)}><UserPlus className="mr-1.5 inline size-4" />New user</Button>} />
      <div className="mb-4 inline-flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Users views">
        {([["people", "People"], ["sets", "Permission sets"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); if (k === "people") setPermUser(null); }} className={`rounded-md px-3 py-1 text-sm transition-colors duration-150 ${tab === k ? "bg-white font-medium text-blue-950 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>{l}</button>
        ))}
      </div>
      {tab === "sets" ? <PermissionSets focusUser={permUser} /> : <>
      <ErrorBox message={error} />
      <NewUser open={creating} prefillCustomer={prefill} roles={roles} customers={customers} allowAdmin={isAdmin}
        onCancel={() => { setCreating(false); setPrefill(null); }}
        onCreated={async (u) => { setCreating(false); setPrefill(null); setFresh(u.id); toast.success(`${u.full_name} was created. They choose a new password at first sign-in.`); await load(); setTimeout(() => setFresh(null), 4000); }} />
      {access && <ProjectAccessDialog user={access} canWrite={canWrite} onClose={() => setAccess(null)} />}
      {confirm && <ConfirmDialog open onOpenChange={(o) => { if (!o) setConfirm(null); }} title={confirm.title} description={confirm.description} confirmLabel={confirm.label} destructive={confirm.destructive} onConfirm={confirm.run} />}
      {!data ? <Loading /> : data.items.length === 0 ? <Empty>No users.</Empty> : (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">User</th><th className="px-3">Account type</th><th className="px-3">Designation</th><th className="px-3">Permission set</th><th className="px-3" title="Product-wise: they see every task, and change only the tasks of these products">Products</th><th className="px-3">Status</th><th className="px-3">Choose customer and projects</th><th className="w-12 px-3"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {data.items.map((u) => {
                  const self = u.id === me?.id;
                  const editable = canWrite && !self && (isAdmin || u.account_type !== "admin");
                  return (
                    <tr key={u.id} onContextMenu={(e) => { e.preventDefault(); setMenuFor(u.id); }} className={`border-b border-slate-100 transition-colors duration-700 ${fresh === u.id ? "bg-green-50" : "hover:bg-slate-50/60"}`}>
                      <td className="px-3 py-2"><div className="font-medium text-slate-900">{u.full_name}</div><div className="text-xs text-slate-500">{u.email}</div></td>
                      <td className="px-3"><Badge tone={TYPE_TONE[u.account_type] ?? "slate"}>{TYPE_LABEL[u.account_type] ?? u.account_type}</Badge>{u.account_type === "customer" && <div className="mt-0.5 text-xs text-slate-500">{cname(u.customer_id)}{u.is_customer_admin ? " · Customer admin" : ""}</div>}{u.in_product_team && <div className="mt-0.5"><Badge tone="blue">Product team</Badge></div>}</td>
                      <td className="px-3">{editable ? <Select aria-label={`Designation of ${u.full_name}`} value={u.designation ?? ""} onChange={(e) => patch(u, { designation: e.target.value || null })}><option value="">—</option>{DESIGNATIONS.map((d) => <option key={d} value={d}>{d}</option>)}</Select> : (u.designation ?? "—")}</td>
                      <td className="px-3">{u.is_admin ? <span className="text-xs text-slate-500">Full access{u.account_type === "admin" ? "" : u.in_product_team ? " (product team)" : " (designation)"}</span> : editable ? <Select aria-label={`Permission set of ${u.full_name}`} value={u.role.code} onChange={(e) => patch(u, { role_code: e.target.value })}>{roles.filter((r) => r.code !== "super_admin").map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}</Select> : u.role.name}</td>
                      <td className="px-3">{u.is_admin || u.account_type === "customer" ? <span className="text-xs text-slate-500">{u.account_type === "customer" ? "All" : "All products"}</span> : <ProductPicker label={u.full_name} value={u.product_groups ?? []} groups={groups} disabled={!editable} onChange={(v) => patch(u, { product_groups: v })} />}</td>
                      <td className="px-3"><Badge tone={STATUS_TONE[u.status] ?? "slate"}>{u.status.charAt(0) + u.status.slice(1).toLowerCase()}</Badge><div className="mt-0.5 text-xs text-slate-500">{u.mfa_enabled ? "2-step on" : "2-step off"}{u.must_change_password ? " · must change password" : ""}{u.locked_until && new Date(u.locked_until) > new Date() ? " · locked" : ""}</div></td>
                      <td className="px-3">{u.is_admin ? <span className="text-xs text-slate-500">All customers and projects</span> : <Button variant="ghost" onClick={() => setAccess(u)}>Choose</Button>}</td>
                      <td className="px-3 text-right">{userMenu(u, editable, self)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">Tip: right-click a row, or use the ⋯ button, for Make admin, Activate, Suspend, Deactivate and the other tools.</p>
          <Pager page={page} size={SIZE} total={data.total} onPage={setPage} />
        </>
      )}
      </>}
    </>
  );
}

function FieldError({ msg }: { msg?: string }) {
  return msg ? <span role="alert" className="mt-1 block text-xs text-red-700">{msg}</span> : null;
}

const BLANK = (prefill?: string | null): UserForm => ({ email: "", full_name: "", password: "", account_type: prefill ? "customer" : "internal", role_code: "", designation: "", whatsapp_number: "", customer_id: prefill ?? "", is_customer_admin: false });

function NewUser({ open, prefillCustomer, roles, customers, allowAdmin, onCancel, onCreated }: { open: boolean; prefillCustomer?: string | null; roles: Role[]; customers: Row[]; allowAdmin: boolean; onCancel: () => void; onCreated: (u: User) => void | Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, control, reset, formState: { errors, isSubmitting } } = useForm<UserForm>({ resolver: zodResolver(userSchema), mode: "onBlur", defaultValues: BLANK(prefillCustomer) });
  useEffect(() => { if (open) { reset(BLANK(prefillCustomer)); setError(null); } }, [open, prefillCustomer, reset]);
  const type = useWatch({ control, name: "account_type" });

  async function submit(v: UserForm) {
    setError(null);
    const body = { ...v, role_code: v.role_code || undefined, designation: v.designation || undefined, whatsapp_number: v.whatsapp_number || undefined, customer_id: v.account_type === "customer" ? v.customer_id : undefined, is_customer_admin: v.account_type === "customer" ? !!v.is_customer_admin : false };
    try { const u = await api<User>("/users", { method: "POST", body }); await onCreated(u); }
    catch (err) { setError(err instanceof Error ? err.message : "Create failed"); }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !isSubmitting) onCancel(); }}>
      <DialogContent title="New user" description="Email is required for every account. The person sets their own password at first sign-in." className="max-w-xl">
        <form onSubmit={handleSubmit(submit)} noValidate>
          <ErrorBox message={error} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Label text="Account type *"><Select {...register("account_type")}>{ACCOUNT_TYPES.filter((a) => allowAdmin || a.value !== "admin").map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</Select></Label>
            <Label text="Email *"><Input type="email" required autoComplete="off" aria-invalid={!!errors.email} {...register("email")} /><FieldError msg={errors.email?.message} /></Label>
            <Label text="Full name *"><Input aria-invalid={!!errors.full_name} {...register("full_name")} /><FieldError msg={errors.full_name?.message} /></Label>
            <Label text="Temporary password * (min 10)"><Input type="password" autoComplete="new-password" aria-invalid={!!errors.password} {...register("password")} /><FieldError msg={errors.password?.message} /></Label>
            <Label text="WhatsApp number (optional)"><Input type="tel" placeholder="+91…" {...register("whatsapp_number")} /></Label>
            <Label text="Designation"><Select {...register("designation")}><option value="">—</option>{DESIGNATIONS.map((d) => <option key={d} value={d}>{d}</option>)}</Select></Label>
            {type !== "admin" && <Label text="Permission set"><Select {...register("role_code")}><option value="">From the designation</option>{roles.filter((r) => r.code !== "super_admin").map((r) => <option key={r.id} value={r.code}>{r.name}</option>)}</Select></Label>}
            {type === "customer" && <>
              <Label text="Customer *"><Select aria-invalid={!!errors.customer_id} {...register("customer_id")}><option value="">Select…</option>{customers.map((c) => <option key={c.id} value={c.id}>{String(c.name)}</option>)}</Select><FieldError msg={errors.customer_id?.message} /></Label>
              <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700"><input type="checkbox" {...register("is_customer_admin")} />Customer admin (sees every project of this customer)</label>
            </>}
            {type === "admin" && <p className="text-xs text-amber-800 sm:col-span-2">An Admin has full access to every customer, project and setting.</p>}
            {type === "partner" && <p className="text-xs text-slate-500 sm:col-span-2">A partner sees only the customers and projects you choose for them after creating the account.</p>}
          </div>
          <div className="mt-5 flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onCancel} disabled={isSubmitting}>Cancel</Button><Button type="submit" disabled={isSubmitting}>{isSubmitting ? "Creating…" : "Create user"}</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Product-wise access: the product groups (a product's Category in the product master) whose tasks this person may change. None ticked = every product. */
function ProductPicker({ label, value, groups, disabled, onChange }: { label: string; value: string[]; groups: string[]; disabled?: boolean; onChange: (v: string[]) => void }) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null); // open: where the menu sits (outside the table, whose rows each paint on top)
  const on = new Set(value);
  const flip = (g: string) => { const n = new Set(on); if (n.has(g)) n.delete(g); else n.add(g); onChange([...n].sort()); };
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    window.addEventListener("scroll", close, true); window.addEventListener("resize", close);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [at]);
  return (
    <>
      <button type="button" disabled={disabled} aria-label={`Products ${label} may change`} aria-expanded={!!at}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { left: r.left, top: r.bottom + 4 }); }}
        className="h-8 min-w-24 rounded-lg border border-line bg-surface px-2 text-left text-xs text-slate-700 hover:border-slate-300 disabled:cursor-default disabled:border-transparent disabled:bg-transparent">
        {value.length ? value.join(", ") : "All products"}
      </button>
      {at && createPortal(
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAt(null)} aria-hidden="true" />
          <div role="dialog" aria-label={`Products ${label} may change`} style={{ left: at.left, top: at.top }} className="fixed z-50 w-48 rounded-lg border border-line bg-surface p-2 shadow-lg"
            onKeyDown={(e) => { if (e.key === "Escape") setAt(null); }}>
            {groups.map((g) => (
              <label key={g} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-surface-2"><input type="checkbox" checked={on.has(g)} onChange={() => flip(g)} />{g}</label>
            ))}
            <p className="mt-1 border-t border-line px-1.5 pt-1 text-[11px] leading-snug text-slate-500">Sees every task; changes only these products&apos; tasks. None ticked = all.</p>
          </div>
        </>, document.body)}
    </>
  );
}
