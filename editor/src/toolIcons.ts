// Tool buttons drawn as samples of what they make, using the same styles as the drawing.

import { renderCalibration, renderScaleBar } from './calibration';
import type { Line, Pt } from './model';
import { renderCut, renderLine, renderPoint, renderStation, directionArrow } from './render';
import { isWritten, toolPoint } from './points';
import { LINE_KINDS } from './store';
import { SHOT_COLOR } from './survey';

const W = 44;
const H = 28;

/** A short wavy stroke across the button, like a bit of wall. */
const SAMPLE_OPEN: Pt[] = [[4, 19], [12, 12], [21, 15], [30, 8], [40, 11]];
/** A small closed outline, like a breakdown block. */
const SAMPLE_CLOSED: Pt[] = [[11, 7], [27, 4], [35, 14], [26, 23], [12, 21], [7, 14]];

/** What the tools for written values show. */
const WRITTEN_SAMPLES: Record<string, string> = { remark: 'note', height: '+5', 'passage-height': '3', altitude: '120', date: '5/29' };

/** The Select tool: the usual pointer arrow. */
const ARROW = `<path d="M17 4 L17 22 L21.5 17.5 L25 25 L28 23.6 L24.5 16.3 L30.5 16 Z" fill="#222" stroke="#fff" stroke-width="1" stroke-linejoin="round"/>`;

export function toolIcon(tool: string): string {
  let body = ARROW;
  const kind = LINE_KINDS[tool];
  const type = toolPoint(tool);
  if (type) {
    const at: Pt = [W / 2, H / 2];
    body = renderPoint({ id: '', type, at, text: isWritten(type) ? WRITTEN_SAMPLES[type] : undefined }, 1)
      .replace(/<circle class="hit"[^>]*\/>/, '')
      .replace(/<title>[^<]*<\/title>/, '');
  } else if (tool === 'scale') {
    body = renderScaleBar({ from: [8, 18], to: [36, 18], length: 5, unit: 'm' }, 1).replace(/<text[^>]*>[^<]*<\/text>/, '');
  } else if (tool === 'north') {
    body = renderCalibration({ image: '', north_arrow: { from: [16, 25], to: [16, 8] } }, 1).replace(/<text[^>]*>[^<]*<\/text>/, '') + `<text x="29" y="15" font-size="12" font-weight="700" fill="#c2185b" text-anchor="middle" dominant-baseline="central">N</text>`;
  } else if (tool === 'up') {
    body = directionArrow([14, 15], 0) + `<text x="29" y="15" font-size="12" font-weight="700" fill="#c2185b" text-anchor="middle" dominant-baseline="central">Up</text>`;
  } else if (tool === 'text') {
    body = renderPoint({ id: '', type: 'label', at: [22, 14], text: 'Abc', size: 'l' }, 1).replace(/<title>[^<]*<\/title>/, '');
  } else if (tool === 'station') {
    body = renderStation({ id: '', name: '', at: [15, 17], label_text: '127' }, 1).replace(/<circle class="hit"[^>]*\/>/, '').replace(/<title>[^<]*<\/title>/, '');
  } else if (tool === 'shot') {
    body =
      `<rect x="5" y="7" width="34" height="14" fill="rgba(0,105,92,0.08)" stroke="${SHOT_COLOR}" stroke-width="1.5"/>` +
      `<text x="22" y="14.5" font-size="8" fill="#333" text-anchor="middle" dominant-baseline="central">12 3.4 56</text>`;
  } else if (tool === 'cut') {
    body = renderCut({ id: '', from: [6, 23], to: [38, 23], look: 'left' }, 1)
      .replace(/<path class="hit"[^>]*\/>/, '')
      .replace(/<text[^>]*>[^<]*<\/text>/, '');
  } else if (kind) {
    const line: Line = { id: 'sample', type: kind.type, subtype: kind.subtype, closed: kind.closed, points: kind.closed ? SAMPLE_CLOSED : SAMPLE_OPEN };
    body = renderLine(line, 1).replace(/<path class="hit"[^>]*\/>/, '');
  }
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${body}</svg>`;
}
