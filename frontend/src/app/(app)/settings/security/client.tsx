"use client";

import { Copy, Download, KeyRound, Laptop, LogOut, ShieldCheck, Smartphone } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useState } from "react";
import { OtpInput } from "@/components/auth/OtpInput";
import { PasswordStrengthMeter, personalWords, usePasswordStrength } from "@/components/auth/PasswordStrength";
import { Button } from "@/components/ui/button";
import { type Column, DataTable } from "@/components/ui/data-table";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/display";
import { Checkbox, FormField, Input, Switch } from "@/components/ui/form";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/overlays";
import { PageContainer } from "@/components/ui/page-container";
import { EmptyState } from "@/components/ui/states";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/navigation";
import { useToast } from "@/components/ui/toast";
import { ApiError, api, saveBlob, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmt } from "@/lib/plan";

type SessionRow = { id: string; device: string | null; browser: string | null; os: string | null; ip: string | null; created_at: string; last_seen_at: string; expires_at: string; remember: boolean; current: boolean };
type Hist = { id: string; at: string; email: string; success: boolean; reason: string | null; ip: string | null; device: string | null; new_device: boolean; flag: string | null };

const when = (iso: string) => { const d = new Date(iso); return `${fmt(iso.slice(0, 10))} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`; };
function ago(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return fmt(iso.slice(0, 10));
}
const REASON: Record<string, string> = { bad_credentials: "Wrong email or password", locked: "Blocked: too many attempts", mfa_failed: "Wrong authenticator code", suspended: "Account suspended", deactivated: "Account deactivated", pending: "Account pending" };

// ------------------------------------------------------------------------------------------------ password
function PasswordCard() {
  const { me } = useAuth();
  const toast = useToast();
  const [cur, setCur] = useState(""); const [pw, setPw] = useState(""); const [again, setAgain] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const strength = usePasswordStrength(pw, me ? personalWords(me.email, me.full_name) : []);
  const mismatch = again.length > 0 && again !== pw;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const r = await api<{ other_sessions_ended: number }>("/auth/change-password", { method: "POST", body: { current_password: cur, new_password: pw } });
      setCur(""); setPw(""); setAgain("");
      toast.success(r.other_sessions_ended ? `Password changed. ${r.other_sessions_ended} other session(s) were signed out.` : "Password changed.");
    } catch (e2) { setErr(e2 instanceof ApiError ? e2.message : "Could not change the password."); } finally { setBusy(false); }
  }
  return (
    <Card>
      <CardHeader><div><CardTitle>Password</CardTitle><CardDescription>{me?.last_login_at ? `Last sign-in ${ago(me.last_login_at)}.` : "Choose a strong password you do not use anywhere else."}</CardDescription></div></CardHeader>
      <CardContent>
        <form onSubmit={submit} noValidate className="grid max-w-md gap-4">
          <FormField label="Current password" required error={err}><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => { setCur(e.target.value); setErr(null); }} /></FormField>
          <FormField label="New password" required><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></FormField>
          <PasswordStrengthMeter password={pw} strength={strength} />
          <FormField label="New password again" required error={mismatch ? "The two passwords do not match." : null}><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></FormField>
          <div><Button type="submit" loading={busy} disabled={!cur || !strength.ok || pw !== again}>Change password</Button></div>
        </form>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ two-step verification
function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const toast = useToast();
  const text = `WFX Flow backup codes\nEach code works once.\n\n${codes.join("\n")}\n`;
  return (
    <div className="space-y-4">
      <p className="text-body text-fg-muted">Keep these somewhere safe. If you lose your phone, each code lets you in once. <b className="text-fg">They are shown only now.</b></p>
      <ul className="grid grid-cols-2 gap-2 rounded-ctl border border-line bg-surface-2 p-3 font-mono text-body tracking-wider" aria-label="Backup codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={() => { void navigator.clipboard.writeText(text).then(() => toast.success("Codes copied")); }}><Copy className="size-4" aria-hidden="true" />Copy</Button>
        <Button variant="secondary" size="sm" onClick={() => saveBlob(new Blob([text], { type: "text/plain" }), "wfx-pmo-backup-codes.txt")}><Download className="size-4" aria-hidden="true" />Download</Button>
      </div>
      <Checkbox label="I have saved these codes" checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
      <Button className="w-full" disabled={!saved} onClick={onDone}>Done</Button>
    </div>
  );
}

function SetupDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string } | null>(null);
  const [code, setCode] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const toast = useToast();
  useEffect(() => {
    if (!open) { setSetup(null); setCode(""); setErr(null); setCodes(null); return; }
    api<{ secret: string; otpauth_uri: string }>("/auth/mfa/setup", { method: "POST" }).then(setSetup).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not start the setup."));
  }, [open]);
  async function enable(c: string) {
    setBusy(true); setErr(null);
    try { const r = await api<{ backup_codes: string[] }>("/auth/mfa/enable", { method: "POST", body: { code: c } }); setCodes(r.backup_codes); }
    catch (e) { setErr(e instanceof ApiError ? e.message : "That code did not work."); setCode(""); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (codes && !o) return; onOpenChange(o); }}>
      <DialogContent title={codes ? "Save your backup codes" : "Set up two-step verification"} description={codes ? undefined : "Use an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password."} hideClose={!!codes}>
        {codes ? <BackupCodes codes={codes} onDone={() => { onOpenChange(false); onDone(); }} /> : (
          <div className="space-y-4">
            {err && <p role="alert" className="rounded-ctl border border-danger-line bg-danger-soft px-3 py-2 text-small text-danger">{err}</p>}
            {setup ? (
              <>
                <div className="flex items-center gap-4">
                  <div className="shrink-0 rounded-ctl bg-white p-2.5 shadow-soft" aria-label="QR code for your authenticator app" role="img"><QRCodeSVG value={setup.otpauth_uri} size={148} bgColor="#ffffff" fgColor="#000000" /></div>
                  <div className="min-w-0 space-y-1.5 text-small text-fg-muted"><p>1. Scan the code with your app.</p><p>Cannot scan? Type this key instead:</p>
                    <div className="flex items-center gap-1.5"><code className="break-all rounded bg-surface-2 px-1.5 py-1 font-mono text-caption text-fg">{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
                      <button aria-label="Copy the key" className="rounded p-1 text-fg-subtle hover:text-fg focus-visible:outline-none focus-visible:shadow-glow" onClick={() => { void navigator.clipboard.writeText(setup.secret).then(() => toast.success("Key copied")); }}><Copy className="size-4" /></button></div></div>
                </div>
                <div className="space-y-2"><p className="text-small font-medium text-fg">2. Enter the 6-digit code it shows</p><OtpInput value={code} onChange={setCode} onComplete={(c) => void enable(c)} disabled={busy} invalid={!!err} /></div>
                <Button className="w-full" loading={busy} disabled={code.length < 6} onClick={() => void enable(code)}>Turn on</Button>
              </>
            ) : !err && <p className="py-8 text-center text-body text-fg-subtle">Preparing…</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function PasswordPrompt({ open, onOpenChange, title, description, confirm, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; confirm: string; onConfirm: (password: string) => Promise<void> }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) { setPw(""); setErr(null); } }, [open]);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await onConfirm(pw); onOpenChange(false); } catch (e2) { setErr(e2 instanceof ApiError ? e2.message : "That did not work."); } finally { setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={title} description={description}>
        <form onSubmit={go} className="space-y-4"><FormField label="Your password" error={err} required><Input type="password" autoComplete="current-password" autoFocus value={pw} onChange={(e) => { setPw(e.target.value); setErr(null); }} /></FormField>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" loading={busy} disabled={!pw}>{confirm}</Button></div></form>
      </DialogContent>
    </Dialog>
  );
}

function MfaCard({ autoStart }: { autoStart: boolean }) {
  const { me, reload } = useAuth();
  const toast = useToast();
  const [setup, setSetup] = useState(false);
  const [off, setOff] = useState(false);
  const [regen, setRegen] = useState(false);
  const [fresh, setFresh] = useState<string[] | null>(null);
  useEffect(() => { if (autoStart && me && !me.mfa.enabled) setSetup(true); }, [autoStart, me?.mfa.enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!me) return null;
  const on = me.mfa.enabled;
  return (
    <Card>
      <CardHeader>
        <div><CardTitle className="flex items-center gap-2"><ShieldCheck className="size-5 text-brand-fg" aria-hidden="true" />Two-step verification</CardTitle><CardDescription>A code from your phone as well as your password, so a stolen password alone is not enough.</CardDescription></div>
        <Badge tone={on ? "success" : "neutral"}>{on ? "On" : "Off"}</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {me.mfa.must_enroll && <p role="alert" className="rounded-ctl border border-warning-line bg-warning-soft px-3 py-2 text-small text-warning">Your organisation requires two-step verification for Admin accounts. Set it up to continue using WFX Flow.</p>}
        {on ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setRegen(true)}><KeyRound className="size-4" aria-hidden="true" />New backup codes</Button>
            <Button variant="ghost" onClick={() => setOff(true)} disabled={me.mfa.required}>Turn off</Button>
            {me.mfa.required && <span className="self-center text-caption text-fg-subtle">Required for Admin accounts</span>}
          </div>
        ) : <Button onClick={() => setSetup(true)}>Set up</Button>}
      </CardContent>
      <SetupDialog open={setup} onOpenChange={setSetup} onDone={() => { toast.success("Two-step verification is on."); void reload(); }} />
      <PasswordPrompt open={off} onOpenChange={setOff} title="Turn off two-step verification?" description="Confirm with your password. Signing in will need only your password again." confirm="Turn off"
        onConfirm={async (password) => { await api("/auth/mfa/disable", { method: "POST", body: { password } }); toast.info("Two-step verification is off."); await reload(); }} />
      <PasswordPrompt open={regen} onOpenChange={setRegen} title="Make new backup codes?" description="The old codes stop working. Confirm with your password." confirm="Make new codes"
        onConfirm={async (password) => { const r = await api<{ backup_codes: string[] }>("/auth/mfa/backup-codes", { method: "POST", body: { password } }); setFresh(r.backup_codes); }} />
      <Dialog open={!!fresh} onOpenChange={(o) => { if (!o) setFresh(null); }}><DialogContent title="Your new backup codes" hideClose>{fresh && <BackupCodes codes={fresh} onDone={() => setFresh(null)} />}</DialogContent></Dialog>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ sessions
function SessionsCard() {
  const { logoutAll } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => api<SessionRow[]>("/auth/sessions").then(setRows).catch(() => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  async function end(r: SessionRow) {
    try { await api(`/auth/sessions/${r.id}`, { method: "DELETE" }); toast.success("That device was signed out."); await load(); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Could not sign it out."); }
  }
  return (
    <Card>
      <CardHeader><div><CardTitle>Where you are signed in</CardTitle><CardDescription>Sign out any device you do not recognise.</CardDescription></div><Button variant="secondary" size="sm" onClick={() => setAll(true)}><LogOut className="size-4" aria-hidden="true" />Sign out everywhere</Button></CardHeader>
      <CardContent>
        {rows === null ? <p className="text-body text-fg-subtle">Loading…</p> : rows.length === 0 ? <EmptyState title="No other sessions" /> : (
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              const phone = /phone|tablet/i.test(r.device ?? "");
              return (
                <li key={r.id} className="flex items-center gap-3 py-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-2 text-fg-muted">{phone ? <Smartphone className="size-5" aria-hidden="true" /> : <Laptop className="size-5" aria-hidden="true" />}</span>
                  <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2 text-body font-medium text-fg">{r.device ?? "Unknown device"}{r.current && <Badge tone="brand">This device</Badge>}{r.remember && <Badge>Remembered</Badge>}</div>
                    <div className="text-small text-fg-muted">{r.ip ?? "unknown address"} · active {ago(r.last_seen_at)} · signed in {when(r.created_at)}</div></div>
                  <Button variant="ghost" size="sm" onClick={() => void end(r)}>{r.current ? "Sign out" : "Revoke"}</Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      <ConfirmDialog open={all} onOpenChange={setAll} title="Sign out everywhere?" description="Every device, including this one, is signed out. You will need to sign in again." confirmLabel="Sign out everywhere" destructive onConfirm={async () => { await logoutAll(); }} />
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ history
const flagChip = (h: Hist) => h.flag === "locked" ? <Badge tone="danger">Locked after repeated failures</Badge> : h.new_device ? <Badge tone="warning">New device</Badge> : null;
const COLS: Column<Hist>[] = [
  { key: "at", header: "When", sortValue: (h) => h.at, cell: (h) => <span className="whitespace-nowrap tabular">{when(h.at)}</span> },
  { key: "ok", header: "Result", cell: (h) => h.success ? <Badge tone="success">Signed in</Badge> : <span className="text-danger">{REASON[h.reason ?? ""] ?? "Failed"}</span> },
  { key: "device", header: "Device", cell: (h) => h.device ?? "–" },
  { key: "ip", header: "Address", cell: (h) => <span className="tabular">{h.ip ?? "–"}</span> },
  { key: "flag", header: "Notice", cell: (h) => flagChip(h) ?? <span className="text-fg-subtle">–</span> },
];

function HistoryCard() {
  const [data, setData] = useState<Page<Hist> | null>(null);
  useEffect(() => { api<Page<Hist>>("/auth/login-history?size=50").then(setData).catch(() => setData({ items: [], total: 0, page: 1, size: 50 })); }, []);
  const flagged = data?.items.filter((h) => h.flag).length ?? 0;
  return (
    <Card>
      <CardHeader><div><CardTitle>Sign-in history</CardTitle><CardDescription>Every sign-in and failed attempt on your account.{flagged > 0 ? ` ${flagged} need a look.` : ""}</CardDescription></div></CardHeader>
      <CardContent><DataTable label="Your sign-in history" columns={COLS} rows={data?.items ?? []} rowKey={(h) => h.id} loading={data === null} pageSize={10} maxHeight="24rem" emptyTitle="No sign-ins yet" /></CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ admin
type EffortSettings = { hours_per_day: number; require_logging: boolean; log_back_days: number };
/** App-wide effort settings: how long a man-day is, whether everyone must log time, and how far back they may log it. */
function EffortSettingsCard() {
  const toast = useToast();
  const [saved, setSaved] = useState<EffortSettings | null>(null);
  const [hours, setHours] = useState(""); const [req, setReq] = useState(false); const [back, setBack] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const fill = (s: EffortSettings) => { setSaved(s); setHours(String(s.hours_per_day)); setReq(s.require_logging); setBack(String(s.log_back_days)); };
  useEffect(() => { api<EffortSettings>("/settings/effort").then(fill).catch((e) => setErr(e instanceof ApiError ? e.message : "Could not load the effort settings.")); }, []);
  const h = Number(hours), b = Number(back);
  const hoursErr = hours === "" || !Number.isFinite(h) || h < 1 || h > 24 || (h * 2) % 1 !== 0 ? "Between 1 and 24 hours, in half-hours." : null;
  const backErr = back === "" || !Number.isInteger(b) || b < 0 || b > 365 ? "A whole number of days from 0 to 365." : null;
  const dirty = !!saved && (h !== saved.hours_per_day || req !== saved.require_logging || b !== saved.log_back_days);
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (hoursErr || backErr) return;
    setBusy(true);
    try { fill(await api<EffortSettings>("/settings/effort", { method: "PUT", body: { hours_per_day: h, require_logging: req, log_back_days: b } })); toast.success("Effort settings saved."); }
    catch (e2) { toast.error(e2 instanceof ApiError ? e2.message : "Could not save the effort settings."); } finally { setBusy(false); }
  }
  return (
    <Card>
      <CardHeader><div><CardTitle>Effort and time logging</CardTitle><CardDescription>How effort is counted in man-days across every project. A project can use its own man-day length in Edit project.</CardDescription></div></CardHeader>
      <CardContent>
        {err ? <p role="alert" className="rounded-ctl border border-danger-line bg-danger-soft px-3 py-2 text-small text-danger">{err}</p> : !saved ? <p className="text-body text-fg-subtle">Loading…</p> : (
          <form onSubmit={save} noValidate className="grid max-w-md gap-4">
            <FormField label="Hours in a man-day" required error={hoursErr}><Input type="number" inputMode="decimal" min={1} max={24} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} /></FormField>
            <Switch label="Require everyone to log their time" checked={req} onCheckedChange={setReq} />
            <FormField label="How many days back people can log time" required error={backErr} helper="0 means today only."><Input type="number" inputMode="numeric" min={0} max={365} step={1} value={back} onChange={(e) => setBack(e.target.value)} /></FormField>
            <div><Button type="submit" loading={busy} disabled={!dirty || !!hoursErr || !!backErr}>Save</Button></div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function AdminCard() {
  const toast = useToast();
  const [required, setRequired] = useState<boolean | null>(null);
  const [email, setEmail] = useState(""); const [flagged, setFlagged] = useState(false); const [failures, setFailures] = useState(false);
  const [data, setData] = useState<Page<Hist> | null>(null);
  useEffect(() => { api<{ mfa_required_for_admin: boolean }>("/auth/settings").then((s) => setRequired(s.mfa_required_for_admin)).catch(() => {}); }, []);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const q = new URLSearchParams({ size: "50" }); if (email) q.set("email", email); if (flagged) q.set("only_flagged", "true"); if (failures) q.set("failures_only", "true");
      api<Page<Hist>>(`/auth/login-history/all?${q}`).then(setData).catch(() => setData({ items: [], total: 0, page: 1, size: 50 }));
    }, 250);
    return () => window.clearTimeout(t);
  }, [email, flagged, failures]);
  async function toggle(v: boolean) {
    setRequired(v);
    try { await api("/auth/settings", { method: "PUT", body: { mfa_required_for_admin: v } }); toast.success(v ? "Admins must now use two-step verification." : "Two-step verification is optional for Admins again."); }
    catch (e) { setRequired(!v); toast.error(e instanceof ApiError ? e.message : "Could not save."); }
  }
  const cols: Column<Hist>[] = [{ key: "email", header: "Email", sortValue: (h) => h.email, cell: (h) => h.email }, ...COLS];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><div><CardTitle>Admin controls</CardTitle><CardDescription>Applies to every Admin account.</CardDescription></div></CardHeader>
        <CardContent><Switch label="Require two-step verification for Admin accounts" checked={!!required} disabled={required === null} onCheckedChange={(v) => void toggle(v)} />
          <p className="mt-2 text-caption text-fg-subtle">An Admin without it can only reach this page until they set it up. Default is off.</p></CardContent>
      </Card>
      <EffortSettingsCard />
      <Card>
        <CardHeader><div><CardTitle>All sign-in activity</CardTitle><CardDescription>Everyone, newest first. Failed attempts on unknown addresses are included.</CardDescription></div></CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-4"><div className="w-64"><Input placeholder="Filter by email" aria-label="Filter by email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <Checkbox label="Only flagged" checked={flagged} onCheckedChange={(v) => setFlagged(v === true)} /><Checkbox label="Only failures" checked={failures} onCheckedChange={(v) => setFailures(v === true)} /></div>
          <DataTable label="All sign-in activity" columns={cols} rows={data?.items ?? []} rowKey={(h) => h.id} loading={data === null} pageSize={10} maxHeight="26rem" emptyTitle="Nothing matches" />
        </CardContent>
      </Card>
    </div>
  );
}

export default function Security() {
  const { me } = useAuth();
  const [enroll, setEnroll] = useState(false);
  const [tab, setTab] = useState("mine");
  useEffect(() => { setEnroll(new URLSearchParams(window.location.search).get("enroll") === "1"); }, []);
  return (
    <PageContainer title="Security" description="Your password, two-step verification, the devices you are signed in on, and your sign-in history." breadcrumbs={[{ label: "Account" }, { label: "Security" }]}>
      {(me?.is_admin ?? me?.account_type === "admin") ? (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList aria-label="Security sections"><TabsTrigger value="mine">My security</TabsTrigger><TabsTrigger value="admin">Admin</TabsTrigger></TabsList>
          <TabsContent value="mine"><div className="space-y-4"><PasswordCard /><MfaCard autoStart={enroll} /><SessionsCard /><HistoryCard /></div></TabsContent>
          <TabsContent value="admin"><AdminCard /></TabsContent>
        </Tabs>
      ) : <div className="space-y-4"><PasswordCard /><MfaCard autoStart={enroll} /><SessionsCard /><HistoryCard /></div>}
    </PageContainer>
  );
}
