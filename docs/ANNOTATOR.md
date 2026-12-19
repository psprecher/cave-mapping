# Annotator web app: plan

Status: second draft, with Peter's answers to the first round (2026-12-19). Nothing is built yet.

The annotator is the manual editor from stage 4.3 of the [architecture](ARCHITECTURE.md): a person opens a scanned sketch, traces it by hand over the scan, and saves the result as a [scraps file](DATA_FORMAT.md#scraps-file). Later the same app will review and correct what the automatic extraction tools find. This plan keeps the first version small. Everything not in the v1 list is marked TODO.

## Goals

- Open a sketch image and start a new scraps file for it, or open an existing `*.scraps.json` and keep editing it.
- Add and edit walls, a few floor features, cross sections and text labels, each in its own scrap.
- Save a file that passes `tools/cavemap/validate.py`, and keep everything the app doesn't understand exactly as it was.
- Run locally in a desktop browser with no server and no account.

Not goals for v1: automatic extraction, map composition, survey data, or a full Therion symbol palette.

## Recommended approach

| Choice | Recommendation | Why |
|---|---|---|
| Where | `editor/` in this repo, as the architecture already proposes | Shares the schema and examples with the Python tools. |
| Stack | TypeScript, Vite, plain DOM and SVG. No UI framework at first. | Small, and SVG gives crisp lines at any zoom, hit testing and easy styling per type. The scan is one `<image>` under the overlay. |
| Running it | `npm run dev` locally for v1. A hosted copy is TODO (see [Hosting options](#hosting-options)). | No backend is needed: all files stay on the computer. |
| Files | File System Access API to open and save in place. Chrome or Edge on Windows is the main browser. Other browsers get a plain upload and download fallback. | Lets Save write straight back to the `.scraps.json` and find the scan next to it. |
| Validation | Bundle the JSON Schema and check with Ajv on save, plus the id and reference checks from `validate.py`. | The same rules as the Python validator, shown before the file is written. |
| Undo | Snapshot of the whole document per edit | Files are small (a full page is about 150 KB), so this is simpler and safer than a command log. |

The earlier Wall tracer artifact (used for the Book 37 wall ground truth) proved the basic interactions: draw a polyline, drag, insert and delete points, split, join and reverse. The annotator reuses those ideas but writes the scraps format.

## Opening files

- **Open image** (JPEG or PNG): starts a new scraps file. The app fills `page.images` with the file name, width, height and `sha256`, and asks for a page id (suggested from the file name, such as `book37-page10`).
- **Open scraps file**: loads the JSON, then finds the image from `page.images[].path`, relative to the file. If the browser can't reach it (no folder access), it asks the user to pick the image and warns if the `sha256` doesn't match.
- **Open folder** (Chrome and Edge): lists the images and scraps files in it, so both are found together.
- Scraps with `frame.kind: local` (no scan behind them) are shown read only in v1.
- PDF scans are converted to JPEG before opening (one image per page spread). Opening PDFs directly is TODO.

## Layout

```
+---------------------------------------------------------------------------+
| Open  Save  Undo Redo | Scrap: [plan-2 v] [+ scrap] | Zoom - + Fit | Scan 70%|
+------+-------------------------------------------------------+------------+
| Tools|                                                       | Scraps     |
| Sel  |                                                       |  plan-1    |
| Pencl|              scan with SVG overlay                    |  plan-2  * |
| Wall |                                                       |  xs-1      |
| Ledge|          (pan: space-drag or middle mouse,            |------------|
| Pit  |           zoom: wheel)                                | Selected   |
| Block|                                                       |  type      |
| Point|                                                       |  subtype   |
| Cut  |                                                       |  closed    |
| Text |                                                       |  meta      |
| Stn  |                                                       |  [Confirm] |
+------+-------------------------------------------------------+------------+
| x 2310 y 140 px | 3 problems (click to show)                              |
+---------------------------------------------------------------------------+
```

- Every item belongs to the active scrap. Other scraps are drawn faded and can be hidden.
- Each type has a fixed colour and line style (presumed walls dashed, ticks drawn on the left of the line direction for `floor-step`), so the direction of tick lines is visible while drawing.
- The status bar shows the cursor position in scan pixels and any validation problems.

## v1 features

### Scraps

- Create, rename (id and title), delete and switch scraps.
- `projection`: `plan` or `cross-section`. (TODO: `elevation`, `extended`.)
- `frame` is always the opened scan.
- `bbox` is computed on save from the scrap's lines, points and stations, with a manual override.

### Walls and feature lines

Lines are polylines, drawn by clicking points and finished with Enter or a double click. A closed line is finished by clicking the first point.

| Tool | Writes | Notes |
|---|---|---|
| Wall | `wall` | Subtype picker: none or `presumed` (dashed). |
| Column | `wall`, `closed: true` | Empty closed outline. |
| Breakdown block | `rock-border`, `closed: true` | Closed outline with a floor symbol inside. |
| Ledge | `floor-step` | Ticks on the left of the drawing direction. |
| Pit | `floor-step`, `closed: true` | A pit is a closed ledge loop with the ticks pointing in. On the page (y down) that means drawing it counter-clockwise. The app reverses the loop when needed so the ticks end up inside. |
| Pencil | `cm:pencil` | General annotation line with no cave meaning, for notes, leaders or anything that doesn't fit another type. |

Editing: drag a point, Alt-click a segment to insert a point, Delete to remove a point or line, split at a point, join two line ends, reverse direction, toggle closed, change type.

### Floor and other point features

Click to place. v1 types: `sand`, `mud`, `bedrock`, `blocks` (breakdown) and `continuation` (lead or "?"). Each is drawn as a small symbol at `at`.

### Text annotations

The Text tool places a `label` point with its `text`, edited in the side panel. Labels are shown as the text itself so they can be lined up with the writing on the scan.

### Cross sections

1. In a plan scrap, the Cut tool takes two clicks across the passage (`from`, then `to`) and a third click on the side the section looks towards, which sets `look` to `left` or `right`. The tick tip can optionally be placed too.
2. The app then creates a new `cross-section` scrap and links it through `cut.section`, or lets the user pick an existing one.
3. The user draws the section outline in that scrap with the Wall or Column tool.

Cuts are drawn as an arrowed line with the cross section's number, and clicking one jumps to its scrap.

### Stations

Needed later to fit scraps to the survey. Click the station mark for `at`, then the number for `label_at`, and type `label_text` and the full `name`.

### Provenance

- New items get `meta.origin: manual` and `meta.tool: editor/<version>`.
- Editing an item made by a tool (`origin: auto`) changes it to `manual`, so a re-run of that tool keeps the correction.
- A **Confirm** button sets `review: confirmed`.
- Deleting an `auto` item sets `review: rejected` and hides it, rather than removing it, as the format asks. Manual items are removed.

### Keeping what the app doesn't know

Points, lines and areas of types the app doesn't support, `x-` keys, `survey`, `calibration` and page metadata are kept exactly as loaded. Unknown types are drawn in grey and can be selected and moved but not retyped. Ids are never reused: new ids follow the existing pattern (`plan-2-w5`) and count past the highest one in the file.

## Drawing styles

Symbols are drawn loosely the way [TopoDroid](https://github.com/marcocorvi/topodroid) draws them (its `symbols_speleo` and `symbols_extra` sets and `SymbolLineLibrary.java`). TopoDroid stamps a small pattern along a line every 15 units, with ticks on the left (negative y in the stamp, which is left of the direction of travel on a y-down screen). That is the same rule our format uses, so lines look the same in both.

TopoDroid is GPL-3 and this repo is Apache-2.0, so the annotator draws its own simple symbols from these conventions rather than copying TopoDroid's symbol files. TopoDroid also draws on a black background, so its colours are darkened here to show over a pencil scan. All styles sit in one table (`editor/src/styles.ts`) so they are easy to change.

| Type | TopoDroid | Annotator |
|---|---|---|
| `wall` | Red `#ff0000`, solid, width 2 | Same |
| `wall` presumed | Red, dashed 15 on, 5 off, width 1 | Same |
| `wall` closed (column) | Wall drawn as a loop | Same, with a faint red fill so columns stand out |
| `rock-border` (breakdown block) | Light orange `#ffcc66`, straight segments, closed | Darker orange `#d98c00` |
| `floor-step` (ledge, pit) | Green `#33cc66`, a tick every 15 units, 8 long, on the left | Green `#1f9d4d`, same tick spacing and length |
| `cm:pencil` | No equivalent. Closest is TopoDroid's white `user` line | Thin blue `#3366ff` |
| Cut (`cuts[]`) | Grey `#cccccc` section line, dashed 5 on, 10 off | Darker grey, same dash, an arrow on the `look` side and the cross section's id |
| `mud` | Three short parallel slashes | Same idea, orange-brown |
| `sand` | Three tiny triangles | Three dots, as on our sketches |
| `blocks` | Small angular block outline | Same idea |
| `continuation` | Red question-mark glyph | Red `?` |
| `bedrock` | No TopoDroid symbol | `+`, as on our sketches |
| `label` | Text (white) | Dark text with a white halo |
| Station | Station dot and name | Black dot at `at`, name at `label_at` |

Line widths and symbol sizes are fixed on screen (SVG `vector-effect: non-scaling-stroke`), so they don't grow or shrink when zooming. Unsupported types are drawn as thin grey lines or grey dots.

## Hosting options

TODO for a later step. v1 runs with `npm run dev`. The options, all static, since the app needs no server:

| Option | Good | Less good |
|---|---|---|
| GitHub Pages from this repo, built by a GitHub Action on merge to `main` | Free, always matches `main`, one link | The repo (or the Pages site) has to be public |
| Claude artifact | Private, quick to share inside Claude | Single HTML file, so the build must be inlined, and the File System Access API may be blocked inside the artifact frame |
| Netlify or Cloudflare Pages | Free, preview link per PR, can be private with access control | One more account |
| Desktop wrapper (Tauri or Electron) | Full file access, works offline | Much more to build and maintain |

Recommendation for later: GitHub Pages if the repo can be public, otherwise Cloudflare Pages.

## TODO (after v1)

- Areas (`water`, `sump`, `sand`, `clay`, `blocks`) and their `border` lines.
- More line types: `ceiling-step`, `slope`, `water-flow`, `survey`, underlying and overlying walls.
- More point types (formations, `air-draught`, `height`, `water-flow` with direction, `remark`), with `orientation_deg` and `size`.
- Scale bar and north arrow tool, filling `page.calibration`.
- Page metadata form (title, cave, date, team).
- Survey block: shot entry from the notes page.
- `elevation` and `extended` profiles, and editing `local` frame scraps.
- PDF input (pdf.js), choosing the page and the resolution. Until then, PDFs are converted to JPEG first.
- Several images per page spread.
- Load the output of the automatic tools (cross sections, plan sections) and review it item by item.
- Snapping and tracing help: snap to pencil strokes, auto-trace between clicks.
- Preview of the filled passage, rebuilt from the walls.
- Hosting (see [Hosting options](#hosting-options)).
- Therion `.th2` and TopoDroid export (planned as separate converters).
- Touch and tablet use.

## Build order

1. **Viewer**: open an image or a scraps file, pan and zoom, draw every item in the file by type, toggle scraps. Check: the Book 37 excerpt shows up over the scan.
2. **Walls and saving**: wall, column and breakdown block tools, point editing, undo and redo, save with validation. Check: opening and saving the excerpt without edits gives the same JSON, and the saved file passes `validate.py`.
3. **Features and text**: ledge, pit, pencil, point features, labels, side panel, provenance rules.
4. **Cross sections**: cut tool, linked cross-section scraps, jumping between them.
5. **Stations**.

Tests: Vitest for the document model (id allocation, provenance rules, round trip) and a Playwright smoke test that draws a wall and saves.

## Decisions so far

Peter, 2026-12-19:

1. Stations are in v1.
2. Chrome or Edge on Windows is the main browser.
3. PDFs are converted to JPEG first. Direct PDF input is TODO.
4. v1 point types to start with: sand, mud, bedrock, blocks, continuation.
5. Editing a tool's item makes it `manual`.
6. v1 runs locally. Hosting options are listed above and left as TODO.
7. No separate pit type: a pit is a closed `floor-step` loop.
8. Add `cm:pencil`, a general annotation line.
9. Draw features loosely like TopoDroid.

## Open questions

1. TopoDroid's colours are made for a black background. Are the darker versions in [Drawing styles](#drawing-styles) fine over the scan?
2. Should `cm:pencil` lines be exported to Therion (as `u:pencil`), or dropped on export?
