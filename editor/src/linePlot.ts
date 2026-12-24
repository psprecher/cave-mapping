// The line plot of a survey file: its shots drawn to scale as a plan and as an extended profile (unrolled), as
// TopoDroid and Therion do. Works in metres with y up; surveyPlot.ts draws the result.

import { bboxOf } from './geometry';
import type { Pt } from './model';
import type { Shot } from './survey';
import type { SurveyEntry } from './surveyFile';

export type LegKind = 'leg' | 'duplicate' | 'surface';

export interface PlotLine {
  shot: Shot;
  from: Pt;
  to: Pt;
  kind: LegKind | 'splay';
}
export interface PlotStation {
  name: string;
  at: Pt;
  /** The far end of a leg that closes a loop, where it misses the station it goes to. Its station is drawn elsewhere. */
  repeat?: boolean;
}
export interface Plot {
  lines: PlotLine[];
  stations: PlotStation[];
  /** Around everything, splays included. */
  box: [number, number, number, number];
}
export interface LinePlots {
  plan: Plot;
  profile: Plot;
  stats: {
    /** Metres of legs, without splays, duplicates and surface legs. */
    length: number;
    /** Metres between the highest and lowest station. */
    height: number;
    legs: number;
    splays: number;
    stations: number;
    /** Legs that close a loop, and the leg that misses its station by the most, in metres. */
    loops: number;
    worst: { shot: Shot; error: number } | null;
  };
  /** Shots that could not be drawn as measured, for the person to know. */
  problems: string[];
}

type Vec = [number, number, number];
const FT = 0.3048;
/** A loop that closes within this many metres is drawn as closed. */
const REPEAT_FROM = 0.25;

const rejected = (s: Shot) => s.meta?.review === 'rejected';
const isSplay = (s: Shot) => !s.to || !!s.flags?.includes('splay');
export const shotName = (s: Shot) => (s.to ? `${s.from}–${s.to}` : `splay at ${s.from}`);
export const metresPer = (unit: string) => (unit === 'ft' ? FT : 1);

/** A shot in metres and radians. Readings not taken forward come from the backsight. */
interface Measured {
  shot: Shot;
  /** Horizontal length. */
  h: number;
  /** Rise. */
  z: number;
  az: number;
}

export function linePlots(survey: SurveyEntry): LinePlots {
  const problems: string[] = [];
  const unmeasured: string[] = [];
  const noAzimuth: string[] = [];
  const noInclination: string[] = [];
  const m = metresPer(survey.units.length);
  const rad = (unit: string) => ((unit === 'grad' ? 0.9 : 1) * Math.PI) / 180;
  const [ra, ri] = [rad(survey.units.azimuth), rad(survey.units.inclination)];
  // Plotted to true north when the declination is known, else to magnetic north.
  const declination = ((survey.declination as { value?: number | null } | undefined)?.value ?? 0) * (Math.PI / 180);

  const measure = (shot: Shot): Measured | null => {
    const back = (shot.backsight ?? {}) as { length?: number; azimuth?: number; inclination?: number };
    const length = shot.length ?? back.length;
    if (!shot.from || length === undefined) {
      if (shot.from || shot.to) unmeasured.push(shotName(shot));
      return null;
    }
    const inc = (shot.inclination ?? (back.inclination === undefined ? 0 : -back.inclination)) * ri;
    const az = shot.azimuth !== undefined ? shot.azimuth * ra : back.azimuth !== undefined ? back.azimuth * ra + Math.PI : undefined;
    const steep = Math.abs(Math.cos(inc)) < 1e-6;
    if (!isSplay(shot)) {
      if (az === undefined && !steep) noAzimuth.push(shotName(shot));
      if (shot.inclination === undefined && back.inclination === undefined) noInclination.push(shotName(shot));
    }
    const d = length * m;
    return { shot, h: steep ? 0 : d * Math.cos(inc), z: d * Math.sin(inc), az: (az ?? 0) + declination };
  };
  const measured = survey.shots.filter((s) => !rejected(s)).map(measure).filter((x) => x !== null);
  const legs = measured.filter((x) => !isSplay(x.shot));
  const splays = measured.filter((x) => isSplay(x.shot));

  // ---- Plan ----
  const planVec = ({ h, z, az }: Measured): Vec => [h * Math.sin(az), h * Math.cos(az), z];
  const plan = walk(legs, planVec, () => false);

  // ---- Extended profile: each leg goes left or right by its horizontal length ----
  const way = new Map<Shot, number>();
  let last = 1;
  for (const { shot, h } of legs) {
    // Without an extend of its own, a leg carries on like the one before it.
    const e = shot.extend as string | undefined;
    const w = e === 'left' ? -1 : e === 'right' ? 1 : e === 'vertical' || h < 1e-6 ? 0 : last;
    if (w) last = w;
    way.set(shot, w);
  }
  const profile = walk(legs, (x) => [x.h * way.get(x.shot)!, x.z, 0], (x) => ['ignore', 'hide'].includes(x.shot.extend as string));
  // A splay is seen along the plane of a leg at its station: the longest one, as the direction of a steep one says little.
  const plane = new Map<string, Measured>();
  for (const x of legs) {
    if (!way.get(x.shot)) continue;
    for (const st of [x.shot.from, x.shot.to!]) if (x.h > (plane.get(st)?.h ?? 0)) plane.set(st, x);
  }
  const anyPlane = legs.find((x) => way.get(x.shot));
  const splayAcross = (x: Measured) => {
    const e = x.shot.extend as string | undefined;
    if (e === 'left' || e === 'right' || e === 'vertical') return e === 'left' ? -x.h : e === 'right' ? x.h : 0;
    const p = plane.get(x.shot.from) ?? anyPlane;
    return p ? x.h * Math.cos(x.az - p.az) * way.get(p.shot)! : x.h;
  };

  // ---- What to tell ----
  const list = (names: string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
  if (unmeasured.length) problems.push(`Not drawn, no distance: ${list(unmeasured)}.`);
  if (noAzimuth.length) problems.push(`No azimuth, drawn due north: ${list(noAzimuth)}.`);
  if (noInclination.length) problems.push(`No inclination, drawn level: ${list(noInclination)}.`);
  if (plan.pieces.length > 1) {
    problems.push(`${plan.pieces.length} parts are not connected by any shot, and are drawn side by side: they start at ${list(plan.pieces.map((p) => p[0]))}.`);
  }
  const lost = [...new Set(splays.filter((x) => !plan.at.has(x.shot.from)).map((x) => x.shot.from))];
  if (lost.length && legs.length) problems.push(`Splays not drawn, no leg reaches their station: ${list(lost)}.`);

  const heights = plan.pieces.map((names) => names.map((n) => plan.at.get(n)![2])).map((zs) => zs.reduce((a, b) => Math.max(a, b), -Infinity) - zs.reduce((a, b) => Math.min(a, b), Infinity));
  const closing = legs.filter((x) => plan.closing.has(x) && kindOf(x.shot) !== 'duplicate');
  let worst: { shot: Shot; error: number } | null = null;
  for (const x of closing) {
    const error = miss(plan, x, planVec(x));
    if (!worst || error > worst.error) worst = { shot: x.shot, error };
  }

  return {
    plan: plot(plan, legs, splays, planVec, (x) => planVec(x)),
    profile: plot(profile, legs, splays, (x) => [x.h * way.get(x.shot)!, x.z, 0], (x) => [splayAcross(x), x.z, 0]),
    stats: {
      length: legs.filter((x) => kindOf(x.shot) === 'leg').reduce((sum, x) => sum + Math.hypot(x.h, x.z), 0),
      height: Math.max(0, ...heights),
      legs: legs.length,
      splays: splays.length,
      stations: plan.at.size,
      loops: closing.length,
      worst,
    },
    problems,
  };
}

function kindOf(s: Shot): LegKind {
  return s.flags?.includes('duplicate') ? 'duplicate' : s.flags?.includes('surface') ? 'surface' : 'leg';
}

const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];

interface Walk {
  at: Map<string, Vec>;
  /** Legs between two stations that others had already placed. */
  closing: Set<Measured>;
  /** Legs left out. */
  skipped: Set<Measured>;
  /** Stations of each connected part, from its first station. */
  pieces: string[][];
}

/**
 * Place the stations by adding up the legs in file order, starting at the first one. Legs that `avoid` picks are
 * only used where nothing else reaches a station. Parts that no leg connects are set side by side.
 */
function walk(legs: Measured[], vec: (x: Measured) => Vec, avoid: (x: Measured) => boolean): Walk {
  const out: Walk = { at: new Map(), closing: new Set(), skipped: new Set(), pieces: [] };
  let todo = legs;
  let piece: string[] = [];
  const put = (name: string, at: Vec) => {
    out.at.set(name, at);
    piece.push(name);
  };
  const place = (x: Measured): boolean => {
    const { from, to } = x.shot;
    const [a, b] = [out.at.get(from), out.at.get(to!)];
    if (a && b) out.closing.add(x);
    else if (a) put(to!, add(a, vec(x)));
    else if (b) put(from, add(b, vec(x), -1));
    else return false;
    return true;
  };
  while (todo.length) {
    const before = todo.length;
    todo = todo.filter((x) => avoid(x) || !place(x));
    if (todo.length < before) continue;
    // Stuck: use one avoided leg to get to a new station, or leave out those between stations already there.
    const known = (x: Measured) => [x.shot.from, x.shot.to!].filter((n) => out.at.has(n)).length;
    const between = todo.filter((x) => known(x) === 2);
    if (between.length) {
      for (const x of between) out.skipped.add(x);
      todo = todo.filter((x) => known(x) < 2);
      continue;
    }
    const bridge = todo.find((x) => known(x) === 1);
    if (bridge) {
      place(bridge);
      todo = todo.filter((x) => x !== bridge);
      continue;
    }
    piece = [];
    out.pieces.push(piece);
    put((todo.find((x) => !avoid(x)) ?? todo[0]).shot.from, [0, 0, 0]);
  }
  // Set the parts side by side, a tenth of the width apart.
  let right: number | null = null;
  for (const names of out.pieces) {
    const xs = names.map((n) => out.at.get(n)![0]);
    const [x0, x1] = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b))];
    const shift: number = right === null ? 0 : right + Math.max(3, 0.1 * right) - x0;
    if (shift) for (const n of names) out.at.set(n, add(out.at.get(n)!, [shift, 0, 0]));
    right = x1 + shift;
  }
  return out;
}

/** How far a leg ends from the station it goes to. */
const miss = (w: Walk, x: Measured, v: Vec) => Math.hypot(...add(add(w.at.get(x.shot.from)!, v), w.at.get(x.shot.to!)!, -1));

function plot(w: Walk, legs: Measured[], splays: Measured[], legVec: (x: Measured) => Vec, splayVec: (x: Measured) => Vec): Plot {
  const flat = (v: Vec): Pt => [v[0], v[1]];
  const lines: PlotLine[] = [];
  const stations: PlotStation[] = [...w.at].map(([name, v]) => ({ name, at: flat(v) }));
  // A station with splays and no legs still shows, when it is all there is.
  if (!legs.length && splays.length) {
    const name = splays[0].shot.from;
    w = { ...w, at: new Map([[name, [0, 0, 0]]]) };
    stations.push({ name, at: [0, 0] });
  }
  for (const x of splays) {
    const a = w.at.get(x.shot.from);
    if (a) lines.push({ shot: x.shot, from: flat(a), to: flat(add(a, splayVec(x))), kind: 'splay' });
  }
  for (const x of legs) {
    if (w.skipped.has(x)) continue;
    const a = w.at.get(x.shot.from)!;
    // Each leg is drawn as measured, so a loop that does not close shows its gap.
    const end = w.closing.has(x) ? add(a, legVec(x)) : w.at.get(x.shot.to!)!;
    const open = w.closing.has(x) && miss(w, x, legVec(x)) > REPEAT_FROM;
    if (open) stations.push({ name: x.shot.to!, at: flat(end), repeat: true });
    lines.push({ shot: x.shot, from: flat(a), to: flat(end), kind: kindOf(x.shot) });
  }
  return { lines, stations, box: bboxOf([...lines.flatMap((l) => [l.from, l.to]), ...stations.map((s) => s.at)]) ?? [0, 0, 0, 0] };
}
