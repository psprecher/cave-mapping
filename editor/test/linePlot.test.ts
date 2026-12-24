import { describe, expect, it } from 'vitest';
import { linePlots, type Plot } from '../src/linePlot';
import type { Shot } from '../src/survey';
import type { SurveyEntry } from '../src/surveyFile';
import { layoutPlots, niceStep, plotPosition, renderPlots } from '../src/surveyPlot';

const leg = (from: string, to: string, length: number, azimuth: number | undefined, inclination: number, more: Partial<Shot> = {}): Shot => ({ id: `${from}-${to}`, from, to, length, ...(azimuth !== undefined && { azimuth }), inclination, ...more });
const ignore = { extend: 'ignore' } as unknown as Partial<Shot>;
const splay = (from: string, length: number, azimuth: number, inclination = 0): Shot => ({ id: `${from}-${azimuth}`, from, length, azimuth, inclination, flags: ['splay'] });
const survey = (shots: Shot[], more: object = {}): SurveyEntry => ({ id: 'S', units: { length: 'm', azimuth: 'deg', inclination: 'deg' }, shots, ...more });
const at = (p: Plot, name: string) => p.stations.find((s) => s.name === name && !s.repeat)!.at.map((v) => Math.round(v * 100) / 100 + 0);
const end = (p: Plot, id: string) => p.lines.find((l) => l.shot.id === id)!.to.map((v) => Math.round(v * 100) / 100 + 0);

const screen = { width: 1100, height: 800 };

describe('linePlots', () => {
  it('draws the plan to north and the profile left or right as marked', () => {
    const { plan, profile, stats } = linePlots(survey([leg('1', '2', 10, 90, 0, { extend: 'left' }), leg('2', '3', 10, 0, 30, { extend: 'right' }), leg('3', '4', 5, undefined, -90)]));
    expect(at(plan, '2')).toEqual([10, 0]);
    expect(at(plan, '3')).toEqual([10, 8.66]);
    expect(at(plan, '4')).toEqual([10, 8.66]);
    expect(at(profile, '2')).toEqual([-10, 0]);
    expect(at(profile, '3')).toEqual([-1.34, 5]);
    expect(at(profile, '4')).toEqual([-1.34, 0]);
    expect(stats).toMatchObject({ length: 25, legs: 3, stations: 4, loops: 0 });
    expect(stats.height).toBeCloseTo(5);
  });

  it('follows legs against their direction, and carries on the way of the leg before', () => {
    const { plan, profile } = linePlots(survey([leg('1', '2', 10, 90, 0, { extend: 'left' }), leg('3', '2', 4, 0, 0)]));
    expect(at(plan, '3')).toEqual([10, -4]);
    expect(at(profile, '3')).toEqual([-6, 0]);
  });

  it('reads feet, grads, backsights and the declination', () => {
    const sv = survey([{ id: 'a', from: '1', to: '2', length: 10, backsight: { azimuth: 290, inclination: 0 } }], { units: { length: 'ft', azimuth: 'grad', inclination: 'grad' }, declination: { value: 9 } });
    expect(at(linePlots(sv).plan, '2')).toEqual([3.05, 0]); // 290g - 200g = 90g = 81 deg, + 9 deg
  });

  it('shows the gap of a loop that does not close', () => {
    const { plan, stats } = linePlots(survey([leg('1', '2', 10, 0, 0), leg('2', '3', 10, 90, 0), leg('3', '1', 13, 225, 0)]));
    expect(stats.loops).toBe(1);
    expect(stats.worst!.shot.id).toBe('3-1');
    expect(stats.worst!.error).toBeCloseTo(Math.hypot(10, 10) - 13);
    expect(plan.stations.filter((s) => s.name === '1').map((s) => !!s.repeat)).toEqual([false, true]);
  });

  it('opens a loop in the profile at the ignored leg, unless only that leg reaches a station', () => {
    const { profile } = linePlots(survey([leg('1', '2', 10, 0, 0), leg('2', '3', 10, 90, 0), leg('3', '1', 14, 225, 0, ignore), leg('3', '4', 2, 0, 0, ignore)]));
    expect(profile.lines.map((l) => l.shot.id)).toEqual(['1-2', '2-3', '3-4']);
    expect(at(profile, '4')).toEqual([22, 0]);
  });

  it('sees splays along the plane of their leg in the profile', () => {
    const { plan, profile } = linePlots(survey([leg('1', '2', 10, 90, 0, { extend: 'left' }), splay('2', 2, 90), splay('2', 3, 0), splay('9', 1, 0)]));
    expect(end(plan, '2-90')).toEqual([12, 0]);
    expect(end(profile, '2-90')).toEqual([-12, 0]);
    expect(end(profile, '2-0')).toEqual([-10, 0]);
    expect(profile.lines.some((l) => l.shot.from === '9')).toBe(false);
  });

  it('says what it could not draw as measured', () => {
    const { plan, problems } = linePlots(survey([leg('1', '2', 5, undefined, 0), { id: 'x', from: '2', to: '3' }, leg('7', '8', 5, 0, 0)]));
    expect(problems).toEqual([
      'Not drawn, no distance: 2–3.',
      'No azimuth, drawn due north: 1–2.',
      '2 parts are not connected by any shot, and are drawn side by side: they start at 1, 7.',
    ]);
    expect(at(plan, '7')[0]).toBeGreaterThan(at(plan, '2')[0]);
  });

  it('does without shots', () => {
    const plots = linePlots(survey([]));
    expect(plots.plan.lines).toEqual([]);
    expect(layoutPlots(plots, 'both', screen).ppm).toBeGreaterThan(0);
    expect(linePlots(survey([splay('1', 2, 90)])).plan.stations).toEqual([{ name: '1', at: [0, 0] }]);
  });
});

describe('layoutPlots', () => {
  const plots = linePlots(survey([leg('1', '2', 100, 90, 0), leg('2', '3', 10, 0, 45)]));

  it('puts wide sheets below each other, at one scale', () => {
    const { sheets, width, height } = layoutPlots(plots, 'both', screen);
    expect(sheets.map((s) => s.key)).toEqual(['plan', 'profile']);
    expect(sheets[1].box[1]).toBeGreaterThan(sheets[0].box[3]);
    expect(sheets.every((s) => s.box[2] <= width && s.box[3] <= height)).toBe(true);
  });

  it('draws one sheet when asked, and finds positions on it', () => {
    const layout = layoutPlots(plots, 'profile', screen);
    expect(layout.sheets).toHaveLength(1);
    const [x, y] = layout.sheets[0].origin;
    expect(plotPosition(layout, [x + 10 * layout.ppm, y - 2 * layout.ppm])!.at.map(Math.round)).toEqual([10, 2]);
    const html = renderPlots(layout, { scale: 0.4, unit: 'm', splays: true, names: true, north: 'N', selected: { kind: 'shot', id: '2-3' } });
    expect(html.match(/plot-leg selected/g)).toHaveLength(1);
  });

  it('rounds steps to 1, 2 or 5', () => {
    expect([0.3, 1, 1.1, 3, 7, 40].map(niceStep)).toEqual([0.5, 1, 2, 5, 10, 50]);
  });
});
