# cavemap data format

Status: draft v0.1 (2026-12-22). The scraps file is specified in full. The survey file has a schema since the TopoDroid importer was built, and may still change when other survey databases are added.

This is how cave-mapping stores digitized sketches. It follows the model of [Therion](https://github.com/therion/therion): survey data and drawings live in separate files, drawings are split into **scraps** made of points, lines and areas, and scraps are tied to the survey through station names. Symbol names are Therion's. The files are JSON instead of Therion's text syntax, and they also record things Therion does not: the source scan, where each item came from, and whether a person has checked it.

Export to Therion is built ([tools/therion](../tools/therion/)). Import from [TopoDroid](https://github.com/marcocorvi/topodroid) is built too ([tools/topodroid](../tools/topodroid/)). Import from Therion and export to TopoDroid are planned but not built yet. The [conversion notes](#conversion-notes) below say how each part is expected to map.

## Files

| File | Therion equivalent | Holds | How many |
|---|---|---|---|
| `<page>.scraps.json` | `.th2` | Everything traced from one scanned page spread, or one imported sketch | One per page spread, or per TopoDroid sketch (its plan and profile together) |
| `<name>.survey.json` | `.th` with `survey` and `centreline` | Centreline data, usually imported from a survey database | One per survey or per import |
| `<cave>.cave.json` | The top survey, with its `equate`, `join` and `map` | What connects the surveys of a cave | One per cave with two or more surveys |

How these files and the scans are kept together, as a folder or a zip for one survey or a whole cave, is in [ARCHIVE_FORMAT.md](ARCHIVE_FORMAT.md). It also describes the cave file.

The survey file is the source of record for shots: every shot is in it, including the ones read off a scanned page. A scraps file may also hold the shots written on its own page, if someone annotates them. Those are a record of what was written there. When the two disagree, the survey file is used for the map.

Schemas live in [schema/](../schema/). Validate a file with:

```
pip install -r tools/cavemap/requirements.txt
python tools/cavemap/validate.py path/to/file.scraps.json path/to/file.survey.json
```

The validator picks the JSON Schema by the file's `format`, and then checks what a schema cannot: unique ids, area borders, cut targets, image references and station names.

## Scraps file

Example: [schema/examples/book37-page10-excerpt.scraps.json](../schema/examples/book37-page10-excerpt.scraps.json), a small piece of Book 37 page 10 with one plan scrap, one cross section and the cut linking them.

### Top level

```json
{
  "format": "cavemap-scraps",
  "version": "0.1",
  "survey_ref": "north.crystal",
  "page": { },
  "scraps": [ ],
  "survey": null,
  "survey_info": { },
  "meta": { }
}
```

| Key | Required | Meaning |
|---|---|---|
| `format` | yes | Always `cavemap-scraps`. |
| `version` | yes | Schema version, `0.1`. |
| `survey_ref` | no | The survey that unqualified station names belong to, as a Therion survey path. A page with sketches but no shots of its own (a profile page) names the shots page's `survey_info.id` here. |
| `source` | no | The file this one was imported from: `kind`, `file`, `sha256`, `version` of the program that wrote it, `exported` and `imported` dates. |
| `page` | no | The scanned page spread. Absent when the scraps have no scan behind them, such as a TopoDroid import. |
| `scraps` | yes | The drawings. |
| `survey` | no | Shots read off this page, if annotated. `null` or absent otherwise. |
| `survey_info` | no | Title, date, team and notes of the survey, as written on the page. At most one per file. |
| `meta` | no | Provenance for the file as a whole. |

### Page, images and calibration

```json
"page": {
  "id": "book37-page10",
  "title": "Book 37, page 10",
  "number": "37-17",
  "number_on_second_page": true,
  "images": [{ "id": "scan", "path": "book37-page10.jpg", "sha256": "…", "width": 2880, "height": 2256 }],
  "calibration": [{ "image": "scan", "px_per_m": 92.4, "north_deg": null,
                    "scale_bar": { "from": [2310, 140], "to": [2772, 140], "length": 5, "unit": "m" } }]
}
```

- `number`: the page number as written in the notebook, kept as text (`37-17`). A scan is usually a two-page spread: by convention the number is the first page's, and when only the second page is numbered, that number is used and `number_on_second_page` is `true`. Absent when neither page is numbered.
- `images`: the scans of this spread. `path` is relative to the scraps file. `sha256` lets a tool notice when a scan was replaced.
  `source` optionally says which file and page the image was taken from: `{ "file": "Book 37.pdf", "page": 11 }`.
- `calibration`: one entry per image. `px_per_m` turns pixels into metres; it is absent until the scale has been measured. `north_deg` is the direction of north, clockwise from page up, or `null` when the page has no north arrow. A plan scrap can have its own `north_deg`, which wins. `scale_bar` records the bar it was measured from, and `north_arrow` (`from` tail, `to` head) the arrow north was measured from.

### Scraps

A scrap is one connected drawing in one view, the same as a Therion scrap. On Book 37 page 10, each of the three plan sections and each of the eight cross sections is one scrap.

```json
{
  "id": "plan-2",
  "title": "130 to 137",
  "projection": "plan",
  "frame": { "kind": "image", "image": "scan" },
  "north_deg": 0,
  "bbox": [1618, 940, 2528, 1301],
  "stations": [],
  "lines": [],
  "areas": [],
  "points": [],
  "cuts": []
}
```

- `projection`: `plan`, `elevation` (projected profile), `extended` (extended profile) or `cross-section` (Therion's `none`).
  Profiles are taken to be extended (unrolled) unless known otherwise. The annotation tools do not trace projected profiles yet; they note them for a person to look at.
- `north_deg`: plans on a scan only, the direction of north on this drawing, clockwise from page up. When it is absent, the page's `calibration` north applies. It is set per scrap because each page of a spread can sit at a slightly different angle in the scan, and a sketcher can turn the notebook between drawings.
- `up_deg`: profiles only, the direction of up on the drawing, clockwise from page up (default 0). It normally follows the page grid, including the scan's slight tilt (`0.7`), or that plus a multiple of 90. It takes the place of north, which only plans have.
- `frame`: the coordinate system of everything in the scrap.
  - `{"kind": "image", "image": "scan"}`: pixels of that scan, origin top-left, x right, y down. This is the normal case, so geometry can be drawn straight back over the scan.
  - `{"kind": "local", "unit": "m"}`: real-world units, y up, for scraps with no scan, such as imports. `north_deg` (clockwise from +y, default 0) gives north. The origin can be any point: a TopoDroid sketch has its start station at `[0, 0]`. Two local scraps line up only through their stations, never by comparing coordinates.
- `bbox`: `[x0, y0, x1, y1]` around the drawn passage only, without labels or leaders.

All coordinates are `[x, y]` pairs in the scrap's frame.

### Stations

```json
{ "id": "st-127", "name": "CI127", "at": [2950, 760] }
```

Where a survey station sits on the drawing. These anchors are what fit the scrap to the survey later. `at` is the station mark itself, which is not always next to its number. `name` is the full name, with the letters that are often left out on the page, and can be qualified Therion-style (`CI127@north.crystal`) when it belongs to a survey other than `survey_ref`.

Two optional keys record the writing itself: `label_at`, the middle of the written label, and `label_text`, the label as written (`127`). They are left out by default, and the full name is then drawn next to the mark.

### Lines

```json
{ "id": "L12", "type": "wall", "subtype": "presumed", "closed": false,
  "points": [[2410, 512], [2433, 530], [2470, 541]] }
```

- `type`: a Therion line type (see [symbols](#symbols)) or a `cm:` extension.
- `subtype`: optional Therion subtype, for example `presumed`, `underlying` or `overlying` for walls.
- `closed`: `true` for a loop, such as a column outline.
- `outline`: the line's part in the scrap outline, as Therion's `-outline`. `out` (the default for walls) bounds the passage, `in` cuts a hole in it, such as a column, and `none` (the default for other lines) is not part of it. Therion chains the `out` walls end to end into the passage outline and the `in` walls into holes, closing each chain with a straight line, so every piece of a column, solid or dashed, needs `in`.
- `points`: a polyline with at least two points. Curves are not supported in v0.1.
- Direction matters for lines with ticks (`pit`, `floor-step`, `ceiling-step` and others): the ticks sit on the **left** as seen on the page when following the points in order. This matches Therion's rendering (ticks drawn at 90° counter-clockwise from the line direction in its y-up map), so converters do not need to reverse lines. The exceptions are `ceiling-step` and `chimney`, with the ticks on the **right**, as TopoDroid draws them. Therion's UIS symbols do the same for `ceiling-step`, but its default ones have them on the left, so the Therion export asks for the UIS set.

### Areas

```json
{ "id": "A3", "type": "water", "border": ["L40", "L41"] }
```

An area is bounded by lines of the same scrap, listed by id, as in Therion. Lines that only bound an area and should not be drawn use type `border` with subtype `invisible`.

The filled open passage that our fill tools compute is not stored. It is rebuilt from the walls whenever it is needed.

### Points

```json
{ "id": "P7", "type": "clay", "at": [2620, 700] }
{ "id": "P8", "type": "label", "at": [2700, 300], "text": "Airflow" }
```

- `type`: a Therion point type or a `cm:` extension.
- Optional: `subtype`, `orientation_deg` (clockwise from page up), `size` (`xs` to `xl`) and `text` (for `label`, `remark`, `height` and similar). For a `label`, `at` is the middle of the text, as in Therion's default alignment, and a newline in `text` starts a new line. `height`, `passage-height` and `altitude` hold the value as in Therion's `-value`, without its brackets (`+5`, `40? ft`, `+2 -1`), and `date` an ISO date.

### Cross-section cuts

```json
{ "id": "cut-1", "from": [1592, 1037], "to": [1727, 950], "look": "left", "section": "xs-1", "tick": [1575, 1015] }
```

A cut sits in a plan or profile scrap and links to the cross-section scrap drawn for it. It runs across the passage from `from` to `to`. `look` says which way the cross section is viewed: towards the left or right of `from` → `to`, as seen on the page. `tick` optionally keeps the tip of the sketcher's view tick as traced.

`section_at` optionally says where the middle of the cross section goes on the map, in the cut's own scrap. It is for scraps without a scan, where the cross section has a frame of its own. On a scan it is not needed, because the section is drawn on the page.

### Provenance: `meta`

Any item (and the file, page, calibration and survey block) can carry a `meta` object:

```json
"meta": { "origin": "auto", "tool": "tools/plan_sections", "confidence": 0.72, "review": "unreviewed", "note": "wall gap closed by hand" }
```

| Key | Values |
|---|---|
| `origin` | `auto` (found by a tool), `manual` (drawn or corrected by a person), `imported` (from another format), `page` (read off the scan, for survey data) |
| `tool` | Tool name and version that made or last changed the item |
| `confidence` | 0 to 1, for automatic results |
| `review` | `unreviewed`, `confirmed` or `rejected` |
| `note` | Free text |

Automatic and manual work share one file. Re-running an extraction tool replaces only items with `origin: auto` that are still `unreviewed`. A `rejected` item stays in the file, so a re-run does not bring back something a person already removed.

An item is **uncertain** (a guess to check) when its `confidence` is under 0.5 or its `note` starts with "Uncertain", and it is not `confirmed`. Tools and people mark guesses this way, such as a station placed where the shots put it because no dot was found.

### Survey block (optional)

```json
"survey": {
  "units": { "length": "m", "angle": "deg" },
  "shots": [
    { "id": "s1", "from": "CI126", "to": "CI127", "length": 3.42, "azimuth": 212, "inclination": -8,
      "source": { "image": "scan", "bbox": [120, 840, 980, 880] }, "meta": { "origin": "page" } }
  ]
}
```

Shots written on this page, when someone annotates them. A shot with no `to`, or with the `splay` flag, is a splay. `source.bbox` is where the shot is written on the scan, as `[x0, y0, x1, y1]` around the whole row (stations, readings and notes). Only `from` is required: `length`, `azimuth` and `inclination` are left out when nothing is written (the azimuth of a vertical shot), it can't be read, or it hasn't been typed in yet. An approximate reading (`≈3m`) gets the `approximate` flag. Notes written with the shot go in `comment`.

`extend` (`left`, `right` or `vertical`) says which way the shot runs in the extended profile, from its from-station, as the sketch shows it. It is Therion's `extend`, and TopoDroid's left/right/vertical shot marks. It is read from the profile drawings, not from the shot list, and left out for a shot no profile shows. It belongs to the shot, so it is stored with the shots even when the profile is on another page.

This block will follow the survey file's shot format once that is final.

### Survey info (optional)

```json
"survey_info": {
  "id": "CI124_knee_print",
  "title": "Calenturas: Knee Print Passage",
  "date": "1995-05-29",
  "team": [{ "name": "B. Luke", "roles": ["sketch"] }, { "name": "C. Sawas", "roles": ["instruments"] }, { "name": "J. Horton", "roles": ["tape"] }],
  "notes": "Station markers in many cases are mislabelled \"BI-xx\".",
  "source": { "image": "scan", "bbox": [300, 160, 1460, 400] },
  "meta": { "origin": "page" }
}
```

The survey this page belongs to, usually written at the top of the shot list. There is at most one per file. All keys are optional. `id` is the survey's Therion name, made from the full name of the first station the survey set (not a tie-in station, which an earlier survey set) and the passage name from the title in lower case with words joined by `_`, leaving out the cave name and a closing generic word such as "Passage": `CI124_knee_print`. It is letters, digits and `_` only. `date` is ISO 8601, or as much of it as is known (`1995` or `1995-05`); a date written `5/29/95` is month first. `team` lists the surveyors with their roles, written out in full (`SK` is `sketch`, `Inst` `instruments`, `Ch` (chain) `tape`, `Bk` `book`). `notes` holds notes about the survey as a whole. `source.bbox` is where it is written on the scan. It replaces the `cave`, `date` and `team` keys `page` had in earlier drafts.

### Ids, extensions and versions

- Every `id` is unique within the file and never reused, so edits and links stay stable.
- Keys starting with `x-` are allowed on any object, for experiments and tool-specific data. Other unknown keys are errors.
- Types starting with `cm:` are cavemap extensions, like Therion's `u:` user types. Converters export them as `u:` types.
- Minor versions only add optional fields, so a v0.1 file stays valid under v0.2.

## Symbols

Types use Therion's names. The schema lists every Therion point, line and area type (from Therion's `thpoint.h`, `thline.h` and `tharea.h`). This table maps the features on our sketches, using the [SACS symbol list](https://sacs.caves.org/resources/symbols-full.pdf) names, to those types. Derek Bristol's [Cave Sketch Symbol Sheet](https://static1.squarespace.com/static/5d2f9f3650b8c90001ec831c/t/5e03d7ed3c0d2457768679e4/1577310190577/Cave+Sketch+Symbol+Sheet.pdf) (from [derekbristol.com/survey-efficiency](https://www.derekbristol.com/survey-efficiency)) is another reference for how these are drawn.

| Sketch feature | Kind | cavemap type | Notes |
|---|---|---|---|
| Passage wall (solid) | line | `wall` | |
| Presumed wall (dashed) | line | `wall`, subtype `presumed` | Dashed lines are assumed to be passage walls. |
| Wall made of breakdown blocks | line | `wall`, subtype `blocks` | The passage is on the left of the line direction. |
| Underlying / overlying passage | line | `wall`, subtype `underlying` / `overlying` | |
| Column (empty closed outline) | line | `wall`, `closed: true`, `outline: in` | A column is an outline with nothing inside. When it is drawn in pieces, each piece has `outline: in`. |
| Closure (open passage end, gap in the pencil) | line | `wall`, subtype `invisible` | Not drawn. Closes the scrap outline where the sketch leaves it open, so the passage can be filled. |
| Breakdown block (closed outline with floor symbol inside) | line | `rock-border`, `closed: true` | |
| Breakdown / boulders | point or area | `blocks` | |
| Ledge or small drop (ticks pointing down) | line | `floor-step` | Ticks on the left of the line direction. |
| Pit or larger drop | line | `floor-step`, `closed: true` | Peter (2026-12-19): a pit is a closed ledge loop, drawn counter-clockwise on the page so the ticks point in. Therion's `pit` type stays valid for imports. |
| Ceiling step / ceiling ledge (dashes, each with a tick) | line | `ceiling-step` | The lower ceiling is on the right of the line direction, and the ticks point to it, so out of a dome (Peter, 2026-12-27; Derek Bristol's sheet draws domes this way too). A dome is a closed one that runs counter-clockwise on the page. |
| Slope | line | `slope` | The top edge; downhill on the left of the line direction. |
| Edge inside a breakdown block | line | `rock-edge` | |
| Arrow, such as from a note to its spot | line | `arrow` | Points at the last point. |
| Water (hatched pool, lake) | area | `water` | Bounded by its edge lines. |
| Sump | area | `sump` | |
| Stream | line | `water-flow` | |
| Water flow direction | point | `water-flow` | `orientation_deg` gives the direction. |
| Drip | point | `water-drip` | |
| Sand (dots) | point | `sand` | Area `sand` for a bounded patch. |
| Mud or clay (dashes) | point | `clay` | Area `clay` for a bounded patch. One type for both, as in TopoDroid (Peter, 2026-12-27). Therion's `mud` point stays valid in older files, and is drawn and exported as `clay`. |
| Bedrock floor (+) | point | `bedrock` | |
| Gravel / cobbles | point or area | `pebbles` | |
| Flowstone (wavy lines) | point, line or area | `flowstone` | |
| Stalactite / stalagmite / column formation | point | `stalactite` / `stalagmite` / `pillar` | |
| Air flow | point | `air-draught` | |
| Ceiling height | point | `height` | Value in `text`. |
| Passage height | point | `passage-height` | |
| Entrance | point | `entrance` | |
| Lead, "goes", "?" | point | `continuation` | |
| Text note | point | `label` or `remark` | |
| General pencil annotation | line | `cm:pencil` | Notes, leaders and marks with no cave meaning. Exported to Therion as `u:pencil`. |
| Survey station | station anchor | `stations[]` | Not a point, so the label position can be kept. |
| Survey shot drawn on the sketch | line | `survey` | |
| Cross-section cut | cut | `cuts[]` | Exported as Therion `line section`. |
| Scale bar | page | `page.calibration[].scale_bar` | |
| North arrow | page | `page.calibration[].north_deg` | A plan scrap can have its own `north_deg`. |

## Conversion notes

The Therion column is built for export by [tools/therion](../tools/therion/), and the TopoDroid column for import by [tools/topodroid](../tools/topodroid/). Their READMEs have more detail.

| cavemap | Therion | TopoDroid |
|---|---|---|
| Survey file | `.th` file | `survey.sql` |
| Scraps file | `.th2` file | One sketch: `<name>p.tdr` and `<name>s.tdr` |
| Shot `extend` | `extend left` / `right` / `vertical` before the shot | Left/right/vertical of the shot |
| `north_deg`, `up_deg` | Not needed: the scrap is fitted through its stations | Not stored |
| `scrap` | `scrap <id> -projection plan` (`extended`, `elevation` the same; `cross-section` → `none`) | Plot of the matching view |
| `frame: image` + `calibration` | Coordinates with y flipped, and `-scale` from `px_per_m` | Scene units, 20 per metre |
| `frame: local` | Coordinates in cm, with `-scale` | Plot coordinates |
| `page.images` | `-sketch <image> <x> <y>` on the scrap | Not stored |
| `stations[]` | `point x y station -name <name>` | Station names on the plot |
| `lines[]` | `line <type> -subtype <subtype>` … `endline` (`-close on` when closed) | Line path, same type name |
| `areas[]` | `area <type>` with border line ids | Area path |
| `points[]` | `point x y <type>` with `-orientation`, `-text` | Point path, same type name |
| `cuts[]` | `line section` plus `point section -scrap <id>`, at `section_at` if given | Section line, its section point and the x-section plot |
| `cm:` types | `u:` types (only `cm:pencil` so far) | `cm:pencil` is a `user` line; other symbols Therion does not have |
| `survey_info` | `survey <id> -title`, and `date` and `team` in its `centreline` | Survey title, date and team |
| `outline` | `-outline in` / `out` / `none` | The line's outline setting |
| Shot `readings` | Not exported: the shot has their mean | The repeated shots of a leg |
| `meta` | `#` comments | Not stored |

## Survey file

A survey file holds centreline data for one or more surveys, independent of any drawing, following Therion's `survey` and `centreline` blocks and TopoDroid's shot table. Station and survey naming follows Therion: station names are local to a survey, surveys can nest (`surveys` inside a survey), and a station in another survey is written `name@survey.parent`.

```json
{
  "format": "cavemap-survey",
  "version": "0.1",
  "source": { "kind": "topodroid", "file": "Crystal_north.zip", "sha256": "…", "version": "6.2.4", "exported": "2024-03-10" },
  "surveys": [
    {
      "id": "Crystal_north",
      "title": "Crystal Cave, north branch",
      "date": "2024-03-09",
      "team": [{ "name": "…", "roles": ["tape", "book"] }],
      "notes": "High water.",
      "units": { "length": "m", "azimuth": "deg", "inclination": "deg" },
      "declination": { "value": null },
      "stations": [{ "name": "CI127", "comment": "on breakdown" }],
      "shots": [
        { "id": "s1", "from": "CI126", "to": "CI127", "length": 3.42, "azimuth": 212, "inclination": -8,
          "readings": [{ "length": 3.42, "azimuth": 211.9, "inclination": -8 },
                       { "length": 3.42, "azimuth": 212.1, "inclination": -8 }],
          "backsight": { "azimuth": 32, "inclination": 8 }, "extend": "right" },
        { "id": "s2", "from": "CI127", "length": 1.10, "azimuth": 300, "inclination": 0, "flags": ["splay"] }
      ],
      "lrud": [{ "station": "CI127", "left": 1.2, "right": 0.8, "up": 2.0, "down": 0.3 }],
      "fixed": [{ "station": "CI126", "longitude": 0.0, "latitude": 0.0, "altitude": 312 }]
    }
  ]
}
```

- `id`, `title`, `date`, `team` and `notes` are the same as in a scraps file's [survey info](#survey-info-optional). Scraps files name the `id` in `survey_ref`; tools look for that survey in the `*.survey.json` files beside them.
- `location` (optional): where the cave is, in words to print on the map, such as "Example County, TX". It gives away roughly where the cave is, so `archive.py pack --no-locations` leaves it out.
- Values are in the declared units, as measured: declination is not applied. `declination.value` is what to add to get true north, or `null` when it is not known. North is then magnetic north. `auto: true` asks for it to be worked out from the date and place.
- `shots` are written as in the scraps file's [survey block](#survey-block-optional), without `source`. Shot flags follow Therion: `splay`, `duplicate`, `surface`, `approximate`.
- `readings`: a leg measured more than once, as laser instruments do to confirm it. All readings are kept, and the shot's own values are their mean. The mean is taken of the shots as vectors, because averaging angles goes wrong around north and on steep shots.
- `extend` can also be `ignore` (left out when the profile is unrolled, to choose where a loop opens) or `hide`, as in Therion.
- `stations` lists only stations there is something to say about. The rest are known from the shots. `flags` are Therion's station flags, such as `entrance` or `continuation` (a lead).
- `equates` here are for nested surveys. Surveys in separate files are equated in the [cave file](ARCHIVE_FORMAT.md#the-cave-file).
- `joins` and `maps` say which scraps of this survey meet and which are drawn together, written as in the [cave file](ARCHIVE_FORMAT.md#joins-and-maps) but without `@survey`.
- `fixed`: stations with a known position. Degrees are WGS84, `altitude` is metres above sea level and `ellipsoid_height` above the ellipsoid. These give away where a cave is, so check before sharing the file.

## Not decided yet

- Which survey databases to import from after TopoDroid.
- Whether to keep instrument data (roll, magnetic field, dip, time) for checking shots. For now it stays in the imported file.
