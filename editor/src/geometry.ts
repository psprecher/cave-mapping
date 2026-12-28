// Pure geometry helpers, in screen pixels unless said otherwise.

import type { Pt } from './model';

export function scalePts(pts: Pt[], s: number): Pt[] {
  return pts.map(([x, y]) => [x * s, y * s]);
}

export function pathD(pts: Pt[], closed: boolean): string {
  if (pts.length === 0) return '';
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${round(x)} ${round(y)}`).join('');
  return closed ? d + 'Z' : d;
}

export function round(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Tick marks along a polyline, on the LEFT of the direction of travel as seen on a y-down screen
 * (the cavemap and Therion convention), or on the right when `length` is negative. One tick every `every` px, starting `first` px in (half a step).
 * Returns segments [start, end].
 */
export function ticksAlong(pts: Pt[], closed: boolean, every: number, length: number, first = every / 2): [Pt, Pt][] {
  const path = closed && pts.length > 2 ? [...pts, pts[0]] : pts;
  const out: [Pt, Pt][] = [];
  let next = first;
  let walked = 0;
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = path[i - 1];
    const [x1, y1] = path[i];
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const ux = dx / len;
    const uy = dy / len;
    // Left of (ux, uy) on a y-down screen is (uy, -ux).
    const lx = uy;
    const ly = -ux;
    while (next <= walked + len) {
      const t = next - walked;
      const px = x0 + ux * t;
      const py = y0 + uy * t;
      out.push([[px, py], [px + lx * length, py + ly * length]]);
      next += every;
    }
    walked += len;
  }
  return out;
}

/**
 * Arcs along a polyline that bulge to the LEFT of the direction of travel, as path data. They are
 * about `width` px wide, stretched a little so that a whole number of them fits the line.
 */
export function scallopsAlong(pts: Pt[], closed: boolean, width: number): string {
  const path = closed && pts.length > 2 ? [...pts, pts[0]] : pts;
  const lengths = path.slice(1).map(([x, y], i) => Math.hypot(x - path[i][0], y - path[i][1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  if (total === 0) return '';
  const count = Math.max(1, Math.round(total / width));
  const step = total / count;
  const r = round(step * 0.55);
  let d = `M${round(path[0][0])} ${round(path[0][1])}`;
  let i = 0;
  let walked = 0;
  for (let n = 1; n <= count; n++) {
    const want = n * step;
    while (i < lengths.length - 1 && walked + lengths[i] < want) walked += lengths[i++];
    const t = lengths[i] ? Math.min(1, (want - walked) / lengths[i]) : 1;
    const [x0, y0] = path[i];
    const [x1, y1] = path[i + 1];
    d += `A${r} ${r} 0 0 1 ${round(x0 + (x1 - x0) * t)} ${round(y0 + (y1 - y0) * t)}`;
  }
  return d;
}

/** A filled arrow head at the end of a polyline, `size` px long, as path data. */
export function arrowHead(pts: Pt[], size: number): string {
  const tip = pts[pts.length - 1];
  // Aim along the last `size` px, so that a very short last segment doesn't turn the head.
  const from = [...pts].reverse().find((p) => Math.hypot(tip[0] - p[0], tip[1] - p[1]) >= size) ?? pts[0];
  const len = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
  if (len === 0) return '';
  const [ux, uy] = [(tip[0] - from[0]) / len, (tip[1] - from[1]) / len];
  const back: Pt = [tip[0] - ux * size, tip[1] - uy * size];
  const half = size * 0.4;
  return pathD([tip, [back[0] + uy * half, back[1] - ux * half], [back[0] - uy * half, back[1] + ux * half]], true);
}

/** Unit vector pointing to the side a cut looks towards (left or right of from -> to, y-down). */
export function lookDirection(from: Pt, to: Pt, look: 'left' | 'right'): Pt {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  const lx = dy / len;
  const ly = -dx / len;
  return look === 'left' ? [lx, ly] : [-lx, -ly];
}

/** Bounding box [x0, y0, x1, y1] of a set of points, or null when empty. */
export function bboxOf(pts: Pt[]): [number, number, number, number] | null {
  if (pts.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}
