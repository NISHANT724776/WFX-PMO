"use client";

import { ArrowLeft, MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AuthShell, Notice } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { EmailInput, FormField } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api";
import { emailField } from "@/lib/validation";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = emailField("Email").safeParse(email);
    if (!v.success) { setErr(v.error.issues[0].message); return; }
    setBusy(true); setErr(null);
    try { await api("/auth/forgot", { method: "POST", body: { email: v.data.toLowerCase() } }); setSent(true); }
    catch (e2) { setErr(e2 instanceof ApiError ? e2.message : "Something went wrong. Try again."); } finally { setBusy(false); }
  }

  return (
    <AuthShell title="Forgot your password?" subtitle="Enter your email and we will send you a link to choose a new one."
      footer={<Link href="/login" className="inline-flex items-center gap-1 font-medium text-brand-fg hover:underline"><ArrowLeft className="size-3.5" aria-hidden="true" />Back to sign in</Link>}>
      {sent ? (
        <div className="wfx-enter space-y-4">
          <span className="grid size-12 place-items-center rounded-full bg-success-soft text-success"><MailCheck className="size-6" aria-hidden="true" /></span>
          <Notice tone="success">If there is an account for <b>{email}</b>, a reset link is on its way. It works once and expires in 30 minutes.</Notice>
          <p className="text-small text-fg-muted">Nothing arrived? Check your spam folder, or ask your administrator for a reset link.</p>
          <Button variant="secondary" onClick={() => setSent(false)}>Use a different email</Button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {err && <Notice tone="danger">{err}</Notice>}
          <FormField label="Email" required><EmailInput autoFocus value={email} onChange={(e) => { setEmail(e.target.value); setErr(null); }} placeholder="you@company.com" /></FormField>
          <Button type="submit" size="lg" variant="gradient" className="w-full" loading={busy}>Send reset link</Button>
        </form>
      )}
    </AuthShell>
  );
}
