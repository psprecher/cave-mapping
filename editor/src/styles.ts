// Colours and line styles for drawing over a pencil scan. See docs/ANNOTATOR.md, "Drawing styles".
// Sizes are screen pixels: they stay the same at every zoom level.

/** Items flagged as guesses (isUncertain) are drawn with this colour behind or around them. */
export const UNCERTAIN_COLOR = '#ef6c00';

export const COLORS = {
  wall: '#d7261e',
  rockBorder: '#e67e00',
  floorStep: '#8e3fbf',
  pencil: '#1f6fd1',
  cut: '#00897b',
  mud: '#8d5a2b',
  sand: '#c79a00',
  bedrock: '#37474f',
  blocks: '#e67e00',
  continuation: '#d81b60',
  label: '#1a237e',
  station: '#000000',
  stationName: '#1a237e',
  water: '#2a7fd4',
  flowstone: '#5d4037',
  arrow: '#37474f',
  unknown: '#9e9e9e',
  selection: '#ffd600',
} as const;

export interface LineStyle {
  stroke: string;
  width: number;
  dash?: number[];
  /** Shifts where the dash pattern starts along the line (SVG stroke-dashoffset). */
  dashOffset?: number;
  fill?: string;
  /** Ticks on the left of the line direction, or the right if the length is negative: spacing and length in screen px. */
  ticks?: { every: number; length: number; /** Length of every second tick, if different. */ alternate?: number };
  /** Leaves out the line itself: only its ticks or scallops show. */
  noBase?: boolean;
  /** Arcs bulging to the left of the line direction, about this many screen px wide. */
  scallops?: number;
  /** Pieces with a gap between them, about `width` screen px each, and their ends turned `length` px to the right of the line. */
  blocks?: { width: number; length: number };
  /** An arrow head at the end of an open line. */
  arrow?: boolean;
}

/** Pattern repeat and tick length follow TopoDroid's floor-step (15 and 8 units). */
export const TICKS = { every: 15, length: 8 };

/** Inside a closed wall, which is a column. */
const COLUMN_FILL = 'rgba(215, 38, 30, 0.12)';

export function lineStyle(type: string, subtype: string | undefined, closed: boolean): LineStyle {
  switch (type) {
    case 'wall':
      if (subtype === 'presumed') return { stroke: COLORS.wall, width: 1.5, dash: [15, 5] };
      // Blocks side by side: the sides of each one show on the right of the line, away from the passage,
      // as in Therion's maps.
      if (subtype === 'blocks') return { stroke: COLORS.wall, width: 2, noBase: true, blocks: { width: 22, length: 7 }, fill: closed ? COLUMN_FILL : undefined };
      // Closes a passage end or a pencil gap for the scrap outline; not drawn on the map.
      if (subtype === 'invisible') return { stroke: COLORS.wall, width: 0.75, dash: [2, 4] };
      if (subtype === 'underlying' || subtype === 'overlying') return { stroke: COLORS.wall, width: 1, dash: [4, 4] };
      return closed
        ? { stroke: COLORS.wall, width: 2, fill: COLUMN_FILL }
        : { stroke: COLORS.wall, width: 2 };
    case 'rock-border':
      return { stroke: COLORS.rockBorder, width: 1.5 };
    case 'floor-step':
    case 'pit':
      return { stroke: COLORS.floorStep, width: 1.5, ticks: TICKS };
    case 'ceiling-step':
    case 'chimney':
      // Dashed with ticks, as ceiling ledges are drawn on sketches (SACS, Derek Bristol's sheet).
      // One dash per tick: the pattern repeats with the ticks, and each gap falls halfway
      // between two ticks, so a tick always stands on a dash. The ticks are on the right of the line,
      // as in TopoDroid and Therion's UIS symbols.
      return { stroke: COLORS.floorStep, width: 1.5, dash: [TICKS.every - 4, 4], dashOffset: -2, ticks: { every: TICKS.every, length: -TICKS.length } };
    case 'slope':
      // The top edge of a slope: long and short lines running downhill, with no line along the top.
      return { stroke: COLORS.floorStep, width: 1.25, noBase: true, ticks: { every: 6, length: 14, alternate: 7 } };
    case 'rock-edge':
      return { stroke: COLORS.rockBorder, width: 1 };
    case 'flowstone':
      return { stroke: COLORS.flowstone, width: 1.5, noBase: true, scallops: 10 };
    case 'arrow':
      return { stroke: COLORS.arrow, width: 1.5, arrow: true };
    case 'cm:pencil':
      return { stroke: COLORS.pencil, width: 1 };
    case 'border':
      return subtype === 'invisible'
        ? { stroke: COLORS.unknown, width: 0.75, dash: [2, 4] }
        : { stroke: COLORS.unknown, width: 1 };
    default:
      return { stroke: COLORS.unknown, width: 1 };
  }
}

export const CUT_STYLE = { stroke: COLORS.cut, width: 1.5, dash: [5, 10] };

/** The up arrow of a profile scrap: the same family as the scale bar and north arrow. */
export const UP_COLOR = '#c2185b';

/** Shots in the line plot of a survey file (surveyPlot.ts). */
export const PLOT_STYLES: Record<'leg' | 'duplicate' | 'surface' | 'splay', LineStyle> = {
  leg: { stroke: '#c62828', width: 2 },
  duplicate: { stroke: '#c62828', width: 1.25, dash: [5, 4] },
  surface: { stroke: '#2e7d32', width: 1.5, dash: [8, 4] },
  splay: { stroke: '#78909c', width: 0.75 },
};
