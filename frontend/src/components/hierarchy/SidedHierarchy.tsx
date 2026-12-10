"use client";

import { Building2, Network } from "lucide-react";
import { useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/navigation";
import OrgCanvas, { type Side } from "./canvas/OrgCanvas";

/**
 * A hierarchy in two tabs: the Customer tab (the customer's own people, top down) and the WFX tab (the WFX people working for it).
 * Used for a project (base /projects/{id}) and for a customer in the Customer Hub (base /support/customers/{id}).
 */
export default function SidedHierarchy({ base, label = "hierarchy" }: { base: string; label?: string }) {
  const [side, setSide] = useState<Side>("customer");
  return (
    <div className="space-y-3">
      <Tabs value={side} onValueChange={(v) => setSide(v as Side)}>
        <TabsList aria-label={`Sides of the ${label}`}>
          <TabsTrigger value="customer" className="inline-flex items-center gap-1.5"><Building2 className="size-4" aria-hidden="true" />Customer</TabsTrigger>
          <TabsTrigger value="wfx" className="inline-flex items-center gap-1.5"><Network className="size-4" aria-hidden="true" />WFX</TabsTrigger>
        </TabsList>
      </Tabs>
      <p className="text-small text-fg-muted">
        {side === "customer"
          ? "The customer's own people, top down. Only this customer's contacts (designation Customer contact) can be placed here."
          : "The WFX people working on it, top down. Customer contacts go on the Customer tab."}
      </p>
      <OrgCanvas base={base} side={side} />
    </div>
  );
}
