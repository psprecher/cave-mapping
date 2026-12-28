// Areas: patches of floor, water and so on. AREA_TOOLS lists the types that the tool bar offers, as Peter
// picked them (2026-12-27): add a type there to get a tool for it. AREA_TYPES draws those and Therion's other types, which come in with imported sketches.
//
// Each type is a tint with a pattern over it. The patterns are our own drawings, after the usual cave map
// conventions. A tile repeats every `tile` screen px, so its marks stay clear of its edges (or run across them).

import { COLORS } from './styles';

/** The types with a tool, in tool bar order. */
export const AREA_TOOLS: string[] = ['water', 'sand', 'clay', 'pebbles', 'debris', 'bedrock'];

export interface AreaType {
  label: string;
  color: string;
  /** Strength of the tint. */
  tint: number;
  tile: [number, number];
  /** SVG markup of one tile, in the type's colour (currentColor). */
  marks: string;
}

const line = (d: string) => `<path d="${d}"/>`;
const solid = (d: string) => `<path d="${d}" fill="currentColor"/>`;
/** The same mark at several places in the tile. */
const at = (mark: string, ...places: [x: number, y: number, deg?: number][]) =>
  places.map(([x, y, deg]) => `<g transform="translate(${x} ${y})${deg ? ` rotate(${deg})` : ''}">${mark}</g>`).join('');
const dots = (...places: [number, number][]) => at('<circle r="0.9" fill="currentColor" stroke="none"/>', ...places);

/** Diagonals down to the right, as UIS draws water. The corner pieces fill in where the next tiles' lines cross this one. */
const DOWN = 'M-1 -1L10 10M8 -1L10 1M-1 8L1 10';
const DRIP = '#c26a00';
const CURTAIN = 'M3 -5Q7 -3 4.5 0T6 5';
const PILLAR = 'M-3 -5H3L1 0L3 5H-3L-1 0Z';

export const AREA_TYPES: Record<string, AreaType> = {
  water: { label: 'Water', color: COLORS.water, tint: 0.25, tile: [9, 9], marks: line(DOWN) },
  sump: { label: 'Sump', color: COLORS.water, tint: 0.4, tile: [13, 13], marks: line('M-1 -1L14 14M-1 14L14 -1') },
  sand: { label: 'Sand', color: '#a37e00', tint: 0.18, tile: [20, 20], marks: dots([3, 4], [10, 2], [16, 6], [6, 10], [13, 12], [2, 16], [9, 17], [18, 16]) },
  clay: { label: 'Clay, mud', color: COLORS.mud, tint: 0.18, tile: [44, 36], marks: line('M3 4H13M25 7H35M12 13H22M33 17H43M2 21H12M20 25H30M8 31H18M32 33H42') }, // as on Derek Bristol's sheet
  mudcrack: { label: 'Mud cracks', color: COLORS.mud, tint: 0.14, tile: [32, 28], marks: line('M0 8L10 5L18 10L16 20L6 23L0 8M18 10L32 8M16 20L22 28M22 0L18 10M6 23L4 28M4 0L10 5') },
  pebbles: { label: 'Pebbles', color: '#5d6b73', tint: 0.1, tile: [30, 26], marks: at('<ellipse rx="3.2" ry="2"/>', [6, 5, 20], [17, 6, -35], [25, 13, 70], [10, 14, -15], [19, 20, 10], [5, 21, 50]) },
  debris: { label: 'Debris', color: COLORS.blocks, tint: 0.1, tile: [34, 28], marks: at(line('M-3.5 2.5L-1.5 -3L3 -2L3.5 3Z'), [7, 6], [22, 9, 70], [12, 19, 150], [28, 21, 230]) },
  blocks: { label: 'Blocks', color: COLORS.blocks, tint: 0.15, tile: [48, 40], marks: line('M3 5L17 2L24 11L17 19L5 16ZM29 4L43 3L46 14L36 18L28 13ZM8 23L21 22L26 32L14 38L4 33ZM31 22L44 21L45 33L35 37L29 30Z') },
  bedrock: { label: 'Bedrock', color: COLORS.bedrock, tint: 0.08, tile: [36, 26], marks: at(line('M-6 0H6M-3 0V-3.5M3 0V3.5'), [9, 6], [27, 19]) },
  flowstone: { label: 'Flowstone', color: COLORS.flowstone, tint: 0.12, tile: [28, 16], marks: at(line('M-5 -2Q0 4 5 -2'), [7, 4], [21, 12]) },
  moonmilk: { label: 'Moonmilk', color: '#6b6f86', tint: 0.12, tile: [36, 16], marks: at(line('M-6 -1.5Q-3 3 0 -1.5Q3 3 6 -1.5'), [9, 4], [27, 12]) },
  stalactite: { label: 'Stalactites', color: DRIP, tint: 0.12, tile: [30, 28], marks: at(line('M-3 -4H3L0 4Z'), [8, 7], [23, 21]) },
  stalagmite: { label: 'Stalagmites', color: DRIP, tint: 0.12, tile: [30, 28], marks: at(solid('M-3 4H3L0 -4Z'), [8, 7], [23, 21]) },
  'stalactite-stalagmite': { label: 'Stalactites and stalagmites', color: DRIP, tint: 0.12, tile: [30, 32], marks: at(line('M-3 -5H3L0 0Z') + solid('M-3 5H3L0 0Z'), [8, 8], [23, 24]) },
  pillar: { label: 'Columns', color: DRIP, tint: 0.12, tile: [30, 32], marks: at(solid(PILLAR), [8, 8], [23, 24]) },
  'pillar-with-curtains': { label: 'Columns with curtains', color: DRIP, tint: 0.12, tile: [36, 32], marks: at(solid(PILLAR) + line(CURTAIN), [8, 8], [26, 24]) },
  ice: { label: 'Ice', color: '#1c93a8', tint: 0.12, tile: [30, 24], marks: at(line('M-3.5 0H3.5M0 -3.5V3.5'), [8, 6], [23, 18]) },
  snow: { label: 'Snow', color: '#3f7fae', tint: 0.08, tile: [36, 28], marks: at(line('M-4 0H4M-2 -3.5L2 3.5M2 -3.5L-2 3.5'), [9, 7], [27, 21]) },
};

/** Any other type is a plain grey tint. */
export const areaColor = (type: string): string => AREA_TYPES[type]?.color ?? COLORS.unknown;

const patternId = (type: string) => `area-fill-${type}`;

/** The pattern an area is filled with, or null for a type without one. */
export const areaPattern = (type: string): string | null => (AREA_TYPES[type] ? `url(#${patternId(type)})` : null);

/** The patterns of all types. They go in the page once: the drawing and the tool buttons refer to them. */
export function areaPatternDefs(): string {
  return Object.entries(AREA_TYPES)
    .map(([type, { color, tile: [w, h], marks }]) =>
      `<pattern id="${patternId(type)}" width="${w}" height="${h}" patternUnits="userSpaceOnUse">` +
      `<g color="${color}" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round" fill="none">${marks}</g></pattern>`)
    .join('');
}

/** The area tools are called 'area:' and the type. ('area' alone is the tool that selects with a box.) */
export type AreaTool = `area:${string}`;
export const areaTool = (type: string): AreaTool => `area:${type}`;
/** The type a tool draws, or null for the other tools. */
export function toolArea(tool: string): string | null {
  return tool.startsWith('area:') ? tool.slice(5) : null;
}
