// Validation before saving: the JSON Schema, then the cross checks from tools/cavemap/validate.py.

import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020';
import schema from '../../schema/cavemap-scraps-0.1.schema.json';
import type { ScrapsDoc } from './model';

const ajv = new Ajv2020({ allErrors: true, strict: false });
/** Compiled on first use: it needs eval, which a hosted copy may not allow, and only saving needs it. */
let schemaCheck: ValidateFunction | null = null;

export function validateDoc(doc: ScrapsDoc): string[] {
  schemaCheck ??= ajv.compile(schema);
  if (!schemaCheck(doc)) {
    return (schemaCheck.errors ?? []).map((e) => `${e.instancePath.slice(1) || '(root)'}: ${e.message ?? 'invalid'}`);
  }
  return crossChecks(doc);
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
