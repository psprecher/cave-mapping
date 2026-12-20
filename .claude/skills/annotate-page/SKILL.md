---
name: annotate-page
description: Fully annotate one scanned cave sketch page end to end (plan sections, cross sections, scale bar and north arrow) and build its scraps file. Use for a new scan or to redo one.
---

# Annotate a scanned sketch page end to end

The result is a folder `samples/<page>/` with the scan, the annotation specs and outputs of each step, and one
scraps file, `<page>.scraps.json` ([docs/DATA_FORMAT.md](../../../docs/DATA_FORMAT.md)), that opens in the
annotator (`editor/`). Each step below can be rerun on its own. `samples/book37-page10/` is the worked example.

This skill grows step by step. It covers, so far: plan sections, cross sections, the scale bar and the north arrow.
Stations, ledges, floor symbols and notes are not part of it yet.

## Setup

1. Put the scan in `samples/<page>/` as a JPEG. The page id is its file name without the extension
   (`book37-page10.jpg` is `book37-page10`). A PDF is converted to JPEG first.
2. Install the tools: `pip install -r tools/plan_sections/requirements.txt -r tools/cross_sections/requirements.txt scipy opencv-python-headless`.
   (`tools/cross_sections/requirements.txt` leaves out scipy, which its script needs.)
3. Look at the whole page once at reduced size, and note where the plan drawings, the cross sections,
   the scale bar and the north arrow are. Notebook spreads usually have the shot list on the left page and the
   drawing on the right.

## Steps

1. **Plan sections.** Follow the `annotate-plan-sections` skill. Output: `plan-sections.json` (boxes, fill and wall lines).
2. **Cross sections.** Follow the `annotate-cross-sections` skill. Output: `cross-sections.json` (outlines and cuts).
3. **Scale bar and north arrow.** See below. Output: `calibration.json`.
4. **Build the scraps file:** `python tools/cavemap/build_scraps.py samples/<page>`, then
   `python tools/cavemap/validate.py samples/<page>/<page>.scraps.json`. The build script reads the outputs of
   steps 1 to 3 and replaces the whole scraps file.
5. **Check it in the annotator.** Run `npm run dev` in `editor/` and open
   `http://localhost:5173/?file=/@fs/<repo path>/samples/<page>/<page>.scraps.json`. The scale bar and north
   arrow are drawn in magenta, and the Scale and north panel shows px/m and north. Take a screenshot for the person.
6. **Report.** Give the numbers (scraps, lines, cuts, px/m, north) and list anything you were unsure of. Attach the
   images of each step.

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

Write `samples/<page>/calibration.json`:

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
