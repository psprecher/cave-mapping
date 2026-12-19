# Sample: Book 37, page 10

![Book 37 page 10](book37-page10.jpg)

An annotated copy with each feature numbered and boxed is in [book37-page10-annotated.jpg](book37-page10-annotated.jpg).

All 8 cross sections, with their cut lines, viewing directions and open-passage regions, are annotated in [book37-page10-cross-sections.jpg](book37-page10-cross-sections.jpg). The data is in [cross-sections.json](cross-sections.json), made from the hand-read [cross-sections.spec.json](cross-sections.spec.json) by [tools/cross_sections](../../tools/cross_sections/).

The 3 plan view passage sections are boxed and their open passage is filled in [book37-page10-plan-sections.jpg](book37-page10-plan-sections.jpg). Each box fits the drawn passage only (walls and interior features), without cross sections, labels or leaders. Columns are left unshaded, the red lines are the wall lines found (centre of each pencil wall and column outline, also stored as `walls` polylines in the JSON), the orange lines are hand-placed closures across open passage ends, and the blue lines are dashed walls traced by hand. The data is in [plan-sections.json](plan-sections.json), made from [plan-sections.spec.json](plan-sections.spec.json) by [tools/plan_sections](../../tools/plan_sections/).

The whole page as one [scraps file](../../docs/DATA_FORMAT.md) is [book37-page10.scraps.json](book37-page10.scraps.json). It is built by [tools/cavemap/build_scraps.py](../../tools/cavemap/build_scraps.py) from the files above, the ledges in [ledges.json](ledges.json) and the hand-read extras in [scraps.spec.json](scraps.spec.json):

- 3 plan scraps with their wall lines from `plan-sections.json` (dashed walls as `wall` subtype `presumed`; the closures used only for the fill are left out).
- 8 cross-section scraps, each outline region as a closed wall, linked to its cut in the plan scrap.
- 15 ledges as `floor-step` lines, found by the prototype [tools/ledges](../../tools/ledges/) (overlay: [book37-page10-ledges.jpg](book37-page10-ledges.jpg), arrows point to the tick side). It misses several ledges (the oval by 125, the 131 ledge, "Too Low") and some lines are walls or hatching, so they are all `unreviewed`.
- Stations, floor symbols, notes, leads and the sump, read by eye from the annotated image and the scan. Positions are rough and `unreviewed`. Station 123 and 124 share one dot (vertical shot). Dots for 129, 138 and 143 were not found, so those sit on their labels.

```
python tools/ledges/extract_ledges.py samples/book37-page10/book37-page10.jpg 1540 200 2800 2050 samples/book37-page10/ledges.json samples/book37-page10/book37-page10-ledges.jpg
python tools/cavemap/build_scraps.py samples/book37-page10
python tools/cavemap/validate.py samples/book37-page10/book37-page10.scraps.json
```

Source: PEP survey book 37, page 10 of the scanned PDF (300 dpi greyscale scan of a two-page spread). This is the reference sample for the extraction stages described in [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md).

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
