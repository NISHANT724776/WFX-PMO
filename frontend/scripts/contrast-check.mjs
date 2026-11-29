// WCAG AA contrast check for the design tokens, light and dark.
//   node scripts/contrast-check.mjs        (or: npm run contrast)
// Reads src/styles/tokens.css, resolves var() references, and tests the colour pairs the components actually use.
// Text needs 4.5:1 (large text and UI parts 3:1). Exits with code 1 when any pair fails.
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles/tokens.css", import.meta.url), "utf8");

function block(selector) {
  const start = css.indexOf(selector + " {");
  if (start < 0) throw new Error("block not found: " + selector);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("\n}", start));
  const vars = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}
const light = block(":root,\n.light");
const dark = { ...light, ...block(".dark") };

const resolve = (vars, v, depth = 0) => {
  const m = /^var\((--[\w-]+)\)$/.exec(v);
  return m && depth < 6 ? resolve(vars, vars[m[1]], depth + 1) : v;
};
const rgb = (hex) => { const h = hex.replace("#", ""); const f = h.length === 3 ? [...h].map((c) => c + c).join("") : h; return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)); };
const lum = ([r, g, b]) => { const c = [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [foreground, background, minimum, what it is]
const T = 4.5, UI = 3;
const PAIRS = [
  ["--fg", "--bg", T, "body text on the page"], ["--fg", "--surface", T, "text on a card"], ["--fg", "--surface-2", T, "text on a subtle block"], ["--fg", "--elevated", T, "text on a menu or dialog"],
  ["--fg-muted", "--surface", T, "secondary text on a card"], ["--fg-muted", "--bg", T, "secondary text on the page"],
  ["--fg-subtle", "--surface", T, "captions on a card"], ["--fg-subtle", "--surface-2", T, "captions on a subtle block"],
  ["--brand-fg", "--surface", T, "links on a card"], ["--brand-fg", "--brand-soft", T, "text on the active pill"], ["--brand-fg", "--bg", T, "links on the page"],
  ["--brand-on", "--brand", T, "text on a primary button"], ["#ffffff", "--danger-solid", T, "text on a danger button"],
  ["--success", "--success-soft", T, "success badge"], ["--warning", "--warning-soft", T, "warning badge"], ["--danger", "--danger-soft", T, "danger badge"], ["--info", "--info-soft", T, "info badge"],
  ["--success", "--surface", T, "success text on a card"], ["--warning", "--surface", T, "warning text on a card"], ["--danger", "--surface", T, "danger text on a card"], ["--info", "--surface", T, "info text on a card"],
  ["--focus", "--surface", UI, "focus ring on a card"], ["--focus", "--bg", UI, "focus ring on the page"], ["--line-strong", "--surface", UI, "input and control borders"], ["--line-strong", "--bg", UI, "control borders on the page"],
  ["--health-red", "--surface", UI, "health: red"], ["--health-amber", "--surface", UI, "health: amber"], ["--health-green", "--surface", UI, "health: green"],
  ["--st-not-started", "--surface", UI, "status dot: not started"], ["--st-in-progress", "--surface", UI, "status dot: in progress"], ["--st-on-hold", "--surface", UI, "status dot: on hold"],
  ["--st-blocked", "--surface", UI, "status dot: blocked"], ["--st-completed", "--surface", UI, "status dot: completed"], ["--st-cancelled", "--surface", UI, "status dot: cancelled"],
];
// the old screens read Tailwind's slate scale; in dark it is re-pointed, so test the shades they use for text on a card
const LEGACY_DARK = [["--color-slate-500", "--surface", T, "legacy text-slate-500 on a card"], ["--color-slate-600", "--surface", T, "legacy text-slate-600"], ["--color-slate-700", "--surface", T, "legacy text-slate-700"], ["--color-slate-900", "--surface", T, "legacy text-slate-900"], ["--color-slate-400", "--surface", UI, "legacy placeholder / icon"], ["--color-green-700", "--color-green-50", T, "legacy green badge"], ["--color-red-700", "--color-red-50", T, "legacy red badge"], ["--color-amber-800", "--color-amber-50", T, "legacy amber badge"]];

let failed = 0;
for (const [name, vars, extra] of [["LIGHT", light, []], ["DARK", dark, LEGACY_DARK]]) {
  console.log(`\n${name}`);
  for (const [fg, bg, min, what] of [...PAIRS, ...extra]) {
    const f = fg.startsWith("#") ? fg : resolve(vars, vars[fg]);
    const b = resolve(vars, vars[bg]);
    if (!/^#/.test(f) || !/^#/.test(b)) { console.log(`  skip  ${what} (${fg} on ${bg} is not a plain colour)`); continue; }
    const r = ratio(f, b);
    const ok = r >= min;
    if (!ok) failed++;
    console.log(`  ${ok ? "pass" : "FAIL"}  ${r.toFixed(2).padStart(5)}:1  (need ${min})  ${what}`);
  }
}
console.log(failed ? `\n${failed} pair(s) below the minimum.` : "\nAll pairs meet WCAG AA in both themes.");
process.exit(failed ? 1 : 0);
