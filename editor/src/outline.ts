// The outline of a scrap, which areas are cut off at, as Therion makes it from the walls
// (docs/DATA_FORMAT.md, "Lines"). Walls count as 'out' unless they say otherwise.

import { pathD, scalePts } from './geometry';
import type { Line, Pt, Scrap } from './model';
import { isRejected } from './model';

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];
const first = (pts: Pt[]) => pts[0];
const last = (pts: Pt[]) => pts[pts.length - 1];

function roleOf(l: Line): 'out' | 'in' | 'none' {
  return l.outline ?? (l.type === 'wall' ? 'out' : 'none');
}

/**
 * Chain lines end to end into closed loops, as Therion does. A chain starts with the line whose ends are
 * furthest apart, and goes on to the line end nearest to where it is, until its own start is nearer. Ends that
 * already meet another line are left for that line, unless there is nothing else.
 */
function loops(lines: Line[]): Pt[][] {
  const out = lines.filter((l) => l.closed).map((l) => l.points);
  const open = lines.filter((l) => !l.closed).map((l) => l.points);
  open.sort((a, b) => dist(first(b), last(b)) - dist(first(a), last(a)));
  const meets = (p: Pt, own: Pt[]) => open.some((l) => l !== own && (same(first(l), p) || same(last(l), p)));
  const ends = open.flatMap((pts) => [
    { pts, at: first(pts), reverse: false, free: !meets(first(pts), pts) },
    { pts, at: last(pts), reverse: true, free: !meets(last(pts), pts) },
  ]);
  const used = new Set<Pt[]>();
  for (const start of open) {
    if (used.has(start)) continue;
    used.add(start);
    const loop = [...start];
    for (;;) {
      const here = last(loop);
      const near = ends
        .filter((e) => !used.has(e.pts) && dist(e.at, here) <= dist(here, first(loop)))
        .sort((a, b) => dist(a.at, here) - dist(b.at, here));
      const next = near.find((e) => e.free || same(e.at, here)) ?? near[0];
      if (!next) break;
      used.add(next.pts);
      loop.push(...(next.reverse ? [...next.pts].reverse() : next.pts));
    }
    out.push(loop);
  }
  return out;
}

/** The same loop, running clockwise as seen on the page, or the other way round. */
function turned(loop: Pt[], clockwise: boolean): Pt[] {
  const area2 = loop.reduce((sum, [x, y], i) => {
    const [x1, y1] = loop[(i + 1) % loop.length];
    return sum + x * y1 - x1 * y;
  }, 0);
  return area2 > 0 === clockwise ? loop : [...loop].reverse();
}

/**
 * The inside of a scrap as path data at a scale, or null if it has no walls to bound it. Passages run
 * clockwise and columns the other way, so the usual (nonzero) fill leaves the columns out.
 */
export function insidePath(scrap: Scrap, scale: number): string | null {
  const lines = (scrap.lines ?? []).filter((l) => !isRejected(l) && l.points.length > 1);
  const passages = loops(lines.filter((l) => roleOf(l) === 'out'));
  if (!passages.length) return null;
  const columns = loops(lines.filter((l) => roleOf(l) === 'in'));
  return [...passages.map((l) => turned(l, true)), ...columns.map((l) => turned(l, false))].map((l) => pathD(scalePts(l, scale), true)).join('');
}
