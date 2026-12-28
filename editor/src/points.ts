// Point symbols. POINT_TOOLS lists the types that the tool bar offers, as Peter picked them (2026-12-26): add a type
// there to get a tool for it. POINT_TYPES draws those and Therion's other types, which come in with imported
// sketches. Any type not listed here still opens, moves and saves.
//
// The symbols are our own drawings. They follow the usual cave map conventions, which Therion's UIS set also uses.
// Each is drawn on a 16 px grid around (0, 0), in the type's colour (currentColor).

import { parseDate } from './survey';
import { COLORS } from './styles';

/** The types with a tool, by tool bar group (data-points in index.html). */
export const POINT_TOOLS: Record<string, string[]> = {
  floor: ['bedrock', 'sand', 'clay', 'pebbles', 'debris', 'blocks'],
  leads: ['continuation', 'dig'],
  flow: ['water-flow', 'air-draught', 'gradient'],
  features: ['stalactite', 'stalagmite', 'pillar', 'flowstone'],
};

export interface PointType {
  label: string;
  color: string;
  /** SVG markup. Types that show their text have none. */
  glyph?: string;
  /** Points somewhere: placed with a second click for the direction. */
  directed?: boolean;
  /** Needs text: what to type, and how to check it. Returns the text to store, or null if it can't be read. */
  text?: { ask: string; parse: (typed: string) => string | null };
  /** Can have text, but does not need it. */
  note?: boolean;
  subtypes?: string[];
}

// ---- Drawing helpers ----

const fill = (d: string) => `<path d="${d}" fill="currentColor" stroke="none"/>`;
const line = (d: string) => `<path d="${d}"/>`;
const dot = (x: number, y: number, r = 1.1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const ring = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const put = (g: string, x: number, y: number, k: number) => `<g transform="translate(${x} ${y}) scale(${k})">${g}</g>`;
/** Several of a formation: three smaller ones side by side. */
const several = (g: string) => put(g, -5.5, -1, 0.7) + put(g, 0, 1.5, 0.7) + put(g, 5.5, -1, 0.7);
/** Fixed equipment: a small sign. */
const sign = (g: string) => `<rect x="-7" y="-7" width="14" height="14" rx="1"/>` + g;
const letter = (s: string, size = 11) =>
  `<text y="0.5" fill="currentColor" stroke="none" text-anchor="middle" dominant-baseline="central" style="font-size:${size}px;font-weight:700">${s}</text>`;

/** Level dashes, as in the clay area. */
const CLAY = line('M-2.5 -3.5h5M-7.5 3.5h5M2.5 3.5h5');
const STALACTITE = line('M-3 -7L0 -3L3 -7M0 -3V6');
const STALAGMITE = line('M-3 7L0 3L3 7M0 3V-6');
const STAL_BOTH = line('M-3 -7L0 -3L3 -7M0 -3V-1M-3 7L0 3L3 7M0 3V1');
const PILLAR = line('M-3 -7L0 -3L3 -7M0 -3V3M-3 7L0 3L3 7');
const CURTAIN = line('M-3 -7L0 -4L3 -7M0 -4C3 -2 -3 1 0 3C1.5 4 1 5.5 0 7');
const PILLAR_CURTAIN = line('M-3 -7L0 -4L3 -7M0 -4C3 -2 -3 2 0 4M-3 7L0 4L3 7');
const HELICTITE = line('M0 7V-1M0 2H3V6M0 -1H-3V-6M0 -1V-6');
const DISC = line('M-3.5 0H3.5');
const WHEELCHAIR = dot(-1, -5, 1.4) + line('M-1 -3V1H3L4.5 5M-1 -1H2.5M-2.5 -0.5A3.6 3.6 0 1 0 2 4');

// ---- Text ----

const anyText = (s: string) => s.trim() || null;
const matching = (re: RegExp) => (s: string) => {
  const v = s.trim().replace(/\s+/g, ' ');
  return re.test(v) ? v : null;
};
const N = '\\d+(?:\\.\\d+)?';
const UNIT = '(?: ?(?:m|cm|ft|in|yd))?';
const HEIGHT = new RegExp(`^(?:[+-]?${N}\\??${UNIT}|[+-]\\?)$`);
const PASSAGE_HEIGHT = new RegExp(`^(?:[+-]?${N}|\\+${N} -${N})${UNIT}$`);
const ALTITUDE = new RegExp(`^(?:fix )?-?${N}${UNIT}$`);

// ---- The types ----

const OLIVE = '#827717';
const DRIP = '#5d4037';
const GEAR = '#455a64';
const LEAD = COLORS.continuation;
const WATER = COLORS.water;

const floor = (label: string, color: string, glyph: string): PointType => ({ label, color, glyph });
const end = (label: string, glyph: string, more: Partial<PointType> = {}): PointType => ({ label, color: LEAD, glyph, ...more });
const flow = (label: string, color: string, glyph: string, more: Partial<PointType> = {}): PointType => ({ label, color, glyph, ...more });
const drip = (label: string, glyph: string, color = DRIP): PointType => ({ label, color, glyph });
const deposit = (label: string, glyph: string): PointType => ({ label, color: DRIP, glyph });
const gear = (label: string, glyph: string, color = GEAR): PointType => ({ label, color, glyph });
const find = (label: string, glyph: string, color = OLIVE): PointType => ({ label, color, glyph });
const written = (label: string, ask: string, parse: (s: string) => string | null): PointType => ({ label, color: COLORS.label, text: { ask, parse } });

export const POINT_TYPES: Record<string, PointType> = {
  // Floor
  bedrock: floor('Bedrock', COLORS.bedrock, line('M-7 0H7M-3.5 0V-4M3.5 0V4')),
  sand: floor('Sand', COLORS.sand, dot(-4, 2) + dot(0, -3) + dot(4, 2) + dot(1, 4) + dot(-2, -1)),
  clay: floor('Clay, mud', COLORS.mud, CLAY),
  mud: floor('Mud', COLORS.mud, CLAY), // no tool: clay stands for both (Peter, 2026-12-27). Drawn the same in older sketches.
  pebbles: floor('Pebbles', COLORS.bedrock, '<ellipse cx="-3.5" cy="3" rx="2.8" ry="1.8"/><ellipse cx="4" cy="2" rx="2.4" ry="1.7"/><ellipse cx="0" cy="-3.5" rx="3" ry="1.9"/>'),
  debris: floor('Debris', COLORS.blocks, line('M-6 6L-3 1L-1 6ZM2 6L4 1L7 5ZM-3 -1L0 -6L3 -2Z')),
  blocks: floor('Blocks', COLORS.blocks, line('M-8 -2l3 -4l4 1l1 4l-4 3zM2 1l4 -2l3 3l-2 4l-4 -1z')),
  mudcrack: floor('Mud cracks', COLORS.mud, line('M-7 -3L-2 -1L0 -7M-2 -1L-3 4L-7 6M-3 4L2 7M-2 -1L4 1L7 -4M4 1L6 6')),
  water: floor('Water', WATER, '<ellipse rx="7" ry="4.5"/>' + line('M-4 2.5L0 -3.5M-0.5 3.5L4 -2.5')),
  guano: floor('Guano', COLORS.mud, line('M-6 -2C-3 -5 0 -3 0 5C0 -3 3 -5 6 -2')),
  raft: floor('Calcite rafts', COLORS.bedrock, line('M-7 -3C-7 4 -1 5 0 0S7 -4 7 3')),
  ice: floor('Ice', WATER, line('M-7 3h5M-4.5 0.5v5M2 3h5M4.5 0.5v5M-2.5 -4h5M0 -6.5v5')),
  snow: floor('Snow', WATER, line('M0 -6V6M-5.2 -3L5.2 3M-5.2 3L5.2 -3')),

  // Leads and passage ends
  continuation: end('Lead (?)', '<text class="halo glyph" fill="currentColor" stroke="none" text-anchor="middle" dominant-baseline="central">?</text>', { note: true }),
  entrance: end('Entrance', fill('M0 -7L4 7H-4Z'), { directed: true }),
  'low-end': end('Too low', line('M-6 -2H6M-6 2H6')),
  'narrow-end': end('Too narrow', line('M-2 -6V6M2 -6V6')),
  'breakdown-choke': end('Breakdown choke', line('M-8 -3L-3 -1L-7 3ZM-2 -2L2 -3L3 3L-1 3ZM4 -3L8 -4L7 2Z')),
  'clay-choke': end('Clay choke', line('M-7 -3C-5 -6 -2 -6 0 -3S5 0 7 -3M-7 3C-5 0 -2 0 0 3S5 6 7 3')),
  'flowstone-choke': end('Flowstone choke', line('M0 -5V5M-6 0C-3 0 -1 -2 0 -5C1 -2 3 0 6 0M-6 5C-3 5 -1 3 0 0C1 3 3 5 6 5')),
  dig: end('Dig', line('M-6 6L2 -2') + fill('M-2 -5L1 -8L7 -2L4 1Z')),

  // Water and air
  'water-flow': flow('Water flow', WATER, line('M0 8C-4 5 4 3 0 0S0 -4 0 -7M-3 -4L0 -8L3 -4'), { directed: true, subtypes: ['permanent', 'intermittent', 'paleo'] }),
  spring: flow('Spring', WATER, line('M-5 -3C-5 5 5 5 5 -3')),
  sink: flow('Sink', WATER, line('M-5 3C-5 -5 5 -5 5 3')),
  'water-drip': flow('Drip', WATER, fill('M0 -7C2 -3 4 0 4 2.5A4 4 0 0 1 -4 2.5C-4 0 -2 -3 0 -7Z')),
  'air-draught': flow('Air flow', '#00838f', line('M0 8V-8M-3 -4L0 -8L3 -4M0 8L3 10M0 5L3 7'), { directed: true, subtypes: ['undefined', 'winter', 'summer'] }),
  gradient: flow('Slope (down)', COLORS.floorStep, line('M0 8V-4') + fill('M-2.5 -3L0 -8L2.5 -3Z'), { directed: true }),

  // Dripstone and ice
  stalactite: drip('Stalactite', STALACTITE),
  stalactites: drip('Stalactites', several(STALACTITE)),
  stalagmite: drip('Stalagmite', STALAGMITE),
  stalagmites: drip('Stalagmites', several(STALAGMITE)),
  'stalactite-stalagmite': drip('Stalactite and stalagmite', STAL_BOTH),
  'stalactites-stalagmites': drip('Stalactites and stalagmites', several(STAL_BOTH)),
  pillar: drip('Column', PILLAR),
  pillars: drip('Columns', several(PILLAR)),
  curtain: drip('Curtain', CURTAIN),
  curtains: drip('Curtains', several(CURTAIN)),
  'pillar-with-curtains': drip('Column with curtains', PILLAR_CURTAIN),
  'pillars-with-curtains': drip('Columns with curtains', several(PILLAR_CURTAIN)),
  'soda-straw': drip('Soda straws', line('M-7 -5H7M-5 -5V1M-2 -5V4M1.5 -5V0M5 -5V5')),
  helictite: drip('Helictite', HELICTITE),
  helictites: drip('Helictites', several(HELICTITE)),
  flowstone: drip('Flowstone', line('M-7 3C-6 0 -4 0 -3 3S0 6 1 3S4 0 5 3M-5 -3C-4 -6 -2 -6 -1 -3S2 0 3 -3S6 -6 7 -3')),
  'wall-calcite': drip('Wall calcite', line('M-5 4L0 -4L5 4')),
  disk: drip('Shield', ring(0, -2.5, 3.5) + line('M-4 7L0 1L4 7')),
  'disc-stalactite': drip('Disc stalactite', STALACTITE + DISC),
  'disc-stalactites': drip('Disc stalactites', several(STALACTITE + DISC)),
  'disc-stalagmite': drip('Disc stalagmite', STALAGMITE + DISC),
  'disc-stalagmites': drip('Disc stalagmites', several(STALAGMITE + DISC)),
  'disc-pillar': drip('Disc column', PILLAR + DISC),
  'disc-pillars': drip('Disc columns', several(PILLAR + DISC)),
  'ice-stalactite': drip('Ice stalactite', ring(0, 0, 4), WATER),
  'ice-stalagmite': drip('Ice stalagmite', dot(0, 0, 4), WATER),
  'ice-pillar': drip('Ice column', ring(0, 0, 5.5) + dot(0, 0, 3), WATER),

  // Other deposits, and shapes in the rock
  'rimstone-dam': deposit('Rimstone dam', line('M-7 -3C-4 4 4 4 7 -3')),
  'rimstone-pool': deposit('Rimstone pool', fill('M-7 -3H7C4 5 -4 5 -7 -3Z')),
  popcorn: deposit('Popcorn', line('M-7 4H7M-4.5 4V0M0 4V-1M4.5 4V0') + dot(-4.5, -1, 2) + dot(0, -2.5, 2) + dot(4.5, -1, 2)),
  'cave-pearl': deposit('Cave pearls', ring(-2.8, 2, 2.6) + ring(2.8, 2, 2.6) + ring(0, -2.8, 2.6)),
  moonmilk: deposit('Moonmilk', line('M-8 3C-8 -2 -3 -2 -2.7 1C-2 -4 3 -4 2.7 1C3 -2 8 -2 8 3')),
  crystal: deposit('Crystals', line('M-6 0H6M-3 -5.2L3 5.2M3 -5.2L-3 5.2')),
  aragonite: deposit('Aragonite', line('M0 7V-6M-5 -6L0 -3L5 -6M-5 -2L0 1L5 -2')),
  gypsum: deposit('Gypsum', line('M-5 0H5M0 -5V5M-5 -2V2M5 -2V2M-2 -5H2M-2 5H2')),
  'gypsum-flower': deposit('Gypsum flower', line('M-7 -2C-5 6 6 6 6 -1C6 -6 -1 -6 -1 -1C-1 2 3 1.5 2.5 -1')),
  'raft-cone': deposit('Raft cone', line('M-5 7L0 -7L5 7M-2.5 0H2.5')),
  volcano: deposit('Mud volcano', line('M-7 6L-3 -5L0 -2L3 -5L7 6')),
  'clay-tree': deposit('Clay trees', line('M-8 5L-5.5 -2L-3 5M-2.5 2L0 -6L2.5 2M3 5L5.5 -2L8 5')),
  pendant: deposit('Pendant', line('M-4 -7C-1 -4 -6 -2 -5 2C-4 8 4 8 5 2C6 -2 1 -4 4 -7')),
  flute: deposit('Flute', line('M-7 -2H7M-4 -2C-3 4 3 4 4 -2')),
  scallop: deposit('Scallop', line('M0 7C-6 -1 -4 -6 0 -6S6 -1 0 7Z')),
  karren: deposit('Karren', line('M-7 6C-4 6 -4 -6 -1 -6M-1 6C2 6 2 -6 5 -6')),
  anastomosis: deposit('Anastomosis', line('M-8 5C-5 5 -6 -5 -4 -5S-3 5 -1.3 5S0 -5 1.3 -5S2.5 5 4 5S5 -5 8 -5')),

  // Equipment and access
  anchor: gear('Anchor', sign(ring(2.5, 0, 2.3) + line('M-5 0H0.2M-5 -2V2'))),
  rope: gear('Rope', sign(line('M-4 -4H4M0 -4C3 -2 -3 1 0 3V5.5'))),
  'rope-ladder': gear('Rope ladder', sign(line('M-3 -5C-1 -2 -5 2 -3 5M3 -5C5 -2 1 2 3 5M-2.4 -3H3.6M-3 0H3M-3.6 3H2.4'))),
  'fixed-ladder': gear('Fixed ladder', sign(line('M-3 -5V5M3 -5V5M-3 -3H3M-3 0H3M-3 3H3'))),
  steps: gear('Steps', sign(line('M-5 -4H-2V-1H1V2H4V5'))),
  bridge: gear('Bridge', sign(line('M-5 -5C-3 -2 3 -2 5 -5M-5 5C-3 2 3 2 5 5'))),
  traverse: gear('Traverse', sign(line('M-5 -2C-3 3 3 3 5 -2') + dot(-5, -2, 1.3) + dot(5, -2, 1.3))),
  'via-ferrata': gear('Via ferrata', sign(line('M-3 3V1H3V3M-3 -2V-4H3V-2'))),
  handrail: gear('Handrail', line('M-7 -3H7M-5 -3V6M0 -3V6M5 -3V6')),
  walkway: gear('Walkway', line('M-7 7H7M-4 5L-1 1L0 -3L3 0M-1 1L3 5M0 -3L-3 -1') + dot(0.8, -6, 1.6)),
  gate: gear('Gate', line('M-6 7V-3C-6 -8 6 -8 6 -3V7M-3 7V-6M0 7V-6.7M3 7V-6M-6 1H6')),
  masonry: gear('Masonry', line('M-7 -5H7V5H-7ZM-7 -1.7H7M-7 1.7H7M-2 -5V-1.7M3 -5V-1.7M-4 -1.7V1.7M1 -1.7V1.7M-2 1.7V5M3 1.7V5')),
  camp: gear('Camp', line('M-7 6L0 -6L7 6ZM-2 6L0 1L2 6')),
  nameplate: gear('Nameplate', line('M-8 -4H8V4H-8ZM-5 -1H5M-5 1.5H2')),
  'electric-light': gear('Electric light', ring(0, -2, 3.5) + line('M-1.5 1.5V4H1.5V1.5M-7 -2H-5.5M5.5 -2H7M0 -8V-7M-5 -7L-4 -6M5 -7L4 -6')),
  'no-equipment': gear('No equipment', sign(letter('!'))),
  wheelchair: gear('Wheelchair access', ring(0, 0, 8.5) + WHEELCHAIR),
  'no-wheelchair': gear('No wheelchair access', ring(0, 0, 8.5) + WHEELCHAIR + line('M-6 -6L6 6'), '#c62828'),

  // Finds, life and warnings
  danger: find('Danger', line('M0 -7L7.5 6H-7.5Z') + `<g transform="translate(0 1.5)">${letter('!', 9)}</g>`, '#c62828'),
  bones: find('Bones', line('M-5 -4L5 4M-5 4L5 -4') + [[-6, -3.4], [-5, -5], [6, 3.4], [5, 5], [-6, 3.4], [-5, 5], [6, -3.4], [5, -5]].map(([x, y]) => dot(x, y, 1.3)).join('')),
  'human-bones': find('Human bones', line('M-2.5 1C-6 -1 -5 -8 0 -8S6 -1 2.5 1V3H-2.5ZM-7 3L7 8M7 3L-7 8') + dot(-1.8, -3, 1.2) + dot(1.8, -3, 1.2)),
  'paleo-material': find('Fossils, old bones', line('M-3 3L3 -3') + dot(-3, 4.5, 1.8) + dot(-4.8, 3, 1.8) + dot(3, -4.5, 1.8) + dot(4.8, -3, 1.8)),
  'archeo-material': find('Archaeological find', ring(0, 0, 6) + line('M-6 0H0L4 -4.5M0 0L4 4.5')),
  'archeo-excavation': find('Archaeological dig', line('M-7 6H7M1 0L6 -6') + fill('M-5 4L-2 -2L2 1.5L-2 5Z')),
  bat: find('Bats', fill('M0 4L-2 1.5C-4 0 -5 1 -8 -1C-5 -4 -3 -3 -1.3 -1.5L-1 -3.5L0 -2.5L1 -3.5L1.3 -1.5C3 -3 5 -4 8 -1C5 1 4 0 2 1.5Z')),
  root: find('Roots', line('M0 -7V7M0 -3L4 1M0 0L-4 4M0 3L3 6')),
  'tree-trunk': find('Tree trunk', ring(-3, 3, 3.2) + line('M-5.3 0.7L2 -6.5M-0.7 5.3L6.5 -2') + dot(-3, 3, 1)),
  'vegetable-debris': find('Plant debris', line('M-6 -2H7M-7 2H6M-4 6L-1 -6M1 6L4 -6')),
  'seed-germination': find('Seedlings', line('M-6 7H6M0 7C0 2 -1 0 0 -2M0 0C-5 0 -6 -3 -6 -5C-2 -5 0 -3 0 0C0 -4 2 -6 6 -6C6 -3 4 0 0 0')),
  altar: find('Altar', line('M-6 -1H6M-4 -1V7M4 -1V7M0 -8V-2M-2 -6H2')),
  'ex-voto': find('Votive offering', line('M-2.5 7V-1H2.5V7ZM0 -1V-3') + fill('M0 -8C2 -5.5 1.8 -3 0 -3S-2 -5.5 0 -8Z')),
  photo: find('Photo', line('M-7 -3H-3L-2 -5H2L3 -3H7V5H-7Z') + ring(0, 1, 2.5), GEAR),
  audio: find('Audio', fill('M-6 -2H-3L1 -5V5L-3 2H-6Z') + line('M3 -2.5C4.3 -1 4.3 1 3 2.5M5.2 -4.5C7.5 -2 7.5 2 5.2 4.5'), GEAR),

  // Written on the map
  remark: written('Remark', 'the remark', anyText),
  height: written('Height, depth', 'the height of a pit, dome or step, such as +5, -12, 3? or 40 ft', matching(HEIGHT)),
  'passage-height': written('Passage height', 'the passage height, such as 3 or 10 ft, or +2 -1 for the ceiling and the floor', matching(PASSAGE_HEIGHT)),
  altitude: written('Altitude', 'the height above the nearest station, or "fix 1300" for an altitude', matching(ALTITUDE)),
  date: written('Date', 'the date, such as 5/29/95 or 1995-05-29', (s) => parseDate(s) || null),
};

/** Types drawn as their text. */
export const isWritten = (type: string): boolean => type === 'label' || !!POINT_TYPES[type]?.text;

/** The point tools are called 'point:' and the type. */
export type PointTool = `point:${string}`;
export const pointTool = (type: string): PointTool => `point:${type}`;
/** The type a tool places, or null for the other tools. */
export function toolPoint(tool: string): string | null {
  return tool.startsWith('point:') ? tool.slice(6) : null;
}
