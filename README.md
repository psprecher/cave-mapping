# cave-mapping

Tools to semi-automatically build digital cave maps from scanned, hand-drawn survey sketches combined with survey data (distance, azimuth, inclination between stations).

Planned pipeline: ingest scans, extract lines and features, review and edit, pair with survey data, compose and render joined PDF maps, and later 3D models for web and mobile.

The sketch editor runs in the browser at <https://psprecher.github.io/cave-mapping/> ([about it](editor/README.md)).

Status: early, but usable from survey to PDF map (see [Workflows](#workflows)). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the high-level architecture and background, and [docs/DATA_FORMAT.md](docs/DATA_FORMAT.md) for the JSON format of digitized sketches (scraps files) and survey data, and [docs/ARCHIVE_FORMAT.md](docs/ARCHIVE_FORMAT.md) for how a survey or a whole cave is kept as one folder or zip.

## Workflows

**TopoDroid survey to PDF map.** Import a TopoDroid zip, tidy the sketches in the editor, and let Therion draw the plan, the extended profile and a combined sheet. Step by step: [docs/TOPODROID_TO_THERION.md](docs/TOPODROID_TO_THERION.md). In short:

```
python3 tools/topodroid/import_topodroid.py My_Cave.zip
python3 tools/therion/export_therion.py My_Cave --run --png --combined
```

**Scanned sketch to PDF map.** Trace a scanned page in the [editor](editor/README.md): walls, features, stations, shots, scale and north. Or have Claude Code make a first version with the [annotate-page skill](.claude/skills/annotate-page/SKILL.md), and correct it in the editor. Then put the pages in a survey archive and export it the same way (`--combined` is for surveys with both a plan and a profile). The [sample survey](samples/README.md) was made like this:

```
python3 tools/cavemap/archive.py create surveys page10.scraps.json page11.scraps.json
python3 tools/therion/export_therion.py surveys/<survey id> --run --png --combined
```

**View and edit in the browser.** Open a scan, a sketch, or a whole survey as a folder or zip, in the [online editor](https://psprecher.github.io/cave-mapping/), also on a phone. Files stay on your device. Press **Example** to try it.

**Keep and share surveys.** [archive.py](docs/ARCHIVE_FORMAT.md#tools) checks a survey, zips it (`pack --no-locations` leaves out GPS points and the location), and joins several surveys into one cave. A joined cave can't be exported to a map yet.

Not built yet: finding lines and features in a scan without an assistant or tracing by hand, and 3D models.

## References

- [SACS cave map symbols](https://sacs.caves.org/resources/symbols-full.pdf): the full list of cave symbols used in sketches.
- [Cave Sketch Symbol Sheet](https://static1.squarespace.com/static/5d2f9f3650b8c90001ec831c/t/5e03d7ed3c0d2457768679e4/1577310190577/Cave+Sketch+Symbol+Sheet.pdf) by Derek Bristol (from [derekbristol.com/survey-efficiency](https://www.derekbristol.com/survey-efficiency)): a one-page cheat sheet of sketch symbols.
- [Therion](https://github.com/therion/therion) and [TopoDroid](https://github.com/marcocorvi/topodroid): open-source cave surveying tools we draw ideas from. Annotations will be stored in one of their formats, or one close to them.
- [samples/](samples/README.md): a complete sample survey, its exports, and how the scanned pages were annotated: [Book 37, page 10](samples/annotation/book37-page10/README.md) (plans), its profiles on [page 11](samples/annotation/book37-page11/README.md) and [Book 47, page 30](samples/annotation/book47-page30/README.md).

## Tools

- [tools/cross_sections/](tools/cross_sections/): annotate the cross sections on a scanned page (profile regions, boxes and directional cut lines) from a spec of hand-read marks. The steps are in the [annotate-cross-sections skill](.claude/skills/annotate-cross-sections/SKILL.md).
- [tools/cavemap/](tools/cavemap/): `validate.py` checks scraps, survey and cave files against their [schemas](schema/), `archive.py` checks, zips, unzips and creates [survey and cave archives](docs/ARCHIVE_FORMAT.md), and `preview_local.py` draws imported scraps, which have no scan, as an SVG.
- [tools/topodroid/](tools/topodroid/): import a TopoDroid survey zip as a [survey archive](docs/ARCHIVE_FORMAT.md): a survey file and one scraps file per sketch.
- [tools/therion/](tools/therion/): export a survey archive as a [Therion](https://therion.speleo.sk/) project and PDF maps.
