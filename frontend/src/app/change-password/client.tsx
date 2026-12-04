"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AuthShell, Notice } from "@/components/auth/AuthShell";
import { PasswordStrengthMeter, personalWords, usePasswordStrength } from "@/components/auth/PasswordStrength";
import { Button } from "@/components/ui/button";
import { FormField, Input } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api";
import { homeFor, useAuth } from "@/lib/auth";

/** The screen an admin-created account lands on first: choose your own password before anything else. Also works for anyone who wants to change theirs. */
export default function ChangePassword() {
  const { me, loading, reload, logout } = useAuth();
  const router = useRouter();
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const strength = usePasswordStrength(pw, me ? personalWords(me.email, me.full_name) : []);
  const forced = !!me?.must_change_password;
  const mismatch = again.length > 0 && again !== pw;

  useEffect(() => { if (!loading && !me) router.replace("/login?returnTo=%2Fchange-password"); }, [loading, me, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!strength.ok || pw !== again) return;
    setBusy(true); setErr(null);
    try {
      await api("/auth/change-password", { method: "POST", body: { current_password: cur, new_password: pw } });
      const m = await reload();
      router.replace(m ? homeFor(m.account_type) : "/login");
    } catch (e2) { setErr(e2 instanceof ApiError ? e2.message : "Something went wrong. Try again."); } finally { setBusy(false); }
  }

  if (!me) return <AuthShell title="Change password"><div className="h-40" aria-busy="true" /></AuthShell>;
  return (
    <AuthShell title={forced ? "Choose your own password" : "Change your password"} subtitle={forced ? "Your account was created for you with a temporary password. Choose a new one to continue." : "Other devices signed in to your account will be signed out."}
      banner={forced ? <Notice tone="info">You cannot use WFX Flow until you do this.</Notice> : undefined}
      footer={<button onClick={() => void logout("logout").then(() => router.replace("/login"))} className="inline-flex items-center gap-1.5 font-medium text-fg-muted hover:text-fg"><LogOut className="size-3.5" aria-hidden="true" />Sign out instead</button>}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {err && <Notice tone="danger">{err}</Notice>}
        <FormField label={forced ? "Temporary password" : "Current password"} required><Input type="password" autoComplete="current-password" autoFocus value={cur} onChange={(e) => setCur(e.target.value)} /></FormField>
        <FormField label="New password" required><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></FormField>
        <PasswordStrengthMeter password={pw} strength={strength} />
        <FormField label="Type the new password again" required error={mismatch ? "The two passwords do not match." : null}><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch} /></FormField>
        <Button type="submit" size="lg" variant="gradient" className="w-full" loading={busy} disabled={!cur || !strength.ok || pw !== again}>Save password</Button>
      </form>
    </AuthShell>
  );
}
