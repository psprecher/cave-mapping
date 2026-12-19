// Annotator viewer (build step 1 of docs/ANNOTATOR.md): open a scan or scraps file, pan, zoom, and draw every item.

import './app.css';
import {
  canOpenFolders,
  fileInFolder,
  IMAGE_EXT,
  listFolder,
  loadImageFile,
  loadScraps,
  loadScrapsFromUrl,
  resolveRelative,
  type Loaded,
} from './files';
import type { PageImage, Scrap } from './model';
import { drawableScraps, esc, renderDoc, scrapBox } from './render';
import { Viewport } from './viewport';

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

const svg = $<SVGSVGElement>('canvas');
const viewG = $<SVGGElement>('view');
const scanEl = $<SVGImageElement>('scan');
const overlay = $<SVGGElement>('overlay');

interface State {
  loaded: Loaded | null;
  visible: Set<string>;
  active: string | undefined;
  showBoxes: boolean;
}
const state: State = { loaded: null, visible: new Set(), active: undefined, showBoxes: true };

const viewport = new Viewport(svg, viewG, () => contentSize(), onViewChange);

// ---- Drawing ----

function contentSize(): { width: number; height: number } | null {
  const l = state.loaded;
  if (!l) return null;
  if (l.image) return { width: l.image.width, height: l.image.height };
  // No scan: fit around the drawing instead.
  let w = 0, h = 0;
  for (const s of drawableScraps(l.doc)) {
    const b = scrapBox(s);
    if (b) { w = Math.max(w, b[2] + 50); h = Math.max(h, b[3] + 50); }
  }
  return w && h ? { width: w, height: h } : null;
}

let lastScale = -1;
function onViewChange(scaleChanged: boolean) {
  $('zoomLevel').textContent = `${Math.round(viewport.scale * 100)}%`;
  if (scaleChanged || lastScale !== viewport.scale) redraw();
}

function redraw() {
  const l = state.loaded;
  lastScale = viewport.scale;
  if (!l) { overlay.innerHTML = ''; return; }
  const s = viewport.scale;
  if (l.image) {
    scanEl.setAttribute('width', String(l.image.width * s));
    scanEl.setAttribute('height', String(l.image.height * s));
  }
  overlay.innerHTML = renderDoc(l.doc, { scale: s, visible: state.visible, active: state.active, showBoxes: state.showBoxes });
}

// ---- Loading ----

function show(loaded: Loaded) {
  const old = state.loaded?.image?.url;
  if (old && old !== loaded.image?.url) URL.revokeObjectURL(old);
  state.loaded = loaded;
  state.visible = new Set(loaded.doc.scraps.map((s) => s.id));
  state.active = undefined;
  if (loaded.image) {
    scanEl.setAttribute('href', loaded.image.url);
    scanEl.style.display = '';
  } else {
    scanEl.removeAttribute('href');
    scanEl.style.display = 'none';
  }
  $('docName').textContent = loaded.name;
  $('empty').hidden = true;
  $('warnings').textContent = loaded.warnings.join(' ');
  document.title = `${loaded.name} – Cave sketch annotator`;
  renderScrapList();
  viewport.fit();
  redraw();
}

function fail(err: unknown) {
  console.error(err);
  hideBanner();
  $('warnings').textContent = err instanceof Error ? err.message : String(err);
}

/** Ask for the scan with a banner button: a file picker can only open from a click. */
function pickImage(expected: PageImage): Promise<Blob | null> {
  return new Promise((resolve) => {
    const banner = $('banner');
    banner.innerHTML =
      `<span>The scan <b>${esc(expected.path)}</b> could not be opened from here. Pick it to draw the scraps over it.</span>` +
      `<button id="bannerPick">Pick scan…</button><button id="bannerSkip">Continue without it</button>`;
    banner.hidden = false;
    const input = $<HTMLInputElement>('pickInput');
    input.value = '';
    input.onchange = () => { hideBanner(); resolve(input.files?.[0] ?? null); };
    $('bannerPick').onclick = () => input.click();
    $('bannerSkip').onclick = () => { hideBanner(); resolve(null); };
  });
}

function hideBanner() {
  $('banner').hidden = true;
  $('banner').innerHTML = '';
}

$('openImage').onclick = () => $<HTMLInputElement>('imageInput').click();
$<HTMLInputElement>('imageInput').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) loadImageFile(file).then(show, fail);
};

$('openScraps').onclick = () => $<HTMLInputElement>('scrapsInput').click();
$<HTMLInputElement>('scrapsInput').onchange = async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  // A single picked file gives no access to its folder, so the scan is always picked by hand.
  loadScraps(await file.text(), file.name, async () => null, pickImage).then(show, fail);
};

let folder: FileSystemDirectoryHandle | null = null;
if (!canOpenFolders()) {
  const b = $<HTMLButtonElement>('openFolder');
  b.disabled = true;
  b.title = 'Opening folders needs Chrome or Edge.';
}
$('openFolder').onclick = async () => {
  try {
    folder = await (window as any).showDirectoryPicker({ id: 'cavemap', mode: 'read' });
  } catch {
    return; // cancelled
  }
  const entries = await listFolder(folder!);
  const list = $('folderList');
  list.innerHTML = '';
  for (const entry of entries) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="grow" title="${esc(entry.path)}">${esc(entry.path)}</span><span class="sub">${IMAGE_EXT.test(entry.path) ? 'scan' : 'scraps'}</span>`;
    li.onclick = () => openFromFolder(entry.path).catch(fail);
    list.appendChild(li);
  }
  if (!entries.length) list.innerHTML = '<li class="hint">No scans or .scraps.json files here.</li>';
  $('folderSection').hidden = false;
};

async function openFromFolder(path: string) {
  if (!folder) return;
  const file = await fileInFolder(folder, path);
  if (!file) throw new Error(`Could not read ${path}.`);
  if (IMAGE_EXT.test(path)) return show(await loadImageFile(file));
  const root = folder;
  show(
    await loadScraps(
      await file.text(),
      file.name,
      async (rel) => {
        const p = resolveRelative(path, rel);
        return p ? fileInFolder(root, p) : null;
      },
      pickImage,
    ),
  );
}

// ---- Scrap list ----

function counts(s: Scrap): string {
  const n = (a?: unknown[]) => a?.length ?? 0;
  const bits = [
    [n(s.lines), 'lines'],
    [n(s.points), 'points'],
    [n(s.stations), 'stations'],
    [n(s.cuts), 'cuts'],
    [n(s.areas), 'areas'],
  ].filter(([c]) => c) as [number, string][];
  return bits.map(([c, w]) => `${c} ${w}`).join(', ') || 'empty';
}

function renderScrapList() {
  const list = $('scrapList');
  list.innerHTML = '';
  const scraps = state.loaded?.doc.scraps ?? [];
  $('noScraps').hidden = scraps.length > 0;
  for (const s of scraps) {
    const li = document.createElement('li');
    const local = s.frame?.kind === 'local';
    li.className = s.id === state.active ? 'active' : '';
    li.title = `${s.projection}${local ? ', local frame (not drawn yet)' : ''}\n${counts(s)}`;
    li.innerHTML =
      `<input type="checkbox" ${state.visible.has(s.id) ? 'checked' : ''} ${local ? 'disabled' : ''}/>` +
      `<span class="grow">${esc(s.id)}${s.title ? ` <span class="sub">${esc(s.title)}</span>` : ''}</span>` +
      `<span class="sub">${s.projection === 'cross-section' ? 'xs' : esc(s.projection)}</span>`;
    const box = li.querySelector('input')!;
    box.onclick = (e) => {
      e.stopPropagation();
      if (box.checked) state.visible.add(s.id);
      else state.visible.delete(s.id);
      redraw();
    };
    li.onclick = () => {
      state.active = state.active === s.id ? undefined : s.id;
      state.visible.add(s.id);
      renderScrapList();
      redraw();
      if (state.active) zoomToScrap(s);
    };
    list.appendChild(li);
  }
}

function zoomToScrap(s: Scrap) {
  const b = scrapBox(s);
  if (b) viewport.fitRect(b, 60);
}

$('showAll').onclick = () => {
  state.visible = new Set(state.loaded?.doc.scraps.map((s) => s.id) ?? []);
  renderScrapList();
  redraw();
};
$('activeNone').onclick = () => {
  state.active = undefined;
  renderScrapList();
  redraw();
};

// ---- Cut links: click a cut to jump to its cross section ----

overlay.addEventListener('click', (e) => {
  const cut = (e.target as Element).closest('.cut') as SVGGElement | null;
  const target = cut?.dataset.section;
  const scrap = target && state.loaded?.doc.scraps.find((s) => s.id === target);
  if (!scrap) return;
  state.active = scrap.id;
  state.visible.add(scrap.id);
  renderScrapList();
  redraw();
  zoomToScrap(scrap);
});

// ---- Hover info and cursor position ----

function findItem(id: string): { scrap: Scrap; kind: string; item: unknown } | null {
  for (const scrap of state.loaded?.doc.scraps ?? []) {
    for (const kind of ['lines', 'points', 'stations', 'cuts', 'areas'] as const) {
      const item = (scrap[kind] as { id: string }[] | undefined)?.find((i) => i.id === id);
      if (item) return { scrap, kind, item };
    }
  }
  return null;
}

overlay.addEventListener('pointerover', (e) => {
  const el = (e.target as Element).closest('.item') as SVGElement | null;
  const id = el?.dataset.id;
  const found = id ? findItem(id) : null;
  if (!found) return;
  const item = { ...(found.item as Record<string, unknown>) };
  if (Array.isArray(item.points) && item.points.length > 4) item.points = `${item.points.length} points`;
  $('itemInfo').textContent = `scrap: ${found.scrap.id}\n` + JSON.stringify(item, null, 1);
});

svg.addEventListener('pointermove', (e) => {
  const [x, y] = viewport.toImage(e.clientX, e.clientY);
  $('coords').textContent = state.loaded ? `x ${Math.round(x)}  y ${Math.round(y)} px` : '–';
});

// ---- Toolbar ----

$('zoomIn').onclick = () => viewport.zoomBy(1.25);
$('zoomOut').onclick = () => viewport.zoomBy(0.8);
$('zoomFit').onclick = () => viewport.fit();
$<HTMLInputElement>('scanOpacity').oninput = (e) => {
  scanEl.style.opacity = String(Number((e.target as HTMLInputElement).value) / 100);
};
scanEl.style.opacity = '0.7';
$<HTMLInputElement>('showBoxes').onchange = (e) => {
  state.showBoxes = (e.target as HTMLInputElement).checked;
  redraw();
};

window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.key === '+' || e.key === '=') viewport.zoomBy(1.25);
  else if (e.key === '-') viewport.zoomBy(0.8);
  else if (e.key === '0') viewport.fit();
});

// ---- Example and ?file= ----

const exampleUrl = import.meta.env.DEV ? `/@fs${__REPO_ROOT__}/schema/examples/book37-page10-excerpt.scraps.json` : null;
if (exampleUrl) {
  const b = $('openExample');
  b.hidden = false;
  b.onclick = () => loadScrapsFromUrl(exampleUrl, pickImage).then(show, fail);
}
const fileParam = new URLSearchParams(location.search).get('file');
if (fileParam) loadScrapsFromUrl(fileParam, pickImage).then(show, fail);
else if (new URLSearchParams(location.search).has('example') && exampleUrl) loadScrapsFromUrl(exampleUrl, pickImage).then(show, fail);
