# Sample: Book 37, page 10

![Book 37 page 10](../../surveys/CI124_knee_print/pages/book37-page10.jpg)

An annotated copy with each feature numbered and boxed is in [book37-page10-annotated.jpg](book37-page10-annotated.jpg).

All 8 cross sections, with their cut lines, viewing directions and open-passage regions, are annotated in [book37-page10-cross-sections.jpg](book37-page10-cross-sections.jpg). The data is in [cross-sections.json](cross-sections.json), made from the hand-read [cross-sections.spec.json](cross-sections.spec.json) by [tools/cross_sections](../../../tools/cross_sections/).

All 24 station marks (22 stations; 130 and 137 are drawn twice, at the ends of two drawings) are in [stations.spec.json](stations.spec.json). 126, 127, 139, 140 and 141 are not labelled on the sketch: they were found from the survey shots with [tools/stations](../../../tools/stations/), which fits the line plot onto the labelled stations (all within 0.7 m) and predicts the rest. 140 (0.43 m from 139) is on the dark spot at the wall junction, and 138's dot is a bulge on the wall line; both were checked by Peter. Each station is checked in [book37-page10-stations.jpg](book37-page10-stations.jpg): blue cross = where the shots put it, red ring = the dot used.

The notebook page number is `37-17`, written only on the right page, so the scraps file has `"number": "37-17", "number_on_second_page": true` (from [page.json](page.json)).

All 22 shots in the survey table are read and boxed in [survey.json](survey.json), one box per ruled row (the `survey` block of the scraps file). Station letters left out from CI127 on are filled in as CI. Doubts are in each shot's `meta.note`: the faint sign of 128 to 129 (read as -2), and the row to the "Dive line", kept as a splay.

The 3 plan view passage sections are boxed and their open passage is filled in [book37-page10-plan-sections.jpg](book37-page10-plan-sections.jpg). Each box fits the drawn passage only (walls and interior features), without cross sections, labels or leaders. Columns are left unshaded, the red lines are the wall lines found (centre of each pencil wall and column outline, also stored as `walls` polylines in the JSON), the orange lines are hand-placed closures across open passage ends and along the "GOES UP" ledge, and the blue lines are dashed walls traced by hand. The data is in [plan-sections.json](plan-sections.json), made from [plan-sections.spec.json](plan-sections.spec.json) by [tools/plan_sections](../../../tools/plan_sections/).

The 26 floor ledges and 3 ceiling ledges are numbered in [book37-page10-ledges.jpg](book37-page10-ledges.jpg). Solid lines with ticks are floor ledges, with the ticks pointing down; dashes with ticks are ceiling ledges, with the ticks pointing to the lower ceiling. They were found by eye ([ledges.spec.json](ledges.spec.json)) and traced onto the pencil by [tools/ledges](../../../tools/ledges/) into [ledges.json](ledges.json). The image also marks five marks that look like ledges but were left out. The round side of the "GOES UP" alcove is a floor ledge and not a wall (Peter, 2026-12-27), so the wall outline has a closure there.

The floor detail is in [book37-page10-floor.jpg](book37-page10-floor.jpg): 8 areas, 34 single symbols, a breakdown block, two rows of flowstone and two flowstone mounds. It was read by eye ([floor.spec.json](floor.spec.json)) and checked and drawn by [tools/floor](../../../tools/floor/) into [floor.json](floor.json). Floor covered by one kind of mark is an area: water, mud (`clay`, since Therion has no mud area) and sand, with every mark seen in it listed as evidence. Bedrock `+` marks are points, one for each `+`. Mud dashes that stand among them are `clay` points, one for each cluster of dashes, because the symbol is three dashes itself. Peter checked the guesses on 2026-12-28; they are marked confirmed. The small rings at 133 and 134 are flowstone mounds. In red on the image are 5 marks that could not be read and were not added.

The plan sections, cross sections, ledges and floor detail together as one [scraps file](../../../docs/DATA_FORMAT.md) are in [book37-page10.scraps.json](../../surveys/CI124_knee_print/scraps/book37-page10.scraps.json), built by [tools/cavemap/build_scraps.py](../../../tools/cavemap/build_scraps.py) from `plan-sections.json`, `cross-sections.json`, `ledges.json`, `floor.json` and `text.spec.json`:

- 3 plan scraps with their wall lines (dashed walls as `wall` subtype `presumed`). The hand-placed closures across open passage ends and pencil gaps are walls with subtype `invisible`, and the pieces of each column have `outline: in`, so every scrap outline closes, as Therion needs.
- 8 cross-section scraps, each outline region as a closed wall, linked to its cut in the plan scrap.
- 29 ledges in the plan scraps (`floor-step`, `ceiling-step`), numbered as on the ledge image (`plan-1-l3` is ledge 3).
- The floor detail in the plan scraps, numbered as on the floor image (`plan-1-area2` is A2, `plan-2-p17` is P17).

- The text beside the plans, read by hand into [text.spec.json](text.spec.json): 5 text labels ("Goes up", "Airflow / Active infeeder, tight", "Too low", "Pinches", "Dig / Good air", with the capitals in sentence case) as `label` points and 5 question marks as `continuation` points (leads).

The survey info has the Therion survey id `CI124_knee_print` (first new station and passage name). The scale bar and north arrow are read by hand into `calibration.json` (37.6 px/m, north along the page grid, straight up), which the build script copies into `page.calibration`.

```
python tools/cavemap/build_scraps.py samples/annotation/book37-page10
python tools/cavemap/validate.py samples/annotation/book37-page10/book37-page10.scraps.json
```

This writes a working copy here, which git ignores. The finished file is in the [survey folder](../../surveys/CI124_knee_print/), which is the master copy: later edits are made there, and rebuilding does not change it.

Therion maps of the survey, made from that folder, are in [samples/exports/CI124_knee_print](../../exports/CI124_knee_print/): the plan ([PDF](../../exports/CI124_knee_print/CI124_knee_print.pdf), [preview](../../exports/CI124_knee_print/CI124_knee_print.png)) and the extended profile ([PDF](../../exports/CI124_knee_print/CI124_knee_print-extended.pdf), [preview](../../exports/CI124_knee_print/CI124_knee_print-extended.png)). The profiles are drawn on the next page, [book37-page11](../book37-page11/). Each shot's `extend` in [survey.json](survey.json) (left, right or vertical) was read from them with [tools/stations/profile_shots.py](../../../tools/stations/profile_shots.py).

Source: PEP survey book 37, page 10 of the scanned PDF (300 dpi greyscale scan of a two-page spread). This is the reference sample for the extraction stages described in [docs/ARCHITECTURE.md](../../../docs/ARCHITECTURE.md).

## Left page: survey notes

**Header (top):** cave and passage name, date and survey team.
- Here: "Calenturas: Knee Print Passage", 5/29/95.
- The team is listed by role: SK (sketcher), Inst (instruments) and Ch (chain/tape).

**Shot list (rest of the page):** one line per shot, giving the from station, to station, inclination, distance and azimuth.
- Here the columns are STA (from and to station), INC, DIST and AZ. Column order is not consistent across pages, so read it from the column headings.
- Station names are always one or more letters followed by a number (e.g. CI124, CV58).
- The letters are sometimes left out and have to be inferred from context. In this example, from CI127 onwards only the numbers are written.

Other things on this page that extraction will need to handle:
- A vertical shot (inclination -90) has no azimuth, shown as a dash.
- A shot to a non-station target ("Dive line"), with an approximate distance ("≈3m").
- Free-text notes, e.g. that station markers in the cave are mislabelled "BI-xx", and "Dive line at sump".

## Right page: sketch

**Top:** scale bar (5 m here; its format and position vary between pages). There is also a north arrow.

**Rest of the page:** plan views and cross sections.
- Plan views are the main passage outlines.
- Cross sections are the small passage profiles that lines through the passage centre point to. A cut is not drawn across the passage: there is a mark outside both walls. On one side a leader runs to the profile, and on the other a right-angle tick shows the viewing direction. A cut through a column gives a profile with several separate regions.

Features in this sketch:
- **Walls:** every plan view and cross section has its exterior walls drawn as a solid line.
- **Stations:** marked with simple dots and a nearby number (e.g. 125, or "CV58"). The dot can be hard to find: it may sit some way from the number (for "123, 124" it is on top of the pit mark in mid-passage; for "125" it is up and to the right), and stray pencil dots outside the passage can look like stations.
- **Ledges:** lines with tick marks pointing down the drop.
- **Water:** filled with diagonal lines (the sump at the top).
- **Floor fill:** the passage interior shows the floor type using standard symbols: dashes for mud, dots for sand and + marks for bedrock.
- **Walls:** the whole exterior outline of each plan view and cross section is wall.
- **Notes:** labels such as "GOES UP" and question marks for unexplored leads.

Symbol meanings follow the conventions in the [SACS cave symbols list](https://sacs.caves.org/resources/symbols-full.pdf).
