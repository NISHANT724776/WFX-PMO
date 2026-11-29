"use client";

import { Bell, Mail, MessageCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

type G = { key: string; label: string; hint: string; locked_app: boolean; app: boolean; email: boolean; whatsapp: boolean };
type S = { groups: G[]; pause_until: string | null; has_whatsapp: boolean };
const CH = [["app", "In the app", Bell], ["email", "E-mail", Mail], ["whatsapp", "WhatsApp", MessageCircle]] as const;

/** Each person chooses what reaches them and where. Work given to me, approvals and delays always show in the app, so nothing important is missed. */
export default function NotificationSettings() {
  const toast = useToast();
  const [s, setS] = useState<S | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => { api<S>("/notifications/settings").then((r) => { setS(r); setDirty(false); }).catch(() => setS(null)); }, []);
  useEffect(() => { load(); }, [load]);
  if (!s) return <Skeleton className="h-48 w-full" />;

  const flip = (key: string, ch: "app" | "email" | "whatsapp") => { setS({ ...s, groups: s.groups.map((g) => (g.key === key ? { ...g, [ch]: !g[ch] } : g)) }); setDirty(true); };
  async function save() {
    if (!s) return;
    setSaving(true);
    try {
      const groups = Object.fromEntries(s.groups.map((g) => [g.key, { app: g.app, email: g.email, whatsapp: g.whatsapp }]));
      const r = await api<S>("/notifications/settings", { method: "PUT", body: { groups, pause_until: s.pause_until || null } });
      setS(r); setDirty(false); toast.success("Your notification settings are saved.");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save"); } finally { setSaving(false); }
  }
  return (
    <section aria-label="Notification settings" className="rounded-card border-[1.5px] border-card-edge bg-surface p-5 shadow-card">
      <h2 className="text-h3 font-semibold">What you hear about, and where</h2>
      <p className="text-small text-fg-muted">Choose for yourself. Work given to you, approvals and delays always show in the app.</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[34rem] text-left">
          <thead><tr className="text-small text-fg-muted"><th className="py-2 pr-3 font-medium">Notification</th>{CH.map(([k, l, I]) => <th key={k} className="w-28 px-2 py-2 text-center font-medium"><span className="inline-flex items-center gap-1"><I className="size-3.5" aria-hidden />{l}</span></th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {s.groups.map((g) => (
              <tr key={g.key}>
                <td className="py-2.5 pr-3"><div className="text-body font-medium">{g.label}</div><div className="text-small text-fg-muted">{g.hint}</div></td>
                {CH.map(([k, l]) => {
                  const off = (k === "app" && g.locked_app) || (k === "whatsapp" && !s.has_whatsapp);
                  return (
                    <td key={k} className="px-2 text-center">
                      <input type="checkbox" role="switch" aria-label={`${g.label}: ${l}`} checked={g[k]} disabled={off} onChange={() => flip(g.key, k)} title={off ? (k === "whatsapp" ? "Add your WhatsApp number to use this" : "Always on") : undefined} className={cn("size-5 accent-[var(--brand)]", off && "opacity-50")} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!s.has_whatsapp && <p className="mt-2 text-small text-fg-muted">To get WhatsApp messages, ask an Admin to add your WhatsApp number to your account.</p>}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-small text-fg-muted">Pause e-mail and WhatsApp until
          <input type="date" value={s.pause_until ?? ""} onChange={(e) => { setS({ ...s, pause_until: e.target.value || null }); setDirty(true); }} className="ml-2 h-10 rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 text-body text-fg" aria-label="Pause until" />
        </label>
        <Button onClick={() => void save()} disabled={!dirty || saving}>{saving ? "Saving…" : "Save settings"}</Button>
      </div>
    </section>
  );
}
