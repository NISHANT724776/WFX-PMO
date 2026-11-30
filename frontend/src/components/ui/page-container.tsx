"use client";

import { m } from "motion/react";
import { cn } from "@/lib/cn";
import { fadeSlide, stagger } from "@/lib/motion";
import { Breadcrumbs, type Crumb } from "./navigation";

/** The standard page: optional breadcrumbs, title, description, actions, and content that enters with a short stagger. */
export function PageContainer({ title, description, actions, breadcrumbs, children, className }: { title: string; description?: string; actions?: React.ReactNode; breadcrumbs?: Crumb[]; children?: React.ReactNode; className?: string }) {
  return (
    <m.div variants={stagger(0.05)} initial="hidden" animate="show" className={cn("mx-auto w-full max-w-[1400px]", className)}>
      <m.header variants={fadeSlide} className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} className="mb-1.5 lg:hidden" /> /* the top bar shows it on wide screens */}
          <h1 className="text-h1 font-semibold text-fg">{title}</h1>
          {description && <p className="mt-1 max-w-2xl text-body text-fg-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </m.header>
      <m.div variants={fadeSlide}>{children}</m.div>
    </m.div>
  );
}

/** A page, or (embedded) the same content without its own title, so two pages can share one screen under tabs. */
export function PageShell({ embedded, ...props }: { embedded?: boolean; title: string; description?: string; actions?: React.ReactNode; breadcrumbs?: Crumb[]; children?: React.ReactNode; className?: string }) {
  if (!embedded) return <PageContainer {...props} />;
  return (
    <div>
      {props.actions && <div className="mb-3 flex flex-wrap items-center justify-end gap-2">{props.actions}</div>}
      {props.description && <p className="mb-3 max-w-2xl text-body text-fg-muted">{props.description}</p>}
      {props.children}
    </div>
  );
}

/** Wrap a list or grid so its direct children (each a <StaggerItem>) enter one after another. */
export function Stagger({ children, className, gap = 0.04 }: { children: React.ReactNode; className?: string; gap?: number }) {
  return <m.div variants={stagger(gap)} initial="hidden" animate="show" className={className}>{children}</m.div>;
}
export function StaggerItem({ children, className }: { children: React.ReactNode; className?: string }) {
  return <m.div variants={fadeSlide} className={className}>{children}</m.div>;
}
