// Validation before saving: the JSON Schema, then the cross checks from tools/cavemap/validate.py.

import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020';
import schema from '../../schema/cavemap-scraps-0.1.schema.json';
import surveySchema from '../../schema/cavemap-survey-0.1.schema.json';
import type { ScrapsDoc } from './model';
import type { SurveyEntry } from './surveyFile';
import type { SurveyFileDoc } from './surveyDoc';

const ajv = new Ajv2020({ allErrors: true, strict: false });
/** Compiled on first use: it needs eval, which a hosted copy may not allow, and only saving needs it. */
const compiled = new Map<object, ValidateFunction>();

function schemaProblems(which: object, doc: unknown): string[] {
  const check = compiled.get(which) ?? ajv.compile(which);
  compiled.set(which, check);
  if (check(doc)) return [];
  return (check.errors ?? []).map((e) => `${e.instancePath.slice(1) || '(root)'}: ${e.message ?? 'invalid'}`);
}

export function validateDoc(doc: ScrapsDoc): string[] {
  const problems = schemaProblems(schema, doc);
  return problems.length ? problems : crossChecks(doc);
}

export function validateSurvey(doc: SurveyFileDoc): string[] {
  const problems = schemaProblems(surveySchema, doc);
  return problems.length ? problems : surveyCrossChecks(doc);
}

/** Same checks as survey_cross_checks() in tools/cavemap/validate.py. */
function surveyCrossChecks(doc: SurveyFileDoc): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const check = (survey: SurveyEntry, where: string) => {
    const stations = new Set<string | undefined>();
    survey.shots.forEach((shot, k) => {
      const here = `${where}.shots[${k}]`;
      if (seen.has(shot.id)) problems.push(`${here}: id '${shot.id}' already used at ${seen.get(shot.id)}`);
      else seen.set(shot.id, here);
      stations.add(shot.from).add(shot.to);
    });
    for (const [key, name] of [['stations', 'name'], ['lrud', 'station'], ['fixed', 'station']]) {
      ((survey[key] as Record<string, string>[] | undefined) ?? []).forEach((item, k) => {
        if (!stations.has(item[name]) && !item[name].includes('@')) problems.push(`${where}.${key}[${k}]: no shot reaches station '${item[name]}'`);
      });
    }
    ((survey.surveys as SurveyEntry[] | undefined) ?? []).forEach((nested, k) => check(nested, `${where}.surveys[${k}]`));
  };
  doc.surveys.forEach((survey, k) => check(survey, `surveys[${k}]`));
  return problems;
}

/** Same checks as cross_checks() in tools/cavemap/validate.py. */
export function crossChecks(doc: ScrapsDoc): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  const noteId = (item: { id?: string }, where: string) => {
    if (item.id === undefined) return;
    const prev = seen.get(item.id);
    if (prev) problems.push(`${where}: id '${item.id}' already used at ${prev}`);
    else seen.set(item.id, where);
  };

  const page = doc.page ?? {};
  const imageIds = new Set<string>();
  (page.images ?? []).forEach((img, k) => {
    noteId(img, `page.images[${k}]`);
    imageIds.add(img.id);
  });
  ((page.calibration as { image: string }[] | undefined) ?? []).forEach((cal, k) => {
    if (!imageIds.has(cal.image)) problems.push(`page.calibration[${k}]: unknown image '${cal.image}'`);
  });

  const projection = new Map(doc.scraps.map((s) => [s.id, s.projection]));
  doc.scraps.forEach((scrap, si) => {
    const where = `scraps[${si}]`;
    noteId(scrap, where);
    if (scrap.frame.kind === 'image' && !imageIds.has(scrap.frame.image ?? '')) {
      problems.push(`${where}.frame: unknown image '${scrap.frame.image}'`);
    }
    for (const key of ['stations', 'lines', 'areas', 'points', 'cuts'] as const) {
      ((scrap[key] as { id: string }[] | undefined) ?? []).forEach((item, k) => noteId(item, `${where}.${key}[${k}]`));
    }
    const lineIds = new Set((scrap.lines ?? []).map((l) => l.id));
    (scrap.areas ?? []).forEach((area, k) => {
      for (const b of area.border) if (!lineIds.has(b)) problems.push(`${where}.areas[${k}]: border '${b}' is not a line in this scrap`);
    });
    (scrap.cuts ?? []).forEach((cut, k) => {
      const target = projection.get(cut.section ?? '');
      if (target === undefined) problems.push(`${where}.cuts[${k}]: unknown scrap '${cut.section}'`);
      else if (target !== 'cross-section') problems.push(`${where}.cuts[${k}]: scrap '${cut.section}' is not a cross-section`);
    });
  });
  const shots = (doc.survey as { shots?: { id?: string; source?: { image?: string } }[] } | null | undefined)?.shots ?? [];
  shots.forEach((sh, k) => {
    noteId(sh, `survey.shots[${k}]`);
    if (sh.source?.image && !imageIds.has(sh.source.image)) problems.push(`survey.shots[${k}].source: unknown image '${sh.source.image}'`);
  });
  const info = doc.survey_info as { source?: { image?: string } } | undefined;
  if (info?.source?.image && !imageIds.has(info.source.image)) problems.push(`survey_info.source: unknown image '${info.source.image}'`);
  return problems;
}
