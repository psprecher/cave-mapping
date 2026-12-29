---
name: annotate-plan-sections
description: Box every separate plan view or extended profile passage section on a scanned cave sketch page (walls and interior features only) and fill its open passage, leaving columns unshaded, as an image and JSON. Use for a new scan or to redo one.
---

# Annotate plan view sections on a scanned sketch

The result is an annotated image and a JSON file for one scanned page. Each separate plan view drawing of passage gets a number, **green fill** over its open passage, and a **purple box** fitted tightly to the drawn passage: its walls and everything drawn inside them (floor fill, ledges, water, columns, station dots). Columns (small closed outlines inside the passage, without ledge ticks) are left unshaded, as in the cross sections. The wall lines found (the centre of each pencil wall and column outline) are drawn in red, hand-placed closure lines in orange, hand-traced dashed walls in blue, and hand-traced breakdown walls in magenta. The box leaves out:
- cross-section profiles, their cut ticks and leaders,
- station numbers, text labels and question marks,
- the legend, scale bar, north arrow and notebook grid.

Tools are in `tools/plan_sections/` (`pip install -r tools/plan_sections/requirements.txt`). `tools/cross_sections/crop_grid.py` makes zoomed crops with pixel rulers.

The worked example is `samples/annotation/book37-page10/`: `plan-sections.spec.json` is the input, and `plan-sections.json` and `book37-page10-plan-sections.jpg` are the output.

## Plan or profile

The same tool traces plan sections and extended profiles, since both are walls around open passage. Give each section its `view` (`"plan"`, the default, or `"extended"`), decided as in the `annotate-page` skill, "Plan or profile". A plan also has `north_deg`, the direction of north on the drawing, clockwise from page up: the grid angle measured beside the drawing, plus 90, 180 or 270 if the north arrow points that way. See "North of each plan" in the `annotate-page` skill. A profile has `up_deg` instead, the direction of up on the drawing, clockwise from page up. Up is almost always along the page grid or ruled lines, so set it to the grid angle measured beside the drawing (`0.7`, say), plus 90, 180 or 270 when it is drawn turned on the page. See "Up instead of north" in the `annotate-page` skill.

In a profile the lines are floor and ceiling instead of side walls, and a few things read differently:
- A **water level** (a straight line with a small triangle on it) closes the bottom of a flooded passage. It is not a wall: put a closure over it, and exclude the short lines under it if they widen the box.
- **Ledges and pits** show as steps in the floor line itself, without ticks.
- An empty closed outline, or a hatched one, inside the passage is rock seen in section, a common convention in profiles: put a `columns` point in it. Hatching needs an `exclude_polys` polygon just inside the outline first, or the point has no clear area to land in. Say in the note which outlines you took as rock.
- A small outline standing on the floor can be a stalagmite (Book 37 p11, by 134). Leave it, and other dripstone and boulders, inside the open passage: they are added afterwards ("Profile detail" in the `annotate-page` skill). List any mark you can't explain in the note and the report.
- A **breakdown floor**, a row of small blocks in place of a floor line, is traced as `breakdown_walls` (see the fill step). A big boulder in it is not: let the floor run along its underside.
- A profile often runs across the gutter onto the facing page, and stays one section. Join its floor and ceiling there (`joins` in the fill step).

A **projected profile** (`elevation`) is not annotated. List it under the spec's `manual_review`, `[{"box": [x0, y0, x1, y1], "note": "Projected profile, stations 12-18"}]`: it is outlined in grey on the image and noted on the page in the scraps file.

## What counts as one section

A plan section is one continuous drawing of passage. A page often has several, drawn wherever they fit: Book 37 p10 has three bands (123-130, 130-137 and 137-143). Two drawings that share a station name (130 ends one band and starts the next) are still separate sections, because they are drawn apart on the page. Dashed walls (low or unsurveyed passage) and short open stubs of passage are part of the section.

## Workflow

1. **Annotate the cross sections first** (the `annotate-cross-sections` skill). The plan spec points at `cross-sections.json`, and every profile box in it is left out automatically.
2. **Measure the grid angle of each page** of the spread (`python tools/calibration/grid_angle.py <scan> <x> <y>`). If either is off by 0.2 degrees or more, add `"pages": [{"box": [x0, y0, x1, y1], "grid_deg": 0.6}, ...]` to the spec, one box per page, split at the gutter. Without it, tilted grid lines are taken for walls and the fill leaks into square blocks (Book 37 p11).
   **Survey the page** and give each plan section a loose `search_box`, 20-40 px outside the drawing. It must not take in another plan section's walls.
3. **Write the spec** next to the scan, as `samples/annotation/<page>/plan-sections.spec.json`:
   ```json
   {"image": "book37-page10.jpg", "title": "Book 37, page 10: plan view sections",
    "cross_sections": "cross-sections.json",
    "sections": [{"id": 1, "name": "Sump to 130 (stations 123-130)",
                  "search_box": [x0, y0, x1, y1], "exclude": [],
                  "confidence": "high", "note": "Where it is, and what is unsure"}]}
   ```
4. **Run it:**
   `python tools/plan_sections/annotate_plan_sections.py <scan> <spec> samples/annotation/<page>/<page>-plan-sections.jpg samples/annotation/<page>/plan-sections.json`
   It prints each box and, for each side, the pencil point that sets it (`edge_set_by` in the JSON).
5. **Check every side at zoom.** Crop around each `edge_set_by` point (×3 or ×4) and decide whether that mark is part of the drawn passage.
   - If it is a leader, cut tick or label touching a wall, add an `exclude` box around it and rerun. Keep exclude boxes clear of the wall itself.
   - Labels and loose marks that don't touch a wall drop out on their own, so they need no exclusion.
   - Then drop each exclusion in turn: if the box doesn't change, the exclusion isn't needed, so remove it.
   - Widen every search box by 20 px and rerun. The boxes should not change.
6. **Fill the passage.** Add a `fill` block to each section and rerun:
   ```json
   "fill": {"closures": [[[x, y], [x, y]]], "dashed_walls": [[[x, y], [x, y], [x, y]]], "breakdown_walls": [], "joins": [], "open_lines": [[[x, y], [x, y]]],
            "columns": [[x, y]], "exclude": [], "exclude_polys": [[[x, y], [x, y], [x, y]]], "close_px": 5,
            "note": "What was closed by hand, which outlines are columns, what is unsure"}
   ```
   - Passage ends and leads are drawn open, so the fill leaks out of them. Draw a **closure** line across each open end, from wall end to wall end.
   - **Dashed walls are passage walls** (the surveyor confirmed): low or assumed passage, such as "Too low" or "Pinches". Their dashes are too short to count as wall, so trace each one as a `dashed_walls` polyline through the dashes. The passage inside them is filled.
   - **Gaps in a wall that is solid in the cave** are `joins`, drawn as wall, not closures, which leave a hole in the map. The usual place is **the gutter, where the two pages join**: pencil fades or stops short of the fold. For every drawing that crosses it, zoom in on the gutter (6x or more) and join each wall, floor, ceiling and rock shelf across it. A short pen lift elsewhere is a join too. Keep closures for real openings: passage ends, leads and places marked as going on. Don't use `dashed_walls` for a wall that is only faint.
   - **Rows of small blocks** in place of a wall or floor are `breakdown_walls`: one polyline along the side of the blocks that faces the passage, across the gaps between them, meeting the solid wall at each end. Blank the rest of the blocks with an `exclude_polys` polygon that starts about 3 px behind the line, or they are filled as passage.
   - To find a leak, look for the part of the passage that stays unfilled, then zoom along its walls for the gap. A wall drawn along a grid line, or a faint wall end, is the usual cause.
   - A passage only a few px wide (a narrow canyon, a pinched end) closes up into wall. Draw an `open_lines` centre line along it, from inside the passage it joins to its far end. Faint canyon walls may also need tracing as `dashed_walls`.
   - Put a **columns** point inside each small closed outline without ledge ticks or floor symbols inside it, and inside any larger rock area that solid walls close off between passages. A cut's tick sitting inside an area means that area is outside the passage it cuts, which helps tell rock from passage. Outlines with ticks are ledges or pits (a drop or raised floor), even small ones with only a few ticks, and stay shaded, and so do avens ("goes up" circles). A small outline with a floor symbol inside (a mud dash, for example) is a breakdown block lying on the floor, not a column, so it stays shaded too.
   - Loops of letters (8, O, P) that touch a wall can be filled: small ones drop out (`MIN_AREA`), and a larger label needs a `fill.exclude` box.
   - `close_px` (default 5) closes small wall gaps. Raising it rarely helps: real leaks are open ends.
7. **Record the doubts.** Set `confidence` to `medium` or `low` for a section with a side that rests on a judgement call (a wall end that meets a leader, a lone line that may be a lead), and say which side in the `note`. Show the person the image and ask about those sides, the closures and the columns.

## Checking the wall lines

Run `python tools/plan_sections/check_wall_lines.py <scan> <out.json>`. It lists the spots where a red wall line strays more than 3 px from the pencil. There are two usual causes:
- A small bump in a wall is closed across its mouth, or its gap is bridged along a grid line. Add an `open_lines` centre line running up into the bump.
- Symbols packed against a wall (hatching, dense ledge ticks) merge with it, so the line runs through the middle of both. Add a `fill.exclude_polys` polygon around the symbol, keeping it a few px clear of the wall. Unlike `exclude` boxes, the polygon can follow a diagonal symbol without cutting the wall.

Look at every spot it lists. A few px at a sharp apex (where the smoothing rounds a corner) is fine to leave.

## How the box is fitted (for when it misbehaves)

- The paper's shading is divided out and pencil is anything darker than `INK_TH`.
- **Grid removal.** Darker stretches of notebook grid pass the threshold and would join labels to walls. Grid lines are found as columns (rows) where at least half the pixels are a little darker than paper, in 300 px tiles checked with 900 px strips, so the facing page and the gutter don't count. On a grid band, pencil is kept only where it runs at least `CROSS_RUN` px across the band.
- **Grouping.** Strokes within `GROUP_PX` are grouped, with gaps across a grid band bridged. The passage is the largest group plus any group at least `MAIN_FRAC` of its size. Labels and specks are small groups and drop out.
- A faint pencil end can fall below `INK_TH` and shorten the box by a few px. Check the wall ends at zoom.
- Pencil darker than `GRID_DARK` is kept even along a grid line, so a wall drawn along one survives.

## How the fill works

- Walls are the pencil inside the box (faint pencil counts where it touches firm pencil), plus the closures, dashed walls, breakdown walls and joins, minus the cross-section boxes and excludes. Each cut's tick (its `from` and `tick` points in `cross-sections.json`) is blanked, so a tick beside a wall never closes off a pocket. Stroke groups shorter than `WALL_MIN` px are floor symbols, not walls.
- After closing gaps of `close_px`, every area that doesn't reach the box edge is passage, except the areas holding a `columns` point.
- Each wall pixel then goes to whichever is nearer, passage or outside, so the fill runs to the middle of the pencil line and ledges and symbols inside are filled. Columns count as outside, so their outline is split too. The split is made on a signed distance smoothed by `SMOOTH_SIGMA`, so the edge follows the line smoothly instead of in pixel steps.
- Each section's `passage` in the JSON is a list of polygons: `outer` plus `holes` (columns).
- Each section's `walls` in the JSON are the wall lines found: the edge of the fill, which runs down the middle of each wall. Each ring is cut into runs by what made it, in the Wall Tracer format `{id, type, closed, pts}`. `type` is `wall` (pencil wall), `column` (outline of an unshaded column), `closure`, `dashed_wall`, `breakdown_wall` or `join` (edge points within `HAND_TOL` px of that hand line). Runs share end points, so they join up into the full outline. Only `wall`, `column` and `join` runs are drawn in red; the hand lines keep their own colours.
