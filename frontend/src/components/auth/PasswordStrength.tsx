"use client";

import { Check, Circle } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";

type Checker = { check: (password: string, inputs?: (string | number)[]) => { score: number } };
let engine: Promise<Checker> | null = null;

/** The strength engine and its dictionaries are large, so they load the first time a password field is used, not with the page. */
function loadEngine(): Promise<Checker> {
  engine ??= (async () => {
    const [core, common, en] = await Promise.all([import("@zxcvbn-ts/core"), import("@zxcvbn-ts/language-common"), import("@zxcvbn-ts/language-en")]);
    return new core.ZxcvbnFactory({ translations: en.translations, graphs: common.adjacencyGraphs, dictionary: { ...common.dictionary, ...en.dictionary } });
  })();
  return engine;
}

export const MIN_LENGTH = 10;
export const MIN_SCORE = 2; // same bar as the server: 2 of 4
const LABEL = ["Too weak", "Weak", "Fair", "Good", "Strong"] as const;
const TONE = ["bg-danger", "bg-danger", "bg-warning", "bg-success", "bg-success"] as const;

/** Words the password must not be built from (the server checks the same). */
export const personalWords = (email: string, name = "") => {
  const [local, domain = ""] = email.toLowerCase().split("@");
  return [...new Set([email.toLowerCase(), local, ...domain.replace(/-/g, ".").split("."), ...name.toLowerCase().split(/\s+/)])].filter(Boolean);
};

export type Strength = { score: number; ready: boolean; checks: { id: string; label: string; ok: boolean }[]; ok: boolean };

export function usePasswordStrength(password: string, words: string[] = []): Strength {
  const [score, setScore] = useState(0);
  const [ready, setReady] = useState(false);
  const key = words.join("|");
  useEffect(() => {
    let live = true;
    if (!password) { setScore(0); return; }
    void loadEngine().then((core) => { if (live) { setScore(core.check(password.slice(0, 72), words).score); setReady(true); } });
    return () => { live = false; };
  }, [password, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const low = password.toLowerCase();
  const checks = [
    { id: "len", label: `At least ${MIN_LENGTH} characters`, ok: password.length >= MIN_LENGTH },
    { id: "personal", label: "Not built from your name or e-mail", ok: password.length > 0 && !words.some((w) => w.length >= 4 && low.includes(w)) },
    { id: "guess", label: "Not a common or easy-to-guess password", ok: password.length >= MIN_LENGTH && score >= MIN_SCORE },
  ];
  return { score, ready, checks, ok: checks.every((c) => c.ok) };
}

/** Animated strength bar with a label and a rule checklist that ticks as you type. */
export function PasswordStrengthMeter({ password, words, strength }: { password: string; words?: string[]; strength?: Strength }) {
  const own = usePasswordStrength(strength ? "" : password, words);
  const s = strength ?? own;
  const shown = password ? s.score : -1;
  return (
    <div className="space-y-2" aria-live="polite">
      <div className="flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Password strength" aria-valuemin={0} aria-valuemax={4} aria-valuenow={Math.max(shown, 0)}>
          <div className={cn("h-full origin-left rounded-full transition-[transform,background-color] duration-[var(--dur-slow)] ease-[var(--ease-out)]", shown >= 0 ? TONE[shown] : "bg-line")} style={{ transform: `scaleX(${shown < 0 ? 0 : (shown + 1) / 5})` }} />
        </div>
        <span className={cn("w-16 text-right text-caption font-medium", shown < 0 ? "text-fg-subtle" : shown <= 1 ? "text-danger" : shown === 2 ? "text-warning" : "text-success")}>{shown < 0 ? "" : LABEL[shown]}</span>
      </div>
      <ul className="space-y-1">
        {s.checks.map((c) => (
          <li key={c.id} className={cn("flex items-center gap-2 text-caption transition-colors duration-[var(--dur-base)]", c.ok ? "text-success" : "text-fg-subtle")}>
            <span className={cn("grid size-4 place-items-center rounded-full transition-[background-color,transform] duration-[var(--dur-base)]", c.ok ? "scale-100 bg-success text-white" : "scale-90 border border-line-strong")}>
              {c.ok ? <Check className="size-3" strokeWidth={3} aria-hidden="true" /> : <Circle className="size-1.5 opacity-0" aria-hidden="true" />}
            </span>
            {c.label}<span className="sr-only">{c.ok ? " (done)" : " (not yet)"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
