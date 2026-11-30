/** A project keeps one colour for good: it comes from the project's id, so it never changes between visits or screens. */
const HUES = ["#4f46e5", "#0891b2", "#059669", "#b45309", "#db2777", "#7c3aed", "#0d9488", "#2563eb", "#c2410c", "#4d7c0f", "#be123c", "#0369a1"];
export const projectColor = (id: string): string => { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; };
