---
name: annotate-cross-sections
description: Find and annotate every cross section on a scanned cave sketch page, with its outline region(s), box and directional cut line, as an image and JSON. Use for a new scan or to redo one.
---

# Annotate cross sections on a scanned sketch

The result is an annotated image and a JSON file for one scanned page. Every cross section gets a number. On the image:
- a **red box** around the section drawing (the passage profile),
- **green fill** for the open passage inside the profile, with one region per separate area,
- a **blue cut line** on the plan with an **arrow for the viewing direction**,
- a dashed connector from the cut to its section, and a legend.

Tools are in `tools/cross_sections/` (`pip install -r tools/cross_sections/requirements.txt`):
- `crop_grid.py`: a zoomed crop with pixel rulers, for reading coordinates by eye.
- `annotate_cross_sections.py`: turns a spec of hand-read marks into the image and JSON. It finds the regions and fits the boxes itself.

The worked example is `samples/annotation/book37-page10/`: `cross-sections.spec.json` is the input, and `cross-sections.json` and `book37-page10-cross-sections.jpg` are the output.

## How cross sections are drawn (conventions confirmed by the surveyor)

- A cross section is drawn where a line crosses the passage through its centre. The profile is drawn nearby as a small closed outline, usually with a short dash on one or both sides at the level of the plan.
- **The cut line is not drawn across the passage.** There is a mark outside *both* walls, and every cut crosses the passage.
  - On one side, a **leader** (straight, zigzag or V-shaped) runs from just outside the wall to the profile.
  - On the other side, a short stub ends in a **right-angle tick**. This side is away from the drawn section. The tick points the way the section is viewed.
  - The tick can look like an "r", "Γ", "L", a hook, a small flag ("4"-like) or a little triangle.
- **Cuts are directional.** Store each one as an ordered pair: `from` = the tick end, `to` = the leader (section) end, plus `tick` = the tip of the tick. The direction from `from` to `tick` is the viewing direction.
- A profile can have **several separate regions** when the cut goes through a column or another floor-to-ceiling formation. Book 37 p10, section 2 at station 133 is an example: two outlines side by side.
- Leaders and side dashes are not part of the profile. Keep them out of the box and the region.

## Workflow

1. **Survey the sketch page.** View the plan side in tiles of about 750 px. List every small closed outline that stands apart from the plan passages and has a dash or leader next to it. These are the candidate profiles. Leaders that end at a passage wall point to them. Expect several per page: Book 37 p10 has 8.
2. **Read each profile's search box.** Run `python tools/cross_sections/crop_grid.py <scan> x0 y0 x1 y1 3 /tmp/c.png` and view the result. Give a box a few px larger than the outline, without other drawings in it. It does not need to be tight, because the script fits the final box to the regions it finds. A box 12 px looser gave identical results.
3. **Read each cut.** Zoom (×3) around the passage where the leader ends, and find the mark on the *opposite* wall. For each cut, record:
   - `to`: where the leader starts, just outside the wall,
   - `from`: the corner where the far-side stub meets its tick,
   - `tick`: the tip of the tick.

   Check that `from`→`to` crosses the passage, and that the tick is roughly perpendicular to the cut. If you can't find the far-side mark, look again: every cut has one. A mark you took for a station number, a ledge tick or a label may be the one.
4. **Write the spec** next to the scan, as `samples/annotation/<page>/cross-sections.spec.json`:
   ```json
   {"image": "book37-page10.jpg", "title": "Book 37, page 10: cross sections", "north_deg": 0,
    "sections": [{"id": 1, "search_box": [x0, y0, x1, y1],
                  "cut": {"from": [x, y], "to": [x, y], "tick": [x, y]},
                  "note": "Where it is (between which stations) and what the leader looks like"}]}
   ```
   `north_deg` is the page bearing of the north arrow, clockwise from straight up. Use 0 when north is up the page.
5. **Run it:**
   `python tools/cross_sections/annotate_cross_sections.py <scan> <spec> samples/annotation/<page>/<page>-cross-sections.jpg samples/annotation/<page>/cross-sections.json`
6. **Check the output up close.** Crop each box at ×3 and draw the region polygons from the JSON over the raw scan.
   - Every profile should have its region(s), and each region should follow the middle of the pencil line into sharp corners.
   - A column should leave an unfilled strip between its regions.
   - In the overview, every blue cut should cross its passage, and each arrow should match the sketch's tick.
   - "No enclosed region found" in the legend means the outline has a gap wider than the closing can bridge. Check the search box first, then the outline.
7. Show the person the image and ask which cuts they're unsure of. Fix the spec and rerun.

## How the region finder works (for when it misbehaves)

- It flattens the background, thresholds the pencil and closes small gaps. Every non-ink area that doesn't touch the crop's edge is a region.
- It sweeps the threshold (150–195) and the closing size (3–11 px), and keeps the setting that encloses the most area. A pencil gap makes a region leak to the edge and vanish, so the setting with the most enclosed area is the one where none leak.
- Each dark pencil pixel (`RAW_TH` = 205) goes to whichever is nearer, a region or the outside. This takes each region out to the middle of the line, so sharp corners aren't rounded off. Only real pencil pixels are handed out, so the rock between two column regions stays unfilled.
- Notebook grid lines are fainter than pencil and are not removed. Don't add grid removal: flat profile bases often lie on a grid line and would be erased.
