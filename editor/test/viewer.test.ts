import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveRelative, mainImage } from '../src/files';
import { lookDirection, ticksAlong } from '../src/geometry';
import { pageIdFromFileName, parseScraps } from '../src/model';
import { esc, renderDoc, scrapBox } from '../src/render';
import { lineStyle } from '../src/styles';

const excerpt = readFileSync(new URL('../../schema/examples/book37-page10-excerpt.scraps.json', import.meta.url), 'utf8');

describe('ticks', () => {
  it('sit on the left of the direction of travel on a y-down page', () => {
    // Going right (east): left is up, so ticks end at smaller y.
    const t = ticksAlong([[0, 0], [100, 0]], false, 15, 8);
    expect(t.length).toBe(7);
    for (const [[, y0], [, y1]] of t) expect(y1 - y0).toBe(-8);
  });

  it('point inside a counter-clockwise loop (a pit)', () => {
    // Counter-clockwise on screen with y down: top edge goes left.
    const square: [number, number][] = [[100, 0], [0, 0], [0, 100], [100, 100]];
    for (const [a, b] of ticksAlong(square, true, 15, 8)) {
      const inside = (p: [number, number]) => p[0] > 0 && p[0] < 100 && p[1] > 0 && p[1] < 100;
      expect(inside(b) || (!inside(a) && Math.hypot(b[0] - 50, b[1] - 50) < Math.hypot(a[0] - 50, a[1] - 50))).toBe(true);
    }
  });

  it('of a ceiling step sit on the right, unlike those of a floor step', () => {
    const tip = (type: string) => {
      const { every, length } = lineStyle(type, undefined, false).ticks!;
      return ticksAlong([[0, 0], [100, 0]], false, every, length)[0][1][1];
    };
    expect(tip('ceiling-step')).toBe(8); // y down: right of a line going east
    expect(tip('chimney')).toBe(8);
    expect(tip('floor-step')).toBe(-8);
  });

  it('ceiling-step gaps fall halfway between ticks', () => {
    const st = lineStyle('ceiling-step', undefined, false);
    const [on, off] = st.dash!;
    expect(on + off).toBe(st.ticks!.every);
    // Pattern position at distance s is s + offset (mod period). Ticks sit at every/2 + k*every.
    const period = on + off;
    const phase = (s: number) => (((s + (st.dashOffset ?? 0)) % period) + period) % period;
    for (let k = 0; k < 5; k++) {
      expect(phase(st.ticks!.every / 2 + k * period)).toBeLessThan(on); // on a dash
      expect(phase(k * period)).toBeGreaterThanOrEqual(on); // in a gap, between ticks
    }
  });

  it('cut look direction follows the same left/right rule', () => {
    expect(lookDirection([0, 0], [10, 0], 'left')).toEqual([0, -1]);
    expect(lookDirection([0, 0], [10, 0], 'right')).toEqual([-0, 1]);
  });
});

describe('files', () => {
  it('resolves image paths relative to the scraps file', () => {
    expect(resolveRelative('schema/examples/a.scraps.json', '../../samples/b/b.jpg')).toBe('samples/b/b.jpg');
    expect(resolveRelative('a.scraps.json', 'b.jpg')).toBe('b.jpg');
    expect(resolveRelative('a.scraps.json', '../b.jpg')).toBeNull();
  });

  it('suggests page ids from file names', () => {
    expect(pageIdFromFileName('Book37 Page10.jpg')).toBe('book37-page10');
  });

  it('finds the scan of the excerpt', () => {
    expect(mainImage(parseScraps(excerpt))?.width).toBe(2880);
  });

  it('rejects files that are not scraps files', () => {
    expect(() => parseScraps('{"format":"other","scraps":[]}')).toThrow(/Not a scraps file/);
  });
});

describe('render', () => {
  const doc = parseScraps(excerpt);

  it('draws every item of the excerpt', () => {
    const svg = renderDoc(doc, { scale: 0.5, showBoxes: true });
    for (const id of ['plan-2-w1', 'plan-2-w2', 'plan-2-p1', 'cut-1', 'xs-1-w1']) expect(svg).toContain(`data-id="${id}"`);
    expect(svg).toContain('stroke-dasharray="15 5"'); // presumed wall
    expect(svg).toContain('data-section="xs-1"');
  });

  it('draws the cut of the active cross section on top, highlighted, and only once', () => {
    const svg = renderDoc(doc, { scale: 1, active: 'xs-1' });
    expect(svg.match(/data-id="cut-1"/g)).toHaveLength(1);
    expect(svg).toMatch(/class="item cut linked" data-id="cut-1"/);
    // After the faded plan, so the fading does not apply.
    expect(svg.lastIndexOf('data-id="cut-1"')).toBeGreaterThan(svg.lastIndexOf('class="scrap faded"'));
    expect(renderDoc(doc, { scale: 1, active: 'plan-2' })).not.toContain('linked');
  });

  it('hides scraps that are switched off and fades the others when one is active', () => {
    const svg = renderDoc(doc, { scale: 1, visible: new Set(['plan-2']), active: 'plan-2' });
    expect(svg).not.toContain('xs-1-w1');
    expect(svg).not.toContain('faded');
  });

  it('hides rejected items', () => {
    const d = parseScraps(excerpt);
    d.scraps[0].lines![0].meta = { review: 'rejected' };
    expect(renderDoc(d, { scale: 1 })).not.toContain('plan-2-w1');
  });

  it('escapes label text', () => {
    expect(esc('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;');
    const d = parseScraps(excerpt);
    d.scraps[0].points![0].text = '<script>';
    expect(renderDoc(d, { scale: 1 })).toContain('&lt;script&gt;');
  });

  it('uses the stored bbox, or one computed from the items', () => {
    expect(scrapBox(doc.scraps[0])).toEqual([1618, 940, 2528, 1301]);
    const s = { ...doc.scraps[1], bbox: undefined };
    expect(scrapBox(s)).toEqual([1803, 891, 1925, 964]);
  });
});
