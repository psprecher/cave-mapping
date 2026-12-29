"""Box each passage section, in plan or profile view, on a scanned cave sketch.

Reads a spec (JSON) and writes an annotated image plus a JSON of the results.
For each plan section the spec gives:
  - "search_box": [x0, y0, x1, y1], loosely around the whole drawn passage.
  - "exclude": a list of [x0, y0, x1, y1] boxes of marks inside the search box
    that are not part of the drawn passage: station numbers, text labels,
    question marks, leaders and ticks of cross-section cuts, side dashes.
    Only marks that would otherwise widen the box need excluding.
  - "note": one line for the legend.
  - "view": "plan" (the default) or "extended" (an extended profile). Copied to the
    output; the walls of both are found the same way.
  - "north_deg": plans only, the direction of north on the drawing, clockwise from page
    up. Copied to the output. Leave it out when the page has no north.
  - "up_deg": profiles only, the direction of up on the drawing, clockwise from page
    up (default 0). Copied to the output.
The spec may also name a cross-sections JSON ("cross_sections"); every
"section_box" in it (padded) is excluded from every plan section, so the
cross-section profiles never count, and "pages", the grid angle of each page of the
spread (see pencil_mask). Drawings left for a person, such as a projected profile, go in
"manual_review": [{"box": [x0, y0, x1, y1], "note": "why"}]. They are only outlined.

Optional "fill" per section: {"closures": [[[x, y], [x, y], ...], ...]
polylines across open passage ends and leads, "dashed_walls": polylines
traced along dashed walls (drawn in blue), "breakdown_walls": polylines along the
passage side of walls or floors made of small blocks (drawn in magenta), "joins":
polylines across gaps in a wall that is solid in the cave, such as at the page gutter, "open_lines": centre lines of
passages too narrow to survive gap closing (a canyon), "columns": [[x, y], ...] a point inside each
column (left unshaded), "exclude": more boxes to leave out of the walls
(leaders that pen off a pocket outside the passage), "note"}. The open
passage inside the box is filled (see fill_interior).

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

VIEW_NAMES = {"plan": "plan", "extended": "extended profile"}
VIEWS = tuple(VIEW_NAMES)
PURPLE = (128, 40, 170)
GREY = (110, 110, 110)
ORANGE = (235, 120, 0)
BLUE = (33, 102, 222)
MAGENTA = (200, 0, 160)
INK_TH = 185      # flattened grey level below which a pixel is pencil
GRID_TH = 235     # a little darker than paper: faint grid lines pass this
GRID_TILE = 300   # px; grid lines are sought in strips 300 x 900
GRID_FRAC = 0.5   # a strip column/row this much darker than paper is a grid line
CROSS_RUN = 5     # on a grid line, keep ink that runs this far across it
GRID_DARK = 160   # ... or ink darker than this (grid lines are 185-210 here)
GROUP_PX = 9      # strokes closer than this belong to the same group
BAND_GAP = 15     # gaps this wide straight across a grid band are bridged for grouping
MAIN_FRAC = 0.1   # groups this fraction of the largest one's size are passage too
XS_PAD = 6        # px added around cross-section boxes when excluding them
BOX_MARGIN = 2    # px around the fitted ink
WEAK_TH = 205     # faint pencil, kept where it touches firm pencil (walls only)
WALL_MIN = 30     # px; stroke groups shorter than this are floor symbols, not walls
CLOSE_PX = 5      # px; wall gaps this small are closed before finding the passage
FILL_PAD = 6      # px around the section box
MIN_AREA = 400    # px; smaller passage pieces are dropped (loops of letters)
HOLE_MIN = 60     # px; smaller holes (pencil grain) are ignored
SMOOTH_SIGMA = 2.0  # px; smoothing of the passage edge
TICK_BLANK = 7    # px; width blanked along each cut tick
GREEN = (20, 150, 70)
RED = (210, 30, 40)
HAND_TOL = 4.0    # px; passage edge this close to a hand line is that hand line


def turned(img, deg, back=False):
    """`img` turned about its centre so that a grid at `deg` clockwise stands upright (or `back` again)."""
    h, w = img.shape
    m = cv2.getRotationMatrix2D((w / 2, h / 2), deg, 1.0)
    return cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_NEAREST | (cv2.WARP_INVERSE_MAP if back else 0))


def grid_bands(faint):
    """Pixels on grid lines: 1 = on a grid row, 2 = on a grid column. The grid must be upright.

    Looks for grid lines tile by tile, so that ruled lines on the facing page
    or a gutter without grid don't count. A 300 px tile is on a column (row)
    line if any 900 px tall (wide) strip through it is.
    """
    bands = np.zeros(faint.shape, np.uint8)
    h, w = faint.shape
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
    return bands


def pencil_mask(gray, th=INK_TH, pages=()):
    """Pencil pixels, with the paper's uneven shading divided out and the
    notebook grid removed.

    Grid lines are mostly fainter than pencil, but stretches of them are dark
    enough to pass INK_TH and would join labels to walls. They are found as the
    columns of tall strips (and rows of wide strips) where at least GRID_FRAC
    of the pixels are a little darker than paper. On those bands, ink is kept
    only where it runs at least CROSS_RUN px across the band (pencil crosses
    the grid, grid runs along it), or where it is darker than GRID_DARK, which
    no grid line is (a wall drawn along a grid line).

    `pages` ([{"box": [x0, y0, x1, y1], "grid_deg": 0.6}, ...]) gives the grid
    angle of each page of a spread that sits at a slight tilt, clockwise. Over a
    900 px strip even half a degree smears a grid line out, so it would be missed.
    """
    bg = cv2.medianBlur(gray, 41)
    flat = cv2.divide(gray, bg, scale=255)
    ink = (flat < th).astype(np.uint8)
    faint = flat < GRID_TH
    if pages:
        bands = np.zeros_like(ink)
        for page in pages:
            x0, y0, x1, y1 = page["box"]
            part = faint[y0:y1, x0:x1].astype(np.uint8)
            found = grid_bands(turned(part, page["grid_deg"]) > 0)
            bands[y0:y1, x0:x1] = turned(found, page["grid_deg"], back=True)
    else:
        bands = grid_bands(faint)
    across_v = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, CROSS_RUN), np.uint8))
    across_h = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((CROSS_RUN, 1), np.uint8))
    dark = (flat < GRID_DARK).astype(np.uint8)  # darker than any grid line
    on_col, on_row = (bands & 2) > 0, (bands & 1) > 0
    ink[on_col] &= (across_v | dark)[on_col]
    ink[on_row] &= (across_h | dark)[on_row]
    return ink, bands  # bands: 1 = on a grid row, 2 = on a grid column


def bridge_bands(m, bands):
    """Pixels that close gaps in `m` straight across grid bands, where removing
    a grid line cut a pencil stroke."""
    b = (bands > 0).astype(np.uint8)
    return b & (cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((1, BAND_GAP), np.uint8)) |
                cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((BAND_GAP, 1), np.uint8)))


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
    bridged = m | bridge_bands(m, bands[y0:y1, x0:x1])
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


def fill_interior(ink, weak, bands, box, excludes, closures, columns, ticks=(), close_px=CLOSE_PX,
                  open_lines=(), exclude_polys=(), debug=None):
    """The open passage inside one plan section, as polygons with holes.

    Walls are the long pencil strokes in the box: faint pencil (`weak`) counts
    where it touches firm pencil (`ink`), and strokes are kept when their group
    spans at least WALL_MIN px, so floor symbols (dashes, dots, + marks) are
    not walls. `closures` are hand-placed polylines that count as wall: lines
    across open passage ends and leads, and traces of dashed walls (dashes are
    too short to count on their own) and breakdown walls. The right-angle ticks of cross-section
    cuts (`ticks`: pairs of cut "from" and "tick" points) are blanked first,
    so a tick beside a wall never pens off a pocket. After closing small gaps, every non-wall area that doesn't reach
    the box edge is passage, except the areas holding a `columns` point.
    Then each wall pixel goes to whichever is nearer, passage or outside
    (columns count as outside), as for the cross sections: walls split down
    the middle and ledges and symbols inside the passage are filled. The
    split is made on a lightly smoothed signed distance (SMOOTH_SIGMA), so the
    edge follows the middle of the pencil line without pixel steps.
    """
    x0, y0, x1, y1 = box[0] - FILL_PAD, box[1] - FILL_PAD, box[2] + FILL_PAD, box[3] + FILL_PAD
    strong = ink[y0:y1, x0:x1]
    w = weak[y0:y1, x0:x1]
    n, lab = cv2.connectedComponents(w)
    touch = np.zeros(n, bool)
    touch[np.unique(lab[(strong > 0) & (w > 0)])] = True
    touch[0] = False
    m = (touch[lab] | (strong > 0)).astype(np.uint8)
    m |= bridge_bands(m, bands[y0:y1, x0:x1])
    for ex0, ey0, ex1, ey1 in excludes:
        m[max(ey0 - y0, 0):max(ey1 - y0, 0), max(ex0 - x0, 0):max(ex1 - x0, 0)] = 0
    for poly in exclude_polys:  # symbols inside the passage that sit close to a wall
        cv2.fillPoly(m, [np.array(poly, np.int32) - (x0, y0)], 0)
    for frm, tip in ticks:
        a, b = (frm[0] - x0, frm[1] - y0), (tip[0] - x0, tip[1] - y0)
        cv2.line(m, a, b, 0, TICK_BLANK)
        cv2.circle(m, a, TICK_BLANK, 0, -1)
    n, lab, st, _ = cv2.connectedComponentsWithStats(cv2.dilate(m, np.ones((GROUP_PX - 2,) * 2, np.uint8)))
    long_ = np.hypot(st[:, 2], st[:, 3]) >= WALL_MIN
    long_[0] = False
    wall = (long_[lab] & (m > 0)).astype(np.uint8)
    wall = cv2.morphologyEx(wall, cv2.MORPH_CLOSE,
                            cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (close_px, close_px)))
    # Hand lines go in after the closing, so a narrow canyon between two of
    # them is not closed up.
    # A passage only a few px wide (a canyon) closes up into wall; `open_lines`
    # are hand-drawn centre lines along such passages, cleared of wall.
    for line in open_lines:
        cv2.polylines(wall, [np.array(line, np.int32) - (x0, y0)], False, 0, 3)
    for line in closures:
        cv2.polylines(wall, [np.array(line, np.int32) - (x0, y0)], False, 1, 2)
    n, lab, st, _ = cv2.connectedComponentsWithStats(1 - wall, connectivity=4)
    edge = set(np.unique(np.r_[lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    col = set()
    for cx, cy in columns:  # every free area within 4 px (a symbol can split a column)
        win = lab[cy - y0 - 4:cy - y0 + 5, cx - x0 - 4:cx - x0 + 5].ravel()
        col |= {int(v) for v in win if v > 0}
    inside = [i for i in range(1, n) if i not in edge and i not in col]
    passage = np.isin(lab, inside)
    if debug is not None:  # for checking: labels, walls and the crop origin
        debug.update(lab=lab, wall=wall, edge=edge, origin=(x0, y0))
    outside = (lab > 0) & ~passage
    # Hand out the wall pixels: each goes to whichever is nearer, passage or
    # outside, so a wall is split down its middle. Columns count as outside.
    d_in = cv2.distanceTransform((~passage).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    d_out = cv2.distanceTransform((~outside).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    side = cv2.GaussianBlur(d_out - d_in, (0, 0), SMOOTH_SIGMA)  # > 0 on the passage side
    fill = (side > 0).astype(np.uint8)
    if debug is not None:
        debug.update(side=side, passage=passage, outside=outside)
    cs, hier = cv2.findContours(fill.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    polys = []
    for i, c in enumerate(cs):
        if hier[0][i][3] >= 0 or cv2.contourArea(c) < MIN_AREA:
            continue
        pts = lambda c: [[int(x) + x0, int(y) + y0] for x, y in cv2.approxPolyDP(c, 0.7, True)[:, 0]]
        holes, j = [], hier[0][i][2]
        while j >= 0:
            if cv2.contourArea(cs[j]) >= HOLE_MIN:
                holes.append(pts(cs[j]))
            j = hier[0][j][0]
        polys.append({"outer": pts(c), "holes": holes})
    area = int(fill.sum())
    return polys, area


def seg_dist(pts, line):
    """Distance from each of `pts` (N x 2) to the polyline `line`."""
    pts, line = np.asarray(pts, float), np.asarray(line, float)
    best = np.full(len(pts), np.inf)
    for a, b in zip(line[:-1], line[1:]):
        ab = b - a
        t = np.clip(((pts - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
        best = np.minimum(best, np.hypot(*(pts - a - t[:, None] * ab).T))
    return best


def split_at_ends(ring, lines):
    """The ring with a point added where it leaves (or meets) each hand line. Its points can be far apart
    along a straight wall, and without this the stretch up to the next one would go to the hand line."""
    out = []
    for a, b in zip(ring, ring[1:] + ring[:1]):
        out.append(a)
        n = int(np.hypot(b[0] - a[0], b[1] - a[1]))
        if n <= 2 * HAND_TOL:
            continue
        pts = np.linspace(a, b, n + 1)
        near = np.min([seg_dist(pts, line) for line in lines], axis=0) <= HAND_TOL
        for i in np.flatnonzero(near[1:] != near[:-1]):
            p = [int(v) for v in np.round(pts[i + 1])]
            if p not in (a, b, out[-1]):
                out.append(p)
    return out


def wall_lines(polys, closures, dashed_walls, sid, breakdown_walls=(), joins=()):
    """The walls found, as polylines: the edge of the passage fill.

    The fill edge runs down the middle of each wall, so it is the wall's
    centre line. Each ring (outer edge or column hole) is cut into runs by
    what made it: "wall" (pencil wall), "column" (outline of a column left
    unshaded), "closure" (a hand-placed closure), "dashed_wall" or
    "breakdown_wall" (hand traces of such walls), or "join" (solid wall across
    a gap in the pencil). An edge point within HAND_TOL px of a hand line
    belongs to that hand line. Runs share their end points, so they join up.
    Every run has the passage on its left, as a breakdown wall needs.
    """
    out = []
    rings = [(p["outer"], "wall") for p in polys] + [(h, "column") for p in polys for h in p["holes"]]
    hand = [*closures, *dashed_walls, *breakdown_walls, *joins]
    for ring, base in rings:
        ring = split_at_ends(ring, hand) if hand else ring
        pts = np.asarray(ring)
        kind = np.array([base] * len(pts), dtype=object)
        for lines, name in ((dashed_walls, "dashed_wall"), (breakdown_walls, "breakdown_wall"), (closures, "closure"), (joins, "join")):
            for line in lines:
                kind[seg_dist(pts, line) <= HAND_TOL] = name
        if (kind == kind[0]).all():
            out.append({"type": kind[0], "closed": True, "pts": ring})
            continue
        start = int(np.flatnonzero(kind != np.roll(kind, 1))[0])  # begin at a change of type
        order = list(range(start, len(pts))) + list(range(start))
        run = [order[0]]
        for i in order[1:] + [order[0]]:
            if kind[i] != kind[run[0]]:
                out.append({"type": kind[run[0]], "closed": False, "pts": [ring[j] for j in run + [i]]})
                run = [i]
            else:
                run.append(i)
        if len(run) > 1:
            out.append({"type": kind[run[0]], "closed": False, "pts": [ring[j] for j in run]})
    for n, w in enumerate(out, 1):
        w["id"] = f"{sid}-w{n}"
    return [{"id": w["id"], "type": w["type"], "closed": w["closed"], "pts": w["pts"]} for w in out]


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
    ink, bands = pencil_mask(gray, pages=spec.get("pages", []))
    weak, _ = pencil_mask(gray, WEAK_TH, spec.get("pages", []))

    common, ticks = [], []
    if spec.get("cross_sections"):
        xs_path = os.path.join(os.path.dirname(spec_path), spec["cross_sections"])
        for s in json.load(open(xs_path))["sections"]:
            b = s["section_box"]
            common.append([b[0] - XS_PAD, b[1] - XS_PAD, b[2] + XS_PAD, b[3] + XS_PAD])
            ticks.append((s["cut"]["from"], s["cut"]["tick"]))

    results = []
    for s in spec["sections"]:
        box, set_by, groups = fit_box(ink, bands, s["search_box"], common + s.get("exclude", []))
        fill = s.get("fill", {})
        polys, area = fill_interior(ink, weak, bands, box, common + s.get("exclude", []) + fill.get("exclude", []),
                                    fill.get("closures", []) + fill.get("dashed_walls", []) + fill.get("breakdown_walls", [])
                                    + fill.get("joins", []),
                                    fill.get("columns", []), ticks, fill.get("close_px", CLOSE_PX),
                                    fill.get("open_lines", []), fill.get("exclude_polys", []))
        view = s.get("view", "plan")
        if view not in VIEWS:
            sys.exit(f"section {s['id']}: view must be one of {', '.join(VIEWS)}, not {view!r}. "
                     "List a projected profile under manual_review instead.")
        results.append({"id": s["id"], "name": s.get("name", ""),
                        **({"view": view, "up_deg": s.get("up_deg", 0)} if view != "plan" else
                           {"north_deg": s["north_deg"]} if "north_deg" in s else {}), "box": box,
                        "edge_set_by": set_by, "pencil_groups": groups,
                        "confidence": s.get("confidence", "high"), "note": s.get("note", ""),
                        "passage": polys, "passage_area_px": area,
                        "walls": wall_lines(polys, fill.get("closures", []), fill.get("dashed_walls", []), s["id"],
                                            fill.get("breakdown_walls", []), fill.get("joins", [])),
                        "closures": fill.get("closures", []), "dashed_walls": fill.get("dashed_walls", []),
                        **{k: fill[k] for k in ("breakdown_walls", "joins") if k in fill},
                        "columns": fill.get("columns", []), "open_lines": fill.get("open_lines", []),
                        "exclude_polys": fill.get("exclude_polys", []),
                        "fill_note": fill.get("note", "")})
        print(s["id"], box, set_by, "passage px:", area, "pieces:", len(polys),
              "holes:", sum(len(p["holes"]) for p in polys))

    # Image: the scan with a numbered box per section, and a legend panel.
    im = Image.open(scan).convert("RGB")
    shade = Image.new("L", im.size, 0)
    ds = ImageDraw.Draw(shade)
    for r in results:
        for p in r["passage"]:
            ds.polygon([tuple(q) for q in p["outer"]], fill=255)
            for h in p["holes"]:
                ds.polygon([tuple(q) for q in h], fill=0)
    im = Image.composite(Image.blend(im, Image.new("RGB", im.size, GREEN), 0.45), im, shade)
    d = ImageDraw.Draw(im)
    for r in results:
        for line in r["closures"]:
            d.line([tuple(q) for q in line], fill=ORANGE, width=3)
        for line in r["dashed_walls"]:
            d.line([tuple(q) for q in line], fill=BLUE, width=3)
        for line in r.get("breakdown_walls", []):
            d.line([tuple(q) for q in line], fill=MAGENTA, width=3)
        for w in r["walls"]:  # detected pencil walls and column outlines
            if w["type"] in ("wall", "column", "join"):
                q = [tuple(p) for p in w["pts"]] + ([tuple(w["pts"][0])] if w["closed"] else [])
                d.line(q, fill=RED, width=3, joint="curve")
    f_num, f_leg = font(34), font(26)
    review = spec.get("manual_review", [])
    for m in review:
        d.rectangle(m["box"], outline=GREY, width=4)
        d.text((m["box"][0] + 8, m["box"][1] + 6), "manual review", fill=GREY, font=f_leg)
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
    d.text((x + 55, y), "Passage section (walls and interior only)", fill="black", font=f_leg)
    y += 50
    d.rectangle([x, y + 4, x + 40, y + 34], fill=(140, 190, 150))
    d.text((x + 55, y), "Open passage (columns left unshaded)", fill="black", font=f_leg)
    y += 50
    d.line([x, y + 18, x + 40, y + 18], fill=RED, width=4)
    d.text((x + 55, y), "Wall line found (centre of the pencil wall, columns too)", fill="black", font=f_leg)
    y += 50
    d.line([x, y + 18, x + 40, y + 18], fill=ORANGE, width=4)
    d.text((x + 55, y), "Closure line placed by hand (open end or lead)", fill="black", font=f_leg)
    y += 50
    d.line([x, y + 18, x + 40, y + 18], fill=BLUE, width=4)
    d.text((x + 55, y), "Dashed wall, traced by hand", fill="black", font=f_leg)
    if any("breakdown_walls" in r for r in results):
        y += 50
        d.line([x, y + 18, x + 40, y + 18], fill=MAGENTA, width=4)
        d.text((x + 55, y), "Breakdown wall, traced by hand", fill="black", font=f_leg)
    y += 60
    for r in results:
        b = r["box"]
        size = f"{b[2] - b[0]} x {b[3] - b[1]} px" if b else "no ink found"
        flag = "" if r["confidence"] == "high" else f"  [{r['confidence']} confidence]"
        d.text((x, y), f"{r['id']}. {r['name']}  ({VIEW_NAMES[r.get('view', 'plan')]}, {size}){flag}", fill=PURPLE, font=f_leg)
        y += 36
        for line in wrap(r["note"] + (" Fill: " + r["fill_note"] if r["fill_note"] else ""), 70):
            d.text((x + 30, y), line, fill="black", font=font(22))
            y += 30
        y += 18
    out.save(out_img, quality=90)

    if out_json:
        json.dump({"image": spec["image"], "units": "scan px, x right, y down",
                   "box_format": "[x0, y0, x1, y1]",
                   "sections": results, **({"manual_review": review} if review else {})}, open(out_json, "w"), indent=2)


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
