"use client";

import { Phone } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmailInput, Input, MultiCombobox, Select } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api";
import { CUSTOMER_TYPES, type Country, type Customer } from "@/lib/masters";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The customer's details. The same card is shown either way: with Edit on, each value turns into a field right where it is, and Save or Cancel finish it. */
export default function CustomerOverview({ cur, countries, editing, onDone, onSaved, onConflict }: { cur: Customer; countries: Country[]; editing: boolean; onDone: () => void; onSaved: (c: Customer) => void | Promise<void>; onConflict: () => void }) {
  const [f, setF] = useState({ name: "", type: "", countryIds: [] as string[], contact: "", email: "", phone: "", whatsapp: "", more: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!editing) return;
    setErr(null);
    setF({ name: cur.name, type: cur.customer_type ?? "", countryIds: cur.country_ids ?? (cur.country_id ? [cur.country_id] : []), contact: cur.contact_name ?? "", email: cur.email_missing ? "" : (cur.contact_email ?? ""), phone: cur.phone ?? "", whatsapp: cur.whatsapp_number ?? "", more: (cur.notification_emails ?? []).join(", ") });
  }, [editing, cur]);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  async function save() {
    const more = f.more.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!f.name.trim()) return setErr("Enter the customer name");
    if (!EMAIL.test(f.email.trim()) || f.email.trim().endsWith("@placeholder.invalid")) return setErr("Enter a valid contact e-mail, like name@company.com");
    const bad = more.find((x) => !EMAIL.test(x));
    if (bad) return setErr(`“${bad}” is not a valid e-mail address`);
    setBusy(true); setErr(null);
    try {
      const r = await api<Customer>(`/customers/${cur.id}`, { method: "PATCH", body: { version: cur.version, name: f.name.trim(), country_ids: f.countryIds, contact_name: f.contact.trim() || null, contact_email: f.email.trim(), phone: f.phone.trim() || null, whatsapp_number: f.whatsapp.trim() || null, customer_type: f.type || null, notification_emails: [...new Set(more)] } });
      await onSaved(r); onDone();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && (e.detail as { code?: string })?.code === "version_conflict") { onDone(); onConflict(); }
      else setErr(e instanceof Error ? e.message : "Could not save");
    } finally { setBusy(false); }
  }

  const countriesText = cur.countries?.length ? cur.countries.map((x) => `${x.flag} ${x.name}`).join(", ") : cur.country ? `${cur.flag ?? ""} ${cur.country}` : null;
  const rows: [string, React.ReactNode, React.ReactNode][] = [
    ["Customer name", cur.name, <Input key="n" aria-label="Customer name" autoComplete="off" value={f.name} onChange={(e) => set({ name: e.target.value })} />],
    ["Customer code", cur.code, <span key="c" className="font-medium text-fg-muted" title="Set automatically; it cannot be changed">{cur.code}</span>],
    ["Customer type", cur.customer_type, <Select key="t" aria-label="Customer type" value={f.type || "__none"} onValueChange={(v) => set({ type: v === "__none" ? "" : v })} options={[{ value: "__none", label: "Not set" }, ...CUSTOMER_TYPES.map((t) => ({ value: t, label: t }))]} />],
    ["Countries", countriesText, <MultiCombobox key="co" values={f.countryIds} onValuesChange={(v) => set({ countryIds: v })} placeholder="Choose countries" searchPlaceholder="Search countries" options={countries.map((c) => ({ value: c.id, label: `${c.flag} ${c.name}` }))} />],
    ["Primary contact", cur.contact_name, <Input key="p" aria-label="Primary contact" autoComplete="off" value={f.contact} onChange={(e) => set({ contact: e.target.value })} />],
    ["Contact e-mail", cur.email_missing ? null : cur.contact_email, <EmailInput key="e" aria-label="Contact e-mail" autoComplete="off" value={f.email} onChange={(e) => set({ email: e.target.value })} />],
    ["More notification e-mails", cur.notification_emails?.length ? cur.notification_emails.join(", ") : null, <Input key="m" aria-label="More notification e-mails" autoComplete="off" placeholder="name@company.com, other@company.com" value={f.more} onChange={(e) => set({ more: e.target.value })} />],
    ["Phone", cur.phone, <Input key="ph" aria-label="Phone" type="tel" autoComplete="off" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />],
    ["WhatsApp number", cur.whatsapp_number, <Input key="w" aria-label="WhatsApp number" type="tel" autoComplete="off" placeholder="+91…" value={f.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} />],
    ["Status", cur.status ? cur.status.toLowerCase() : null, <span key="s" className="font-medium text-fg-muted">{cur.status?.toLowerCase()}</span>],
  ];
  return (
    <div className="rounded-card border-[1.5px] border-card-edge bg-elevated p-6 shadow-raised">
      <dl className="grid gap-x-8 gap-y-4 text-small sm:grid-cols-2">
        {rows.map(([k, v, field]) => (
          <div key={k}><dt className="text-caption text-fg-muted">{k}</dt><dd className="mt-0.5 flex items-center gap-1.5 font-medium">
            {editing ? <div className="w-full">{field}</div> : <>{k === "Phone" && v && <Phone className="size-3.5 text-fg-subtle" aria-hidden="true" />}{v || <span className="font-normal text-fg-subtle">Not set</span>}</>}
          </dd></div>
        ))}
      </dl>
      {editing && (
        <div className="mt-5 space-y-3 border-t border-line pt-4">
          {err && <p role="alert" className="text-small text-danger">{err}</p>}
          <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={onDone}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save changes</Button></div>
        </div>
      )}
    </div>
  );
}
