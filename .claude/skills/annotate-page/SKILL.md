---
name: annotate-page
description: Fully annotate one scanned cave sketch page end to end (plan sections, extended profiles, cross sections, floor and ceiling ledges, floor detail, boulders and dripstone in profiles, text, scale bar, north arrow, page number, survey info, survey shots, stations and shot directions) and build its scraps file. Use for a new scan or to redo one.
---

# Annotate a scanned sketch page end to end

The working folder is `samples/annotation/<page>/`, with the scan, the annotation specs and outputs of each step, and one
scraps file, `<page>.scraps.json` ([docs/DATA_FORMAT.md](../../../docs/DATA_FORMAT.md)), that opens in the
annotator (`editor/`). Each step below can be rerun on its own. `samples/annotation/book37-page10/` (plans) and
`samples/annotation/book37-page11/` (profiles, with the shots on page 10) are the worked examples.
The finished survey goes in `samples/surveys/<id>/` ([docs/ARCHIVE_FORMAT.md](../../../docs/ARCHIVE_FORMAT.md)), which is
the master copy from then on.

This skill grows step by step. It covers, so far: plan sections, extended profiles, cross sections, ledges, floor detail, profile detail, text, the scale bar, the north arrow,
the page number, the survey info and shots written on the page, and the survey stations on the sketch.

## Setup

1. Put the scan in `samples/annotation/<page>/` as a JPEG. The page id is its file name without the extension
   (`book37-page10.jpg` is `book37-page10`). A PDF is converted to JPEG first.
2. Install the tools: `pip install -r tools/plan_sections/requirements.txt -r tools/cross_sections/requirements.txt scipy opencv-python-headless`.
   (`tools/cross_sections/requirements.txt` leaves out scipy, which its script needs.)
3. Look at the whole page once at reduced size, and note where the plan drawings, the cross sections,
   the scale bar and the north arrow are. Notebook spreads usually have the shot list on the left page and the
   drawing on the right.

## Steps

1. **Plan sections and profiles.** Decide the view of each drawing first (see "Plan or profile" below), then follow
   the `annotate-plan-sections` skill for both. Output: `plan-sections.json` (boxes, fill and wall lines).
2. **Cross sections.** Follow the `annotate-cross-sections` skill; skip it when the page has none. Output: `cross-sections.json` (outlines and cuts).
   **Ledges**, plans only. See below. Output: `ledges.json`.
   **Floor detail**, plans only. See below; needs the ledges. Output: `floor.json`.
   **Profile detail**, profiles only. See below. Output: breakdown walls in `plan-sections.json`, the rest in `floor.json`.
   **Text.** See below. Output: `text.spec.json`.
3. **Scale bar and north arrow.** See below. Output: `calibration.json`.
   **Page number.** See below. Output: `page.json`.
4. **Survey info and shots.** See below. Output: `survey.json`.
   **Stations.** See below; needs the shots and the scale, so build the scraps file once first. Output:
   `stations.spec.json`.
   **Check the views, then mark the shots** left, right or vertical, when the page has profiles. See "Shots in the
   profile" below; needs the stations.
5. **Build the scraps file:** `python tools/cavemap/build_scraps.py samples/annotation/<page>`, then
   `python tools/cavemap/validate.py samples/annotation/<page>/<page>.scraps.json`. The build script reads the outputs of
   steps 1 to 4 and replaces the whole scraps file.
6. **Check it in the annotator.** Run `npm run dev` in `editor/` and open
   `http://localhost:5173/?file=/@fs/<repo path>/samples/annotation/<page>/<page>.scraps.json`. The scale bar and north
   arrow are drawn in magenta, and the Scale and north panel shows px/m and north. Shot boxes are drawn in teal
   with their stations beside them, and the survey info box dashed; stations are black triangles with their
   full numbers; check that each box sits on what it holds,
   and that the Survey info panel reads right. Take a screenshot for the person.
7. **Survey folder.** When every page of the survey is done and checked, run
   `python tools/cavemap/archive.py create samples/surveys samples/annotation/<page>/<page>.scraps.json [more pages]`, then
   `python tools/cavemap/archive.py check samples/surveys/<id>`. Then keep one copy of the scan: set `image` in the
   specs and their outputs to `../../surveys/<id>/pages/<page>.jpg`, and delete the scan in the working folder.
   Git ignores the working scraps file. `create` never overwrites an existing survey folder: it may hold edits made in
   the annotator, so ask the person before replacing it.
8. **Therion map.** With `therion` installed (`sudo apt install therion poppler-utils`), run
   `python tools/therion/export_therion.py samples/surveys/<id> -o samples/exports/<id> --run --png`. It writes
   the export there (`.th`, `.th2`, `thconfig`, PDF and PNG preview). Check the preview against the scan:
   passage filled, columns left white, no gaps in the walls where a drawing crosses the gutter,
   each cross section beside its cut with the arrows pointing the way the tick does. Fix any Therion warning in the scraps data, not in the output (see tools/therion/README.md).
   Skip this step if Therion can't be installed, and say so.
9. **Report.** Give the numbers (scraps, lines, cuts, px/m, north, shots) and list anything you were unsure of. Attach the
   images of each step, and the Therion preview.

## Plan or profile

A page can hold plans, profiles or both, and the profiles may be on the page after their plan and shots. Decide the
view of each passage drawing before tracing it. It is usually plain to see:

- A **plan** is seen from above: ledges with ticks, floor symbols, cross-section cuts, a north arrow on the page.
- A **profile** is seen from the side: one line is the floor and the other the ceiling, with steps and pits in the
  floor line, water drawn as a level line, no floor symbols, no cuts. A heading may say profile, elevation or
  extended.

Take a profile as **extended** (unrolled, `"view": "extended"`): each shot is drawn at its full horizontal length,
to the left or right. If a heading says projected, or gives a view direction ("looking N"), or the check below says
projected, **do not annotate it**: list it under `manual_review` in `plan-sections.spec.json` and in the report.

**Check every drawing against the shots** once its stations are in and the scraps file is built:

```
python tools/stations/profile_shots.py samples/annotation/<page>/<page>.scraps.json [--survey samples/annotation/<shots page>/<shots page>.scraps.json]
```

For each scrap it prints how far the stations are from a plan, an extended profile and a projected profile of the
same shots (Book 37 page 11: 0.5 m as extended, 7.3 m as projected, 9.5 m as plan). It fails when the shots fit
another view than the one given: fix the `view`, and the scrap ids in `stations.spec.json`, or move a projected
profile to `manual_review`. "Unclear" means there are too few stations, or a passage so straight that two views look
alike; then go by eye and by the drawings it joins, and say so in the report.

When a page has no shots of its own, find the page that does (the station names run on, usually on the page before),
set `"survey_ref"` in `page.json` to that page's `survey_info.id`, and pass its scraps file with `--survey` to this
script and to `project_stations.py`.

**North of each plan.** Set `north_deg` on every plan section, as precisely as the grid allows. The page's north arrow
says which quarter north is in (0, 90, 180 or 270 degrees from page up). Measure the grid angle beside each plan with
`tools/calibration/grid_angle.py`, at a few points around it, and add it to that quarter. Don't copy the arrow's own
angle: the plan can be on the other page of the spread, which has its own tilt. For a plan that runs across the gutter,
use the middle of the two pages' angles and say so in the note. If a plan has its own north arrow, or its numbers read
another way than the page's, the sketcher may have turned the notebook: check the quarter against the shots. When the
page has no north arrow, `project_stations.py` prints how far the shots are turned on each plan, which gives the
quarter; say in the note that north comes from the shots. A page's `calibration.json` still records the arrow itself.

**Up instead of north.** A profile has no north. Set `up_deg` on each profile section. Up is almost always along the
page grid or ruled lines: straight up the page, or turned by 90, 180 or 270 degrees when the sketcher turned
the notebook. **Measure the grid angle** beside the profile (`tools/calibration/grid_angle.py`, as for the north arrow)
and set `up_deg` to it plus that multiple of 90: scans are rarely quite straight, and each page of a spread has its own
tilt (Book 37 page 11: 0.7 on the left page, 0.2 on the right). Don't assume 0. For a profile that runs across the
gutter, use the middle of the two pages' angles and say so in the note.
Tell which quarter from the way the station numbers read, the water level (always level) and
the shots (a -90 shot points down). If a profile really seems to be drawn at
an angle to the grid, look again; keep such an angle only when the shots confirm it, and say so in the note and the report. A
page with only profiles has `"north_deg": null`. The scale is the page's own; if none is drawn, use the shots page's
when the notebook grid is the same, and check that the stations fit at scale x0.95 to x1.05.

## Shots in the profile

Second step, after the stations. Mark which way each shot runs in the profile, which Therion needs to unroll it the
way it was drawn. The script above works this out from the station marks. Run it once without `--write`, look at the
list against the sketch (the direction should change only where the drawing doubles back), then write it to the page
that has the shots and rebuild that page:

```
python tools/stations/profile_shots.py samples/annotation/<page>/<page>.scraps.json --survey samples/annotation/<shots page>/<shots page>.scraps.json \
  --write samples/annotation/<shots page>/survey.json
python tools/cavemap/build_scraps.py samples/annotation/<shots page>
```

Shots that no profile shows are left unmarked. The Therion map then also has the
extended profile; check it against the sketch.

## Ledges

A ledge is a line inside a plan with short ticks on one side:

- **Floor ledge** (`floor-step`): a solid line, ticks pointing down the drop. A closed loop with ticks inside is a pit.
  A small ring of curls without clear straight ticks is a flowstone mound, not a pit: leave it for the floor detail.
- **Ceiling ledge** (`ceiling-step`): a line of separate dashes, each with its own tick, like a row of T shapes. Easy to
  take for floor symbols, so look for them beside floor ledges and at alcoves that go up. The ticks point to the
  lower ceiling.

A ticked line at the edge of the drawing can be a ledge where the passage goes on up, not a wall (Book 37's "GOES UP"
alcove). Then put a closure over it in `plan-sections.spec.json`, so that it is not stored as a wall as well.

1. Go over each plan in zoomed crops (`crop_grid.py`, 6x or more). A line without ticks is not a ledge: it may be
   flowstone, a slope or a pencil line. A bedrock `+` or mud dash touching a line is not a tick. List lines that could be
   taken for ledges under `left_out`.
2. Write `samples/annotation/<page>/ledges.spec.json`: for each ledge a few `guide` points and its `ticks`, in either
   direction (format in `tools/ledges/annotate_ledges.py`). Two rims joined at the end of a trench are one line. Mark a
   ledge `uncertain` when its type or extent is in doubt.
3. Trace them onto the pencil:
   `python tools/ledges/annotate_ledges.py samples/annotation/<page>/ledges.spec.json samples/annotation/<page>/<page>-ledges.jpg samples/annotation/<page>/ledges.json`.
   It turns each line so that its ticks are on the left (a ceiling ledge: on the right), stops when one line has ticks on both sides, and reports a floor
   ledge that strays from the pencil (fine where the pencil is faint).
4. Check the image at zoom: every line on its pencil, every tick on the drawn one, no ledge missed.

## Floor detail

The marks inside a plan that say what the floor is: dashes are mud, dots sand, `+` bedrock, diagonal lines water, scallops
flowstone. A small outline with a mark inside is a breakdown block.

- **Area** when one kind of mark covers a stretch of floor: `water`, `sand`, `clay` for mud (Therion has no mud area),
  `pebbles`, `debris`. End it at a ledge or where the marks change, and leave out pits and shelves without marks.
- **Point** for a mark on its own or among marks of another kind; mud is `clay` here too. The clay
  symbol is three dashes, so give one point to each cluster of mud dashes (`marks`), not one to each dash. Bedrock is
  always points, one for each `+`: Therion's bedrock area has no pattern.
- **Line** for the outline of a block (`rock-border`) and rows of flowstone scallops (`flowstone`). A flowstone mound, a
  small ring of scallops often beside a station dot, is a closed `flowstone` line that runs clockwise on the page, so
  the scallops bulge out (Book 37 p10 has one at 133 and one at 134). Use a `flowstone` point only for lone curls.

1. Go over each plan in zoomed crops (5x or more, 9x where it is crowded). A mark can sit on a notebook grid line. Ledge
   ticks, station dots, question marks and dashed walls are not floor marks.
2. Write `samples/annotation/<page>/floor.spec.json` (format in `tools/floor/annotate_floor.py`). List every mark seen in
   an area under `marks`. Follow ledges by name, and run over the walls elsewhere, since an area stops at them.
3. Mark a guess `uncertain`, with a note that asks the question. When the person has answered, set `confirmed`
   in its place and reword the note, or delete the item. List marks you can't read at all under `left_out`.
4. Run `python tools/floor/annotate_floor.py samples/annotation/<page>/floor.spec.json samples/annotation/<page>/<page>-floor.jpg samples/annotation/<page>/floor.json`.
   It stops when a mark is outside its area or passage, when two areas overlap, or when clay points are too close.
5. Check the image at zoom: no mark missed, every area edge where it should be. Give the person the red items to check.
   They can also answer in the editor, where the "uncertain" button steps through the guesses: compare the file they
   save with yours, and put the answers in the spec, since the scraps file is built from it.

## Profile detail

What a profile shows besides its floor and ceiling: breakdown on the floor, dripstone, and other rocks.

- **Breakdown floor**, a row of blocks in place of a floor line. Judge by size (Peter, 2026-12-29):
  - **Small blocks, repeated:** one breakdown wall (`wall`, subtype `blocks`) along their tops, not a line for each block.
    Trace it as `fill.breakdown_walls` in `plan-sections.spec.json`, and blank the blocks' undersides with
    `exclude_polys` a few px below it (see the `annotate-plan-sections` skill).
  - **Big boulders,** clearly larger than their neighbours: a closed `rock-border` line each, over a solid wall along
    their undersides. One floor can change between the two along its length.
- **Loose boulders** standing on a solid floor, big or small: a closed `rock-border` line each.
- **Stalactites:** short ticks or points hanging from the ceiling. One `stalactite` point for each, at the middle of the
  tick. They are easy to miss, so follow the whole ceiling line at zoom.
- **Stalagmites:** spikes standing on the floor or on a shelf: a `stalagmite` point each. A shape that runs from ceiling
  to floor is a column: a `pillar` point.
- **Rock shelves** and other empty outlines that hang free inside the passage stay columns (white), as in the
  `annotate-plan-sections` skill. The dripstone on them is still added as points.

1. Go along the ceiling and then the floor of each profile in zoomed crops (4x or more, 8x where it is crowded). A station
   dot on the ceiling is not a stalactite, and a faint erased line is not a rock.
2. Put the boulders (`lines`) and the dripstone (`points`) in `samples/annotation/<page>/floor.spec.json`, with the scrap's id
   (`extended-1`), and run `annotate_floor.py` as for the floor detail. No `ledges.json` is needed.
3. Mark a guess `uncertain`, with the question in its note, and list it in the report.
4. Check in the editor that the ends of each breakdown wall's pieces turn away from the passage.

## Text

Everything written beside or inside a drawing goes into its scrap, except what is recorded elsewhere: station labels,
the scale bar, the north arrow, the page number, and the header and shot list notes.

1. Go over the page in zoomed crops (2x or more), the cross sections and the margins too. Small question marks are easy to
   miss. The bent marks beside a wall are the view ticks of a cut, not question marks.
2. Write `samples/annotation/<page>/text.spec.json`, which the build script reads:

   ```json
   {"note": "...", "labels": [
     {"id": "1", "scrap": "plan-3", "text": "Dig\nGood air", "at": [2560, 1987], "note": "Below the passage end past 143."},
     {"id": "2", "scrap": "plan-3", "type": "continuation", "at": [2632, 1896]}]}
   ```

   `at` is the middle of the writing. Keep the words, spelling and punctuation as written, with `\n`
   where a new line starts, but set the capitals as they should look on a published map, whatever the sketcher used:
   sentence case, so `GOES UP` becomes `Goes up` and `Good Air` becomes `Good air`. Each separate remark starts with a
   capital, and a line that carries on the one before does not (`Too\nlow`). Keep capitals in names (caves, passages,
   people), station names, abbreviations and units (`CV58`, `BI`, `m`). When the capitals changed, put the original in the note. Words that
   belong together are one label. A question mark on its own is a lead: type `continuation`, which is drawn as a `?`.
   An arrow for the air or the water is a symbol
   too: type `air-draught` or `water-flow`, with `orientation_deg`, the way it points in degrees clockwise from page up.
   Give the text to the drawing it is about, not always the nearest one. Mark a doubtful reading `uncertain`, with
   the question in the note. When a page has no text, write the file with an empty list and say so in its note.

## Scale bar and north arrow

Both are drawn by hand near the top of the drawing page, and their form varies between pages:

- The **scale bar** can be a drawn bar with end ticks, or just a "0" and a length ("5 m") written over the
  notebook grid. Then the bar is the grid line under them, from the grid line under the "0" to the one under
  the length. Book 37 p10 is like this: 5 squares of 37.6 px, so one square is 1 m.
- The **north arrow** is an arrow with an "N", often small. Look all around the top of the page and beside the
  scale; it is easy to miss. A page may have none: then record `"north_deg": null`.

**They are almost always drawn along the page grid**, so snap them to it:

1. Measure the grid angle beside each mark: `python tools/calibration/grid_angle.py <scan> <x> <y>`. It prints
   the grid's rotation in degrees, clockwise. Each page of a spread can sit at its own angle, so measure on the
   page the mark is on, not across the spread.
2. Read the ends by eye with `python tools/cross_sections/crop_grid.py <scan> x0 y0 x1 y1 3 /tmp/c.png`.
   For a grid-drawn bar, find the grid lines' exact positions from the dark pixel columns (or rows) under
   the labels.
3. Snap: keep the first point (the bar's "0" end, the arrow's tail) and turn the second point onto the nearest
   grid direction (the grid angle plus a multiple of 90°), keeping the length. North is then the grid angle
   itself (or plus 90°, 180°, 270°). Only leave a mark off the grid if it clearly is drawn at an angle, and say so
   in its note.

The annotator's Scale (M) and North (N) tools do the same snapping on screen (Alt places a point freely).

Write `samples/annotation/<page>/calibration.json`:

```json
{
  "note": "Scale and north for <scan>, read by hand from the scan and snapped to the page grid (<date>).",
  "calibration": [
    {
      "image": "scan",
      "px_per_m": 37.6,
      "north_deg": 0,
      "scale_bar": {"from": [1577, 212], "to": [1765, 212], "length": 5, "unit": "m"},
      "north_arrow": {"from": [1523, 150], "to": [1523, 112]},
      "meta": {"origin": "manual", "review": "confirmed", "note": "How each was read, and anything unusual."}
    }
  ]
}
```

- `px_per_m` = bar length in px ÷ length in metres (for feet, times 0.3048 first), to 2 decimals.
- `north_deg` = bearing of tail → head, clockwise from page up. Leave out `north_arrow` (and set `null`) when
  the page has none.
- Check: `scale_bar.to - from` in px should be a whole number of grid squares when the bar is drawn on the grid.

## Page number

The notebook's own page number, usually written in a bottom or top outer corner (Book 37: `37-17` at the
bottom right). A scan is normally a two-page spread, and there is one number per scraps file:

- If the first (left) page is numbered, use its number, even when the second page is numbered too.
- If only the second (right) page is numbered, use that number and set `number_on_second_page: true`.
- If neither is numbered, leave `page.json` out.

Keep the number as text, exactly as written (`37-17`, `12a`). It is not the page of the scanned PDF, which
is in the page id (`book37-page10`).

Write `samples/annotation/<page>/page.json`:

```json
{
  "note": "Notebook page number, read by hand (<date>). Where it is written.",
  "number": "37-17",
  "number_on_second_page": true
}
```

Leave out `number_on_second_page` when the number is the first page's. In the annotator, the Page panel has
the number and a "Number is on the second page" box.

## Survey info

The header of the shot list (top of the left page) gives the survey as a whole. There is one per scraps file.

- `title`: as written, usually cave and passage (`Calenturas: Knee Print Passage`).
- `id`: the survey's name, used for its files and in Therion. It is derived, not written on the page: the full name
  of the first station this survey set, `_`, then the passage name from the title in lower case with its words
  joined by `_`, leaving out the cave name and a closing generic word (Passage, Cave, Section). Book 37 is
  `CI124_knee_print`. Letters, digits and `_` only.
  - Skip tie-in stations: those an earlier survey set, which this one only connects to. A tie-in often has other
    letters (`CV58`) or a number outside the page's own run.
  - The page may not say which stations are tie-ins. Then ask the person, or give the best reading and say so in the
    report. Book 37's shot list opens with CI124 to CI123, and CI124 is not a tie-in (Peter,
    2026-12-24), so it names the survey.
  - When the title gives no passage name, use the cave name. Say in the report how the id was made.
- `date`: ISO. Notes from US cavers write month first (`5/29/95` is `1995-05-29`); keep only what is written
  (`1995-05`).
- `team`: one entry per person, `{"name": ..., "roles": [...]}`, with roles written out: `SK` sketch, `Inst`
  instruments, `Ch` (chain) tape, `Bk` book, `PT` lead. A name may have no role.
- `notes`: notes about the survey as a whole, as written (`Station markers in many cases are mislabelled "BI-xx".`).
  Notes that belong to one shot go in that shot's `comment` instead.
- `source.bbox`: one box around the whole header, title to last note line.
- `meta`: `origin: page`, `review: unreviewed`, and a `note` with anything hard to read (names especially).

## Survey shots

The shot list (usually the left page of a spread) has one row per shot. Read every row and box it.

1. **Read the column headings** first. The order varies between sketches: Book 37 is STA, INC, DIST, AZ; Book 47
   uses VERT for inclination and adds an L/R U/D column. Map each column to `from`, `to`, `length`, `azimuth`,
   `inclination`. Anything else written on the row (notes, LRUD for now) goes in `comment`.
2. **Find the rows.** Most notebooks have ruled lines: find their y positions from the row means of a narrow strip
   with no writing (for Book 37, `x 950-1300`; ruled lines are about 12 grey levels darker than the paper and
   75.5 px apart). Each row sits between two ruled lines, even where the writing takes two lines (letters over
   numbers, `CI` over `124`). Box `[x0, line_k + 1, x1, line_k+1 + 3]` (a little past the lower line, where
   writing touches it). x0/x1 span from the station column to the last reading column; widen a row's box to
   take in notes written beside it.
3. **Read the values** from crops at 2x (`crop_grid.py` or PIL), a few rows at a time. Record them as written:
   - Signs: `+23` is 23, `-3.5` is -3.5. A decimal comma (`6,62`) is a decimal point.
   - Leave a reading out when nothing is written, such as the azimuth of a vertical (-90) shot shown as a dash.
   - `≈3m` or `~3`: the value, plus the `approximate` flag.
   - A target that is not a station (`Dive line`): leave out `to`, add the `splay` flag and say in the note what
     is written.
4. **Station names: infer elided prefixes from context.** Names are letters + number (`CI124`, `CV58`). The
   letters are often written only at first, or only when they change, and then dropped (Book 37 writes `CI` up to
   `CI127` and bare numbers after). Give every shot the full name: a bare number takes the letters of the
   station it continues from (the previous row's `to`, which is usually this row's `from`), or of the other
   station on the row. Where the series changes (`CV58` then `CI126`), the letters are normally written; if they
   are not, follow the numbering (a number that continues the CI run is CI). Say in the shot's `meta.note` when
   the letters were inferred, and list any doubtful case in the report.
5. **Flag doubts** in `meta.note` (faint sign, odd value, unclear digit) and keep `review: unreviewed` on every
   shot: they are read by hand and still need a person to check them. Values that look odd but are clearly
   written (a 0.43 m shot) are kept as written.

Write `samples/annotation/<page>/survey.json`, with the survey info and the shots:

```json
{
  "note": "Survey info and shots read by hand (columns ...), one box per ruled row (<date>).",
  "survey_info": {
    "id": "CI124_knee_print", "title": "Calenturas: Knee Print Passage", "date": "1995-05-29",
    "team": [{"name": "B. Luke", "roles": ["sketch"]}, {"name": "C. Sawas", "roles": ["instruments"]}],
    "notes": "Station markers in many cases are mislabelled \"BI-xx\".",
    "source": {"image": "scan", "bbox": [300, 168, 1405, 385]},
    "meta": {"origin": "page", "review": "unreviewed", "note": "Anything hard to read."}
  },
  "survey": {
    "units": {"length": "m", "angle": "deg"},
    "shots": [
      {"id": "shot-7", "from": "CI127", "to": "CI128", "length": 4.75, "azimuth": 99.5, "inclination": 33,
       "source": {"image": "scan", "bbox": [88, 900, 938, 977]},
       "meta": {"origin": "page", "review": "unreviewed", "note": "Station letters not written; CI inferred from the shots before."}}
    ],
    "meta": {"origin": "page"}
  }
}
```

- Ids are `shot-<row number>`, in page order. Units come from the page (`5m`, a `ft` heading); default m and degrees.
- In the annotator, the Shot tool (D) does the same by hand: box a row, type the values, Enter for the next row.
  Use it to fix a box or a value afterwards.

## Stations

Each survey station on the sketch gets its mark (`at`) and its full station number (`name`), nothing else. Don't record
where the number is written (`label_at`) or how it is written (`label_text`) unless the person asks: the annotator then
draws the full number next to the mark. Stations are
drawn as small dots with a number beside them, but the dot can be some way from the number, stray pencil dots
look like stations, and some stations are not labelled at all. The shots tell you where each one should be.

1. **Labelled stations.** Find every station number on the sketch, and the dot that goes with it, on zoomed
   crops (`python tools/cross_sections/crop_grid.py <scan> x0 y0 x1 y1 4 /tmp/c.png`). The full name takes
   the letters from the survey shots (`137` is `CI137`). Check the pair, but keep only `at` and `name`.
   A label for two stations (`123, 124`, a vertical shot) gives both the same dot. The writing can be wrong: Book 37
   page 11 has "CI 125" twice, and the lower one is 123. Verify a doubtful label with the shot data, go by the
   shots, and explain it in the `note`, with the label as written.
2. **Which drawing each station is in.** Each plan scrap covers a run of stations. A station where two
   drawings meet (Book 37: 130 and 137) is drawn in both, once in each scrap, at different places.
3. **Write `samples/annotation/<page>/stations.spec.json`** with what you found so far:

   ```json
   {
     "note": "How the stations were found (<date>).",
     "stations": [
       {"scrap": "plan-1", "name": "CI125", "at": [2295, 536]},
       {"scrap": "plan-1", "name": "CI126", "at": [2495, 666], "note": "Not labelled; dot found near the projection."},
       {"scrap": "plan-3", "name": "CI138", "at": [1665, 1802],
        "uncertain": true, "note": "No dot found: placed where the shots put it."}
     ],
     "scraps": {"plan-1": ["CI123", "CI124", "CI125", "CV58", "CI126", "..."], "plan-2": ["CI130", "..."]}
   }
   ```

4. **Project the rest from the shots:**
   `python tools/stations/project_stations.py samples/annotation/<page>/<page>.scraps.json samples/annotation/<page>/stations.spec.json --sheet /tmp/sheet.jpg`.
   For each scrap it fits the line plot (horizontal projection of the shots, at the page scale and north) onto
   the stations found, prints how far each found station is from the fit, predicts the missing ones and lists
   dot candidates near each. The sheet has a zoomed tile per station: blue cross = prediction (circle = 0.5 m),
   red ring = station found, orange = dot candidates.
   - A found station more than about 1 m off is suspect: a misread dot (Book 37's 132 was first taken at the
     end of a ledge), or a station in the wrong scrap. Look again.
   - For each missing station, look at a zoomed crop around its prediction for a dot. The candidate list is
     only a hint: mud dashes and wall knots come up too. A dot on or by a wall is common, and it can be
     drawn right on the wall line, showing only as a bulge or thickening of the line (Book 37's 138). Look
     along any wall near the prediction for one before calling a station dotless.
   - If there is no dot, place the station at the prediction anyway, with `"uncertain": true` and a note.
     Two stations very close together (a 0.43 m shot) may share one dot or have none for the second.
   - Rerun after each change; the fit gets better as stations are added. Stations marked uncertain are left
     out of the fit.
5. **Build** (step 5): each station goes into its scrap as `<scrap>-st<n>`, `origin: manual`, with the note.
   Uncertain ones get `confidence: 0.3`, `review: unreviewed` and a note starting "Uncertain:". The annotator
   draws them in orange with a "?", and its footer button "⚠ n uncertain" steps through them for the person to
   check and Confirm.
6. In the report, list the stations that were not labelled, the ones you are unsure of, and any you moved.

