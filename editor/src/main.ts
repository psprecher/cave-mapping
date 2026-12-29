// Cave sketch annotator: open a scan or scraps file, draw walls and cross sections, save (docs/ANNOTATOR.md).
// A survey file opens as line plots with its survey info instead (surveyView.ts).

import './app.css';
import { AREA_TOOLS, AREA_TYPES, areaColor, areaPatternDefs, toolArea, type AreaTool } from './areas';
import { archiveOf, download, IMAGE_EXT, labelOf, newScrapsPath, openFolder, openZip, SCRAPS_EXT, SURVEY_EXT, surveyFileFor, ZIP_EXT, separateSurveys, type FileSet } from './archive';
import {
  fileKind,
  loadFile,
  loadFromUrl,
  loadImageFile,
  loadScraps,
  pickFile,
  resolveRelative,
  saveText,
  type Loaded,
  type SaveTarget,
} from './files';
import {
  bearing,
  calibrationOf,
  clearScale,
  parseLength,
  renderCalibration,
  renderScaleBar,
  setNorthArrow,
  setNorthDeg,
  setScaleBar,
  setScaleLength,
} from './calibration';
import { formatJson } from './format';
import { pageRecord, parseSurveyFile, syncSurvey } from './surveyFile';
import { FileList } from './fileList';
import { forgetLogin, openGitHub, parseRepo, savedLogin, saveLogin, type Conflict } from './github';
import { openHosted, type HostedSketch } from './hosted';
import { GridReader, snapToGrid } from './grid';
import { bboxOf, pathD, round, scalePts } from './geometry';
import { isRejected, isUncertain, type Area, type Cut, type Line, type Meta, type PageImage, type Point, type Pt, type Scrap, type ScrapsDoc, type Station } from './model';
import { placementOf, toLocal, unplacedDoc } from './local';
import { isWritten, POINT_TOOLS, POINT_TYPES, toolPoint, type PointTool } from './points';
import { esc, renderCut, renderDoc, renderPoint, renderStation, scrapBox } from './render';
import {
  addArea,
  addLabel,
  AREA_OUTLINE,
  areaOf,
  addPoint,
  setOrientation,
  setPointType,
  point as findPoint,
  addStation,
  namePrefix,
  nextLabel,
  station as findStation,
  stationName,
  addCut,
  addLine,
  addScrap,
  cut as findCut,
  flipCut,
  directionOf,
  moveCutEnd,
  sectionScraps,
  sideOf,
  confirmItem,
  deletePoint,
  insertPoint,
  joinDrawnLine,
  joinLines,
  closeAtEnds,
  kindOf,
  LINE_KINDS,
  outlineOf,
  setAreaType,
  minPoints,
  nearestSegment,
  refreshBboxes,
  removeItem,
  renameScrap,
  reverseLine,
  setClosed,
  setLineKind,
  setProjection,
  setDirection,
  splitLine,
  canSplit,
  Store,
  touchItem,
} from './store';
import { nearestJoin, SNAP_RADIUS, type SnapQuery, type SnapTarget } from './snap';
import { CUT_STYLE, lineStyle } from './styles';
import {
  addShot,
  editInfo,
  ensureSurvey,
  fieldText,
  formatTeam,
  INFO_ID,
  infoOf,
  parseDate,
  parseTeam,
  renderInfoBox,
  missing,
  normBox,
  removeShot,
  renderShots,
  setExtend,
  setShotField,
  shot as findShot,
  shotSummary,
  surveyOf,
  touchShot,
  type Shot,
  type ShotField,
} from './survey';
import { ToolBar } from './toolGroups';
import { SurveyView, type LoadedSurvey } from './surveyView';
import { validateDoc, validateSurvey } from './validate';
import { type Box, boxAround, idsInside, type Selectable, selectables, shiftItem } from './select';
import { type Grab, Viewport } from './viewport';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

const svg = $<SVGSVGElement>('canvas');
const viewG = $<SVGGElement>('view');
const scanEl = $<SVGImageElement>('scan');
const overlay = $<SVGGElement>('overlay');
const handlesG = $<SVGGElement>('handles');
const draftG = $<SVGGElement>('draft');
const snapG = $<SVGGElement>('snap');

type Tool = 'select' | 'area' | 'wall' | 'presumed' | 'rubble' | 'block' | 'ledge' | 'ceiling' | 'slope' | 'edge' | 'flowstone' | 'pencil' | 'arrow' | 'cut' | 'station' | 'text' | 'shot' | 'info' | 'scale' | 'north' | 'up' | PointTool | AreaTool;
/** Screen px within which a click counts as hitting a point. */
const SNAP = 8;
/** The same for a finger. */
const TOUCH_SNAP = 20;
/** Screen px around a line that count as on it: half the width of `.hit` in app.css. */
const LINE_HIT = 5;
/** Screen px between a group of selected items and the box around them. */
const GROUP_PAD = 14;
/** The line that a tool draws: one of the line kinds, or the outline of an area. */
const drawnKind = (tool: Tool): { type: string; subtype?: string; closed: boolean } | undefined => (toolArea(tool) ? AREA_OUTLINE : LINE_KINDS[tool]);
const snapPx = () => (touch.on ? TOUCH_SNAP : SNAP);
const joinPx = () => (touch.on ? TOUCH_SNAP : SNAP_RADIUS);

/**
 * Touch (or pen) input: no Shift, Alt, Enter or Esc, so buttons over the drawing stand in for them,
 * and taps get more slack. Follows the last pointer used, so a laptop with a touch screen gets both.
 */
const touch = {
  on: matchMedia('(pointer: coarse)').matches,
  /** Stands in for holding Shift. */
  join: false,
  /** Off stands in for holding Alt with the Scale, North and Up tools. */
  grid: true,
  /** The next tap adds a point to the selected line (Alt+click). */
  addPoint: false,
  /** Dragging the selected line moves all of it, also from one of its points (Ctrl+drag). */
  moveLine: false,
};
const joining = (e: { shiftKey: boolean }) => e.shiftKey || (touch.on && touch.join);
const movingLine = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || e.metaKey || (touch.on && touch.moveLine);
const gridFree = (alt: boolean) => alt || (touch.on && !touch.grid);

interface State {
  store: Store | null;
  loaded: Loaded | null;
  visible: Set<string>;
  active: string | undefined;
  showBoxes: boolean;
  /** Everything drawn over the scan is hidden, to see the sketch. Nothing can be edited meanwhile. */
  annotationsOff: boolean;
  tool: Tool;
  /** Selected line, cut, station or point ids. One alone shows its points as handles; several move together. */
  selected: string[];
  vertex: number | null;
  /** The selection box being drawn. */
  box: Box | null;
  draft: Pt[];
  cursor: Pt | null;
  /** The line end the draft started on with Shift, if it joins. */
  draftStart: SnapTarget | null;
  /** The join point the pointer is snapped to right now. */
  snap: SnapTarget | null;
}
const state: State = {
  store: null,
  loaded: null,
  visible: new Set(),
  active: undefined,
  showBoxes: true,
  annotationsOff: false,
  tool: 'select',
  selected: [],
  vertex: null,
  box: null,
  draft: [],
  cursor: null,
  draftStart: null,
  snap: null,
};

const viewport = new Viewport(svg, viewG, () => contentSize(), onViewChange, onCanvasClick, grabAt);

/** An open survey file. While there is one, no sketch is open: state.store and state.loaded are null. */
const surveyView = new SurveyView({
  refresh: () => refreshUi(),
  fit: () => viewport.fit(),
  warn: (msg) => warn(msg),
  screen: () => ({ width: svg.clientWidth, height: svg.clientHeight }),
});
/** What undo, redo and the unsaved check act on. */
const openStore = () => state.store ?? surveyView.store;

// ---- Drawing ----

function contentSize(): { width: number; height: number } | null {
  if (surveyView.loaded) return surveyView.size();
  const l = state.loaded;
  if (!l || !state.store) return null;
  if (l.image) return { width: l.image.width, height: l.image.height };
  let w = 0, h = 0;
  for (const s of state.store.doc.scraps) {
    const sheet = placementOf(s)?.sheet;
    const b = sheet ?? scrapBox(s);
    const pad = sheet ? 0 : 50;
    if (b) { w = Math.max(w, b[2] + pad); h = Math.max(h, b[3] + pad); }
  }
  return w && h ? { width: w, height: h } : null;
}

function onViewChange(scaleChanged: boolean) {
  $('zoomLevel').textContent = `${Math.round(viewport.scale * 100)}%`;
  // Panning only moves the view group; a new scale needs the drawing redone.
  if (scaleChanged) redraw();
}

let pendingRedraw = false;
function scheduleRedraw() {
  if (pendingRedraw) return;
  pendingRedraw = true;
  requestAnimationFrame(() => {
    pendingRedraw = false;
    redraw();
  });
}

function redraw() {
  const store = state.store;
  const l = state.loaded;
  if (!store || !l) {
    handlesG.innerHTML = draftG.innerHTML = snapG.innerHTML = '';
    overlay.innerHTML = surveyView.loaded ? surveyView.render(viewport.scale) : '';
    return;
  }
  const s = viewport.scale;
  if (l.image) {
    scanEl.setAttribute('width', String(l.image.width * s));
    scanEl.setAttribute('height', String(l.image.height * s));
  }
  const image = imageId();
  const cal = image ? calibrationOf(store.doc, image) : undefined;
  overlay.innerHTML =
    renderDoc(store.doc, {
      scale: s,
      visible: state.visible,
      active: state.active,
      showBoxes: state.showBoxes,
      selected: new Set(state.selected),
    }) +
    (cal ? renderCalibration(cal, s) : '') +
    renderShots(surveyOf(store.doc), image, s, new Set(state.selected)) +
    renderInfoBox(infoOf(store.doc), image, s, only() === INFO_ID);
  drawHandles();
  drawDraft();
  drawSnap();
}

/** Show where Shift snaps: a ring on the point, and the line that will be joined highlighted. */
function drawSnap() {
  const t = state.snap;
  if (!t || !state.store) { snapG.innerHTML = ''; return; }
  const s = viewport.scale;
  const target = t.lineId ? state.store.line(t.lineId)?.line : null;
  const glow = t.join && target ? `<path class="join-line" d="${pathD(scalePts(target.points, s), false)}"/>` : '';
  const [x, y] = [t.at[0] * s, t.at[1] * s];
  snapG.innerHTML = `${glow}<circle class="${t.join ? 'join' : 'touch'}" cx="${round(x)}" cy="${round(y)}" r="9"/>`;
}

/** The selected item, when it is just one. */
const only = () => (state.selected.length === 1 ? state.selected[0] : undefined);

function primaryLine(): { scrap: Scrap; line: Line } | null {
  const id = only();
  return id && state.store ? state.store.line(id) : null;
}

/** The selected area. One with an outline of its own is selected by that line, so that its points can be edited. */
function primaryArea(): { scrap: Scrap; area: Area } | null {
  const id = only();
  const f = id ? state.store?.find(id) : null;
  if (!f) return null;
  const area = f.kind === 'areas' ? (f.item as Area) : f.kind === 'lines' ? areaOf(f.scrap, f.item as Line) : null;
  return area && { scrap: f.scrap, area };
}

function primaryCut(): { scrap: Scrap; cut: Cut } | null {
  const id = only();
  return id && state.store ? findCut(state.store, id) : null;
}

function primaryStation(): { scrap: Scrap; station: Station } | null {
  const id = only();
  return id && state.store ? findStation(state.store, id) : null;
}

/** The points of the selected item that can be dragged. */
function handlePoints(): Pt[] | null {
  const sel = primaryLine();
  if (sel) return sel.line.points;
  const c = primaryCut();
  if (c) return [c.cut.from, c.cut.to];
  const st = primaryStation();
  // The second handle is the label. Without a label position it sits where the label is drawn, to drag onto the number.
  if (st) return [st.station.at, st.station.label_at ?? defaultLabelHandle(st.station.at)];
  const pt = primaryPoint();
  // The second handle turns it.
  if (pt) return [pt.point.at, turnHandle(pt.point)];
  const box = selectedBox();
  if (box) {
    const [x0, y0, x1, y1] = box;
    return [[x0, y0], [x1, y1]];
  }
  return null;
}

/** The box of the selected shot or survey info, which can be dragged by its corners. */
function selectedBox(): [number, number, number, number] | null {
  if (only() === INFO_ID) return (state.store && infoOf(state.store.doc)?.source?.bbox) || null;
  return primaryShot()?.source?.bbox ?? null;
}

function primaryShot(): Shot | null {
  const id = only();
  return id && state.store ? findShot(state.store.doc, id) : null;
}

function primaryPoint(): { scrap: Scrap; point: Point } | null {
  const id = only();
  return id && state.store ? findPoint(state.store, id) : null;
}

/** Where a point's turning handle sits: a little way off, in the direction the symbol points. */
const TURN_HANDLE_PX = 34;
function turnHandle(p: Point): Pt {
  const r = (touch.on ? 1.4 : 1) * TURN_HANDLE_PX / viewport.scale;
  const t = ((p.orientation_deg ?? 0) * Math.PI) / 180;
  return [p.at[0] + r * Math.sin(t), p.at[1] - r * Math.cos(t)];
}

function defaultLabelHandle([x, y]: Pt): Pt {
  const s = viewport.scale;
  return [x + 16 / s, y - 8 / s];
}

function drawHandles() {
  const group = groupBox();
  if (group) { handlesG.innerHTML = boxSvg(group, 'group-box'); return; }
  const pts = handlePoints();
  if (!pts || state.tool !== 'select') { handlesG.innerHTML = ''; return; }
  const s = viewport.scale;
  const turn = primaryPoint() ? `<path class="turn-line" d="${pathD(scalePts(pts, s), false)}"/>` : '';
  handlesG.innerHTML = turn + pts
    .map(([x, y], i) => {
      const unset = i === 1 && !!primaryStation() && !primaryStation()!.station.label_at;
      const cls = [i === state.vertex ? 'on' : '', i === 0 ? 'first' : '', unset ? 'unset' : ''].filter(Boolean).join(' ');
      const at = `cx="${round(x * s)}" cy="${round(y * s)}"`;
      const grab = touch.on ? `<circle class="grab" ${at} r="${TOUCH_SNAP}"/>` : '';
      return `${grab}<circle data-index="${i}" class="${cls}" ${at} r="${touch.on ? 6 : 4}"/>`;
    })
    .join('');
}

function boxSvg([x0, y0, x1, y1]: Box, cls: string): string {
  const s = viewport.scale;
  return `<rect class="${cls}" x="${round(x0 * s)}" y="${round(y0 * s)}" width="${round((x1 - x0) * s)}" height="${round((y1 - y0) * s)}"/>`;
}

function drawDraft() {
  renderActions();
  if (state.box) { draftG.innerHTML = boxSvg(state.box, 'select-box'); return; }
  if (state.tool === 'select' || state.draft.length === 0) { draftG.innerHTML = ''; return; }
  if (state.tool === 'cut') return drawCutDraft();
  if (state.tool === 'station') return drawStationDraft();
  if (state.tool === 'text') return;
  if (state.tool === 'scale' || state.tool === 'north' || state.tool === 'up') return drawCalibrationDraft();
  if (state.tool === 'shot' || state.tool === 'info') return drawShotDraft();
  if (toolPoint(state.tool)) return drawPointDraft();
  const kind = drawnKind(state.tool)!;
  const area = toolArea(state.tool);
  const st = area ? { stroke: areaColor(area), dash: undefined } : lineStyle(kind.type, kind.subtype, kind.closed);
  const s = viewport.scale;
  const pts = scalePts(state.cursor ? [...state.draft, state.cursor] : state.draft, s);
  const dash = st.dash ? ` stroke-dasharray="${st.dash.join(' ')}"` : '';
  const closing = kind.closed && state.draft.length > 2 ? `<path d="${pathD([pts[pts.length - 1], pts[0]], false)}" stroke="${st.stroke}" stroke-dasharray="2 3"/>` : '';
  const dots = scalePts(state.draft, s)
    .map(([x, y], i) => `<circle cx="${round(x)}" cy="${round(y)}" r="${i === 0 ? 4.5 : 2.5}"/>`)
    .join('');
  draftG.innerHTML = `<path d="${pathD(pts, false)}" stroke="${st.stroke}"${dash}/>${closing}${dots}`;
}

/** The cut being placed: a line to the pointer, then the arrows on the side the pointer is on. */
function drawCutDraft() {
  const s = viewport.scale;
  const [from, to] = state.draft;
  const dot = `<circle cx="${round(from[0] * s)}" cy="${round(from[1] * s)}" r="4.5"/>`;
  if (!to) {
    const end = state.cursor;
    const line = end ? `<path d="${pathD(scalePts([from, end], s), false)}" stroke="${CUT_STYLE.stroke}" stroke-dasharray="${CUT_STYLE.dash.join(' ')}"/>` : '';
    draftG.innerHTML = line + dot;
    return;
  }
  const look = state.cursor ? sideOf(from, to, state.cursor) : 'left';
  const preview = renderCut({ id: '', from, to, look }, s).replace(/<path class="hit"[^>]*\/>/, '').replace(/<text[^>]*>[^<]*<\/text>/, '');
  draftG.innerHTML = preview + dot;
}

/** The station being placed: its mark, and a leader to the pointer for the label. */
function drawStationDraft() {
  const s = viewport.scale;
  const at = state.draft[0];
  const preview: Station = { id: '', name: '', at, label_text: '' };
  draftG.innerHTML = renderStation(preview, s).replace(/<circle class="hit"[^>]*\/>/, '');
}

/** A symbol being placed that points somewhere: it turns to the pointer. */
function drawPointDraft() {
  const at = state.draft[0];
  const deg = state.cursor && screenDist(at, state.cursor) > snapPx() ? Math.round(bearing(at, state.cursor)) : 0;
  draftG.innerHTML = renderPoint({ id: '', type: toolPoint(state.tool)!, at, orientation_deg: deg }, viewport.scale).replace(/<circle class="hit"[^>]*\/>/, '');
}

/** The box around a shot being drawn, to the pointer. */
function drawShotDraft() {
  const s = viewport.scale;
  const [a] = state.draft;
  const dot = `<circle cx="${round(a[0] * s)}" cy="${round(a[1] * s)}" r="4.5"/>`;
  if (!state.cursor) { draftG.innerHTML = dot; return; }
  const [x0, y0, x1, y1] = normBox(a, state.cursor).map((v) => v * s);
  draftG.innerHTML = `<rect x="${round(x0)}" y="${round(y0)}" width="${round(x1 - x0)}" height="${round(y1 - y0)}"/>` + dot;
}

/** The direction the Up tool sets: up or north, by the active scrap's view. */
function activeDirection() {
  const scrap = state.active ? state.store?.scrap(state.active) : undefined;
  return scrap ? directionOf(scrap) : null;
}

/** The scale bar, north arrow or up direction being drawn, to the pointer. */
function drawCalibrationDraft() {
  const s = viewport.scale;
  const [from, placed] = state.draft;
  const to = placed ?? (state.cursor ? gridSnap(from, state.cursor, gridFree(lastPointer.alt)) : null);
  const dot = `<circle cx="${round(from[0] * s)}" cy="${round(from[1] * s)}" r="4.5"/>`;
  if (!to) { draftG.innerHTML = dot; return; }
  draftG.innerHTML =
    (state.tool === 'scale'
      ? renderScaleBar({ from, to, length: 0, unit: 'm' }, s).replace(/<text[^>]*>[^<]*<\/text>/, '')
      : renderCalibration({ image: '', north_arrow: { from, to }, north_deg: bearing(from, to) }, s, state.tool === 'up' && activeDirection()?.name === 'Up' ? 'Up' : 'N')) + dot;
}

/** Reads the grid angle from the open scan, for snapping scale bars and north arrows. */
let gridReader: GridReader | null = null;

/**
 * Scale bars and north arrows are almost always drawn along the page grid: turn the second
 * point onto the nearest grid direction near the first one. Alt places it freely.
 */
function gridSnap(from: Pt, to: Pt, free: boolean): Pt {
  if (free || !gridReader) return to;
  const angle = gridReader.angleAt(from);
  return angle === null ? to : snapToGrid(from, to, angle);
}

/** The scan the drawing is on: its calibration is what the Scale and North tools set. */
function imageId(): string | undefined {
  return state.loaded?.image?.id ?? state.store?.doc.page?.images?.[0]?.id;
}

// ---- Panels ----

/** Provenance under an item's fields; a flagged guess shows its note in orange, with how to clear it. */
function showMeta(elId: string, item: { meta?: Meta }) {
  const m = item.meta ?? {};
  const el = $(elId);
  const line = [m.origin, m.review, m.confidence !== undefined ? `confidence ${m.confidence}` : '', m.tool].filter(Boolean).join(' · ') || 'no provenance';
  const unsure = isUncertain(item);
  el.classList.toggle('uncertain-note', unsure);
  el.textContent = unsure ? `⚠ ${m.note || 'Uncertain.'} Confirm once checked.\n${line}` : m.note ? `${line}\n${m.note}` : line;
}

/** Everything flagged as a guess, in file order, for the footer's "uncertain" button. */
function uncertainItems(): { id: string; at: Pt; scrap?: string; box?: [number, number, number, number] | null }[] {
  const store = state.store;
  if (!store) return [];
  const out: ReturnType<typeof uncertainItems> = [];
  for (const sc of store.doc.scraps) {
    for (const st of sc.stations ?? []) if (isUncertain(st) && !isRejected(st)) out.push({ id: st.id, at: st.at, scrap: sc.id });
    for (const l of sc.lines ?? []) if (isUncertain(l) && !isRejected(l)) out.push({ id: l.id, at: l.points[0], scrap: sc.id });
    for (const pt of sc.points ?? []) if (isUncertain(pt) && !isRejected(pt)) out.push({ id: pt.id, at: pt.at, scrap: sc.id });
    for (const c of sc.cuts ?? []) if (isUncertain(c) && !isRejected(c)) out.push({ id: c.id, at: c.from, scrap: sc.id });
    for (const a of sc.areas ?? []) {
      if (!isUncertain(a) || isRejected(a)) continue;
      const pts = (sc.lines ?? []).filter((l) => a.border.includes(l.id)).flatMap((l) => l.points);
      if (pts.length) out.push({ id: a.id, at: pts[0], scrap: sc.id, box: bboxOf(pts) });
    }
  }
  return out;
}

function renderUncertainButton() {
  const n = uncertainItems().length;
  const b = $<HTMLButtonElement>('uncertainNext');
  b.hidden = n === 0;
  b.textContent = `⚠ ${n} uncertain`;
}

$('uncertainNext').onclick = () => {
  const items = uncertainItems();
  if (!items.length) return;
  // Go to the one after the current selection, round and round.
  const k = items.findIndex((i) => i.id === state.selected[0]);
  const next = items[(k + 1) % items.length];
  state.selected = [next.id];
  state.vertex = null;
  if (next.scrap) state.active = next.scrap;
  const [x, y] = next.at;
  viewport.fitRect(next.box ?? [x - 80, y - 80, x + 80, y + 80], 40, 2);
  showHint();
  refreshUi();
};

function refreshUi() {
  const store = state.store;
  const any = openStore();
  $<HTMLButtonElement>('save').disabled = !any;
  $<HTMLButtonElement>('toggleAnnotations').disabled = !store;
  $<HTMLButtonElement>('undo').disabled = !any?.canUndo;
  $<HTMLButtonElement>('redo').disabled = !any?.canRedo;
  $('docName').classList.toggle('dirty', !!any?.dirty);
  surveyView.refresh();
  // Drop selections that no longer exist (after undo, delete, rename).
  state.selected = state.selected.filter(
    (id) => store?.find(id) || (store && (findShot(store.doc, id) || (id === INFO_ID && infoOf(store.doc)?.source?.bbox))),
  );
  if (!state.selected.length) state.vertex = null;
  const pl = primaryLine();
  if (pl && state.vertex !== null && state.vertex >= pl.line.points.length) state.vertex = null;
  if (state.active && !store?.scrap(state.active)) state.active = undefined;
  renderScrapList();
  renderScrapPanel();
  renderGroupPanel();
  renderLinePanel();
  renderCutPanel();
  renderStationPanel();
  renderPointPanel();
  renderPagePanel();
  renderUncertainButton();
  renderCalibrationPanel();
  renderShotPanel();
  renderSurveyPanel();
  renderInfoPanel();
  redraw();
  showSelectedSection();
}

/** On a small screen the selected item's fields are far down the panel: scroll to them when the selection changes. */
let shownSelection: string | undefined;
function showSelectedSection() {
  const id = state.selected[0];
  if (id === shownSelection) return;
  shownSelection = id;
  if (!id || !compact.matches) return;
  const section = ['groupSection', 'lineSection', 'cutSection', 'stationSection', 'pointSection', 'shotSection', 'infoSection'].map((s) => $(s)).find((el) => !el.hidden && (el.id !== 'infoSection' || id === INFO_ID));
  const panel = document.querySelector<HTMLElement>('.panel')!;
  if (section) panel.scrollTop += section.getBoundingClientRect().top - panel.getBoundingClientRect().top;
}

function counts(s: Scrap): string {
  const n = (a?: unknown[]) => a?.length ?? 0;
  const bits = [
    [n(s.lines), 'lines'],
    [n(s.points), 'points'],
    [n(s.stations), 'stations'],
    [n(s.cuts), 'cuts'],
    [n(s.areas), 'areas'],
  ].filter(([c]) => c) as [number, string][];
  return bits.map(([c, w]) => `${c} ${w}`).join(', ') || 'empty';
}

function renderScrapList() {
  const list = $('scrapList');
  list.innerHTML = '';
  const scraps = state.store?.doc.scraps ?? [];
  $('noScraps').hidden = scraps.length > 0 || !state.store;
  for (const s of scraps) {
    const li = document.createElement('li');
    li.className = s.id === state.active ? 'active' : '';
    li.title = `${s.projection}${placementOf(s) ? ', no scan behind it' : ''}\n${counts(s)}`;
    li.innerHTML =
      `<input type="checkbox" ${state.visible.has(s.id) ? 'checked' : ''}/>` +
      `<span class="grow">${esc(s.id)}${s.title ? ` <span class="sub">${esc(s.title)}</span>` : ''}</span>` +
      `<span class="sub">${s.projection === 'cross-section' ? 'xs' : esc(s.projection)}</span>`;
    const box = li.querySelector('input')!;
    box.onclick = (e) => {
      e.stopPropagation();
      if (box.checked) state.visible.add(s.id);
      else state.visible.delete(s.id);
      redraw();
    };
    li.onclick = () => {
      const was = state.active === s.id;
      setActive(was ? undefined : s.id);
      if (!was) zoomToScrap(s);
    };
    list.appendChild(li);
  }
}

function setActive(id: string | undefined) {
  state.active = id;
  if (id) state.visible.add(id);
  refreshUi();
}

function renderScrapPanel() {
  const scrap = state.active ? state.store?.scrap(state.active) : undefined;
  $('scrapSection').hidden = !scrap;
  if (!scrap) return;
  const idInput = $<HTMLInputElement>('scrapId');
  const titleInput = $<HTMLInputElement>('scrapTitle');
  if (document.activeElement !== idInput) idInput.value = scrap.id;
  if (document.activeElement !== titleInput) titleInput.value = scrap.title ?? '';
  $<HTMLSelectElement>('scrapProjection').value = scrap.projection;
  const dir = directionOf(scrap);
  $('scrapDirRow').hidden = !dir;
  if (dir) {
    const input = $<HTMLInputElement>('scrapDir');
    const pageNorth = scrap.frame.image ? calibrationOf(state.store!.doc, scrap.frame.image)?.north_deg : undefined;
    $('scrapDirName').textContent = dir.name;
    input.placeholder = dir.key === 'up_deg' ? '0' : pageNorth == null ? 'not set' : `${pageNorth} (page)`;
    input.title =
      dir.key === 'up_deg'
        ? 'Which way is up in this profile, degrees clockwise from page up. The Up tool (U) sets it on the page.'
        : "Which way is north in this plan, degrees clockwise from page up. Empty: the page's north applies. The Up tool (U) sets it on the page.";
    if (document.activeElement !== input) input.value = String(scrap[dir.key] ?? (dir.key === 'up_deg' ? 0 : ''));
  }
  // A cross section lists the cuts that point at it; a click selects one.
  const cutsHere = state.store!.doc.scraps.flatMap((p) => (p.cuts ?? []).filter((c) => c.section === scrap.id && c.meta?.review !== 'rejected').map((c) => ({ c, p })));
  const box = $('scrapCuts');
  box.hidden = !cutsHere.length;
  box.innerHTML =
    `<span class="sub">Cut:</span>` +
    cutsHere.map(({ c, p }) => `<button class="small" data-cut="${esc(c.id)}" title="Select this cut (highlighted on the plan)">${esc(c.id)} in ${esc(p.id)}</button>`).join('');
  for (const b of box.querySelectorAll<HTMLButtonElement>('button')) {
    b.onclick = () => {
      state.selected = [b.dataset.cut!];
      state.vertex = null;
      setTool('select');
      refreshUi();
    };
  }
}

$<HTMLInputElement>('scrapId').onchange = (e) => {
  const store = state.store;
  const old = state.active;
  if (!store || !old) return;
  const value = (e.target as HTMLInputElement).value.trim();
  const err = store.change((doc) => renameScrap(doc, store.allIds(), old, value));
  if (err) {
    store.undo();
    warn(err);
    (e.target as HTMLInputElement).value = old;
    return;
  }
  if (store.touched.delete(old)) store.touched.add(value);
  if (state.visible.delete(old)) state.visible.add(value);
  state.active = value;
  refreshUi();
};

$<HTMLInputElement>('scrapTitle').onchange = (e) => {
  const scrap = state.active ? state.store?.scrap(state.active) : undefined;
  if (!scrap) return;
  const value = (e.target as HTMLInputElement).value.trim();
  state.store!.change(() => {
    if (value) scrap.title = value;
    else delete scrap.title;
    touchItem(scrap);
  });
};

$<HTMLSelectElement>('scrapProjection').onchange = (e) => {
  const scrap = state.active ? state.store?.scrap(state.active) : undefined;
  if (!scrap) return;
  state.store!.change(() => {
    setProjection(scrap, (e.target as HTMLSelectElement).value);
    touchItem(scrap);
  });
};

$<HTMLInputElement>('scrapDir').onchange = (e) => {
  const scrap = state.active ? state.store?.scrap(state.active) : undefined;
  const input = e.target as HTMLInputElement;
  const raw = input.value.trim();
  const v = Number(raw);
  if (!scrap || input.validity.badInput || !Number.isFinite(v)) return renderScrapPanel();
  state.store!.change(() => {
    setDirection(scrap, raw === '' ? null : v);
    touchItem(scrap);
  });
};

$('deleteScrap').onclick = () => {
  const store = state.store;
  const scrap = state.active ? store?.scrap(state.active) : undefined;
  if (!store || !scrap) return;
  const auto = ['lines', 'points', 'stations', 'cuts', 'areas'].some((k) =>
    ((scrap as any)[k] as { meta?: { origin?: string } }[] | undefined)?.some((i) => i.meta?.origin === 'auto'),
  );
  if (auto) return warn('This scrap has items found by a tool. Delete those first, so they are kept as rejected.');
  const linked = store.doc.scraps.some((s) => s.cuts?.some((c) => c.section === scrap.id));
  if (linked) return warn('A cross-section cut points at this scrap. Delete or move the cut first.');
  store.change((doc) => doc.scraps.splice(doc.scraps.indexOf(scrap), 1));
  state.active = undefined;
  refreshUi();
};

function addScrapOf(projection: 'plan' | 'extended' | 'cross-section') {
  const store = state.store;
  if (!store) return;
  const scrap = store.change(() => addScrap(store, projection, state.loaded?.image?.id ?? null));
  setActive(scrap.id);
}
$('addPlan').onclick = () => addScrapOf('plan');
$('addProfile').onclick = () => addScrapOf('extended');
$('addSection').onclick = () => addScrapOf('cross-section');

const KIND_NAMES = { lines: ['line', 'lines'], points: ['symbol or label', 'symbols and labels'], stations: ['station', 'stations'], cuts: ['cut', 'cuts'], areas: ['area', 'areas'] };

function renderGroupPanel() {
  const store = state.store;
  const items = selectedItems().map((i) => {
    const l = i.kind === 'lines' ? store?.line(i.item.id) : null;
    return { kind: l && areaOf(l.scrap, l.line) ? 'areas' : i.kind };
  });
  $('groupSection').hidden = items.length < 2;
  $('groupCount').textContent = Object.entries(KIND_NAMES)
    .map(([kind, [one, many]]) => [items.filter((i) => i.kind === kind).length, one, many] as const)
    .filter(([n]) => n)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    .join(', ');
}
$('deleteGroup').onclick = () => deleteSelection();

function renderLinePanel() {
  const sel = primaryLine();
  const area = primaryArea()?.area;
  $('lineSection').hidden = !sel && !area;
  $('lineHeading').textContent = area ? 'Selected area' : 'Selected line';
  $('deleteLine').textContent = area ? 'Delete area' : 'Delete line';
  $('deleteLine').title = area ? 'Delete the area (Delete)' : 'Delete the line (Delete)';
  // The outline of an area has no direction and is always closed. An area between other lines has no points of its own.
  $('lineClosedRow').hidden = $('reverseLine').hidden = !!area;
  $('splitLine').hidden = !!area;
  $('deletePoint').hidden = !sel;
  if (area) {
    $('lineId').textContent = `${area.id} · ${sel ? `${sel.line.points.length} points` : `between ${area.border.join(', ')}`}`;
    const types = AREA_TOOLS.includes(area.type) ? AREA_TOOLS : [area.type, ...AREA_TOOLS];
    const select = $<HTMLSelectElement>('lineKind');
    select.innerHTML = types.map((t) => `<option value="${esc(t)}">${esc(AREA_TYPES[t]?.label ?? t)}</option>`).join('');
    select.value = area.type;
    showMeta('lineMeta', area);
    $<HTMLButtonElement>('confirmLine').disabled = area.meta?.review === 'confirmed';
  }
  if (sel) {
    $<HTMLButtonElement>('splitLine').disabled = !canSplit(sel.line, state.vertex);
    $<HTMLButtonElement>('deletePoint').disabled = state.vertex === null || sel.line.points.length <= minPoints(sel.line);
  }
  if (area || !sel) return;
  const { line } = sel;
  const kind = kindOf(line);
  $('lineId').textContent = `${line.id} · ${line.points.length} points`;
  const select = $<HTMLSelectElement>('lineKind');
  select.innerHTML = Object.entries(LINE_KINDS)
    .map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`)
    .join('');
  // A type with no tool (pit, chimney, from an import) is listed first, and can be changed to one of ours.
  if (!kind) select.insertAdjacentHTML('afterbegin', `<option value="">${esc(line.type)}${line.subtype ? ':' + esc(line.subtype) : ''}</option>`);
  select.value = kind ?? '';
  const closed = $<HTMLInputElement>('lineClosed');
  closed.checked = !!line.closed;
  closed.disabled = kind === 'block';
  const m = line.meta ?? {};
  showMeta('lineMeta', line);
  $<HTMLButtonElement>('confirmLine').disabled = m.review === 'confirmed';
}

function editLine(fn: (scrap: Scrap, line: Line) => void) {
  const sel = primaryLine();
  if (!sel || !state.store) return;
  state.store.touched.add(sel.scrap.id);
  state.store.change(() => fn(sel.scrap, sel.line));
}

function editArea(fn: (area: Area) => void) {
  const sel = primaryArea();
  if (!sel || !state.store) return;
  state.store.touched.add(sel.scrap.id);
  state.store.change(() => fn(sel.area));
}

$<HTMLSelectElement>('lineKind').onchange = (e) => {
  const value = (e.target as HTMLSelectElement).value;
  if (primaryArea()) return editArea((area) => setAreaType(area, value));
  if (value) editLine((_, line) => setLineKind(line, value));
};
$<HTMLInputElement>('lineClosed').onchange = (e) => {
  const want = (e.target as HTMLInputElement).checked;
  editLine((_, line) => {
    if (!setClosed(line, want)) warn('A closed line needs at least 3 points.');
  });
};
$('reverseLine').onclick = () => editLine((_, line) => reverseLine(line));
$('confirmLine').onclick = () => (primaryArea() ? editArea(confirmItem) : editLine((_, line) => confirmItem(line)));
$('deleteLine').onclick = () => deleteSelection();
$('deletePoint').onclick = () => deleteVertex();
$('splitLine').onclick = () => splitAtVertex();

/** Split the selected line at its selected point. The first part stays selected. */
function splitAtVertex() {
  const sel = primaryLine();
  const v = state.vertex;
  if (!sel) return;
  if (!canSplit(sel.line, v)) return flashHint(`${touch.on ? 'Tap' : 'Click'} a point in the middle of the line first, then split it there.`);
  let second: Line | null = null;
  editLine((scrap, line) => (second = splitLine(state.store!, scrap, line, v)));
  state.vertex = null;
  refreshUi();
  flashHint(second ? `Split into ${sel.line.id} (selected) and ${(second as Line).id}.` : `Opened ${sel.line.id} at that point. Split it at another point to make two lines.`);
}

function renderCutPanel() {
  const sel = primaryCut();
  $('cutSection').hidden = !sel;
  if (!sel || !state.store) return;
  const { cut } = sel;
  $('cutId').textContent = `${cut.id} · looks ${cut.look}`;
  const select = $<HTMLSelectElement>('cutTarget');
  const options = sectionScraps(state.store.doc).map((x) => x.id);
  if (cut.section && !options.includes(cut.section)) options.unshift(cut.section);
  select.innerHTML =
    `<option value="">(none)</option>` +
    options.map((id) => `<option value="${esc(id)}">${esc(id)}${state.store!.scrap(id) ? '' : ' (missing)'}</option>`).join('');
  select.value = cut.section ?? '';
  $<HTMLButtonElement>('showSection').disabled = !cut.section || !state.store.scrap(cut.section);
  const m = cut.meta ?? {};
  showMeta('cutMeta', cut);
  $<HTMLButtonElement>('confirmCut').disabled = m.review === 'confirmed';
}

function editCut(fn: (scrap: Scrap, cut: Cut) => void) {
  const sel = primaryCut();
  if (!sel || !state.store) return;
  state.store.touched.add(sel.scrap.id);
  state.store.change(() => fn(sel.scrap, sel.cut));
}

$<HTMLSelectElement>('cutTarget').onchange = (e) => {
  const value = (e.target as HTMLSelectElement).value;
  editCut((_, cut) => {
    if (value) cut.section = value;
    else delete cut.section;
    touchItem(cut);
  });
};
$('flipCut').onclick = () => editCut((_, cut) => flipCut(cut));
$('showSection').onclick = () => jumpToSection(primaryCut()?.cut.section);
$('deleteCut').onclick = () => deleteSelection();
$('confirmCut').onclick = () => editCut((_, cut) => confirmItem(cut));

function renderStationPanel() {
  const sel = primaryStation();
  $('stationSection').hidden = !sel;
  if (!sel) return;
  const st = sel.station;
  $('stationId').textContent = st.id;
  const nameInput = $<HTMLInputElement>('stationName');
  const labelInput = $<HTMLInputElement>('stationLabel');
  if (document.activeElement !== nameInput) nameInput.value = st.name ?? '';
  if (document.activeElement !== labelInput) labelInput.value = st.label_text ?? '';
  $<HTMLButtonElement>('stationNoLabel').disabled = !st.label_at;
  $('stationPlaceLabel').textContent = st.label_at ? 'Move label' : 'Place label';
  const m = st.meta ?? {};
  showMeta('stationMeta', st);
  $<HTMLButtonElement>('confirmStation').disabled = m.review === 'confirmed';
}

function editStation(fn: (st: Station) => void) {
  const sel = primaryStation();
  if (!sel || !state.store) return;
  state.store.touched.add(sel.scrap.id);
  state.store.change(() => {
    fn(sel.station);
    touchItem(sel.station);
  });
}

$<HTMLInputElement>('stationName').onchange = (e) => {
  const value = (e.target as HTMLInputElement).value.trim();
  if (!value) {
    warn('A station needs a name.');
    return renderStationPanel();
  }
  editStation((st) => (st.name = value));
};
$<HTMLInputElement>('stationLabel').onchange = (e) => {
  const value = (e.target as HTMLInputElement).value.trim();
  editStation((st) => {
    if (value) st.label_text = value;
    else delete st.label_text;
  });
};
$('stationNoLabel').onclick = () => editStation((st) => delete st.label_at);

/** Set by Place label: the next click on the page sets the selected station's label position. */
let placingLabel = false;
function startPlacingLabel() {
  if (!primaryStation()) return;
  placingLabel = true;
  $('stage').classList.add('drawing');
  showHint();
}
function stopPlacingLabel() {
  placingLabel = false;
  $('stage').classList.toggle('drawing', state.tool !== 'select');
  showHint();
}
$('stationPlaceLabel').onclick = startPlacingLabel;
$('deleteStation').onclick = () => deleteSelection();
$('confirmStation').onclick = () => editStation((st) => confirmItem(st));

function renderPointPanel() {
  const sel = primaryPoint();
  $('pointSection').hidden = !sel;
  if (!sel) return;
  const p = sel.point;
  const kind = POINT_TYPES[p.type];
  const written = isWritten(p.type);
  $('pointHeading').textContent = p.type === 'label' ? 'Selected text' : 'Selected point';
  $('pointId').textContent = `${p.id} · ${p.type}${p.subtype ? ':' + p.subtype : ''}`;
  // A symbol can become another one. Text stays what it is: a height is not a date.
  $('pointTypeRow').hidden = written;
  if (!written) {
    const types = Object.values(POINT_TOOLS).flat();
    const select = $<HTMLSelectElement>('pointType');
    select.innerHTML =
      // A type without a tool, from an import: it can stay, or become one that has one.
      (types.includes(p.type) ? '' : `<option value="${esc(p.type)}">${esc(kind?.label ?? p.type)}</option>`) +
      types.map((t) => `<option value="${t}">${esc(POINT_TYPES[t].label)}</option>`).join('');
    select.value = p.type;
  }
  const subtypes = [...(kind?.subtypes ?? [])];
  if (p.subtype && !subtypes.includes(p.subtype)) subtypes.push(p.subtype);
  $('pointSubtypeRow').hidden = !subtypes.length;
  // The first one is Therion's default, and is left out of the file.
  const sub = $<HTMLSelectElement>('pointSubtype');
  sub.innerHTML = subtypes.map((v) => `<option value="${esc(v)}">${v === 'undefined' ? 'not known' : esc(v)}</option>`).join('');
  sub.value = p.subtype ?? subtypes[0] ?? '';
  $('pointTextRow').hidden = !written && !kind?.note && p.text === undefined;
  const text = $<HTMLTextAreaElement>('pointText');
  const angle = $<HTMLInputElement>('pointAngle');
  if (document.activeElement !== text) text.value = p.text ?? '';
  if (document.activeElement !== angle) angle.value = String(p.orientation_deg ?? 0);
  $<HTMLSelectElement>('pointSize').value = (p.size as string) ?? 'm';
  const m = p.meta ?? {};
  showMeta('pointMeta', p);
  $<HTMLButtonElement>('confirmPoint').disabled = m.review === 'confirmed';
}

function editPoint(fn: (p: Point) => void) {
  const sel = primaryPoint();
  if (!sel || !state.store) return;
  state.store.touched.add(sel.scrap.id);
  state.store.change(() => {
    fn(sel.point);
    touchItem(sel.point);
  });
}

$<HTMLTextAreaElement>('pointText').onchange = (e) => {
  const value = (e.target as HTMLTextAreaElement).value.replace(/\s+$/, '');
  const p = primaryPoint()?.point;
  if (!p) return;
  if (!value.trim()) {
    if (!isWritten(p.type)) return editPoint((q) => delete q.text);
    warn('It needs some text. Delete it instead.');
    return renderPointPanel();
  }
  const written = POINT_TYPES[p.type]?.text;
  const text = written ? written.parse(value) : value;
  if (text === null) {
    warn(`Type ${written!.ask}.`);
    return renderPointPanel();
  }
  editPoint((q) => (q.text = text));
  $<HTMLTextAreaElement>('pointText').value = text;
};
$<HTMLSelectElement>('pointType').onchange = (e) => editPoint((p) => setPointType(p, (e.target as HTMLSelectElement).value));
$<HTMLSelectElement>('pointSubtype').onchange = (e) => {
  const select = e.target as HTMLSelectElement;
  editPoint((p) => {
    if (select.selectedIndex === 0) delete p.subtype;
    else p.subtype = select.value;
  });
};
$<HTMLInputElement>('pointAngle').onchange = (e) => {
  const v = Number((e.target as HTMLInputElement).value);
  if (!Number.isFinite(v)) return renderPointPanel();
  editPoint((p) => setOrientation(p, v));
};
$<HTMLSelectElement>('pointSize').onchange = (e) => {
  const v = (e.target as HTMLSelectElement).value;
  editPoint((p) => {
    if (v === 'm') delete p.size;
    else p.size = v;
  });
};
$('deletePoint2').onclick = () => deleteSelection();
$('confirmPoint').onclick = () => editPoint((p) => confirmItem(p));

// ---- Page number ----

function renderPagePanel() {
  const page = state.store?.doc.page;
  $('pageSection').hidden = !page;
  if (!page) return;
  const num = $<HTMLInputElement>('pageNumber');
  if (document.activeElement !== num) num.value = (page.number as string | undefined) ?? '';
  $<HTMLInputElement>('pageSecond').checked = page.number_on_second_page === true;
}

$<HTMLInputElement>('pageNumber').onchange = (e) => {
  const v = (e.target as HTMLInputElement).value.trim();
  state.store?.change((doc) => {
    const page = (doc.page ??= {});
    if (v) page.number = v;
    else delete page.number;
  });
};
$<HTMLInputElement>('pageSecond').onchange = (e) => {
  const on = (e.target as HTMLInputElement).checked;
  state.store?.change((doc) => {
    const page = (doc.page ??= {});
    // The usual case (the first page's number) is left out of the file.
    if (on) page.number_on_second_page = true;
    else delete page.number_on_second_page;
  });
};

function renderCalibrationPanel() {
  const image = imageId();
  $('calSection').hidden = !image || !state.store;
  if (!image || !state.store) return;
  const cal = calibrationOf(state.store.doc, image);
  const bar = cal?.scale_bar;
  $('calScale').textContent = bar
    ? `${bar.length} ${bar.unit} bar, ${cal!.px_per_m} px/m`
    : cal?.px_per_m
      ? `${cal.px_per_m} px/m (no bar recorded)`
      : 'Not set. Press M and click both ends of the scale bar.';
  const len = $<HTMLInputElement>('calLength');
  len.disabled = !bar;
  if (document.activeElement !== len) len.value = bar ? `${bar.length} ${bar.unit}` : '';
  $<HTMLButtonElement>('calClearScale').disabled = !bar && !cal?.px_per_m;
  const north = $<HTMLInputElement>('calNorth');
  if (document.activeElement !== north) north.value = cal?.north_deg == null ? '' : String(cal.north_deg);
  $('calNorthNote').textContent =
    cal?.north_deg === null ? 'No north arrow on this page.' : cal?.north_arrow ? 'Measured from the arrow.' : cal?.north_deg !== undefined ? 'Typed in.' : 'Not set. Press N and click the tail, then the head of the arrow.';
  $<HTMLButtonElement>('calNoNorth').disabled = cal?.north_deg === null;
}

function editCalibration(fn: (image: string) => void) {
  const image = imageId();
  if (!image || !state.store) return;
  state.store.change(() => fn(image));
}

$<HTMLInputElement>('calLength').onchange = (e) => {
  const input = e.target as HTMLInputElement;
  const v = parseLength(input.value, calibrationOf(state.store!.doc, imageId()!)?.scale_bar?.unit);
  if (!v) {
    warn('Type the bar length, such as 5 m or 10 ft.');
    return renderCalibrationPanel();
  }
  editCalibration((image) => setScaleLength(state.store!.doc, image, v.length, v.unit));
};
$('calClearScale').onclick = () => editCalibration((image) => clearScale(state.store!.doc, image));
$<HTMLInputElement>('calNorth').onchange = (e) => {
  const raw = (e.target as HTMLInputElement).value.trim();
  const v = Number(raw);
  if (raw === '' || !Number.isFinite(v)) return renderCalibrationPanel();
  editCalibration((image) => setNorthDeg(state.store!.doc, image, v));
};
$('calNoNorth').onclick = () => editCalibration((image) => setNorthDeg(state.store!.doc, image, null));

// ---- Survey shots ----

const SHOT_FIELDS: ShotField[] = ['from', 'to', 'length', 'azimuth', 'inclination', 'comment'];
const shotInputs = SHOT_FIELDS.map((f) => document.querySelector<HTMLInputElement>(`#shotForm [data-field="${f}"]`)!);

function renderShotPanel() {
  const sh = primaryShot();
  $('shotSection').hidden = !sh;
  if (!sh) return;
  $('shotId').textContent = sh.id;
  SHOT_FIELDS.forEach((f, i) => {
    if (document.activeElement !== shotInputs[i]) shotInputs[i].value = fieldText(sh, f);
  });
  $<HTMLSelectElement>('shotExtend').value = sh.extend ?? '';
  const miss = missing(sh);
  $('shotMissing').textContent = miss.length ? `Not filled in: ${miss.join(', ')}.` : '';
  const m = sh.meta ?? {};
  showMeta('shotMeta', sh);
  $<HTMLButtonElement>('confirmShot').disabled = m.review === 'confirmed';
}

function editShot(fn: (sh: Shot) => void) {
  const sh = primaryShot();
  if (!sh || !state.store) return;
  state.store.change(() => {
    fn(sh);
    touchShot(sh);
  });
}

SHOT_FIELDS.forEach((field, i) => {
  const input = shotInputs[i];
  input.onchange = () => {
    const sh = primaryShot();
    if (!sh || fieldText(sh, field) === input.value.trim()) return;
    // Try it on a copy first, so a typo leaves nothing to undo.
    const problem = setShotField(state.store!.doc, structuredClone(sh), field, input.value);
    if (problem) {
      warn(problem);
      return renderShotPanel();
    }
    editShot((s) => setShotField(state.store!.doc, s, field, input.value));
  };
  // Enter finishes the shot: back to the page to box the next one. Tab goes to the next field.
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
      if (state.tool === 'shot') flashHint('Box the next shot.');
    } else if (e.key === 'Escape') {
      input.blur();
    }
  });
});
$<HTMLFormElement>('shotForm').onsubmit = (e) => e.preventDefault();
$<HTMLSelectElement>('shotExtend').onchange = (e) => editShot((sh) => setExtend(sh, (e.target as HTMLSelectElement).value));
$('deleteShot').onclick = () => deleteSelection();
$('confirmShot').onclick = () => editShot((sh) => confirmItem(sh));

function renderSurveyPanel() {
  const store = state.store;
  const sv = store ? surveyOf(store.doc) : null;
  $('surveySection').hidden = !store || (!sv && state.tool !== 'shot');
  if (!store) return;
  const units = sv?.units ?? { length: 'm', angle: 'deg' };
  $<HTMLSelectElement>('surveyLength').value = units.length;
  $<HTMLSelectElement>('surveyAngle').value = units.angle;
  const shots = (sv?.shots ?? []).filter((sh) => sh.meta?.review !== 'rejected');
  $('noShots').hidden = shots.length > 0;
  const list = $('shotList');
  list.innerHTML = shots
    .map((sh) => {
      const cls = [state.selected.includes(sh.id) ? 'active' : '', missing(sh).length ? 'incomplete' : ''].filter(Boolean).join(' ');
      return `<li class="${cls}" data-id="${esc(sh.id)}" title="${esc(sh.comment ?? '')}">${esc(shotSummary(sh, units))}</li>`;
    })
    .join('');
  for (const li of list.querySelectorAll<HTMLLIElement>('li')) {
    li.onclick = () => {
      state.selected = [li.dataset.id!];
      state.vertex = null;
      const box = findShot(store.doc, li.dataset.id!)?.source?.bbox;
      if (box) viewport.fitRect(box, 120, 1.5);
      showHint();
      refreshUi();
    };
  }
}

function renderInfoPanel() {
  const store = state.store;
  $('infoSection').hidden = !store;
  if (!store) return;
  const info = infoOf(store.doc);
  const set = (id: string, v: string) => {
    const el = $<HTMLInputElement | HTMLTextAreaElement>(id);
    if (document.activeElement !== el) el.value = v;
  };
  set('infoTitle', info?.title ?? '');
  set('infoId', info?.id ?? '');
  set('infoDate', info?.date ?? '');
  set('infoTeam', formatTeam(info?.team));
  set('infoNotes', info?.notes ?? '');
  const m = info?.meta ?? {};
  $('infoMeta').textContent = info ? [m.origin, m.review, m.tool].filter(Boolean).join(' · ') : 'Not filled in.';
  $('infoBox').textContent = info?.source?.bbox ? 'Box again' : 'Box on page';
  $<HTMLButtonElement>('infoNoBox').disabled = !info?.source?.bbox;
  $<HTMLButtonElement>('infoConfirm').disabled = !info || m.review === 'confirmed';
}

function changeInfo(fn: Parameters<typeof editInfo>[1]) {
  state.store?.change((doc) => editInfo(doc, fn));
}

const textOrNone = (v: string) => v.trim() || undefined;
$<HTMLInputElement>('infoTitle').onchange = (e) => changeInfo((i) => (i.title = textOrNone((e.target as HTMLInputElement).value)));
$<HTMLInputElement>('infoId').onchange = (e) => {
  const id = (e.target as HTMLInputElement).value.trim();
  if (id && !/^[A-Za-z][A-Za-z0-9_]*$/.test(id)) {
    warn('A survey id is letters, digits and _ only, starting with a letter, such as CI124_knee_print.');
    return renderInfoPanel();
  }
  changeInfo((i) => (i.id = id || undefined));
};
$<HTMLTextAreaElement>('infoNotes').onchange = (e) => changeInfo((i) => (i.notes = textOrNone((e.target as HTMLTextAreaElement).value)));
$<HTMLInputElement>('infoDate').onchange = (e) => {
  const date = parseDate((e.target as HTMLInputElement).value);
  if (date === null) {
    warn('Type the date as written, such as 5/29/95 (month first) or 1995-05-29.');
    return renderInfoPanel();
  }
  changeInfo((i) => (i.date = date || undefined));
};
$<HTMLTextAreaElement>('infoTeam').onchange = (e) => {
  const team = parseTeam((e.target as HTMLTextAreaElement).value);
  changeInfo((i) => (i.team = team.length ? team : undefined));
};
$('infoBox').onclick = () => setTool('info');
$('infoNoBox').onclick = () => {
  if (only() === INFO_ID) state.selected = [];
  changeInfo((i) => delete i.source);
};
$('infoConfirm').onclick = () => changeInfo((i) => (i.meta = { ...(i.meta ?? {}), review: 'confirmed' }));

function editUnits(fn: (units: { length: 'm' | 'ft'; angle: 'deg' | 'grad' }) => void) {
  state.store?.change((doc) => fn(ensureSurvey(doc).units));
}
$<HTMLSelectElement>('surveyLength').onchange = (e) => editUnits((u) => (u.length = (e.target as HTMLSelectElement).value as 'm' | 'ft'));
$<HTMLSelectElement>('surveyAngle').onchange = (e) => editUnits((u) => (u.angle = (e.target as HTMLSelectElement).value as 'deg' | 'grad'));

/** A cross-section scrap that is empty and that no other cut points at goes with its cut. */
function orphanedSection(cutId: string, section: string | undefined): Scrap | null {
  const store = state.store;
  const x = section ? store?.scrap(section) : undefined;
  if (!store || !x) return null;
  const empty = ['lines', 'points', 'stations', 'cuts', 'areas'].every((k) => !((x as any)[k] as unknown[] | undefined)?.length);
  const used = store.doc.scraps.some((s) => s.cuts?.some((c) => c.id !== cutId && c.section === x.id && !c.meta?.review));
  return empty && !used && x.meta?.origin === 'manual' ? x : null;
}

function deleteSelection() {
  const store = state.store;
  if (!store || !state.selected.length) return;
  store.change(() => {
    for (const id of state.selected) {
      if (id === INFO_ID) {
        editInfo(store.doc, (i) => delete i.source);
        continue;
      }
      if (findShot(store.doc, id)) {
        removeShot(store.doc, id);
        continue;
      }
      const f = store.find(id);
      if (!f) continue;
      if (f.kind === 'cuts') {
        const orphan = orphanedSection(id, (f.item as Cut).section);
        if (orphan) store.doc.scraps.splice(store.doc.scraps.indexOf(orphan), 1);
      }
      // An area goes with its outline.
      const area = f.kind === 'lines' ? areaOf(f.scrap, f.item as Line) : null;
      if (area) removeItem(f.scrap, 'areas', area.id);
      removeItem(f.scrap, f.kind, id);
      store.touched.add(f.scrap.id);
    }
  });
  state.selected = [];
  refreshUi();
}

function deleteVertex() {
  const v = state.vertex;
  const sel = primaryLine();
  if (v === null || !sel) return;
  if (sel.line.points.length <= minPoints(sel.line)) return warn('A line needs at least two points (three when closed). Delete the line instead.');
  editLine((_, line) => deletePoint(line, v));
  state.vertex = null;
  showHint();
  refreshUi();
}

// ---- Tools and mouse ----

function setTool(tool: Tool) {
  showAnnotations(true);
  closeStationInput();
  closeTextInput();
  closeLengthInput();
  placingLabel = false;
  touch.addPoint = false;
  touch.moveLine = false;
  if (state.draft.length && state.tool !== 'cut' && state.tool !== 'station' && !toolPoint(state.tool)) finishDraft(false);
  state.tool = tool;
  state.draft = [];
  renderSurveyPanel();
  toolBar.close();
  toolBar.update(tool);
  $('stage').classList.toggle('drawing', tool !== 'select');
  showHint();
  redraw();
}

$('areaPatterns').innerHTML = areaPatternDefs();
const toolBar = new ToolBar($('tools'), (tool) => setTool(tool as Tool), () => state.tool);
toolBar.update(state.tool);

/** How to start the lines that need no more than that. The other line tools have their own hint below. */
const LINE_HINTS: Partial<Record<Tool, string>> = {
  rubble: 'Click along a wall made of blocks with the passage on your left, so the sides of the blocks point away from it. R flips a finished one. Hold Shift to snap to a line end.',
  slope: 'Click along the top of the slope with downhill on your left. R flips a finished one.',
  edge: 'Click along an edge inside a block. Hold Shift to snap to a line end.',
  flowstone: 'Click along the edge of the flowstone. It bulges to your left; R flips a finished one.',
  pencil: 'Click along a mark that has no cave meaning, such as a note or a leader.',
  arrow: 'Click where the arrow starts, then where it points. More clicks bend it; R turns it round.',
};

function showHint() {
  showKeyboardHint();
  // With a finger, what to do next is shorter: the buttons below say the rest.
  if (touch.on && !$('hint').hidden) $('hint').textContent = touchHint();
  renderActions();
}

function touchHint(): string {
  if (state.annotationsOff) return 'Annotations are hidden.';
  if (state.tool === 'area') return 'Drag a box around what to select. Two fingers zoom.';
  if (state.tool === 'select') {
    if (state.selected.length > 1) return `${state.selected.length} selected. Drag inside the box to move them.`;
    if (touch.addPoint) return 'Tap the line where the point goes.';
    if (primaryArea()) {
      if (!primaryLine()) return 'This area lies between other lines. Move those to change it.';
      return touch.moveLine ? 'Drag the area to move all of it.' : 'Drag a point to change the shape. Move line moves all of it.';
    }
    if (primaryLine() && touch.moveLine) return 'Drag the line to move all of it.';
    if (primaryLine()) return touch.join ? 'Drag an end onto another line end to join them.' : 'Drag a point to move it, or tap it to split the line there.';
    if (primaryStation()) return placingLabel ? 'Tap the middle of the written number.' : 'Drag the mark or its label to move it.';
    if (primaryCut()) return 'Drag an end to move the cut. Double-tap it to go to its section.';
    if (selectedBox()) return 'Drag a corner to move the box.';
    return 'Drag the point to move it.';
  }
  const n = state.draft.length;
  const type = toolPoint(state.tool);
  if (type) {
    return n ? 'Tap the way it points. Finish leaves it pointing up.' : `Tap where it goes: ${POINT_TYPES[type].label.toLowerCase()}.`;
  }
  const area = toolArea(state.tool);
  if (area) return n ? 'Tap around the area, then Finish.' : `Tap around the edge: ${AREA_TYPES[area].label.toLowerCase()}.`;
  switch (state.tool) {
    case 'scale': return lengthPending ? 'Type the length, such as 5 m or 10 ft.' : n ? 'Tap the other end.' : 'Tap one end of the scale bar.';
    case 'north': return n ? 'Tap the head of the arrow.' : 'Tap the tail of the north arrow.';
    case 'up': return n ? `Tap a point straight ${activeDirection()?.name === 'North' ? 'north of' : 'above'} it.` : 'Tap a point in or beside the scrap.';
    case 'info': return n ? 'Tap the opposite corner.' : 'Tap one corner around the survey info.';
    case 'shot': return n ? 'Tap the opposite corner of the row.' : 'Tap one corner of the row where the shot is written.';
    case 'text': return textPending ? 'Type the text as written.' : 'Tap the middle of the writing.';
    case 'station': return stationPending ? 'Type the label as written.' : 'Tap the station mark.';
    case 'cut': return ['Tap one side of the passage.', 'Tap the other side.', 'Tap the side the section looks towards.'][Math.min(n, 2)];
    case 'ledge': return 'Tap along the ledge, low side on your left.';
    case 'ceiling': return 'Tap along the step, lower ceiling on your right.';
    case 'block': return 'Tap around the outline.';
    case 'rubble': return 'Tap along the wall, passage on your left.';
    case 'slope': return 'Tap along the top, downhill on your left.';
    case 'edge': return 'Tap along the edge of the block.';
    case 'flowstone': return 'Tap along the edge; it bulges to your left.';
    case 'pencil': return 'Tap along the line.';
    case 'arrow': return 'Tap the tail first, the head last.';
    default: return 'Tap along the wall. Two fingers zoom.';
  }
}

/** The buttons that stand in for Enter, Esc, Backspace, Shift and Alt. */
function renderActions() {
  const n = state.draft.length;
  const kind = drawnKind(state.tool);
  const typing = stationPending || lengthPending || !!textPending;
  const line = state.tool === 'select' && !!primaryLine();
  const area = !!primaryArea();
  const off = state.annotationsOff;
  const shown: Record<string, boolean> = {
    actFinish: typing || (!!toolPoint(state.tool) && n > 0) || (!!kind && n >= (kind.closed ? 3 : 2)),
    actClose: !!kind && !kind.closed && n >= 3,
    actBack: !!kind && n > 0,
    actAdd: line,
    actMove: line,
    actSplit: line && !area && canSplit(primaryLine()!.line, state.vertex),
    actSnap: (line && !area) || (!!kind && !kind.closed),
    actGrid: !typing && ['scale', 'north', 'up'].includes(state.tool),
    actCancel: typing || n > 0 || placingLabel,
  };
  // While the annotations are hidden, nothing can be edited.
  for (const id of Object.keys(shown)) shown[id] &&= !off;
  shown.actShow = off;
  for (const [id, on] of Object.entries(shown)) $(id).hidden = !on;
  $('actAdd').setAttribute('aria-pressed', String(touch.addPoint));
  $('actMove').setAttribute('aria-pressed', String(touch.moveLine));
  $('actSnap').setAttribute('aria-pressed', String(touch.join));
  $('actGrid').setAttribute('aria-pressed', String(touch.grid));
  $('actions').hidden = !touch.on || !state.store || !Object.values(shown).some(Boolean);
}

function cancelDraft() {
  state.draft = [];
  state.draftStart = null;
  state.cursor = null;
  showHint();
  drawDraft();
}

function dropLastPoint() {
  state.draft.pop();
  if (!state.draft.length) state.draftStart = null;
  showHint();
  drawDraft();
}

$('actFinish').onclick = () => {
  if (toolPoint(state.tool)) return finishPoint(0);
  if (stationPending) return finishStation();
  if (textPending) return finishText();
  if (lengthPending) return finishLength();
  finishDraft(false);
};
$('actClose').onclick = () => finishDraft(true);
$('actBack').onclick = dropLastPoint;
$('actCancel').onclick = () => {
  if (placingLabel) return stopPlacingLabel();
  closeStationInput();
  closeTextInput();
  closeLengthInput();
  cancelDraft();
};
for (const [id, key] of [['actAdd', 'addPoint'], ['actMove', 'moveLine'], ['actSnap', 'join'], ['actGrid', 'grid']] as const) {
  $(id).onclick = () => {
    touch[key] = !touch[key];
    // A press on the line does one or the other.
    if (key === 'addPoint') touch.moveLine = false;
    if (key === 'moveLine') touch.addPoint = false;
    showHint();
  };
}
$('actSplit').onclick = () => splitAtVertex();
$('actShow').onclick = () => showAnnotations(true);
// Pressing a button must not take the focus from a label being typed: losing it cancels the label.
for (const type of ['pointerdown', 'mousedown'] as const) $('actions').addEventListener(type, (e) => e.preventDefault());

function setTouch(on: boolean) {
  touch.on = on;
  if (on) state.cursor = null; // no pointer to follow
  document.body.classList.toggle('touch', on);
  showHint();
}
window.addEventListener('pointerdown', (e) => {
  if ((e.pointerType !== 'mouse') !== touch.on) setTouch(!touch.on);
}, true);

// After a tap the browser sends a mousedown, which would take the focus back from a field the tap just
// opened (and so close it). Leave the field before the tap instead, as a mouse press does.
svg.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse') (document.activeElement as HTMLElement | null)?.blur?.();
}, true);
svg.addEventListener('mousedown', (e) => touch.on && e.preventDefault());

function showKeyboardHint() {
  const hint = $('hint');
  if (state.annotationsOff) {
    hint.hidden = false;
    hint.textContent = 'Annotations are hidden. Press H to show them again.';
    return;
  }
  if (state.tool === 'select') {
    hint.hidden = !state.selected.length;
    if (state.selected.length > 1) {
      hint.textContent = `${state.selected.length} selected. Drag inside the dashed box to move them, Delete removes them. Shift+click adds or removes one, Esc clears.`;
      return;
    }
    if (primaryPoint()) {
      hint.textContent = 'Drag the point to move it, or the handle beside it to turn it. Edit the rest in the panel.';
      return;
    }
    if (primaryStation()) {
      hint.textContent = placingLabel
        ? 'Click the middle of the written number. Esc cancels.'
        : primaryStation()!.station.label_at
          ? 'Drag the mark or the label to move it. Edit the name in the panel.'
          : 'Drag the dashed handle onto the written number (or press Place label) to record where the label is.';
      return;
    }
    if (only() === INFO_ID) {
      hint.textContent = 'Drag a corner to move the box. Edit the survey info in the panel.';
      return;
    }
    if (primaryShot()) {
      hint.textContent = 'Drag a corner to move the box. Type the shot in the panel.';
      return;
    }
    if (primaryCut()) {
      hint.textContent = 'Drag an end to move the cut. R flips the side it looks towards. Double-click the cut to go to its section.';
      return;
    }
    if (primaryArea()) {
      hint.textContent = primaryLine()
        ? 'Drag the area to move it, or a point to change its shape. Alt+click the edge adds a point. Change the type in the panel; Delete removes the area.'
        : 'This area lies between other lines: move those to change its shape. Change the type in the panel; Delete removes the area.';
      return;
    }
    const line = primaryLine()?.line;
    if (line && canSplit(line, state.vertex)) {
      hint.textContent = 'Point selected: / splits the line here, Delete removes the point. Drag it to move it.';
      return;
    }
    hint.textContent = 'Drag the line to move all of it (Ctrl+drag also works on its points). Drag a point to move just that; hold Shift while dragging an end to join it to another line end, or to its own other end to close it. Alt+click the line to add a point.';
    return;
  }
  hint.hidden = false;
  if (state.tool === 'area') {
    hint.textContent = 'Drag a box around what to select: everything completely inside it. Hold Shift to add to the selection.';
    return;
  }
  if (state.tool === 'scale') {
    hint.textContent = lengthPending
      ? 'Type the length of the bar, such as 5 m or 10 ft, and press Enter. Esc cancels.'
      : state.draft.length
        ? 'Click the other end of the scale bar. It snaps along the page grid; hold Alt to place it freely. Esc cancels.'
        : 'Click one end of the scale bar.';
    return;
  }
  if (state.tool === 'north') {
    hint.textContent = state.draft.length
      ? 'Click the head of the north arrow. It snaps along the page grid; hold Alt to place it freely. Esc cancels.'
      : 'Click the tail of the north arrow.';
    return;
  }
  if (state.tool === 'up') {
    hint.textContent = state.draft.length
      ? `Click a point straight ${activeDirection()?.name === 'North' ? 'north of' : 'above'} the first, as the scrap is drawn. It snaps along the page grid; hold Alt to place it freely. Esc cancels.`
      : `Click a point in or beside the scrap, then one straight ${activeDirection()?.name === 'North' ? 'north of' : 'above'} it.`;
    return;
  }
  if (state.tool === 'info') {
    hint.textContent = state.draft.length
      ? 'Click the opposite corner. Esc cancels.'
      : 'Click one corner around where the survey title, date and team are written, then the opposite corner.';
    return;
  }
  if (state.tool === 'shot') {
    hint.textContent = state.draft.length
      ? 'Click the opposite corner of the row. Esc cancels.'
      : 'Click one corner of the row where a shot is written (stations, distance, azimuth, inclination and notes), then the opposite corner. Then type it in the panel: Tab to the next field, Enter when done.';
    return;
  }
  const type = toolPoint(state.tool);
  if (type) {
    const { label, directed } = POINT_TYPES[type];
    hint.textContent = state.draft.length
      ? 'Click the way it points. Enter leaves it pointing up, Esc cancels.'
      : directed
        ? `${label}: click where it goes, then the way it points.`
        : `${label}: click where it goes. Select it (V) to move or turn it.`;
    return;
  }
  if (state.tool === 'text') {
    hint.textContent = textPending
      ? 'Type the text as written and press Enter. Esc cancels.'
      : 'Click the middle of the writing to label it. Select a label to turn it or change its size.';
    return;
  }
  if (state.tool === 'station') {
    hint.textContent = stationPending
      ? 'Type the label as written (a bare number takes the letters of the last station) and press Enter. Esc cancels.'
      : 'Click the station mark (it is not always next to its number). To place its label, select it and drag the label handle onto the number.';
    return;
  }
  if (state.tool === 'cut') {
    hint.textContent = [
      'Click one side of the passage where the section is cut, then the other side.',
      'Now click the side the section looks towards.',
    ][Math.min(state.draft.length, 1)] + ' Esc cancels.';
    return;
  }
  const area = toolArea(state.tool);
  if (area) {
    hint.textContent = `${AREA_TYPES[area].label}: click around its edge. It can go over the walls: it is cut off there. Enter, a double-click or a click on the first point closes it. Backspace removes the last point, Esc cancels.`;
    return;
  }
  const closed = LINE_KINDS[state.tool].closed;
  if (state.tool === 'ceiling') {
    hint.textContent =
      'Click along the ceiling step with the lower ceiling on your right, so the ticks point to it. R flips a finished one. Close it (Shift on the first point) for a dome: its ticks turn outward.';
    return;
  }
  if (state.tool === 'ledge') {
    hint.textContent =
      'Click along the ledge with the low side on your left, so the ticks point down. R flips a finished ledge. Close it (Shift on the first point) for a pit: its ticks turn inward.';
    return;
  }
  const start = LINE_HINTS[state.tool];
  if (start) {
    hint.textContent = `${start} Enter or a double-click finishes, Backspace removes the last point, Esc cancels.`;
    return;
  }
  hint.textContent = closed
    ? 'Click around the outline. Enter, a double-click or a click on the first point closes it. Esc cancels.'
    : 'Click along the wall. Enter or a double-click finishes. Hold Shift to snap to a line end and join it, or to the first point to close the line. Backspace removes the last point, Esc cancels.';
}

/**
 * The scrap new lines go into: the active one, else the scrap under the first click
 * (the smallest box containing it, or the nearest box), else a new plan scrap.
 */
function drawingScrap(p: Pt): Scrap | null {
  const store = state.store;
  if (!store) return null;
  const active = state.active ? store.scrap(state.active) : undefined;
  if (active && active.frame.kind === 'image') return active;
  const candidates = store.doc.scraps.filter((s) => state.visible.has(s.id));
  let best: Scrap | null = null;
  let bestScore = Infinity;
  for (const s of candidates) {
    const b = scrapBox(s);
    if (!b) continue;
    const dx = Math.max(b[0] - p[0], 0, p[0] - b[2]);
    const dy = Math.max(b[1] - p[1], 0, p[1] - b[3]);
    const outside = Math.hypot(dx, dy);
    // Inside a box beats outside; among boxes containing the point, the smallest wins.
    const score = outside > 0 ? 1e12 + outside : (b[2] - b[0]) * (b[3] - b[1]);
    if (score < bestScore) { bestScore = score; best = s; }
  }
  if (!best && candidates.length) best = candidates[0];
  if (!best && state.loaded?.image) {
    best = store.change(() => addScrap(store, 'plan', state.loaded!.image!.id));
  }
  if (!best) {
    flashHint('Pick the scrap to draw in from the scrap list first.');
    return null;
  }
  setActive(best.id);
  flashHint(`Drawing in ${best.id}. Click another scrap in the list to draw there instead.`);
  return best;
}

/** Show a short message in the hint bar over the drawing, where it gets noticed. */
let hintTimer = 0;
function flashHint(msg: string) {
  const hint = $('hint');
  hint.textContent = msg;
  hint.hidden = false;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(showHint, 4000);
}

function screenDist(a: Pt, b: Pt) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) * viewport.scale;
}

/** The item under a click. A finger also finds one a little way off, nearest first. */
function itemAt(x: number, y: number): SVGElement | null {
  for (const r of touch.on ? [0, 6, 12, 18] : [0]) {
    for (let k = 0; k < (r ? 8 : 1); k++) {
      const a = (k * Math.PI) / 4;
      const el = document.elementFromPoint(x + r * Math.cos(a), y + r * Math.sin(a))?.closest('#overlay .item');
      if (el) return el as SVGElement;
    }
  }
  return null;
}

function onCanvasClick(e: PointerEvent) {
  if (surveyView.loaded) return surveyView.select(itemAt(e.clientX, e.clientY));
  const store = state.store;
  if (!store || state.annotationsOff) return;
  const p = viewport.toImage(e.clientX, e.clientY);
  if (state.tool === 'area') return flashHint(touch.on ? 'Drag to draw a box, or pick Select to tap one item.' : 'Drag to draw a box, or press V to click one item.');
  if (state.tool === 'cut') return cutClick(p);
  if (state.tool === 'station') return stationClick(p);
  if (state.tool === 'text') return textClick(p);
  if (toolPoint(state.tool)) return pointClick(p);
  if (state.tool === 'scale' || state.tool === 'north' || state.tool === 'up') return calibrationClick(p, gridFree(e.altKey));
  if (state.tool === 'shot' || state.tool === 'info') return shotClick(p);
  if (state.tool !== 'select') {
    if (state.draft.length === 0 && !drawingScrap(p)) return;
    const snap = joining(e) ? drawSnapTarget(p) : null;
    state.snap = null;
    if (snap && snap.lineId === null) return finishDraft(true); // Shift on the start: close
    if (!snap && state.draft.length >= 3 && screenDist(p, state.draft[0]) <= snapPx()) return finishDraft(true);
    // A second click on the same spot finishes the line (the first click already placed the point).
    if (!snap && isDoubleClick(e) && state.draft.length) return finishDraft(false);
    state.draft.push(snap ? [...snap.at] : p);
    if (snap?.join) {
      if (state.draft.length === 1) state.draftStart = snap;
      else return finishDraft(false, snap);
    }
    drawDraft();
    drawSnap();
    return;
  }
  if (placingLabel) {
    stopPlacingLabel();
    return editStation((st) => (st.label_at = [Math.round(p[0]), Math.round(p[1])]));
  }
  if (touch.addPoint) return addPointAt(p);
  if (movingLine(e) && onHandle(e)) return; // pressed to move the line, but not dragged
  const hit = itemAt(e.clientX, e.clientY)?.dataset.id;
  const hitArea = hit ? store.find(hit) : null;
  // A click on an area selects its outline, if it has one.
  const id = hitArea?.kind === 'areas' ? outlineOf(hitArea.scrap, hitArea.item as Area)?.id ?? hit : hit;
  const double = isDoubleClick(e);
  if (e.shiftKey) {
    // Add an item to the selection, or take it out.
    const items = selectedItems().map((s) => s.item.id);
    if (!id || !store.doc.scraps.some((s) => selectables(s).some((i) => i.item.id === id))) return;
    state.selected = items.includes(id) ? items.filter((i) => i !== id) : [...items, id];
    state.vertex = null;
    showHint();
    return refreshUi();
  }
  if (id && (findShot(store.doc, id) || id === INFO_ID || store.find(id)?.kind === 'areas')) {
    state.selected = [id];
    state.vertex = null;
    showHint();
    return refreshUi();
  }
  const stHit = id ? findStation(store, id) ?? findPoint(store, id) : null;
  if (stHit) {
    state.selected = [id!];
    state.vertex = null;
    if (stHit.scrap.id !== state.active) state.active = stHit.scrap.id;
    showHint();
    return refreshUi();
  }
  const cutHit = id ? findCut(store, id) : null;
  if (cutHit) {
    // A click selects the cut; a second click on it goes to its section.
    if (double && state.selected[0] === id) return jumpToSection(cutHit.cut.section);
    state.selected = [id!];
    state.vertex = null;
    if (cutHit.scrap.id !== state.active) state.active = cutHit.scrap.id;
    showHint();
    return refreshUi();
  }
  const found = id ? store.line(id) : null;
  if (!found) {
    state.selected = [];
    state.vertex = null;
  } else if (e.altKey && state.selected[0] === hit) {
    const seg = nearestSegment(found.line, p);
    if (seg) {
      store.touched.add(found.scrap.id);
      state.vertex = store.change(() => insertPoint(found.line, seg.index, seg.at));
    }
  } else {
    state.selected = [id!];
    state.vertex = null;
    if (found.scrap.id !== state.active) state.active = found.scrap.id;
  }
  showHint();
  refreshUi();
}

/**
 * What a drag moves, if not the view: with the Area tool (or Shift) it draws a selection box, and on the
 * selection it moves that. Other items have to be selected first, so that a drag on a dense sketch still pans.
 */
function grabAt(e: PointerEvent): Grab | null {
  if (!state.store || surveyView.loaded || state.annotationsOff) return null;
  if (state.tool === 'area' || (state.tool === 'select' && e.shiftKey)) return grabBox(e);
  if (state.tool !== 'select' || touch.addPoint) return null;
  const start = viewport.toImage(e.clientX, e.clientY);
  if (state.selected.length > 1) return inGroupBox(start) ? grabItems(start) : null;
  const sel = primaryLine();
  // A finger covers the line's points too, so it moves the line only when asked to.
  if (!sel || !state.visible.has(sel.scrap.id) || (touch.on && !touch.moveLine)) return null;
  const seg = nearestSegment(sel.line, start);
  // An area can be dragged from anywhere inside it.
  const area = areaOf(sel.scrap, sel.line);
  if (area && itemAt(e.clientX, e.clientY)?.dataset.id === area.id) return grabItems(start);
  if (!onHandle(e) && (!seg || seg.dist * viewport.scale > (touch.on ? TOUCH_SNAP : LINE_HIT))) return null;
  return grabItems(start);
}

/** Move the selected items together. */
function grabItems(start: Pt): Grab {
  const from = structuredClone(selectedItems());
  let moved = false;
  let still = true;
  const done = (keep: boolean) => {
    if (moved && !keep) state.store?.abort();
    refreshUi();
  };
  return {
    move(x, y) {
      const store = state.store;
      if (!store) return;
      if (!moved) {
        store.checkpoint();
        moved = true;
      }
      const p = viewport.toImage(x, y);
      const [dx, dy] = [Math.round(p[0] - start[0]), Math.round(p[1] - start[1])];
      still = !dx && !dy;
      for (const old of from) {
        const now = store.find(old.item.id);
        if (!now) continue;
        store.touched.add(now.scrap.id);
        shiftItem({ kind: now.kind, item: now.item } as Selectable, old, dx, dy);
      }
      scheduleRedraw();
    },
    end: () => done(!still),
    cancel: () => done(false),
  };
}

/** Draw a box, and select what is completely inside it. Shift adds to the selection. */
function grabBox(e: PointerEvent): Grab {
  const start = viewport.toImage(e.clientX, e.clientY);
  const add = e.shiftKey;
  return {
    move(x, y) {
      const p = viewport.toImage(x, y);
      state.box = normBox(start, p) as Box;
      drawDraft();
    },
    end() {
      const box = state.box;
      state.box = null;
      drawDraft();
      const store = state.store;
      if (!store || !box) return;
      const found = idsInside(store.doc, state.visible, box);
      if (!found.length) return flashHint('Nothing is completely inside the box. Draw it around whole lines and symbols.');
      state.selected = [...new Set([...(add ? selectedItems().map((s) => s.item.id) : []), ...found])];
      state.vertex = null;
      setTool('select');
      refreshUi();
    },
    cancel() {
      state.box = null;
      drawDraft();
    },
  };
}

/** The selected lines, symbols, stations and cuts. */
function selectedItems(): Selectable[] {
  return state.selected.flatMap((id) => {
    const f = state.store?.find(id);
    return f && f.kind !== 'areas' ? [{ kind: f.kind, item: f.item } as Selectable] : [];
  });
}

/** The dashed box around several selected items, a little larger than they are. A drag inside it moves them. */
function groupBox(): Box | null {
  if (state.tool !== 'select' || state.selected.length < 2) return null;
  const b = boxAround(selectedItems());
  const pad = GROUP_PAD / viewport.scale;
  return b && [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
}

function inGroupBox([x, y]: Pt): boolean {
  const b = groupBox();
  return !!b && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
}

/** Whether a pointer is over a point of the selected line (e.target is the canvas once it has captured the pointer). */
const onHandle = (e: PointerEvent) => !!document.elementFromPoint(e.clientX, e.clientY)?.closest('#handles circle');

/** Add a point to the selected line where it passes nearest a tap (the Add point button). */
function addPointAt(p: Pt) {
  const sel = primaryLine();
  const seg = sel && nearestSegment(sel.line, p);
  if (!seg || seg.dist * viewport.scale > 2 * TOUCH_SNAP) return flashHint('Tap closer to the selected line.');
  touch.addPoint = false;
  editLine((_, line) => (state.vertex = insertPoint(line, seg.index, seg.at)));
  showHint();
  refreshUi();
}

// ---- Station tool: click the mark, then the number, then type the label ----

/** Set while the label input is open for a placed mark. */
let stationPending = false;
const stationInput = $<HTMLInputElement>('stationInput');

function stationClick(p: Pt) {
  if (stationPending) return; // the label input is open
  if (!drawingScrap(p)) return;
  state.draft = [p];
  openStationInput();
}

/** The label to suggest: one up from the last station placed, or the last in the file. */
let lastStation: { label: string; prefix: string } | null = null;
function suggestion(): { label: string; prefix: string } {
  if (lastStation) return { label: nextLabel(lastStation.label), prefix: lastStation.prefix };
  const all = state.store?.doc.scraps.flatMap((s) => s.stations ?? []) ?? [];
  const last = all[all.length - 1];
  if (!last) return { label: '', prefix: '' };
  const prefix = namePrefix(last.name);
  return { label: nextLabel(last.label_text ?? last.name?.slice(prefix.length)), prefix };
}

/** Move an input box that would stick out of the drawing area back into it. */
function keepInStage(input: HTMLInputElement) {
  const { clientWidth, clientHeight } = $('stage');
  const inside = (v: string, max: number) => `${Math.max(4, Math.min(parseFloat(v), max - 4))}px`;
  input.style.left = inside(input.style.left, clientWidth - input.offsetWidth);
  input.style.top = inside(input.style.top, clientHeight - input.offsetHeight);
}

function openStationInput() {
  stationPending = true;
  const s = viewport.scale;
  const [x, y] = state.draft[1] ?? state.draft[0];
  stationInput.style.left = `${Math.round(viewport.tx + x * s + 10)}px`;
  stationInput.style.top = `${Math.round(viewport.ty + y * s - 12)}px`;
  stationInput.value = suggestion().label;
  stationInput.hidden = false;
  keepInStage(stationInput);
  stationInput.focus();
  stationInput.select();
  state.cursor = null;
  showHint();
  drawDraft();
}

function closeStationInput() {
  if (!stationPending) return;
  stationPending = false;
  stationInput.hidden = true;
  state.draft = [];
  drawDraft();
}

stationInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') {
    closeStationInput();
    showHint();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    finishStation();
  }
});
stationInput.addEventListener('blur', () => setTimeout(() => { if (stationPending && document.activeElement !== stationInput) closeStationInput(); }, 0));

function finishStation() {
  const store = state.store;
  const label = stationInput.value.trim();
  const [at, labelAt] = state.draft;
  const scrap = state.active ? store?.scrap(state.active) : undefined;
  if (!label) return flashHint('Type the station label, or press Esc to cancel.');
  if (!store || !scrap || !at) return closeStationInput();
  const prefix = /^\d+[A-Za-z]?$/.test(label) ? suggestion().prefix : namePrefix(label);
  const name = stationName(label, prefix);
  store.change(() => addStation(store, scrap, at, labelAt ?? null, label, name));
  lastStation = { label, prefix };
  closeStationInput();
  flashHint(`Added station ${name}. Click the next station mark.`);
}

// ---- Shot tool: two clicks for the box around the row, then type the shot in the panel ----

function shotClick(p: Pt) {
  const store = state.store!;
  if (!imageId()) return warn('Open the scan first: shots are boxed where they are written on it.');
  if (state.draft.length === 0) {
    (document.activeElement as HTMLElement | null)?.blur(); // commits a field still being typed in
    state.draft = [p];
    showHint();
    return drawDraft();
  }
  if (screenDist(p, state.draft[0]) < snapPx()) return flashHint('Click the opposite corner.');
  const box = normBox(state.draft[0], p);
  state.draft = [];
  state.cursor = null;
  if (state.tool === 'info') {
    const image = imageId()!;
    store.change((doc) => editInfo(doc, (i) => (i.source = { image, bbox: box })));
    setTool('select');
    state.selected = [INFO_ID];
    showHint();
    refreshUi();
    setPanel(true);
    $('infoTitle').focus();
    return;
  }
  const sh = store.change(() => addShot(store, imageId()!, box));
  state.selected = [sh.id];
  state.vertex = null;
  refreshUi();
  showHint();
  setPanel(true);
  // Type the shot straight away, starting with what is not guessed already.
  const first = shotInputs[sh.from ? 2 : 0];
  first.focus();
  first.select();
}

// ---- Scale and North tools: two clicks along the bar or the arrow ----

let lengthPending = false;
const lengthInput = $<HTMLInputElement>('lengthInput');

function calibrationClick(p: Pt, free = false) {
  if (lengthPending) return;
  const store = state.store!;
  if (!imageId()) return warn('Open the scan first: the scale and north belong to it.');
  const scrap = state.active ? store.scrap(state.active) : undefined;
  const dir = activeDirection();
  if (state.tool === 'up' && !dir) {
    state.draft = [];
    return flashHint('Pick a plan or profile scrap in the list first: north or up is set for one scrap at a time.');
  }
  if (state.draft.length === 0) {
    state.draft = [p];
    showHint();
    return drawDraft();
  }
  if (screenDist(p, state.draft[0]) < snapPx()) return flashHint('Click the other end.');
  state.draft.push(gridSnap(state.draft[0], p, free));
  if (state.tool === 'north') {
    const [from, to] = state.draft;
    state.draft = [];
    state.cursor = null;
    store.change(() => setNorthArrow(store.doc, imageId()!, from, to));
    flashHint(`North is ${bearing(from, to)}° clockwise from page up.`);
    return drawDraft();
  }
  if (state.tool === 'up') {
    const deg = bearing(state.draft[0], state.draft[1]);
    state.draft = [];
    state.cursor = null;
    store.change(() => {
      setDirection(scrap!, deg);
      touchItem(scrap!);
    });
    flashHint(`${dir!.name} in ${scrap!.id} is ${deg}° clockwise from page up.`);
    return drawDraft();
  }
  // Scale: ask for the length of the bar.
  lengthPending = true;
  const s = viewport.scale;
  const [a, b] = state.draft;
  lengthInput.style.left = `${Math.round(viewport.tx + ((a[0] + b[0]) / 2) * s - 40)}px`;
  lengthInput.style.top = `${Math.round(viewport.ty + ((a[1] + b[1]) / 2) * s + 14)}px`;
  const old = calibrationOf(store.doc, imageId()!)?.scale_bar;
  lengthInput.value = old ? `${old.length} ${old.unit}` : '5 m';
  lengthInput.hidden = false;
  keepInStage(lengthInput);
  lengthInput.focus();
  lengthInput.select();
  state.cursor = null;
  showHint();
  drawDraft();
}

function closeLengthInput() {
  if (!lengthPending) return;
  lengthPending = false;
  lengthInput.hidden = true;
  state.draft = [];
  drawDraft();
  showHint();
}

lengthInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') return closeLengthInput();
  if (e.key !== 'Enter') return;
  e.preventDefault();
  finishLength();
});
function finishLength() {
  const v = parseLength(lengthInput.value);
  if (!v) return flashHint('Type the bar length, such as 5 m or 10 ft.');
  const [from, to] = state.draft;
  const store = state.store!;
  closeLengthInput();
  store.change(() => setScaleBar(store.doc, imageId()!, from, to, v.length, v.unit));
  const cal = calibrationOf(store.doc, imageId()!);
  flashHint(`Scale: ${cal?.px_per_m} px per metre.`);
}
lengthInput.addEventListener('blur', () => setTimeout(() => { if (lengthPending && document.activeElement !== lengthInput) closeLengthInput(); }, 0));

// ---- Text tool: click the middle of the writing, type it ----

let textPending: Pt | null = null;
const textInput = $<HTMLInputElement>('textInput');

function textClick(p: Pt) {
  if (textPending) return;
  if (!drawingScrap(p)) return;
  textPending = p;
  const s = viewport.scale;
  textInput.style.left = `${Math.round(viewport.tx + p[0] * s - 40)}px`;
  textInput.style.top = `${Math.round(viewport.ty + p[1] * s - 12)}px`;
  textInput.value = '';
  textInput.hidden = false;
  keepInStage(textInput);
  textInput.focus();
  draftG.innerHTML = `<circle cx="${round(p[0] * s)}" cy="${round(p[1] * s)}" r="3"/>`;
  showHint();
}

function closeTextInput() {
  if (!textPending) return;
  textPending = null;
  textInput.hidden = true;
  draftG.innerHTML = '';
  showHint();
}

textInput.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') return closeTextInput();
  if (e.key !== 'Enter') return;
  e.preventDefault();
  finishText();
});
function finishText() {
  const text = textInput.value.trim();
  const at = textPending;
  const store = state.store;
  const scrap = state.active ? store?.scrap(state.active) : undefined;
  if (!text) return flashHint('Type the text, or press Esc to cancel.');
  closeTextInput();
  if (!store || !scrap || !at) return;
  store.change(() => addLabel(store, scrap, at, text));
}

// ---- Point tools: click where the symbol goes, and for some a second click the way it points ----

function pointClick(p: Pt) {
  const type = POINT_TYPES[toolPoint(state.tool)!];
  const at = state.draft[0];
  if (at) return finishPoint(screenDist(p, at) > snapPx() ? bearing(at, p) : 0);
  if (!drawingScrap(p)) return;
  state.draft = [p];
  if (!type.directed) return finishPoint(0);
  showHint();
  drawDraft();
}

function finishPoint(deg: number) {
  const store = state.store;
  const type = toolPoint(state.tool);
  const at = state.draft[0];
  const scrap = state.active ? store?.scrap(state.active) : undefined;
  state.draft = [];
  state.cursor = null;
  if (!store || !scrap || !type || !at) return drawDraft();
  placed(store.change(() => addPoint(store, scrap, type, at, deg)));
}

/** A new point is selected, so the panel can change it and Delete removes it. The tool stays, for the next one. */
function placed(p: Point) {
  state.selected = [p.id];
  state.vertex = null;
  showHint();
  refreshUi();
}
textInput.addEventListener('blur', () => setTimeout(() => { if (textPending && document.activeElement !== textInput) closeTextInput(); }, 0));

/** The plan scrap a new cut goes into: the active one, else the one under the first click. */
function cutScrap(p: Pt): Scrap | null {
  const store = state.store;
  if (!store) return null;
  const isPlan = (s: Scrap) => s.projection !== 'cross-section' && s.frame?.kind === 'image';
  const active = state.active ? store.scrap(state.active) : undefined;
  if (active && isPlan(active)) return active;
  let best: Scrap | null = null;
  let bestScore = Infinity;
  for (const s of store.doc.scraps.filter((s) => isPlan(s) && state.visible.has(s.id))) {
    const b = scrapBox(s);
    if (!b) continue;
    const outside = Math.hypot(Math.max(b[0] - p[0], 0, p[0] - b[2]), Math.max(b[1] - p[1], 0, p[1] - b[3]));
    const score = outside > 0 ? 1e12 + outside : (b[2] - b[0]) * (b[3] - b[1]);
    if (score < bestScore) { bestScore = score; best = s; }
  }
  if (!best) {
    flashHint('A cut goes in a plan scrap. Draw the passage walls first, or add a plan scrap from the scrap list.');
    return null;
  }
  if (best.id !== state.active) {
    setActive(best.id);
    flashHint(`Cutting across ${best.id}.`);
  }
  return best;
}

/** Cut tool: click across the passage (from, to), then on the side the section looks towards. */
function cutClick(p: Pt) {
  const store = state.store!;
  if (state.draft.length === 0) {
    if (!cutScrap(p)) return;
    state.draft = [p];
  } else if (state.draft.length === 1) {
    if (screenDist(p, state.draft[0]) < snapPx()) return flashHint('Click the other side of the passage.');
    state.draft.push(p);
  } else {
    const [from, to] = state.draft;
    const scrap = state.active ? store.scrap(state.active) : undefined;
    state.draft = [];
    state.cursor = null;
    if (!scrap) return drawDraft();
    const { section } = store.change(() => addCut(store, scrap, from, to, sideOf(from, to, p), state.loaded?.image?.id ?? null));
    // Go straight on to drawing the section's outline.
    state.selected = [];
    setTool('wall');
    setActive(section.id);
    flashHint(`Added ${section.id}. Draw its outline with the Wall tool where it is sketched, then press X for the next cut.`);
    return;
  }
  showHint();
  drawDraft();
}

/**
 * Double-clicks are detected here, not with the dblclick event: the browser doesn't send
 * dblclick (or the second click) while the canvas holds pointer capture for panning.
 */
const DOUBLE_CLICK_MS = 500;
let lastClick = { t: 0, x: 0, y: 0 };
function isDoubleClick(e: PointerEvent): boolean {
  const double = e.timeStamp - lastClick.t < DOUBLE_CLICK_MS && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < (touch.on ? TOUCH_SNAP : 6);
  // A third quick click starts over rather than counting as another double-click.
  lastClick = double ? { t: 0, x: 0, y: 0 } : { t: e.timeStamp, x: e.clientX, y: e.clientY };
  return double;
}

/** The join point near p for the line being drawn, if any. */
function drawSnapTarget(p: Pt): SnapTarget | null {
  const scrap = state.active ? state.store?.scrap(state.active) : undefined;
  const kind = drawnKind(state.tool);
  if (!scrap || !kind) return null;
  const q: SnapQuery = { scrap, type: kind.type, subtype: kind.subtype, draft: state.draft };
  return nearestJoin(q, p, joinPx() / viewport.scale);
}

function finishDraft(closedByClick: boolean, endOn: SnapTarget | null = null) {
  if (toolPoint(state.tool)) return finishPoint(0);
  if (state.tool === 'cut') return;
  if (state.tool === 'station') return;
  if (state.tool === 'shot' || state.tool === 'info') { state.draft = []; return drawDraft(); }
  const store = state.store;
  const startOn = state.draftStart;
  state.draftStart = null;
  state.snap = null;
  const kind = drawnKind(state.tool);
  const area = toolArea(state.tool);
  // A double-click also adds its two clicks as points: drop points that land on the previous one.
  const pts = state.draft.filter((p, i, a) => i === 0 || screenDist(p, a[i - 1]) > 2);
  state.draft = [];
  state.cursor = null;
  const closed = kind ? kind.closed || closedByClick : false;
  const scrap = state.active ? store?.scrap(state.active) : undefined;
  if (!store || !kind || !scrap || pts.length < (closed ? 3 : 2)) {
    drawDraft();
    if (pts.length > 0) warn(closed ? 'An outline needs at least 3 points.' : 'A line needs at least 2 points.');
    return;
  }
  const line = store.change(() => {
    if (area) return addArea(store, scrap, area, pts).outline;
    const drawn = addLine(store, scrap, state.tool, pts, closed);
    return closed ? drawn : joinDrawnLine(store, scrap, drawn, startOn?.lineId ?? null, endOn?.lineId ?? null);
  });
  state.selected = [line.id];
  refreshUi();
}

// Dragging a handle moves that point.
let pointDrag: { id: number; index: number; moved: boolean; snap: SnapTarget | null; x: number; y: number } | null = null;
/** The handle nearest a press: a finger's handles are larger than they look and can overlap. */
function handleAt(e: PointerEvent): number | null {
  if (!(e.target as Element).closest('circle')) return null;
  const p = viewport.toImage(e.clientX, e.clientY);
  const d = (handlePoints() ?? []).map((h) => screenDist(h, p));
  return d.length ? d.indexOf(Math.min(...d)) : null;
}
handlesG.addEventListener('pointerdown', (e) => {
  if (touch.addPoint || pointDrag) return; // a tap for the canvas, or a second finger
  if (movingLine(e) && primaryLine()) return; // moves the whole line (grabAt)
  const index = handleAt(e);
  if (index === null || e.button !== 0 || !state.store) return;
  e.stopPropagation();
  if (e.pointerType === 'touch') viewport.addTouch(e);
  if (e.altKey && primaryLine()) {
    state.vertex = index;
    return deleteVertex();
  }
  state.store.checkpoint();
  pointDrag = { id: e.pointerId, index, moved: false, snap: null, x: e.clientX, y: e.clientY };
  state.vertex = index;
  handlesG.setPointerCapture(e.pointerId);
  renderLinePanel();
  drawHandles();
  showHint();
});
handlesG.addEventListener('pointermove', (e) => {
  if (!pointDrag || e.pointerId !== pointDrag.id) return;
  // A finger wobbles during a tap: that selects the point without moving it.
  if (!pointDrag.moved && e.pointerType === 'touch' && Math.hypot(e.clientX - pointDrag.x, e.clientY - pointDrag.y) < 6) return;
  const ptSel = primaryPoint();
  if (ptSel && state.store) {
    if (!pointDrag.moved) state.store.touched.add(ptSel.scrap.id);
    pointDrag.moved = true;
    const [x, y] = viewport.toImage(e.clientX, e.clientY);
    if (pointDrag.index === 0) ptSel.point.at = [Math.round(x), Math.round(y)];
    else setOrientation(ptSel.point, bearing(ptSel.point.at, [x, y]));
    touchItem(ptSel.point);
    return scheduleRedraw();
  }
  const b = selectedBox();
  if (b && state.store) {
    pointDrag.moved = true;
    const [x, y] = viewport.toImage(e.clientX, e.clientY);
    if (pointDrag.index === 0) [b[0], b[1]] = [Math.round(x), Math.round(y)];
    else [b[2], b[3]] = [Math.round(x), Math.round(y)];
    const shSel = primaryShot();
    if (shSel) touchShot(shSel);
    else editInfo(state.store.doc, () => {});
    return scheduleRedraw();
  }
  const stSel = primaryStation();
  if (stSel && state.store) {
    if (!pointDrag.moved) state.store.touched.add(stSel.scrap.id);
    pointDrag.moved = true;
    const [x, y] = viewport.toImage(e.clientX, e.clientY);
    stSel.station[pointDrag.index === 0 ? 'at' : 'label_at'] = [Math.round(x), Math.round(y)];
    touchItem(stSel.station);
    return scheduleRedraw();
  }
  const c = primaryCut();
  if (c && state.store) {
    if (!pointDrag.moved) state.store.touched.add(c.scrap.id);
    pointDrag.moved = true;
    moveCutEnd(c.cut, pointDrag.index === 0 ? 'from' : 'to', viewport.toImage(e.clientX, e.clientY));
    return scheduleRedraw();
  }
  const sel = primaryLine();
  if (!sel || !state.store) return;
  const [x, y] = viewport.toImage(e.clientX, e.clientY);
  if (!pointDrag.moved) {
    touchItem(sel.line);
    state.store.touched.add(sel.scrap.id);
    pointDrag.moved = true;
  }
  // With Shift, snap to a join point. Only the ends of a line join; a middle point just snaps.
  const last = sel.line.points.length - 1;
  const end = sel.line.closed ? null : pointDrag.index === 0 ? 0 : pointDrag.index === last ? 1 : null;
  const q: SnapQuery = { scrap: sel.scrap, type: sel.line.type, subtype: sel.line.subtype, dragging: { lineId: sel.line.id, end } };
  const snap = joining(e) ? nearestJoin(q, [x, y], joinPx() / viewport.scale) : null;
  pointDrag.snap = snap;
  state.snap = snap;
  sel.line.points[pointDrag.index] = snap ? [...snap.at] : [Math.round(x), Math.round(y)];
  scheduleRedraw();
});
const endPointDrag = (e: PointerEvent) => {
  if (!pointDrag || e.pointerId !== pointDrag.id) return;
  const snap = pointDrag.snap;
  const sel = primaryLine();
  const box = selectedBox();
  if (box && pointDrag.moved) box.splice(0, 4, ...normBox([box[0], box[1]], [box[2], box[3]]));
  if (!pointDrag.moved) state.store?.dropCheckpoint();
  else if (snap?.join && sel && snap.lineId) {
    // Release on a join point: close the line on itself, or join the other line onto it.
    if (snap.lineId === sel.line.id) {
      closeAtEnds(sel.line);
    } else {
      const other = state.store!.line(snap.lineId);
      if (other) joinLines(sel.scrap, sel.line, other.line);
    }
    state.vertex = null;
  }
  pointDrag = null;
  state.snap = null;
  refreshUi();
};
// A second finger means a pinch: put the point back and let the viewport zoom.
svg.addEventListener('pointerdown', (e) => {
  if (!pointDrag || e.pointerId === pointDrag.id) return;
  const { moved } = pointDrag;
  pointDrag = null;
  state.snap = null;
  if (moved) state.store?.abort();
  else state.store?.dropCheckpoint();
  refreshUi();
}, true);
handlesG.addEventListener('pointerup', endPointDrag);
handlesG.addEventListener('pointercancel', endPointDrag);

// ---- Cut links: click a cut to jump to its cross section ----

function jumpToSection(target: string | undefined) {
  const scrap = target ? state.store?.scrap(target) : undefined;
  if (!scrap) return;
  setActive(scrap.id);
  zoomToScrap(scrap);
}

/** Focusing a scrap zooms in no further than this (200%), so a small cross section keeps its surroundings. */
const FOCUS_MAX_SCALE = 2;
/** A cross section's view takes in its cut too, unless that needs zooming out below this. */
const FOCUS_WITH_CUT_MIN_SCALE = 0.8;

function zoomToScrap(s: Scrap) {
  const b = placementOf(s)?.sheet ?? scrapBox(s);
  if (!b) return;
  const cuts = state.store!.doc.scraps.flatMap((p) => (p.cuts ?? []).filter((c) => c.section === s.id));
  if (cuts.length) {
    const xs = [b[0], b[2], ...cuts.flatMap((c) => [c.from[0], c.to[0]])];
    const ys = [b[1], b[3], ...cuts.flatMap((c) => [c.from[1], c.to[1]])];
    const both: [number, number, number, number] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    if (viewport.fitScale(both, 60) >= FOCUS_WITH_CUT_MIN_SCALE) return viewport.fitRect(both, 60, FOCUS_MAX_SCALE);
  }
  viewport.fitRect(b, 60, FOCUS_MAX_SCALE);
}

$('showAll').onclick = () => {
  state.visible = new Set(state.store?.doc.scraps.map((s) => s.id) ?? []);
  refreshUi();
};

// ---- Hover info and cursor position ----

overlay.addEventListener('pointerover', (e) => {
  const el = (e.target as Element).closest('.item') as SVGElement | null;
  if (surveyView.loaded) {
    const data = el && surveyView.itemData(el);
    if (data) $('itemInfo').textContent = data;
    return;
  }
  const id = el?.dataset.id;
  if (id === INFO_ID && state.store) {
    $('itemInfo').textContent = 'survey_info\n' + JSON.stringify(infoOf(state.store.doc), null, 1);
    return;
  }
  const sh = id && state.store ? findShot(state.store.doc, id) : null;
  if (sh) {
    $('itemInfo').textContent = 'survey shot\n' + JSON.stringify(sh, null, 1);
    return;
  }
  const found = id ? state.store?.find(id) : null;
  if (!found) return;
  // Shown as it is stored: in metres on a sheet without a scan.
  const stored = unplacedDoc({ ...state.store!.doc, scraps: [found.scrap] }).scraps[0][found.kind]!.find((i) => i.id === id);
  const item = { ...(stored as unknown as Record<string, unknown>) };
  if (Array.isArray(item.points) && item.points.length > 4) item.points = `${item.points.length} points`;
  $('itemInfo').textContent = `scrap: ${found.scrap.id}\n` + JSON.stringify(item, null, 1);
});

svg.addEventListener('pointermove', (e) => {
  const p = viewport.toImage(e.clientX, e.clientY);
  $('coords').textContent = state.store ? cursorText(p) : surveyView.loaded ? surveyView.cursorText(p) : '–';
  lastPointer = { x: e.clientX, y: e.clientY, shift: e.shiftKey, alt: e.altKey };
  $('stage').classList.toggle('over-group', !surveyView.loaded && !state.annotationsOff && inGroupBox(p));
  if (pointDrag) return;
  if (state.tool !== 'select' && state.tool !== 'area' && !touch.on) updateDrawSnap(p, e.shiftKey);
});

/** The cursor position: in the scrap's own units on a sheet without a scan, else in scan pixels. */
function cursorText(p: Pt): string {
  for (const s of state.store!.doc.scraps) {
    const at = placementOf(s);
    if (!at || p[0] < at.sheet[0] || p[1] < at.sheet[1] || p[0] > at.sheet[2] || p[1] > at.sheet[3]) continue;
    const [x, y] = toLocal(at, p);
    return `x ${x.toFixed(2)}  y ${y.toFixed(2)} ${s.frame.unit ?? 'm'}`;
  }
  return `x ${Math.round(p[0])}  y ${Math.round(p[1])} px`;
}

let lastPointer = { x: 0, y: 0, shift: false, alt: false };
/** While drawing, show the snap under the pointer (Shift) and the rubber band to it. */
function updateDrawSnap(p: Pt, shift: boolean) {
  const snap = shift ? drawSnapTarget(p) : null;
  state.snap = snap;
  state.cursor = state.draft.length ? (snap ? snap.at : p) : null;
  drawDraft();
  drawSnap();
}
// Pressing or releasing Shift updates the snap without moving the mouse.
for (const type of ['keydown', 'keyup'] as const) {
  window.addEventListener(type, (e) => {
    if (e.key !== 'Shift' || state.tool === 'select' || state.tool === 'area' || !state.store) return;
    updateDrawSnap(viewport.toImage(lastPointer.x, lastPointer.y), type === 'keydown');
  });
}

// ---- Loading ----

function show(loaded: Loaded | LoadedSurvey) {
  if ('kind' in loaded) return showSurvey(loaded);
  surveyView.close();
  const old = state.loaded?.image?.url;
  if (old && old !== loaded.image?.url) URL.revokeObjectURL(old);
  const store = new Store(loaded.doc);
  store.onChange(() => {
    showAnnotations(true); // an edit from the panel, undo or redo: show what changed
    refreshUi();
  });
  Object.assign(state, { store, loaded, visible: new Set(loaded.doc.scraps.map((s) => s.id)), active: undefined, selected: [], vertex: null, draft: [] });
  gridReader = null;
  if (loaded.image) {
    const img = new Image();
    img.src = loaded.image.url;
    gridReader = new GridReader(img);
    scanEl.setAttribute('href', loaded.image.url);
    scanEl.style.display = '';
  } else {
    scanEl.removeAttribute('href');
    scanEl.style.display = 'none';
  }
  opened(loaded);
}

/** Open a survey file in place of a sketch. */
function showSurvey(loaded: LoadedSurvey) {
  if (state.loaded?.image) URL.revokeObjectURL(state.loaded.image.url);
  Object.assign(state, { store: null, loaded: null, visible: new Set(), active: undefined, selected: [], vertex: null, draft: [] });
  gridReader = null;
  scanEl.removeAttribute('href');
  scanEl.style.display = 'none';
  surveyView.open(loaded);
  opened(loaded);
}

function opened(loaded: Loaded | LoadedSurvey) {
  openings++; // whatever else is still loading is out of date
  hideBanner(); // it was about the file open before
  $('docName').textContent = loaded.name;
  renderFiles();
  $('empty').hidden = true;
  setMenu(false);
  $('warnings').textContent = loaded.warnings.join(' ');
  document.title = `${loaded.name} – Cave sketch annotator`;
  setTool('select');
  refreshUi();
  viewport.fit();
}

function warn(msg: string) {
  $('warnings').textContent = msg;
  if (openStore()) flashHint(msg);
}

function fail(err: unknown) {
  if (err instanceof DOMException && err.name === 'AbortError') return; // a picker was cancelled
  console.error(err);
  hideBanner();
  warn(err instanceof Error ? err.message : String(err));
}

/** Ask a question in the banner. Resolves with the index of the button pressed. */
function ask(html: string, buttons: string[]): Promise<number> {
  return new Promise((resolve) => {
    const banner = $('banner');
    banner.innerHTML = `<span>${html}</span>` + buttons.map((b, i) => `<button data-i="${i}">${esc(b)}</button>`).join('');
    banner.hidden = false;
    banner.querySelectorAll('button').forEach((btn) => {
      btn.onclick = () => {
        hideBanner();
        resolve(Number(btn.dataset.i));
      };
    });
  });
}

function hideBanner() {
  $('banner').hidden = true;
  $('banner').innerHTML = '';
}

/**
 * Ask for the scan with a banner button: a file picker can only open from a click. With the scraps file's
 * `handle`, its folder can be opened instead, which rejects with an AbortError: the folder takes over from there.
 */
async function pickImage(expected: PageImage, handle: FileSystemFileHandle | null = null): Promise<Blob | null> {
  const folder = handle && canPickFolder ? ['Open its folder…'] : [];
  const buttons = [...folder, 'Pick scan…', 'Continue without it'];
  const how = folder.length ? 'Open the folder that holds both, or pick the scan' : 'Pick it';
  const choice = buttons[await ask(`The scan <b>${esc(expected.path)}</b> could not be opened from here. ${how} to draw the scraps over it.`, buttons)];
  if (choice === 'Continue without it') return null;
  if (choice === 'Open its folder…') {
    if (!(await openFolderOf(handle!))) return pickImage(expected, handle);
    throw new DOMException('Opened from its folder', 'AbortError');
  }
  return new Promise((resolve) => {
    const input = $<HTMLInputElement>('pickInput');
    input.value = '';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

async function okToDiscard(): Promise<boolean> {
  if (!openStore()?.dirty) return true;
  return (await ask('There are unsaved changes.', ['Discard them', 'Cancel'])) === 0;
}

$('open').onclick = async () => {
  if (!('showOpenFilePicker' in window)) return $<HTMLInputElement>('openInput').click();
  const handle = await pickFile();
  if (handle) openPicked(await handle.getFile(), handle).catch(fail);
};
$<HTMLInputElement>('openInput').onchange = (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) openPicked(file, null).catch(fail);
};

/** Open a picked or dropped file, whatever it is. */
async function openPicked(file: File, handle: FileSystemFileHandle | null) {
  const kind = await fileKind(file);
  if (kind === 'zip') return openZipFile(file, handle);
  if (!(await okToDiscard())) return;
  if (kind === 'image') return show(await loadImageFile(file));
  // A picked file gives no access to its folder, so the scan is asked for.
  const loaded = await loadFile(await file.text(), file.name, async () => null, (expected) => pickImage(expected, handle));
  if (handle) loaded.target = { kind: 'handle', handle };
  show(loaded);
}

/** The open folder or zip, listed in the panel. */
let files: FileSet | null = null;

// A file picker can't pick a folder, so folders have a button of their own.
const canPickFolder = 'showDirectoryPicker' in window;
if (!canPickFolder) {
  const b = $<HTMLButtonElement>('openFolder');
  b.disabled = true;
  b.title = 'Opening folders needs Chrome or Edge. A zip of the folder works in any browser.';
}
$('openFolder').onclick = async () => {
  const root = await pickFolder({ id: 'cavemap' });
  if (root) openFolder(root).then((set) => showFiles(set)).catch(fail);
};

/** Null when cancelled. */
async function pickFolder(where: { id: string } | { startIn: FileSystemHandle }): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (window as any).showDirectoryPicker({ ...where, mode: 'readwrite' });
  } catch {
    return null;
  }
}

/** Ask for the folder a picked file is in, and open the file from there. Unsaved changes were already asked about. False when cancelled. */
async function openFolderOf(handle: FileSystemFileHandle): Promise<boolean> {
  const root = await pickFolder({ startIn: handle });
  if (!root) return false;
  const path = await root.resolve(handle);
  await showFiles(await openFolder(root), path?.join('/'), true);
  return true;
}

// Dropping a file or a folder on the page opens it. A hosted copy with its own files opens only those.
const hasFiles = (e: DragEvent) => !bundled && !!e.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  const item = [...e.dataTransfer!.items].find((i) => i.kind === 'file');
  if (item) openDropped(item).catch(fail);
});

async function openDropped(item: DataTransferItem) {
  // All of these have to be asked for before the first await, while the drop event lasts.
  const file = item.getAsFile();
  const isFolder = !!item.webkitGetAsEntry()?.isDirectory;
  const handle: FileSystemHandle | null = 'getAsFileSystemHandle' in item ? await (item as any).getAsFileSystemHandle() : null;
  if (handle?.kind === 'directory') return showFiles(await openFolder(handle as FileSystemDirectoryHandle));
  if (isFolder) throw new Error('Opening a folder needs Chrome or Edge. A zip of the folder works in any browser.');
  if (file) await openPicked(file, handle as FileSystemFileHandle | null);
}

async function openZipFile(file: File, handle: FileSystemFileHandle | null) {
  const zip = await openZip(file, handle, async () => (await ask('Another program changed this zip after you opened it. Saving replaces all of it.', ['Replace it', 'Cancel'])) === 0);
  if (!zip.paths.some((p) => SCRAPS_EXT.test(p) || IMAGE_EXT.test(p) || SURVEY_EXT.test(p))) {
    throw new Error(`${file.name} has no scans, scraps files or survey files. A TopoDroid export has to be imported first (tools/topodroid).`);
  }
  await showFiles(zip);
}

// ---- GitHub ----

const gitHubDialog = $<HTMLDialogElement>('gitHubDialog');

/** Ask for the repository and key, filled in with the ones used last. `repo` comes from ?repo= in the address. */
function askGitHub(repo?: string, problem = '') {
  const last = savedLogin();
  $<HTMLInputElement>('ghRepo').value = repo ?? last?.repo ?? '';
  $<HTMLInputElement>('ghToken').value = last?.token ?? '';
  $<HTMLInputElement>('ghRemember').checked = !!last?.remembered;
  $('ghForget').hidden = !last;
  $('ghError').textContent = problem;
  setMenu(false);
  if (!gitHubDialog.open) gitHubDialog.showModal();
}
$('openGitHub').onclick = () => askGitHub();
$('ghCancel').onclick = () => gitHubDialog.close();
$('ghForget').onclick = () => {
  forgetLogin();
  $<HTMLInputElement>('ghToken').value = '';
  $<HTMLInputElement>('ghRemember').checked = false;
  $('ghForget').hidden = true;
};
$('ghForm').onsubmit = async (e) => {
  e.preventDefault();
  const repo = parseRepo($<HTMLInputElement>('ghRepo').value);
  const token = $<HTMLInputElement>('ghToken').value.trim();
  if (!repo) return void ($('ghError').textContent = 'Type the repository as owner/name.');
  const button = $<HTMLButtonElement>('ghOpen');
  button.disabled = true;
  $('ghError').textContent = '';
  try {
    const set = await openGitHub(repo, token, replaceTheirs);
    saveLogin({ repo, token }, $<HTMLInputElement>('ghRemember').checked);
    if (!gitHubDialog.open) return; // cancelled while it was loading
    gitHubDialog.close();
    await showGitHub(set, repo);
  } catch (err) {
    if (gitHubDialog.open) $('ghError').textContent = err instanceof Error ? err.message : String(err);
    else fail(err);
  } finally {
    button.disabled = false;
  }
};

async function showGitHub(set: FileSet, repo: string) {
  // The address can be bookmarked or sent to someone else with access. It never holds the key.
  history.replaceState(null, '', `?repo=${repo}`);
  await showFiles(set);
}

/** Someone else changed a file after it was opened here. */
async function replaceTheirs({ path, text, by }: Conflict): Promise<boolean> {
  const name = path.split('/').pop()!;
  const choice = await ask(`${by ? `<b>${esc(by)}</b>` : 'Someone'} changed <b>${esc(name)}</b> on GitHub after you opened it. Saving replaces their version, which stays in the history on GitHub.`, [
    'Replace it',
    'Download mine',
    'Cancel',
  ]);
  if (choice === 1) download(text, name, 'application/json');
  return choice === 0;
}

const fileList = new FileList($('folderList'));

/**
 * List a folder or zip, and open the file `start` in it. Without one, an archive opens its survey file right away,
 * as the overview, or else its first sketch. `discard` is true when unsaved changes were already asked about.
 */
async function showFiles(opened: FileSet, start?: string, discard = false) {
  files = opened;
  fileList.reset();
  $<HTMLInputElement>('folderFilter').value = '';
  renderFiles();
  $('folderSection').hidden = false;
  const overview = isArchive(files.paths) ? (files.paths.find((p) => SURVEY_EXT.test(p)) ?? files.paths.find((p) => SCRAPS_EXT.test(p))) : undefined;
  const first = start && files.paths.includes(start) ? start : overview;
  if (first && (discard || (await okToDiscard()))) await openFromFiles(first);
}

const isArchive = (paths: string[]) => !!archiveOf(paths) || !!separateSurveys(paths).length;

/** The heading of the file list: the survey or cave that an archive holds. */
function filesHeading(paths: string[], otherwise: string): string {
  const archive = archiveOf(paths);
  if (archive) return `${archive.kind === 'cave' ? 'Cave' : 'Survey'}: ${archive.id}`;
  const count = separateSurveys(paths).length;
  return count ? `Surveys (${count})` : otherwise;
}

/** The search box shows with this many files. */
const FILTER_FROM = 12;
$('folderFilter').oninput = () => renderFiles();

function renderFiles() {
  if (!files) return;
  $('folderHeading').textContent = filesHeading(files.paths, 'Folder');
  $('folderHeading').title = files.name;
  const target = (state.loaded ?? surveyView.loaded)?.target;
  const archive = isArchive(files.paths);
  const filter = $<HTMLInputElement>('folderFilter');
  filter.hidden = files.paths.length < FILTER_FROM;
  fileList.render(files.paths, {
    filter: filter.value,
    active: target?.kind === 'files' && target.files === files ? target.path : null,
    paths: !archive,
    expanded: !archive,
    onOpen: async (path) => {
      if (await okToDiscard()) openFromFiles(path).catch(fail);
    },
  });
}

/** The survey id in a survey file, or null when it can't be read. */
async function surveyId(from: FileSet, path: string | null): Promise<string | null> {
  const file = path ? await from.read(path) : null;
  try {
    return file ? parseSurveyFile(await file.text()).survey.id : null;
  } catch {
    return null;
  }
}

/** Counts openings: a file that arrives after another one was picked is not shown. */
let openings = 0;
async function openFromFiles(path: string) {
  if (!files) return;
  const from = files;
  const turn = ++openings;
  if (from.remote) warn(`Opening ${labelOf(path)}…`);
  const file = await from.read(path);
  if (!file) throw new Error(`Could not read ${path}.`);
  if (SURVEY_EXT.test(path)) {
    const loaded = await loadFile(await file.text(), file.name, async () => null, pickImage);
    loaded.target = { kind: 'files', files: from, path, survey: null };
    if (turn === openings) show(loaded);
    return;
  }
  const survey = surveyFileFor(from.paths, path);
  const id = await surveyId(from, survey);
  let loaded: Loaded;
  if (IMAGE_EXT.test(path)) {
    loaded = await loadImageFile(file);
    const target = await newScrapsPath(from, path, loaded.doc.page!.id!);
    loaded.doc.page!.images![0].path = target.image;
    if (id) {
      const { format, version, ...rest } = loaded.doc;
      loaded.doc = { format, version, survey_ref: id, ...rest };
    }
    loaded.target = { kind: 'files', files: from, path: target.path, survey };
    loaded.name = target.path.split('/').pop()!;
  } else {
    loaded = await loadScraps(
      await file.text(),
      file.name,
      async (rel) => {
        const p = resolveRelative(path, rel);
        return p ? from.read(p) : null;
      },
      pickImage,
    );
    loaded.target = { kind: 'files', files: from, path, survey };
    if (id && loaded.doc.survey_ref !== id) {
      loaded.warnings.push(`This file is in survey ${id}, but its survey_ref is ${loaded.doc.survey_ref ?? 'missing'}.`);
    }
  }
  if (turn === openings) show(loaded);
}

/** The archive's survey file with this page's new and corrected shots, and what to tell the person. */
async function surveyUpdate(loaded: Loaded, doc: ScrapsDoc): Promise<{ extra?: Map<string, string>; notes: string[] }> {
  const target = loaded.target;
  if (target?.kind !== 'files' || !target.survey) return { notes: [] };
  try {
    const { doc: file, survey } = parseSurveyFile(await (await target.files.read(target.survey))!.text());
    if (doc.survey_ref !== undefined && doc.survey_ref !== survey.id) return { notes: ['Its shots were not copied to the survey file, which is for another survey.'] };
    const { changed, notes } = syncSurvey(survey, loaded.record, doc, loaded.name.replace(SCRAPS_EXT, ''));
    return { extra: changed ? new Map([[target.survey, formatJson(file)]]) : undefined, notes };
  } catch (err) {
    console.error(err);
    return { notes: ['The survey file could not be read, so its shots were not updated.'] };
  }
}

// ---- Saving ----

/** A save to GitHub takes a moment, in which the person can go on drawing or press Save again. */
let saving = false;
async function save() {
  if (saving) return;
  saving = true;
  try {
    await (surveyView.loaded ? saveSurvey(surveyView.loaded, surveyView.store!) : saveSketch());
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') warn('Not saved.');
    fail(err);
  } finally {
    saving = false;
  }
}

async function saveSketch() {
  const store = state.store;
  const loaded = state.loaded;
  if (!store || !loaded) return;
  if (state.draft.length) finishDraft(false);
  refreshBboxes(store);
  // A copy: the drawing can change while this is being saved.
  const doc = structuredClone(unplacedDoc(store.doc));
  const version = store.version;
  if (!(await okToSave(validateDoc(doc)))) return;
  if (onGitHub(loaded)) warn('Saving to GitHub…');
  const { extra, notes } = await surveyUpdate(loaded, doc);
  const target = await saveText(formatJson(doc), loaded.name, loaded.target, extra);
  loaded.record = pageRecord(doc);
  store.markSaved(version);
  saved(loaded, target, 'Move it next to the scan.', notes);
}

async function saveSurvey(loaded: LoadedSurvey, store: NonNullable<typeof surveyView.store>) {
  const text = formatJson(store.doc);
  const version = store.version;
  if (!(await okToSave(validateSurvey(store.doc)))) return;
  if (onGitHub(loaded)) warn('Saving to GitHub…');
  const target = await saveText(text, loaded.name, loaded.target);
  store.markSaved(version);
  saved(loaded, target, 'Put it in place of the old one.');
}

const onGitHub = (loaded: Loaded | LoadedSurvey) => loaded.target?.kind === 'files' && !!loaded.target.files.remote;

async function okToSave(problems: string[]): Promise<boolean> {
  if (!problems.length) return true;
  const list = problems.slice(0, 6).map(esc).join('<br>') + (problems.length > 6 ? `<br>…and ${problems.length - 6} more` : '');
  return (await ask(`<b>${problems.length} problem(s) found:</b><br>${list}`, ['Save anyway', 'Cancel'])) === 0;
}

/** After saving: keep where it went, and say so. `target` is null when it was downloaded. */
function saved(loaded: Loaded | LoadedSurvey, target: SaveTarget | null, downloaded: string, notes: string[] = []) {
  // A downloaded zip is still open here, so later changes go into it too.
  const zip = loaded.target?.kind === 'files' ? loaded.target.files.name : null;
  if (!zip) loaded.target = target;
  if (target?.kind === 'handle') loaded.name = target.handle.name;
  if (zip) renderFiles();
  $('docName').textContent = (state.loaded ?? surveyView.loaded ?? loaded).name; // another file may be open by now
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const done = target ? `Saved ${loaded.name}${onGitHub(loaded) ? ' to GitHub' : ''} at ${time}.` : zip ? `Downloaded ${zip} at ${time}, with your changes in it.` : `Downloaded ${loaded.name} at ${time}. ${downloaded}`;
  warn([done, ...notes].join(' '));
  refreshUi();
}
$('save').onclick = () => save();
$('undo').onclick = () => openStore()?.undo();
$('redo').onclick = () => openStore()?.redo();

window.addEventListener('beforeunload', (e) => {
  if (openStore()?.dirty) e.preventDefault();
});

// ---- Toolbar and keys ----

/** Phones: the toolbar folds into a menu, and the panel can be hidden (the media queries in app.css). */
const compact = matchMedia('(max-width: 760px), (max-height: 500px)');
function setMenu(open: boolean) {
  document.body.classList.toggle('menu-open', open);
  $('menuToggle').setAttribute('aria-expanded', String(open));
}
function setPanel(open: boolean) {
  document.body.classList.toggle('panel-closed', !open);
  $('panelToggle').textContent = open ? 'Hide panel' : 'Show panel';
  $('panelToggle').setAttribute('aria-expanded', String(open));
}
$('menuToggle').onclick = () => setMenu(!document.body.classList.contains('menu-open'));
$('panelToggle').onclick = () => setPanel(document.body.classList.contains('panel-closed'));
setTouch(touch.on);

$('zoomIn').onclick = () => viewport.zoomBy(1.25);
$('zoomOut').onclick = () => viewport.zoomBy(0.8);
$('zoomFit').onclick = () => viewport.fit();
$<HTMLInputElement>('scanOpacity').oninput = (e) => {
  scanEl.style.opacity = String(Number((e.target as HTMLInputElement).value) / 100);
};
scanEl.style.opacity = '0.7';
$<HTMLInputElement>('showBoxes').onchange = (e) => {
  state.showBoxes = (e.target as HTMLInputElement).checked;
  redraw();
};

/** Show or hide everything drawn over the scan. A line being drawn is kept, to go on with. */
function showAnnotations(on: boolean) {
  if (on !== state.annotationsOff) return;
  state.annotationsOff = !on;
  $('stage').classList.toggle('annotations-off', !on);
  $('toggleAnnotations').textContent = on ? 'Hide annotations' : 'Show annotations';
  showHint();
}
$('toggleAnnotations').onclick = () => {
  showAnnotations(state.annotationsOff);
  setMenu(false); // on a phone the menu covers part of the sketch
};

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select', q: 'area', w: 'wall', p: 'presumed', o: 'rubble', b: 'block', l: 'ledge', c: 'ceiling',
  g: 'slope', e: 'edge', f: 'flowstone', k: 'pencil', a: 'arrow',
  x: 'cut', s: 'station', t: 'text', d: 'shot', m: 'scale', n: 'north', u: 'up',
};

window.addEventListener('keydown', (e) => {
  if (gitHubDialog.open) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  // Ctrl+S saves from anywhere, also while a panel field has focus.
  if (mod && key === 's') {
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur(); // commits a field being edited first
    save();
    return;
  }
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) openStore()?.redo(); else openStore()?.undo(); return; }
  if (mod && key === 'y') { e.preventDefault(); openStore()?.redo(); return; }
  if (mod) return;
  if (surveyView.loaded) {
    if (e.key === 'Escape') surveyView.select(null);
    return zoomKey(e.key);
  }
  if (key === 'h' && state.store) {
    if (!e.repeat) showAnnotations(state.annotationsOff);
    return;
  }
  if (state.annotationsOff) {
    // The other keys act on what can't be seen now.
    if (e.key === 'Escape') return showAnnotations(true);
    if (TOOL_KEYS[key]) return setTool(TOOL_KEYS[key]);
    return zoomKey(e.key);
  }
  if (state.tool !== 'select' && state.draft.length) {
    if (e.key === 'Enter') return finishDraft(e.shiftKey);
    if (e.key === 'Escape') return cancelDraft();
    if (state.tool === 'station' || state.tool === 'scale' || state.tool === 'north' || state.tool === 'up' || state.tool === 'shot' || state.tool === 'info') return;
    if (e.key === 'Backspace') { e.preventDefault(); return dropLastPoint(); }
  }
  if (e.key === 'Escape' && toolBar.close()) return;
  if (e.key === 'Escape' && placingLabel) return stopPlacingLabel();
  if (e.key === 'Escape') {
    if (state.tool !== 'select') return setTool('select');
    state.selected = [];
    showHint();
    return refreshUi();
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    return state.vertex !== null && primaryLine() ? deleteVertex() : deleteSelection();
  }
  if (key === '/' && primaryLine() && !primaryArea()) { e.preventDefault(); return splitAtVertex(); }
  if (key === 'r' && primaryCut()) return editCut((_, cut) => flipCut(cut));
  if (key === 'r' && state.selected.length) return editLine((_, line) => reverseLine(line));
  if (TOOL_KEYS[key]) return setTool(TOOL_KEYS[key]);
  zoomKey(e.key);
});

function zoomKey(key: string) {
  if (key === '+' || key === '=') viewport.zoomBy(1.25);
  else if (key === '-') viewport.zoomBy(0.8);
  else if (key === '0') viewport.fit();
}

// ---- Example and ?file= ----

/** Open a scraps or survey file, or an archive as a zip. */
async function openUrl(url: string) {
  if (!ZIP_EXT.test(url)) return show(await loadFromUrl(url, pickImage));
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not load ${url} (${r.status}).`);
  await openZipFile(new File([await r.blob()], decodeURIComponent(url.split('/').pop()!)), null);
}

// The dev server reads the example from the repo; a build has one if VITE_EXAMPLE_URL was set (.github/workflows/editor.yml).
const exampleUrl: string | undefined = import.meta.env.DEV ? `/@fs${__REPO_ROOT__}/schema/examples/book37-page10-excerpt.scraps.json` : import.meta.env.VITE_EXAMPLE_URL;
if (exampleUrl) {
  const b = $('openExample');
  b.hidden = false;
  b.onclick = async () => {
    if (await okToDiscard()) openUrl(exampleUrl).catch(fail);
  };
}
/**
 * A hosted copy can come with files: <meta name="cavemap-files" content="a.scraps.json b.scraps.json">,
 * relative to the page. It lists them and opens the first. Opening other files is hidden there, and so is
 * Save, unless <meta name="cavemap-store" content="db"> says the page has storage (hosted.ts).
 */
const bundled = document.querySelector<HTMLMetaElement>('meta[name="cavemap-files"]')?.content.trim();
const hostedStore = document.querySelector<HTMLMetaElement>('meta[name="cavemap-store"]')?.content === 'db';
function openBundled(files: string[]) {
  document.body.classList.add('bundled');
  $('folderHeading').textContent = filesHeading(files, 'Files');
  $('folderSection').hidden = false;
  const open = async (file: string) => {
    if (!(await okToDiscard())) return;
    let sketch: HostedSketch | null = null;
    let problem = '';
    if (hostedStore) {
      warn('Opening…');
      const overwrite = async () => (await ask('This sketch was saved from another device or tab after you opened it.', ['Replace that copy', 'Cancel'])) === 0;
      sketch = await openHosted(file, overwrite).catch((err) => {
        console.error(err);
        problem = 'Saving is off: the saved copy could not be checked. Reload the page to try again.';
        return null;
      });
    }
    await loadFromUrl(file, pickImage, sketch?.text ?? null).then((loaded) => {
      if (sketch) loaded.target = { kind: 'hosted', save: sketch.save };
      document.body.classList.toggle('can-save', !!sketch);
      show(loaded);
      if (problem) warn(problem);
    }, fail);
    list(file);
  };
  const list = (active: string | null) => fileList.render(files, { active, paths: false, expanded: false, onOpen: open });
  list(null);
  open(files[0]);
}

const params = new URLSearchParams(location.search);
const fileParam = params.get('file');
const repoParam = parseRepo(params.get('repo') ?? '');
if (fileParam) openUrl(fileParam).catch(fail);
else if (bundled) openBundled(bundled.split(/\s+/));
else if (repoParam) {
  // Straight in when this device has a key for it, else ask.
  const last = savedLogin();
  if (last?.repo !== repoParam) askGitHub(repoParam);
  else {
    warn('Opening from GitHub…');
    openGitHub(last.repo, last.token, replaceTheirs).then(
      (set) => (warn(''), showGitHub(set, last.repo).catch(fail)),
      (err) => (warn(''), askGitHub(last.repo, err instanceof Error ? err.message : String(err))),
    );
  }
}
else if (params.has('example') && exampleUrl) openUrl(exampleUrl).catch(fail);
