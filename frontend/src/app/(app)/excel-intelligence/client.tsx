"use client";

import { PageHeader } from "@/components/ui";
import MastersSection from "@/components/imports/MastersSection";
import SetupWorkbook from "@/components/imports/SetupWorkbook";
import { useAuth } from "@/lib/auth";

/** One import screen: download the template, upload it, and the project and its masters are built from it. */
export default function ExcelIntelligencePage() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Import from Excel" subtitle="Upload the template and the project is built from it. Customers, products, locations, departments and people are matched to what you already have; anything new is saved as a draft." />
      {can("master:write") ? <div className="space-y-5"><SetupWorkbook /><MastersSection /></div> : <p className="rounded-md border border-dashed border-slate-300 p-6 text-sm text-slate-600">You do not have permission to import. Ask an administrator for the Masters write permission.</p>}
    </>
  );
}
