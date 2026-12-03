"use client";

import { useEffect, useState } from "react";
import { Input, Select } from "@/components/ui";
import { api, qs } from "@/lib/api";

type Opt = { id: string; title: string; phase_name?: string | null };

/** Pick a plan task by typing part of its title. Shows the task already chosen, and can clear it. */
export default function TaskPicker({ projectId, value, onChange, disabled }: { projectId: string; value: string; onChange: (id: string) => void; disabled?: boolean }) {
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<Opt[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => {
    if (!value) { setCurrent(null); return; }
    api<Opt>(`/projects/${projectId}/work-items/${value}`).then((w) => setCurrent(w.title)).catch(() => setCurrent("(task not found)"));
  }, [projectId, value]);
  useEffect(() => {
    if (q.trim().length < 2) { setOptions([]); return; }
    const h = setTimeout(() => api<{ items: Opt[] }>(`/projects/${projectId}/work-items${qs({ q: q.trim(), size: 25 })}`).then((r) => setOptions(r.items)).catch(() => setOptions([])), 200);
    return () => clearTimeout(h);
  }, [q, projectId]);
  if (disabled) return <p className="py-1.5 text-sm text-fg">{current ?? <span className="text-fg-muted">No task</span>}</p>;
  return (
    <div className="space-y-1.5">
      {value && <p className="flex items-center gap-2 text-sm"><span className="min-w-0 flex-1 truncate text-fg">{current ?? "…"}</span><button type="button" className="text-xs text-fg-muted underline" onClick={() => onChange("")}>Unlink</button></p>}
      <div className="flex gap-2">
        <Input aria-label="Search plan tasks" placeholder={value ? "Change: type 2+ letters" : "Type 2+ letters of a task"} value={q} onChange={(e) => setQ(e.target.value)} />
        {options.length > 0 && (
          <Select aria-label="Plan task" value="" onChange={(e) => { if (e.target.value) { onChange(e.target.value); setQ(""); setOptions([]); } }} className="max-w-56">
            <option value="">{options.length} found…</option>
            {options.map((o) => <option key={o.id} value={o.id}>{o.title.slice(0, 70)}{o.phase_name ? ` · ${o.phase_name}` : ""}</option>)}
          </Select>
        )}
      </div>
    </div>
  );
}
