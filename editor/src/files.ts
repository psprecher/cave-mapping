// Opening scans and scraps files: from a picked file, a picked folder, or a URL.

import { placeLocalScraps } from './local';
import { newScrapsDoc, pageIdFromFileName, parseScraps, type PageImage, type ScrapsDoc } from './model';

export interface Loaded {
  doc: ScrapsDoc;
  /** File name of the scraps file, or a suggested one for a new file. */
  name: string;
  /** The scan, ready for an <image> element. Null when none was found. */
  image: { url: string; width: number; height: number; id: string } | null;
  warnings: string[];
  /** Where Save writes. Null means Save asks (or downloads). */
  target: SaveTarget | null;
}

export type SaveTarget =
  | { kind: 'handle'; handle: FileSystemFileHandle }
  | { kind: 'folder'; root: FileSystemDirectoryHandle; path: string }
  /** A hosted copy's own storage (hosted.ts). */
  | { kind: 'hosted'; save: (text: string) => Promise<void> };

export const IMAGE_EXT = /\.(jpe?g|png)$/i;
export const SCRAPS_EXT = /\.scraps\.json$/i;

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

/** Start a new scraps file from a scan. */
export async function loadImageFile(file: File): Promise<Loaded> {
  const buf = await file.arrayBuffer();
  const size = await imageSize(file);
  const pageId = pageIdFromFileName(file.name);
  const sha256 = await sha256Hex(buf);
  const image: PageImage = { id: 'scan', path: file.name, ...(sha256 && { sha256 }), width: size.width, height: size.height };
  return {
    doc: newScrapsDoc(pageId, image),
    name: `${pageId}.scraps.json`,
    image: { url: URL.createObjectURL(file), ...size, id: 'scan' },
    warnings: [],
    target: null,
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
  return { doc, name, image, warnings, target: null };
}

/**
 * Open a scraps file from a URL (used for ?file= and the built-in example). Image paths resolve against it.
 * `saved` is a saved copy to open in place of the file's own text.
 */
export async function loadScrapsFromUrl(url: string, pickImage: (expected: PageImage) => Promise<Blob | null>, saved: string | null = null): Promise<Loaded> {
  let text = saved;
  if (text === null) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url} (${res.status}).`);
    text = await res.text();
  }
  const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() ?? 'scraps.json');
  return loadScraps(
    text,
    name,
    async (rel) => {
      const r = await fetch(new URL(rel, new URL(url, location.href)));
      return r.ok ? r.blob() : null;
    },
    pickImage,
  );
}

// ---- Folders (File System Access API, Chrome and Edge) ----

export interface FolderEntry {
  path: string;
  handle: FileSystemFileHandle;
}

export function canOpenFolders(): boolean {
  return 'showDirectoryPicker' in window;
}

/** Scraps files and scans in a folder, up to three levels down. */
export async function listFolder(dir: FileSystemDirectoryHandle, prefix = '', depth = 0): Promise<FolderEntry[]> {
  const out: FolderEntry[] = [];
  // entries() is not in TypeScript's DOM types yet.
  for await (const [name, handle] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (name.startsWith('.') || name === 'node_modules') continue;
    const path = prefix + name;
    if (handle.kind === 'file' && (SCRAPS_EXT.test(name) || IMAGE_EXT.test(name))) {
      out.push({ path, handle: handle as FileSystemFileHandle });
    } else if (handle.kind === 'directory' && depth < 3) {
      out.push(...(await listFolder(handle as FileSystemDirectoryHandle, path + '/', depth + 1)));
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Read a file at a path inside a picked folder, or null. */
export async function fileInFolder(root: FileSystemDirectoryHandle, path: string): Promise<File | null> {
  const parts = path.split('/');
  let dir = root;
  try {
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    const fh = await dir.getFileHandle(parts[parts.length - 1]);
    return await fh.getFile();
  } catch {
    return null;
  }
}

/** Where a new scraps file goes when its scan came from a folder: next to the scan, with a free name. */
export async function newFileInFolder(root: FileSystemDirectoryHandle, imagePath: string, pageId: string): Promise<string> {
  const dir = imagePath.includes('/') ? imagePath.slice(0, imagePath.lastIndexOf('/') + 1) : '';
  for (let n = 1; ; n++) {
    const path = `${dir}${pageId}${n > 1 ? `-${n}` : ''}.scraps.json`;
    if (!(await fileInFolder(root, path))) return path;
  }
}

// ---- Saving ----

async function writeHandle(handle: FileSystemFileHandle, text: string) {
  const h = handle as any;
  if (h.requestPermission && (await h.queryPermission({ mode: 'readwrite' })) !== 'granted') {
    if ((await h.requestPermission({ mode: 'readwrite' })) !== 'granted') throw new Error('No permission to write the file.');
  }
  const w = await handle.createWritable();
  await w.write(text);
  await w.close();
}

/**
 * Write the file. Without a target, asks where to save (Chrome and Edge) or downloads it.
 * Returns the target used, or null when the file was downloaded.
 */
export async function saveText(text: string, name: string, target: SaveTarget | null): Promise<SaveTarget | null> {
  if (target?.kind === 'hosted') {
    await target.save(text);
    return target;
  }
  if (target?.kind === 'handle') {
    await writeHandle(target.handle, text);
    return target;
  }
  if (target?.kind === 'folder') {
    const parts = target.path.split('/');
    let dir = target.root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    await writeHandle(await dir.getFileHandle(parts[parts.length - 1], { create: true }), text);
    return target;
  }
  if ('showSaveFilePicker' in window) {
    const handle: FileSystemFileHandle = await (window as any).showSaveFilePicker({
      id: 'cavemap',
      suggestedName: name,
      types: [{ description: 'Scraps file', accept: { 'application/json': ['.json'] } }],
    });
    await writeHandle(handle, text);
    return { kind: 'handle', handle };
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return null;
}

/** Pick a scraps file with a handle that Save can write back to (Chrome and Edge). */
export async function pickScrapsFile(): Promise<FileSystemFileHandle | null> {
  if (!('showOpenFilePicker' in window)) return null;
  try {
    const [handle] = await (window as any).showOpenFilePicker({
      id: 'cavemap',
      types: [{ description: 'Scraps file', accept: { 'application/json': ['.json'] } }],
    });
    return handle;
  } catch {
    return null;
  }
}
