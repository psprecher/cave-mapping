"""Check and draw the floor detail of a scanned cave sketch: areas, single symbols, and blocks and flowstone lines.

Also takes the boulders and dripstone drawn in an extended profile (scrap "extended-1"), as points and lines.

Reads a spec (JSON) of what was read by eye, plus plan-sections.json and (if there is one) ledges.json beside it, and writes the
finished shapes as JSON and as an image over the scan. Floor covered by one kind of mark is an area. A mark on its
own, or among marks of other kinds, is a point. The spec has:
  - "areas": "id", "scrap" (such as "plan-1"), "type" (a Therion area type; mud is "clay"), and
    "border": corners in order, each [x, y], "l3" (all of ledge 3) or ["l3", [x, y], [x, y]] (ledge 3 between the
    points nearest to these two). It may run over the walls, since an area stops at them.
    "marks": [[x, y], ...], every symbol seen in it: the evidence for the area.
    "holes": optional ledge names, such as ["l2"], closed ledges that are left out of the area.
  - "points": "id", "scrap", "type" (a Therion point type) and "at", the middle of the symbol.
    A clay symbol is three dashes, so one point stands for a cluster of mud dashes: give "marks": [[x, y], ...], every
    dash in it, in place of "at", and the point goes in their middle ("at" can still say where, if that is a bad spot).
  - "lines": "id", "scrap", "type" ("rock-border" or "flowstone"), "points" and "closed". The curves of flowstone
    bulge to the left of the points' direction.
  - "left_out": [{"at": [x, y], "note": "..."}], marks that can't be read, for a person to look at.
A point or left-out mark can have "label_at": [x, y], where its label goes on the image, when the default spot is crowded.
Any item can have a "note", and "uncertain": true with a note saying what is in doubt, or "confirmed": true once a
person has checked it.
The spec also has "image" (the scan, relative to the spec) and "title".

It is an error when a mark or point is outside its passage, off the pencil, or when a mark is outside its area. Clay
points too close to each other are an error too: put their dashes in one point.

Usage:
  python annotate_floor.py <floor.spec.json> <out.jpg> <out.json>
"""
import json
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, "..", "ledges"), os.path.join(HERE, "..", "cavemap")]
from annotate_ledges import PENCIL, flatten, font, wrap
from build_scraps import column_pieces

AREAS = {"water": ("Water", (43, 108, 196)), "clay": ("Mud", (150, 90, 40)), "sand": ("Sand", (200, 150, 0)),
         "pebbles": ("Pebbles", (93, 107, 115)), "debris": ("Debris", (110, 110, 60)), "bedrock": ("Bedrock", (90, 90, 90))}
POINTS = {"bedrock": ("Bedrock", (0, 130, 90)), "clay": ("Mud", (150, 90, 40)),
          "sand": ("Sand", (200, 150, 0)), "pebbles": ("Pebbles", (93, 107, 115)), "debris": ("Debris", (110, 110, 60)),
          "blocks": ("Blocks", (170, 40, 120)), "flowstone": ("Flowstone", (142, 63, 191)),
          "stalactite": ("Stalactite", (142, 63, 191)), "stalagmite": ("Stalagmite", (142, 63, 191)), "pillar": ("Column", (142, 63, 191))}
LINES = {"rock-border": ("Breakdown block", (170, 40, 120), "B"), "flowstone": ("Flowstone", (142, 63, 191), "F")}
UNSURE = (215, 40, 30)
CLAY_SPACING = 40  # px, about 1.5 times the width of the clay symbol in the editor: the least between two clay points
OFF_PENCIL = 5  # px; a mark or point further than this from any pencil is an error


def dist(a, b):
    return float(np.hypot(a[0] - b[0], a[1] - b[1]))


def nearest(pts, p):
    return min(range(len(pts)), key=lambda i: dist(pts[i], p))


def border_points(area, ledges):
    """The corners of an area, with the ledges that it follows filled in and its holes cut out."""
    out = []
    for part in area["border"]:
        if isinstance(part[0], (int, float)):
            out.append(part)
            continue
        if isinstance(part, str):
            pts = ledges[part[1:]]
            if out and dist(pts[-1], out[-1]) < dist(pts[0], out[-1]):
                pts = pts[::-1]
        else:
            pts = ledges[part[0][1:]]
            i, j = nearest(pts, part[1]), nearest(pts, part[2])
            pts = pts[i:j + 1] if i <= j else pts[j:i + 1][::-1]
        out += pts
    out = [p for i, p in enumerate(out) if p != out[i - 1]]
    turn = lambda pts: cv2.contourArea(np.array(pts, np.int32), oriented=True) > 0
    for name in area.get("holes", []):
        # An area has one outline, so a hole is joined to it by a cut of no width, and runs the other way round.
        hole = ledges[name[1:]]
        if turn(hole) == turn(out):
            hole = hole[::-1]
        i, j = min(((i, j) for i in range(len(out)) for j in range(len(hole))), key=lambda ij: dist(out[ij[0]], hole[ij[1]]))
        out = out[:i + 1] + hole[j:] + hole[:j + 1] + out[i:]
    return [[int(x), int(y)] for x, y in out]


def mask_of(shape, pts):
    m = np.zeros(shape, np.uint8)
    cv2.fillPoly(m, [np.array(pts, np.int32)], 1)
    return m


def passage(shape, section):
    """The open passage of a plan section: inside its outline, without the columns."""
    columns = column_pieces(section["walls"])

    def chain(walls):
        rings = []
        for w in walls:
            if rings and dist(rings[-1][-1], w["pts"][0]) <= 2:
                rings[-1] += w["pts"]
            else:
                rings.append(list(w["pts"]))
        return rings

    outer = chain([w for w in section["walls"] if w["id"] not in columns])
    if len(outer) != 1:
        sys.exit(f"{section['id']}: the wall pieces do not follow each other into one outline")
    m = mask_of(shape, outer[0])
    for ring in chain([w for w in section["walls"] if w["id"] in columns]):
        m[mask_of(shape, ring) > 0] = 0
    return m


def draw(scan, spec, areas, points, lines, out):
    """The drawing at double size with the floor detail over it, and a list beside it."""
    k, pad, panel = 2, 60, 1500
    boxes = np.vstack([np.argwhere(a["mask"])[:, ::-1] for a in areas] + [np.array([p["at"] for p in points])])
    im = Image.open(scan).convert("RGB")
    x0, y0 = np.maximum(boxes.min(0) - pad, 0).tolist()
    x1, y1 = np.minimum(boxes.max(0) + pad, im.size).tolist()
    im = im.crop((x0, y0, x1, y1))
    im = np.array(Image.blend(im, Image.new("RGB", im.size, "white"), 0.25).resize((im.width * k, im.height * k), Image.BICUBIC))
    for a in areas:
        m = cv2.resize(a["mask"][y0:y1, x0:x1], (im.shape[1], im.shape[0]), interpolation=cv2.INTER_NEAREST)
        colour = np.array(AREAS[a["type"]][1])
        im[m > 0] = (im[m > 0] * (0.72 + 0.28 * colour / 255)).astype(np.uint8)
        edge, _ = cv2.findContours(m, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
        cv2.drawContours(im, edge, -1, AREAS[a["type"]][1], 2)
    im = Image.fromarray(im)
    d = ImageDraw.Draw(im)
    at = lambda p: ((p[0] - x0 + 0.5) * k, (p[1] - y0 + 0.5) * k)
    f = font(20)

    def tag(xy, text, colour, unsure):
        box = d.textbbox(xy, text, font=f, anchor="mm")
        edge = UNSURE if unsure else colour
        d.rectangle([box[0] - 4, box[1] - 3, box[2] + 4, box[3] + 3], fill="white", outline=edge, width=3 if unsure else 2)
        d.text(xy, text, fill=edge, font=f, anchor="mm")

    for a in areas:
        for m in a["marks"]:
            x, y = at(m)
            d.ellipse([x - 17, y - 11, x + 17, y + 11], outline=AREAS[a["type"]][1], width=2)
    for g in lines:
        p = [at(q) for q in g["points"] + (g["points"][:1] if g["closed"] else [])]
        d.line(p, fill=LINES[g["type"]][1], width=5, joint="curve")
        tag((p[-1][0] + 22, p[-1][1] + 14), LINES[g["type"]][2] + g["id"], LINES[g["type"]][1], g["uncertain"])
    label_at = {p["id"]: p["label_at"] for p in spec["points"] if "label_at" in p}
    for p in points:
        for m in p.get("marks", []):
            x, y = at(m)
            d.ellipse([x - 17, y - 11, x + 17, y + 11], outline=POINTS[p["type"]][1], width=2)
        x, y = at(p["at"])
        colour = UNSURE if p["uncertain"] else POINTS[p["type"]][1]
        d.ellipse([x - 26, y - 26, x + 26, y + 26], outline=colour, width=3)
        tag(at(label_at[p["id"]]) if p["id"] in label_at else (x + 30, y - 28), "P" + p["id"] + ("?" if p["uncertain"] else ""), POINTS[p["type"]][1], p["uncertain"])
    for a in areas:
        # the label goes where there is most room: far from the edge, the marks and the points
        free = a["mask"].copy()
        free[0] = free[-1] = 0
        for q in a["marks"] + [p["at"] for p in points]:
            cv2.circle(free, q, 9, 0, -1)
        y, x = np.unravel_index(np.argmax(cv2.distanceTransform(free, cv2.DIST_L2, 5)), free.shape)
        tag(at((x, y)), "A" + a["id"] + ("?" if a["uncertain"] else ""), AREAS[a["type"]][1], a["uncertain"])
    for n, m in enumerate(spec.get("left_out", []), 1):
        x, y = at(m["at"])
        d.ellipse([x - 28, y - 28, x + 28, y + 28], outline=UNSURE, width=3)
        tag(at(m["label_at"]) if "label_at" in m else (x + 32, y + 28), f"x{n}", UNSURE, True)

    page = Image.new("RGB", (im.width + panel, im.height), "white")
    page.paste(im, (0, 0))
    d = ImageDraw.Draw(page)
    x, y, width = im.width + 40, 40, panel - 80
    f_note, f_head = font(24), font(28)

    def rows(title, items):
        nonlocal y
        if not items:
            return
        y += 24
        d.text((x, y), title, fill="black", font=f_head)
        y += 46
        for text, note, colour in items:
            d.text((x, y), text, fill=colour, font=f_note)
            for line in wrap(d, note, f_note, width - 90):
                d.text((x + 90, y), line, fill="black", font=f_note)
                y += 32
            y += 10

    d.text((x, y), spec["title"], fill="black", font=font(40))
    y += 60
    unsure = [(t + i["id"] + "?", i["note"], UNSURE) for t, items in (("A", areas), ("P", points)) for i in items if i["uncertain"]]
    unsure += [(LINES[g["type"]][2] + g["id"] + "?", g["note"], UNSURE) for g in lines if g["uncertain"]]
    unsure += [(f"x{n}", "Not added. " + m["note"], UNSURE) for n, m in enumerate(spec.get("left_out", []), 1)]
    rows("To check", unsure)
    rows("Areas (each circled mark is a symbol on the sketch)",
         [("A" + a["id"], f"{AREAS[a['type']][0]}. {a['note']}", AREAS[a["type"]][1]) for a in areas if not a["uncertain"]])
    sure = {t: [p["id"] for p in points if p["type"] == t and not p["uncertain"]] for t in POINTS}
    rows("Points", [("P", f"{POINTS[t][0]}: " + ", ".join(ids) + ".", POINTS[t][1]) for t, ids in sure.items() if ids])
    rows("Lines", [(LINES[g["type"]][2] + g["id"], f"{LINES[g['type']][0]}. {g['note']}", LINES[g["type"]][1]) for g in lines if not g["uncertain"]])
    if y > page.height:
        sys.exit(f"The list needs {y - page.height} px more than the image has: shorten the notes")
    page.save(out, quality=88)


def main(spec_path, out_img, out_json):
    here = os.path.dirname(spec_path)
    load = lambda name: json.load(open(os.path.join(here, name), encoding="utf-8"))
    spec, plans = load(os.path.basename(spec_path)), load("plan-sections.json")
    ledge_file = load("ledges.json") if os.path.exists(os.path.join(here, "ledges.json")) else {"image": spec["image"], "ledges": []}
    if not spec["image"] == plans["image"] == ledge_file["image"]:
        sys.exit("floor.spec.json, plan-sections.json and ledges.json are for different scans")
    scan = os.path.join(here, spec["image"])
    flat, _ = flatten(cv2.imread(scan, cv2.IMREAD_GRAYSCALE))
    off = cv2.distanceTransform((flat >= PENCIL).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    open_floor = {f"{s.get('view', 'plan')}-{s['id']}": passage(flat.shape, s) for s in plans["sections"]}
    ledges = {g["id"]: g["points"] for g in ledge_file["ledges"]}

    errors = []

    def check(name, at, inside):
        x, y = at
        if not inside[y, x]:
            errors.append(f"{name}: {at} is outside")
        if off[y, x] > OFF_PENCIL:
            errors.append(f"{name}: {at} is {off[y, x]:.0f} px from the pencil")

    def item(g, **extra):
        return {"id": g["id"], "scrap": g["scrap"], "type": g["type"], **extra, "uncertain": g.get("uncertain", False),
                **({"confirmed": True} if g.get("confirmed") else {}), "note": g.get("note", "")}

    areas, points = [], []
    for g in spec.get("areas", []):
        pts = border_points(g, ledges)
        inside = mask_of(flat.shape, pts) & open_floor[g["scrap"]]
        for m in g["marks"]:
            check(f"area {g['id']}", m, inside)
        areas.append(item(g, points=pts, marks=g["marks"]) | {"mask": inside})
    for i, a in enumerate(areas):
        for b in areas[:i]:
            if (n := int((a["mask"] & b["mask"]).sum())) > 150:
                errors.append(f"areas {b['id']} and {a['id']} overlap by {n} px")
    for g in spec["points"]:
        name, inside, marks = f"point {g['id']}", open_floor[g["scrap"]], g.get("marks")
        for m in marks or [g["at"]]:
            check(name, m, inside)
        at = g.get("at") or [round(v) for v in np.mean(marks, axis=0).tolist()]
        if marks:
            if not inside[at[1], at[0]]:
                errors.append(f"{name}: the middle of its marks, {at}, is outside: set \"at\"")
            errors += [f"{name}: {m} is too far from {at} for one symbol" for m in marks if dist(m, at) > CLAY_SPACING]
        points.append(item(g, at=at, **({"marks": marks} if marks else {})))
    clay = [p for p in points if p["type"] == "clay"]
    for i, p in enumerate(clay):
        errors += [f"points {q['id']} and {p['id']}: clay points {dist(p['at'], q['at']):.0f} px apart, put their dashes in one"
                   for q in clay[:i] if q["scrap"] == p["scrap"] and dist(p["at"], q["at"]) < CLAY_SPACING]
    lines = [item(g, closed=g.get("closed", False), points=g["points"]) for g in spec.get("lines", [])]
    for kind, items in (("area", areas), ("point", points), ("line", lines)):
        keys = [(g["type"] if kind == "line" else "", g["id"]) for g in items]
        if len(set(keys)) < len(keys):
            errors.append(f"two {kind}s have the same id")
        errors += [f"{kind} {g['id']}: uncertain, but no note says why" for g in items if g["uncertain"] and not g["note"]]
        errors += [f"{kind} {g['id']}: both uncertain and confirmed" for g in items if g["uncertain"] and g.get("confirmed")]
    if errors:
        sys.exit("\n".join(errors))

    draw(scan, spec, areas, points, lines, out_img)
    for a in areas:
        del a["mask"]
    row = lambda items: "[\n" + ",\n".join("    " + json.dumps(g, ensure_ascii=False) for g in items) + "\n  ]"
    with open(out_json, "w", encoding="utf-8") as fh:
        fh.write('{\n  "image": ' + json.dumps(spec["image"]) + ',\n  "units": "scan px, x right, y down; an area stops at the walls"'
                 + "".join(f',\n  "{k}": {row(v)}' for k, v in (("areas", areas), ("points", points), ("lines", lines), ("left_out", spec.get("left_out", []))))
                 + "\n}\n")
    print(f"{len(areas)} areas, {len(points)} points, {len(lines)} lines, "
          f"{sum(g['uncertain'] for g in areas + points + lines)} uncertain, {len(spec.get('left_out', []))} left out")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
