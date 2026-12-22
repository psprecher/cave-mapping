// Types for the cavemap scraps file (docs/DATA_FORMAT.md, schema/cavemap-scraps-0.1.schema.json).
// Only the fields the annotator reads are typed. Everything else is kept as loaded.

import type { Placement } from './local';

export type Pt = [number, number];

export interface Meta {
  origin?: 'auto' | 'manual' | 'imported' | 'page';
  tool?: string;
  confidence?: number;
  review?: 'unreviewed' | 'confirmed' | 'rejected';
  note?: string;
  [key: string]: unknown;
}

export interface Line {
  id: string;
  type: string;
  subtype?: string;
  closed?: boolean;
  /** Therion scrap outline role: walls are 'out' by default; column walls are 'in'. */
  outline?: 'out' | 'in' | 'none';
  points: Pt[];
  meta?: Meta;
  [key: string]: unknown;
}

export interface Area {
  id: string;
  type: string;
  border: string[];
  meta?: Meta;
  [key: string]: unknown;
}

export interface Point {
  id: string;
  type: string;
  subtype?: string;
  at: Pt;
  text?: string;
  orientation_deg?: number;
  meta?: Meta;
  [key: string]: unknown;
}

export interface Station {
  id: string;
  name?: string;
  at: Pt;
  label_at?: Pt;
  label_text?: string;
  meta?: Meta;
  [key: string]: unknown;
}

export interface Cut {
  id: string;
  from: Pt;
  to: Pt;
  look: 'left' | 'right';
  section?: string;
  tick?: Pt;
  section_at?: Pt;
  meta?: Meta;
  [key: string]: unknown;
}

export interface Frame {
  kind: 'image' | 'local';
  image?: string;
  unit?: string;
  north_deg?: number;
  /** Local frames, while the file is open: where the scrap is laid out on the page (local.ts). Never saved. */
  placement?: Placement;
}

export interface Scrap {
  id: string;
  title?: string;
  projection: string;
  frame: Frame;
  /** Plans on a scan only: the direction of north, clockwise from page up. Absent: the page's north applies. */
  north_deg?: number;
  /** Profiles only: the direction of up, clockwise from page up. Default 0. */
  up_deg?: number;
  bbox?: [number, number, number, number];
  stations?: Station[];
  lines?: Line[];
  areas?: Area[];
  points?: Point[];
  cuts?: Cut[];
  meta?: Meta;
  [key: string]: unknown;
}

export interface PageImage {
  id: string;
  path: string;
  sha256?: string;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

export interface ScrapsDoc {
  format: 'cavemap-scraps';
  version: string;
  survey_ref?: string;
  page?: {
    id?: string;
    title?: string;
    /** The notebook page number as written; the first page's unless number_on_second_page. */
    number?: string;
    number_on_second_page?: boolean;
    images?: PageImage[];
    [key: string]: unknown;
  };
  scraps: Scrap[];
  [key: string]: unknown;
}

/** Parse and lightly check a scraps file. Full validation comes with saving (build step 2). */
export function parseScraps(text: string): ScrapsDoc {
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== 'object') throw new Error('Not a JSON object.');
  if (doc.format !== 'cavemap-scraps') throw new Error(`Not a scraps file (format is ${JSON.stringify(doc.format)}).`);
  if (!Array.isArray(doc.scraps)) throw new Error('The file has no "scraps" list.');
  return doc as ScrapsDoc;
}

/** A new, empty scraps file for one scanned image. */
export function newScrapsDoc(pageId: string, image: PageImage): ScrapsDoc {
  return {
    format: 'cavemap-scraps',
    version: '0.1',
    page: { id: pageId, images: [image], calibration: [] },
    scraps: [],
  };
}

/** Suggest a page id from a file name: "Book37 Page10.jpg" -> "book37-page10". */
export function pageIdFromFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '');
  const id = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return id || 'page';
}

/**
 * True when an item is flagged as a guess: low confidence (under 0.5) or a note starting "Uncertain",
 * and not yet confirmed by a person.
 */
export function isUncertain(item: { meta?: Meta }): boolean {
  const m = item.meta;
  if (!m || m.review === 'confirmed') return false;
  return (m.confidence !== undefined && m.confidence < 0.5) || /^uncertain\b/i.test(m.note ?? '');
}

/** True when an item was rejected by a person and should stay hidden. */
export function isRejected(item: { meta?: Meta }): boolean {
  return item.meta?.review === 'rejected';
}
