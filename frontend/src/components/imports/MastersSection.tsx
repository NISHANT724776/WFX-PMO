"use client";

import Link from "next/link";
import MasterExportButton from "./MasterExportButton";
import MasterImportButton from "./MasterImportButton";

const ROWS = [["customers", "Customers"], ["products", "Products"], ["locations", "Locations"], ["departments", "Departments"], ["status_configs", "Status words"]] as const;

/** Masters in bulk from the same screen: export any master to Excel, or import them (new records are saved as drafts for review). */
export default function MastersSection() {
  return (
    <section aria-label="Masters" className="rounded-card border-[1.5px] border-card-edge bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-h3 font-semibold">Masters: import and export</h3>
          <p className="mt-1 max-w-2xl text-small text-fg-muted">Customers, products, locations, departments and status words in Excel. Import a master file here and the new records are saved as drafts; approve them under <Link href="/masters/drafts" className="font-medium text-primary underline">Masters, Drafts</Link>.</p>
        </div>
        <div className="flex flex-wrap gap-2"><MasterExportButton entity="all" label="Export all masters" /><MasterImportButton label="Import masters (as drafts)" /></div>
      </div>
      <ul className="mt-3 flex flex-wrap gap-2" aria-label="Export one master">{ROWS.map(([k, l]) => <li key={k}><MasterExportButton entity={k} label={l} /></li>)}</ul>
    </section>
  );
}
