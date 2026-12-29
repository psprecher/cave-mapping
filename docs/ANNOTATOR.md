# Annotator web app: plan

Status: plan agreed with Peter (2026-12-19). Build steps 1 (viewer), 2 (walls and saving), 4 (cross sections) and 5 (stations) are in [editor/](../editor/README.md).

The annotator is the manual editor from stage 4.3 of the [architecture](ARCHITECTURE.md): a person opens a scanned sketch, traces it by hand over the scan, and saves the result as a [scraps file](DATA_FORMAT.md#scraps-file). Later the same app will review and correct what the automatic extraction tools find. This plan keeps the first version small. Everything not in the v1 list is marked TODO.

## Goals

- Open a sketch image and start a new scraps file for it, or open an existing `*.scraps.json` and keep editing it.
- Add and edit walls, a few floor features, cross sections and text labels, each in its own scrap.
- Save a file that passes `tools/cavemap/validate.py`, and keep everything the app doesn't understand exactly as it was.
- Run locally in a desktop browser with no server and no account.

Not goals for v1: automatic extraction, map composition, survey data beyond the shots written on the page, or a full Therion symbol palette.

## Recommended approach

| Choice | Recommendation | Why |
|---|---|---|
| Where | `editor/` in this repo, as the architecture already proposes | Shares the schema and examples with the Python tools. |
| Stack | TypeScript, Vite, plain DOM and SVG. No UI framework at first. | Small, and SVG gives crisp lines at any zoom, hit testing and easy styling per type. The scan is one `<image>` under the overlay. |
| Running it | `npm run dev` locally for v1. Hosted on GitHub Pages since 2026-12 (see [Hosting options](#hosting-options)). | No backend is needed: all files stay on the computer. |
| Files | File System Access API to open and save in place. Chrome or Edge on Windows is the main browser. Other browsers get a plain upload and download fallback. | Lets Save write straight back to the `.scraps.json` and find the scan next to it. |
| Validation | Bundle the JSON Schema and check with Ajv on save, plus the id and reference checks from `validate.py`. | The same rules as the Python validator, shown before the file is written. |
| Undo | Snapshot of the whole document per edit | Files are small (a full page is about 150 KB), so this is simpler and safer than a command log. |

The earlier Wall tracer artifact (used for the Book 37 wall ground truth) proved the basic interactions: draw a polyline, drag, insert and delete points, split, join and reverse. The annotator reuses those ideas but writes the scraps format.

## Opening files

Two buttons (Peter, 2026-12-26): **Open file** tells what a file is from its content, and **Open folder** is separate because a browser's file dialog can't pick a folder. Dropping a file or folder on the page does the same.

- A scan (JPEG or PNG) starts a new scraps file. The app fills `page.images` with the file name, width, height and `sha256`, and asks for a page id (suggested from the file name, such as `book37-page10`).
- A scraps file: loads the JSON, then finds the image from `page.images[].path`, relative to the file. If the browser can't reach it (no folder access), it asks the user to open the folder or pick the image, and warns if the `sha256` doesn't match.
- A survey file opens as a line plot, and a zip as an archive.
- A folder (Chrome and Edge) lists the images and scraps files in it, so both are found together.
- Scraps with `frame.kind: local` (no scan behind them) are drawn on sheets of their own, below the scan if there is one, and saved in their own units.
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
- `projection`: `plan`, `extended` (extended profile) or `cross-section`. An extended profile has `up_deg`, and a plan can have its own `north_deg` (without one, the page's north applies). Both are set with the Up tool or typed in the scrap panel. (`elevation`, a projected profile, can be picked but nothing else supports it yet.)
- `frame` is always the opened scan.
- `bbox` is updated on save for edited scraps, to cover their lines, stations and symbols (not labels or cuts). An existing box is only grown, never shrunk, because a fitted box can be tighter than the items. (TODO: draw or reset a box by hand.)

### Walls and feature lines

Lines are polylines, drawn by clicking points and finished with Enter or a double click. A closed line is finished by clicking the first point.

| Tool | Writes | Notes |
|---|---|---|
| Wall | `wall` | Subtype picker: none or `presumed` (dashed). |
| Column | `wall`, `closed: true` | Drawn with the Wall tool and closed (click the first point, or Shift+Enter). No separate tool (Peter, 2026-12-19). |
| Breakdown wall | `wall`, subtype `blocks` | A wall made of blocks. The passage is on the left of the drawing direction. |
| Breakdown block | `rock-border`, `closed: true` | Closed outline with a floor symbol inside. |
| Ledge | `floor-step` | Ticks on the left of the drawing direction. |
| Pit | `floor-step`, `closed: true` | A pit is a closed ledge loop with the ticks pointing in. On the page (y down) that means drawing it counter-clockwise. The app reverses the loop when needed so the ticks end up inside. |
| Slope | `slope` | The top edge, with lines running downhill on the left of the drawing direction. |
| Block edge | `rock-edge` | An edge inside a breakdown block. |
| Flowstone | `flowstone` | Scalloped edge, bulging to the left of the drawing direction. |
| Arrow | `arrow` | Head on the last point. |
| Pencil | `cm:pencil` | General annotation line with no cave meaning, for notes, leaders or anything that doesn't fit another type. |

Peter picked this list from Therion's line types on 2026-12-26, and added the breakdown wall on 2026-12-28. It is `LINE_KINDS` in `editor/src/store.ts`; Therion's other line types show as a thin grey line, unless listed under [Drawing styles](#drawing-styles).

Editing: drag a point or a whole line, Alt-click a segment to insert a point, Delete to remove a point or line, split at a point, reverse direction, toggle closed, change type.

Joining (Peter, 2026-12-19): hold Shift while drawing or while dragging a line end to snap to the nearest join point within 12 screen px. Join points are the ends of open lines in the scrap and, for closing, the line's own start (or other end). A ring marks the point and the line to be joined is highlighted; the join happens on the click or on release. Ends of a different type only snap, so the lines meet but stay separate.

### Floor and other point features

Click to place. Done 2026-12-26. Peter picked 15 of Therion's point types to have tools: `bedrock`, `sand`, `clay` (for mud too: Peter, 2026-12-27), `pebbles`, `debris`, `blocks`, `continuation`, `dig`, `water-flow`, `air-draught`, `gradient`, `stalactite`, `stalagmite`, `pillar` and `flowstone`. The tool bar is grouped by type. Therion's other types have symbols too, for imported sketches, but no tools. Both lists are in `editor/src/points.ts`; how to use them is in [editor/README.md](../editor/README.md#points).

### Text annotations

The Text tool (T) places a `label` point with its `text`: click the middle of the writing and type it in a box there. `at` is the middle of the text. The side panel edits the text (multi-line), `orientation_deg` and `size`. Labels are shown as the text itself, centred on `at`, so they can be lined up with the writing on the scan. Done 2026-12-19.

### Scale bar and north arrow

Done 2026-12-20, at Peter's request. They fill `page.calibration` for the open scan.

- **Scale (M):** click both ends of the scale bar, then type its length (`5 m`, `10 ft`). This records `scale_bar` and works out `px_per_m`. The panel can change the length later.
- Both are almost always drawn along the page grid, so the second point snaps to the nearest grid direction. The grid angle is measured from the scan around the first point (`editor/src/grid.ts`, same method as `tools/calibration/grid_angle.py`). Alt places the point freely (Peter, 2026-12-20).
- **North (N):** click the tail, then the head of the north arrow. This records `north_arrow` and `north_deg` (clockwise from page up). The panel can also take a typed angle, or "No north arrow" (`north_deg: null`). This is the page's north; a plan scrap can have its own, set with the Up tool (U).

### Cross sections

1. In a plan scrap, the Cut tool takes two clicks across the passage (`from`, then `to`) and a third click on the side the section looks towards, which sets `look` to `left` or `right`. The tick tip can optionally be placed too.
2. The app then creates a new `cross-section` scrap and links it through `cut.section`, or lets the user pick an existing one.
3. The user draws the section outline in that scrap with the Wall tool.

Cuts are drawn as an arrowed line with the cross section's number. Clicking one selects it, and a double-click jumps to its scrap. The tick tip is not placed in the editor; moving or flipping a cut drops a traced one.

### Stations

Needed later to fit scraps to the survey. Click the station mark for `at` and type `label_text`; the full `name` is filled in from it. `label_at` is optional and set afterwards by dragging the label handle onto the number.

### Survey shots

Shots written in the survey notes on the page go in the file's `survey` block. The Shot tool (D) boxes one row: click two opposite corners around the stations, readings and notes, and the shot opens in the panel for typing. Tab moves through From, To, Distance, Azimuth, Inclination and Notes; Enter finishes, ready to box the next row.

- The next shot is guessed from the last one: after CI127 to CI128 comes CI128 to CI129, and the cursor starts at Distance. Overwrite the stations when the row says otherwise.
- A bare station number takes the letters of the other station or the shot before (`125` after `CI124` is `CI125`).
- Numbers are typed as written: `+23`, `6,62` (decimal comma), `≈3` or `~3` (approximate, sets the `approximate` flag), `-` or nothing for none.
- The panel lists every shot and marks ones with readings still missing. Click a row to go to its box. Select a box to drag its corners.
- Units (m or ft, degrees or grads) are set once for the page.

**Page number**: the Page panel holds the notebook's page number as written, and a box to tick when it is the second page's (only the right page of the spread is numbered). By convention the first page's number is used when both are numbered.

**Survey info** (title, date, team, notes) has its own panel, one per file. Dates are typed as written (`5/29/95` is month first) and stored ISO. The team is one person per line, `B. Luke: sketch` or `SK: B. Luke` as written, with role abbreviations (SK, Inst, Ch, Bk) written out. **Box on page** then two clicks records where it is written.

Shots are not tied to a scrap; their box is on the scan (`source.image`). They are kept with `meta.origin: page`.

### Provenance

- New items get `meta.origin: manual` and `meta.tool: editor/<version>`.
- Editing an item made by a tool (`origin: auto`) changes it to `manual`, so a re-run of that tool keeps the correction.
- A **Confirm** button sets `review: confirmed`.
- Uncertain items (confidence under 0.5 or a note starting "Uncertain", not yet confirmed) are drawn in orange: a station gets a dashed orange triangle in a dashed ring with a "?", a line or cut an orange band under it, an area one around it, a point a dashed orange ring. The panel shows the note in orange. The footer's **⚠ n uncertain** button steps through them; Confirm clears the flag.
- Deleting an `auto` item sets `review: rejected` and hides it, rather than removing it, as the format asks. Manual items are removed.

### Keeping what the app doesn't know

Points, lines and areas of types the app doesn't support, `x-` keys, `survey` and page metadata are kept exactly as loaded. Unknown types are drawn in grey and can be selected and moved but not retyped. Ids are never reused: new ids follow the existing pattern (`plan-2-w5`) and count past the highest one in the file.

## Drawing styles

**Colours** are our own palette, chosen to stand out over grey pencil on white or cream paper. Walls are red, as Peter asked. Every other type gets a distinct hue, avoiding red and green pairs so the palette works for red-green colour blindness. All styles sit in one table (`editor/src/styles.ts`) so they are easy to change.

**Symbols** are our own simple drawings. They follow the conventions of the [SACS symbol list](https://sacs.caves.org/resources/symbols-full.pdf) and of Derek Bristol's [Cave Sketch Symbol Sheet](https://static1.squarespace.com/static/5d2f9f3650b8c90001ec831c/t/5e03d7ed3c0d2457768679e4/1577310190577/Cave+Sketch+Symbol+Sheet.pdf) (from [derekbristol.com/survey-efficiency](https://www.derekbristol.com/survey-efficiency)), so they look like what was drawn on the page. Line patterns loosely follow [TopoDroid](https://github.com/marcocorvi/topodroid) (its `symbols_speleo` and `symbols_extra` sets): it stamps ticks along a line every 15 units, on the left of the direction of travel, which is the same rule our format uses. TopoDroid is GPL-3 and this repo is Apache-2.0, so nothing is copied from its symbol files.

| Type | Colour | Drawn as |
|---|---|---|
| `wall` | Red `#d7261e`, width 2 | Solid line |
| `wall` presumed | Red `#d7261e`, width 1.5 | Dashed, 15 on, 5 off (as TopoDroid) |
| `wall` blocks (breakdown wall) | Red `#d7261e`, width 2 | Pieces about 22 px long with gaps between them, their ends turned 7 px to the right, away from the passage (as Therion draws it) |
| `wall` closed (column) | Red `#d7261e` | Solid loop with a faint red fill |
| `rock-border` (breakdown block) | Orange `#e67e00` | Closed outline of straight segments |
| `floor-step` (ledge, pit) | Violet `#8e3fbf` | Line with a tick every 15 px on the left, 8 px long (as TopoDroid) |
| `ceiling-step` (ceiling ledge, dome) | Violet `#8e3fbf` | Dashed with the same ticks: one 11 px dash per tick, with the 4 px gaps halfway between ticks, as ceiling ledges are drawn on the sketches. The ticks point to the lower ceiling, so out of a dome |
| `slope` | Violet `#8e3fbf`, width 1.25 | Lines on the left every 6 px, 14 and 7 px long in turn, with no line along the top |
| `rock-edge` | Orange `#e67e00`, width 1 | Thin solid line |
| `flowstone` | Brown `#5d4037` | Arcs about 10 px wide, bulging left |
| `arrow` | Slate `#37474f` | Solid line with a filled head at the end |
| `cm:pencil` | Blue `#1f6fd1`, width 1 | Thin solid line |
| Cut (`cuts[]`) | Teal `#00897b` | Dashed, 5 on, 10 off (as TopoDroid), arrow on the `look` side and the cross section's id |
| `clay` (clay and mud) | Brown `#8d5a2b` | Three level dashes, one above two, like the dashes of a `clay` area. An older sketch's `mud` points look the same |
| `sand` | Ochre `#c79a00` | A small cluster of dots |
| `bedrock` | Slate `#37474f` | A level line with a short tick up on the left and one down on the right, as Therion draws it |
| `blocks` | Orange `#e67e00` | Two or three small angular rock outlines, as on the symbol sheet |
| `continuation` | Magenta `#d81b60` | `?` |
| Other points | By group: water blue, leads magenta, dripstone and deposits brown, equipment slate, finds olive | Our own symbols, after the usual map conventions (as in Therion's UIS set) |
| `label` | Navy `#1a237e` | The text, with a white halo |
| Station | Black, navy name | Small triangle at `at` (as on the symbol sheet), name at `label_at` |
| Unsupported types | Grey `#9e9e9e` | Thin line or dot |
| Selection | Yellow `#ffd600` glow | Under the selected item, with its points as handles |

The symbol sheet agrees with these shapes: ledges and pits have ticks on the low side, with a pit drawn as a closed loop with ticks pointing in, mud is dashes, sediment is dots, a lead is `?`, and breakdown is angular outlines. Survey stations are small triangles, as on the sheet (Peter, 2026-12-19), although our sketches use dots.

Line widths and symbol sizes are in screen pixels (SVG `vector-effect: non-scaling-stroke`), so they stay the same size when zooming.

## Hosting options

Chosen (2026-12): GitHub Pages, at <https://psprecher.github.io/cave-mapping/>. The options were these, all static, since the app needs no server:

| Option | Good | Less good |
|---|---|---|
| GitHub Pages from this repo, built by a GitHub Action on merge to `main` | Free, always matches `main`, one link | The repo (or the Pages site) has to be public |
| Claude artifact | Private, quick to share inside Claude | Single HTML file, so the build must be inlined, and the File System Access API may be blocked inside the artifact frame |
| Netlify or Cloudflare Pages | Free, preview link per PR, can be private with access control | One more account |
| Desktop wrapper (Tauri or Electron) | Full file access, works offline | Much more to build and maintain |

## TODO (after v1)

- Areas bounded by walls and other lines already drawn. (Areas with an outline of their own are done.)
- More line types: `water-flow`, `survey`, underlying and overlying walls.
- Page metadata form (title, cave, date, team).
- Survey shots: backsights, LRUD, choosing the field order to match the page, and reading the rows automatically.
- `elevation` (projected) profiles.
- PDF input (pdf.js), choosing the page and the resolution. Until then, PDFs are converted to JPEG first.
- Several images per page spread.
- Load the output of the automatic tools (cross sections, plan sections) and review it item by item.
- Snapping and tracing help: snap to pencil strokes, auto-trace between clicks.
- Preview of the filled passage, rebuilt from the walls.
- Therion `.th2` and TopoDroid export (planned as separate converters).
- Touch and tablet use.

## Build order

1. **Viewer** (done, 2026-12-19): open an image or a scraps file, pan and zoom, draw every item in the file by type, toggle scraps. Check: the Book 37 excerpt shows up over the scan.
2. **Walls and saving** (done, 2026-12-19): wall (closed for a column), breakdown block ledge (closed for a pit) and ceiling step (closed for a dome) tools, closed ones with ticks turned inward (since 2026-12-27, outward for domes), point editing, undo and redo, save with validation. Check: opening and saving the excerpt without edits gives the same JSON, and the saved file passes `validate.py`.
3. **Features and text**: ledge, pit, pencil, point features, labels, side panel, provenance rules.
4. **Cross sections** (done, 2026-12-19): cut tool, linked cross-section scraps, jumping between them. A new cut and its section share a number (`cut-9`, `xs-9`), and the app goes straight on to the outline with the Wall tool. Clicking a cut selects it (ends, look, linked section); a double-click jumps to the section.
5. **Stations** (done, 2026-12-19): click the mark and type the label. The label position is optional and set afterwards: select the station and drag its dashed label handle onto the written number, or press Place label and click it (Peter, 2026-12-19). The next number is suggested, and a bare number takes the letters of the last station (`132` after `CI131` is `CI132`). `label_at` is the middle of the label.

Tests: Vitest for the document model (id allocation, provenance rules, round trip) and a Playwright smoke test that draws a wall and saves.

## Decisions so far

Peter, 2026-12-19:

1. Stations are in v1.
2. Chrome or Edge on Windows is the main browser.
3. PDFs are converted to JPEG first. Direct PDF input is TODO.
4. v1 point types to start with: sand, mud, bedrock, blocks, continuation.
5. Editing a tool's item makes it `manual`.
6. v1 runs locally. Hosting came later, on GitHub Pages (see [Hosting options](#hosting-options)).
7. No separate pit type: a pit is a closed `floor-step` loop.
8. Add `cm:pencil`, a general annotation line.
9. Symbols are our own, drawn loosely like TopoDroid and Derek Bristol's symbol sheet. Colours are our own palette for viewing over a scan, with red walls.
10. `cm:pencil` lines are exported to Therion as `u:pencil`.
