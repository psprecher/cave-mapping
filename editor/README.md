# Cave sketch annotator

A web app for tracing scanned cave sketches by hand and saving them as [scraps files](../docs/DATA_FORMAT.md). The plan is in [docs/ANNOTATOR.md](../docs/ANNOTATOR.md).

Status: build steps 1, 2, 4 and 5, and text labels from step 3, plus the scale bar and north arrow. It opens a scan or a scraps file, draws every item, and lets you draw and edit walls (closed ones for columns), breakdown blocks, ledges, ceiling steps, cross-section cuts, survey stations, text labels, the scale bar and the north arrow, slopes, flowstone, pencil lines, arrows, point symbols and areas, and save.

## Use it online

<https://psprecher.github.io/cave-mapping/> is the version on `main`. Files are read and saved on your own device, as in a local copy, unless you open a [GitHub repository](#surveys-on-github). **Example** opens the [Book 37 sample survey](../samples/surveys/CI124_knee_print/).

[A GitHub Action](../.github/workflows/editor.yml) tests and publishes it on every merge that changes the editor. In a fork, first set **Settings > Pages > Source** to **GitHub Actions**.

## Run it

Needs [Node.js](https://nodejs.org/) 22.12 or later. Chrome or Edge is recommended (needed to open folders and to save in place).

```
cd editor
npm install
npm run dev
```

Then open http://localhost:5173/.

- **Open file**, or drop a file on the page. The editor looks at the file to see what it is:
  - A JPEG or PNG scan starts a new, empty scraps file for it.
  - A `.scraps.json` opens as a sketch. The browser can't see the folder of a single picked file, so it asks you to open that folder (Chrome and Edge) or pick the scan.
  - A `.survey.json` opens as a line plot (see [Survey files](#survey-files)).
  - A zip opens as a [survey or cave archive](../docs/ARCHIVE_FORMAT.md), in any browser.
- **Open folder** (Chrome and Edge), or drop a folder on the page. It can be an archive, or any folder with scans and scraps files. Its files are listed (three levels down) and the scans are found by themselves. Scraps and scans are listed in folders to expand. An archive opens on its survey file.
- **Example**: the Book 37 excerpt from `schema/examples/` (online: the whole sample survey). `?example` in the address loads it at start, and `?file=<url>` loads any scraps file or zip by URL.

Scraps with no scan behind them, such as [TopoDroid imports](../tools/topodroid/), are each drawn on a white sheet with a grid in metres, one below the other. They are edited like any other scrap and saved in metres again. `examples/local-demo.scraps.json` is a small one.

Drag to pan, scroll or pinch to zoom, `0` to fit. Click a scrap to focus it. Double-click a cross-section cut to jump to its section. Hover an item to see its data.

Press `H` (or **Hide annotations** in the top bar; on a phone, in the ☰ menu) to hide everything drawn over the scan and see the sketch by itself, and again to bring it back. You can pan and zoom meanwhile, but not edit. A line you are in the middle of is kept. Picking a tool, undo and edits in the panel show the annotations again. The **Scan** slider sets how strongly the scan shows.

## Surveys on GitHub

A GitHub repository, also a private one, can be the shared store of many surveys. **GitHub** opens it like a folder, in any browser and on phones.

- Put each survey in the repository as a [survey archive folder](../docs/ARCHIVE_FORMAT.md), such as `surveys/CI124_knee_print/`. A cave archive works too. The panel lists the surveys, with a search box when there are many files.
- The first time, it asks for the repository and an access key: a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) with that repository's owner as the resource owner, only that repository, and **Contents: Read and write** (**Read-only** to look without saving). The key is kept until the tab is closed, or on the device if you tick **Remember**, and is sent only to GitHub. Anyone who can use the browser can use a remembered key. **Forget key** removes it.
- Own the repository with an organization if others will use it. These tokens don't work for a collaborator on somebody's personal repository.
- The address then has `?repo=owner/name` and can be bookmarked or shared. Everyone uses their own key.
- **Save** makes one commit on the default branch, under your name, also when the survey file changes along with the sketch. If someone else changed the same file after you opened it, Save says who, and asks before it replaces their version. Changes to other files are kept.
- Opening a file gets its latest version from GitHub, give or take a few seconds. The rest of its survey is fetched ahead (up to 25 MB), so its other pages open at once. A sketch that is already open doesn't update by itself.
- New scans can't be added from the editor yet: add them to `pages/` on GitHub or with git. A repository's branches and pull requests are not used.

## Drawing and editing

The tool buttons on the left are grouped by type. Each group's button shows the tool last used in it: a press picks that tool and opens the group to choose another one, and drawing on the page closes it. The keys below pick a tool directly. New lines go into the active scrap (click it in the list). **+ Plan**, **+ Profile** (an extended profile) and **+ Cross section** add scraps, and the panel below the list renames them.

| Tool (icon) | Key | Draws |
|---|---|---|
| Select | V | Select a line to edit it. |
| Area (under Select) | Q | Drag a box to select several items (see below). |
| Wall | W | `wall`. Close it for a column. |
| Presumed | P | `wall`, subtype `presumed` (dashed) |
| Breakdown wall | O | `wall`, subtype `blocks`: a wall made of blocks. Draw it with the passage on your left: the sides of the blocks point to the right (R flips it) |
| Block | B | Closed `rock-border` (breakdown block) |
| Ledge | L | `floor-step`. Ticks go on the left of the drawing direction (R flips them). Close it for a pit: the loop is turned so the ticks point inward. |
| Ceiling | C | `ceiling-step`, dashed with ticks that point to the lower ceiling: draw with the lower ceiling on your right (R flips it), as in TopoDroid. Close it for a dome: the loop is turned so the ticks point outward. |
| Edge | E | `rock-edge`, an edge inside a block |
| Slope | G | `slope`: the top edge, with lines running downhill on the left of the drawing direction (R flips them) |
| Flowstone | F | `flowstone`: a scalloped edge that bulges to the left (R flips it) |
| Pencil | K | `cm:pencil`, a mark with no cave meaning |
| Arrow | A | `arrow`, with its head on the last point (R turns it round) |
| Text | T | A text label (see below). |
| Scale | M | The scale bar: click both ends, type its length (`5 m`, `10 ft`). Sets `page.calibration` `px_per_m`. The second end snaps along the page grid (Alt: free). |
| North | N | The north arrow: click its tail, then its head, which snaps along the page grid (Alt: free). Sets `north_deg`. |
| Up | U | Which way is up in the active profile scrap, or north in the active plan scrap: click a point, then one straight above (or north of) it, which snaps along the page grid (Alt: free). Sets the scrap's `up_deg` or `north_deg`, shown as an arrow by its box. A plan without its own north uses the page's. |
| Station | S | A survey station (see below). |
| Shot | D | A survey shot written on the page: click two corners around its row, then type from, to, distance, azimuth, inclination and notes in the panel (Tab: next field, Enter: done). **Profile** says which way the shot runs in the extended profile (`extend`: left, right, vertical). Goes in the `survey` block with the box as `source.bbox`. The next shot's stations are guessed from the last one. |
| (Survey info panel) | | Title, date, team and notes of the survey, one per file. **Box on page** and two clicks records where they are written. |
| Cut | X | A cross-section cut, with a new cross-section scrap linked to it (see below). |

### Points

The point tools are Therion types, in four groups: **Floor** (bedrock, sand, clay (also for mud), pebbles, debris, blocks), **Leads** (lead, dig), **Slope, flow** (water flow, air flow, slope) and **Features** (stalactite, stalagmite, column, flowstone). To change the list, edit `POINT_TOOLS` in `src/points.ts`.

- Click where the symbol goes. The tool stays, for the next one, and the new point is selected: Delete removes it.
- Water flow, air flow and slope point somewhere: click where it goes, then the way it points. Enter (**Finish** on a phone) leaves it pointing up.
- With Select, drag a point to move it, or the handle beside it to turn it. The panel changes its type, kind (permanent, intermittent or paleo water; winter or summer air), angle and size, and the text of a lead.

Therion's other point types come in with imported sketches (tools/topodroid). They are drawn with their own symbols and can be moved, turned, resized or changed into a type that has a tool. The text of a height, altitude or date is checked, so that Therion can read it.

### Areas

The **Areas** group fills a patch of the drawing: water, sand, clay (also for mud, which Therion has no area for), pebbles, debris or bedrock. To change the list, edit `AREA_TOOLS` in `src/areas.ts`.

- Click around the edge. Enter, a double-click or a click on the first point closes it. It can go over the walls: it is cut off there, by the same rules as Therion's (`src/outline.ts`), and columns are left out if their lines have `outline` set to `in`. The dashed outline still shows the whole shape. With walls missing, the cut can look odd until they are drawn; with no walls at all, nothing is cut.
- With Select, click inside an area to select it. Drag it to move it, or a point to change its shape (Alt+click the edge adds one). The panel changes its type, and Delete removes it.
- An area is saved with a closed `border` line of subtype `invisible`, which only gives its shape. Areas from other sources can lie between walls instead: those can be selected, retyped and deleted, and follow their walls.

Therion's other area types come in with imported sketches and are drawn with their own patterns. Therion's standard symbols have no pattern for bedrock, so on the map it is a plain patch.

### Lines

- Click to add points. Enter or a double-click finishes. A click on the first point, or Shift+Enter, closes the line (for a column). Backspace removes the last point, Esc cancels.
- A drag pans, in every tool (except on what is selected), so a slightly moved click still counts as a click.
- With a line selected: drag the line to move all of it. Where its points are close together, Ctrl+drag moves the line from a point too. A drag on any other line pans, so select it first.
- Click one of its points and press `/` (or **Split here**) to split the line there. An open line becomes two; a closed one is opened at that point, and a second split makes two lines.
- Drag a point to move it, Alt+click the line to add a point, Alt+click a point (or select it and press Delete) to remove it. The side panel changes the type, closes or opens the line, reverses it (R), deletes it (Delete) or marks it confirmed.

### Several items at once

- Press **Q** (or pick **Area** under Select) and drag a box. It selects the lines, symbols, labels, stations and cuts that are completely inside it, in every visible scrap. Shift+drag with the Select tool does the same.
- Drag inside the dashed box to move them all; Delete (or **Delete all** in the panel) removes them. Each is one undo step. A cut moves without its cross section.
- Shift+click an item to add it to the selection or take it out, and Shift+drag to add another box. Esc clears the selection.

### Cross sections

1. Press **X** (Cut) and click across the passage in a plan scrap: one side, then the other. The cut follows the pointer, and a third click on the side the section looks towards sets `look`.
2. The app adds a cross-section scrap with the same number (`cut-9` and `xs-9`), makes it active and switches to the Wall tool. Draw the section's outline where it is sketched on the page, then press X for the next cut. The cut goes in the plan scrap under the click, whichever scrap is active.
While a cross section is active, its cut stays at full strength on the faded plan, with a glow, and the scrap panel names it (click to select it).
3. Click a cut to select it. Drag its ends to move them, R (or **Flip view**) turns it to look the other way, and the panel can point it at another cross-section scrap. Double-click it, or press **Show section**, to go to its section.
4. Deleting a cut also deletes its section if that is still empty and nothing else points at it. Moving or flipping a cut drops its traced `tick`, which no longer matches.

### Text labels

1. Press **T** and click the middle of the writing on the scan. Type the text in the box that opens and press Enter. The Text tool stays on for the next label.
2. Click a label to select it. Drag it to move it. In the panel, edit the text (Enter in the box starts a new line), turn it with **Angle** (degrees clockwise from page up), or change its **Size** (xs to xl).

### Scale and north

The **Scale and north** panel shows the scan's calibration. Change the bar length there, type a north angle (degrees clockwise from page up), mark the page as having no north arrow, or clear the scale. Using a tool again replaces what it measured.

### Stations

1. Press **S** and click the station mark. It is not always next to its number.
2. Type the label as written in the box that opens and press Enter. The box suggests the next number after the last station. A bare number takes the letters of the last station, so `132` after `CI131` is named `CI132`.
3. New stations have no label position; the label is drawn next to the mark. To record where the number is written, select the station and drag its dashed label handle onto the number, or press **Place label** and click the number.
4. With a station selected you can also drag the mark, edit the full name (Therion style, such as `CI127@north.crystal`) and the label in the panel, forget the label position, or delete it.

### Joining lines with Shift

Hold **Shift** to snap to a join point within 12 screen px: the end of an open line in the same scrap. A green ring marks the point, and the line that will be joined is highlighted.

- **Drawing:** Shift+click on a line end to start or finish the new line there. If both lines are the same type, they become one line, which keeps the existing line's id. Shift+click on the new line's own first point closes it.
- **Dragging:** Shift-drag the end of a selected line onto another line's end, and the two join when you release. Drag it onto the line's own other end to close it.
- Ends of a different type (say a presumed wall meeting a solid wall) only snap, shown with a dashed ring. The lines meet there but stay separate. A middle point also only snaps.
- Ctrl+Z undoes, Ctrl+Y or Ctrl+Shift+Z redoes.

Provenance follows [the plan](../docs/ANNOTATOR.md#provenance): new lines are `manual`, editing a tool's line makes it `manual`, and deleting a tool's line marks it `rejected` instead of removing it.

## Survey files

A `.survey.json` opens as a line plot instead of a sketch: the plan and the extended profile, at one scale. A survey archive opens on it. `examples/loop-demo.survey.json` is a small one.

- **Both**, **Plan** and **Profile** choose what is shown; **Splays** and **Station names** can be turned off. Names that would overlap appear as you zoom in.
- The plan has north up: true north when the survey has a declination, else magnetic north. The profile unrolls each leg to its `extend` side; one without goes the way of the leg before. Legs marked `ignore` or `hide` are left out, unless nothing else reaches a station. Splays are drawn as seen along the leg at their station.
- Loops are not adjusted. A leg that closes one is drawn as measured, so an error shows as a gap, and the panel gives the largest. Duplicate legs are dashed, surface legs green; neither counts in the length.
- The panel lists shots that could not be drawn as measured, such as ones without a distance, and parts that no shot connects.
- Click a shot or station to see its data and mark it in both plots.
- Title, id, date, team, notes, declination and units can be edited, with undo, and saved. Changing a unit says what the numbers are in; it does not convert them. In a folder or zip the id is fixed, because the folder, the file and the sketches are named by it.

The shots themselves are not edited here. In a file with several surveys, each is drawn on its own.

## Phones and tablets

On your network, `npm run dev -- --host` prints an address to open on a phone. That is plain http, where browsers have no file or folder access: open files with the pickers, and Save downloads the file. A new file started this way has no `sha256` for its scan.

- One finger pans, two fingers zoom, a tap is a click.
- Buttons over the drawing stand in for the keys: **Finish** (Enter), **Close shape** (Shift+Enter), **Undo point** (Backspace), **Cancel** (Esc), **Join ends** (holding Shift), **Add point** (Alt+click the line), **Move line** (while on, dragging the line moves all of it), **Split here** (`/`, after tapping a point) and **Snap to grid** (turn it off instead of holding Alt). They follow the last pointer used, so they also appear on a laptop once you touch its screen.
- On a phone, ☰ holds the open buttons and scan settings, and **Hide panel** gives the drawing more room.

## Saving

Ctrl+S or **Save** checks the file against the JSON Schema and the same cross checks as `tools/cavemap/validate.py`, and lists any problems before writing. The file is written in the repo's JSON style, so an unchanged file saves byte for byte.

- A folder, sketch or survey file opened in Chrome or Edge: saves in place. A new file started from a scan in a folder is saved next to the scan.
- A file from a GitHub repository: saves to it, as a commit (see [Surveys on GitHub](#surveys-on-github)).
- A zip: in Chrome or Edge, saves into the zip, and asks first if another program changed it in the meantime. In other browsers and on phones, Save downloads the whole zip with your changes in it.
- Otherwise: asks where to save, or downloads the file in browsers without the File System Access API. Keep it next to its scan, because the scan's path is stored relative to the file.

### Survey archives

In a [survey archive](../docs/ARCHIVE_FORMAT.md), as a folder, a zip or part of a cave, the survey file is the record of all shots. So Save also updates it:

- New shots on the page are added to the survey file.
- A shot or survey info (title, date, team, notes) you correct on the page is corrected there too, if both were the same before. If the survey file already had another reading, it is left as it is.
- A shot you delete from the page stays in the survey file.

The status line says what was changed. A new sketch started from a scan in `pages/` is saved in `scraps/`, with its `survey_ref` filled in. A scraps file opened on its own is saved on its own, and the survey file is not touched.

### Hosted copies with files

A build can also be hosted with its files beside it, unlike the [online editor](#use-it-online): add `<meta name="cavemap-files" content="a.scraps.json b.scraps.json">` to the built `index.html`. It lists those files, opens the first, and hides opening and saving.

On a claude.ai page that declares the `db` capability, also add `<meta name="cavemap-store" content="db">` to turn Save on. Save then keeps the sketch as text in the page's database, in `sketches/<file name>` with every other character than letters, digits, `_` and `-` turned into `_`. The page opens the saved copy instead of its file from then on. It does not change the file in the repo. If the saved copy can't be read, Save stays hidden, so that it can't overwrite one.

`examples/symbols-demo.scraps.json` shows every symbol over Book 37 page 10, at made-up positions: open `http://localhost:5173/?file=/@fs/<repo path>/editor/examples/symbols-demo.scraps.json`, or open the repo folder with Open folder.

## Check

```
npm test          # unit tests (Vitest)
npm run typecheck
npm run e2e:archive # survey archives, as a zip and a folder; checks the result with tools/cavemap/archive.py (needs Python)
npm run e2e:github # a stand-in for a GitHub repository: open, save, someone else's change
npm run e2e:touch # the same on an emulated phone, with taps, drags and pinches
npm run e2e:survey # open a survey file, edit its info, save
npm run e2e       # browser smoke test: draw, edit, undo, save (Playwright; set PW_CHROMIUM to use another Chromium)
```
