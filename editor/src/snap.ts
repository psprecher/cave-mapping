// Shift-snapping to line ends, and joining at them (docs/ANNOTATOR.md, "Joining lines").
//
// While Shift is held, a point being drawn or dragged snaps to the nearest join point within
// SNAP_RADIUS screen px. Join points are the ends of open lines in the same scrap, and the start
// of the line being drawn (or the other end of the line being dragged), which closes it.
// Ends of a line of the same type and subtype join into one line. Ends of other types
// only snap, so the lines meet but stay separate.

import type { Line, Pt, Scrap } from './model';
import { isRejected } from './model';

/** Screen px within which Shift snaps to a join point. */
export const SNAP_RADIUS = 12;

export interface SnapTarget {
  at: Pt;
  /** The line whose end this is, or null for the start of the line being drawn. */
  lineId: string | null;
  /** Which end: 0 = first point, 1 = last point. */
  end: 0 | 1;
  /** True when releasing here joins (or closes); false when it only snaps. */
  join: boolean;
}

export interface SnapQuery {
  scrap: Scrap;
  /** Type and subtype of the line being drawn or dragged. */
  type: string;
  subtype?: string;
  /** When dragging: the line and which of its ends is moving (null for a middle point). */
  dragging?: { lineId: string; end: 0 | 1 | null };
  /** When drawing: the points placed so far. */
  draft?: Pt[];
}

const sameKind = (l: Line, type: string, subtype?: string) => l.type === type && (l.subtype ?? '') === (subtype ?? '');

/** Every join point for a query. */
export function joinPoints(q: SnapQuery): SnapTarget[] {
  const out: SnapTarget[] = [];
  for (const l of q.scrap.lines ?? []) {
    if (l.closed || isRejected(l) || l.points.length < 2) continue;
    const self = q.dragging?.lineId === l.id;
    for (const end of [0, 1] as const) {
      const at = end === 0 ? l.points[0] : l.points[l.points.length - 1];
      if (self) {
        // A line's own other end closes it; needs a loop of at least 3 points once closed.
        if (q.dragging!.end === null || q.dragging!.end === end || l.points.length < 4) continue;
        out.push({ at, lineId: l.id, end, join: true });
      } else {
        out.push({ at, lineId: l.id, end, join: sameKind(l, q.type, q.subtype) && q.dragging?.end !== null });
      }
    }
  }
  // The start of the line being drawn closes it, once there are 3 points.
  if (q.draft && q.draft.length >= 3) out.push({ at: q.draft[0], lineId: null, end: 0, join: true });
  return out;
}

/** The nearest join point to p within `radius` image px, or null. */
export function nearestJoin(q: SnapQuery, p: Pt, radius: number): SnapTarget | null {
  let best: SnapTarget | null = null;
  let bestD = radius;
  for (const t of joinPoints(q)) {
    const d = Math.hypot(t.at[0] - p[0], t.at[1] - p[1]);
    if (d <= bestD) {
      best = t;
      bestD = d;
    }
  }
  return best;
}
