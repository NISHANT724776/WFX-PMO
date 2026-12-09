/**
 * Connector geometry. Lines attach to a side of each box (picked automatically or by the user). Elbow lines are routed around the other boxes on an
 * orthogonal grid built from the box edges (shortest path with a cost per bend); straight and curved lines go direct. Every path also comes back as a
 * list of sample points, used to place its label where it does not cover a box.
 */
import type { Anchor, ConnType, Pt } from "./model";

export type Rect = { x: number; y: number; w: number; h: number };
export type Side = "top" | "right" | "bottom" | "left";
const N: Record<Side, Pt> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
const STUB = 20, PAD = 14, BEND = 36;

export const center = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
export function anchorPoint(r: Rect, s: Side): Pt {
  if (s === "top") return { x: r.x + r.w / 2, y: r.y };
  if (s === "bottom") return { x: r.x + r.w / 2, y: r.y + r.h };
  if (s === "left") return { x: r.x, y: r.y + r.h / 2 };
  return { x: r.x + r.w, y: r.y + r.h / 2 };
}

/** The sides two boxes face each other on. vertical = the tree runs top to bottom, so prefer top/bottom when the boxes are not side by side. */
export function pickSides(a: Rect, b: Rect, sa: Anchor = "auto", sb: Anchor = "auto", vertical = true): [Side, Side] {
  const ca = center(a), cb = center(b);
  const dx = cb.x - ca.x, dy = cb.y - ca.y;
  const gapY = dy > 0 ? b.y - (a.y + a.h) : a.y - (b.y + b.h);
  const gapX = dx > 0 ? b.x - (a.x + a.w) : a.x - (b.x + b.w);
  let vert = vertical ? gapY > -8 || gapX < 0 : !(gapX > -8 || gapY < 0);
  if (gapY <= 0 && gapX > 0) vert = false;
  if (gapX <= 0 && gapY > 0) vert = true;
  const auto: [Side, Side] = vert ? (dy >= 0 ? ["bottom", "top"] : ["top", "bottom"]) : (dx >= 0 ? ["right", "left"] : ["left", "right"]);
  return [sa === "auto" ? auto[0] : sa, sb === "auto" ? auto[1] : sb];
}

const inside = (p: Pt, r: Rect) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;
const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, w: r.w + 2 * d, h: r.h + 2 * d });
function segFree(a: Pt, b: Pt, obs: Rect[]): boolean {
  for (const r of obs) {
    if (a.x === b.x) {
      if (a.x > r.x && a.x < r.x + r.w && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.h) return false;
    } else if (a.y > r.y && a.y < r.y + r.h && Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.w) return false;
  }
  return true;
}

/** A tiny binary heap for the shortest-path search. */
class Heap { a: [number, number][] = []; push(v: [number, number]) { const a = this.a; a.push(v); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop()!; if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
  get size() { return this.a.length; } }

/** An orthogonal route from s (leaving through side ss) to t (entering through side ts) that keeps clear of the obstacle boxes. */
export function routeOrtho(s: Pt, ss: Side, t: Pt, ts: Side, obstacles: Rect[]): Pt[] {
  const s1 = { x: s.x + N[ss].x * STUB, y: s.y + N[ss].y * STUB };
  const t1 = { x: t.x + N[ts].x * STUB, y: t.y + N[ts].y * STUB };
  const box = { x: Math.min(s1.x, t1.x) - 240, y: Math.min(s1.y, t1.y) - 240, w: Math.abs(s1.x - t1.x) + 480, h: Math.abs(s1.y - t1.y) + 480 };
  const obs = obstacles.map((r) => grow(r, PAD))
    .filter((r) => r.x < box.x + box.w && r.x + r.w > box.x && r.y < box.y + box.h && r.y + r.h > box.y && !inside(s1, r) && !inside(t1, r))
    .slice(0, 60);
  const xs = [...new Set([s1.x, t1.x, (s1.x + t1.x) / 2, ...obs.flatMap((r) => [r.x, r.x + r.w])])].sort((a, b) => a - b);
  const ys = [...new Set([s1.y, t1.y, (s1.y + t1.y) / 2, ...obs.flatMap((r) => [r.y, r.y + r.h])])].sort((a, b) => a - b);
  const W = xs.length, H = ys.length;
  const ok = (i: number, j: number) => !obs.some((r) => inside({ x: xs[i], y: ys[j] }, r));
  const si = xs.indexOf(s1.x), sj = ys.indexOf(s1.y), ti = xs.indexOf(t1.x), tj = ys.indexOf(t1.y);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const startDir = dirs.findIndex(([a, b]) => a === N[ss].x && b === N[ss].y);
  const endDir = dirs.findIndex(([a, b]) => a === -N[ts].x && b === -N[ts].y);
  const id = (i: number, j: number, d: number) => ((j * W + i) << 2) | d;
  const dist = new Map<number, number>(), prev = new Map<number, number>();
  const heap = new Heap();
  const st = id(si, sj, startDir);
  dist.set(st, 0); heap.push([0, st]);
  let goal = -1;
  while (heap.size) {
    const [c, u] = heap.pop();
    if (c > (dist.get(u) ?? Infinity)) continue;
    const d = u & 3, cell = u >> 2, i = cell % W, j = Math.floor(cell / W);
    if (i === ti && j === tj) { goal = u; break; }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (d ^ 1)) continue; // never straight back
      const ni = i + dirs[nd][0], nj = j + dirs[nd][1];
      if (ni < 0 || nj < 0 || ni >= W || nj >= H || !ok(ni, nj)) continue;
      const a = { x: xs[i], y: ys[j] }, b = { x: xs[ni], y: ys[nj] };
      if (!segFree(a, b, obs)) continue;
      let cost = c + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + (nd !== d ? BEND : 0);
      if (ni === ti && nj === tj && nd !== endDir) cost += BEND;
      const v = id(ni, nj, nd);
      if (cost < (dist.get(v) ?? Infinity)) { dist.set(v, cost); prev.set(v, u); heap.push([cost, v]); }
    }
  }
  let mid: Pt[];
  if (goal < 0) mid = simpleElbow(s1, ss, t1);
  else {
    mid = [];
    for (let u: number | undefined = goal; u !== undefined; u = prev.get(u)) { const cell = u >> 2; mid.push({ x: xs[cell % W], y: ys[Math.floor(cell / W)] }); }
    mid.reverse();
  }
  return simplify([s, ...mid, t]);
}

/** A plain elbow without avoiding boxes: used while dragging, and between hand-placed bends. */
export function simpleElbow(a: Pt, as: Side, b: Pt): Pt[] {
  const vert = as === "top" || as === "bottom";
  if (a.x === b.x || a.y === b.y) return [a, b];
  if (vert) { const my = (a.y + b.y) / 2; return [a, { x: a.x, y: my }, { x: b.x, y: my }, b]; }
  const mx = (a.x + b.x) / 2;
  return [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b];
}

export function simplify(ps: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of ps) {
    if (out.length && Math.abs(out[out.length - 1].x - p.x) < 0.5 && Math.abs(out[out.length - 1].y - p.y) < 0.5) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      if ((Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5)) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

/** Rounded corners on a polyline. */
export function roundedPath(ps: Pt[], radius = 10): string {
  if (ps.length < 2) return "";
  let d = `M${ps[0].x},${ps[0].y}`;
  for (let i = 1; i < ps.length - 1; i++) {
    const p = ps[i - 1], c = ps[i], n = ps[i + 1];
    const l1 = Math.hypot(c.x - p.x, c.y - p.y), l2 = Math.hypot(n.x - c.x, n.y - c.y);
    const r = Math.min(radius, l1 / 2, l2 / 2);
    const a = { x: c.x + ((p.x - c.x) / l1) * r, y: c.y + ((p.y - c.y) / l1) * r };
    const b = { x: c.x + ((n.x - c.x) / l2) * r, y: c.y + ((n.y - c.y) / l2) * r };
    d += ` L${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`;
  }
  const last = ps[ps.length - 1];
  return `${d} L${last.x},${last.y}`;
}

function cubic(p0: Pt, c1: Pt, c2: Pt, p1: Pt, n = 24): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push({ x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x, y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y });
  }
  return out;
}

export type Geometry = { d: string; samples: Pt[]; s: Pt; t: Pt; sides: [Side, Side] };

/** The path of one connector. waypoints are the bends the user placed by hand; the line passes through them in order. */
export function geometry(type: ConnType, a: Rect, b: Rect, sa: Anchor | undefined, sb: Anchor | undefined, waypoints: Pt[] | undefined, obstacles: Rect[] | null, vertical: boolean): Geometry {
  const wps = waypoints ?? [];
  const first = wps.length ? { x: wps[0].x - 1, y: wps[0].y - 1, w: 2, h: 2 } : b;
  const last = wps.length ? { x: wps[wps.length - 1].x - 1, y: wps[wps.length - 1].y - 1, w: 2, h: 2 } : a;
  const [ss] = pickSides(a, first, sa, "auto", vertical);
  const [, ts] = pickSides(last, b, "auto", sb, vertical);
  const s = anchorPoint(a, ss), t = anchorPoint(b, ts);
  if (type === "straight") {
    const ps = [s, ...wps, t];
    return { d: ps.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" "), samples: ps, s, t, sides: [ss, ts] };
  }
  if (type === "curved") {
    if (!wps.length) {
      const k = Math.min(220, Math.max(40, Math.hypot(t.x - s.x, t.y - s.y) * 0.45));
      const c1 = { x: s.x + N[ss].x * k, y: s.y + N[ss].y * k }, c2 = { x: t.x + N[ts].x * k, y: t.y + N[ts].y * k };
      return { d: `M${s.x},${s.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${t.x},${t.y}`, samples: cubic(s, c1, c2, t), s, t, sides: [ss, ts] };
    }
    const ps = [s, ...wps, t]; // Catmull-Rom through the bends
    let d = `M${s.x},${s.y}`; const samples: Pt[] = [];
    for (let i = 0; i < ps.length - 1; i++) {
      const p0 = ps[i - 1] ?? ps[i], p1 = ps[i], p2 = ps[i + 1], p3 = ps[i + 2] ?? p2;
      const c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 }, c2 = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
      d += ` C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
      samples.push(...cubic(p1, c1, c2, p2, 12));
    }
    return { d, samples, s, t, sides: [ss, ts] };
  }
  let ps: Pt[];
  if (wps.length) {
    const s1 = { x: s.x + N[ss].x * STUB, y: s.y + N[ss].y * STUB }, t1 = { x: t.x + N[ts].x * STUB, y: t.y + N[ts].y * STUB };
    const chain = [s1, ...wps, t1];
    ps = [s];
    for (let i = 0; i < chain.length - 1; i++) {
      const from = chain[i], to = chain[i + 1];
      const leave: Side = i === 0 ? ss : Math.abs(to.x - from.x) > Math.abs(to.y - from.y) ? "right" : "bottom";
      ps.push(...simpleElbow(from, leave, to).slice(i === 0 ? 0 : 1));
    }
    ps.push(t);
    ps = simplify(ps);
  } else if (obstacles) ps = routeOrtho(s, ss, t, ts, obstacles);
  else {
    const s1 = { x: s.x + N[ss].x * STUB, y: s.y + N[ss].y * STUB }, t1 = { x: t.x + N[ts].x * STUB, y: t.y + N[ts].y * STUB };
    ps = simplify([s, ...simpleElbow(s1, ss, t1), t]);
  }
  return { d: roundedPath(ps), samples: ps, s, t, sides: [ss, ts] };
}

/** The point at fraction f of a polyline's length, and the length. */
export function pointAt(ps: Pt[], f: number): Pt {
  let total = 0;
  for (let i = 1; i < ps.length; i++) total += Math.hypot(ps[i].x - ps[i - 1].x, ps[i].y - ps[i - 1].y);
  let want = total * Math.min(1, Math.max(0, f));
  for (let i = 1; i < ps.length; i++) {
    const l = Math.hypot(ps[i].x - ps[i - 1].x, ps[i].y - ps[i - 1].y);
    if (want <= l && l > 0) return { x: ps[i - 1].x + ((ps[i].x - ps[i - 1].x) * want) / l, y: ps[i - 1].y + ((ps[i].y - ps[i - 1].y) * want) / l };
    want -= l;
  }
  return ps[ps.length - 1] ?? { x: 0, y: 0 };
}
export const pathLength = (ps: Pt[]) => ps.slice(1).reduce((a, p, i) => a + Math.hypot(p.x - ps[i].x, p.y - ps[i].y), 0);

/** Where to put a label: at the wanted fraction, or the nearest spot along the line where it does not cover a box or another label. */
export function placeLabel(ps: Pt[], want: number, text: string, obstacles: Rect[], taken: Rect[]): Pt {
  const w = Math.min(220, text.length * 6.4 + 18), h = 22;
  const hits = (p: Pt) => { const r = { x: p.x - w / 2, y: p.y - h / 2, w, h }; return [...obstacles, ...taken].some((o) => r.x < o.x + o.w && r.x + r.w > o.x && r.y < o.y + o.h && r.y + r.h > o.y); };
  for (const off of [0, 0.08, -0.08, 0.16, -0.16, 0.24, -0.24, 0.32, -0.32]) {
    const f = want + off;
    if (f < 0.05 || f > 0.95) continue;
    const p = pointAt(ps, f);
    if (!hits(p)) return p;
  }
  return pointAt(ps, want);
}
