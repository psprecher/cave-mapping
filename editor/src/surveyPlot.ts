// Draws the line plots of a survey (linePlot.ts) on sheets with a grid, a scale bar and, for the plan, a north arrow.

import { round } from './geometry';
import { metresPer, shotName, type LinePlots, type Plot } from './linePlot';
import type { Pt } from './model';
import { directionArrow, esc } from './render';
import { PLOT_STYLES } from './styles';

export type PlotView = 'both' | 'plan' | 'profile';
export type PlotSelection = { kind: 'shot'; id: string } | { kind: 'station'; name: string } | null;

/** The longest side of the longest sheet, in page px. Nothing is stored in these, so any survey can fill the screen. */
const SHEET_PX = 2000;
/** Space around the sheets, for the titles and scale bars, in screen px when all of it is in view. */
const MARGIN_PX = 48;

export interface Sheet {
  key: 'plan' | 'profile';
  title: string;
  plot: Plot;
  /** The sheet in page px. */
  box: [number, number, number, number];
  /** Page position of the plot's (0, 0). */
  origin: Pt;
}
export interface Layout {
  sheets: Sheet[];
  /** Page px per metre, the same for both. */
  ppm: number;
  width: number;
  height: number;
}

/** Lay the sheets out side by side or one below the other, whichever shows them larger in a view of this size (screen px). */
export function layoutPlots(plots: LinePlots, view: PlotView, screen: { width: number; height: number }): Layout {
  const shown = ([['plan', 'Plan'], ['profile', 'Extended profile']] as const).filter(([key]) => view === 'both' || view === key);
  const sizes = shown.map(([key]) => {
    const [x0, y0, x1, y1] = plots[key].box;
    const pad = Math.max(1, 0.05 * Math.max(x1 - x0, y1 - y0));
    return { x0: x0 - pad, y1: y1 + pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  });
  const ppm = SHEET_PX / Math.max(...sizes.flatMap((s) => [s.w, s.h]));
  const [ws, hs] = [sizes.map((s) => s.w * ppm), sizes.map((s) => s.h * ppm)];
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const arrange = (across: boolean) => {
    const [w, h] = across ? [sum(ws), Math.max(...hs)] : [Math.max(...ws), sum(hs)];
    const [nx, ny] = across ? [ws.length + 1, 2] : [2, hs.length + 1];
    // Screen px per page px when it is all in view, and the margin in page px that this makes MARGIN_PX.
    const scale = Math.max(0.01, Math.min((screen.width - nx * MARGIN_PX) / w, (screen.height - ny * MARGIN_PX) / h));
    const margin = MARGIN_PX / scale;
    return { across, scale, margin, width: w + nx * margin, height: h + ny * margin };
  };
  const [row, column] = [arrange(true), arrange(false)];
  const { across, margin, width, height } = row.scale >= column.scale ? row : column;
  let at = margin;
  const sheets = shown.map(([key, title], k): Sheet => {
    const s = sizes[k];
    const [x, y] = across ? [at, margin] : [margin, at];
    at += (across ? s.w : s.h) * ppm + margin;
    return { key, title, plot: plots[key], box: [x, y, x + s.w * ppm, y + s.h * ppm], origin: [x - s.x0 * ppm, y + s.y1 * ppm] };
  });
  return { sheets, ppm, width, height };
}

/** 1, 2 or 5 times a power of ten: the smallest one that is at least `min`. */
export function niceStep(min: number): number {
  const p = 10 ** Math.floor(Math.log10(min));
  return [1, 2, 5, 10].map((k) => k * p).find((v) => v >= min * (1 - 1e-9))!;
}
const showNumber = (n: number) => String(Number(n.toPrecision(6)));

export interface PlotOptions {
  /** Screen px per page px. */
  scale: number;
  unit: 'm' | 'ft';
  splays: boolean;
  names: boolean;
  /** Label of the north arrow. */
  north: string;
  selected: PlotSelection;
}

export function renderPlots(layout: Layout, opts: PlotOptions): string {
  return layout.sheets.map((sheet) => renderSheet(sheet, layout.ppm, opts)).join('');
}

function renderSheet(sheet: Sheet, ppm: number, o: PlotOptions): string {
  const s = o.scale;
  const [x0, y0, x1, y1] = sheet.box.map((v) => v * s);
  /** Screen px per survey unit. */
  const k = ppm * s * metresPer(o.unit);
  const at = ([x, y]: Pt): Pt => [(sheet.origin[0] + x * ppm) * s, (sheet.origin[1] - y * ppm) * s];
  const xy = (p: Pt) => p.map(round).join(' ');

  // Whole units only, unless zoomed far in.
  const step = niceStep(Math.max(16 / k, k > 400 ? 0.1 : 1));
  const [ox, oy] = at([0, 0]);
  let grid = '';
  for (let x = ox + Math.ceil((x0 - ox) / (step * k)) * step * k; x <= x1; x += step * k) grid += `M${round(x)} ${round(y0)}V${round(y1)}`;
  for (let y = oy + Math.ceil((y0 - oy) / (step * k)) * step * k; y <= y1; y += step * k) grid += `M${round(x0)} ${round(y)}H${round(x1)}`;
  const bar = niceStep(40 / k);
  const by = y1 + 14;
  const out = [
    `<g class="plot" data-plot="${sheet.key}">`,
    `<rect class="sheet" x="${round(x0)}" y="${round(y0)}" width="${round(x1 - x0)}" height="${round(y1 - y0)}"/>`,
    `<path class="sheet-grid" d="${grid}"/>`,
    `<text class="plot-title" x="${round(x0)}" y="${round(y0 - 8)}">${sheet.title}</text>`,
    `<path class="plot-bar" d="M${round(x0)} ${round(by - 4)}v8m0 -4h${round(bar * k)}m0 -4v8"/>`,
    `<text class="plot-bar-text" x="${round(x0 + bar * k + 8)}" y="${round(by)}" dominant-baseline="central">${showNumber(bar)} ${o.unit}, grid ${showNumber(step)} ${o.unit}</text>`,
  ];

  const isSelected = (id: string) => o.selected?.kind === 'shot' && o.selected.id === id;
  // Legs over splays, and the selected shot on top.
  const lines = sheet.plot.lines.filter((l) => l.kind !== 'splay' || o.splays || isSelected(l.shot.id));
  for (const l of [...lines.filter((l) => !isSelected(l.shot.id)), ...lines.filter((l) => isSelected(l.shot.id))]) {
    const st = PLOT_STYLES[l.kind];
    const d = `M${xy(at(l.from))}L${xy(at(l.to))}`;
    out.push(
      `<g class="item plot-${l.kind === 'splay' ? 'splay' : 'leg'}${isSelected(l.shot.id) ? ' selected' : ''}" data-shot="${esc(l.shot.id)}"><title>${esc(shotName(l.shot))}</title>` +
        `<path class="hit" d="${d}"/><path d="${d}" fill="none" stroke="${st.stroke}" stroke-width="${isSelected(l.shot.id) ? st.width + 1.5 : st.width}"${st.dash ? ` stroke-dasharray="${st.dash.join(' ')}"` : ''}/></g>`,
    );
  }

  // Names that would run into another are left out until there is room, except the selected one.
  const taken: number[][] = [];
  const picked = o.selected?.kind === 'station' ? o.selected.name : null;
  const stations = [...sheet.plot.stations].sort((a, b) => Number(b.name === picked) - Number(a.name === picked) || Number(!!a.repeat) - Number(!!b.repeat));
  const marks: string[] = [];
  for (const st of stations) {
    const [x, y] = at(st.at);
    const on = st.name === picked;
    let label = '';
    if (o.names || on) {
      const b = [x + 5, y - 14, x + 9 + 7 * st.name.length, y - 1];
      if (on || !taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1])) {
        taken.push(b);
        label = `<text class="halo" x="${round(x + 6)}" y="${round(y - 4)}">${esc(st.name)}</text>`;
      }
    }
    marks.push(
      `<g class="item plot-station${st.repeat ? ' repeat' : ''}${on ? ' selected' : ''}" data-station="${esc(st.name)}"><title>${esc(st.name)}${st.repeat ? ' (end of the leg that closes a loop)' : ''}</title>` +
        `<circle cx="${round(x)}" cy="${round(y)}" r="${on ? 4.5 : 3}"/>${label}</g>`,
    );
  }
  out.push(...marks.reverse());
  if (sheet.key === 'plan') out.push(directionArrow([x1 + 26, y0 + 14], 0, o.north));
  out.push('</g>');
  return out.join('');
}

/** Metres in the plot under a page position, with the sheet it is on. */
export function plotPosition(layout: Layout, [x, y]: Pt): { sheet: Sheet; at: Pt } | null {
  const sheet = layout.sheets.find(({ box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
  return sheet ? { sheet, at: [(x - sheet.origin[0]) / layout.ppm, (sheet.origin[1] - y) / layout.ppm] } : null;
}
