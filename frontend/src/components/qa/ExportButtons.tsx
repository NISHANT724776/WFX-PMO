"use client";

import { FileSpreadsheet, FileText, Presentation } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { downloadFile, qs } from "@/lib/api";
import { today } from "@/lib/plan";

const FORMATS = [["pdf", "PDF", FileText], ["xlsx", "Excel", FileSpreadsheet], ["pptx", "PowerPoint", Presentation]] as const;

/** Download one of the project reports (the same numbers as the dashboards) as PDF, Excel or PowerPoint. */
export default function ExportButtons({ projectId, report, name }: { projectId: string; report: string; name: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function get(fmt: string) {
    setBusy(fmt);
    try { await downloadFile(`/projects/${projectId}/exports/${report}${qs({ format: fmt, as_of: today() })}`, `${name}.${fmt}`); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not download"); }
    finally { setBusy(null); }
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5 print:hidden" role="group" aria-label="Download">
      <span className="text-small text-fg-muted">Download</span>
      {FORMATS.map(([k, label, I]) => <Button key={k} variant="secondary" size="sm" loading={busy === k} disabled={!!busy} onClick={() => void get(k)}><I className="size-4" aria-hidden="true" />{label}</Button>)}
    </div>
  );
}
