// An open survey file: its line plots on the canvas, and its survey-level fields in the panel.

import type { SaveTarget } from './files';
import { linePlots, metresPer, type LinePlots } from './linePlot';
import type { Meta, Pt } from './model';
import { esc } from './render';
import { History } from './store';
import { fieldText, formatTeam, parseDate, type Person, type Shot } from './survey';
import { allSurveys, readTeam, setField, touchSurvey, type SurveyFileDoc } from './surveyDoc';
import type { SurveyEntry } from './surveyFile';
import { layoutPlots, plotPosition, renderPlots, type Layout, type PlotSelection, type PlotView } from './surveyPlot';

export interface LoadedSurvey {
  kind: 'survey';
  doc: SurveyFileDoc;
  name: string;
  warnings: string[];
  target: SaveTarget | null;
}

interface Host {
  /** Something changed: redraw and refresh the panels. */
  refresh(): void;
  fit(): void;
  warn(msg: string): void;
  /** Size of the drawing area, in px. */
  screen(): { width: number; height: number };
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);

export class SurveyView {
  private file: LoadedSurvey | null = null;
  private history: History<SurveyFileDoc> | null = null;
  /** Which of the file's surveys is shown. */
  private index = 0;
  private view: PlotView = 'both';
  private splays = true;
  private names = true;
  private selected: PlotSelection = null;
  private cache: { key: string; plots: LinePlots; layout: Layout } | null = null;

  constructor(private host: Host) {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#plotViews button')) {
      b.onclick = () => {
        this.view = b.dataset.view as PlotView;
        this.host.refresh();
        this.host.fit();
      };
    }
    input('plotSplays').onchange = (e) => {
      this.splays = (e.target as HTMLInputElement).checked;
      this.host.refresh();
    };
    input('plotNames').onchange = (e) => {
      this.names = (e.target as HTMLInputElement).checked;
      this.host.refresh();
    };
    $<HTMLSelectElement>('svPick').onchange = (e) => {
      this.index = Number((e.target as HTMLSelectElement).value);
      this.selected = null;
      this.host.refresh();
      this.host.fit();
    };
    this.bindFields();
  }

  // ---- The file ----

  get loaded(): LoadedSurvey | null {
    return this.file;
  }

  get store(): History<SurveyFileDoc> | null {
    return this.history;
  }

  open(file: LoadedSurvey) {
    this.file = file;
    this.history = new History(file.doc);
    this.history.onChange(() => this.host.refresh());
    this.index = 0;
    this.selected = null;
    this.cache = null;
  }

  close() {
    this.file = this.history = this.cache = null;
  }

  private get survey(): SurveyEntry {
    const all = allSurveys(this.history!.doc);
    return (all[this.index] ?? all[0]).survey;
  }

  // ---- Drawing ----

  private drawn(): { plots: LinePlots; layout: Layout } {
    // Only these change the plot, so typing a title doesn't work it out again.
    const { shots, units, declination } = this.survey;
    const key = JSON.stringify([this.view, units, declination, shots]);
    if (this.cache?.key !== key) {
      const plots = linePlots(this.survey);
      this.cache = { key, plots, layout: layoutPlots(plots, this.view, this.host.screen()) };
    }
    return this.cache;
  }

  /** The size of it all, to fit into view: laid out again for the drawing area as it is now. */
  size(): { width: number; height: number } {
    const { plots } = this.drawn();
    return (this.cache!.layout = layoutPlots(plots, this.view, this.host.screen()));
  }

  private declination(): number | null {
    return (this.survey.declination as { value?: number | null } | undefined)?.value ?? null;
  }

  render(scale: number): string {
    return renderPlots(this.drawn().layout, {
      scale,
      unit: this.survey.units.length as 'm' | 'ft',
      splays: this.splays,
      names: this.names,
      north: this.declination() === null ? 'Mag N' : 'N',
      selected: this.selected,
    });
  }

  cursorText(p: Pt): string {
    const pos = plotPosition(this.drawn().layout, p);
    if (!pos) return '–';
    const { length: unit } = this.survey.units;
    const [x, y] = pos.at.map((v) => (v / metresPer(unit)).toFixed(1).replace(/^-(0\.0)$/, '$1'));
    return pos.sheet.key === 'plan' ? `E ${x}  N ${y} ${unit}` : `along ${x}  up ${y} ${unit}`;
  }

  /** What a drawn item stands for: `el` is an .item in the plot, or null for the empty sheet. */
  private itemOf(el: SVGElement | null): PlotSelection {
    if (el?.dataset.shot !== undefined) return { kind: 'shot', id: el.dataset.shot };
    if (el?.dataset.station !== undefined) return { kind: 'station', name: el.dataset.station };
    return null;
  }

  select(el: SVGElement | null) {
    this.selected = this.itemOf(el);
    this.host.refresh();
  }

  /** The data behind an item under the pointer. */
  itemData(el: SVGElement): string | null {
    const item = this.itemOf(el);
    if (!item) return null;
    if (item.kind === 'shot') return 'survey shot\n' + JSON.stringify(this.survey.shots.find((s) => s.id === item.id), null, 1);
    const st = ((this.survey.stations as { name: string }[] | undefined) ?? []).find((s) => s.name === item.name);
    return 'station\n' + JSON.stringify(st ?? { name: item.name }, null, 1);
  }

  // ---- Panels ----

  refresh() {
    const open = !!this.file;
    document.body.classList.toggle('survey-mode', open);
    for (const id of ['plotSection', 'svSection']) $(id).hidden = !open;
    $('plotItemSection').hidden = !open || !this.selected;
    if (!open) return;
    this.renderPlotPanel();
    this.renderFields();
    this.renderSelected();
  }

  private renderPlotPanel() {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#plotViews button')) {
      b.setAttribute('aria-pressed', String(b.dataset.view === this.view));
    }
    const all = allSurveys(this.history!.doc);
    $('svPickRow').hidden = all.length < 2;
    $('svPick').innerHTML = all.map(({ name }, i) => `<option value="${i}"${i === this.index ? ' selected' : ''}>${esc(name)}</option>`).join('');
    const { stats, problems } = this.drawn().plots;
    const unit = this.survey.units.length;
    const dist = (m: number, digits = 1) => `${(m / metresPer(unit)).toFixed(digits)} ${unit}`;
    const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
    const rows = [
      ['Length', dist(stats.length)],
      ['Vertical range', dist(stats.height)],
      ['Shots', `${count(stats.legs, 'leg')}, ${count(stats.splays, 'splay')}`],
      ['Stations', String(stats.stations)],
    ];
    if (stats.loops) rows.push(['Loops', `${stats.loops}, worst misses by ${dist(stats.worst!.error, 2)} (${stats.worst!.shot.from}–${stats.worst!.shot.to})`]);
    $('plotStats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
    $('plotProblems').hidden = !problems.length;
    $('plotProblems').textContent = problems.join('\n');
  }

  /** Fill in the fields, but not one being typed in unless `all`. */
  private renderFields(all = false) {
    const sv = this.survey;
    const set = (id: string, v: string) => {
      const el = $<HTMLInputElement>(id);
      if (all || document.activeElement !== el) el.value = v;
    };
    set('svTitle', (sv.title as string) ?? '');
    set('svId', sv.id);
    set('svDate', (sv.date as string) ?? '');
    set('svTeam', formatTeam(sv.team as Person[] | undefined));
    set('svNotes', (sv.notes as string) ?? '');
    set('svLength', sv.units.length);
    set('svAzimuth', sv.units.azimuth);
    set('svInclination', sv.units.inclination);
    const declination = this.declination();
    set('svDeclination', declination === null ? '' : String(declination));
    // In a folder or zip, the id is also the name of the file and what its sketches refer to.
    const id = input('svId');
    id.readOnly = this.file!.target?.kind === 'files';
    id.title = id.readOnly
      ? "Can't be changed here: the survey's folder, file and sketches are named by it."
      : 'Therion survey name: first station set (not a tie-in) + passage name, such as CI124_knee_print. Letters, digits and _ only.';
    const src = this.history!.doc.source;
    const from = src ? [`Imported from ${src.kind}${src.version ? ` ${src.version}` : ''}`, src.file, src.exported && `exported ${src.exported}`].filter(Boolean).join(', ') : '';
    const m = (sv.meta as Meta | undefined) ?? {};
    $('svMeta').textContent = [from, [m.origin, m.review, m.tool].filter(Boolean).join(' · '), m.note].filter(Boolean).join('\n');
  }

  private bindFields() {
    const text = (id: string, set: (value: string) => string | void) => {
      input(id).onchange = () => {
        const problem = set(input(id).value.trim());
        if (problem) this.host.warn(problem);
        // Show what was understood, or the old value again.
        if (this.file) this.renderFields(true);
      };
    };
    const change = (key: string, value: unknown) =>
      this.history?.change(() => {
        const sv = this.survey;
        setField(sv, key, value);
        touchSurvey(sv);
      });
    text('svTitle', (v) => void change('title', v || undefined));
    text('svNotes', (v) => void change('notes', v || undefined));
    text('svTeam', (v) => void change('team', readTeam(v, this.survey.team as Person[] | undefined)));
    text('svDate', (v) => {
      const date = parseDate(v);
      if (date === null) return 'Type the date as written, such as 5/29/95 (month first) or 1995-05-29.';
      change('date', date || undefined);
    });
    text('svId', (v) => {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(v)) return 'A survey id is letters, digits and _ only, starting with a letter, such as CI124_knee_print.';
      change('id', v);
      return 'Sketches refer to a survey by its id (survey_ref), so change it there too.';
    });
    text('svDeclination', (v) => {
      const n = v === '' ? null : Number(v.replace(',', '.').replace(/[−–]/g, '-').replace(/°$/, ''));
      if (n !== null && !(Math.abs(n) <= 180)) return 'Type the declination in degrees, east positive, such as -4.5. Leave it empty when it is not known.';
      const { auto: _, ...old } = (this.survey.declination as Record<string, unknown> | undefined) ?? {};
      change('declination', { ...old, value: n });
    });
    for (const [id, key] of [['svLength', 'length'], ['svAzimuth', 'azimuth'], ['svInclination', 'inclination']] as const) {
      $<HTMLSelectElement>(id).onchange = (e) => change('units', { ...this.survey.units, [key]: (e.target as HTMLSelectElement).value });
    }
  }

  private renderSelected() {
    const sel = this.selected;
    if (!sel) return;
    const sv = this.survey;
    const { units } = sv;
    const angle = (unit: string) => (unit === 'grad' ? 'g' : '°');
    const readings = (s: Shot) =>
      [
        s.length !== undefined && `${fieldText(s, 'length')} ${units.length}`,
        s.azimuth !== undefined && `${s.azimuth}${angle(units.azimuth)}`,
        s.inclination !== undefined && `${fieldText(s, 'inclination')}${angle(units.inclination)}`,
      ].filter(Boolean).join('  ');
    if (sel.kind === 'shot') {
      const s = sv.shots.find((x) => x.id === sel.id);
      $('plotItemHeading').textContent = 'Selected shot';
      $('plotItem').textContent = s
        ? [`${s.from} → ${s.to ?? '(splay)'}`, readings(s), s.extend && `Profile: ${s.extend}`, s.flags?.length && s.flags.join(', '), s.comment].filter(Boolean).join('\n')
        : '';
      return;
    }
    const st = ((sv.stations as { name: string; comment?: string; flags?: string[] }[] | undefined) ?? []).find((x) => x.name === sel.name);
    const legs = sv.shots.filter((s) => s.to && (s.from === sel.name || s.to === sel.name));
    const splays = sv.shots.filter((s) => !s.to && s.from === sel.name).length;
    $('plotItemHeading').textContent = 'Selected station';
    $('plotItem').textContent = [
      sel.name,
      st?.flags?.join(', '),
      st?.comment,
      ...legs.map((s) => `${s.from} → ${s.to}  ${readings(s)}`),
      splays && `${splays} splay${splays === 1 ? '' : 's'}`,
    ].filter(Boolean).join('\n');
  }
}
