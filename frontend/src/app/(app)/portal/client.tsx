"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/display";
import { PageContainer } from "@/components/ui/page-container";
import { EmptyState } from "@/components/ui/states";
import { api, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";

/** Customer portal: a placeholder until the customer-facing screens are designed. It already lists the projects this customer can open. */
export default function Portal() {
  const { me } = useAuth();
  const [projects, setProjects] = useState<Row[] | null>(null);
  useEffect(() => { api<Page<Row>>("/projects?size=50").then((p) => setProjects(p.items)).catch(() => setProjects([])); }, []);
  return (
    <PageContainer title={me?.customer ? `Welcome, ${me.customer.name}` : "Customer portal"} description="Your projects with WFX. A fuller view for customers is coming soon." breadcrumbs={[{ label: "Portal" }]}>
      {projects === null ? <p className="text-body text-fg-subtle">Loading…</p> : projects.length === 0 ? (
        <Card><EmptyState title="No projects yet" description="When WFX shares a project with you it appears here." /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <Link key={p.id} href={`/projects/${p.id}`} className="rounded-card focus-visible:outline-none focus-visible:shadow-glow">
              <Card interactive>
                <CardHeader><div><CardTitle>{String(p.code)}</CardTitle><CardDescription>{String(p.name)}</CardDescription></div></CardHeader>
                <CardContent className="text-small text-fg-muted">{String(p.status)}{p.current_stage ? ` · ${String(p.current_stage)}` : ""}</CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </PageContainer>
  );
}
