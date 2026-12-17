"""Annotate the cross sections on a scanned cave sketch.

Reads a spec (JSON) of hand-read marks and writes an annotated image plus a
JSON of the results. For each cross section the spec gives:
  - "search_box": [x0, y0, x1, y1] roughly around the section outline (the
    passage profile). Keep the side dashes and leader lines out of it where
    possible, and do not let it touch another drawing.
  - "cut": the cut line on the plan, as an ordered pair plus the tick:
      "from": the end with the right-angle tick (the side away from the drawn
              section), "to": the end where the leader runs off to the
              section, "tick": the tip of the tick. from->tick is the viewing
              direction.
  - "note": one line for the legend: where it is and what the leader looks like.

The script finds the open passage inside each outline (one or more regions; a
cut through a column gives several), fits the section box to those regions,
and draws: a red box and number on each section, green fill for each region,
a blue cut line with an arrow for the viewing direction, and a dashed
connector from the cut to its section. All coordinates are scan pixels,
x right, y down, north up the page unless the spec says otherwise.

Usage:
  python annotate_cross_sections.py <scan.jpg> <spec.json> <out.jpg> [out.json]
"""
import json
import math
import sys
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

RED = (215, 48, 31)
GREEN = (20, 150, 70)
BLUE = (33, 102, 222)
GREY = (90, 90, 90)
RAW_TH = 205  # pencil vs paper, for splitting the line between region and outside
BOX_MARGIN = 3  # px around the fitted regions

COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]

def view_dir(frm, tick, north_deg=0):
    """Compass direction of from->tick. north_deg: page bearing of the north
    arrow, clockwise from straight up (0 when north is up the page)."""
    dx, dy = tick[0] - frm[0], frm[1] - tick[1]
    ang = (math.degrees(math.atan2(dx, dy)) - north_deg) % 360
    return COMPASS[int((ang + 22.5) // 45) % 8], round(ang)

def tick_side(frm, to, tick):
    """Which side of the from->to line the tick points to, as seen on the page."""
    cross = (to[0] - frm[0]) * (tick[1] - frm[1]) - (to[1] - frm[1]) * (tick[0] - frm[0])
    return "right" if cross > 0 else "left"

def section_regions(gray, box, pad=8):
    """Enclosed regions of a section outline, as polygons in scan px.

    Pencil pixels inside the box (plus a small pad) are thresholded and closed
    to seal small gaps; every non-ink area that does not touch the crop's edge
    is a region. A cut through a column gives two or more separate regions.
    A gap in the pencil line makes a region leak to the edge and vanish, so
    several threshold and closing settings are tried and the one that encloses
    the most area is kept.
    """
    x0, y0, x1, y1 = box
    P = 40  # wider context for background flattening
    c = gray[y0 - P:y1 + P, x0 - P:x1 + P].astype(np.float32)
    flat = np.clip(c / cv2.GaussianBlur(c, (0, 0), 15) * 255, 0, 255).astype(np.uint8)
    flat = flat[P - pad:P + (y1 - y0) + pad, P - pad:P + (x1 - x0) + pad]
    best, best_area = [], 0
    for k in (3, 5, 7, 9, 11):
        for th in (150, 165, 180, 195):
            ink = (flat < th).astype(np.uint8)
            ink = cv2.morphologyEx(ink, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
            num, lab, st, _ = cv2.connectedComponentsWithStats(1 - ink, connectivity=4)
            edge = set(np.unique(np.r_[lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
            keep = [i for i in range(1, num) if i not in edge and st[i, 4] > 40]
            total = sum(st[i, 4] for i in keep)
            if total > best_area:
                best_area, best = total, (lab, keep, edge, st, flat < RAW_TH)
    if not best:
        return []
    lab, keep, edge, st, raw_ink = best
    # The free area stops at the inner edge of the pencil line, which rounds off
    # sharp corners. Split the line down its middle instead: each dark pencil
    # pixel goes to whichever is nearer, a region or the outside. Only real pencil
    # pixels are handed out (not the gaps that closing bridged), so a thin strip of
    # rock between two regions, e.g. a column, stays unfilled.
    outside = np.isin(lab, list(edge)) & (lab > 0)
    ink = lab == 0
    dists = [cv2.distanceTransform((~outside).astype(np.uint8), cv2.DIST_L2, 5)]
    for i in keep:
        dists.append(cv2.distanceTransform((lab != i).astype(np.uint8), cv2.DIST_L2, 5))
    owner = np.argmin(np.stack(dists), axis=0)  # 0 = outside, j = keep[j-1]
    polys = []
    for j in sorted(range(1, len(keep) + 1), key=lambda j: st[keep[j - 1], 0]):  # left to right
        m = ((lab == keep[j - 1]) | (ink & raw_ink & (owner == j))).astype(np.uint8)
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))  # pencil grain
        cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        cnt = cv2.approxPolyDP(max(cs, key=cv2.contourArea), 1.0, True)[:, 0]
        polys.append([(int(x) + x0 - pad, int(y) + y0 - pad) for x, y in cnt])
    return polys

def poly_area(pts):
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]))) / 2

def arrow(d, a, b, color, width=6, head=16):
    d.line((a, b), fill=color, width=width)
    ang = math.atan2(b[1] - a[1], b[0] - a[0])
    pts = [b] + [(b[0] - head * math.cos(ang + s), b[1] - head * math.sin(ang + s)) for s in (0.45, -0.45)]
    d.polygon(pts, fill=color)

def font(size, bold=False):
    name = "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"
    try:
        return ImageFont.truetype(f"/usr/share/fonts/truetype/dejavu/{name}", size)
    except OSError:
        return ImageFont.load_default()

def badge(d, xy, n, color, r=24):
    x, y = xy
    d.ellipse((x - r, y - r, x + r, y + r), fill=color, outline="white", width=3)
    d.text((x, y), str(n), fill="white", font=font(28, True), anchor="mm")

def dashed(d, a, b, color, dash=10, gap=8, width=3):
    (x0, y0), (x1, y1) = a, b
    length = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5 or 1
    t = 0.0
    while t < length:
        t1 = min(t + dash, length)
        d.line((x0 + (x1 - x0) * t / length, y0 + (y1 - y0) * t / length,
                x0 + (x1 - x0) * t1 / length, y0 + (y1 - y0) * t1 / length), fill=color, width=width)
        t += dash + gap

def to_box_edge(a, b, box):
    """Point where the segment from a to the box centre b first meets the box."""
    (ax, ay), (bx, by) = a, b
    t = 1.0
    for lo, hi, p, q in ((box[0], box[2], ax, bx), (box[1], box[3], ay, by)):
        if q != p:
            for edge in (lo, hi):
                s = (edge - p) / (q - p)
                if 0 <= s < t and (p <= lo or p >= hi):
                    x, y = ax + (bx - ax) * s, ay + (by - ay) * s
                    if box[0] - 1 <= x <= box[2] + 1 and box[1] - 1 <= y <= box[3] + 1:
                        t = s
    return ax + (bx - ax) * t, ay + (by - ay) * t

def wrap(text, f, width, d):
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if d.textlength(trial, font=f) <= width:
            cur = trial
        else:
            lines.append(cur); cur = w
    lines.append(cur)
    return lines

def fit_box(polys, fallback):
    if not polys:
        return list(fallback)
    xs = [x for p in polys for x, _ in p]
    ys = [y for p in polys for _, y in p]
    m = BOX_MARGIN
    return [min(xs) - m, min(ys) - m, max(xs) + m, max(ys) + m]

def main(src, spec_path, out, json_out=None):
    spec = json.load(open(spec_path))
    north = spec.get("north_deg", 0)
    secs = []
    for s in spec["sections"]:
        c = s["cut"]
        secs.append((s["id"], tuple(s["search_box"]), tuple(c["from"]), tuple(c["to"]),
                     tuple(c["tick"]), s.get("note", "")))
    scan = Image.open(src).convert("RGB")
    W, H = scan.size
    panel = 1150
    img = Image.new("RGB", (W + panel, H), "white")
    img.paste(scan, (0, 0))
    gray = cv2.cvtColor(np.array(scan), cv2.COLOR_RGB2GRAY)
    regions = {n: section_regions(gray, box) for n, box, *_ in secs}
    boxes = {n: fit_box(regions[n], box) for n, box, *_ in secs}
    over = Image.new("RGBA", img.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(over)
    for n, _, frm, to, tick, _ in secs:
        for poly in regions[n]:
            od.polygon(poly, fill=GREEN + (95,), outline=GREEN + (255,), width=2)
        od.line((frm, to), fill=BLUE + (150,), width=14)
    img = Image.alpha_composite(img.convert("RGBA"), over).convert("RGB")
    d = ImageDraw.Draw(img)
    for n, _, frm, to, tick, _ in secs:
        box = boxes[n]
        d.rectangle(box, outline=RED, width=4)
        bx, by = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
        dashed(d, to, to_box_edge(to, (bx, by), box), GREY, width=2)
        # viewing direction: arrow from the tick end, along the sketch's tick, drawn longer
        tx, ty = tick[0] - frm[0], tick[1] - frm[1]
        k = 38 / max(1, math.hypot(tx, ty))
        arrow(d, frm, (frm[0] + tx * k, frm[1] + ty * k), BLUE)
        d.ellipse((to[0] - 7, to[1] - 7, to[0] + 7, to[1] + 7), fill=BLUE)
        # number on the far side of the line from the arrow, near the tick end
        ux, uy = to[0] - frm[0], to[1] - frm[1]
        L = math.hypot(ux, uy) or 1
        nx, ny = -uy / L, ux / L
        if nx * tx + ny * ty > 0:
            nx, ny = -nx, -ny
        mx, my = frm[0] + ux * 0.3 + nx * 30, frm[1] + uy * 0.3 + ny * 30
        badge(d, (mx, my), n, BLUE, r=20)
        badge(d, (box[0] - 22, box[1] - 22), n, RED)  # outside the box, so it hides no ink

    x0, y = W + 40, 50
    d.text((x0, y), spec.get("title", "Cross sections"), fill="black", font=font(46, True)); y += 90
    d.rectangle((x0, y + 6, x0 + 28, y + 34), outline=RED, width=4)
    d.text((x0 + 42, y), "Section (passage profile) bounding box", fill="black", font=font(32, True)); y += 52
    d.rectangle((x0, y + 6, x0 + 28, y + 34), fill=GREEN)
    d.text((x0 + 42, y), "Open passage inside the section", fill="black", font=font(32, True)); y += 52
    d.rectangle((x0, y + 14, x0 + 28, y + 26), fill=BLUE)
    d.text((x0 + 42, y), "Cut line on the plan; arrow = viewing direction", fill="black", font=font(32, True)); y += 70
    f = font(27)
    for n, _, frm, to, tick, note in secs:
        text = f"{note}. Looking {view_dir(frm, tick, north)[0]}.".replace("..", ".")
        if len(regions[n]) > 1:
            text += f" {len(regions[n])} separate regions."
        elif not regions[n]:
            text += " No enclosed region found."
        d.text((x0, y), f"{n}.", fill=RED, font=font(27, True))
        for line in wrap(text, f, panel - 120, d):
            d.text((x0 + 45, y), line, fill="black", font=f); y += 36
        y += 18
    y += 20
    note = ("Each cut has a mark outside both walls: a leader to the section on one side, "
            "and a right-angle tick on the other side. The tick shows the viewing direction. "
            "The blue line joins the two marks across the passage.")
    for line in wrap(note, font(25), panel - 80, d):
        d.text((x0, y), line, fill=GREY, font=font(25)); y += 34
    img.save(out, quality=90)
    if json_out:
        rows = []
        for n, _, frm, to, tick, note in secs:
            name, deg = view_dir(frm, tick, north)
            rows.append({"id": n, "section_box": boxes[n], "cut": {"from": list(frm), "to": list(to),
                         "tick": list(tick), "view": name, "view_deg": deg,
                         "tick_side": tick_side(frm, to, tick)},
                         "regions": [{"area_px": poly_area(pl), "polygon": [list(pt) for pt in pl]}
                                     for pl in regions[n]],
                         "note": note})
        with open(json_out, "w") as fh:
            json.dump({"image": spec.get("image", ""), "units": "scan px, x right, y down",
                       "cut_order": "from = tick end, to = section/leader end",
                       "sections": rows}, fh, indent=2)

if __name__ == "__main__":
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    main(*sys.argv[1:5])
