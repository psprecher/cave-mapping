// Survey and cave archives (docs/ARCHIVE_FORMAT.md): one set of files, whether they are in a folder or a zip.

import { unzipSync, zipSync, type Zippable } from 'fflate';

export const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
export const IMAGE_EXT = /\.(jpe?g|png)$/i;
export const SCRAPS_EXT = /\.scraps\.json$/i;
export const SURVEY_EXT = /\.survey\.json$/i;
export const ZIP_EXT = /\.zip$/i;
const MAIN_EXT = /\.(survey|cave)\.json$/i;
export const wanted = (name: string) => SCRAPS_EXT.test(name) || IMAGE_EXT.test(name) || MAIN_EXT.test(name);
export const hidden = (name: string) => name.startsWith('.') || name === 'node_modules' || name === '__MACOSX';

/** The files the editor has open: a picked folder, a zip, or a GitHub repository (github.ts). Paths use / and are relative to its root. */
export interface FileSet {
  name: string;
  /** Scans, scraps files, and survey and cave files, sorted. */
  paths: string[];
  /** Kept online, so that reading and saving take a moment. */
  remote?: boolean;
  read(path: string): Promise<File | null>;
  /** Write text files. Resolves to 'downloaded' when the result is a new copy for the person to keep. */
  write(files: Map<string, string>): Promise<'saved' | 'downloaded'>;
}

const byName = (a: string, b: string) => a.localeCompare(b);

/** Ask for permission to write if needed. A dropped file or folder starts out as read only. */
async function allowWrite(handle: FileSystemHandle) {
  const h = handle as any;
  if (h.requestPermission && (await h.queryPermission({ mode: 'readwrite' })) !== 'granted') {
    if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('No permission to write the file.');
  }
}

/** Ask for permission if needed, then write a file. */
export async function writeHandle(handle: FileSystemFileHandle, data: string | Uint8Array) {
  await allowWrite(handle);
  const w = await handle.createWritable();
  await w.write(data as string);
  await w.close();
}

export function download(data: string | Uint8Array, name: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as string], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

// ---- Folder (File System Access API, Chrome and Edge) ----

/** Scans, scraps and survey files in a folder, up to three levels down: enough for a cave's surveys. */
async function listFolder(dir: FileSystemDirectoryHandle, prefix = '', depth = 0): Promise<string[]> {
  const out: string[] = [];
  // entries() is not in TypeScript's DOM types yet.
  for await (const [name, handle] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (hidden(name)) continue;
    if (handle.kind === 'file' && wanted(name)) out.push(prefix + name);
    else if (handle.kind === 'directory' && depth < 3) {
      out.push(...(await listFolder(handle as FileSystemDirectoryHandle, `${prefix}${name}/`, depth + 1)));
    }
  }
  return out;
}

export async function openFolder(root: FileSystemDirectoryHandle): Promise<FileSet> {
  const paths = (await listFolder(root)).sort(byName);
  const parent = async (path: string, create: boolean) => {
    const parts = path.split('/');
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create });
    return { dir, name: parts[parts.length - 1] };
  };
  return {
    name: root.name,
    paths,
    async read(path) {
      try {
        const { dir, name } = await parent(path, false);
        return await (await dir.getFileHandle(name)).getFile();
      } catch {
        return null;
      }
    },
    async write(files) {
      await allowWrite(root);
      for (const [path, text] of files) {
        const { dir, name } = await parent(path, true);
        await writeHandle(await dir.getFileHandle(name, { create: true }), text);
        if (!paths.includes(path)) paths.push(path);
      }
      paths.sort(byName);
      return 'saved';
    },
  };
}

// ---- Zip ----

/**
 * Open a zip. Everything in it is kept in memory, and saving writes the whole zip again with the other files
 * as they were: in place with a handle, else as a download. `confirmReplace` is asked when the zip on disk
 * changed after it was opened.
 */
export async function openZip(file: File, handle: FileSystemFileHandle | null, confirmReplace: () => Promise<boolean>): Promise<FileSet> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error(`${file.name} could not be read as a zip file.`);
  }
  // Some zip programs on Windows write backslashes.
  let content = new Map(Object.entries(entries).map(([path, data]) => [path.replace(/\\/g, '/'), data]));
  let modified = file.lastModified;
  const list = () =>
    [...content.keys()].filter((p) => !p.endsWith('/') && wanted(p.split('/').pop()!) && !p.split('/').some(hidden)).sort(byName);
  const set: FileSet = {
    name: file.name,
    paths: list(),
    async read(path) {
      const data = content.get(path);
      if (!data) return null;
      const name = path.split('/').pop()!;
      return new File([data as BlobPart], name, { type: IMAGE_TYPES[name.split('.').pop()!.toLowerCase()] ?? '' });
    },
    async write(files) {
      if (handle && (await handle.getFile()).lastModified !== modified && !(await confirmReplace())) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      const next = new Map(content);
      for (const [path, text] of files) next.set(path, new TextEncoder().encode(text));
      const zippable: Zippable = {};
      // Scans are compressed already.
      for (const [path, data] of next) zippable[path] = [data, { level: IMAGE_EXT.test(path) || ZIP_EXT.test(path) ? 0 : 6 }];
      const zip = zipSync(zippable);
      if (handle) {
        await writeHandle(handle, zip);
        modified = (await handle.getFile()).lastModified;
      } else download(zip, file.name, 'application/zip');
      content = next;
      set.paths = list();
      return handle ? 'saved' : 'downloaded';
    },
  };
  return set;
}

// ---- The archive layout ----

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

/** What the files are: one survey archive, one cave archive, or just files. `prefix` is the archive's own folder. */
export function archiveOf(paths: string[]): { kind: 'survey' | 'cave'; id: string; prefix: string } | null {
  // The main file is at the top of a folder, or in the one folder of a zip.
  const tops = new Set(paths.map((p) => (p.includes('/') ? p.slice(0, p.indexOf('/') + 1) : '')));
  for (const prefix of ['', ...(tops.size === 1 ? tops : [])]) {
    const main = paths.filter((p) => dirOf(p) === prefix && MAIN_EXT.test(p));
    if (main.length !== 1) continue;
    const [, id, kind] = /([^/]+)\.(survey|cave)\.json$/i.exec(main[0])!;
    return { kind: kind.toLowerCase() as 'survey' | 'cave', id, prefix };
  }
  return null;
}

/** The files of one survey archive as listed in the panel: its survey file, sketches and scans. */
export interface FileGroup {
  /** The archive's folder in the set, or '' at the top. */
  dir: string;
  surveys: string[];
  scraps: string[];
  scans: string[];
}

/** The survey archives in a folder that holds several separate surveys and is not a cave: each a folder named after its survey file. */
export function separateSurveys(paths: string[]): string[] {
  if (archiveOf(paths)) return [];
  return paths.filter((p) => /(?:^|\/)([^/]+)\/\1\.survey\.json$/i.test(p));
}

/** Group files for the panel: by survey in a cave archive or among separate surveys, else all together. */
export function groupFiles(paths: string[]): FileGroup[] {
  const cave = archiveOf(paths)?.kind === 'cave';
  const dirs = (cave ? paths.filter((p) => SURVEY_EXT.test(p)) : separateSurveys(paths)).map(dirOf);
  const groups = new Map<string, FileGroup>(dirs.map((dir) => [dir, { dir, surveys: [], scraps: [], scans: [] }]));
  for (const path of paths) {
    const kind = SURVEY_EXT.test(path) ? 'surveys' : SCRAPS_EXT.test(path) ? 'scraps' : IMAGE_EXT.test(path) ? 'scans' : null;
    if (!kind) continue;
    const dir = dirs.find((d) => path.startsWith(d)) ?? '';
    if (!groups.has(dir)) groups.set(dir, { dir, surveys: [], scraps: [], scans: [] });
    groups.get(dir)![kind].push(path);
  }
  return [...groups.values()];
}

/** A file's name in the panel, without the ending its place in the list already tells. */
export function labelOf(path: string): string {
  return path.split('/').pop()!.replace(SURVEY_EXT, '').replace(SCRAPS_EXT, '');
}

/** The survey file of the survey archive that a scan or scraps file is in: beside its scraps/ or pages/ folder. */
export function surveyFileFor(paths: string[], path: string): string | null {
  const m = /^(.*\/)?(?:scraps|pages)\/[^/]+$/.exec(path);
  if (!m) return null;
  const found = paths.filter((p) => dirOf(p) === (m[1] ?? '') && SURVEY_EXT.test(p));
  return found.length === 1 ? found[0] : null;
}

/** Where a new scraps file for a scan goes, with a free name: scraps/ in a survey archive, else next to the scan. */
export async function newScrapsPath(files: FileSet, imagePath: string, pageId: string): Promise<{ path: string; image: string }> {
  const survey = surveyFileFor(files.paths, imagePath);
  const dir = survey ? `${dirOf(survey)}scraps/` : dirOf(imagePath);
  const name = imagePath.split('/').pop()!;
  const image = !survey ? name : imagePath.startsWith(dir) ? name : `../pages/${name}`;
  for (let n = 1; ; n++) {
    const path = `${dir}${pageId}${n > 1 ? `-${n}` : ''}.scraps.json`;
    if (!(await files.read(path))) return { path, image };
  }
}
