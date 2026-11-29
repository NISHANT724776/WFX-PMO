"use client";

import { m } from "motion/react";
import { dur, ease } from "@/lib/motion";

/** New page content fades and slides up on every route change. Enter only: exit animations are unreliable with the App Router,
 *  and the thin gradient bar at the top already signals navigation. Reduced motion turns the slide off (MotionConfig). */
export function PageTransition({ path, children }: { path: string; children: React.ReactNode }) {
  return (
    <m.div key={path} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.slow, ease: ease.out }}>
      {children}
    </m.div>
  );
}
