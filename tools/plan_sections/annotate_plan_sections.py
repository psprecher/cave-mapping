"""Box each plan view passage section on a scanned cave sketch.

Reads a spec (JSON) and writes an annotated image plus a JSON of the results.
For each plan section the spec gives:
  - "search_box": [x0, y0, x1, y1], loosely around the whole drawn passage.
  - "exclude": a list of [x0, y0, x1, y1] boxes of marks inside the search box
    that are not part of the drawn passage: station numbers, text labels,
    question marks, leaders and ticks of cross-section cuts, side dashes.
    Only marks that would otherwise widen the box need excluding.
  - "note": one line for the legend.
The spec may also name a cross-sections JSON ("cross_sections"); every
"section_box" in it (padded) is excluded from every plan section, so the
profiles never count.

The box is fitted, not drawn by hand: inside the search box the pencil is
thresholded, the grid is removed, the excluded boxes are blanked, and the box
is the extent of the passage drawing that is left (see fit_box). For each side
the output records the pencil point that sets it, so it can be checked at zoom.

Usage:
  python annotate_plan_sections.py <scan.jpg> <spec.json> <out.jpg> [out.json]
"""
import json
import os
import sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

PURPLE = (128, 40, 170)
INK_TH = 185      # flattened grey level below which a pixel is pencil
GRID_TH = 235     # a little darker than paper: faint grid lines pass this
GRID_TILE = 300   # px; grid lines are sought in strips 300 x 900
GRID_FRAC = 0.5   # a strip column/row this much darker than paper is a grid line
CROSS_RUN = 5     # on a grid line, keep ink that runs this far across it
GROUP_PX = 9      # strokes closer than this belong to the same group
BAND_GAP = 15     # gaps this wide straight across a grid band are bridged for grouping
MAIN_FRAC = 0.1   # groups this fraction of the largest one's size are passage too
XS_PAD = 6        # px added around cross-section boxes when excluding them
BOX_MARGIN = 2    # px around the fitted ink


def pencil_mask(gray):
    """Pencil pixels, with the paper's uneven shading divided out and the
    notebook grid removed.

    Grid lines are mostly fainter than pencil, but stretches of them are dark
    enough to pass INK_TH and would join labels to walls. They are found as the
    columns of tall strips (and rows of wide strips) where at least GRID_FRAC
    of the pixels are a little darker than paper. On those bands, ink is kept
    only where it runs at least CROSS_RUN px across the band: pencil crosses
    the grid, grid runs along it.
    """
    bg = cv2.medianBlur(gray, 41)
    flat = cv2.divide(gray, bg, scale=255)
    ink = (flat < INK_TH).astype(np.uint8)
    # Look for grid lines tile by tile, so that ruled lines on the facing page
    # or a gutter without grid don't count. A 300 px tile is on a column (row)
    # line if any 900 px tall (wide) strip through it is.
    faint = flat < GRID_TH
    bands = np.zeros_like(ink)
    h, w = ink.shape
    long, short = 3 * GRID_TILE, GRID_TILE
    for a in range(0, h, short):
        for b in range(0, w, short):
            for o in range(0, long, short):
                t = faint[max(a - o, 0):a - o + long, b:b + short]  # tall strip: columns
                for c in np.flatnonzero(t.mean(axis=0) > GRID_FRAC) + b:
                    bands[a:a + short, max(c - 1, 0):c + 2] |= 2
                t = faint[a:a + short, max(b - o, 0):b - o + long]  # wide strip: rows
                for r in np.flatnonzero(t.mean(axis=1) > GRID_FRAC) + a:
                    bands[max(r - 1, 0):r + 2, b:b + short] |= 1
    across_v = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, CROSS_RUN), np.uint8))
    across_h = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((CROSS_RUN, 1), np.uint8))
    on_col, on_row = (bands & 2) > 0, (bands & 1) > 0
    ink[on_col] &= across_v[on_col]
    ink[on_row] &= across_h[on_row]
    return ink, (bands > 0).astype(np.uint8)


def fit_box(ink, bands, search, excludes, debug=None):
    """Box the drawn passage inside `search`, ignoring the `excludes` boxes.

    Pencil strokes within GROUP_PX of each other are grouped. The passage is
    the largest group (walls join most of the drawing into one), plus any other
    group at least MAIN_FRAC of its size (a passage drawn with a gap in its
    wall). Labels, specks and loose marks are small separate groups and drop
    out; leaders that touch a wall must be excluded in the spec. Removing a
    grid line can cut a stroke where it crosses, so for grouping only, gaps
    are closed straight across the grid bands.
    """
    x0, y0, x1, y1 = search
    m = ink[y0:y1, x0:x1].copy()
    for ex0, ey0, ex1, ey1 in excludes:
        m[max(ey0 - y0, 0):max(ey1 - y0, 0), max(ex0 - x0, 0):max(ex1 - x0, 0)] = 0
    b = bands[y0:y1, x0:x1]
    bridged = m | (b & (cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((1, BAND_GAP), np.uint8)) |
                        cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((BAND_GAP, 1), np.uint8))))
    k = np.ones((GROUP_PX, GROUP_PX), np.uint8)
    n, lab = cv2.connectedComponents(cv2.dilate(bridged, k))
    lab = lab * m  # labels on the pencil pixels only
    sizes = np.bincount(lab.ravel(), minlength=n)
    sizes[0] = 0
    if sizes.max() == 0:
        return None, None, 0
    keep = sizes >= MAIN_FRAC * sizes.max()
    if debug is not None:  # crop masks of kept and dropped pencil, for checking
        debug["kept"], debug["dropped"] = keep[lab] & (m > 0), ~keep[lab] & (m > 0)
    m = keep[lab]
    ys, xs = np.nonzero(m)
    i = {"left": xs.argmin(), "top": ys.argmin(), "right": xs.argmax(), "bottom": ys.argmax()}
    set_by = {k: [int(xs[j]) + x0, int(ys[j]) + y0] for k, j in i.items()}
    box = [int(xs.min()) + x0 - BOX_MARGIN, int(ys.min()) + y0 - BOX_MARGIN,
           int(xs.max()) + x0 + BOX_MARGIN + 1, int(ys.max()) + y0 + BOX_MARGIN + 1]
    return box, set_by, int(keep[1:].sum())


def font(size):
    for f in ("DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            pass
    return ImageFont.load_default()


def main(scan, spec_path, out_img, out_json=None):
    spec = json.load(open(spec_path))
    gray = cv2.imread(scan, cv2.IMREAD_GRAYSCALE)
    ink, bands = pencil_mask(gray)

    common = []
    if spec.get("cross_sections"):
        xs_path = os.path.join(os.path.dirname(spec_path), spec["cross_sections"])
        for s in json.load(open(xs_path))["sections"]:
            b = s["section_box"]
            common.append([b[0] - XS_PAD, b[1] - XS_PAD, b[2] + XS_PAD, b[3] + XS_PAD])

    results = []
    for s in spec["sections"]:
        box, set_by, groups = fit_box(ink, bands, s["search_box"], common + s.get("exclude", []))
        results.append({"id": s["id"], "name": s.get("name", ""), "box": box,
                        "edge_set_by": set_by, "pencil_groups": groups, "confidence": s.get("confidence", "high"),
                        "note": s.get("note", "")})
        print(s["id"], box, set_by)

    # Image: the scan with a numbered box per section, and a legend panel.
    im = Image.open(scan).convert("RGB")
    d = ImageDraw.Draw(im)
    f_num, f_leg = font(34), font(26)
    for r in results:
        if not r["box"]:
            continue
        b = r["box"]
        d.rectangle(b, outline=PURPLE, width=4)
        tag = str(r["id"])
        tw = d.textbbox((0, 0), tag, font=f_num)[2]
        d.rectangle([b[0], b[1] - 44, b[0] + tw + 20, b[1]], fill=PURPLE)
        d.text((b[0] + 10, b[1] - 42), tag, fill="white", font=f_num)

    panel_w = 1150
    out = Image.new("RGB", (im.width + panel_w, im.height), "white")
    out.paste(im, (0, 0))
    d = ImageDraw.Draw(out)
    x, y = im.width + 40, 40
    d.text((x, y), spec.get("title", "Plan view sections"), fill="black", font=font(34))
    y += 70
    d.rectangle([x, y + 4, x + 40, y + 34], outline=PURPLE, width=4)
    d.text((x + 55, y), "Plan view passage section (walls and interior only)", fill="black", font=f_leg)
    y += 60
    for r in results:
        b = r["box"]
        size = f"{b[2] - b[0]} x {b[3] - b[1]} px" if b else "no ink found"
        flag = "" if r["confidence"] == "high" else f"  [{r['confidence']} confidence]"
        d.text((x, y), f"{r['id']}. {r['name']}  ({size}){flag}", fill=PURPLE, font=f_leg)
        y += 36
        for line in wrap(r["note"], 70):
            d.text((x + 30, y), line, fill="black", font=font(22))
            y += 30
        y += 18
    out.save(out_img, quality=90)

    if out_json:
        json.dump({"image": spec["image"], "units": "scan px, x right, y down",
                   "box_format": "[x0, y0, x1, y1]",
                   "sections": results}, open(out_json, "w"), indent=2)


def wrap(text, n):
    lines, cur = [], ""
    for w in text.split():
        if len(cur) + len(w) + 1 > n:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    return lines + [cur] if cur else lines


if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    main(*sys.argv[1:])
