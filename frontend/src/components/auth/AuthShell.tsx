"use client";

import { AnimatePresence, m } from "motion/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ThemeToggle } from "@/components/shell/ThemeToggle";

const WORDS = ["Control.", "Plan.", "Assign.", "Execute.", "Track.", "Deliver."];
const CARDS = [
  { label: "Overall progress", value: "68%", hint: "plan tasks done", pos: "left-[6%] top-[14%]", delay: "0s" },
  { label: "Active projects", value: "14", hint: "across 6 customers", pos: "right-[8%] top-[34%]", delay: "-1.2s" },
  { label: "Milestones this month", value: "9", hint: "2 need attention", pos: "left-[16%] bottom-[38%]", delay: "-2.1s" },
];

function Tagline() {
  const [i, setI] = useState(0);
  useEffect(() => { const id = setInterval(() => setI((n) => (n + 1) % WORDS.length), 2200); return () => clearInterval(id); }, []);
  return (
    <p className="text-display font-semibold tracking-tight text-white" aria-label="Control. Plan. Assign. Execute. Track. Deliver.">
      <span className="relative inline-block h-[1.15em] min-w-[5.5ch] overflow-hidden align-bottom" aria-hidden="true">
        <AnimatePresence mode="wait" initial={false}>
          <m.span key={i} initial={{ y: "70%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-70%", opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} className="block">{WORDS[i]}</m.span>
        </AnimatePresence>
      </span>
    </p>
  );
}

/** The branded left half: a slowly drifting gradient mesh, floating glass cards with sample numbers, and the rotating tagline. Decorative only. */
function Hero() {
  return (
    <div aria-hidden="true" className="relative hidden overflow-hidden bg-[#0d1030] lg:block">
      <div className="absolute -left-24 -top-24 size-[34rem] rounded-full bg-[#4f46e5] opacity-60 blur-[110px] motion-safe:animate-[mesh-a_18s_ease-in-out_infinite]" />
      <div className="absolute -bottom-32 right-[-6rem] size-[36rem] rounded-full bg-[#7c3aed] opacity-55 blur-[120px] motion-safe:animate-[mesh-b_22s_ease-in-out_infinite]" />
      <div className="absolute left-[30%] top-[40%] size-[24rem] rounded-full bg-[#0ea5e9] opacity-30 blur-[100px] motion-safe:animate-[mesh-a_26s_ease-in-out_infinite_reverse]" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,transparent,rgba(5,6,20,0.55))]" />
      {CARDS.map((c) => (
        <div key={c.label} style={{ animationDelay: c.delay }} className={`absolute ${c.pos} w-56 rounded-card border border-white/15 bg-white/10 p-4 text-white shadow-modal backdrop-blur-xl motion-safe:animate-[float-soft_6s_ease-in-out_infinite]`}>
          <div className="text-caption text-white/70">{c.label}</div>
          <div className="mt-1 text-h1 font-semibold tabular">{c.value}</div>
          <div className="text-caption text-white/60">{c.hint}</div>
        </div>
      ))}
      <div className="absolute inset-x-0 bottom-0 p-12">
        <div className="mb-3 flex items-center gap-3"><span className="brand-gradient grid size-10 place-items-center rounded-ctl text-h4 font-bold text-white shadow-card">W</span><span className="text-h3 font-semibold text-white">WFX PMO</span></div>
        <Tagline />
        <p className="mt-3 max-w-md text-body text-white/70">One place to plan, deliver, test and sign off every customer project, with every date kept.</p>
      </div>
    </div>
  );
}

/** Split layout for every sign-in screen: branded hero on the left, the form on the right. */
export function AuthShell({ title, subtitle, children, footer, banner }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode; banner?: React.ReactNode }) {
  return (
    <div className="grid min-h-screen bg-app text-fg lg:grid-cols-[1.1fr_1fr]">
      <Hero />
      <main className="relative flex flex-col justify-center px-6 py-10 sm:px-12">
        <div className="absolute right-4 top-4"><ThemeToggle /></div>
        <div className="mx-auto w-full max-w-sm">
          <Link href="/login" className="mb-8 flex items-center gap-2.5 lg:hidden" aria-label="WFX PMO"><span className="brand-gradient grid size-9 place-items-center rounded-ctl font-bold text-brand-on shadow-card">W</span><span className="text-h4 font-semibold">WFX PMO</span></Link>
          <h1 className="text-h1 font-semibold">{title}</h1>
          {subtitle && <p className="mt-1.5 text-body text-fg-muted">{subtitle}</p>}
          {banner && <div className="mt-5">{banner}</div>}
          <div className="mt-6">{children}</div>
          {footer && <div className="mt-6 text-small text-fg-muted">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warning" | "danger" | "success"; children: React.ReactNode }) {
  const t = { info: "border-info-line bg-info-soft text-info", warning: "border-warning-line bg-warning-soft text-warning", danger: "border-danger-line bg-danger-soft text-danger", success: "border-success-line bg-success-soft text-success" }[tone];
  return <div role={tone === "danger" ? "alert" : "status"} className={`rounded-ctl border px-3.5 py-2.5 text-small ${t}`}>{children}</div>;
}
