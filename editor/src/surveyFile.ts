// Keeping a survey archive's survey file complete. It is the source of record for shots, and every shot read
// off a page must be in it (docs/ARCHIVE_FORMAT.md, rule 4). So saving a sketch in an archive copies new page
// shots there, and passes on corrections, but never overrules a reading that already differed.

import type { ScrapsDoc } from './model';
import type { Shot, SurveyInfo } from './survey';

export interface SurveyEntry {
  id: string;
  units: { length: string; azimuth: string; inclination: string };
  shots: Shot[];
  [key: string]: unknown;
}

/** What a page said about the survey when it was opened or last saved, to tell what has changed since. */
export interface PageRecord {
  shots: Shot[];
  info: SurveyInfo;
}

export function pageRecord(doc: ScrapsDoc): PageRecord {
  const survey = doc.survey as { shots?: Shot[] } | null | undefined;
  return structuredClone({ shots: survey?.shots ?? [], info: (doc.survey_info as SurveyInfo | undefined) ?? {} });
}

/** The one survey in a survey file. */
export function parseSurveyFile(text: string): { doc: unknown; survey: SurveyEntry } {
  const doc = JSON.parse(text);
  if (doc?.format !== 'cavemap-survey' || doc.surveys?.length !== 1 || !Array.isArray(doc.surveys[0].shots)) {
    throw new Error('not a survey file with one survey');
  }
  return { doc, survey: doc.surveys[0] };
}

const READINGS = ['from', 'to', 'length', 'azimuth', 'inclination', 'extend', 'flags', 'comment'] as const;
const INFO = ['title', 'date', 'team', 'notes'] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameShot = (a: Shot, b: Shot) => READINGS.every((k) => same(a[k], b[k]));
const sameLeg = (a: Shot, b: Shot) => !!a.to && !!b.to && ((a.from === b.from && a.to === b.to) || (a.from === b.to && a.to === b.from));

function assign(to: Record<string, unknown>, from: Record<string, unknown>, keys: readonly string[]) {
  for (const k of keys) {
    if (from[k] === undefined) delete to[k];
    else to[k] = structuredClone(from[k]);
  }
}

export interface SyncResult {
  changed: boolean;
  /** What to tell the person, such as "1 shot added to the survey file". */
  notes: string[];
}

/** Bring `survey` up to date with a page being saved. `before` is the page as it was. */
export function syncSurvey(survey: SurveyEntry, before: PageRecord, doc: ScrapsDoc, pageName: string): SyncResult {
  const after = pageRecord(doc);
  const notes: string[] = [];
  let changed = false;

  // Survey info: pass on what was the same before.
  for (const k of INFO) {
    if (same(before.info[k], after.info[k]) || !same(survey[k], before.info[k])) continue;
    assign(survey, after.info, [k]);
    changed = true;
  }

  const units = (doc.survey as { units?: { length?: string; angle?: string } } | null | undefined)?.units;
  const angle = units?.angle ?? 'deg';
  if (after.shots.length && ((units?.length ?? 'm') !== survey.units.length || angle !== survey.units.azimuth || angle !== survey.units.inclination)) {
    return { changed, notes: ['The page and the survey file use different units, so its shots were not copied to the survey file.'] };
  }

  const taken = new Set<Shot>();
  const copyOf = (shot: Shot) => {
    const found = survey.shots.find((s) => !taken.has(s) && sameShot(s, shot));
    if (found) taken.add(found);
    return found;
  };
  // Pair unchanged shots first, so a changed one can't take the copy of another.
  const old = new Map(before.shots.map((s) => [s.id, s]));
  const copies = new Map<string, Shot | undefined>();
  const unchanged = (s: Shot) => old.has(s.id) && sameShot(old.get(s.id)!, s);
  for (const s of after.shots.filter(unchanged)) copies.set(s.id, copyOf(s));
  for (const s of after.shots.filter((x) => !unchanged(x))) copies.set(s.id, copyOf(old.get(s.id) ?? s));

  const count = { added: 0, changed: 0 };
  const differs: string[] = [];
  const ids = new Set(survey.shots.map((s) => s.id));
  for (const shot of after.shots) {
    const copy = copies.get(shot.id);
    const was = old.get(shot.id);
    if (copy) {
      const meta = !same(copy.meta, shot.meta) && same(copy.meta, was?.meta);
      if (!sameShot(copy, shot)) count.changed++;
      else if (!meta) continue;
      assign(copy, shot, meta ? [...READINGS, 'meta'] : READINGS);
      changed = true;
    } else if (survey.shots.some((s) => sameLeg(s, shot))) {
      if (!unchanged(shot)) differs.push(`${shot.from} to ${shot.to}`);
    } else {
      let id = shot.id;
      for (let n = 1; ids.has(id); n++) id = `${pageName}_${shot.id}${n > 1 ? `_${n}` : ''}`;
      ids.add(id);
      const added = { id } as Shot;
      assign(added, shot, [...READINGS, 'meta']);
      survey.shots.push(added);
      count.added++;
      changed = true;
    }
  }
  const kept = new Set(after.shots.map((s) => s.id));
  const removed = before.shots.filter((s) => !kept.has(s.id) && copyOf(s)).length;

  const shots = (n: number) => `${n} shot${n === 1 ? '' : 's'}`;
  if (count.added) notes.push(`${shots(count.added)} added to the survey file.`);
  if (count.changed) notes.push(`${shots(count.changed)} changed in the survey file.`);
  if (removed) notes.push(`${shots(removed)} deleted here ${removed === 1 ? 'is' : 'are'} still in the survey file.`);
  if (differs.length) notes.push(`The survey file has another reading for ${differs.join(', ')}, and was left as it is.`);
  return { changed, notes };
}
