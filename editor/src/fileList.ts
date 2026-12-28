// The list of open files in the panel: surveys, with their scraps and scans in folders that open and close.

import { groupFiles, labelOf } from './archive';
import { esc } from './render';

export interface FileListOptions {
  /** The file that is open now. */
  active: string | null;
  /** Show paths, for a plain folder where the same name can be in several places. */
  paths: boolean;
  /** Whether folders start open. */
  expanded: boolean;
  /** Show only surveys, sketches and scans whose name has this in it. */
  filter?: string;
  onOpen(path: string): void;
}

export class FileList {
  /** Folders the person or the open file has opened or closed. */
  private open = new Map<string, boolean>();
  private active: string | null = null;

  constructor(private el: HTMLElement) {}

  /** Forget which folders were open, for another set of files. */
  reset() {
    this.open.clear();
    this.active = null;
  }

  render(files: string[], o: FileListOptions) {
    const moved = o.active !== this.active;
    this.active = o.active;
    this.el.innerHTML = '';
    const find = o.filter?.trim().toLowerCase() ?? '';
    const has = (p: string) => labelOf(p).toLowerCase().includes(find);
    for (const all of groupFiles(files)) {
      // A survey that matches shows all of its files, others only the files that match, under their survey.
      const whole = !find || all.surveys.some(has);
      const group = whole ? all : { ...all, scraps: all.scraps.filter(has), scans: all.scans.filter(has) };
      if (!whole && !group.scraps.length && !group.scans.length) continue;
      this.el.append(...group.surveys.map((p) => this.file(p, 'survey', o)));
      for (const [key, title, paths] of [['scraps', 'Scraps', group.scraps], ['scans', 'Scans', group.scans]] as const) {
        if (!paths.length) continue;
        const id = `${group.dir}|${key}`;
        // Opening a file shows where it is, but a folder closed after that stays closed.
        if (moved && o.active && (paths as string[]).includes(o.active)) this.open.set(id, true);
        const li = document.createElement('li');
        li.className = 'folder';
        li.innerHTML = `<details><summary>${title} <span class="sub">${paths.length}</span></summary><ul class="list"></ul></details>`;
        const details = li.querySelector('details')!;
        details.open = !whole || (this.open.get(id) ?? o.expanded);
        details.querySelector('summary')!.onclick = () => this.open.set(id, !details.open);
        details.querySelector('ul')!.append(...paths.map((p) => this.file(p, '', o)));
        this.el.append(li);
      }
    }
    if (!this.el.children.length) this.el.innerHTML = `<li class="hint">${find ? 'Nothing has that in its name.' : 'No scans, .scraps.json or .survey.json files here.'}</li>`;
  }

  private file(path: string, note: string, o: FileListOptions): HTMLElement {
    const li = document.createElement('li');
    li.className = path === o.active ? 'file active' : 'file';
    li.innerHTML = `<span class="grow" title="${esc(path)}">${esc(o.paths ? path : labelOf(path))}</span>${note && `<span class="sub">${note}</span>`}`;
    li.onclick = () => o.onOpen(path);
    return li;
  }
}
