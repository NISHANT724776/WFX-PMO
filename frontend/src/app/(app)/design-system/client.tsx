"use client";

import { Bell, Download, Filter, MoreHorizontal, Plus, Settings, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Avatar, AvatarGroup, Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, StatusChip, STATUS } from "@/components/ui/display";
import { Checkbox, Combobox, DatePicker, EmailInput, FormField, Input, RadioGroup, Select, Switch, Textarea } from "@/components/ui/form";
import { Breadcrumbs, DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, Popover, PopoverContent, PopoverTrigger, Tabs, TabsContent, TabsList, TabsTrigger, Tooltip } from "@/components/ui/navigation";
import { ConfirmDialog, Dialog, DialogContent, DialogTrigger, Drawer } from "@/components/ui/overlays";
import { PageContainer, Stagger, StaggerItem } from "@/components/ui/page-container";
import { KpiCard, ProgressBar, ProgressRing } from "@/components/ui/progress";
import { Skeleton, SkeletonCard, SkeletonChart, SkeletonTable, SkeletonText } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, PermissionDenied } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { dur, ease, spring } from "@/lib/motion";
import { useTheme } from "@/lib/theme";
import { m } from "motion/react";
import { COMBO, DEMO_KPIS, DEMO_PEOPLE, DEMO_ROWS, type DemoRow } from "./demo-data";

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-3">
      <div><h2 className="text-h2 font-semibold text-fg">{title}</h2>{note && <p className="text-small text-fg-muted">{note}</p>}</div>
      <div className="rounded-card border border-line bg-app p-5">{children}</div>
    </section>
  );
}
const Row = ({ label, children }: { label?: string; children: React.ReactNode }) => (
  <div className="flex flex-wrap items-center gap-3 py-1.5">{label && <span className="w-28 shrink-0 text-caption uppercase tracking-wider text-fg-subtle">{label}</span>}{children}</div>
);

const SWATCHES: { group: string; items: { name: string; cls: string }[] }[] = [
  { group: "Brand", items: [{ name: "brand", cls: "bg-brand" }, { name: "brand-2", cls: "bg-brand-2" }, { name: "brand-soft", cls: "bg-brand-soft" }, { name: "gradient", cls: "brand-gradient" }] },
  { group: "Surfaces", items: [{ name: "app", cls: "bg-app" }, { name: "surface", cls: "bg-surface" }, { name: "surface-2", cls: "bg-surface-2" }, { name: "elevated", cls: "bg-elevated" }, { name: "glass", cls: "glass" }] },
  { group: "Semantic", items: [{ name: "success", cls: "bg-success" }, { name: "warning", cls: "bg-warning" }, { name: "danger", cls: "bg-danger" }, { name: "info", cls: "bg-info" }] },
  { group: "Health", items: [{ name: "green", cls: "bg-health-green" }, { name: "amber", cls: "bg-health-amber" }, { name: "red", cls: "bg-health-red" }] },
  { group: "Status", items: [{ name: "not started", cls: "bg-st-not-started" }, { name: "in progress", cls: "bg-st-in-progress" }, { name: "on hold", cls: "bg-st-on-hold" }, { name: "blocked", cls: "bg-st-blocked" }, { name: "completed", cls: "bg-st-completed" }, { name: "cancelled", cls: "bg-st-cancelled" }] },
];

function Tokens() {
  const [bump, setBump] = useState(0);
  return (
    <div className="space-y-5">
      {SWATCHES.map((g) => (
        <div key={g.group}>
          <h3 className="mb-2 text-caption font-medium uppercase tracking-wider text-fg-subtle">{g.group}</h3>
          <div className="flex flex-wrap gap-3">{g.items.map((s) => <div key={s.name} className="w-24"><div className={cn("h-12 rounded-ctl border border-line", s.cls)} /><div className="mt-1 text-caption text-fg-muted">{s.name}</div></div>)}</div>
        </div>
      ))}
      <div>
        <h3 className="mb-2 text-caption font-medium uppercase tracking-wider text-fg-subtle">Type scale (tabular numerals: 1,234.50)</h3>
        <div className="space-y-1">
          <div className="text-display font-semibold">Display 40</div><div className="text-h1 font-semibold">Heading 1</div><div className="text-h2 font-semibold">Heading 2</div>
          <div className="text-h3 font-semibold">Heading 3</div><div className="text-h4 font-semibold">Heading 4</div>
          <div className="text-body">Body: the quick brown fox 1,234.50</div><div className="text-small">Small: the quick brown fox 1,234.50</div><div className="text-caption text-fg-subtle">Caption: the quick brown fox 1,234.50</div>
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-caption font-medium uppercase tracking-wider text-fg-subtle">Radius and shadow</h3>
        <div className="flex flex-wrap gap-4">
          {[["ctl", "rounded-ctl"], ["pop", "rounded-pop"], ["card", "rounded-card"], ["sheet", "rounded-sheet"], ["full", "rounded-full"]].map(([n, c]) => <div key={n} className={cn("grid size-20 place-items-center border border-line bg-surface text-caption text-fg-muted", c)}>{n}</div>)}
          {[["soft", "shadow-soft"], ["card", "shadow-card"], ["pop", "shadow-pop"], ["modal", "shadow-modal"], ["glow", "shadow-glow"]].map(([n, c]) => <div key={n} className={cn("grid size-20 place-items-center rounded-card bg-surface text-caption text-fg-muted", c)}>{n}</div>)}
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-caption font-medium uppercase tracking-wider text-fg-subtle">Motion: durations, easing, springs (click to replay)</h3>
        <div className="space-y-2">
          {(Object.keys(dur) as (keyof typeof dur)[]).map((k) => (
            <button key={k} onClick={() => setBump((b) => b + 1)} className="flex w-full items-center gap-3 text-left">
              <span className="w-32 text-small text-fg-muted">{k} · {dur[k] * 1000} ms</span>
              <span className="relative h-2 flex-1 rounded-full bg-surface-2"><m.span key={`b${k}${bump}`} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: dur[k], ease: ease.out }} className="absolute inset-0 origin-left rounded-full bg-brand" /></span>
            </button>
          ))}
          {(Object.keys(spring) as (keyof typeof spring)[]).map((k) => (
            <button key={k} onClick={() => setBump((b) => b + 1)} className="flex w-full items-center gap-3 text-left">
              <span className="w-32 text-small text-fg-muted">spring · {k}</span>
              <span className="h-8 flex-1 rounded-full bg-surface-2"><m.span key={`s${k}${bump}`} initial={{ scale: 0.2 }} animate={{ scale: 1 }} transition={spring[k]} className="block size-8 rounded-full bg-brand-2" /></span>
            </button>
          ))}
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-caption font-medium uppercase tracking-wider text-fg-subtle">Z-index scale</h3>
        <p className="text-small text-fg-muted">base 0 · sticky 20 · header 30 · sidebar 40 · overlay 50 · modal 60 · toast 70 · palette 80 · tooltip 90</p>
      </div>
    </div>
  );
}

function Buttons() {
  return (
    <div className="space-y-1">
      <Row label="Primary"><Button>Default</Button><Button className="brightness-110">Hover</Button><Button className="shadow-glow">Focus</Button><Button className="scale-[0.97]">Active</Button><Button disabled>Disabled</Button><Button loading>Loading</Button></Row>
      <Row label="Gradient"><Button variant="gradient">Create project</Button><Button variant="gradient" loading>Saving</Button></Row>
      <Row label="Secondary"><Button variant="secondary">Default</Button><Button variant="secondary" disabled>Disabled</Button><Button variant="secondary" loading>Loading</Button></Row>
      <Row label="Ghost"><Button variant="ghost">Default</Button><Button variant="ghost" disabled>Disabled</Button></Row>
      <Row label="Danger"><Button variant="danger"><Trash2 className="size-4" />Delete</Button><Button variant="danger" disabled>Disabled</Button></Row>
      <Row label="Sizes"><Button size="sm">Small</Button><Button>Medium</Button><Button size="lg">Large</Button></Row>
      <Row label="Icon"><Button size="icon" variant="secondary" aria-label="Settings"><Settings className="size-4" /></Button><Button size="icon-sm" variant="ghost" aria-label="More"><MoreHorizontal className="size-4" /></Button><Button size="icon" aria-label="Add"><Plus className="size-4" /></Button></Row>
    </div>
  );
}

function Forms() {
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState("in_progress");
  const [combo, setCombo] = useState("");
  const [radio, setRadio] = useState("weekly");
  return (
    <div className="grid gap-5 md:grid-cols-2">
      <FormField label="Input" helper="Helper text sits under the field"><Input placeholder="Default" /></FormField>
      <FormField label="Disabled"><Input disabled value="Cannot edit this" readOnly /></FormField>
      <FormField label="With an error" error={err} required><Input aria-invalid={!!err} placeholder="Press the button" /></FormField>
      <div className="flex items-end"><Button variant="secondary" onClick={() => setErr((e) => (e ? null : "This field is required"))}>{err ? "Clear error" : "Show error (shakes)"}</Button></div>
      <FormField label="Email (live check)" helper="Valid shows a tick, invalid a cross"><EmailInput placeholder="name@company.com" /></FormField>
      <FormField label="Textarea"><Textarea placeholder="Notes…" /></FormField>
      <FormField label="Select"><Select value={sel} onValueChange={setSel} options={Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }))} /></FormField>
      <FormField label="Combobox (type to search)"><Combobox value={combo} onValueChange={setCombo} options={COMBO} placeholder="Choose a customer" /></FormField>
      <FormField label="Date"><DatePicker /></FormField>
      <FormField label="Select (disabled)"><Select disabled options={[]} placeholder="Unavailable" /></FormField>
      <div className="space-y-2"><span className="text-small font-medium">Checkbox</span><Checkbox label="Unchecked" /><Checkbox label="Checked" defaultChecked /><Checkbox label="Indeterminate" checked="indeterminate" /><Checkbox label="Disabled" disabled /></div>
      <div className="space-y-2"><span className="text-small font-medium">Radio</span><RadioGroup value={radio} onValueChange={setRadio} options={[{ value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "off", label: "Off", disabled: true }]} /></div>
      <div className="space-y-2"><span className="text-small font-medium">Switch</span><Switch label="Email notifications" defaultChecked /><Switch label="Off" /><Switch label="Disabled" disabled /></div>
    </div>
  );
}

function Overlays() {
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [chk, setChk] = useState(true);
  return (
    <div className="space-y-1">
      <Row label="Dialog"><Dialog><DialogTrigger asChild><Button variant="secondary">Open dialog</Button></DialogTrigger><DialogContent title="Rename project" description="Scales and fades in. Focus is trapped; Esc closes."><FormField label="Name"><Input defaultValue="Aurora ERP rollout" /></FormField><div className="mt-5 flex justify-end gap-2"><Button variant="ghost">Cancel</Button><Button>Save</Button></div></DialogContent></Dialog><Button variant="secondary" onClick={() => setDialog(true)}>Controlled</Button><Dialog open={dialog} onOpenChange={setDialog}><DialogContent title="Controlled dialog" description="Opened from state." /></Dialog></Row>
      <Row label="Drawer"><Button variant="secondary" onClick={() => setDrawer(true)}>Open drawer</Button><Drawer open={drawer} onOpenChange={setDrawer} title="Task details" description="Slides in with a spring-shaped curve." footer={<><Button variant="ghost" onClick={() => setDrawer(false)}>Close</Button><Button>Save</Button></>}><SkeletonText lines={6} /></Drawer></Row>
      <Row label="Confirm"><Button variant="danger" onClick={() => setConfirm(true)}>Delete…</Button><ConfirmDialog open={confirm} onOpenChange={setConfirm} destructive title="Delete this task?" description="It moves to the trash and can be restored for 30 days." confirmLabel="Delete" onConfirm={() => new Promise((r) => setTimeout(r, 900))} /></Row>
      <Row label="Tooltip"><Tooltip content="Quick add" shortcut="Alt Q"><Button size="icon" variant="secondary" aria-label="Quick add"><Plus className="size-4" /></Button></Tooltip></Row>
      <Row label="Popover"><Popover><PopoverTrigger asChild><Button variant="secondary"><Filter className="size-4" />Filters</Button></PopoverTrigger><PopoverContent><p className="mb-3 text-small font-medium">Show</p><Checkbox label="Only late items" checked={chk} onCheckedChange={(v) => setChk(v === true)} /></PopoverContent></Popover></Row>
      <Row label="Menu"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="secondary">Actions<MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuLabel>Task</DropdownMenuLabel><DropdownMenuItem><Download className="size-4" />Export</DropdownMenuItem><DropdownMenuCheckboxItem checked={chk} onCheckedChange={(v) => setChk(!!v)}>Show completed</DropdownMenuCheckboxItem><DropdownMenuSeparator /><DropdownMenuItem destructive><Trash2 className="size-4" />Delete</DropdownMenuItem></DropdownMenuContent></DropdownMenu></Row>
    </div>
  );
}

function Toasts() {
  const t = useToast();
  return (
    <Row>
      <Button variant="secondary" onClick={() => t.success("Project saved")}>Success</Button>
      <Button variant="secondary" onClick={() => t.error("Could not save. The server did not answer.")}>Error (stays)</Button>
      <Button variant="secondary" onClick={() => t.warning("3 tasks have no owner")}>Warning</Button>
      <Button variant="secondary" onClick={() => t.info("A new import is ready to review")}>Info</Button>
      <Button variant="secondary" onClick={() => t.success("Task archived", { action: { label: "Undo", onClick: () => t.info("Restored") } })}>With undo</Button>
    </Row>
  );
}

const COLS: Column<DemoRow>[] = [
  { key: "id", header: "ID", sortValue: (r) => r.id, width: "6rem" },
  { key: "task", header: "Task", sortValue: (r) => r.task, cell: (r) => <span className="font-medium">{r.task}</span> },
  { key: "owner", header: "Owner", sortValue: (r) => r.owner, cell: (r) => <span className="flex items-center gap-2"><Avatar name={r.owner} size="sm" />{r.owner}</span> },
  { key: "status", header: "Status", sortValue: (r) => r.status, cell: (r) => <StatusChip status={r.status} /> },
  { key: "health", header: "Health", cell: (r) => <StatusChip health={r.health} /> },
  { key: "progress", header: "Progress", sortValue: (r) => r.progress, cell: (r) => <ProgressBar value={r.progress} className="w-28" tone={r.health === "red" ? "danger" : r.health === "amber" ? "warning" : "success"} /> },
  { key: "due", header: "Due", sortValue: (r) => r.due, align: "right" },
];

function Tables() {
  const [loading, setLoading] = useState(false);
  const [empty, setEmpty] = useState(false);
  return (
    <div className="space-y-3">
      <Row><Button size="sm" variant="secondary" onClick={() => { setLoading(true); setTimeout(() => setLoading(false), 1600); }}>Show loading rows</Button><Button size="sm" variant="secondary" onClick={() => setEmpty((e) => !e)}>{empty ? "Show data" : "Show empty state"}</Button></Row>
      <DataTable label="Demo tasks" columns={COLS} rows={empty ? [] : DEMO_ROWS} rowKey={(r) => r.id} selectable loading={loading} pageSize={5} emptyTitle="No tasks match" emptyDescription="Try clearing a filter." />
    </div>
  );
}

function Everything() {
  const [tab, setTab] = useState("overview");
  return (
    <div className="space-y-10">
      <Section id="tokens" title="Tokens" note="Colour, type, radius, shadow and motion. Every value is a CSS variable in styles/tokens.css."><Tokens /></Section>
      <Section id="buttons" title="Buttons" note="Hover, focus (Tab to it), active (press) and disabled are real states; the labelled ones are frozen copies."><Buttons /></Section>
      <Section id="forms" title="Form controls"><Forms /></Section>
      <Section id="badges" title="Badges, status, avatars">
        <Row label="Badge"><Badge>Neutral</Badge><Badge tone="brand">Brand</Badge><Badge tone="success">Success</Badge><Badge tone="warning">Warning</Badge><Badge tone="danger">Danger</Badge><Badge tone="info">Info</Badge></Row>
        <Row label="Status"><>{(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((k) => <StatusChip key={k} status={k} />)}</></Row>
        <Row label="Health"><StatusChip health="green" /><StatusChip health="amber" /><StatusChip health="red" /></Row>
        <Row label="Avatars"><Avatar name="Priya Sharma" size="sm" /><Avatar name="Arjun Rao" /><Avatar name="Meera Nair" size="lg" /><AvatarGroup people={DEMO_PEOPLE} max={4} /></Row>
      </Section>
      <Section id="cards" title="Cards">
        <div className="grid gap-4 md:grid-cols-4">
          <Card><CardHeader><div><CardTitle>Default</CardTitle><CardDescription>Surface with a soft shadow</CardDescription></div></CardHeader><CardContent>Content</CardContent></Card>
          <div className="rounded-card bg-gradient-to-br from-brand to-brand-2 p-3"><Card variant="glass"><CardHeader><div><CardTitle>Glass</CardTitle><CardDescription>Blur over a gradient</CardDescription></div></CardHeader><CardContent>Content</CardContent></Card></div>
          <Card variant="elevated"><CardHeader><div><CardTitle>Elevated</CardTitle><CardDescription>Menus and dialogs</CardDescription></div></CardHeader><CardContent>Content</CardContent></Card>
          <Card interactive tabIndex={0}><CardHeader><div><CardTitle>Interactive</CardTitle><CardDescription>Lifts on hover and focus</CardDescription></div></CardHeader><CardContent>Content</CardContent></Card>
        </div>
      </Section>
      <Section id="navigation" title="Tabs, breadcrumbs, overlays">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList aria-label="Demo tabs"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="plan">Plan</TabsTrigger><TabsTrigger value="risks">Risks</TabsTrigger><TabsTrigger value="off" disabled>Disabled</TabsTrigger></TabsList>
          <TabsContent value="overview">The indicator slides to the active tab.</TabsContent><TabsContent value="plan">Plan content.</TabsContent><TabsContent value="risks">Risk content.</TabsContent>
        </Tabs>
        <div className="my-4"><Breadcrumbs items={[{ label: "Projects", href: "/projects" }, { label: "Aurora ERP", href: "/projects" }, { label: "Plan" }]} /></div>
        <Overlays />
      </Section>
      <Section id="toasts" title="Toasts" note="Success, warning and info fade after a few seconds; errors stay until dismissed."><Toasts /></Section>
      <Section id="skeletons" title="Skeleton loaders">
        <div className="grid gap-4 md:grid-cols-2"><SkeletonText /><SkeletonCard /><SkeletonChart /><SkeletonTable rows={3} cols={3} /></div>
        <Row label="Shape"><Skeleton className="size-10 rounded-full" /><Skeleton className="h-8 w-40" /></Row>
      </Section>
      <Section id="table" title="Data table" note="Sort by clicking a header, select rows, switch density, page through. 12 rows of mixed statuses."><Tables /></Section>
      <Section id="states" title="Empty, error and permission states">
        <div className="grid gap-4 md:grid-cols-3">
          <Card><EmptyState title="No projects yet" description="Create a project or import a workbook to get started." actionLabel="New project" /></Card>
          <Card><ErrorState onRetry={() => {}} /></Card>
          <Card><PermissionDenied onRequestAccess={() => {}} /></Card>
        </div>
      </Section>
      <Section id="progress" title="Progress and KPIs">
        <div className="mb-5 flex flex-wrap items-center gap-8"><ProgressRing value={72} /><ProgressRing value={38} tone="warning" /><ProgressRing value={12} tone="danger" size={96} /><div className="w-64 space-y-3"><ProgressBar value={72} label="On track" showValue /><ProgressBar value={38} tone="warning" label="At risk" showValue /><ProgressBar value={12} tone="danger" label="Off track" showValue /></div></div>
        <Stagger className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{DEMO_KPIS.map((k) => <StaggerItem key={k.label}><KpiCard {...k} icon={<Bell className="size-4" />} /></StaggerItem>)}</Stagger>
      </Section>
    </div>
  );
}

export default function DesignSystem() {
  const { resolved, mode, setMode } = useTheme();
  const [view, setView] = useState<"current" | "both">("current");
  return (
    <PageContainer
      title="Design system"
      description={`Every component in every state. Theme now: ${resolved}${mode === "system" ? " (from your system)" : ""}. Developer page: hidden in production.`}
      breadcrumbs={[{ label: "Developer" }, { label: "Design system" }]}
      actions={<><Tabs value={view} onValueChange={(v) => setView(v as "current" | "both")}><TabsList aria-label="Preview"><TabsTrigger value="current">Current theme</TabsTrigger><TabsTrigger value="both">Light and dark</TabsTrigger></TabsList></Tabs><Button variant="secondary" onClick={() => setMode(resolved === "dark" ? "light" : "dark")}>Toggle theme</Button></>}
    >
      {view === "current" ? <Everything /> : (
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="light rounded-sheet bg-app p-4 text-fg"><p className="mb-3 text-caption font-medium uppercase tracking-wider text-fg-subtle">Light</p><Everything /></div>
          <div className="dark rounded-sheet bg-app p-4 text-fg"><p className="mb-3 text-caption font-medium uppercase tracking-wider text-fg-subtle">Dark</p><Everything /></div>
        </div>
      )}
    </PageContainer>
  );
}
