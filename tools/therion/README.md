# Therion export

[export_therion.py](export_therion.py) turns a cavemap scraps file into a [Therion](https://therion.speleo.sk/) project and, with `--run`, into a PDF map. It uses only the Python standard library; Therion itself is needed only to make the PDF.

## Setup (Ubuntu or WSL)

```
sudo apt install therion poppler-utils
```

`therion` brings MetaPost and TeX with it. `poppler-utils` gives `pdftoppm`, used only for the `--png` preview. Ubuntu 24.04 has Therion 6.2.0, which is what the sample was made with.

## Make a map

```
python tools/therion/export_therion.py samples/surveys/CI124_knee_print -o samples/exports/CI124_knee_print --run --png
```

The input is a [survey archive](../../docs/ARCHIVE_FORMAT.md), as a folder or a zip. This is how the sample output in [samples/exports](../../samples/exports/CI124_knee_print/) was made:

| File | What it is |
|---|---|
| `CI124_knee_print.th` | The survey, with title, date, team and shots |
| `book37-page10.th2`, `book37-page11.th2` | One file per scraps file, with one Therion scrap per cavemap scrap |
| `thconfig` | Layout (1:200, grey passage fill) and the PDF exports |
| `CI124_knee_print.pdf`, `.png` | The plan map, and a 100 dpi preview |
| `CI124_knee_print-extended.pdf`, `.png` | The extended profile map, when the survey has profiles |

Without `-o`, the output goes to `output/therion/` in the folder, or to `<id>-therion/` beside the zip.

A single scraps file works too, if it has the shots. The output goes to `therion/` beside it. Sketches of the same survey on other pages, such as its profiles, are added with `--with`; their `survey_ref` must name its survey:

```
python tools/therion/export_therion.py page10.scraps.json --with page11.scraps.json --run --png
```

Imported surveys have their shots in a survey file. Give that file instead, and every scraps file beside it whose `survey_ref` names the survey goes on the map (or only the ones listed after `--with`):

```
python tools/therion/export_therion.py My_Cave/My_Cave.survey.json --run --png
```

A cave archive cannot be exported as a whole yet.

Every run rewrites these files, so the process is repeatable: change the scraps file (or this script), then run the command again. Don't edit the output by hand. The maps show the stations but not the survey legs between them; `--show-centreline` draws those too. `--combined` also makes `<id>-combined.pdf`, one sheet with the extended profile above the plan at the same scale. `--scale N` sets the map scale (default 1:200), and `-o DIR` writes somewhere else. The script fails if Therion reports an error, and prints any Therion warnings.

Tests: `python -m unittest discover tools/therion` (the last test runs Therion on Book 37 when it is installed).

## How the scraps map to Therion

See the conversion notes in [docs/DATA_FORMAT.md](../../docs/DATA_FORMAT.md#conversion-notes). In short:

- Image coordinates are kept in pixels with y flipped. Plan scraps are fitted to the survey through their stations, and cross sections (projection `none`) are scaled with the page's `px_per_m`.
- Extended profile scraps are fitted the same way, to the unrolled line plot. A shot's `extend` is written before it, and holds until the next one, as in Therion. Shots without any all run right.
- Walls keep their subtype (`presumed`, `invisible`), `closed` and `outline`. Therion chains the `outline: out` walls into the passage outline and the `in` walls into holes (columns), closing each chain with a straight line.
- An open wall piece shorter than 0.2 m is left out (a comment marks it in the `.th2`). Therion bridges the gap, and a tiny piece next to a station that sits on the wall (Book 37 station 138) otherwise makes Therion fold the outline as it fits the station.
- Each cut becomes `line section -direction both`, reversed for `look: right` because Therion draws the view arrows to the left of the line, plus a `point section -scrap` at the middle of the cross section's box, so the section sits where it is drawn on the page.
- The centreline uses the survey file's declination. Without one it uses `declination 0`: sketch north is magnetic north. Vertical shots are written `- down` / `- up`; a shot missing a reading is left out with a comment (Book 37: the "Dive line" splay, which has no inclination).
- Scraps without a scan are written in cm with `-scale [100 1 m]`, since they are to scale already. A cross section goes at its cut's `section_at`, or just past the end of the cut.
- Stations on a cross section are left out: Therion does not use them.
- A survey file's `location` is printed in the title block, under the scale bar.
- A survey file's `maps` become Therion maps, with a `break` between their `levels`: the first level is drawn on top. A projection without a map shows all its scraps, in Therion's own order.
- Dots, as in sand, get a length of 0.05 pt. Therion draws them as lines with no length, which pdf.js (Firefox, and the PDF preview of many web apps) does not show.
- `cm:pencil` becomes `u:pencil`, a thin black line defined in the thconfig, not clipped to the walls because notes are often written beside them. Other `cm:` types are not exported yet (warned).
- The maps use Therion's UIS symbols. Its default symbols have the ticks of a `ceiling-step` on the other side of the line than TopoDroid and our editor.
- Mud (`clay`) areas are drawn with rows of level brown dashes, as on [Derek Bristol's symbol sheet](https://static1.squarespace.com/static/5d2f9f3650b8c90001ec831c/t/5e03d7ed3c0d2457768679e4/1577310190577/Cave+Sketch+Symbol+Sheet.pdf) and in the editor, in place of Therion's `~` marks. A `clay` point is three of the same dashes, one above two, and a `mud` point in an older file is exported as `clay`.
- A `flowstone` point is two scalloped rows, as in the editor. Therion's own symbol is short level dashes, easily taken for clay.
- In a scrap without walls no line is clipped. Therion otherwise crops the map to the stations and symbols, and cuts off lines beyond them.
- `flags` `duplicate`, `surface` and `approximate` are kept. A survey file's `fixed`, `lrud`, `equates` and `joins` are not exported yet (warned).
- "Scrap outline intersects itself" from Therion means that walls cross, often a wall that runs under another. The map is still made, but the grey fill can have gaps there.

Therion is GPL-2; this script only writes Therion's text format and copies none of its code.
