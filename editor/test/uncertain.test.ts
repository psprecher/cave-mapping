import { describe, expect, it } from 'vitest';
import { isUncertain } from '../src/model';
import { renderArea, renderLine, renderStation } from '../src/render';
import { confirmItem } from '../src/store';

describe('uncertain items', () => {
  it('flags low confidence or an "Uncertain" note until confirmed', () => {
    expect(isUncertain({})).toBe(false);
    expect(isUncertain({ meta: { confidence: 0.3 } })).toBe(true);
    expect(isUncertain({ meta: { confidence: 0.72 } })).toBe(false);
    expect(isUncertain({ meta: { note: 'Uncertain: no dot found.' } })).toBe(true);
    const st = { id: 's', name: 'CI140', at: [10, 10] as [number, number], meta: { origin: 'manual' as const, confidence: 0.3, note: 'Uncertain: no dot.' } };
    expect(isUncertain(st)).toBe(true);
    confirmItem(st);
    expect(isUncertain(st)).toBe(false);
  });

  it('draws a guessed station and line so they stand out', () => {
    const st = { id: 's', name: 'CI140', at: [10, 10] as [number, number], meta: { confidence: 0.3, note: 'Uncertain: no dot.' } };
    const svg = renderStation(st, 1);
    expect(svg).toContain('class="item station uncertain"');
    expect(svg).toContain('>?</text>');
    expect(svg).toContain('Uncertain: no dot.');
    expect(renderStation({ ...st, meta: {} }, 1)).not.toContain('uncertain');
    const line = renderLine({ id: 'l', type: 'wall', points: [[0, 0], [10, 0]], meta: { confidence: 0.2 } }, 1);
    expect(line).toContain('uncertain-band');
  });

  it('draws a guessed area with a band around it', () => {
    const outline = { id: 'b', type: 'border', subtype: 'invisible', closed: true, points: [[0, 0], [10, 0], [10, 10]] as [number, number][] };
    const area = { id: 'a', type: 'sand', border: ['b'], meta: { confidence: 0.3, note: 'Uncertain: sand or mud?' } };
    const svg = renderArea(area, new Map([['b', outline]]), 1);
    expect(svg).toContain('class="item area uncertain"');
    expect(svg).toContain('uncertain-band');
    expect(svg).toContain('Uncertain: sand or mud?');
    expect(renderArea({ ...area, meta: {} }, new Map([['b', outline]]), 1)).not.toContain('uncertain');
  });
});
