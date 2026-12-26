// Opening scans, scraps files and survey files: from a picked file, a picked folder, or a URL.

import { download, writeHandle, type FileSet } from './archive';
import { placeLocalScraps } from './local';
import { newScrapsDoc, pageIdFromFileName, parseScraps, type PageImage, type ScrapsDoc } from './model';
import { pageRecord, type PageRecord } from './surveyFile';
import { isSurveyText, parseSurveyDoc } from './surveyDoc';
import type { LoadedSurvey } from './surveyView';

export interface Loaded {
  doc: ScrapsDoc;
  /** File name of the scraps file, or a suggested one for a new file. */
  name: string;
  /** The scan, ready for an <image> element. Null when none was found. */
  image: { url: string; width: number; height: number; id: string } | null;
  warnings: string[];
  /** Where Save writes. Null means Save asks (or downloads). */
  target: SaveTarget | null;
  /** The shots and survey info as opened or last saved (surveyFile.ts). */
  record: PageRecord;
}

export type SaveTarget =
  | { kind: 'handle'; handle: FileSystemFileHandle }
  /** A file in an open folder or zip. `survey` is the survey file of the archive it is in. */
  | { kind: 'files'; files: FileSet; path: string; survey: string | null }
  /** A hosted copy's own storage (hosted.ts). */
  | { kind: 'hosted'; save: (text: string) => Promise<void> };

/** Join a relative path onto the folder of `fromFile` ("a/b/c.json" + "../x.jpg" -> "a/x.jpg"). Null if it leaves the root. */
export function resolveRelative(fromFile: string, rel: string): string | null {
  if (rel.startsWith('/')) return null;
  const parts = fromFile.split('/').slice(0, -1);
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

/** Null where the browser has no crypto.subtle: a page served over plain http, such as a dev server opened from a phone. */
export async function sha256Hex(data: ArrayBuffer): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function imageSize(blob: Blob): Promise<{ width: number; height: number }> {
  const bmp = await createImageBitmap(blob);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}

/** The image the scraps are drawn on: the first image-frame scrap's image, else the first page image. */
export function mainImage(doc: ScrapsDoc): PageImage | null {
  const images = doc.page?.images ?? [];
  const used = doc.scraps.find((s) => s.frame?.kind === 'image' && s.frame.image)?.frame.image;
  return images.find((i) => i.id === used) ?? images[0] ?? null;
}

async function checkImage(blob: Blob, expected: PageImage, warnings: string[]) {
  const size = await imageSize(blob);
  if (expected.width && expected.height && (expected.width !== size.width || expected.height !== size.height)) {
    warnings.push(`The scan is ${size.width}×${size.height} px but the file expects ${expected.width}×${expected.height}.`);
  }
  if (expected.sha256) {
    const sha = await sha256Hex(await blob.arrayBuffer());
    if (sha && sha !== expected.sha256) warnings.push('The scan does not match the sha256 in the file. It may have been replaced or edited.');
  }
  return { url: URL.createObjectURL(blob), ...size, id: expected.id };
}

/** What a picked file is, by its first bytes, so a wrong or missing ending does not matter. Throws for a file the editor can't open. */
export async function fileKind(file: File): Promise<'image' | 'zip' | 'json'> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  if (starts(0xff, 0xd8, 0xff) || starts(0x89, 0x50, 0x4e, 0x47)) return 'image';
  if (starts(0x50, 0x4b)) return 'zip';
  const text = new TextDecoder().decode(head); // drops a byte order mark
  if (text.trimStart().startsWith('{')) return 'json';
  if (text.startsWith('%PDF')) throw new Error(`${file.name} is a PDF. Convert its pages to JPEG or PNG first.`);
  throw new Error(`${file.name} is not a scan (JPEG or PNG), a sketch, a survey or a zip.`);
}

/** Start a new scraps file from a scan. */
export async function loadImageFile(file: File): Promise<Loaded> {
  const buf = await file.arrayBuffer();
  const size = await imageSize(file);
  const pageId = pageIdFromFileName(file.name);
  const sha256 = await sha256Hex(buf);
  const image: PageImage = { id: 'scan', path: file.name, ...(sha256 && { sha256 }), width: size.width, height: size.height };
  const doc = newScrapsDoc(pageId, image);
  return {
    doc,
    name: `${pageId}.scraps.json`,
    image: { url: URL.createObjectURL(file), ...size, id: 'scan' },
    warnings: [],
    target: null,
    record: pageRecord(doc),
  };
}

/**
 * Open a scraps file. `findImage` returns the scan for a path relative to the scraps file,
 * or null when it can't be reached (then `pickImage` asks the user).
 */
export async function loadScraps(
  text: string,
  name: string,
  findImage: (relPath: string) => Promise<Blob | null>,
  pickImage: (expected: PageImage) => Promise<Blob | null>,
): Promise<Loaded> {
  const doc = parseScraps(text);
  const warnings: string[] = [];
  const expected = mainImage(doc);
  let image: Loaded['image'] = null;
  if (expected) {
    let blob = await findImage(expected.path).catch(() => null);
    if (!blob) blob = await pickImage(expected);
    if (blob) image = await checkImage(blob, expected, warnings);
    else warnings.push(`The scan ${expected.path} was not found, so the scraps are drawn without it.`);
  }
  placeLocalScraps(doc);
  return { doc, name, image, warnings, target: null, record: pageRecord(doc) };
}

/** Open a scraps or survey file, whichever it is. See loadScraps. */
export async function loadFile(text: string, name: string, ...scan: [findImage: (relPath: string) => Promise<Blob | null>, pickImage: (expected: PageImage) => Promise<Blob | null>]): Promise<Loaded | LoadedSurvey> {
  if (isSurveyText(text)) return { kind: 'survey', doc: parseSurveyDoc(text), name, warnings: [], target: null };
  return loadScraps(text, name, ...scan);
}

/**
 * Open a scraps or survey file from a URL (used for ?file= and the built-in example). Image paths resolve against it.
 * `saved` is a saved copy to open in place of the file's own text.
 */
export async function loadFromUrl(url: string, pickImage: (expected: PageImage) => Promise<Blob | null>, saved: string | null = null): Promise<Loaded | LoadedSurvey> {
  let text = saved;
  if (text === null) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url} (${res.status}).`);
    text = await res.text();
  }
  const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() ?? 'scraps.json');
  return loadFile(
    text,
    name,
    async (rel) => {
      const r = await fetch(new URL(rel, new URL(url, location.href)));
      return r.ok ? r.blob() : null;
    },
    pickImage,
  );
}

// ---- Saving ----

/**
 * Write the file. Without a target, asks where to save (Chrome and Edge) or downloads it.
 * `extra` holds other files of the same archive to write with it.
 * Returns the target used, or null when the file was downloaded.
 */
export async function saveText(text: string, name: string, target: SaveTarget | null, extra?: Map<string, string>): Promise<SaveTarget | null> {
  if (target?.kind === 'hosted') {
    await target.save(text);
    return target;
  }
  if (target?.kind === 'handle') {
    await writeHandle(target.handle, text);
    return target;
  }
  if (target?.kind === 'files') {
    // null: it was downloaded as a new zip, not saved in place. The target still holds for the next save.
    return (await target.files.write(new Map([...(extra ?? []), [target.path, text]]))) === 'saved' ? target : null;
  }
  if ('showSaveFilePicker' in window) {
    const handle: FileSystemFileHandle = await (window as any).showSaveFilePicker({
      id: 'cavemap',
      suggestedName: name,
      types: [{ description: name.endsWith('.survey.json') ? 'Survey file' : 'Scraps file', accept: { 'application/json': ['.json'] } }],
    });
    await writeHandle(handle, text);
    return { kind: 'handle', handle };
  }
  download(text, name, 'application/json');
  return null;
}

/** Pick a file the editor can open, with a handle that Save can write back to (Chrome and Edge). */
export async function pickFile(): Promise<FileSystemFileHandle | null> {
  const types = [
    {
      description: 'Scans, sketches, surveys and archives',
      accept: { 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'application/json': ['.json'], 'application/zip': ['.zip'] },
    },
  ];
  try {
    const [handle] = await (window as any).showOpenFilePicker({ id: 'cavemap', types });
    return handle;
  } catch {
    return null;
  }
}
