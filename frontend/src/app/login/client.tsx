"use client";

import { AlertTriangle, ArrowLeft, Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthShell, Notice } from "@/components/auth/AuthShell";
import { OtpInput } from "@/components/auth/OtpInput";
import { Button } from "@/components/ui/button";
import { Checkbox, EmailInput, FormField, Input } from "@/components/ui/form";
import { ApiError } from "@/lib/api";
import { homeFor, safeReturn, useAuth } from "@/lib/auth";
import { emailField } from "@/lib/validation";

const REASONS: Record<string, { tone: "info" | "warning"; text: string }> = {
  idle: { tone: "warning", text: "You were signed out after a period of inactivity. Sign in to continue." },
  session_expired: { tone: "info", text: "Your session has ended. Please sign in again." },
  expired: { tone: "info", text: "Your session has ended. Please sign in again." },
  revoked: { tone: "info", text: "This session was signed out from another device." },
  signed_out_elsewhere: { tone: "info", text: "You signed out in another tab." },
  reuse: { tone: "warning", text: "This sign-in was used twice and was ended for your safety. Please sign in again." },
  inactive: { tone: "warning", text: "This account is not active. Contact your administrator." },
  invalid: { tone: "info", text: "Please sign in again." },
  logout: { tone: "info", text: "You have been signed out." },
  reset: { tone: "info", text: "Your password was changed. Sign in with the new one." },
};

export default function LoginPage() {
  const router = useRouter();
  const { me, loading, login, verifyMfa, endReason } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shaking, setShaking] = useState(false);
  const shake = () => { setShaking(true); window.setTimeout(() => setShaking(false), 400); };
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);
  const [backupCode, setBackupCode] = useState("");
  const [query, setQuery] = useState<{ returnTo: string | null; reason: string | null }>({ returnTo: null, reason: null });

  useEffect(() => { const q = new URLSearchParams(window.location.search); setQuery({ returnTo: q.get("returnTo"), reason: q.get("reason") }); }, []);

  // signed in already (or just now, in this tab or another): go where this account type belongs
  useEffect(() => {
    if (loading || !me) return;
    router.replace(me.must_change_password ? "/change-password" : (safeReturn(query.returnTo) ?? homeFor(me.account_type)));
  }, [me, loading, query.returnTo, router]);

  const reason = REASONS[query.reason ?? ""] ?? (endReason ? REASONS[endReason] : undefined);
  const fail = (e: unknown) => {
    setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
    shake();
  };

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    const v = emailField("Email").safeParse(email);
    if (!v.success) { setEmailErr(v.error.issues[0].message); shake(); return; }
    if (!password) { setError("Enter your password."); shake(); return; }
    setBusy(true); setError(null);
    try {
      const r = await login(v.data.toLowerCase(), password, remember);
      if ("mfaTicket" in r) { setTicket(r.mfaTicket); setCode(""); }
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function verify(proof: { code?: string; backup_code?: string }) {
    if (!ticket) return;
    setBusy(true); setError(null);
    try { await verifyMfa(ticket, proof); }
    catch (e) { fail(e); setCode(""); } finally { setBusy(false); }
  }

  if (ticket) {
    return (
      <AuthShell title="Check your authenticator" subtitle={backup ? "Enter one of your backup codes. Each works once." : "Enter the 6-digit code from your authenticator app."}>
        <div className={shaking ? "animate-shake" : undefined}>
          {error && <div className="mb-4"><Notice tone="danger">{error}</Notice></div>}
          {backup ? (
            <form onSubmit={(e) => { e.preventDefault(); void verify({ backup_code: backupCode }); }} className="space-y-4">
              <FormField label="Backup code"><Input autoFocus value={backupCode} onChange={(e) => setBackupCode(e.target.value)} placeholder="xxxxx-xxxxx" autoComplete="off" spellCheck={false} className="font-mono tracking-wider" /></FormField>
              <Button type="submit" className="w-full" size="lg" loading={busy} disabled={backupCode.trim().length < 8}>Verify</Button>
            </form>
          ) : (
            <div className="space-y-5">
              <OtpInput value={code} onChange={setCode} onComplete={(c) => void verify({ code: c })} disabled={busy} invalid={!!error} />
              <Button className="w-full" size="lg" loading={busy} disabled={code.length < 6} onClick={() => void verify({ code })}>Verify</Button>
            </div>
          )}
        </div>
        <div className="mt-5 flex items-center justify-between text-small">
          <button className="font-medium text-brand-fg hover:underline focus-visible:outline-none focus-visible:shadow-glow" onClick={() => { setBackup((b) => !b); setError(null); }}>{backup ? "Use my authenticator app" : "Use a backup code"}</button>
          <button className="inline-flex items-center gap-1 text-fg-muted hover:text-fg" onClick={() => { setTicket(null); setError(null); setPassword(""); }}><ArrowLeft className="size-3.5" aria-hidden="true" />Back</button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to continue to your WFX Flow workspace." banner={reason ? <Notice tone={reason.tone}>{reason.text}</Notice> : undefined}
      footer={<span>Trouble signing in? Ask your administrator, or use <Link href="/forgot-password" className="font-medium text-brand-fg hover:underline">forgot password</Link>.</span>}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className={shaking ? "animate-shake space-y-4" : "space-y-4"}>
          {error && <Notice tone="danger">{error}</Notice>}
          <FormField label="Email" error={emailErr} required>
            <EmailInput autoFocus autoComplete="username" value={email} onChange={(e) => { setEmail(e.target.value); setEmailErr(null); }} onBlur={() => { if (email) { const v = emailField("Email").safeParse(email); setEmailErr(v.success ? null : v.error.issues[0].message); } }} placeholder="you@company.com" />
          </FormField>
          <FormField label="Password" required>
            <div className="relative">
              <Input type={show ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => { setPassword(e.target.value); setError(null); }}
                onKeyUp={(e) => setCaps(e.getModifierState("CapsLock"))} onKeyDown={(e) => setCaps(e.getModifierState("CapsLock"))} onBlur={() => setCaps(false)} className="pr-10" aria-describedby={caps ? "caps-warning" : undefined} />
              <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show} className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-fg-subtle transition-colors hover:text-fg focus-visible:outline-none focus-visible:shadow-glow">
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {caps && <p id="caps-warning" role="status" className="mt-1.5 flex items-center gap-1.5 text-caption font-medium text-warning"><AlertTriangle className="size-3.5" aria-hidden="true" />Caps Lock is on</p>}
          </FormField>
        </div>
        <div className="flex items-center justify-between">
          <Checkbox label="Remember this device" checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
          <Link href="/forgot-password" className="text-small font-medium text-brand-fg hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" size="lg" variant="gradient" className="w-full transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:shadow-pop active:translate-y-0 active:scale-[0.99]" loading={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        {remember && <p className="text-caption text-fg-subtle">Only tick this on a device you trust. You stay signed in for up to 7 days.</p>}
      </form>
    </AuthShell>
  );
}
