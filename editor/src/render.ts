// Draws a scraps file as SVG markup, in screen pixels at a given zoom scale.
// Coordinates are only scaled here; panning is a transform on the parent group.

import { AREA_TYPES, areaColor, areaPattern } from './areas';
import { arrowHead, bboxOf, blocksAlong, lookDirection, pathD, round, scalePts, scallopsAlong, ticksAlong } from './geometry';
import { isRejected, isUncertain, type Area, type Cut, type Line, type Point, type Pt, type Scrap, type ScrapsDoc, type Station } from './model';
import { placementOf, renderSheet } from './local';
import { insidePath } from './outline';
import { isWritten, POINT_TYPES } from './points';
import { directionOf, outlineOf } from './store';
import { COLORS, CUT_STYLE, UNCERTAIN_COLOR, UP_COLOR, lineStyle } from './styles';

export interface RenderOptions {
  /** Screen pixels per image pixel. */
  scale: number;
  /** Scrap ids to draw. Undefined draws all. */
  visible?: Set<string>;
  /** Active scrap: drawn at full strength, others faded. Undefined draws all at full strength. */
  active?: string;
  /** Draw a box and title around each scrap. */
  showBoxes?: boolean;
  /** Selected item ids, drawn highlighted. */
  selected?: Set<string>;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const pt = ([x, y]: Pt, s: number): Pt => [x * s, y * s];
const xy = ([x, y]: Pt) => `${round(x)} ${round(y)}`;

export function renderDoc(doc: ScrapsDoc, opts: RenderOptions): string {
  const parts: string[] = [];
  const linked: string[] = [];
  for (const scrap of doc.scraps) {
    if (!opts.visible || opts.visible.has(scrap.id)) parts.push(renderSheet(scrap, opts.scale));
  }
  for (const scrap of doc.scraps) {
    if (opts.visible && !opts.visible.has(scrap.id)) continue;
    const faded = opts.active !== undefined && opts.active !== scrap.id;
    parts.push(renderScrap(scrap, opts, faded));
    // The cuts that point at the active cross section are drawn on top, at full strength and highlighted.
    if (faded) {
      for (const c of scrap.cuts ?? []) {
        if (c.section === opts.active && !isRejected(c)) linked.push(renderCut(c, opts.scale, opts.selected?.has(c.id), true));
      }
    }
  }
  return parts.join('') + linked.join('');
}

export function renderScrap(scrap: Scrap, opts: RenderOptions, faded = false): string {
  const s = opts.scale;
  const out: string[] = [`<g class="scrap${faded ? ' faded' : ''}" data-scrap="${esc(scrap.id)}">`];
  const lines = (scrap.lines ?? []).filter((l) => !isRejected(l));
  const byId = new Map(lines.map((l) => [l.id, l]));

  if (opts.showBoxes) out.push(renderBox(scrap, s));
  if (opts.showBoxes) out.push(renderDirection(scrap, s));
  // Areas are cut off at the walls, as on the map.
  const inside = scrap.areas?.length ? insidePath(scrap, s) : null;
  const clip = inside ? `inside-${esc(scrap.id)}` : undefined;
  if (inside) out.push(`<clipPath id="${clip}"><path d="${inside}"/></clipPath>`);
  for (const a of scrap.areas ?? []) if (!isRejected(a)) {
    const outline = outlineOf(scrap, a);
    out.push(renderArea(a, byId, s, opts.selected?.has(a.id) || (!!outline && opts.selected?.has(outline.id)), clip));
  }
  for (const l of lines) out.push(renderLine(l, s, opts.selected?.has(l.id)));
  for (const c of scrap.cuts ?? []) if (!isRejected(c) && !(faded && c.section === opts.active)) out.push(renderCut(c, s, opts.selected?.has(c.id)));
  for (const p of scrap.points ?? []) if (!isRejected(p)) out.push(renderPoint(p, s, opts.selected?.has(p.id)));
  for (const st of scrap.stations ?? []) if (!isRejected(st)) out.push(renderStation(st, s, opts.selected?.has(st.id)));
  out.push('</g>');
  return out.join('');
}

export function scrapBox(scrap: Scrap): [number, number, number, number] | null {
  if (scrap.bbox) return scrap.bbox;
  const pts: Pt[] = [];
  for (const l of scrap.lines ?? []) pts.push(...l.points);
  for (const p of scrap.points ?? []) pts.push(p.at);
  for (const st of scrap.stations ?? []) pts.push(st.at);
  for (const c of scrap.cuts ?? []) pts.push(c.from, c.to);
  return bboxOf(pts);
}

function renderBox(scrap: Scrap, s: number): string {
  const b = scrapBox(scrap);
  if (!b) return '';
  const [x0, y0, x1, y1] = b.map((v) => v * s);
  const title = scrap.title ? `${scrap.id}: ${scrap.title}` : scrap.id;
  return (
    `<rect class="scrap-box" x="${round(x0 - 4)}" y="${round(y0 - 4)}" width="${round(x1 - x0 + 8)}" height="${round(y1 - y0 + 8)}"/>` +
    `<text class="scrap-title" x="${round(x0 - 4)}" y="${round(y0 - 8)}">${esc(title)}</text>`
  );
}

/** An arrow by the top right corner of a scrap's box: up in a profile, north in a plan that has its own. */
function renderDirection(scrap: Scrap, s: number): string {
  const b = scrapBox(scrap);
  // A plan without a scan has its north in the frame. It is not set in the editor, only shown.
  if (b && placementOf(scrap) && scrap.projection === 'plan') {
    const north = scrap.frame.north_deg ?? 0;
    return directionArrow([b[2] * s + 18, b[1] * s + 14], north, `N${north ? ` ${north}°` : ''}`);
  }
  const dir = directionOf(scrap);
  if (!b || !dir) return '';
  const deg = scrap[dir.key] ?? (dir.key === 'up_deg' ? 0 : undefined);
  if (deg === undefined) return '';
  return directionArrow([b[2] * s + 18, b[1] * s + 14], deg, `${dir.name === 'Up' ? 'Up' : 'N'}${deg ? ` ${deg}°` : ''}`);
}

/** A short labelled arrow centred on `at` (screen px), pointing `deg` clockwise from page up. */
export function directionArrow([x, y]: Pt, deg: number, label = ''): string {
  const t = (deg * Math.PI) / 180;
  const [ux, uy] = [Math.sin(t), -Math.cos(t)];
  const tail: Pt = [x - ux * 12, y - uy * 12];
  const head: Pt = [x + ux * 12, y + uy * 12];
  const barb = (side: number): Pt => [head[0] - ux * 7 - uy * side * 4, head[1] - uy * 7 + ux * side * 4];
  return (
    `<g class="direction-arrow"><path d="M${xy(tail)}L${xy(head)}M${xy(barb(1))}L${xy(head)}L${xy(barb(-1))}" stroke="${UP_COLOR}" stroke-width="2" fill="none"/>` +
    (label ? `<text class="halo" x="${round(x)}" y="${round(y + 24)}" fill="${UP_COLOR}" font-size="11" font-weight="700" text-anchor="middle" dominant-baseline="central">${label}</text>` : '') +
    `</g>`
  );
}

/** The class and tooltip that flag an item as a guess. */
function flag(item: { meta?: { note?: string } }): { cls: string; title: string } {
  if (!isUncertain(item as never)) return { cls: '', title: '' };
  return { cls: ' uncertain', title: `<title>${esc(item.meta?.note || 'Uncertain')}</title>` };
}

/** A wide orange band under an uncertain line or cut, and around an uncertain area. */
const uncertainBand = (d: string) =>
  `<path class="uncertain-band" d="${d}" stroke="${UNCERTAIN_COLOR}" stroke-width="9" stroke-opacity="0.35" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;

export function renderLine(line: Line, s: number, selected = false): string {
  const closed = !!line.closed;
  const st = lineStyle(line.type, line.subtype, closed);
  const pts = scalePts(line.points, s);
  const attrs =
    `stroke="${st.stroke}" stroke-width="${st.width}" fill="${st.fill ?? 'none'}"` +
    (st.dash ? ` stroke-dasharray="${st.dash.join(' ')}"` : '') +
    (st.dashOffset ? ` stroke-dashoffset="${st.dashOffset}"` : '');
  let marks = st.noBase ? '' : `<path d="${pathD(pts, closed)}" ${attrs}/>`;
  if (st.ticks) {
    const { every, length, alternate = length } = st.ticks;
    const segs = [...ticksAlong(pts, closed, every * 2, length, every / 2), ...ticksAlong(pts, closed, every * 2, alternate, every * 1.5)];
    marks += `<path d="${segs.map(([a, b]) => `M${xy(a)}L${xy(b)}`).join('')}" stroke="${st.stroke}" stroke-width="${st.width}" fill="none"/>`;
  }
  if (st.scallops) marks += `<path d="${scallopsAlong(pts, closed, st.scallops)}" ${attrs}/>`;
  if (st.blocks) {
    if (st.fill) marks += `<path d="${pathD(pts, closed)}" fill="${st.fill}" stroke="none"/>`;
    marks += `<path d="${blocksAlong(pts, closed, st.blocks.width, st.blocks.length)}" stroke="${st.stroke}" stroke-width="${st.width}" fill="none"/>`;
  }
  if (st.arrow && !closed) marks += `<path d="${arrowHead(pts, 10)}" fill="${st.stroke}" stroke="none"/>`;
  const f = flag(line);
  return (
    `<g class="item line${selected ? ' selected' : ''}${f.cls}" data-id="${esc(line.id)}" data-type="${esc(line.type)}">${f.title}` +
    (f.cls ? uncertainBand(pathD(pts, closed)) : '') +
    `<path class="hit" d="${pathD(pts, closed)}"/>` +
    `${marks}</g>`
  );
}

export function renderArea(area: Area, lines: Map<string, Line>, s: number, selected = false, clip?: string): string {
  // Border lines are joined in the order listed. Good enough for a tint; Therion does the same.
  const pts: Pt[] = [];
  for (const id of area.border) {
    const l = lines.get(id);
    if (l) pts.push(...scalePts(l.points, s));
  }
  if (pts.length < 3) return '';
  const d = pathD(pts, true);
  const pattern = areaPattern(area.type);
  const f = flag(area);
  return (
    `<g class="item area${selected ? ' selected' : ''}${f.cls}" data-id="${esc(area.id)}" data-type="${esc(area.type)}">${f.title || `<title>${esc(AREA_TYPES[area.type]?.label ?? area.type)}</title>`}` +
    // Selected, the whole shape shows, also outside the walls.
    (selected ? `<path class="edge" d="${d}"/>` : '') +
    `<g${clip ? ` clip-path="url(#${clip})"` : ''}><path d="${d}" fill="${areaColor(area.type)}" fill-opacity="${AREA_TYPES[area.type]?.tint ?? 0.2}"/>` +
    (pattern ? `<path d="${d}" fill="${pattern}"/>` : '') +
    (f.cls ? uncertainBand(d) : '') +
    `</g></g>`
  );
}

export function renderCut(cut: Cut, s: number, selected = false, linked = false): string {
  const a = pt(cut.from, s);
  const b = pt(cut.to, s);
  const [lx, ly] = lookDirection(cut.from, cut.to, cut.look);
  const arm = 14;
  const head = 5;
  // An arrow at each end pointing to the side the section looks towards.
  const arrow = (p: Pt) => {
    const tip: Pt = [p[0] + lx * arm, p[1] + ly * arm];
    const back: Pt = [tip[0] - lx * head, tip[1] - ly * head];
    const side: Pt = [-ly * head * 0.6, lx * head * 0.6];
    return `M${xy(p)}L${xy(tip)}M${xy([back[0] + side[0], back[1] + side[1]])}L${xy(tip)}L${xy([back[0] - side[0], back[1] - side[1]])}`;
  };
  const label = cut.section ?? cut.id;
  const lp: Pt = [b[0] + lx * (arm + 10), b[1] + ly * (arm + 10)];
  const f = flag(cut);
  return (
    `<g class="item cut${selected ? ' selected' : ''}${linked ? ' linked' : ''}${f.cls}" data-id="${esc(cut.id)}"${cut.section ? ` data-section="${esc(cut.section)}"` : ''}>${f.title}` +
    (f.cls ? uncertainBand(`M${xy(a)}L${xy(b)}`) : '') +
    `<path class="hit" d="M${xy(a)}L${xy(b)}${arrow(a)}${arrow(b)}"/>` +
    `<path d="M${xy(a)}L${xy(b)}" stroke="${CUT_STYLE.stroke}" stroke-width="${CUT_STYLE.width}" stroke-dasharray="${CUT_STYLE.dash.join(' ')}" fill="none"/>` +
    `<path d="${arrow(a)}${arrow(b)}" stroke="${CUT_STYLE.stroke}" stroke-width="${CUT_STYLE.width}" fill="none"/>` +
    `<text class="halo" x="${round(lp[0])}" y="${round(lp[1])}" fill="${CUT_STYLE.stroke}" text-anchor="middle" dominant-baseline="middle">${esc(label)}</text>` +
    `</g>`
  );
}

/** What a point is drawn as, around (0, 0) in screen px: its symbol, or its text. */
export function pointGlyph(p: Point): string {
  const type = POINT_TYPES[p.type];
  const c = type?.color ?? COLORS.unknown;
  if (type?.glyph) {
    return `<circle class="hit" r="4"/><g class="symbol" color="${c}" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" fill="none">${type.glyph}</g>`;
  }
  if (!isWritten(p.type)) return `<circle r="3" fill="${c}"/>`;
  // `at` is the middle of the text. Lines split on newlines.
  const size = LABEL_SIZES[(p.size as string) ?? 'm'] ?? LABEL_SIZES.m;
  const lines = (p.text ?? '').split('\n');
  const color = p.type === 'label' ? COLORS.label : c;
  const tspans = lines.map((l, i) => `<tspan x="0" dy="${i === 0 ? round((-(lines.length - 1) / 2) * size * 1.15) : round(size * 1.15)}">${esc(l)}</tspan>`).join('');
  const w = Math.max(size, (p.text ?? '').length * size * 0.56 + 8);
  const h = size * 1.4;
  // A frame tells the kinds of numbers apart, as on maps: passage heights rounded, altitudes boxed.
  const frame =
    p.type === 'passage-height' || p.type === 'altitude'
      ? `<rect x="${round(-w / 2)}" y="${round(-h / 2)}" width="${round(w)}" height="${round(h)}" rx="${p.type === 'altitude' ? 1 : round(h / 2)}" fill="rgba(255,255,255,0.7)" stroke="${color}"/>`
      : '';
  const italic = p.type === 'remark' ? ';font-style:italic' : '';
  return `${frame}<text class="halo label" fill="${color}" text-anchor="middle" dominant-baseline="central" style="font-size:${size}px${italic}">${tspans}</text>`;
}

/** How much a symbol grows or shrinks with its `size`, as in Therion. */
export const SYMBOL_SIZES: Record<string, number> = { xs: 0.5, s: 0.707, m: 1, l: 1.414, xl: 2 };

/** Point symbols are drawn on a 16 px grid and scaled up a little to read well over the scan. */
export const POINT_SCALE = 1.4;

/** Font size in screen px for each label `size`. */
export const LABEL_SIZES: Record<string, number> = { xs: 9, s: 11, m: 13, l: 16, xl: 20 };

export function renderPoint(p: Point, s: number, selected = false): string {
  const [x, y] = pt(p.at, s);
  const sym = !isWritten(p.type);
  const k = POINT_SCALE * (SYMBOL_SIZES[(p.size as string) ?? 'm'] ?? 1);
  const rot = (p.orientation_deg ? ` rotate(${p.orientation_deg})` : '') + (sym ? ` scale(${round(k)})` : '');
  const title = p.text && p.type !== 'label' ? `<title>${esc(p.type)}: ${esc(p.text)}</title>` : `<title>${esc(p.type)}</title>`;
  const f = flag(p);
  const ring = f.cls ? `<circle r="9" stroke="${UNCERTAIN_COLOR}" stroke-width="1.5" stroke-dasharray="3 2" fill="none"/>` : '';
  return `<g class="item point${selected ? ' selected' : ''}${f.cls}" data-id="${esc(p.id)}" data-type="${esc(p.type)}" transform="translate(${round(x)} ${round(y)})${rot}">${f.title || title}${ring}${pointGlyph(p)}</g>`;
}

export function renderStation(st: Station, s: number, selected = false): string {
  const [x, y] = pt(st.at, s);
  const text = st.label_text ?? st.name ?? '';
  const [lx, ly] = st.label_at ? pt(st.label_at, s) : [x + 8, y - 8];
  const leader = st.label_at ? `<path d="M${xy([x, y])}L${xy([lx, ly])}" stroke="${COLORS.stationName}" stroke-width="0.5" stroke-dasharray="2 2" fill="none"/>` : '';
  // A guessed station: dashed orange triangle in a dashed ring, with a "?" beside it.
  const unsure = isUncertain(st);
  const tri = unsure
    ? `<circle cx="${round(x)}" cy="${round(y)}" r="13" stroke="${UNCERTAIN_COLOR}" stroke-width="2" stroke-dasharray="4 3" fill="rgba(239,108,0,0.15)"/>` +
      `<path d="M${round(x)} ${round(y - 5)}l4.5 8h-9z" stroke="${UNCERTAIN_COLOR}" stroke-width="1.5" stroke-dasharray="2.5 1.5" fill="#fff"/>` +
      `<text class="halo" x="${round(x - 14)}" y="${round(y - 10)}" fill="${UNCERTAIN_COLOR}" text-anchor="end" style="font-weight:700;font-size:15px">?</text>`
    : `<path d="M${round(x)} ${round(y - 5)}l4.5 8h-9z" stroke="${COLORS.station}" stroke-width="1.5" fill="#fff"/>`;
  const tip = unsure ? `${st.name ?? text}: ${st.meta?.note || 'uncertain'}` : st.name ?? text;
  return (
    `<g class="item station${selected ? ' selected' : ''}${unsure ? ' uncertain' : ''}" data-id="${esc(st.id)}">` +
    `<title>${esc(tip)}</title>${leader}` +
    `<circle class="hit" cx="${round(x)}" cy="${round(y)}" r="7"/>` +
    tri +
    `<text class="halo" x="${round(lx)}" y="${round(ly)}" fill="${unsure ? UNCERTAIN_COLOR : COLORS.stationName}" dominant-baseline="central"${st.label_at ? ' text-anchor="middle"' : ''}>${esc(text)}</text>` +
    `</g>`
  );
}
