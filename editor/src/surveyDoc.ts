// Survey-level fields of a survey file, as shown and edited in the editor's panel.

import type { Meta } from './model';
import { EDITOR_TOOL } from './store';
import { parseTeam, type Person } from './survey';
import type { SurveyEntry } from './surveyFile';

export interface SurveyFileDoc {
  format: 'cavemap-survey';
  version: string;
  source?: { kind: string; file?: string; version?: string; exported?: string; imported?: string; [key: string]: unknown };
  surveys: SurveyEntry[];
  [key: string]: unknown;
}

/** Whether a JSON file is a survey file rather than a scraps file. */
export function isSurveyText(text: string): boolean {
  try {
    return JSON.parse(text)?.format === 'cavemap-survey';
  } catch {
    return false;
  }
}

export function parseSurveyDoc(text: string): SurveyFileDoc {
  const doc = JSON.parse(text);
  if (doc?.format !== 'cavemap-survey') throw new Error('This is not a cavemap survey file.');
  if (doc.version !== '0.1') throw new Error(`This survey file is version ${doc.version}; the editor reads 0.1.`);
  const ok = (sv: SurveyEntry): boolean => !!sv && Array.isArray(sv.shots) && !!sv.units && ((sv.surveys as SurveyEntry[] | undefined) ?? []).every(ok);
  if (!Array.isArray(doc.surveys) || !doc.surveys.length || !doc.surveys.every(ok)) throw new Error('This survey file has no surveys with shots and units.');
  return doc;
}

/** Every survey in the file, nested ones after the one they are in, named as in Therion (north.crystal). */
export function allSurveys(doc: SurveyFileDoc): { name: string; survey: SurveyEntry }[] {
  const under = (list: SurveyEntry[], parent: string): { name: string; survey: SurveyEntry }[] =>
    list.flatMap((survey) => {
      const name = parent ? `${survey.id}.${parent}` : survey.id;
      return [{ name, survey }, ...under((survey.surveys as SurveyEntry[] | undefined) ?? [], name)];
    });
  return under(doc.surveys, '');
}

/** The order fields are written in, as in the schema. */
const ORDER = ['id', 'title', 'location', 'date', 'team', 'notes', 'meta', 'units', 'declination', 'stations', 'shots'];

/** Set a field, or remove it when undefined. A new one goes in its usual place, so that it isn't lost below the shots. */
export function setField(survey: SurveyEntry, key: string, value: unknown) {
  if (value === undefined) {
    delete survey[key];
  } else if (key in survey) {
    survey[key] = value;
  } else {
    const before = ORDER.slice(0, ORDER.indexOf(key));
    const entries = Object.entries(survey);
    const k = entries.findIndex(([name]) => !before.includes(name));
    entries.splice(k < 0 ? entries.length : k, 0, [key, value]);
    for (const name of Object.keys(survey)) delete survey[name];
    Object.assign(survey, Object.fromEntries(entries));
  }
}

/** Record that a person changed the survey's info here. */
export function touchSurvey(survey: SurveyEntry) {
  const meta: Meta = { ...(survey.meta as Meta | undefined), tool: EDITOR_TOOL };
  if (meta.origin === 'auto') {
    meta.origin = 'manual';
    delete meta.confidence;
  }
  setField(survey, 'meta', meta);
}

/** Read the team as typed, keeping what else the file says about people who are still on it. */
export function readTeam(text: string, old: Person[] | undefined): Person[] | undefined {
  const team = parseTeam(text).map((p) => {
    const { name: _, roles: __, ...rest } = old?.find((o) => o.name === p.name) ?? { name: '' };
    return { ...p, ...rest };
  });
  return team.length ? team : undefined;
}
