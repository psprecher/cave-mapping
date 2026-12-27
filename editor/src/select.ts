// Selecting several items with a box, and moving them together.

import { bboxOf } from './geometry';
import type { Cut, Line, Point, Pt, Scrap, ScrapsDoc, Station } from './model';
import { isRejected } from './model';
import { moveLine, touchItem } from './store';

export type Box = [number, number, number, number];
export type Selectable = { kind: 'lines'; item: Line } | { kind: 'points'; item: Point } | { kind: 'stations'; item: Station } | { kind: 'cuts'; item: Cut };

/** Areas are left out: they have no points of their own and follow the lines around them. */
export function selectables(scrap: Scrap): Selectable[] {
  return [
    ...(scrap.lines ?? []).map((item) => ({ kind: 'lines' as const, item })),
    ...(scrap.points ?? []).map((item) => ({ kind: 'points' as const, item })),
    ...(scrap.stations ?? []).map((item) => ({ kind: 'stations' as const, item })),
    ...(scrap.cuts ?? []).map((item) => ({ kind: 'cuts' as const, item })),
  ].filter((s) => !isRejected(s.item));
}

/** The positions that place an item. A station counts by its mark, not its label. */
export function itemPoints(s: Selectable): Pt[] {
  if (s.kind === 'lines') return s.item.points;
  if (s.kind === 'cuts') return [s.item.from, s.item.to];
  return [s.item.at];
}

/** Ids of the items completely inside a box, in the visible scraps. */
export function idsInside(doc: ScrapsDoc, visible: Set<string>, [x0, y0, x1, y1]: Box): string[] {
  const inside = ([x, y]: Pt) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  return doc.scraps
    .filter((s) => visible.has(s.id))
    .flatMap(selectables)
    .filter((s) => itemPoints(s).every(inside))
    .map((s) => s.item.id);
}

/** The box around some items. */
export function boxAround(items: Selectable[]): Box | null {
  return bboxOf(items.flatMap(itemPoints));
}

/** Put an item at `from` (a copy from before the move) shifted by a whole number of pixels. */
export function shiftItem(now: Selectable, from: Selectable, dx: number, dy: number) {
  const [x, y] = [Math.round(dx), Math.round(dy)];
  const shift = (p: Pt): Pt => [p[0] + x, p[1] + y];
  if (now.kind === 'lines' && from.kind === 'lines') return moveLine(now.item, from.item.points, x, y);
  if (now.kind === 'cuts' && from.kind === 'cuts') {
    now.item.from = shift(from.item.from);
    now.item.to = shift(from.item.to);
    if (from.item.tick) now.item.tick = shift(from.item.tick);
  } else if (now.kind === 'stations' && from.kind === 'stations') {
    now.item.at = shift(from.item.at);
    if (from.item.label_at) now.item.label_at = shift(from.item.label_at);
  } else if (now.kind === 'points' && from.kind === 'points') {
    now.item.at = shift(from.item.at);
  }
  touchItem(now.item);
}
