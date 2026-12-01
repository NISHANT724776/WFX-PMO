/** One colour language for every phase, milestone and stage, so they can be told apart at a glance. */
export type PhaseState = "done" | "in_progress" | "pending" | "not_started" | "overdue";

export const PHASE_STATE: Record<PhaseState, { label: string; color: string; chip: string; edge: string }> = {
  done: { label: "Done", color: "#3e7a5c", chip: "bg-success-soft text-success", edge: "border-l-success" },
  in_progress: { label: "In progress", color: "#2f5a7a", chip: "bg-info-soft text-primary", edge: "border-l-[#2f5a7a]" },
  pending: { label: "Pending", color: "#b0843a", chip: "bg-warning-soft text-warning", edge: "border-l-warning" },
  not_started: { label: "Not started", color: "#7a8090", chip: "bg-surface-2 text-fg-muted", edge: "border-l-line-strong" },
  overdue: { label: "Overdue", color: "#a8403c", chip: "bg-danger-soft text-danger", edge: "border-l-danger" },
};
export const PHASE_ORDER: PhaseState[] = ["done", "in_progress", "pending", "not_started", "overdue"];

/** Done when everything is done; overdue when something is late; in progress once some of it is done; pending when it is the stage being worked on but nothing is done yet; else not started. */
export function phaseState(total: number, done: number, opts: { late?: number; current?: boolean } = {}): PhaseState {
  if (total > 0 && done >= total) return "done";
  if ((opts.late ?? 0) > 0) return "overdue";
  if (done > 0) return "in_progress";
  return opts.current ? "pending" : "not_started";
}
