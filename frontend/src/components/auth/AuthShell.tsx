"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { ThemeToggle } from "@/components/shell/ThemeToggle";

const FEATURES = [
  { title: "Project Planning", text: "Phases, milestones and dependencies in one plan." },
  { title: "Task Management", text: "Owners, notices and escalation that run themselves." },
  { title: "Milestone Tracking", text: "Original, revised and actual dates side by side." },
  { title: "Project Delivery", text: "From blueprint to sign-off, nothing gets lost." },
];
// fixed, so the page renders the same on the server and in the browser
const PARTICLES = [[8, 22, 3, 14, 0], [18, 70, 2, 18, 2], [27, 38, 4, 16, 1], [36, 84, 2, 20, 4], [47, 12, 3, 15, 3], [55, 60, 2, 19, 0], [63, 30, 4, 17, 5], [71, 78, 3, 14, 2], [79, 18, 2, 21, 1], [86, 52, 3, 16, 4], [92, 86, 2, 18, 3], [14, 50, 2, 22, 6], [42, 46, 3, 13, 5], [68, 8, 2, 20, 2]];

/** The logo emblem, as supplied, with a halo, slow arcs, a light sweep and a few points rising from the arrow. Nothing here changes the logo itself. */
function Emblem() {
  return (
    <div className="auth-emblem relative mx-auto grid w-[min(21rem,64%)] place-items-center">
      <span aria-hidden="true" className="auth-halo absolute inset-[-22%] rounded-full" />
      <svg aria-hidden="true" viewBox="0 0 200 200" className="auth-spin absolute inset-[-16%] size-[132%] text-cyan-300/40"><circle cx="100" cy="100" r="96" fill="none" stroke="currentColor" strokeWidth="0.6" strokeDasharray="2 9" /><path d="M100 4 A96 96 0 0 1 196 100" fill="none" stroke="url(#arc)" strokeWidth="1.2" strokeLinecap="round" /><defs><linearGradient id="arc" x1="0" x2="1"><stop offset="0" stopColor="#22d3ee" stopOpacity="0" /><stop offset="1" stopColor="#38bdf8" /></linearGradient></defs></svg>
      <svg aria-hidden="true" viewBox="0 0 200 200" className="auth-spin-rev absolute inset-[-8%] size-[116%] text-sky-300/30"><path d="M4 100 A96 96 0 0 1 100 4" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" /><path d="M196 100 A96 96 0 0 1 100 196" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" /></svg>
      <div className="auth-float relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/wfx-flow-mark.png" alt="WFX Flow" width={640} height={395} fetchPriority="high" className="relative block h-auto w-full select-none drop-shadow-[0_10px_36px_rgba(34,211,238,0.35)]" draggable={false} />
        <span aria-hidden="true" className="auth-sweep pointer-events-none absolute inset-0" />
        {[0, 1, 2, 3].map((i) => <span key={i} aria-hidden="true" className="auth-rise absolute right-[8%] top-[22%] size-1.5 rounded-full bg-cyan-200" style={{ animationDelay: `${i * 0.9}s` }} />)}
      </div>
    </div>
  );
}

/** The brand half: deep navy and indigo, slow light, flowing lines, floating points, the logo, the promise, and four feature cards. Purely decorative: no customer or project data. */
function Hero() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => { const r = el.getBoundingClientRect(); el.style.setProperty("--px", String(Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2)))); el.style.setProperty("--py", String(Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2)))); });
    };
    el.addEventListener("pointermove", move);
    return () => { cancelAnimationFrame(raf); el.removeEventListener("pointermove", move); };
  }, []);
  return (
    <section ref={root} aria-label="WFX Flow" className="auth-hero relative hidden overflow-hidden text-white lg:flex lg:flex-col lg:justify-between">
      <div aria-hidden="true" className="auth-bg absolute inset-0" />
      <div aria-hidden="true" className="auth-layer absolute inset-0" style={{ transform: "translate3d(calc(var(--px,0) * -14px), calc(var(--py,0) * -10px), 0)" }}>
        <span className="auth-blob absolute -left-28 -top-28 size-[34rem] rounded-full bg-[#3b3fd8] opacity-50" />
        <span className="auth-blob auth-blob-b absolute -bottom-36 -right-24 size-[36rem] rounded-full bg-[#0ea5e9] opacity-35" />
        <span className="auth-blob auth-blob-c absolute left-[28%] top-[34%] size-[22rem] rounded-full bg-[#06b6d4] opacity-20" />
      </div>
      <svg aria-hidden="true" viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full opacity-70" style={{ transform: "translate3d(calc(var(--px,0) * 10px), calc(var(--py,0) * 8px), 0)" }}>
        <defs><linearGradient id="fl" x1="0" x2="1"><stop offset="0" stopColor="#22d3ee" stopOpacity="0" /><stop offset="0.5" stopColor="#38bdf8" stopOpacity="0.8" /><stop offset="1" stopColor="#818cf8" stopOpacity="0" /></linearGradient></defs>
        {["M-40 640 C 160 560, 280 760, 460 660 S 720 560, 860 640", "M-40 700 C 140 620, 300 820, 480 720 S 740 620, 860 700", "M-40 330 C 180 250, 300 400, 500 310 S 740 230, 860 300"].map((d, i) => <path key={i} d={d} fill="none" stroke="url(#fl)" strokeWidth={i === 2 ? 0.8 : 1.2} strokeDasharray="6 14" className="auth-flowline" style={{ animationDelay: `${-i * 4}s` }} />)}
        {[[120, 180], [330, 120], [560, 220], [680, 120], [210, 420], [620, 460]].map(([x, y], i, a) => i < a.length - 1 ? <line key={i} x1={x} y1={y} x2={a[i + 1][0]} y2={a[i + 1][1]} stroke="#7dd3fc" strokeOpacity="0.12" strokeWidth="0.7" /> : null)}
        {[[120, 180], [330, 120], [560, 220], [680, 120], [210, 420], [620, 460]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.2" fill="#a5f3fc" opacity="0.5" className="auth-twinkle" style={{ animationDelay: `${i * 0.7}s` }} />)}
        <path d="M80 760 q0 -34 34 -34 q8 -30 42 -26 q30 -22 58 0 q34 -6 38 30 q26 4 24 30 z" fill="none" stroke="#7dd3fc" strokeOpacity="0.18" className="auth-cloud" />
        <path d="M560 120 q0 -26 26 -26 q6 -22 32 -20 q22 -16 44 0 q26 -4 28 22 q20 3 18 24 z" fill="none" stroke="#7dd3fc" strokeOpacity="0.14" className="auth-cloud auth-cloud-b" />
      </svg>
      {PARTICLES.map(([x, y, s, d, delay], i) => <span key={i} aria-hidden="true" className="auth-particle absolute rounded-full bg-cyan-100" style={{ left: `${x}%`, top: `${y}%`, width: s, height: s, animationDuration: `${d}s`, animationDelay: `${-delay * 2}s` }} />)}

      <div className="relative z-10 px-12 pt-14 xl:px-16">
        <div className="auth-in" style={{ animationDelay: "0.25s" }}><Emblem /></div>
        <div className="mx-auto mt-8 max-w-xl text-center">
          <p className="auth-in text-small font-semibold uppercase tracking-[0.42em] text-cyan-200" style={{ animationDelay: "0.5s" }}>WFX Flow</p>
          <p className="auth-in mt-1.5 text-caption font-medium uppercase tracking-[0.32em] text-white/60" style={{ animationDelay: "0.55s" }}>Plan • Manage • Execute • Deliver</p>
          <h2 className="auth-in mt-5 text-[2.15rem] font-semibold leading-[1.12] tracking-tight xl:text-[2.6rem]" style={{ animationDelay: "0.7s" }}>Everything connected. <span className="bg-gradient-to-r from-cyan-200 to-sky-300 bg-clip-text text-transparent">Every milestone moving.</span></h2>
          <p className="auth-in mx-auto mt-3.5 max-w-md text-body text-white/70" style={{ animationDelay: "0.85s" }}>One intelligent workspace to plan projects, manage teams, monitor execution and deliver with confidence.</p>
        </div>
      </div>
      <ul className="relative z-10 mx-auto mb-12 grid w-full max-w-2xl grid-cols-2 gap-3 px-12 xl:px-0">
        {FEATURES.map((f, i) => (
          <li key={f.title} className="auth-in" style={{ animationDelay: `${1 + i * 0.14}s` }}>
            <div className="auth-card h-full rounded-card border border-white/12 bg-white/[0.07] p-4 backdrop-blur-xl" style={{ animationDelay: `${-i * 1.3}s` }}>
              <div className="text-body font-semibold">{f.title}</div>
              <div className="mt-0.5 text-small leading-snug text-white/65">{f.text}</div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The brand mark with the name, for above the form and the small screens. */
function Mark({ className = "" }: { className?: string }) {
  return (
    <Link href="/login" aria-label="WFX Flow" className={`inline-flex items-center gap-2.5 focus-visible:outline-none focus-visible:shadow-glow ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/wfx-flow-mark.png" alt="" width={46} height={28} className="h-7 w-auto" />
      <span className="text-h4 font-semibold tracking-tight text-fg">WFX <span className="text-[#06b6c4]">Flow</span></span>
    </Link>
  );
}

/** Split layout for every sign-in screen: the animated brand half on the left (large screens), the form on the right. */
export function AuthShell({ title, subtitle, children, footer, banner }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode; banner?: React.ReactNode }) {
  return (
    <div className="auth-root grid min-h-screen bg-app text-fg lg:grid-cols-[52fr_48fr]">
      <Hero />
      <main className="auth-panel auth-fade relative flex flex-col justify-center overflow-hidden px-6 py-10 sm:px-12">
        <div aria-hidden="true" className="auth-panel-glow pointer-events-none absolute inset-0" />
        <div className="absolute right-4 top-4 z-10"><ThemeToggle /></div>
        <div className="relative mx-auto w-full max-w-sm">
          <Mark className="mb-8" />
          <h1 className="text-h1 font-semibold">{title}</h1>
          {subtitle && <p className="mt-1.5 text-body text-fg-muted">{subtitle}</p>}
          {banner && <div className="mt-5">{banner}</div>}
          <div className="mt-6">{children}</div>
          {footer && <div className="mt-6 text-small text-fg-muted">{footer}</div>}
          <p className="mt-8 flex items-center gap-2 border-t border-line pt-4 text-caption text-fg-subtle"><span aria-hidden="true" className="size-1.5 rounded-full bg-success" />Secure access to your project workspace.</p>
        </div>
      </main>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warning" | "danger" | "success"; children: React.ReactNode }) {
  const t = { info: "border-info-line bg-info-soft text-info", warning: "border-warning-line bg-warning-soft text-warning", danger: "border-danger-line bg-danger-soft text-danger", success: "border-success-line bg-success-soft text-success" }[tone];
  return <div role={tone === "danger" ? "alert" : "status"} className={`rounded-ctl border px-3.5 py-2.5 text-small ${t}`}>{children}</div>;
}
