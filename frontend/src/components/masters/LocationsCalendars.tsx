"use client";

import { useState } from "react";
import MasterExportButton from "@/components/imports/MasterExportButton";
import MasterImportButton from "@/components/imports/MasterImportButton";
import { PageContainer } from "@/components/ui/page-container";
import { cn } from "@/lib/cn";
import CalendarsPage from "./CalendarsPage";
import LocationsPage from "./LocationsPage";

type Tab = "locations" | "calendars";

/** Locations and the working calendars that belong to them, as one master screen with two tabs. */
export default function LocationsCalendars({ initial = "locations" }: { initial?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial);
  const pick = (t: Tab) => { setTab(t); try { window.history.replaceState(null, "", `/masters/${t}`); } catch { /* the address is only a convenience */ } };
  return (
    <PageContainer title="Locations & calendars" description="Where work happens, and the weekly offs and holidays that decide what a working day is. Each project uses one calendar." breadcrumbs={[{ label: "Masters", href: "/masters" }, { label: "Locations & calendars" }]} actions={<><MasterExportButton entity="locations" /><MasterImportButton /></>}>
      <div className="mb-4 inline-flex rounded-lg bg-surface-2 p-0.5" role="tablist" aria-label="Locations and calendars">
        {([["locations", "Locations"], ["calendars", "Calendars"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => pick(k)} className={cn("w-32 rounded-md border border-transparent py-1.5 text-center text-small font-medium transition-colors duration-150", tab === k ? "bg-surface text-primary shadow-sm" : "text-fg-muted hover:text-fg")}>{l}</button>
        ))}
      </div>
      {tab === "locations" ? <LocationsPage embedded /> : <CalendarsPage embedded />}
    </PageContainer>
  );
}
