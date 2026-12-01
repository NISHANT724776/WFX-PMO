"use client";

import { FileDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { downloadFile } from "@/lib/api";
import { useAuth } from "@/lib/auth";

/** "Export to Excel" for a master: the same layout the importer reads, so an export can be edited and imported back. */
export default function MasterExportButton({ entity, label = "Export to Excel" }: { entity: "customers" | "products" | "locations" | "departments" | "status_configs" | "all"; label?: string }) {
  const { can } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!can("master:read")) return null;
  return (
    <Button variant="secondary" loading={busy} onClick={async () => {
      setBusy(true);
      try { await downloadFile(entity === "all" ? "/master-import/export" : `/master-import/export?entities=${entity}`, `WFX_PMO_${entity}.xlsx`); }
      catch (e) { toast.error(e instanceof Error ? e.message : "Could not export"); }
      finally { setBusy(false); }
    }}><FileDown className="size-4" aria-hidden="true" />{label}</Button>
  );
}
