// The open document: edits, undo and redo, ids and provenance (docs/ANNOTATOR.md, "Provenance").

import { bboxOf, lookDirection } from './geometry';
import { placeScrap } from './local';
import type { Area, Cut, Line, Meta, Point, Pt, Scrap, ScrapsDoc, Station } from './model';
import { isWritten, POINT_TYPES } from './points';

export const EDITOR_TOOL = 'editor/0.1';
const HISTORY_LIMIT = 200;

type ItemKind = 'lines' | 'points' | 'stations' | 'cuts' | 'areas';
const KINDS: ItemKind[] = ['lines', 'points', 'stations', 'cuts', 'areas'];

/** An open document with undo and redo. */
export class History<D> {
  private undoStack: { snap: string; id: number }[] = [];
  private redoStack: { snap: string; id: number }[] = [];
  /** Each state of the document gets a number, so undoing back to the saved state is not "unsaved". */
  private stateId = 0;
  private nextStateId = 1;
  private savedStateId = 0;
  private listeners: (() => void)[] = [];

  constructor(public doc: D) {}

  onChange(fn: () => void) {
    this.listeners.push(fn);
  }

  notify() {
    for (const fn of this.listeners) fn();
  }

  /** True when the document differs from the last save (or the file as opened). */
  get dirty() {
    return this.stateId !== this.savedStateId;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  /** Save the current state so the next edit can be undone. */
  checkpoint() {
    this.undoStack.push({ snap: this.snapshot(), id: this.stateId });
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.stateId = this.nextStateId++;
  }

  /** Drop the last checkpoint, for an edit that turned out to change nothing. */
  dropCheckpoint() {
    const prev = this.undoStack.pop();
    if (prev) this.stateId = prev.id;
  }

  /** Apply one undoable edit. */
  change<T>(fn: (doc: D) => T): T {
    this.checkpoint();
    const result = fn(this.doc);
    this.notify();
    return result;
  }

  undo() {
    const prev = this.undoStack.pop();
    if (prev === undefined) return;
    this.redoStack.push({ snap: this.snapshot(), id: this.stateId });
    this.restore(prev);
  }

  /** Drop an unfinished edit: back to its checkpoint, with nothing to redo. */
  abort() {
    const prev = this.undoStack.pop();
    if (prev !== undefined) this.restore(prev);
  }

  redo() {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push({ snap: this.snapshot(), id: this.stateId });
    this.restore(next);
  }

  /** Which state of the document this is, to pass to markSaved. */
  get version() {
    return this.stateId;
  }

  /** The document was saved as it was at `version`. It may have been edited again while that went on. */
  markSaved(version = this.stateId) {
    this.savedStateId = version;
  }

  protected snapshot(): string {
    return JSON.stringify(this.doc);
  }

  protected load(snap: string) {
    this.doc = JSON.parse(snap);
  }

  private restore({ snap, id }: { snap: string; id: number }) {
    this.load(snap);
    this.stateId = id;
    this.notify();
  }
}

export class Store extends History<ScrapsDoc> {
  /** Ids handed out in this session, so a deleted item's id is not given out again. */
  readonly usedIds = new Set<string>();
  /** Scraps whose bbox must be recomputed on save. */
  touched = new Set<string>();

  markSaved(version = this.version) {
    super.markSaved(version);
    if (version === this.version) this.touched.clear();
  }

  protected snapshot() {
    return JSON.stringify({ doc: this.doc, touched: [...this.touched] });
  }

  protected load(snap: string) {
    const { doc, touched } = JSON.parse(snap);
    this.doc = doc;
    this.touched = new Set(touched);
  }

  // ---- Lookup ----

  scrap(id: string): Scrap | undefined {
    return this.doc.scraps.find((s) => s.id === id);
  }

  /** Find an item by id in any scrap. */
  find(id: string): { scrap: Scrap; kind: ItemKind; item: { id: string; meta?: Meta } } | null {
    for (const scrap of this.doc.scraps) {
      for (const kind of KINDS) {
        const item = (scrap[kind] as { id: string }[] | undefined)?.find((i) => i.id === id);
        if (item) return { scrap, kind, item };
      }
    }
    return null;
  }

  line(id: string): { scrap: Scrap; line: Line } | null {
    const f = this.find(id);
    return f && f.kind === 'lines' ? { scrap: f.scrap, line: f.item as Line } : null;
  }

  allIds(): Set<string> {
    const ids = new Set<string>(this.usedIds);
    for (const img of this.doc.page?.images ?? []) ids.add(img.id);
    for (const s of this.doc.scraps) {
      ids.add(s.id);
      for (const kind of KINDS) for (const i of (s[kind] as { id: string }[] | undefined) ?? []) ids.add(i.id);
    }
    const shots = (this.doc.survey as { shots?: { id?: string }[] } | null | undefined)?.shots ?? [];
    for (const sh of shots) if (sh.id) ids.add(sh.id);
    return ids;
  }

  /** A new id `<prefix><n>` with n past every id already using that prefix. */
  newId(prefix: string): string {
    const ids = this.allIds();
    let max = 0;
    for (const id of ids) {
      if (!id.startsWith(prefix)) continue;
      const n = Number(id.slice(prefix.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
    const id = `${prefix}${max + 1}`;
    this.usedIds.add(id);
    return id;
  }
}

// ---- Provenance ----

export function newMeta(): Meta {
  return { origin: 'manual', tool: EDITOR_TOOL };
}

/** Record that a person changed an item: a tool's item becomes manual, so a re-run keeps the fix. */
export function touchItem(item: { meta?: Meta }) {
  const meta = item.meta ?? {};
  if (meta.origin === 'auto' || meta.origin === undefined || meta.origin === 'imported') {
    meta.origin = 'manual';
    delete meta.confidence;
  }
  meta.tool = EDITOR_TOOL;
  item.meta = meta;
}

/** Delete an item: a tool's item is kept and marked rejected, so a re-run does not bring it back. */
export function removeItem(scrap: Scrap, kind: ItemKind, id: string) {
  const list = scrap[kind] as { id: string; meta?: Meta }[] | undefined;
  if (!list) return;
  const k = list.findIndex((i) => i.id === id);
  if (k < 0) return;
  const item = list[k];
  if (item.meta?.origin === 'auto') {
    item.meta.review = 'rejected';
  } else {
    list.splice(k, 1);
    if (kind === 'lines') dropBorder(scrap, id);
    if (list.length === 0) delete scrap[kind];
  }
}

/** Take a deleted line out of the borders of areas. An area with no border left goes too. */
function dropBorder(scrap: Scrap, lineId: string) {
  if (!scrap.areas) return;
  for (const a of scrap.areas) a.border = a.border.filter((b) => b !== lineId);
  scrap.areas = scrap.areas.filter((a) => a.border.length);
  if (!scrap.areas.length) delete scrap.areas;
}

export function confirmItem(item: { meta?: Meta }) {
  item.meta = { ...(item.meta ?? {}), review: 'confirmed' };
}

// ---- Scraps ----

export function scrapPrefix(projection: string): string {
  return projection === 'cross-section' ? 'xs-' : `${projection}-`;
}

export function addScrap(store: Store, projection: 'plan' | 'extended' | 'cross-section', imageId: string | null): Scrap {
  const scrap: Scrap = {
    id: store.newId(scrapPrefix(projection)),
    projection,
    frame: imageId ? { kind: 'image', image: imageId } : { kind: 'local', unit: 'm' },
    meta: newMeta(),
  };
  placeScrap(store.doc, scrap);
  store.doc.scraps.push(scrap);
  store.touched.add(scrap.id);
  return scrap;
}

/** Profiles have an up direction on the page; plans have north instead, and cross sections have neither. */
export function isProfile(projection: string): boolean {
  return projection === 'extended' || projection === 'elevation';
}

/** The direction a scrap is set to on the page: up in a profile, north in a plan drawn on a scan, none otherwise. */
export function directionOf(scrap: Scrap): { key: 'up_deg' | 'north_deg'; name: 'Up' | 'North' } | null {
  if (isProfile(scrap.projection)) return { key: 'up_deg', name: 'Up' };
  if (scrap.projection === 'plan' && scrap.frame.kind === 'image') return { key: 'north_deg', name: 'North' };
  return null;
}

/** Change a scrap's view. Up only makes sense in a profile and north in a plan, so each goes with its view. */
export function setProjection(scrap: Scrap, projection: string) {
  scrap.projection = projection;
  if (!isProfile(projection)) delete scrap.up_deg;
  if (projection !== 'plan') delete scrap.north_deg;
}

/** Set a profile's up or a plan's north, in degrees clockwise from page up (kept within 0 to 360). Null clears it. */
export function setDirection(scrap: Scrap, deg: number | null) {
  const dir = directionOf(scrap);
  if (!dir) return;
  if (deg === null) delete scrap[dir.key];
  else scrap[dir.key] = (Math.round((((deg % 360) + 360) % 360) * 10) / 10) % 360;
}

/** Rename a scrap and the cuts that point at it. Returns an error message, or null. */
export function renameScrap(doc: ScrapsDoc, ids: Set<string>, oldId: string, newId: string): string | null {
  if (newId === oldId) return null;
  if (!/^[A-Za-z0-9_.:-]+$/.test(newId)) return 'Use letters, digits and - _ . : only.';
  if (ids.has(newId)) return `The id ${newId} is already used.`;
  const scrap = doc.scraps.find((s) => s.id === oldId);
  if (!scrap) return 'No such scrap.';
  scrap.id = newId;
  for (const s of doc.scraps) for (const c of s.cuts ?? []) if (c.section === oldId) c.section = newId;
  return null;
}

/**
 * Bounding box of a scrap's drawing: lines (rejected ones too), stations and symbols.
 * Text, pencil lines, arrows, cuts and the outlines of areas are left out, as the format asks for the drawn passage only.
 */
export function computeBbox(scrap: Scrap): [number, number, number, number] | null {
  const pts: Pt[] = [];
  for (const l of scrap.lines ?? []) if (l.type !== 'cm:pencil' && l.type !== 'arrow' && !isHiddenBorder(l)) pts.push(...l.points);
  for (const p of scrap.points ?? []) if (!isWritten(p.type)) pts.push(p.at);
  for (const st of scrap.stations ?? []) pts.push(st.at);
  const b = bboxOf(pts);
  return b && (b.map(Math.round) as [number, number, number, number]);
}

/**
 * Before saving: make each edited scrap's bbox cover its drawing. An existing bbox is only
 * grown, never shrunk, because a fitted or hand-set box can be tighter than the items.
 */
export function refreshBboxes(store: Store) {
  for (const id of store.touched) {
    const scrap = store.scrap(id);
    if (!scrap) continue;
    const b = computeBbox(scrap);
    if (!b) continue;
    const old = scrap.bbox;
    const next: [number, number, number, number] = old
      ? [Math.min(old[0], b[0]), Math.min(old[1], b[1]), Math.max(old[2], b[2]), Math.max(old[3], b[3])]
      : b;
    if (!old || next.some((v, i) => v !== old[i])) scrap.bbox = next;
  }
}

// ---- Lines ----

export interface LineKind {
  label: string;
  type: string;
  subtype?: string;
  closed: boolean;
  /** Id prefix after the scrap id, as in the Book 37 files (plan-2-w1). */
  prefix: string;
}

export const LINE_KINDS: Record<string, LineKind> = {
  wall: { label: 'Wall', type: 'wall', closed: false, prefix: 'w' },
  presumed: { label: 'Presumed wall (dashed)', type: 'wall', subtype: 'presumed', closed: false, prefix: 'w' },
  rubble: { label: 'Breakdown wall', type: 'wall', subtype: 'blocks', closed: false, prefix: 'w' },
  block: { label: 'Breakdown block', type: 'rock-border', closed: true, prefix: 'b' },
  ledge: { label: 'Ledge (floor step); closed = pit', type: 'floor-step', closed: false, prefix: 'l' },
  ceiling: { label: 'Ceiling step; closed = dome', type: 'ceiling-step', closed: false, prefix: 'c' },
  slope: { label: 'Slope', type: 'slope', closed: false, prefix: 's' },
  edge: { label: 'Block edge', type: 'rock-edge', closed: false, prefix: 'e' },
  flowstone: { label: 'Flowstone', type: 'flowstone', closed: false, prefix: 'f' },
  pencil: { label: 'Pencil line', type: 'cm:pencil', closed: false, prefix: 'pencil' },
  arrow: { label: 'Arrow', type: 'arrow', closed: false, prefix: 'a' },
};

/** Which line kind an existing line is, or null for a type with no tool, such as an imported pit. */
export function kindOf(line: Line): string | null {
  const found = Object.entries(LINE_KINDS).find(([, k]) => k.type === line.type && (k.subtype ?? '') === (line.subtype ?? ''));
  return found ? found[0] : null;
}

export function addLine(store: Store, scrap: Scrap, kindKey: string, points: Pt[], closed: boolean): Line {
  const kind = LINE_KINDS[kindKey];
  const line = { id: store.newId(`${scrap.id}-${kind.prefix}`), type: kind.type } as Line;
  if (kind.subtype) line.subtype = kind.subtype;
  line.closed = closed;
  line.points = points.map(([x, y]) => [Math.round(x), Math.round(y)]);
  orientTicks(line);
  line.meta = newMeta();
  (scrap.lines ??= []).push(line);
  store.touched.add(scrap.id);
  return line;
}

export function setLineKind(line: Line, kindKey: string) {
  const kind = LINE_KINDS[kindKey];
  line.type = kind.type;
  if (kind.subtype) line.subtype = kind.subtype;
  else delete line.subtype;
  if (kindKey === 'block' && line.points.length >= 3) line.closed = true;
  touchItem(line);
}

export function minPoints(line: Line): number {
  return line.closed ? 3 : 2;
}

/** Index of the segment nearest to p, and the closest point on it. */
export function nearestSegment(line: Line, p: Pt): { index: number; at: Pt; dist: number } | null {
  const pts = line.points;
  const n = line.closed ? pts.length : pts.length - 1;
  let best: { index: number; at: Pt; dist: number } | null = null;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    const at: Pt = [a[0] + t * dx, a[1] + t * dy];
    const dist = Math.hypot(p[0] - at[0], p[1] - at[1]);
    if (!best || dist < best.dist) best = { index: i, at, dist };
  }
  return best;
}

/** Insert a point after segment start `index`. Returns the new point's index. */
export function insertPoint(line: Line, index: number, p: Pt): number {
  line.points.splice(index + 1, 0, [Math.round(p[0]), Math.round(p[1])]);
  touchItem(line);
  return index + 1;
}

export function deletePoint(line: Line, index: number): boolean {
  if (line.points.length <= minPoints(line)) return false;
  line.points.splice(index, 1);
  touchItem(line);
  return true;
}

/** Put a line at `from` (its points before the move) shifted by a whole number of pixels, so its shape stays exact. */
export function moveLine(line: Line, from: Pt[], dx: number, dy: number) {
  const [x, y] = [Math.round(dx), Math.round(dy)];
  line.points = from.map((p) => [p[0] + x, p[1] + y]);
  touchItem(line);
}

export function reverseLine(line: Line) {
  line.points.reverse();
  touchItem(line);
}

export function setClosed(line: Line, closed: boolean): boolean {
  if (closed && line.points.length < 3) return false;
  line.closed = closed;
  orientTicks(line);
  touchItem(line);
  return true;
}

/** Whether a line can be split at a point: anywhere on a closed line, but not at the ends of an open one. */
export function canSplit(line: Line, index: number | null): index is number {
  return index !== null && (!!line.closed || (index > 0 && index < line.points.length - 1));
}

/**
 * Split a line at a point. An open line becomes two lines that share that point; a closed loop
 * is opened there. Returns the new line, if one was made.
 */
export function splitLine(store: Store, scrap: Scrap, line: Line, index: number): Line | null {
  const pts = line.points;
  if (line.closed) {
    line.points = [...pts.slice(index), ...pts.slice(0, index + 1)];
    line.closed = false;
    touchItem(line);
    return null;
  }
  if (!canSplit(line, index)) return null;
  const prefix = /^(.*?)(\d+)$/.exec(line.id)?.[1] ?? `${line.id}-`;
  const second: Line = JSON.parse(JSON.stringify(line));
  second.id = store.newId(prefix);
  second.points = pts.slice(index);
  line.points = pts.slice(0, index + 1);
  touchItem(line);
  touchItem(second);
  const list = scrap.lines!;
  list.splice(list.indexOf(line) + 1, 0, second);
  // An area bordered by the line is now bordered by both parts.
  for (const area of scrap.areas ?? []) {
    const k = area.border.indexOf(line.id);
    if (k >= 0) area.border.splice(k + 1, 0, second.id);
  }
  return second;
}

/** Join line b onto line a at their nearest ends. Line a keeps its id and type. */
export function joinLines(scrap: Scrap, a: Line, b: Line) {
  const ends = (l: Line) => [l.points[0], l.points[l.points.length - 1]];
  const [a0, a1] = ends(a);
  const [b0, b1] = ends(b);
  const d = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const options = [
    { dist: d(a1, b0), apts: a.points, bpts: b.points },
    { dist: d(a1, b1), apts: a.points, bpts: [...b.points].reverse() },
    { dist: d(a0, b1), apts: [...a.points].reverse(), bpts: [...b.points].reverse() },
    { dist: d(a0, b0), apts: [...a.points].reverse(), bpts: b.points },
  ];
  const best = options.reduce((x, y) => (y.dist < x.dist ? y : x));
  // Drop a duplicated meeting point.
  const bpts = best.dist < 1 ? best.bpts.slice(1) : best.bpts;
  const joined = [...best.apts, ...bpts];
  // Keep a's direction where possible (it matters for ticked lines).
  a.points = best.apts === a.points ? joined : joined.reverse();
  a.closed = false;
  touchItem(a);
  // An area bordered by the line that goes is now bordered by the joined one.
  for (const area of scrap.areas ?? []) {
    if (area.border.includes(b.id)) area.border = [...new Set(area.border.map((id) => (id === b.id ? a.id : id)))];
  }
  removeItem(scrap, 'lines', b.id);
}

/**
 * After a new line is drawn with Shift-snapped ends: join it to the lines it starts or ends on.
 * An existing line keeps its id (the new line is merged into it). Starting and ending on the two
 * ends of the same line closes that line. Returns the line that holds the result.
 */
export function joinDrawnLine(
  store: Store,
  scrap: Scrap,
  drawn: Line,
  startOn: string | null,
  endOn: string | null,
): Line {
  let cur = drawn;
  const start = startOn ? store.line(startOn)?.line : undefined;
  if (start && start !== drawn) {
    joinLines(scrap, start, cur);
    cur = start;
  }
  const end = endOn ? store.line(endOn)?.line : undefined;
  if (end && end === cur) {
    closeAtEnds(cur);
  } else if (end) {
    // Keep the existing line's id when the new line only touches one existing line.
    if (cur === drawn) {
      joinLines(scrap, end, cur);
      cur = end;
    } else {
      joinLines(scrap, cur, end);
    }
  }
  return cur;
}

/** Close a line whose last point sits on its first point (dropping the duplicate). */
export function closeAtEnds(line: Line) {
  const pts = line.points;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  if (pts.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1) pts.pop();
  line.closed = pts.length >= 3;
  orientTicks(line);
  touchItem(line);
}

/** Line types drawn with ticks: on the left of their direction, or on the right for a ceiling step. */
const TICKED = new Set(['floor-step', 'pit', 'ceiling-step', 'chimney']);

/**
 * Turn a line that was just closed so its ticks point the usual way: into a pit (floor step), and out of a dome (ceiling
 * step), to the lower ceiling around it. Their ticks sit on opposite sides, so both run counter-clockwise on the page.
 */
export function orientTicks(line: Line) {
  if (!line.closed || !TICKED.has(line.type) || line.points.length < 3) return;
  let area2 = 0;
  const pts = line.points;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    area2 += x0 * y1 - x1 * y0;
  }
  // Positive on a y-down page means clockwise as seen.
  if (area2 > 0) pts.reverse();
}

// ---- Areas ----

/** The line kind of an area's own outline: it only bounds the area, and is not drawn on the map. */
export const AREA_OUTLINE = { type: 'border', subtype: 'invisible', closed: true } as const;

const isHiddenBorder = (l: Line) => l.type === AREA_OUTLINE.type && l.subtype === AREA_OUTLINE.subtype;

/** An area drawn on its own, with a closed outline around it. Selecting that line edits the area's shape. */
export function addArea(store: Store, scrap: Scrap, type: string, points: Pt[]): { area: Area; outline: Line } {
  const area: Area = { id: store.newId(`${scrap.id}-area`), type, border: [], meta: newMeta() };
  const outline: Line = { id: store.newId(`${scrap.id}-border`), ...AREA_OUTLINE, points: points.map(roundPt), meta: newMeta() };
  area.border.push(outline.id);
  (scrap.lines ??= []).push(outline);
  (scrap.areas ??= []).push(area);
  store.touched.add(scrap.id);
  return { area, outline };
}

/** The outline of an area that has one of its own, or null if it lies between walls or other lines. */
export function outlineOf(scrap: Scrap, area: Area): Line | null {
  if (area.border.length !== 1) return null;
  const l = scrap.lines?.find((x) => x.id === area.border[0]);
  return l?.type === AREA_OUTLINE.type ? l : null;
}

/** The area that a line is the outline of, or null. */
export function areaOf(scrap: Scrap, line: Line): Area | null {
  return scrap.areas?.find((a) => outlineOf(scrap, a) === line) ?? null;
}

export function setAreaType(area: Area, type: string) {
  area.type = type;
  delete area.subtype;
  touchItem(area);
}

// ---- Cross-section cuts ----

export function cut(store: Store, id: string): { scrap: Scrap; cut: Cut } | null {
  const f = store.find(id);
  return f && f.kind === 'cuts' ? { scrap: f.scrap, cut: f.item as Cut } : null;
}

/** Which side of the line from-to the point p is on, as a cut's look. */
export function sideOf(from: Pt, to: Pt, p: Pt): 'left' | 'right' {
  const [lx, ly] = lookDirection(from, to, 'left');
  const mx = (from[0] + to[0]) / 2;
  const my = (from[1] + to[1]) / 2;
  return (p[0] - mx) * lx + (p[1] - my) * ly >= 0 ? 'left' : 'right';
}

/**
 * Add a cut across the passage in a plan scrap, with a new cross-section scrap for it.
 * The cut and its section share a number where they can (cut-9 and xs-9).
 */
export function addCut(store: Store, scrap: Scrap, from: Pt, to: Pt, look: 'left' | 'right', imageId: string | null): { cut: Cut; section: Scrap } {
  const ids = store.allIds();
  let n = 1;
  for (const id of ids) {
    const m = /^(?:cut|xs)-(\d+)$/.exec(id);
    if (m) n = Math.max(n, Number(m[1]) + 1);
  }
  const section: Scrap = {
    id: `xs-${n}`,
    projection: 'cross-section',
    frame: imageId ? { kind: 'image', image: imageId } : { kind: 'local', unit: 'm' },
    meta: newMeta(),
  };
  const c: Cut = {
    id: `cut-${n}`,
    from: [Math.round(from[0]), Math.round(from[1])],
    to: [Math.round(to[0]), Math.round(to[1])],
    look,
    section: section.id,
    meta: newMeta(),
  };
  store.usedIds.add(section.id);
  store.usedIds.add(c.id);
  store.doc.scraps.push(section);
  (scrap.cuts ??= []).push(c);
  store.touched.add(scrap.id);
  store.touched.add(section.id);
  return { cut: c, section };
}

export function flipCut(c: Cut) {
  c.look = c.look === 'left' ? 'right' : 'left';
  // A traced tick showed the old side, so it no longer applies.
  delete c.tick;
  touchItem(c);
}

/** Move one end of a cut. The traced tick no longer matches, so it is dropped. */
export function moveCutEnd(c: Cut, end: 'from' | 'to', p: Pt) {
  c[end] = [Math.round(p[0]), Math.round(p[1])];
  delete c.tick;
  touchItem(c);
}

/** The cross-section scraps a cut can point at. */
export function sectionScraps(doc: ScrapsDoc): Scrap[] {
  return doc.scraps.filter((s) => s.projection === 'cross-section');
}

// ---- Stations ----

export function station(store: Store, id: string): { scrap: Scrap; station: Station } | null {
  const f = store.find(id);
  return f && f.kind === 'stations' ? { scrap: f.scrap, station: f.item as Station } : null;
}

/** The letters in front of a station number ('CI' in 'CI127'), or '' if there are none. */
export function namePrefix(name: string | undefined): string {
  return /^(.*?[^\d])?\d+[A-Za-z]?$/.exec(name ?? '')?.[1] ?? '';
}

/**
 * The full name for a label as written. The letters of a station name are often left out on
 * the page, so a bare number takes the prefix of the last station placed ('127' -> 'CI127').
 */
export function stationName(labelText: string, prefix: string): string {
  return /^\d+[A-Za-z]?$/.test(labelText) ? prefix + labelText : labelText;
}

/** The next label to suggest after a station: one up when it ends in a number ('127' -> '128'). */
export function nextLabel(labelText: string | undefined): string {
  const m = /^(.*?)(\d+)$/.exec(labelText ?? '');
  return m ? m[1] + String(Number(m[2]) + 1) : '';
}

export function addStation(store: Store, scrap: Scrap, at: Pt, labelAt: Pt | null, labelText: string, name: string): Station {
  const st = { id: store.newId(`${scrap.id}-st`), name, at: roundPt(at) } as Station;
  if (labelAt) st.label_at = roundPt(labelAt);
  if (labelText) st.label_text = labelText;
  st.meta = newMeta();
  (scrap.stations ??= []).push(st);
  store.touched.add(scrap.id);
  return st;
}

function roundPt(p: Pt): Pt {
  return [Math.round(p[0]), Math.round(p[1])];
}

// ---- Points and text labels ----

export function point(store: Store, id: string): { scrap: Scrap; point: Point } | null {
  const f = store.find(id);
  return f && f.kind === 'points' ? { scrap: f.scrap, point: f.item as Point } : null;
}

/** A text label: `at` is the middle of the text as written on the page. */
export function addLabel(store: Store, scrap: Scrap, at: Pt, text: string): Point {
  const p = { id: store.newId(`${scrap.id}-t`), type: 'label', at: roundPt(at), text } as Point;
  p.meta = newMeta();
  (scrap.points ??= []).push(p);
  store.touched.add(scrap.id);
  return p;
}

/** A point symbol. `deg` turns it clockwise from page up. */
export function addPoint(store: Store, scrap: Scrap, type: string, at: Pt, deg = 0): Point {
  const p = { id: store.newId(`${scrap.id}-p`), type, at: roundPt(at) } as Point;
  setOrientation(p, deg);
  p.meta = newMeta();
  (scrap.points ??= []).push(p);
  store.touched.add(scrap.id);
  return p;
}

/** Turn a point, in whole degrees clockwise from page up. Up is the default, so it is left out of the file. */
export function setOrientation(p: Point, deg: number) {
  const v = ((Math.round(deg) % 360) + 360) % 360;
  if (v) p.orientation_deg = v;
  else delete p.orientation_deg;
}

/** Change what a symbol stands for. A subtype goes when the new type does not have it. */
export function setPointType(p: Point, type: string) {
  p.type = type;
  if (p.subtype && !POINT_TYPES[type]?.subtypes?.includes(p.subtype)) delete p.subtype;
}
