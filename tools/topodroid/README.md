# TopoDroid import

[import_topodroid.py](import_topodroid.py) turns a [TopoDroid](https://github.com/marcocorvi/topodroid) survey zip into a cavemap [survey archive](../../docs/ARCHIVE_FORMAT.md). It uses only the Python standard library. For the whole way from a zip to a finished map, see [From a TopoDroid survey to a Therion map](../../docs/TOPODROID_TO_THERION.md).

```
python tools/topodroid/import_topodroid.py My_Cave.zip
python tools/cavemap/archive.py check My_Cave
python tools/cavemap/preview_local.py My_Cave/scraps/My_Cave-Main.scraps.json --survey My_Cave/My_Cave.survey.json
```

The output is a folder named after the survey, next to the zip (or in the folder given with `-o`):

| Output | Holds |
|---|---|
| `My_Cave/My_Cave.survey.json` | The survey: title, date, team, notes, declination, legs, splays, station comments and GPS fixes |
| `My_Cave/scraps/My_Cave-Main.scraps.json` | One per TopoDroid sketch, with its plan and extended profile as two scraps, `Main-plan` and `Main-extended`, and one more scrap for each cross section cut across them (`xx0`, `xx1`, …) |
| `My_Cave/sources/My_Cave.zip` | A copy of the export. It can hold positions and the names of people and devices, so check before sharing the archive; `archive.py pack --no-locations` leaves it out. |

The last command draws an SVG to check the import by eye. To edit the scraps, open their folder in the [annotator](../../editor/), which draws each one on its own sheet with a metre grid.

An import does not overwrite earlier files unless told to with `--force`, because the scraps may have been edited since. What was left out or looks wrong is printed as a `note:`.

To make a map with [Therion](../therion/): `python tools/therion/export_therion.py My_Cave --run`. To zip the archive: `python tools/cavemap/archive.py pack My_Cave`.

Imports made before survey archives have all their files in one folder. This turns one into an archive, with any edits kept: `python tools/cavemap/archive.py create new_folder My_Cave/*.json`.

## Why it is split this way

- **Shots live only in the survey file.** TopoDroid is the survey database here, so the scraps files have no `survey` block. They name the survey in `survey_ref`, and are tied to it by their station names.
- **One scraps file per sketch**, not per zip. A TopoDroid sketch is a plan and a profile drawn from the same start station. Another sketch has another start station, so its coordinates do not line up with the first one's.
- **A cross section is in the file of the sketch that cuts it**, because a cut and its section must be in the same file.
- **Coordinates stay as drawn**, in metres from the start station, y up. Nothing is fitted or moved.

## How the zip is read

| TopoDroid | cavemap |
|---|---|
| `survey.sql`, `surveys` row | The survey. Declination 1080 means not set, and becomes `null`. |
| Shot with two stations | A leg. The readings that follow it without stations go in `readings`, and the leg is their mean, taken as vectors as TopoDroid does. |
| Shot with one station | A splay (turned around when it has only a to-station) |
| Extend -1, 0, 1, 2, 3 | `left`, `vertical`, `right`, `ignore`, `hide`. Not written for splays. |
| `<sketch>p.tdr`, `<sketch>s.tdr` | The `plan` and the `extended` scrap |
| Scene units, 20 per metre, y down, start station at (100, 120) | Metres, y up, start station at (0, 0) |
| Stations stored with the drawing | `stations`. Placed from the shots when the drawing has none. |
| `section` line with `-id xx0` | The cut `cut-xx0`. It looks to the side that the section's azimuth points to. |
| `section` point with `-scrap …-xx0` | The cut's `section_at`, moved to the middle of the section: TopoDroid puts the section's own origin on the point. |
| `xx0.tdr` | A `cross-section` scrap in metres. Its stations are the ends of the leg it cuts, seen along the view. |
| Symbol names | The same Therion type. `wall:presumed` is type `wall`, subtype `presumed`. Others become `cm:` types. |
| `user` line (no symbol chosen) | `cm:pencil` |
| Reversed line | Its points in reverse order, so the ticks stay on the left |
| `ceiling-step` line | Its points in reverse order (not when it is reversed): TopoDroid draws these ticks on the right, so they stay where they were drawn. They should point to the lower ceiling. |
| `chimney` line | As drawn. TopoDroid has its ticks on the right, inside a loop drawn clockwise. Changed to `ceiling-step`, the ticks point the other way, out of the loop to the lower ceiling. |
| Bezier curve | Short straight pieces |
| Area | An area and its closed `border` line |

The `.tdr` layout follows the `loadDataStream` methods in TopoDroid's source; no code is copied (TopoDroid is GPL-3).

Every drawing's stations are compared with where the shots put them, and any that are more than 0.1 m off are reported. This happens when shots were changed after the sketch was drawn. For a cross section, it also says when another station fits, because the leg was renamed.

## Limits

- Projected profiles and cross sections at a station (not cut by a section line) are reported and left out. They need a sample export to build against. So do sections cut across a profile, which are imported but have not been seen in a sample.
- Photos, audio notes, sensor readings, layers and each shot's instrument data (roll, magnetic field, dip, time) are not imported.
- TopoDroid stores every station inside a drawing's bounding box, so a scrap can list stations of a nearby passage that it does not show.
- Handwritten words are strokes in TopoDroid, so they come in as `cm:pencil` lines, not as text.
- Diving-mode surveys, and drawings from TopoDroid 4.1.160 or older, are refused. Only exports from 5.1.40 and 6.2.4 have been tried; points, areas, curves and newer versions are tested only on made-up files.

Tests: `python -m unittest discover tools/topodroid`
