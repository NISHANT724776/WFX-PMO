"use client";

import { useEffect, useState } from "react";
import { Button, Label, Select } from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { DELIVERY_KINDS as KINDS } from "@/lib/records";
import RecordsTab, { LinkSuggestions } from "./RecordsTab";

export default function DeliveryTab({ projectId, onChanged, initialKind }: { projectId: string; onChanged: () => void; initialKind?: string }) {
  const { can } = useAuth();
  const [kind, setKind] = useState(KINDS.some((k) => k.slug === initialKind) ? initialKind! : KINDS[0].slug);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [suggest, setSuggest] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    KINDS.forEach((k) => api<Page<unknown>>(`/projects/${projectId}/records/${k.slug}${qs({ size: 1 })}`).then((p) => setCounts((c) => ({ ...c, [k.slug]: p.total }))).catch(() => {}));
  }, [projectId, tick]);
  const cfg = KINDS.find((k) => k.slug === kind)!;
  const changed = () => { setTick((t) => t + 1); onChanged(); };

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Label text="View"><Select aria-label="Delivery view" value={kind} onChange={(e) => setKind(e.target.value)}>{KINDS.map((k) => <option key={k.slug} value={k.slug}>{k.label}{counts[k.slug] !== undefined ? ` (${counts[k.slug]})` : ""}</option>)}</Select></Label>
        {can("projects:read") && <Button variant="ghost" onClick={() => setSuggest(true)}>Suggested links</Button>}
      </div>
      <RecordsTab key={cfg.slug} projectId={projectId} cfg={cfg} onChanged={changed} />
      {suggest && <LinkSuggestions projectId={projectId} onClose={() => setSuggest(false)} onChanged={changed} />}
    </>
  );
}
