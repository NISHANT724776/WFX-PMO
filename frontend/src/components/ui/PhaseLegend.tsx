import { PHASE_ORDER, PHASE_STATE } from "@/lib/phase-state";

/** The colours of the phase states, as a small key. */
export default function PhaseLegend({ className = "" }: { className?: string }) {
  return (
    <ul className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-fg-muted ${className}`} aria-label="Colour key">
      {PHASE_ORDER.map((k) => <li key={k} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: PHASE_STATE[k].color }} aria-hidden="true" />{PHASE_STATE[k].label}</li>)}
    </ul>
  );
}
