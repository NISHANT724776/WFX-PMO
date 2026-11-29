import type { Transition, Variants } from "motion/react";

/** Motion tokens. Durations and easings mirror tokens.css; springs exist only here. Animate transform and opacity only. */
export const dur = { fast: 0.12, base: 0.2, slow: 0.3 } as const;
export const ease = {
  out: [0.22, 1, 0.36, 1],
  inOut: [0.65, 0, 0.35, 1],
  emphasized: [0.2, 0, 0, 1],
} as const;
export const spring = {
  gentle: { type: "spring", stiffness: 170, damping: 22, mass: 1 },
  snappy: { type: "spring", stiffness: 420, damping: 32, mass: 0.9 },
  bouncy: { type: "spring", stiffness: 320, damping: 15, mass: 0.9 },
} as const satisfies Record<string, Transition>;

export const fadeSlide: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: dur.slow, ease: ease.out } },
};
export const fade: Variants = { hidden: { opacity: 0 }, show: { opacity: 1, transition: { duration: dur.base } } };
export const scaleFade: Variants = {
  hidden: { opacity: 0, scale: 0.96, y: 6 },
  show: { opacity: 1, scale: 1, y: 0, transition: { duration: dur.base, ease: ease.out } },
  exit: { opacity: 0, scale: 0.97, transition: { duration: dur.fast } },
};
/** Parent that staggers its children in (lists, card grids). */
export const stagger = (gap = 0.04): Variants => ({ hidden: {}, show: { transition: { staggerChildren: gap, delayChildren: 0.02 } } });
