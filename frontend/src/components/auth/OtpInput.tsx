"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/** Six boxes for the authenticator code. Digits only; it moves on as you type, Backspace goes back, and pasting or autofilling a whole code
 *  fills every box (a password manager or SMS autofill delivers all six digits at once). The form is submitted as soon as the sixth digit is in. */
export function OtpInput({ value, onChange, onComplete, length = 6, disabled, invalid, autoFocus = true }: { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; length?: number; disabled?: boolean; invalid?: boolean; autoFocus?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const cur = useRef(value); // the latest value, updated at once so fast typing never works from a stale copy
  useEffect(() => { cur.current = value; }, [value]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");
  useEffect(() => { if (autoFocus) refs.current[0]?.focus(); }, [autoFocus]);

  const set = (next: string) => {
    const clean = next.replace(/\D/g, "").slice(0, length);
    cur.current = clean;
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
    return clean;
  };
  const focus = (i: number) => refs.current[Math.max(0, Math.min(length - 1, i))]?.focus();

  return (
    <div role="group" aria-label="6-digit code" className={cn("flex justify-between gap-2", invalid && "animate-shake")} key={invalid ? "bad" : "ok"}>
      {digits.map((d, i) => (
        <input
          key={i} ref={(el) => { refs.current[i] = el; }} value={d} disabled={disabled} inputMode="numeric" autoComplete={i === 0 ? "one-time-code" : "off"}
          aria-label={`Digit ${i + 1} of ${length}`} aria-invalid={invalid || undefined}
          onChange={(e) => {
            let typed = e.target.value.replace(/\D/g, "");
            const mine = cur.current[i] ?? "";
            if (typed.length === 2 && mine) typed = typed[0] === mine ? typed[1] : typed[0]; // typed over a digit that was already there
            if (!typed) { set(cur.current.slice(0, i) + cur.current.slice(i + 1)); return; }
            const merged = set(cur.current.slice(0, i) + typed + (typed.length === 1 ? cur.current.slice(i + 1) : "")); // several digits at once: a pasted or autofilled code
            focus(typed.length === 1 ? i + 1 : merged.length);
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" && !cur.current[i]) { e.preventDefault(); set(cur.current.slice(0, Math.max(0, i - 1)) + cur.current.slice(i)); focus(i - 1); }
            else if (e.key === "ArrowLeft") { e.preventDefault(); focus(i - 1); }
            else if (e.key === "ArrowRight") { e.preventDefault(); focus(i + 1); }
          }}
          onPaste={(e) => { e.preventDefault(); const clean = set(e.clipboardData.getData("text")); focus(clean.length >= length ? length - 1 : clean.length); }}
          onFocus={(e) => e.currentTarget.select()}
          className={cn("size-12 w-full max-w-12 rounded-ctl border bg-surface text-center text-h3 font-semibold tabular text-fg shadow-soft transition-[border-color,box-shadow,transform] duration-[var(--dur-fast)] focus-visible:scale-105 focus-visible:border-focus focus-visible:outline-none focus-visible:shadow-glow disabled:opacity-50", invalid ? "border-danger" : d ? "border-brand" : "border-line-strong")}
        />
      ))}
    </div>
  );
}
