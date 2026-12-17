---
name: annotate-plan-sections
description: Box every separate plan view passage section on a scanned cave sketch page (walls and interior features only), as an image and JSON. Use for a new scan or to redo one.
---

# Annotate plan view sections on a scanned sketch

The result is an annotated image and a JSON file for one scanned page. Each separate plan view drawing of passage gets a number and a **purple box** fitted tightly to the drawn passage: its walls and everything drawn inside them (floor fill, ledges, water, columns, station dots). The box leaves out:
- cross-section profiles, their cut ticks and leaders,
- station numbers, text labels and question marks,
- the legend, scale bar, north arrow and notebook grid.

Tools are in `tools/plan_sections/` (`pip install -r tools/plan_sections/requirements.txt`). `tools/cross_sections/crop_grid.py` makes zoomed crops with pixel rulers.

The worked example is `samples/book37-page10/`: `plan-sections.spec.json` is the input, and `plan-sections.json` and `book37-page10-plan-sections.jpg` are the output.

## What counts as one section

A plan section is one continuous drawing of passage. A page often has several, drawn wherever they fit: Book 37 p10 has three bands (123-130, 130-137 and 137-143). Two drawings that share a station name (130 ends one band and starts the next) are still separate sections, because they are drawn apart on the page. Dashed walls (low or unsurveyed passage) and short open stubs of passage are part of the section.

## Workflow

1. **Annotate the cross sections first** (the `annotate-cross-sections` skill). The plan spec points at `cross-sections.json`, and every profile box in it is left out automatically.
2. **Survey the page** and give each plan section a loose `search_box`, 20-40 px outside the drawing. It must not take in another plan section's walls.
3. **Write the spec** next to the scan, as `samples/<page>/plan-sections.spec.json`:
   ```json
   {"image": "book37-page10.jpg", "title": "Book 37, page 10: plan view sections",
    "cross_sections": "cross-sections.json",
    "sections": [{"id": 1, "name": "Sump to 130 (stations 123-130)",
                  "search_box": [x0, y0, x1, y1], "exclude": [],
                  "confidence": "high", "note": "Where it is, and what is unsure"}]}
   ```
4. **Run it:**
   `python tools/plan_sections/annotate_plan_sections.py <scan> <spec> samples/<page>/<page>-plan-sections.jpg samples/<page>/plan-sections.json`
   It prints each box and, for each side, the pencil point that sets it (`edge_set_by` in the JSON).
5. **Check every side at zoom.** Crop around each `edge_set_by` point (×3 or ×4) and decide whether that mark is part of the drawn passage.
   - If it is a leader, cut tick or label touching a wall, add an `exclude` box around it and rerun. Keep exclude boxes clear of the wall itself.
   - Labels and loose marks that don't touch a wall drop out on their own, so they need no exclusion.
   - Then drop each exclusion in turn: if the box doesn't change, the exclusion isn't needed, so remove it.
   - Widen every search box by 20 px and rerun. The boxes should not change.
6. **Record the doubts.** Set `confidence` to `medium` or `low` for a section with a side that rests on a judgement call (a wall end that meets a leader, a lone line that may be a lead), and say which side in the `note`. Show the person the image and ask about those sides.

## How the box is fitted (for when it misbehaves)

- The paper's shading is divided out and pencil is anything darker than `INK_TH`.
- **Grid removal.** Darker stretches of notebook grid pass the threshold and would join labels to walls. Grid lines are found as columns (rows) where at least half the pixels are a little darker than paper, in 300 px tiles checked with 900 px strips, so the facing page and the gutter don't count. On a grid band, pencil is kept only where it runs at least `CROSS_RUN` px across the band.
- **Grouping.** Strokes within `GROUP_PX` are grouped, with gaps across a grid band bridged. The passage is the largest group plus any group at least `MAIN_FRAC` of its size. Labels and specks are small groups and drop out.
- A faint pencil end can fall below `INK_TH` and shorten the box by a few px. Check the wall ends at zoom.
