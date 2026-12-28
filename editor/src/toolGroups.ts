// The tool bar: one button per group of tools. A group's button shows the tool last used in it. Pressing it
// picks that tool and opens the group, to pick another one.

import { AREA_TOOLS, AREA_TYPES, areaTool } from './areas';
import { POINT_TOOLS, POINT_TYPES, pointTool } from './points';
import { toolIcon } from './toolIcons';

const GAP = 6;

export class ToolBar {
  private groups: { button: HTMLButtonElement; flyout: HTMLElement; tools: string[]; shown: string }[] = [];

  constructor(private nav: HTMLElement, private pick: (tool: string) => void, private current: () => string) {
    // Tools that stand alone, such as Text.
    for (const b of nav.querySelectorAll<HTMLButtonElement>(':scope > button[data-tool]')) {
      b.innerHTML = this.face(b.dataset.tool!, b.dataset.key, b.textContent!);
      b.onclick = () => this.choose(b.dataset.tool!);
    }
    for (const el of nav.querySelectorAll<HTMLElement>('.tool-group')) this.build(el);
    // A press anywhere else closes the open group. On the drawing it also draws: the tool is picked already.
    window.addEventListener('pointerdown', (e) => {
      if (!(e.target as Element).closest?.('.tool-group')) this.close();
    }, true);
    window.addEventListener('resize', () => this.close());
    nav.addEventListener('scroll', () => this.close());
  }

  /** Mark the tool in use, and show it on its group's button. */
  update(tool: string) {
    for (const b of this.nav.querySelectorAll<HTMLButtonElement>('[data-tool]')) b.classList.toggle('on', b.dataset.tool === tool);
    for (const g of this.groups) {
      const on = g.tools.includes(tool);
      g.button.classList.toggle('on', on);
      if (on) this.show(g, tool);
    }
  }

  /** Close the open group. Returns false if none was open. */
  close(): boolean {
    const open = this.groups.find((g) => !g.flyout.hidden);
    if (!open) return false;
    open.flyout.hidden = true;
    open.button.setAttribute('aria-expanded', 'false');
    return true;
  }

  private build(el: HTMLElement) {
    const name = el.dataset.name!;
    const flyout = document.createElement('div');
    flyout.className = 'flyout';
    flyout.hidden = true;
    flyout.setAttribute('role', 'group');
    flyout.setAttribute('aria-label', el.title);
    flyout.append(...el.querySelectorAll('button'));
    const add = (tool: string, type: string, label: string) => {
      const b = document.createElement('button');
      b.dataset.tool = tool;
      b.setAttribute('aria-label', label);
      b.title = `${label} (Therion: ${type})`;
      flyout.append(b);
    };
    for (const type of POINT_TOOLS[el.dataset.points ?? ''] ?? []) add(pointTool(type), type, POINT_TYPES[type].label);
    if ('areas' in el.dataset) for (const type of AREA_TOOLS) add(areaTool(type), type, AREA_TYPES[type].label);
    const tools: string[] = [];
    for (const b of flyout.querySelectorAll<HTMLButtonElement>('button')) {
      const tool = b.dataset.tool!;
      tools.push(tool);
      b.innerHTML = this.face(tool, b.dataset.key, b.getAttribute('aria-label')!);
      b.onclick = () => this.choose(tool);
    }
    flyout.style.setProperty('--columns', String(Math.min(tools.length, 4)));
    const button = document.createElement('button');
    button.className = 'group-button';
    button.setAttribute('aria-expanded', 'false');
    button.title = el.title;
    el.removeAttribute('title'); // it would show over every tool in the group
    el.append(button, flyout);
    const group = { button, flyout, tools, shown: '' };
    this.groups.push(group);
    this.show(group, tools[0]);
    button.setAttribute('aria-label', name);
    button.onclick = () => {
      if (!flyout.hidden) return void this.close();
      this.close();
      if (!tools.includes(this.current())) this.pick(group.shown);
      flyout.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      this.place(button, flyout);
    };
  }

  private choose(tool: string) {
    this.close();
    this.pick(tool);
  }

  private show(g: { button: HTMLButtonElement; shown: string }, tool: string) {
    if (g.shown === tool) return;
    g.shown = tool;
    g.button.innerHTML = this.face(tool, '', g.button.parentElement!.dataset.name!);
  }

  private face(tool: string, key: string | undefined, name: string): string {
    return `${toolIcon(tool)}<span class="name">${name}</span>${key ? `<span class="key">${key}</span>` : ''}`;
  }

  /** Beside the button, or above it where the tool bar runs along the bottom (phones). Kept on screen. */
  private place(button: HTMLElement, flyout: HTMLElement) {
    const b = button.getBoundingClientRect();
    const bar = this.nav.getBoundingClientRect();
    const below = bar.width > bar.height;
    flyout.style.maxHeight = `${below ? bar.top - 2 * GAP : window.innerHeight - 2 * GAP}px`;
    const { offsetWidth: w, offsetHeight: h } = flyout;
    const x = below ? b.left : bar.right + GAP;
    const y = below ? bar.top - GAP - h : b.top;
    flyout.style.left = `${Math.max(GAP, Math.min(x, window.innerWidth - w - GAP))}px`;
    flyout.style.top = `${Math.max(GAP, Math.min(y, window.innerHeight - h - GAP))}px`;
  }
}
