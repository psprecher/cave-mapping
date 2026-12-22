// Page calibration: the scale bar and north arrow of each scan (page.calibration, docs/DATA_FORMAT.md).

import { round } from './geometry';
import type { Meta, Pt, ScrapsDoc } from './model';
import { newMeta, touchItem } from './store';

export interface ScaleBar {
  from: Pt;
  to: Pt;
  length: number;
  unit: 'm' | 'ft';
}

export interface Calibration {
  image: string;
  px_per_m?: number;
  north_deg?: number | null;
  scale_bar?: ScaleBar;
  north_arrow?: { from: Pt; to: Pt };
  meta?: Meta;
  [key: string]: unknown;
}

const FT = 0.3048;

export function calibrations(doc: ScrapsDoc): Calibration[] {
  const page = (doc.page ??= {});
  return ((page.calibration as Calibration[] | undefined) ??= []);
}

export function calibrationOf(doc: ScrapsDoc, image: string): Calibration | undefined {
  return ((doc.page?.calibration as Calibration[] | undefined) ?? []).find((c) => c.image === image);
}

/** The calibration entry for an image, made if missing. Editing it makes it manual. */
function editable(doc: ScrapsDoc, image: string): Calibration {
  const list = calibrations(doc);
  let cal = list.find((c) => c.image === image);
  if (!cal) {
    cal = { image, meta: newMeta() };
    list.push(cal);
  } else touchItem(cal);
  return cal;
}

/** Pixels per metre from a bar of the given length. */
export function pxPerM(bar: ScaleBar): number {
  const px = Math.hypot(bar.to[0] - bar.from[0], bar.to[1] - bar.from[1]);
  const metres = bar.unit === 'ft' ? bar.length * FT : bar.length;
  return Math.round((px / metres) * 100) / 100;
}

/** Direction from `from` to `to` in degrees clockwise from page up, 0 to 360. */
export function bearing(from: Pt, to: Pt): number {
  const deg = (Math.atan2(to[0] - from[0], -(to[1] - from[1])) * 180) / Math.PI;
  return Math.round((((deg % 360) + 360) % 360) * 10) / 10;
}

/** Read "5", "5 m", "10ft", "2.5 metres" as a bar length. Null if it isn't one. */
export function parseLength(text: string, defaultUnit: 'm' | 'ft' = 'm'): { length: number; unit: 'm' | 'ft' } | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(m|metres?|meters?|ft|feet|foot|')?\s*$/i.exec(text);
  if (!m) return null;
  const length = Number(m[1].replace(',', '.'));
  if (!(length > 0)) return null;
  const u = (m[2] ?? '').toLowerCase();
  const unit = u === '' ? defaultUnit : u.startsWith('f') || u === "'" ? 'ft' : 'm';
  return { length, unit };
}

export function setScaleBar(doc: ScrapsDoc, image: string, from: Pt, to: Pt, length: number, unit: 'm' | 'ft') {
  const cal = editable(doc, image);
  cal.scale_bar = { from: roundPt(from), to: roundPt(to), length, unit };
  cal.px_per_m = pxPerM(cal.scale_bar);
}

/** Change the length or unit of the bar already measured. */
export function setScaleLength(doc: ScrapsDoc, image: string, length: number, unit: 'm' | 'ft') {
  const cal = editable(doc, image);
  if (!cal.scale_bar) return;
  cal.scale_bar = { ...cal.scale_bar, length, unit };
  cal.px_per_m = pxPerM(cal.scale_bar);
}

export function clearScale(doc: ScrapsDoc, image: string) {
  const cal = editable(doc, image);
  delete cal.scale_bar;
  delete cal.px_per_m;
}

export function setNorthArrow(doc: ScrapsDoc, image: string, from: Pt, to: Pt) {
  const cal = editable(doc, image);
  cal.north_arrow = { from: roundPt(from), to: roundPt(to) };
  cal.north_deg = bearing(from, to);
}

/** Set north by number (null: the page has no north arrow). The drawn arrow no longer applies. */
export function setNorthDeg(doc: ScrapsDoc, image: string, deg: number | null) {
  const cal = editable(doc, image);
  delete cal.north_arrow;
  cal.north_deg = deg === null ? null : Math.round((((deg % 360) + 360) % 360) * 10) / 10;
}

function roundPt(p: Pt): Pt {
  return [Math.round(p[0]), Math.round(p[1])];
}

export const CAL_COLOR = '#c2185b';

/** The scale bar and north arrow as drawn, in screen px. `name` is what the arrow points to. */
export function renderCalibration(cal: Calibration, s: number, name = 'N'): string {
  const out: string[] = [];
  const P = (p: Pt): Pt => [p[0] * s, p[1] * s];
  const xy = (p: Pt) => `${round(p[0])} ${round(p[1])}`;
  const stroke = `stroke="${CAL_COLOR}" stroke-width="2" fill="none"`;
  if (cal.scale_bar) out.push(renderScaleBar(cal.scale_bar, s, cal.px_per_m));
  if (cal.north_arrow) {
    const a = P(cal.north_arrow.from);
    const b = P(cal.north_arrow.to);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const head = 9;
    const l: Pt = [b[0] - ux * head - uy * head * 0.5, b[1] - uy * head + ux * head * 0.5];
    const r: Pt = [b[0] - ux * head + uy * head * 0.5, b[1] - uy * head - ux * head * 0.5];
    const n: Pt = [b[0] + ux * 12, b[1] + uy * 12];
    out.push(
      `<g class="calibration north" data-kind="north">` +
        `<path d="M${xy(a)}L${xy(b)}M${xy(l)}L${xy(b)}L${xy(r)}" ${stroke}/>` +
        `<text class="halo" x="${round(n[0])}" y="${round(n[1])}" fill="${CAL_COLOR}" text-anchor="middle" dominant-baseline="central" style="font-weight:700">${name} ${cal.north_deg ?? ''}°</text>` +
        `</g>`,
    );
  }
  return out.join('');
}

export function renderScaleBar(bar: ScaleBar, s: number, ppm?: number): string {
  const a: Pt = [bar.from[0] * s, bar.from[1] * s];
  const b: Pt = [bar.to[0] * s, bar.to[1] * s];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [nx, ny] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  const t = 7;
  const tick = (p: Pt) => `M${round(p[0] - nx * t)} ${round(p[1] - ny * t)}L${round(p[0] + nx * t)} ${round(p[1] + ny * t)}`;
  const mid: Pt = [(a[0] + b[0]) / 2 - nx * 16, (a[1] + b[1]) / 2 - ny * 16];
  const label = `${bar.length} ${bar.unit}${ppm ? ` · ${ppm} px/m` : ''}`;
  return (
    `<g class="calibration scale" data-kind="scale">` +
    `<path d="M${round(a[0])} ${round(a[1])}L${round(b[0])} ${round(b[1])}${tick(a)}${tick(b)}" stroke="${CAL_COLOR}" stroke-width="2" fill="none"/>` +
    `<text class="halo" x="${round(mid[0])}" y="${round(mid[1])}" fill="${CAL_COLOR}" text-anchor="middle" dominant-baseline="central" style="font-weight:700">${label}</text>` +
    `</g>`
  );
}
