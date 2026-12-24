import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseScraps } from '../src/model';
import { renderPoint } from '../src/render';
import { addLabel, point, Store } from '../src/store';
import { validateDoc } from '../src/validate';

const book37 = readFileSync(new URL('../../samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json', import.meta.url), 'utf8');

describe('text labels', () => {
  it('adds a label that validates and is left out of the scrap box', () => {
    const store = new Store(parseScraps(book37));
    const plan = store.scrap('plan-3')!;
    const p = store.change(() => addLabel(store, plan, [2100.4, 1500.6], 'Too low'));
    expect(p).toMatchObject({ id: 'plan-3-t1', type: 'label', at: [2100, 1501], text: 'Too low', meta: { origin: 'manual' } });
    expect(point(store, p.id)!.scrap).toBe(plan);
    p.orientation_deg = 90;
    p.size = 'l';
    expect(validateDoc(store.doc)).toEqual([]);
  });

  it('draws the text centred on at, turned and sized, one line per row', () => {
    const svg = renderPoint({ id: 'x', type: 'label', at: [10, 20], text: 'Good\nAir', orientation_deg: 90, size: 'xl' }, 1);
    expect(svg).toContain('rotate(90)');
    expect(svg).not.toContain('scale(');
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).toContain('font-size:20px');
    expect(svg.match(/<tspan/g)).toHaveLength(2);
  });
});
