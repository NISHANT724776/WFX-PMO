"use client";

import { Bell, Zap } from "lucide-react";
import RulesTab from "@/components/project/RulesTab";
import SidedHierarchy from "./SidedHierarchy";

/**
 * Project → Hierarchy. The project's own tree is the hierarchy: who works on the project, who gives work to whom, where late work goes, who is
 * management and who is on the customer side all follow it. The project's automation rules live here too.
 */
export default function ProjectHierarchyTab({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-8">
      <section aria-labelledby="pt-title" className="space-y-2">
        <div>
          <h2 id="pt-title" className="text-h3 font-semibold">Project hierarchy</h2>
          <p className="text-small text-fg-muted">The tree (solid lines) is the hierarchy. Dashed lines are other relationships: membership in a second team, dotted-line reporting, collaboration. Moving boxes never changes who reports to whom. Changes save by themselves.</p>
        </div>
        <SidedHierarchy base={`/projects/${projectId}`} label="project hierarchy" />
      </section>

      <section aria-labelledby="ph-esc" className="mx-auto max-w-3xl rounded-card border border-line bg-surface p-4">
        <h2 id="ph-esc" className="flex items-center gap-2 text-h3 font-semibold"><Bell className="size-5 text-primary" aria-hidden="true" />How the tree is used</h2>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-body text-fg-muted">
          <li>Everyone placed in the tree can open the project and be given work. A person gives work to the people below them.</li>
          <li>When a task runs late, it goes to the nearest person above the one holding it, who gets a notification and an e-mail and takes the task; the earlier owner stays on it as a helper. If it is still late after the wait, it moves up again, until it reaches the top of the branch.</li>
          <li>The person at the top of each branch is its management: they get the weekly management project review.</li>
          <li>People on the Customer tab (and under a box that is a customer team of the Hierarchy master) are the customer side: they get the weekly customer update and the customer&apos;s delay notices.</li>
        </ul>
      </section>

      <section aria-labelledby="ph-rules">
        <h2 id="ph-rules" className="mb-1 flex items-center gap-2 text-h3 font-semibold"><Zap className="size-5 text-primary" aria-hidden="true" />Automation rules</h2>
        <p className="mb-3 text-small text-fg-muted">&ldquo;When this happens, do that.&rdquo; Rules run by themselves when a task changes and never block the change.</p>
        <RulesTab projectId={projectId} />
      </section>
    </div>
  );
}
