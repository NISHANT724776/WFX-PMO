/** A project keeps one colour for good: it comes from the project's id, so it never changes between visits or screens. */
const HUES = ["#1f2a44", "#3e6b5c", "#4a6488", "#5d5683", "#7a3b3b", "#2f5a7a", "#5a6b3e", "#6b4a5e", "#3c5a6e", "#56657d", "#4a5568", "#2e5e5a"]; // muted, classic: navy, sage, brass, plum, burgundy, slate
export const projectColor = (id: string): string => { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return HUES[h % HUES.length]; };
