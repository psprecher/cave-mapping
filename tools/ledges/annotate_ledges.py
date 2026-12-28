"""Trace the floor and ceiling ledges of a scanned cave sketch.

A ledge is a line with short ticks on one side. A solid line is a floor ledge, its ticks pointing down the drop; a
line of dashes, each with a tick, is a ceiling ledge, its ticks pointing to the lower ceiling.

Reads a spec (JSON) of ledges found by eye and writes them traced onto the pencil, as JSON and as an image. Each has:
  - "id", "scrap" (the drawing it is in, such as "plan-1") and "type": "floor-step" or "ceiling-step".
  - "guide": [[x, y], ...], a few points along the line, in either direction. They only need to be within SNAP px.
  - "ticks": [[[x, y], [x, y]], ...], each from the line to the tick's tip.
  - "closed": true for a pit, "note", and "uncertain": true with a note saying what is in doubt.
  - "label_at": [x, y], where its number goes on the image, when the default spot is crowded.
The spec also has "image" (the scan, relative to the spec), "title", and optional "left_out":
[{"at": [x, y], "note": "..."}], lines that look like ledges and are not, or can't be told.

Between guide points the line follows the darkest path, so it runs down the middle of the pencil. On a ceiling ledge
it goes straight across the gaps. It is then turned so that the ticks are on its left as seen on the page (a ceiling ledge: on its right), which is
how the scraps file says which side is down (docs/DATA_FORMAT.md). Ticks on both sides of one line are an error.

Usage:
  python annotate_ledges.py <spec.json> <out.jpg> <out.json>
"""
import heapq
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

TYPES = {"floor-step": ("Floor ledge", (225, 90, 0)), "ceiling-step": ("Ceiling ledge", (142, 63, 191))}
SNAP = 3          # px; a guide point moves to the darkest spot this near
MARGIN = 8        # px around two guide points in which the path between them may run
PENCIL = 185      # flattened grey level below which a pixel is pencil
SIMPLIFY = 0.8    # px
OFF_PENCIL = 3.0  # px; a solid ledge further than this from any pencil is reported


def flatten(gray):
    """The scan with the paper's shading divided out, lightly blurred so that a line is darkest in its middle."""
    flat = cv2.divide(gray, cv2.medianBlur(gray, 41), scale=255)
    return flat, cv2.GaussianBlur(flat, (0, 0), 1.2)


def snap(soft, p):
    x, y = p
    win = soft[y - SNAP:y + SNAP + 1, x - SNAP:x + SNAP + 1].astype(float)
    yy, xx = np.mgrid[-SNAP:SNAP + 1, -SNAP:SNAP + 1]
    dy, dx = np.unravel_index(np.argmin(win + 4 * np.hypot(xx, yy)), win.shape)
    return [int(x + dx - SNAP), int(y + dy - SNAP)]


def darkest_path(soft, a, b):
    """The path from a to b that stays on the darkest pixels (Dijkstra on a small window)."""
    x0, y0 = min(a[0], b[0]) - MARGIN, min(a[1], b[1]) - MARGIN
    win = soft[y0:max(a[1], b[1]) + MARGIN + 1, x0:max(a[0], b[0]) + MARGIN + 1]
    cost = 0.05 + (np.clip(win.astype(float) - 90, 0, None) / 165) ** 2
    start, goal = (a[1] - y0, a[0] - x0), (b[1] - y0, b[0] - x0)
    best, back, heap = {start: 0.0}, {}, [(0.0, start)]
    while heap:
        d, p = heapq.heappop(heap)
        if p == goal:
            break
        if d > best[p]:
            continue
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                q = (p[0] + dy, p[1] + dx)
                if q == p or not (0 <= q[0] < cost.shape[0] and 0 <= q[1] < cost.shape[1]):
                    continue
                nd = d + (cost[p] + cost[q]) / 2 * (dy * dy + dx * dx) ** 0.5
                if nd < best.get(q, np.inf):
                    best[q], back[q] = nd, p
                    heapq.heappush(heap, (nd, q))
    path = [goal]
    while path[-1] != start:
        path.append(back[path[-1]])
    return [[x + x0, y + y0] for y, x in reversed(path)]


def trace(soft, ledge):
    pts = [snap(soft, p) for p in ledge["guide"]]
    closed = ledge.get("closed", False)
    if ledge["type"] == "ceiling-step":
        return pts
    line = pts[:1]
    for a, b in zip(pts, pts[1:] + (pts[:1] if closed else [])):
        line += darkest_path(soft, a, b)[1:]
    if closed:
        line.pop()
    out = cv2.approxPolyDP(np.array(line, np.int32), SIMPLIFY, closed)[:, 0]
    return [[int(x), int(y)] for x, y in out]


def tick_side(pts, closed, tick):
    """> 0 when the tick's tip is on the left of the line as seen on the page (y down), < 0 on the right."""
    base, tip = np.array(tick, float)
    p = np.array(pts + pts[:1] if closed else pts, float)
    a, ab = p[:-1], np.diff(p, axis=0)
    t = np.clip(((base - a) * ab).sum(1) / np.maximum((ab ** 2).sum(1), 1e-9), 0, 1)
    d = np.hypot(*(a + t[:, None] * ab - base).T)
    u = ab[d <= d.min() + 2].sum(axis=0)  # direction near the tick's foot
    v = tip - base
    return u[1] * v[0] - u[0] * v[1]


def furthest_off(pencil_dist, pts, closed):
    """The spot on the line furthest from any pencil, and how far that is."""
    p = np.array(pts + pts[:1] if closed else pts, float)
    along = np.vstack([np.linspace(a, b, int(np.hypot(*(b - a))) + 2) for a, b in zip(p, p[1:])]).round().astype(int)
    d = pencil_dist[along[:, 1], along[:, 0]]
    return float(d.max()), along[d.argmax()].tolist()


def font(size):
    for f in ("DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            pass
    return ImageFont.load_default()


def wrap(d, text, f, width):
    lines, cur = [], ""
    for w in text.split():
        if cur and d.textlength(f"{cur} {w}", font=f) > width:
            lines.append(cur)
            cur = w
        else:
            cur = f"{cur} {w}".strip()
    return lines + [cur]


def draw(scan, spec, ledges, out):
    """The drawing at double size with the ledges over it, and a list of them beside it."""
    k, pad, panel = 2, 60, 1500
    xs = [p[0] for g in ledges for p in g["points"]]
    ys = [p[1] for g in ledges for p in g["points"]]
    im = Image.open(scan).convert("RGB")
    x0, y0 = max(min(xs) - pad, 0), max(min(ys) - pad, 0)
    im = im.crop((x0, y0, min(max(xs) + pad, im.width), min(max(ys) + pad, im.height)))
    im = Image.blend(im, Image.new("RGB", im.size, "white"), 0.35).resize((im.width * k, im.height * k), Image.BICUBIC)
    at = lambda p: ((p[0] - x0 + 0.5) * k, (p[1] - y0 + 0.5) * k)
    d = ImageDraw.Draw(im)
    for g in ledges:
        colour = TYPES[g["type"]][1]
        p = [at(q) for q in g["points"] + (g["points"][:1] if g["closed"] else [])]
        d.line(p, fill=colour, width=5, joint="curve")
        for a, b in g["ticks"]:
            d.line([at(a), at(b)], fill=colour, width=4)
    f = font(22)
    labels = {g["id"]: g["label_at"] for g in spec["ledges"] if "label_at" in g}
    for g in ledges:  # number, on the side without ticks
        i = len(g["points"]) // 2
        (ax, ay), (bx, by) = at(g["points"][i - 1]), at(g["points"][i])
        n = max(np.hypot(bx - ax, by - ay), 1)
        x, y = (ax + bx) / 2 - (by - ay) / n * 28, (ay + by) / 2 + (bx - ax) / n * 28
        if g["id"] in labels:
            x, y = at(labels[g["id"]])
        tag = g["id"] + ("?" if g["uncertain"] else "")
        box = d.textbbox((x, y), tag, font=f, anchor="mm")
        d.rectangle([box[0] - 4, box[1] - 3, box[2] + 4, box[3] + 3], fill="white", outline=TYPES[g["type"]][1], width=2)
        d.text((x, y), tag, fill=TYPES[g["type"]][1], font=f, anchor="mm")
    for n, m in enumerate(spec.get("left_out", []), 1):
        x, y = at(m["at"])
        d.ellipse([x - 16, y - 16, x + 16, y + 16], fill="white", outline=(90, 90, 90), width=3)
        d.text((x, y), f"x{n}", fill=(90, 90, 90), font=font(18), anchor="mm")

    page = Image.new("RGB", (im.width + panel, im.height), "white")
    page.paste(im, (0, 0))
    d = ImageDraw.Draw(page)
    x, y, width = im.width + 40, 40, panel - 80
    f_note, f_head = font(24), font(28)
    d.text((x, y), spec["title"], fill="black", font=font(40))
    y += 80
    for name, note in (("floor-step", "solid line, ticks point down the drop"),
                       ("ceiling-step", "dashes, ticks point to the lower ceiling")):
        label, colour = TYPES[name]
        d.line([x, y + 16, x + 60, y + 16], fill=colour, width=6)
        d.text((x + 80, y), f"{label}: {note}", fill=colour, font=f_head)
        y += 48
    y += 20
    rows = [(g["id"] + ("?" if g["uncertain"] else ""), g["note"], TYPES[g["type"]][1]) for g in ledges]
    rows += [(f"x{n}", "Left out. " + m["note"], (90, 90, 90)) for n, m in enumerate(spec.get("left_out", []), 1)]
    for tag, note, colour in rows:
        d.text((x, y), tag, fill=colour, font=f_note)
        for line in wrap(d, note, f_note, width - 90):
            d.text((x + 90, y), line, fill="black", font=f_note)
            y += 32
        y += 12
    if y > page.height:
        sys.exit(f"The list needs {y - page.height} px more than the image has: shorten the notes")
    page.save(out, quality=88)


def main(spec_path, out_img, out_json):
    with open(spec_path, encoding="utf-8") as fh:
        spec = json.load(fh)
    scan = os.path.join(os.path.dirname(spec_path), spec["image"])
    flat, soft = flatten(cv2.imread(scan, cv2.IMREAD_GRAYSCALE))
    pencil_dist = cv2.distanceTransform((flat >= PENCIL).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    ledges, errors = [], []
    if len({g["id"] for g in spec["ledges"]}) < len(spec["ledges"]):
        errors.append("two ledges have the same id")
    for g in spec["ledges"]:
        closed = g.get("closed", False)
        pts = trace(soft, g)
        sides = [tick_side(pts, closed, t) for t in g["ticks"]]
        if not sides or not (all(s > 0 for s in sides) or all(s < 0 for s in sides)):
            errors.append(f"{g['id']}: the ticks must all be on one side of the line, got {[round(s) for s in sides]}")
            continue
        if (sides[0] > 0) == (g["type"] == "ceiling-step"):
            pts.reverse()
        off, where = furthest_off(pencil_dist, pts, closed)
        if g["type"] == "floor-step" and off > OFF_PENCIL:
            print(f"check {g['id']}: {off:.1f} px from the pencil at {where}")
        ledges.append({"id": g["id"], "scrap": g["scrap"], "type": g["type"], "closed": closed, "points": pts,
                       "ticks": g["ticks"], "uncertain": g.get("uncertain", False), "note": g.get("note", "")})
    if errors:
        sys.exit("\n".join(errors))
    draw(scan, spec, ledges, out_img)
    with open(out_json, "w", encoding="utf-8") as fh:
        head = {"image": spec["image"], "units": "scan px, x right, y down; ticks on the left of the points' direction, on the right for a ceiling-step"}
        rows = ",\n".join("    " + json.dumps(g, ensure_ascii=False) for g in ledges)
        fh.write(json.dumps(head, indent=2)[:-2] + ',\n  "ledges": [\n' + rows + "\n  ],\n  \"left_out\": "
                 + json.dumps(spec.get("left_out", []), ensure_ascii=False) + "\n}\n")
    print(", ".join(f"{sum(g['type'] == t for g in ledges)} {t}" for t in TYPES))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
