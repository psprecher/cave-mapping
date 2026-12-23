// Scraps with no scan behind them (frame "local", such as TopoDroid imports) are in metres or feet with y up.
// The rest of the app works in page pixels with y down. So on opening, each local scrap is laid out on a sheet
// of its own, in pixels, and on saving it is put back in its own units. Nothing else needs to know.

import { bboxOf, round } from './geometry';
import type { Frame, Pt, Scrap, ScrapsDoc } from './model';

/** Page px per metre: 1 px is 1 cm, the step that dragging a point moves in. */
export const LOCAL_PX_PER_M = 100;
/** Space around the drawing on its sheet, and between sheets, in page px. */
const MARGIN = 150;
/** Size of the sheet of a new, empty scrap. */
const EMPTY_SHEET = 1000;

export type Box = [number, number, number, number];

/** Where a local scrap is laid out. Kept in its frame while the file is open (so undo and rename keep it), never saved. */
export interface Placement {
  /** Page position of the frame's (0, 0). */
  origin: Pt;
  /** Page px per frame unit. */
  scale: number;
  /** The sheet, in page px. */
  sheet: Box;
}

export function placementOf(scrap: Scrap): Placement | undefined {
  return scrap.frame?.placement;
}

const isLocal = (scrap: Scrap) => scrap.frame?.kind === 'local';
const unitScale = (frame: Frame) => (frame.unit === 'ft' ? 0.3048 : 1) * LOCAL_PX_PER_M;

/** Every position in a scrap, for changing them all. */
function mapPoints(scrap: Scrap, f: (p: Pt) => Pt) {
  for (const l of scrap.lines ?? []) l.points = l.points.map(f);
  for (const p of scrap.points ?? []) p.at = f(p.at);
  for (const st of scrap.stations ?? []) {
    st.at = f(st.at);
    if (st.label_at) st.label_at = f(st.label_at);
  }
  for (const c of scrap.cuts ?? []) {
    c.from = f(c.from);
    c.to = f(c.to);
    if (c.tick) c.tick = f(c.tick);
    if (c.section_at) c.section_at = f(c.section_at);
  }
  if (scrap.bbox) {
    const [x0, y0, x1, y1] = scrap.bbox;
    scrap.bbox = bboxOf([f([x0, y0]), f([x1, y1])])!;
  }
}

function extent(scrap: Scrap): Box | null {
  const pts: Pt[] = [];
  mapPoints(structuredClone(scrap), (p) => (pts.push(p), p));
  return bboxOf(pts);
}

/** The bottom of everything on the page so far. */
function pageBottom(doc: ScrapsDoc): number {
  let y = 0;
  for (const img of doc.page?.images ?? []) y = Math.max(y, img.height ?? 0);
  for (const s of doc.scraps) y = Math.max(y, placementOf(s)?.sheet[3] ?? 0);
  return y;
}

/** Give a local scrap a sheet below everything else, and move its drawing onto it. */
export function placeScrap(doc: ScrapsDoc, scrap: Scrap) {
  if (!isLocal(scrap) || placementOf(scrap)) return;
  const scale = unitScale(scrap.frame);
  const bottom = pageBottom(doc);
  const top = bottom ? bottom + MARGIN / 2 : 0;
  const b = extent(scrap);
  const [x0, y0, x1, y1] = b ?? [0, 0, 0, 0];
  const origin: Pt = [Math.round(MARGIN - x0 * scale), Math.round(top + MARGIN + y1 * scale)];
  const size = (d: number) => (b ? Math.ceil(d * scale) + 2 * MARGIN : EMPTY_SHEET);
  scrap.frame.placement = { origin, scale, sheet: [0, top, size(x1 - x0), top + size(y1 - y0)] };
  mapPoints(scrap, ([x, y]) => [origin[0] + x * scale, origin[1] - y * scale]);
}

export function placeLocalScraps(doc: ScrapsDoc) {
  for (const s of doc.scraps) placeScrap(doc, s);
}

/** Page px to the scrap's own units, to the millimetre. */
export function toLocal({ origin, scale }: Placement, [x, y]: Pt): Pt {
  const r = (v: number) => Math.round(v * 1000) / 1000 + 0; // + 0 turns -0 into 0
  return [r((x - origin[0]) / scale), r((origin[1] - y) / scale)];
}

/** The document as it is saved: local scraps back in their own units. */
export function unplacedDoc(doc: ScrapsDoc): ScrapsDoc {
  const out = structuredClone(doc);
  for (const s of out.scraps) {
    const p = placementOf(s);
    if (!p) continue;
    mapPoints(s, (pt) => toLocal(p, pt));
    delete s.frame.placement;
  }
  return out;
}

/** The sheet under a local scrap, with a grid of 1 m (or 1 ft) squares. */
export function renderSheet(scrap: Scrap, s: number): string {
  const p = placementOf(scrap);
  if (!p) return '';
  const [x0, y0, x1, y1] = p.sheet;
  const unit = scrap.frame.unit ?? 'm';
  // Squares of 1, 5, 10... units, whichever is not too fine at this zoom.
  const step = [1, 5, 10, 50, 100].find((n) => n * p.scale * s >= 14) ?? 100;
  const d: string[] = [];
  const first = (from: number, origin: number) => origin + Math.ceil((from - origin) / (step * p.scale)) * step * p.scale;
  for (let x = first(x0, p.origin[0]); x <= x1; x += step * p.scale) d.push(`M${round(x * s)} ${round(y0 * s)}V${round(y1 * s)}`);
  for (let y = first(y0, p.origin[1]); y <= y1; y += step * p.scale) d.push(`M${round(x0 * s)} ${round(y * s)}H${round(x1 * s)}`);
  return (
    `<rect class="sheet" x="${round(x0 * s)}" y="${round(y0 * s)}" width="${round((x1 - x0) * s)}" height="${round((y1 - y0) * s)}"/>` +
    `<path class="sheet-grid" d="${d.join('')}"/>` +
    `<text class="sheet-note" x="${round(x1 * s - 6)}" y="${round(y1 * s - 6)}" text-anchor="end">${step} ${unit} squares</text>`
  );
}
