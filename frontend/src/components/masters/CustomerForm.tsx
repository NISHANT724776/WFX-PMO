"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { EmailInput, FormField, Input, MultiCombobox, Select } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { api, ApiError } from "@/lib/api";
import { CUSTOMER_TYPES, type Country, type Customer } from "@/lib/masters";

const schema = z.object({
  name: z.string().trim().min(1, "Enter the customer name").max(200),
  contact_name: z.string().trim().max(150).optional(),
  contact_email: z.string().trim().min(1, "The contact e-mail is required").email("Enter a valid e-mail address, like name@company.com").refine((v) => !v.endsWith("@placeholder.invalid"), "Enter a real e-mail address"),
  phone: z.string().trim().max(40).optional(),
  whatsapp_number: z.string().trim().max(40).optional(),
});
type Form = z.infer<typeof schema>;

/** Create or edit a customer. The e-mail is validated as you type; the automatic code shows (read-only) once the customer exists. */
export default function CustomerForm({ open, onOpenChange, customer, countries, onSaved, onConflict, inline }: { inline?: boolean; open: boolean; onOpenChange: (o: boolean) => void; customer: Customer | null; countries: Country[]; onSaved: (c: Customer) => void; onConflict: () => void }) {
  const [err, setErr] = useState<string | null>(null);
  const missing = !!customer?.email_missing;
  const [type, setType] = useState<string>("");
  const [countryIds, setCountryIds] = useState<string[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [draftErr, setDraftErr] = useState<string | null>(null);
  const { register, handleSubmit, control, reset, formState: { errors, isSubmitting } } = useForm<Form>({ resolver: zodResolver(schema), mode: "onChange" });
  useEffect(() => {
    if (!open) return;
    setErr(null);
    setType(customer?.customer_type ?? ""); setCountryIds(customer?.country_ids ?? (customer?.country_id ? [customer.country_id] : [])); setExtra(customer?.notification_emails ?? []); setDraft(""); setDraftErr(null);
    reset({ name: customer?.name ?? "", contact_name: customer?.contact_name ?? "", contact_email: missing ? "" : (customer?.contact_email ?? ""), phone: customer?.phone ?? "", whatsapp_number: customer?.whatsapp_number ?? "" });
  }, [open, customer, missing, reset]);

  function addExtra() {
    const e = draft.trim().toLowerCase();
    if (!e) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) { setDraftErr("Enter a valid e-mail address, like name@company.com"); return; }
    if (extra.includes(e)) { setDraftErr("Already in the list"); return; }
    setExtra([...extra, e]); setDraft(""); setDraftErr(null);
  }
  async function save(v: Form) {
    setErr(null);
    const pending = draft.trim().toLowerCase();  // an address typed but not yet added still counts
    const emails = pending && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(pending) && !extra.includes(pending) ? [...extra, pending] : extra;
    const body = { name: v.name, country_ids: countryIds, contact_name: v.contact_name || null, contact_email: v.contact_email, phone: v.phone || null, whatsapp_number: v.whatsapp_number || null, customer_type: type || null, notification_emails: emails };
    try {
      const r = customer ? await api<Customer>(`/customers/${customer.id}`, { method: "PATCH", body: { ...body, version: customer.version } }) : await api<Customer>("/customers", { method: "POST", body });
      onSaved(r); onOpenChange(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && (e.detail as { code?: string })?.code === "version_conflict") { onOpenChange(false); onConflict(); }
      else setErr(e instanceof Error ? e.message : "Could not save");
    }
  }
  const body = (
    <form onSubmit={handleSubmit(save)} noValidate className="space-y-4">
      {customer && <FormField label="Customer code" helper="Set automatically. It cannot be changed."><Input value={customer.code} readOnly disabled /></FormField>}
      {missing && <p role="status" className="rounded-ctl border border-warning-line bg-warning-soft px-3 py-2 text-small text-warning">This customer has no contact e-mail yet. Enter it to save any change.</p>}
      <FormField label="Name" required error={errors.name?.message}><Input autoComplete="off" {...register("name")} /></FormField>
      <FormField label="Countries" helper="Optional. Pick every country the customer works in; the first one is the main country.">
        <div className="space-y-2">
          {countryIds.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="Chosen countries">{countryIds.map((id) => { const c = countries.find((x) => x.id === id); return <li key={id} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-caption">{c ? `${c.flag} ${c.name}` : id}<button type="button" aria-label={`Remove ${c?.name ?? "country"}`} onClick={() => setCountryIds(countryIds.filter((x) => x !== id))} className="rounded-full px-1 text-fg-muted hover:text-danger">×</button></li>; })}</ul>}
          <MultiCombobox values={countryIds} onValuesChange={setCountryIds} placeholder="Choose countries" searchPlaceholder="Search countries" options={countries.map((c) => ({ value: c.id, label: `${c.flag} ${c.name}` }))} />
        </div>
      </FormField>
      <FormField label="Customer type" helper="Optional. What kind of business the customer is.">
        <Select value={type || "__none"} onValueChange={(v) => setType(v === "__none" ? "" : v)} placeholder="Choose a type" options={[{ value: "__none", label: "Not set" }, ...CUSTOMER_TYPES.map((t) => ({ value: t, label: t }))]} />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Primary contact name" error={errors.contact_name?.message}><Input autoComplete="off" {...register("contact_name")} /></FormField>
        <FormField label="Phone" error={errors.phone?.message}><Input type="tel" autoComplete="off" {...register("phone")} /></FormField>
        <FormField label="WhatsApp number" helper="International format, for example +919876543210" error={errors.whatsapp_number?.message}><Input type="tel" autoComplete="off" placeholder="+91…" {...register("whatsapp_number")} /></FormField>
      </div>
      <FormField label="Primary contact e-mail" required error={errors.contact_email?.message} helper="Mandatory. Each customer needs its own address.">
        <EmailInput autoComplete="off" {...register("contact_email")} />
      </FormField>
      <FormField label="More notification e-mails" error={draftErr} helper="Optional. These addresses get project notifications too, besides the primary contact. Press Enter to add each one.">
        <div className="space-y-2">
          {extra.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="Notification e-mails">{extra.map((e) => <li key={e} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-caption">{e}<button type="button" aria-label={`Remove ${e}`} onClick={() => setExtra(extra.filter((x) => x !== e))} className="rounded-full px-1 text-fg-muted hover:text-danger">×</button></li>)}</ul>}
          <div className="flex gap-2"><EmailInput autoComplete="off" value={draft} placeholder="name@company.com" onChange={(e) => { setDraft(e.target.value); setDraftErr(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addExtra(); } }} /><Button type="button" variant="secondary" onClick={addExtra}>Add</Button></div>
        </div>
      </FormField>
      {err && <p role="alert" className="text-small text-danger">{err}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" loading={isSubmitting}>{customer ? "Save changes" : "Create customer"}</Button></div>
    </form>
  );
  if (inline) return (
    <div className="space-y-4 rounded-card border-[1.5px] border-card-edge bg-elevated p-6 shadow-raised">
      <h2 className="text-h2 font-semibold">{customer ? `Edit ${customer.name}` : "New customer"}</h2>
      {body}
    </div>
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={customer ? "Edit customer" : "New customer"} description={customer ? undefined : "The customer code is generated when you save."} className="max-w-lg">
        {body}
      </DialogContent>
    </Dialog>
  );
}
