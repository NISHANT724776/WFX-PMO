"use client";

import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as RadioPrimitive from "@radix-ui/react-radio-group";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Command } from "cmdk";
import { CalendarDays, Check, CheckCircle2, ChevronDown, ChevronsUpDown, XCircle } from "lucide-react";
import { cloneElement, forwardRef, isValidElement, useId, useState } from "react";
import { z } from "zod";
import { cn } from "@/lib/cn";

const control =
  "w-full rounded-ctl border-[1.5px] bg-surface-2 px-4 text-body text-fg placeholder:text-fg-subtle " +
  "transition-[border-color,box-shadow,background-color] duration-[var(--dur-base)] hover:border-fg-subtle " +
  "focus-visible:outline-none focus-visible:border-focus focus-visible:shadow-glow " +
  "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-fg-subtle disabled:opacity-70 " +
  "aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--danger)_25%,transparent)]";
const ok = "border-line-strong";

export const Input = forwardRef<HTMLInputElement, React.ComponentProps<"input">>(function Input({ className, ...p }, ref) {
  return <input ref={ref} {...p} className={cn(control, ok, "h-10", className)} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(function Textarea({ className, rows = 3, ...p }, ref) {
  return <textarea ref={ref} rows={rows} {...p} className={cn(control, ok, "min-h-24 resize-y py-3", className)} />;
});

/** Label, helper text and inline error. The label is tied to the control (click the label to focus it), the helper and the error are
 *  linked with aria-describedby, and the error animates in with a short shake and is announced to screen readers.
 *  Pass a single control as the child; its id is set for you unless it already has one. */
export function FormField({ label, helper, error, required, htmlFor, className, children }: { label: string; helper?: string; error?: string | null; required?: boolean; htmlFor?: string; className?: string; children: React.ReactNode }) {
  const auto = useId();
  const child = isValidElement<Record<string, unknown>>(children) ? children : null;
  const id = htmlFor ?? (child?.props.id as string | undefined) ?? auto;
  const note = error ? `${id}-err` : helper ? `${id}-help` : undefined;
  const control = child
    ? cloneElement(child, { id, "aria-describedby": note, "aria-invalid": error ? true : child.props["aria-invalid"], "aria-required": required || undefined })
    : children;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block text-small font-medium text-fg-muted">
        {label}
        {required && <span className="ml-0.5 text-danger" aria-hidden="true">*</span>}
      </label>
      {control}
      {error ? (
        <p key={error} id={`${id}-err`} role="alert" className="animate-shake text-caption font-medium text-danger">{error}</p>
      ) : helper ? (
        <p id={`${id}-help`} className="text-caption text-fg-subtle">{helper}</p>
      ) : null}
    </div>
  );
}

const EMAIL = z.string().trim().email();
/** Email field with a live valid / invalid indicator (shows after the user has typed something). */
export const EmailInput = forwardRef<HTMLInputElement, React.ComponentProps<"input">>(function EmailInput({ className, value, defaultValue, onChange, ...p }, ref) {
  const [inner, setInner] = useState(String(defaultValue ?? ""));
  const text = String(value ?? inner);
  const state = text.trim() === "" ? "idle" : EMAIL.safeParse(text).success ? "valid" : "invalid";
  return (
    <div className="relative">
      <Input
        ref={ref} type="email" inputMode="email" autoComplete="email" spellCheck={false}
        aria-invalid={state === "invalid" || p["aria-invalid"] ? true : undefined}
        value={value} defaultValue={defaultValue}
        onChange={(e) => { setInner(e.target.value); onChange?.(e); }}
        className={cn("pr-9", className)} {...p}
      />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" role="img" aria-label={state === "valid" ? "Valid email" : state === "invalid" ? "Invalid email" : undefined}>
        {state === "valid" && <CheckCircle2 className="size-4 text-success" />}
        {state === "invalid" && <XCircle className="size-4 text-danger" />}
      </span>
    </div>
  );
});

/* ------------------------------------------------------------------------------------------------ select (Radix) */
export type Option = { value: string; label: string; disabled?: boolean };
export function Select({ value, onValueChange, options, placeholder = "Select…", disabled, invalid, id, className, "aria-label": ariaLabel }: { value?: string; onValueChange?: (v: string) => void; options: Option[]; placeholder?: string; disabled?: boolean; invalid?: boolean; id?: string; className?: string; "aria-label"?: string }) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger id={id} aria-label={ariaLabel} aria-invalid={invalid || undefined} className={cn(control, ok, "flex h-10 items-center justify-between gap-2 data-[placeholder]:text-fg-subtle", className)}>
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon><ChevronDown className="size-4 text-fg-subtle" /></SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={6} className="z-[var(--z-modal)] max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-pop border border-line bg-elevated p-1 text-fg shadow-pop data-[state=open]:animate-[pop-in_var(--dur-base)_var(--ease-out)] data-[state=closed]:animate-[pop-out_var(--dur-fast)_ease-in]">
          <SelectPrimitive.Viewport>
            {options.map((o) => (
              <SelectPrimitive.Item key={o.value} value={o.value} disabled={o.disabled} className="flex cursor-pointer select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-body outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-brand-soft data-[highlighted]:text-brand-fg">
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator><Check className="size-4" /></SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/* ------------------------------------------------------------------------------------------------ checkbox / radio / switch */
export function Checkbox({ label, className, ...p }: React.ComponentProps<typeof CheckboxPrimitive.Root> & { label?: string }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <CheckboxPrimitive.Root id={id} {...p} className={cn("grid size-[18px] shrink-0 place-items-center rounded-[5px] border border-line-strong bg-surface shadow-soft transition-[background-color,border-color,transform] duration-[var(--dur-fast)] hover:border-fg-subtle active:scale-90 focus-visible:outline-none focus-visible:shadow-glow disabled:opacity-50 data-[state=checked]:border-brand data-[state=checked]:bg-brand data-[state=indeterminate]:border-brand data-[state=indeterminate]:bg-brand", className)}>
        <CheckboxPrimitive.Indicator className="text-brand-on"><Check className="size-3.5" strokeWidth={3} /></CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      {label && <label htmlFor={id} className="cursor-pointer text-body text-fg">{label}</label>}
    </div>
  );
}

export function RadioGroup({ options, className, ...p }: React.ComponentProps<typeof RadioPrimitive.Root> & { options: Option[] }) {
  return (
    <RadioPrimitive.Root {...p} className={cn("grid gap-2", className)}>
      {options.map((o) => <RadioItem key={o.value} {...o} />)}
    </RadioPrimitive.Root>
  );
}
function RadioItem({ value, label, disabled }: Option) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <RadioPrimitive.Item id={id} value={value} disabled={disabled} className="grid size-[18px] place-items-center rounded-full border border-line-strong bg-surface shadow-soft transition-[border-color,transform] duration-[var(--dur-fast)] hover:border-fg-subtle active:scale-90 focus-visible:outline-none focus-visible:shadow-glow disabled:opacity-50 data-[state=checked]:border-brand">
        <RadioPrimitive.Indicator className="size-2 rounded-full bg-brand data-[state=checked]:animate-[pop-in_var(--dur-fast)_var(--ease-out)]" />
      </RadioPrimitive.Item>
      <label htmlFor={id} className="cursor-pointer text-body text-fg">{label}</label>
    </div>
  );
}

export function Switch({ label, className, ...p }: React.ComponentProps<typeof SwitchPrimitive.Root> & { label?: string }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <SwitchPrimitive.Root id={id} {...p} className={cn("relative h-5 w-9 shrink-0 rounded-full bg-line-strong transition-colors duration-[var(--dur-base)] focus-visible:outline-none focus-visible:shadow-glow disabled:opacity-50 data-[state=checked]:bg-brand", className)}>
        <SwitchPrimitive.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow-soft transition-transform duration-[var(--dur-base)] ease-[var(--ease-out)] data-[state=checked]:translate-x-[18px]" />
      </SwitchPrimitive.Root>
      {label && <label htmlFor={id} className="cursor-pointer text-body text-fg">{label}</label>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ combobox (search + pick) */
export function Combobox({ value, onValueChange, options, placeholder = "Select…", searchPlaceholder = "Search…", emptyText = "No match", disabled, invalid, id, className }: { value?: string; onValueChange?: (v: string) => void; options: Option[]; placeholder?: string; searchPlaceholder?: string; emptyText?: string; disabled?: boolean; invalid?: boolean; id?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o.value === value);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger id={id} disabled={disabled} role="combobox" aria-expanded={open} aria-invalid={invalid || undefined} className={cn(control, ok, "flex h-9 items-center justify-between gap-2 text-left", !cur && "text-fg-subtle", className)}>
        <span className="truncate">{cur?.label ?? placeholder}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-fg-subtle" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="start" sideOffset={6} className="z-[var(--z-modal)] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-pop border border-line bg-elevated text-fg shadow-pop data-[state=open]:animate-[pop-in_var(--dur-base)_var(--ease-out)] data-[state=closed]:animate-[pop-out_var(--dur-fast)_ease-in]">
          <Command>
            <Command.Input placeholder={searchPlaceholder} className="h-10 w-full border-b border-line bg-transparent px-3 text-body outline-none focus-visible:shadow-none placeholder:text-fg-subtle" />
            <Command.List className="max-h-60 overflow-y-auto p-1">
              <Command.Empty className="px-3 py-6 text-center text-small text-fg-subtle">{emptyText}</Command.Empty>
              {options.map((o) => (
                <Command.Item key={o.value} value={o.label} disabled={o.disabled} onSelect={() => { onValueChange?.(o.value); setOpen(false); }} className="flex cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-body data-[disabled=true]:opacity-40 data-[selected=true]:bg-brand-soft data-[selected=true]:text-brand-fg">
                  {o.label}
                  {o.value === value && <Check className="size-4" />}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/** A dropdown that picks several options with checkboxes. It stays open while you tick, has a search box, and shows what is chosen on its button. */
export function MultiCombobox({ values, onValuesChange, options, placeholder = "Select…", searchPlaceholder = "Search…", emptyText = "No match", disabled, id, className, showChips }: { values: string[]; onValuesChange: (v: string[]) => void; options: Option[]; placeholder?: string; searchPlaceholder?: string; emptyText?: string; disabled?: boolean; id?: string; className?: string; showChips?: boolean }) {
  const [open, setOpen] = useState(false);
  const toggle = (v: string) => onValuesChange(values.includes(v) ? values.filter((x) => x !== v) : [...values, v]);
  return (
    <div className={showChips ? "space-y-1.5" : undefined}>
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger id={id} disabled={disabled} role="combobox" aria-expanded={open} className={cn(control, ok, "flex h-9 items-center justify-between gap-2 text-left", !values.length && "text-fg-subtle", className)}>
        <span className="truncate">{values.length ? `${values.length} selected` : placeholder}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-fg-subtle" />
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content align="start" sideOffset={6} className="z-[var(--z-modal)] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-pop border border-line bg-elevated text-fg shadow-pop">
          <Command>
            <Command.Input placeholder={searchPlaceholder} className="h-10 w-full border-b border-line bg-transparent px-3 text-body outline-none focus-visible:shadow-none placeholder:text-fg-subtle" />
            <Command.List className="max-h-60 overflow-y-auto p-1">
              <Command.Empty className="px-3 py-6 text-center text-small text-fg-subtle">{emptyText}</Command.Empty>
              {options.map((o) => {
                const on = values.includes(o.value);
                return (
                  <Command.Item key={o.value} value={o.label} disabled={o.disabled} onSelect={() => toggle(o.value)} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-body data-[selected=true]:bg-surface-2 data-[disabled=true]:opacity-50">
                    <span aria-hidden="true" className={cn("grid size-4 shrink-0 place-items-center rounded border", on ? "border-brand bg-brand text-brand-on" : "border-line-strong bg-surface")}>{on && <Check className="size-3" />}</span>
                    <span className="flex-1 truncate">{o.label}</span>
                  </Command.Item>
                );
              })}
            </Command.List>
          </Command>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
    {showChips && values.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="Chosen">{values.map((v) => <li key={v} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 py-0.5 text-caption">{options.find((o) => o.value === v)?.label ?? v}{!disabled && <button type="button" aria-label="Remove" onClick={() => onValuesChange(values.filter((x) => x !== v))} className="rounded-full px-1 text-fg-muted hover:text-danger">×</button>}</li>)}</ul>}
    </div>
  );
}

/** Date picker shell: the browser's own accessible date control, dressed in the design system. A richer calendar can replace it later without changing callers. */
export const DatePicker = forwardRef<HTMLInputElement, React.ComponentProps<"input">>(function DatePicker({ className, ...p }, ref) {
  return (
    <div className="relative">
      <Input ref={ref} type="date" className={cn("pr-9 [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer", className)} {...p} />
      <CalendarDays className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden="true" />
    </div>
  );
});
