/** Undo / redo over whole documents. Docs are immutable, so a step is a reference, not a copy. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(private limit = 150) {}
  /** Remember `prev` before a change. merge: the same ongoing change (typing in one field) — only its first step is kept. */
  push(prev: T, mergeKey?: string) {
    if (mergeKey && mergeKey === this.lastKey && Date.now() - this.lastAt < 1200) { this.lastAt = Date.now(); return; }
    this.past.push(prev);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.lastKey = mergeKey; this.lastAt = Date.now();
  }
  undo(cur: T): T | null { const p = this.past.pop(); if (p === undefined) return null; this.future.push(cur); this.lastKey = undefined; return p; }
  redo(cur: T): T | null { const n = this.future.pop(); if (n === undefined) return null; this.past.push(cur); this.lastKey = undefined; return n; }
  clear() { this.past = []; this.future = []; this.lastKey = undefined; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  private lastKey?: string;
  private lastAt = 0;
}
