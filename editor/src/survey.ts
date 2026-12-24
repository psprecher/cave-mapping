// Survey shots read off the page (the scraps file's `survey` block, docs/DATA_FORMAT.md):
// from, to, distance, azimuth, inclination and notes, with a box around where each is written.

import { round } from './geometry';
import type { Meta, ScrapsDoc } from './model';
import { esc } from './render';
import { EDITOR_TOOL, namePrefix, stationName, type Store } from './store';

export type Box = [number, number, number, number];

export type Extend = 'left' | 'right' | 'vertical';
const EXTEND_ARROWS: Record<Extend, string> = { left: '←', right: '→', vertical: '↕' };

export interface Shot {
  id: string;
  from: string;
  to?: string;
  length?: number;
  azimuth?: number;
  inclination?: number;
  /** Which way the shot runs in the extended profile, as sketched. */
  extend?: Extend;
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

/** Set which way the shot runs in the extended profile; blank when it is not drawn in one. */
export function setExtend(s: Shot, value: string) {
  if (value === 'left' || value === 'right' || value === 'vertical') s.extend = value;
  else delete s.extend;
}

/** The value as it goes in the form: "≈3" for an approximate distance. */
export function fieldText(s: Shot, field: ShotField): string {
  const v = s[field];
  if (v === undefined || v === null) return '';
  if (field === 'length' && s.flags?.includes('approximate')) return `≈${v}`;
  if (field === 'inclination' && typeof v === 'number' && v > 0) return `+${v}`;
  return String(v);
}

/** One line for the shot list: "CI124 → CI125  8.1 m  134°  +23°  ←", the arrow being its way in the profile. */
export function shotSummary(s: Shot, units: PageSurvey['units']): string {
  const stations = `${s.from || '?'} → ${s.to ?? '(splay)'}`;
  const ang = units.angle === 'deg' ? '°' : 'g';
  const parts = [
    s.length === undefined ? '' : `${fieldText(s, 'length')} ${units.length}`,
    s.azimuth === undefined ? '' : `${s.azimuth}${ang}`,
    s.inclination === undefined ? '' : `${fieldText(s, 'inclination')}${ang}`,
    s.extend ? EXTEND_ARROWS[s.extend] : '',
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

// ---- Survey info: title, date, team and notes, at most one per file ----

export interface Person {
  name: string;
  roles?: string[];
  [key: string]: unknown;
}

export interface SurveyInfo {
  /** Therion survey name, such as CI127_knee_print. */
  id?: string;
  title?: string;
  date?: string;
  team?: Person[];
  notes?: string;
  source?: { image: string; bbox?: Box; [key: string]: unknown };
  meta?: Meta;
  [key: string]: unknown;
}

/** Selection id for the survey info box; not an item id in the file. */
export const INFO_ID = 'survey_info';

export function infoOf(doc: ScrapsDoc): SurveyInfo | null {
  return (doc.survey_info as SurveyInfo | undefined) ?? null;
}

/** The survey info, made if missing. Changing it records that a person read it off the page. */
export function editInfo(doc: ScrapsDoc, fn: (info: SurveyInfo) => void) {
  const info: SurveyInfo = infoOf(doc) ?? {};
  fn(info);
  const meta = info.meta ?? {};
  if (meta.origin !== 'page' && meta.origin !== 'manual') {
    meta.origin = 'page';
    delete meta.confidence;
  }
  meta.tool = EDITOR_TOOL;
  info.meta = meta;
  const empty = ['id', 'title', 'date', 'team', 'notes', 'source'].every((k) => info[k] === undefined);
  if (empty) delete doc.survey_info;
  else doc.survey_info = info;
}

/**
 * Read a date as written: ISO ("1995-05-29", "1995-05", "1995"), or month first as in US notes
 * ("5/29/95", "5/29/1995", "5/95"). Two-digit years are 19xx from 30 on, else 20xx.
 * Returns the ISO date, '' for blank, or null if it isn't one.
 */
export function parseDate(text: string): string | null {
  const t = text.trim();
  if (t === '') return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = (y: string) => (y.length === 2 ? (Number(y) >= 30 ? 1900 : 2000) + Number(y) : Number(y));
  const ok = (y: number, m?: number, d?: number) =>
    y >= 1800 && y <= 2200 && (m === undefined || (m >= 1 && m <= 12)) && (d === undefined || (d >= 1 && d <= 31));
  let m = /^(\d{4})(?:[-.](\d{1,2})(?:[-.](\d{1,2}))?)?$/.exec(t);
  if (m) {
    const [y, mo, d] = [Number(m[1]), m[2] ? Number(m[2]) : undefined, m[3] ? Number(m[3]) : undefined];
    if (!ok(y, mo, d)) return null;
    return [String(y), mo && pad(mo), d && pad(d)].filter(Boolean).join('-');
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) {
    const [mo, d, y] = [Number(m[1]), Number(m[2]), year(m[3])];
    return ok(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  m = /^(\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (m) {
    const [mo, y] = [Number(m[1]), year(m[2])];
    return ok(y, mo) ? `${y}-${pad(mo)}` : null;
  }
  return null;
}

/** Role abbreviations found in survey notes, written out. */
const ROLE_NAMES: Record<string, string> = {
  sk: 'sketch',
  sketch: 'sketch',
  sketcher: 'sketch',
  inst: 'instruments',
  insts: 'instruments',
  instr: 'instruments',
  instruments: 'instruments',
  ch: 'tape',
  chain: 'tape',
  tape: 'tape',
  bk: 'book',
  book: 'book',
  notes: 'book',
  pt: 'lead',
  lead: 'lead',
};

export function roleName(r: string): string {
  const k = r.trim().replace(/[.:]$/, '');
  return ROLE_NAMES[k.toLowerCase()] ?? k;
}

/**
 * Read the team from text, one person per line: "B. Luke: sketch", "SK: B. Luke" (role first, as
 * in survey notes), "C. Sawas (inst, tape)" or just a name. Roles can be abbreviated.
 */
export function parseTeam(text: string): Person[] {
  const out: Person[] = [];
  for (const raw of text.split(/\n|;/)) {
    const line = raw.trim();
    if (!line) continue;
    let name = line;
    let roles: string[] = [];
    const paren = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(line);
    const colon = /^([^:]+):\s*(.*)$/.exec(line);
    if (paren) {
      name = paren[1];
      roles = paren[2].split(',');
    } else if (colon) {
      const [a, b] = [colon[1].trim(), colon[2].trim()];
      // "SK: B. Luke" puts the role first; tell by whether the left side is a known role.
      const leftIsRole = a.split(',').every((r) => ROLE_NAMES[r.trim().replace(/\.$/, '').toLowerCase()]);
      [name, roles] = leftIsRole && b ? [b, a.split(',')] : [a, b.split(',')];
    }
    const p: Person = { name: name.trim() };
    const rs = roles.map(roleName).filter(Boolean);
    if (rs.length) p.roles = [...new Set(rs)];
    if (p.name) out.push(p);
  }
  return out;
}

export function formatTeam(team: Person[] | undefined): string {
  return (team ?? []).map((p) => (p.roles?.length ? `${p.name}: ${p.roles.join(', ')}` : p.name)).join('\n');
}

export function renderInfoBox(info: SurveyInfo | null, image: string | undefined, s: number, selected: boolean): string {
  const b = info?.source?.bbox;
  if (!b || (image && info!.source!.image && info!.source!.image !== image)) return '';
  const [x0, y0, x1, y1] = b.map((v) => v * s);
  return (
    `<g class="item info${selected ? ' selected' : ''}" data-id="${INFO_ID}">` +
    `<rect class="shot-box" x="${round(x0)}" y="${round(y0)}" width="${round(x1 - x0)}" height="${round(y1 - y0)}" stroke="${SHOT_COLOR}" stroke-width="${selected ? 2.5 : 1.5}" stroke-dasharray="6 3"/>` +
    `<text class="halo" x="${round(x1 + 4)}" y="${round(y0 + 2)}" fill="${SHOT_COLOR}" font-size="11" font-weight="700" dominant-baseline="hanging">Survey info</text>` +
    `</g>`
  );
}
