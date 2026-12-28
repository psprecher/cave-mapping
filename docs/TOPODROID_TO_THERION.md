# From a TopoDroid survey to a Therion map

How to turn a survey sketched in [TopoDroid](https://github.com/marcocorvi/topodroid) into PDF maps drawn by [Therion](https://therion.speleo.sk/): a plan, an extended profile, and one sheet with both. `My_Cave` stands for your survey's name.

The references for each step are [tools/topodroid](../tools/topodroid/README.md), [the editor](../editor/README.md) and [tools/therion](../tools/therion/README.md).

## You need

- This repo and Python 3.9 or later. Nothing to `pip install`.
- For the PDFs, Therion on Ubuntu, or Ubuntu in WSL on Windows (your `C:` drive is `/mnt/c` there): `sudo apt install therion poppler-utils`. We use Ubuntu 24.04 with Therion 6.2.0.
- Chrome or Edge for the editor, which can then save straight into your folder.

To check the setup without a survey of your own, run step 4 on the sample: `python3 tools/therion/export_therion.py samples/surveys/CI124_knee_print -o /tmp/sample-map --run --png`.

## 1. Export from TopoDroid

In the survey's info window, choose **Export**, then **ZIP**, and copy the zip to your computer. Exports from TopoDroid 5.1.40 and 6.2.4 are known to work.

Sketching with this in mind saves cleanup later:

- Draw walls with the **wall** line. Therion makes the passage outline from them, fills it, and cuts off most other lines outside it.
- Pick a symbol for each line. The default "user" line comes in as a plain pencil stroke with no meaning.
- Use text labels rather than handwriting, which also comes in as pencil strokes.
- Draw a section line for each cross section. Sections attached to a station are not imported yet.
- Set the declination if you want true north. Without it the map shows magnetic north.

## 2. Import

```
python3 tools/topodroid/import_topodroid.py My_Cave.zip
python3 tools/cavemap/archive.py check My_Cave
```

This makes a folder `My_Cave/`, a [survey archive](ARCHIVE_FORMAT.md): the survey file, one file per sketch in `scraps/`, and a copy of the zip in `sources/`. Read the `note:` lines, which say what was left out or does not fit the shots.

From here on this folder is the master copy. Don't import again over it: `--force` would replace your edits.

## 3. Clean up in the editor

Open <https://psprecher.github.io/cave-mapping/>, press **Open folder** and pick `My_Cave`. Files stay on your computer. The survey opens as a line plot, and the sketches are in the list.

Things worth doing before a map:

- **Survey info:** check the title, date and team. TopoDroid's survey record may not name everyone.
- **Pencil strokes:** delete the ones you don't want on the map, and retype handwriting as text labels.
- **Types:** change lines and points to the type you want drawn. The import already turns `chimney` lines, which mark the edge of a high ceiling, into `ceiling-step`.
- **Walls:** close gaps, and look for places where walls cross each other.

Save each file.

### Settings without a button yet

Edit these in the JSON files with a text editor, while the files are not open in the cave editor, then run `archive.py check` again.

- **Location on the map:** in `My_Cave.survey.json`, add it beside the survey's `title`: `"location": "Example County, TX"`.
- **Which sketch is on top:** in a plan, Therion puts the sketch with the higher stations on top. It has no such rule for profiles. To choose, add `maps` to the same survey, with the top level first:

  ```json
  "maps": [
    { "id": "profile", "projection": "extended",
      "levels": [["My_Cave-Upper/Upper-extended"], ["My_Cave-Lower/Lower-extended"]] }
  ]
  ```

  Each name is the scraps file without `.scraps.json`, a `/`, and the scrap's `id`. List every sketch of that view, because any left out is not drawn.
- **Where a cross section goes:** if it covers the passage, change its cut's `section_at` in the scraps file. It is the middle of the section, in metres on the sketch's own grid. Add a text label such as "A" at the cut and at the section to tie them together.
- **Something drawn outside the walls,** such as the rim of a sinkhole: Therion cuts it off. Move its lines to a scrap of its own in the same file, with no walls and at least one station.

## 4. Make the maps

```
python3 tools/therion/export_therion.py My_Cave --run --png --hide-centreline --combined
```

The maps are in `My_Cave/output/therion/`:

| File | What it is |
|---|---|
| `My_Cave.pdf` | Plan |
| `My_Cave-extended.pdf` | Extended profile |
| `My_Cave-combined.pdf` | Both on one sheet, at the same scale |
| `.png` files | Previews |
| `.th`, `.th2`, `thconfig` | The Therion project, for use in Therion itself |

`--combined` needs both a plan and a profile; leave it out if you drew only one. `--hide-centreline` leaves out the survey legs, and `--scale 500` makes the map 1:500 instead of 1:200.

Look the maps over, fix what is wrong in the editor, and run the command again. Don't edit the files in `output/`, because every run replaces them. To carry on by hand in Therion, copy them somewhere else first.

## 5. Share

```
python3 tools/cavemap/archive.py pack My_Cave --no-locations
```

This zips the survey without GPS points, the `location`, the original TopoDroid zip and the maps. Team names, notes, comments and labels stay in, so read them first if the cave's location is sensitive. The PDFs show the title block, with the location if you set one.

## If something looks wrong

| You see | Cause and fix |
|---|---|
| "Scrap outline intersects itself" | Walls cross, often one passage under another. The map is still made. If the grey fill has gaps, fix the walls there. |
| No grey fill, or lines missing | The passage has no `wall` lines, or the lines are outside them. |
| Long bends in the drawing | A station is not where the shots put it, usually because shots changed after the sketch was drawn. See the import's `note:` lines. |
| A cross section is missing | It was attached to a station instead of a section line. The import says so. |
| A projected profile is missing | Only extended profiles are imported. |

## With an AI assistant

We run these steps with Claude Code: give it the zip and this page, and ask for a map. It is handy for bulk edits, such as changing every line of one type, and for the JSON settings above. Check the result against your sketch.
