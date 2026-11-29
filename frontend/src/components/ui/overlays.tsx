"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import { AlertTriangle, X } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { Button } from "./button";

const overlay = "fixed inset-0 z-[var(--z-overlay)] bg-[var(--overlay)] backdrop-blur-[4px] data-[state=open]:animate-[overlay-in_var(--dur-base)_ease-out] data-[state=closed]:animate-[overlay-out_var(--dur-fast)_ease-in]";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

function Close() {
  return (
    <DialogPrimitive.Close aria-label="Close" className="absolute right-4 top-4 grid size-9 place-items-center rounded-full text-fg-subtle transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-glow">
      <X className="size-4" />
    </DialogPrimitive.Close>
  );
}

/** Centered modal: scales and fades in (transform + opacity only). Focus is trapped and returned by Radix; Escape closes. */
export function DialogContent({ title, description, className, children, hideClose }: { title: string; description?: string; className?: string; children?: React.ReactNode; hideClose?: boolean }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={overlay} />
      <DialogPrimitive.Content aria-describedby={description ? undefined : undefined} className={cn("fixed left-1/2 top-1/2 z-[var(--z-modal)] flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col rounded-sheet border-[1.5px] border-card-edge bg-elevated p-6 text-fg shadow-modal sm:p-[30px] focus-visible:outline-none data-[state=open]:animate-[dialog-in_var(--dur-slow)_var(--ease-out)] data-[state=closed]:animate-[dialog-out_var(--dur-fast)_ease-in]", className)}>
        <div className="shrink-0">
          <DialogPrimitive.Title className="pr-10 text-h2 font-semibold">{title}</DialogPrimitive.Title>
          {description ? <DialogPrimitive.Description className="mt-1 text-body text-fg-muted">{description}</DialogPrimitive.Description> : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
        </div>
        <div className="-mx-1 mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 pb-1">{children}</div>
        {!hideClose && <Close />}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** Slide-over from the right (or left). The slide uses a spring-shaped easing curve, so it settles with a small overshoot. */
export function Drawer({ open, onOpenChange, title, description, side = "right", width = "max-w-md", children, footer }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; side?: "left" | "right"; width?: string; children?: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={overlay} />
        <DialogPrimitive.Content
          className={cn("fixed inset-y-0 z-[var(--z-modal)] flex w-full flex-col border-line bg-elevated text-fg shadow-modal focus-visible:outline-none", width, side === "right" ? "right-0 border-l data-[state=open]:animate-[drawer-in-right_380ms_linear(0,0.35,0.78,1.03,1.05,1.02,1)] data-[state=closed]:animate-[drawer-out-right_160ms_ease-in]" : "left-0 border-r data-[state=open]:animate-[drawer-in-left_380ms_linear(0,0.35,0.78,1.03,1.05,1.02,1)] data-[state=closed]:animate-[drawer-out-left_160ms_ease-in]")}
        >
          <div className="border-b border-line px-5 py-4 pr-12">
            <DialogPrimitive.Title className="text-h3 font-semibold">{title}</DialogPrimitive.Title>
            {description ? <DialogPrimitive.Description className="mt-0.5 text-small text-fg-muted">{description}</DialogPrimitive.Description> : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
          <Close />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </Dialog>
  );
}

/** "Are you sure?" with a clear consequence. The confirm button shows a spinner while an async action runs. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", cancelLabel = "Cancel", destructive, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean; onConfirm: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent title={title} className="max-w-md" hideClose>
        <div className="flex gap-3">
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", destructive ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}><AlertTriangle className="size-5" /></span>
          <p className="text-body text-fg-muted">{description}</p>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>{cancelLabel}</Button>
          <Button variant={destructive ? "danger" : "primary"} loading={busy} onClick={async () => { setBusy(true); try { await onConfirm(); onOpenChange(false); } finally { setBusy(false); } }}>{confirmLabel}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
