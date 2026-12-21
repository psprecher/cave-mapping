// Survey shots read off the page (the scraps file's `survey` block, docs/DATA_FORMAT.md):
// from, to, distance, azimuth, inclination and notes, with a box around where each is written.

import { round } from './geometry';
import type { Meta, ScrapsDoc } from './model';
import { esc } from './render';
import { EDITOR_TOOL, namePrefix, stationName, type Store } from './store';

export type Box = [number, number, number, number];

export interface Shot {
  id: string;
  from: string;
  to?: string;
  length?: number;
  azimuth?: number;
  inclination?: number;
  flags?: string[];
  comment?: string;
  source?: { image: string; bbox?: Box; [key: string]: unknown };
  meta?: Meta;
  [key: string]: unknown;
}

export interface PageSurvey {
  units: { length: 'm' | 'ft'; angle: 'deg' | 'grad' };
  shots: Shot[];
  meta?: Meta;
  [key: string]: unknown;
}

export const SHOT_COLOR = '#00695c';

export function surveyOf(doc: ScrapsDoc): PageSurvey | null {
  return (doc.survey as PageSurvey | null | undefined) ?? null;
}

/** The survey block, made if missing. */
export function ensureSurvey(doc: ScrapsDoc): PageSurvey {
  let sv = surveyOf(doc);
  if (!sv) {
    sv = { units: { length: 'm', angle: 'deg' }, shots: [] };
    doc.survey = sv;
  }
  return sv;
}

export function shot(doc: ScrapsDoc, id: string): Shot | null {
  return surveyOf(doc)?.shots.find((s) => s.id === id) ?? null;
}

/** Corners in any order -> [x0, y0, x1, y1], rounded. */
export function normBox(a: [number, number], b: [number, number]): Box {
  return [
    Math.round(Math.min(a[0], b[0])),
    Math.round(Math.min(a[1], b[1])),
    Math.round(Math.max(a[0], b[0])),
    Math.round(Math.max(a[1], b[1])),
  ];
}

/**
 * Add a shot written inside `box` on the scan. Its stations are guessed from the shot before,
 * since survey notes usually run on: after 127 to 128 comes 128 to 129.
 */
export function addShot(store: Store, image: string, box: Box): Shot {
  const sv = ensureSurvey(store.doc);
  const prev = sv.shots[sv.shots.length - 1];
  const s: Shot = { id: store.newId('shot-'), from: prev?.to ?? '' };
  const next = nextStation(prev?.to);
  if (next) s.to = next;
  s.source = { image, bbox: box };
  s.meta = { origin: 'page', tool: EDITOR_TOOL };
  sv.shots.push(s);
  return s;
}

function nextStation(name: string | undefined): string {
  const m = /^(.*?)(\d+)$/.exec(name ?? '');
  return m ? m[1] + String(Number(m[2]) + 1) : '';
}

/** Delete a shot. A tool's shot is kept and marked rejected, as with drawing items. */
export function removeShot(doc: ScrapsDoc, id: string) {
  const sv = surveyOf(doc);
  if (!sv) return;
  const k = sv.shots.findIndex((s) => s.id === id);
  if (k < 0) return;
  if (sv.shots[k].meta?.origin === 'auto') sv.shots[k].meta!.review = 'rejected';
  else sv.shots.splice(k, 1);
}

/** Record that a person changed a shot. A shot from a tool becomes one read off the page. */
export function touchShot(s: Shot) {
  const meta = s.meta ?? {};
  if (meta.origin !== 'page' && meta.origin !== 'manual') {
    meta.origin = 'page';
    delete meta.confidence;
  }
  meta.tool = EDITOR_TOOL;
  s.meta = meta;
}

/**
 * Read a number as written in survey notes: "+23", "−3.5", "6,62" (decimal comma),
 * "≈3m" or "~3" (approximate), "-" or blank (none, as for the azimuth of a vertical shot).
 */
export function parseReading(text: string): { value: number | null; approx: boolean } | null {
  let t = text.trim().replace(/[\u2212\u2013]/g, '-');
  if (t === '' || t === '-' || t === '—') return { value: null, approx: false };
  let approx = false;
  if (/^[~≈]/.test(t)) {
    approx = true;
    t = t.slice(1).trim();
  }
  t = t.replace(/\s*(m|ft|°|deg)$/i, '').replace(',', '.');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  return { value: Number(t), approx };
}

export type ShotField = 'from' | 'to' | 'length' | 'azimuth' | 'inclination' | 'comment';

/**
 * Set one field from what was typed. A bare station number takes the letters of the other
 * station of the shot, or of the shot before ('125' after 'CI124' -> 'CI125').
 * Returns a problem to show, or null.
 */
export function setShotField(doc: ScrapsDoc, s: Shot, field: ShotField, text: string): string | null {
  if (field === 'from' || field === 'to') {
    const raw = text.trim();
    if (field === 'to' && raw === '') {
      delete s.to;
      return null;
    }
    const other = field === 'from' ? s.to : s.from;
    const shots = surveyOf(doc)?.shots ?? [];
    const prev = shots[shots.indexOf(s) - 1];
    const prefix = namePrefix(other) || namePrefix(prev?.to) || namePrefix(prev?.from);
    s[field] = stationName(raw, prefix);
    return null;
  }
  if (field === 'comment') {
    const t = text.trim();
    if (t) s.comment = t;
    else delete s.comment;
    return null;
  }
  const r = parseReading(text);
  if (!r) return `"${text}" is not a number.`;
  if (r.value === null) delete s[field];
  else {
    if (field === 'length' && r.value < 0) return 'A distance cannot be negative.';
    s[field] = r.value;
  }
  if (field === 'length') {
    const flags = (s.flags ?? []).filter((f) => f !== 'approximate');
    if (r.approx) flags.push('approximate');
    if (flags.length) s.flags = flags;
    else delete s.flags;
  }
  return null;
}

/** The value as it goes in the form: "≈3" for an approximate distance. */
export function fieldText(s: Shot, field: ShotField): string {
  const v = s[field];
  if (v === undefined || v === null) return '';
  if (field === 'length' && s.flags?.includes('approximate')) return `≈${v}`;
  if (field === 'inclination' && typeof v === 'number' && v > 0) return `+${v}`;
  return String(v);
}

/** One line for the shot list: "CI124 → CI125  8.1 m  134°  +23°". */
export function shotSummary(s: Shot, units: PageSurvey['units']): string {
  const stations = `${s.from || '?'} → ${s.to ?? '(splay)'}`;
  const ang = units.angle === 'deg' ? '°' : 'g';
  const parts = [
    s.length === undefined ? '' : `${fieldText(s, 'length')} ${units.length}`,
    s.azimuth === undefined ? '' : `${s.azimuth}${ang}`,
    s.inclination === undefined ? '' : `${fieldText(s, 'inclination')}${ang}`,
  ].filter(Boolean);
  return parts.length ? `${stations}  ${parts.join('  ')}` : stations;
}

/** What is still missing from a shot, to point out in the list. */
export function missing(s: Shot): string[] {
  const out: string[] = [];
  if (!s.from) out.push('from');
  if (s.length === undefined) out.push('distance');
  if (s.azimuth === undefined && Math.abs(s.inclination ?? 0) !== 90) out.push('azimuth');
  if (s.inclination === undefined) out.push('inclination');
  return out;
}

/** The boxes of the shots written on one scan, in screen px. */
export function renderShots(sv: PageSurvey | null, image: string | undefined, s: number, selected: Set<string>): string {
  if (!sv) return '';
  return sv.shots
    .filter((sh) => sh.source?.bbox && (!image || !sh.source.image || sh.source.image === image) && sh.meta?.review !== 'rejected')
    .map((sh) => renderShotBox(sh, s, selected.has(sh.id)))
    .join('');
}

export function renderShotBox(sh: Shot, s: number, selected = false): string {
  const [x0, y0, x1, y1] = sh.source!.bbox!.map((v) => v * s);
  const label = sh.from || sh.to ? `${sh.from || '?'}–${sh.to ?? ''}` : sh.id;
  return (
    `<g class="item shot${selected ? ' selected' : ''}" data-id="${esc(sh.id)}">` +
    `<rect class="shot-box" x="${round(x0)}" y="${round(y0)}" width="${round(x1 - x0)}" height="${round(y1 - y0)}" stroke="${SHOT_COLOR}" stroke-width="${selected ? 2.5 : 1.5}"/>` +
    `<text class="halo" x="${round(x1 + 4)}" y="${round(y0 + 2)}" fill="${SHOT_COLOR}" font-size="11" font-weight="700" dominant-baseline="hanging">${esc(label)}</text>` +
    `</g>`
  );
}
