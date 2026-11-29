"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthShell, Notice } from "@/components/auth/AuthShell";
import { PasswordStrengthMeter, usePasswordStrength } from "@/components/auth/PasswordStrength";
import { Button } from "@/components/ui/button";
import { FormField, Input } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api";

export default function ResetPassword() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [dead, setDead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const strength = usePasswordStrength(pw);

  useEffect(() => { setToken(new URLSearchParams(window.location.search).get("token") ?? ""); }, []);
  useEffect(() => { if (done) { const t = window.setTimeout(() => router.replace("/login?reason=reset"), 2500); return () => window.clearTimeout(t); } }, [done, router]);

  const mismatch = again.length > 0 && again !== pw;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!strength.ok || pw !== again) return;
    setBusy(true); setErr(null);
    try { await api("/auth/reset", { method: "POST", body: { token, new_password: pw } }); setDone(true); }
    catch (e2) {
      if (e2 instanceof ApiError && e2.status === 400) setDead(true); else setErr(e2 instanceof ApiError ? e2.message : "Something went wrong. Try again.");
    } finally { setBusy(false); }
  }

  if (token === null) return <AuthShell title="Choose a new password"><div className="h-40" aria-busy="true" /></AuthShell>;

  if (done) {
    return (
      <AuthShell title="Password changed">
        <div className="wfx-enter space-y-4"><span className="grid size-12 place-items-center rounded-full bg-success-soft text-success"><CheckCircle2 className="size-6" aria-hidden="true" /></span>
          <p className="text-body text-fg-muted">All your other sessions were signed out. Taking you to the sign-in page…</p>
          <Link href="/login?reason=reset" className="inline-block text-small font-medium text-brand-fg hover:underline">Sign in now</Link></div>
      </AuthShell>
    );
  }

  if (!token || dead) {
    return (
      <AuthShell title="This link is not valid" subtitle="Reset links work once and expire after 30 minutes.">
        <Notice tone="warning">Ask for a new link and use it right away.</Notice>
        <div className="mt-5 flex gap-2"><Link href="/forgot-password" className="inline-flex h-10 items-center rounded-ctl bg-brand px-4 text-body font-medium text-brand-on hover:brightness-110">Get a new link</Link><Link href="/login" className="inline-flex h-10 items-center rounded-ctl px-4 text-body text-fg-muted hover:bg-surface-2">Back to sign in</Link></div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password" subtitle="Pick something only you would think of. A few unrelated words make a strong one.">
      <form onSubmit={submit} noValidate className="space-y-4">
        {err && <Notice tone="danger">{err}</Notice>}
        <FormField label="New password" required><Input type="password" autoComplete="new-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></FormField>
        <PasswordStrengthMeter password={pw} strength={strength} />
        <FormField label="Type it again" required error={mismatch ? "The two passwords do not match." : null}><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch} /></FormField>
        <Button type="submit" size="lg" variant="gradient" className="w-full" loading={busy} disabled={!strength.ok || pw !== again}>Change password</Button>
      </form>
    </AuthShell>
  );
}
