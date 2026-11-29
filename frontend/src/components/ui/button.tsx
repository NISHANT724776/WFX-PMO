"use client";

import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { forwardRef } from "react";
import { cn } from "@/lib/cn";

export const buttonStyles = cva(
  [
    "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-btn font-medium",
    "transition-[transform,background-color,border-color,color,box-shadow,filter] duration-[var(--dur-base)] ease-[var(--ease-out)]",
    "hover:-translate-y-px active:translate-y-0 active:scale-[0.98] focus-visible:outline-none focus-visible:shadow-glow motion-reduce:transform-none motion-reduce:transition-none",
    "disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-progress",
  ],
  {
    variants: {
      variant: {
        primary: "bg-brand text-brand-on shadow-soft hover:brightness-110 hover:shadow-btn",
        gradient: "brand-gradient text-brand-on shadow-soft hover:brightness-110 hover:shadow-btn",
        secondary: "bg-surface-2 text-fg hover:bg-brand hover:text-brand-on hover:shadow-btn",
        ghost: "text-fg-muted hover:bg-brand/[0.07] hover:text-fg",
        danger: "bg-danger-solid text-white shadow-soft hover:brightness-110 hover:shadow-btn",
      },
      size: {
        sm: "h-8 px-4 text-small",
        md: "h-10 px-5 text-body",
        lg: "h-12 px-6 text-body",
        icon: "h-10 w-10 !rounded-full",
        "icon-sm": "h-8 w-8 !rounded-full", /* round icon buttons: !important only to beat the shared rounded-btn above */
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonProps = React.ComponentProps<"button"> & VariantProps<typeof buttonStyles> & { loading?: boolean };

/** Primary / secondary / ghost / danger / icon. `loading` shows a spinner, keeps the width and blocks clicks. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ className, variant, size, loading, disabled, children, type = "button", ...rest }, ref) {
  return (
    <button ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={cn(buttonStyles({ variant, size }), className)} {...rest}>
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
});
