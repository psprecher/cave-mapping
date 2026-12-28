# cavemap archive format

Status: draft v0.1 (2026-12-23).

An archive keeps everything about one survey, or one cave, together: survey data, scraps and page images. It is a plain folder, or a zip of that folder. Tools accept either.

- A **survey archive** holds one survey: its centreline and all its drawings.
- A **cave archive** holds full copies of two or more connected surveys, and the data that connects them.

A cave with one survey needs no cave file: its survey archive is the whole cave. Tools treat it as a cave.

The files inside are described in [DATA_FORMAT.md](DATA_FORMAT.md). The model follows [Therion](https://github.com/therion/therion): each survey is a namespace of its own, and only the level above ties surveys together.

## Survey archive

`CI124_knee_print.survey.zip`, or the folder:

```
CI124_knee_print/
  CI124_knee_print.survey.json     survey info, shots, stations, joins, maps
  scraps/
    book37-page10.scraps.json      one file per page spread or imported sketch
    book37-page11.scraps.json
  pages/
    book37-page10.jpg              the scans the scraps were traced on
    book37-page11.jpg
  sources/                         optional: original files, such as a TopoDroid zip
  output/                          optional: finished maps, which can be rebuilt
```

A full example is [samples/surveys/CI124_knee_print](../samples/surveys/CI124_knee_print/).

## Cave archive

`Calenturas.cave.zip`, or the folder:

```
Calenturas/
  Calenturas.cave.json             cave info, equates, joins, maps
  surveys/
    CI124_knee_print/              a complete survey archive folder
    CV_main/
  output/                          optional: finished maps
```

To add a survey to a cave, copy its folder into `surveys/`. When a one-survey cave gets a second survey, make the cave folder and move the first survey's folder in unchanged.

## Separate surveys

Surveys that are not tied together yet can be kept side by side, each a complete survey archive folder, with no cave file:

```
surveys/
  CI124_knee_print/
  XX1_made_up/
```

This is a way to store them, not an archive of its own: check, zip and export each survey by itself. The annotator lists them all, from a folder or [a GitHub repository](../editor/README.md#surveys-on-github).

## Data components

| Component | Where | Therion |
|---|---|---|
| Survey info: id, title, date, team, notes | survey file | `survey`, `date`, `team` |
| Shots, splays, LRUD, units, declination | survey file | `centreline` |
| Station comments and flags | survey file | `station` |
| Fixed points (GPS) | survey file, `fixed` | `fix` |
| Plans, profiles, cross sections | `scraps/` | `.th2` files |
| Page images | `pages/` | `-sketch` |
| Joins and maps within a survey | survey file | `join`, `map` |
| Cave info and main entrance | cave file | Top `survey` |
| The same station in two surveys | cave file, `equates` | `equate` |
| Joins and maps across surveys | cave file | `join`, `map` |

Not stored, because they are rebuilt when needed: station positions, loop closure and passage fill.

## Rules

1. **One id.** The folder, the main file and the `id` in it have the same name: letters, digits and `_`, starting with a letter.
2. **The folders are the file list.** Every file in `scraps/` belongs to the survey, and every folder in `surveys/` to the cave. No list of files is kept, so none can be out of date.
3. **One survey per survey file** at the top level. It can have nested `surveys`, but the folders in `surveys/` are one level only.
4. **The survey file is the source of record for shots.** Every shot is in it, including those read off a page. A page's shots in its scraps file record what was written there. A page shot missing from the survey file is an error; one with other readings gives a note, and the survey file is used.
5. **Every scraps file names its survey** in `survey_ref`.
6. **A survey never refers to another survey.** It uses its own station names. Only the cave file names stations as `name@survey` and equates them. So every scraps file is in a survey, and a cave has none of its own.
7. **Equates are written out.** The same name in two surveys does not by itself make it the same station, also with [strict station names](#strict-station-names). Every survey must be connected to the rest by an equate, or have a fixed point: Therion refuses a cave with a loose survey, and `check` gives a note.
8. **Image paths are relative** (`../pages/book37-page10.jpg`) and stay inside the survey's folder. A page used by two surveys is copied into both. Only the pages used are kept, not whole notebook PDFs: an image's `source` can name the PDF and page.
9. **A zip holds exactly one folder,** the archive's. Hidden files are left out.

## The cave file

Schema: [cavemap-cave-0.1.schema.json](../schema/cavemap-cave-0.1.schema.json). `CV_main` is a made-up survey.

```json
{
  "format": "cavemap-cave",
  "version": "0.1",
  "id": "Calenturas",
  "title": "Calenturas",
  "entrance": "CV1@CV_main",
  "strict_stations": true,
  "equates": [["CV58@CI124_knee_print", "CV58@CV_main"]],
  "joins": [{ "scraps": ["book37-page10/plan-1@CI124_knee_print", "book36-page4/plan-2@CV_main"] }],
  "maps": [
    { "id": "main-plan", "projection": "plan",
      "levels": [["book36-page4/plan-2@CV_main"], ["book37-page10/plan-1@CI124_knee_print"]] }
  ]
}
```

Only `format`, `version`, `id` and `title` are required. `notes` and `meta` are as in the other files. A station in a nested survey is `name@nested.survey`.

### Strict station names

Many projects give every station in a cave its own name, so a name that appears in two surveys must be the same station. `"strict_stations": true` enforces that: every name used in more than one survey needs an equate, and `check` reports the ones without as errors. That catches both a forgotten equate and a name given out twice by mistake. Several equates in a row count, such as A to B and B to C.

New caves get `true`. Set it to `false`, or leave it out, when surveys reuse names, as TopoDroid surveys that each start at 0 do. Therion has no such setting; it only affects our check.

### Joins and maps

A scrap is named by its file, without `.scraps.json`, and its id: `book37-page10/plan-1`. Scrap ids are only unique within a file. In a cave file `@survey` follows.

- `joins`: two scraps whose nearest open ends meet.
- `maps`: scraps of one projection drawn together. `levels` go from the top down, for passages that cross. Without any maps, each projection is one map of all its scraps.

## Tools

[tools/cavemap/archive.py](../tools/cavemap/archive.py):

```
python tools/cavemap/archive.py check CI124_knee_print.survey.zip
python tools/cavemap/archive.py pack CI124_knee_print
python tools/cavemap/archive.py unpack CI124_knee_print.survey.zip
python tools/cavemap/archive.py create-cave out Calenturas CI124_knee_print.survey.zip CV_main.survey.zip
python tools/cavemap/archive.py create out page10.scraps.json page11.scraps.json
```

`create-cave` copies survey archives, folders or zips, into a new cave and lists the equates that are missing, ready to paste into the cave file. `--reuse-stations` turns strict station names off.

`pack` includes everything, so the zip can give away where a cave is. `pack --no-locations` leaves out fixed points, a survey's `location`, `sources/` and `output/`. It cannot see a location written in notes, comments or on a scan, so check those before sharing.

`create` makes a survey archive from loose files, which stay as they are. Without a survey file it makes one from the shots and survey info read off the pages.

| Tool | Survey archive, folder or zip | Cave archive |
|---|---|---|
| `archive.py`, `validate.py` | Yes | Yes |
| Therion export | Yes | Not yet |
| [TopoDroid import](../tools/topodroid/) | Writes one, as a folder | |
| [Annotator](../editor/README.md#survey-archives) | Yes. It also opens scraps files directly. | Opens and edits the sketches of its surveys. It does not edit the cave file. |

## Possible extensions

- Drawings that span surveys, such as a junction room sketched with stations from both. A possible extension is a `scraps/` folder (and `pages/`) in the cave itself, whose drawings name stations as `name@survey`. Therion does the same: a `.th2` file read in at the cave level can use the stations of every survey below it. Until a drawing needs this, each scraps file belongs to one survey.
- Maps made of other maps, and joining single walls by hand, as Therion can.
- Exploration dates and teams, instrument calibration, copyright, surface terrain, photos and 3D scan meshes.
