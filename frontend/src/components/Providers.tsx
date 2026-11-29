"use client";

import { domAnimation, LazyMotion, MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/navigation";
import { ThemeProvider } from "@/lib/theme";

/** Theme + motion for the whole app. LazyMotion loads the animation engine on demand; reduced motion is honoured everywhere. */
export default function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <LazyMotion features={domAnimation} strict>
        <MotionConfig reducedMotion="user"><TooltipProvider>{children}</TooltipProvider></MotionConfig>
      </LazyMotion>
    </ThemeProvider>
  );
}
