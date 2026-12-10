"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Combobox, FormField, Input, Select, Switch, Textarea } from "@/components/ui/form";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { ISSUE_TYPE, opts, PENDING_WITH, PRIORITY, RAISED_BY, REPORT_PRIORITY, STATUS, TEAM, type Priority, type Role, type SupportTask, type TaskStatus } from "@/lib/support";

const NONE = "__none";
type People = { id: string; name: string; designation?: string | null; account_type?: string }[];
type Choice = { id: string; name: string };

/** Make or change a support task. With nobody picked, a new task goes to whoever holds its role for that customer department, or waits in that role's queue. */
export default function SupportTaskDialog({ task, customer, departments, onClose, onSaved }: {
  task: SupportTask | null;
  customer?: { id: string; name: string };
  departments?: Choice[];
  onClose: () => void;
  onSaved: (t: SupportTask) => void;
}) {
  const toast = useToast();
  const [people, setPeople] = useState<People>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [customers, setCustomers] = useState<Choice[]>([]);
  const [depts, setDepts] = useState<Choice[]>(departments ?? []);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState(() => ({
    customer_id: task?.customer.id ?? customer?.id ?? "",
    department_id: task?.department?.id ?? NONE,
    role_id: task?.role?.id ?? NONE,
    title: task?.title ?? "",
    description: task?.description ?? "",
    external_ref: task?.external_ref ?? "",
    priority: (task?.priority ?? "medium") as Priority,
    status: (task?.status ?? "open") as TaskStatus,
    assignee_id: task?.assignee?.id ?? NONE,
    due_date: task?.due_date ?? "",
    effort_estimate_h: task?.effort_estimate_h?.toString() ?? "",
    effort_logged_h: task?.effort_logged_h?.toString() ?? "",
    customer_visible: task?.customer_visible ?? true,
    issue_type: task?.issue_type ?? NONE,
    raised_by: (task?.raised_by ?? "client") as string,
    pending_with: task?.pending_with ?? NONE,
    assigned_team: task?.assigned_team ?? NONE,
    remarks: task?.remarks ?? "",
    report_priority: task?.report_priority ?? NONE,
    planned_start: task?.planned_start ?? "",
    revised_finish: task?.revised_finish ?? "",
    actual_start: task?.actual_start ?? "",
  }));
  const nn = (v: string) => (v === NONE || v === "" ? null : v);
  const locked = !!task && !task.can_edit;

  useEffect(() => {
    api<{ items: People }>("/my/adhoc/people").then((r) => setPeople(r.items)).catch(() => {});
    api<{ items: Role[] }>("/support/roles").then((r) => setRoles(r.items.filter((x) => x.is_active))).catch(() => {});
    if (!customer && !task) api<{ items: Choice[] }>("/support/customers").then((r) => setCustomers(r.items)).catch(() => {});
  }, [customer, task]);
  useEffect(() => {
    if (departments || !f.customer_id) return;
    api<{ departments: { department: Choice }[] }>(`/support/customers/${f.customer_id}`).then((w) => setDepts(w.departments.map((d) => d.department))).catch(() => setDepts([]));
  }, [f.customer_id, departments]);

  const personOpts = useMemo(() => [{ value: NONE, label: task ? "Nobody (back to the queue)" : "Whoever holds the role" },
    ...people.map((p) => ({ value: p.id, label: `${p.name}${p.account_type === "customer" ? " · customer" : p.designation ? ` · ${p.designation}` : ""}` }))], [people, task]);

  async function save() {
    if (!f.title.trim()) { toast.error("Describe the issue."); return; }
    if (!f.customer_id) { toast.error("Pick the customer."); return; }
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const body: Record<string, unknown> = {
      title: f.title.trim(), description: f.description || null, external_ref: f.external_ref || null, priority: f.priority,
      department_id: f.department_id === NONE ? null : f.department_id, role_id: f.role_id === NONE ? null : f.role_id,
      due_date: f.due_date || null, effort_estimate_h: num(f.effort_estimate_h), customer_visible: f.customer_visible,
      issue_type: nn(f.issue_type), raised_by: nn(f.raised_by), pending_with: nn(f.pending_with), assigned_team: nn(f.assigned_team), remarks: f.remarks || null,
      report_priority: nn(f.report_priority), planned_start: f.planned_start || null,
    };
    if (task) { body.revised_finish = f.revised_finish || null; body.actual_start = f.actual_start || null; if (f.status !== task.status) body.status = f.status; body.effort_logged_h = num(f.effort_logged_h); body.assignee_id = f.assignee_id === NONE ? null : f.assignee_id; }
    else { body.customer_id = f.customer_id; if (f.assignee_id !== NONE) body.assignee_id = f.assignee_id; }
    setBusy(true);
    try {
      const t = await api<SupportTask>(task ? `/support/tasks/${task.id}` : "/support/tasks", { method: task ? "PATCH" : "POST", body });
      toast.success(task ? "Task saved." : t.assignee ? `${t.ref} created and given to ${t.assignee.name}.` : `${t.ref} created. It waits in the queue until someone picks it up.`);
      onSaved(t);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the task"); } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent title={task ? `${task.ref} · ${task.customer.name}` : `New support task${customer ? ` · ${customer.name}` : ""}`}
        description={task ? undefined : "Leave the person empty: the task goes to whoever holds the role for that customer department."} className="max-w-3xl">
        <div className="grid gap-4 sm:grid-cols-2">
          {!task && !customer && (
            <FormField label="Customer" required className="sm:col-span-2">
              <Combobox value={f.customer_id} onValueChange={(v) => setF({ ...f, customer_id: v, department_id: NONE })} options={customers.map((c) => ({ value: c.id, label: c.name }))} placeholder="Pick a customer" searchPlaceholder="Search customers" />
            </FormField>
          )}
          <FormField label="Issue ID" helper={task ? `Task no. ${task.ref}` : "The helpdesk or ticket number; unique for this customer"}><Input value={f.external_ref} onChange={(e) => setF({ ...f, external_ref: e.target.value })} maxLength={60} disabled={locked} /></FormField>
          <FormField label="Issue type"><Select value={f.issue_type} onValueChange={(v) => setF({ ...f, issue_type: v })} disabled={locked} options={[{ value: NONE, label: "Not set" }, ...opts(ISSUE_TYPE)]} /></FormField>
          <FormField label="Issue description" required className="sm:col-span-2"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} disabled={locked} maxLength={300} /></FormField>
          <FormField label="Raised by"><Select value={f.raised_by} onValueChange={(v) => setF({ ...f, raised_by: v })} disabled={locked} options={opts(RAISED_BY)} /></FormField>
          <FormField label="Pending with"><Select value={f.pending_with} onValueChange={(v) => setF({ ...f, pending_with: v })} disabled={locked} options={[{ value: NONE, label: "Not set" }, ...opts(PENDING_WITH)]} /></FormField>
          <FormField label="Department">
            <Select value={f.department_id} onValueChange={(v) => setF({ ...f, department_id: v })} disabled={locked} options={[{ value: NONE, label: "Whole customer" }, ...depts.map((d) => ({ value: d.id, label: d.name }))]} />
          </FormField>
          <FormField label="Role (function)">
            <Select value={f.role_id} onValueChange={(v) => setF({ ...f, role_id: v })} disabled={locked} options={[{ value: NONE, label: "No role" }, ...roles.map((r) => ({ value: r.id, label: `${r.name} · ${r.function}` }))]} />
          </FormField>
          <FormField label="Assigned to">
            <Combobox value={f.assignee_id} onValueChange={(v) => setF({ ...f, assignee_id: v || NONE })} options={personOpts} placeholder="Whoever holds the role" searchPlaceholder="Search people" disabled={locked} />
          </FormField>
          <FormField label="Assigned team" helper={task ? undefined : "Set from the role when left empty"}><Select value={f.assigned_team} onValueChange={(v) => setF({ ...f, assigned_team: v })} disabled={locked} options={[{ value: NONE, label: "Not set" }, ...opts(TEAM)]} /></FormField>
          <FormField label="Priority"><Select value={f.priority} onValueChange={(v) => setF({ ...f, priority: v as Priority })} options={opts(PRIORITY)} disabled={locked} /></FormField>
          <FormField label="Report priority"><Select value={f.report_priority} onValueChange={(v) => setF({ ...f, report_priority: v })} disabled={locked} options={[{ value: NONE, label: "Not set" }, ...opts(REPORT_PRIORITY)]} /></FormField>
          {task && <FormField label="Status" helper={task.status === "done" ? `Completed on ${task.done_on ?? ""}. Pick another status to reopen it.` : "Tick the task in the table to complete it with its proof"}>
            <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v as TaskStatus })} options={opts(STATUS).filter((x) => x.value !== "done" || task.status === "done")} disabled={locked} /></FormField>}
          <FormField label="Planned start"><Input type="date" value={f.planned_start} onChange={(e) => setF({ ...f, planned_start: e.target.value })} disabled={locked} /></FormField>
          <FormField label="Planned finish"><Input type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} disabled={locked} /></FormField>
          {task && <FormField label="Revised finish"><Input type="date" value={f.revised_finish} onChange={(e) => setF({ ...f, revised_finish: e.target.value })} disabled={locked} /></FormField>}
          {task && <FormField label="Actual start"><Input type="date" value={f.actual_start} onChange={(e) => setF({ ...f, actual_start: e.target.value })} disabled={locked} /></FormField>}
          <FormField label="Effort estimate (hours)"><Input type="number" min={0} step={0.5} value={f.effort_estimate_h} onChange={(e) => setF({ ...f, effort_estimate_h: e.target.value })} disabled={locked} /></FormField>
          {task && <FormField label="Hours logged"><Input type="number" min={0} step={0.5} value={f.effort_logged_h} onChange={(e) => setF({ ...f, effort_logged_h: e.target.value })} disabled={locked} /></FormField>}
          <FormField label="Remarks" className="sm:col-span-2"><Textarea value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} disabled={locked} rows={2} /></FormField>
          <FormField label="Details" className="sm:col-span-2"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} disabled={locked} rows={2} /></FormField>
          <div className="sm:col-span-2"><Switch label="The customer can see this task when it is given to one of their people" checked={f.customer_visible} onCheckedChange={(v) => setF({ ...f, customer_visible: v })} disabled={locked} /></div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>{locked ? "Close" : "Cancel"}</Button>
          {!locked && <Button loading={busy} onClick={() => void save()}>{task ? "Save" : "Create task"}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
