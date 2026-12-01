"use client";

import { FileUp } from "lucide-react";
import { useState } from "react";
import MasterImport from "@/components/imports/MasterImport";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlays";
import { useAuth } from "@/lib/auth";

/** "Import from Excel" for a master screen: opens the masters importer (template, preview, then save) in a dialog, and refreshes the list when it closes. */
export default function MasterImportButton({ onClosed, label = "Import from Excel" }: { onClosed?: () => void; label?: string }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  if (!can("master:write")) return null;
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}><FileUp className="size-4" aria-hidden="true" />{label}</Button>
      {open && (
        <Dialog open onOpenChange={(o) => { if (!o) { setOpen(false); (onClosed ?? (() => window.location.reload()))(); } }}>
          <DialogContent title="Import masters from Excel" description="Customers, products, locations, departments, people and status words in one file. Download the template, fill it in, check the preview, then save." className="max-h-[92vh] max-w-[min(96vw,64rem)] overflow-y-auto">
            <MasterImport />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
