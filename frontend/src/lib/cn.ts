import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/* The theme defines its own type sizes (text-display, text-h1 ... text-body, text-small, text-caption). Without telling tailwind-merge,
 * it reads "text-body" as a colour and throws away the real colour class next to it (a button lost its white text). */
const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["display", "h1", "h2", "h3", "h4", "body", "small", "caption"] }] } },
});

/** Join class names and let the last Tailwind utility win (cn("px-2", cond && "px-4") gives "px-4"). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
