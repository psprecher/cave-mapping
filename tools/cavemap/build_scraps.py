"""Build a scraps file from the annotation files of one sample page.

Usage: python tools/cavemap/build_scraps.py <sample dir> [out.scraps.json]

Reads <sample dir>/scraps.spec.json, which names the inputs and holds the hand-read extras:
- plan sections (tools/plan_sections output): one plan scrap per section, with its wall lines;
- cross sections (tools/cross_sections output): one cross-section scrap per section, its outline(s) as closed
  walls, and its cut, placed in the plan scrap that contains it;
- ledges (tools/ledges output): floor-step lines, placed in the plan scrap they fall in;
- stations, points and areas from the spec, placed in the scrap the spec names.

The default output is <sample dir>/<page id>.scraps.json. Run tools/cavemap/validate.py on it afterwards.
Re-running replaces the whole file, so make hand edits in the editor on a copy, or in the inputs.
"""
import hashlib, json, os, sys

import cv2
import numpy as np

WALL_TYPES = {  # plan_sections wall piece type -> (cavemap type, subtype, origin)
    "wall": ("wall", None, "auto"),
    "column": ("wall", None, "auto"),
    "dashed_wall": ("wall", "presumed", "manual"),
}


def thin(pts, eps=1.0, closed=False):
    """Drop points that lie within eps px of the line through their neighbours."""
    if len(pts) <= 3:
        return [list(map(int, p)) for p in pts]
    out = cv2.approxPolyDP(np.array(pts, np.int32).reshape(-1, 1, 2), eps, closed).reshape(-1, 2)
    return [[int(x), int(y)] for x, y in out]


def bbox_of(points):
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return [min(xs), min(ys), max(xs), max(ys)]


def box_dist(box, p):
    dx = max(box[0] - p[0], 0, p[0] - box[2])
    dy = max(box[1] - p[1], 0, p[1] - box[3])
    return (dx * dx + dy * dy) ** 0.5


def nearest_scrap(scraps, p):
    return min(scraps, key=lambda s: box_dist(s["bbox"], p))


def meta(origin, tool=None, review=None, note=None, confidence=None):
    m = {"origin": origin}
    if tool: m["tool"] = tool
    if confidence is not None: m["confidence"] = confidence
    if review: m["review"] = review
    if note: m["note"] = note
    return m


def build(sample_dir):
    spec = json.load(open(os.path.join(sample_dir, "scraps.spec.json")))
    inp = {k: json.load(open(os.path.join(sample_dir, v))) for k, v in spec["inputs"].items()}
    img_path = os.path.join(sample_dir, spec["image"])
    data = open(img_path, "rb").read()
    h, w = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE).shape
    frame = {"kind": "image", "image": "scan"}
    page = dict(spec["page"])
    page["images"] = [{"id": "scan", "path": spec["image"], "sha256": hashlib.sha256(data).hexdigest(),
                       "width": w, "height": h}]
    cal = dict(spec["calibration"])
    cal_note = cal.pop("note", None)
    page["calibration"] = [{"image": "scan", **cal, "meta": meta("manual", review="unreviewed", note=cal_note)}]

    # plan scraps
    plans = []
    for s in inp["plan_sections"]["sections"]:
        sid = f"plan-{s['id']}"
        lines = []
        for wpiece in s["walls"]:
            if wpiece["type"] not in WALL_TYPES:  # closures only seal open ends for the fill; not drawn on the sketch
                continue
            typ, sub, origin = WALL_TYPES[wpiece["type"]]
            line = {"id": f"{sid}-{wpiece['id'].split('-', 1)[1]}", "type": typ}
            if sub: line["subtype"] = sub
            line["closed"] = bool(wpiece["closed"])
            line["points"] = thin(wpiece["pts"], closed=wpiece["closed"])
            note = {"column": "Column outline.", "dashed_wall": "Dashed wall on the sketch, traced by hand."}.get(wpiece["type"])
            line["meta"] = meta(origin, "tools/plan_sections", "confirmed" if origin == "auto" else None, note)
            lines.append(line)
        plans.append({"id": sid, "title": s["name"], "projection": "plan", "frame": frame, "bbox": s["box"],
                      "stations": [], "lines": lines, "areas": [], "points": [], "cuts": []})
    by_id = {p["id"]: p for p in plans}

    # cross sections, and their cuts in the plan scraps
    sections = []
    for s in inp["cross_sections"]["sections"]:
        sid = f"xs-{s['id']}"
        lines = [{"id": f"{sid}-w{i + 1}", "type": "wall", "closed": True, "points": thin(r["polygon"], closed=True),
                  "meta": meta("auto", "tools/cross_sections", "confirmed")} for i, r in enumerate(s["regions"])]
        sections.append({"id": sid, "title": f"Cross section {s['id']}", "projection": "cross-section",
                         "frame": frame, "bbox": s["section_box"], "lines": lines,
                         "meta": meta("auto", "tools/cross_sections", note=s.get("note"))})
        c = s["cut"]
        mid = [(c["from"][0] + c["to"][0]) / 2, (c["from"][1] + c["to"][1]) / 2]
        nearest_scrap(plans, mid)["cuts"].append({
            "id": f"cut-{s['id']}", "from": c["from"], "to": c["to"], "look": c["tick_side"], "section": sid,
            "tick": c["tick"], "meta": meta("manual", "tools/cross_sections", "confirmed")})

    # ledges (prototype extraction: unreviewed)
    for l in inp["ledges"]["ledges"]:
        pts = l["points"]
        mid = pts[len(pts) // 2]
        nearest_scrap(plans, mid)["lines"].append({
            "id": l["id"], "type": "floor-step", "closed": False, "points": pts,
            "meta": meta("auto", "tools/ledges", "unreviewed", f"{l['ticks']} ticks found. Prototype: check the line and tick side.", 0.5)})

    # hand-read stations, points and areas
    def hand_meta(item):
        if item.get("annotated"):
            return meta("manual", "samples annotation", "unreviewed",
                        "From the boxes on book37-page10-annotated.jpg; position rough. " + item.get("note", ""))
        return meta("manual", "read by eye", "unreviewed", "Not in the annotated image; position rough. " + item.get("note", ""))

    counts = {}
    def next_id(scrap, kind):
        counts[(scrap, kind)] = counts.get((scrap, kind), 0) + 1
        return f"{scrap}-{kind}{counts[(scrap, kind)]}"

    for st in spec["stations"]:
        sc = by_id[st["scrap"]]
        sc["stations"].append({"id": f"{st['scrap']}-st-{st['name']}", "name": st["name"], "at": st["at"],
                               "label_at": st["label_at"], "label_text": st["label_text"],
                               "meta": {k: v.strip() if isinstance(v, str) else v for k, v in hand_meta(st).items()}})
    for p in spec["points"]:
        item = {"id": next_id(p["scrap"], "p"), "type": p["type"], "at": p["at"]}
        if "text" in p: item["text"] = p["text"]
        item["meta"] = {k: v.strip() if isinstance(v, str) else v for k, v in hand_meta(p).items()}
        by_id[p["scrap"]]["points"].append(item)
    for a in spec["areas"]:
        sc = by_id[a["scrap"]]
        bid = next_id(a["scrap"], "b")
        m = {k: v.strip() if isinstance(v, str) else v for k, v in hand_meta(a).items()}
        sc["lines"].append({"id": bid, "type": "border", "subtype": "invisible", "closed": True,
                            "points": a["border"], "meta": m})
        sc["areas"].append({"id": next_id(a["scrap"], "a"), "type": a["type"], "border": [bid], "meta": m})

    return {
        "format": "cavemap-scraps", "version": "0.1", "survey_ref": spec["survey_ref"], "page": page,
        "scraps": plans + sections, "survey": None,
        "meta": {"tool": "tools/cavemap/build_scraps.py",
                 "note": "Built from the sample's annotation files (plan sections, cross sections, ledges) and scraps.spec.json. "
                         "Walls and cross sections are reviewed; ledges, stations, symbols and notes are rough and unreviewed."},
    }


def dump(doc):
    """JSON with each coordinate pair on one line, so diffs stay readable."""
    text = json.dumps(doc, indent=2, ensure_ascii=False)
    import re
    text = re.sub(r"\[\s+(-?\d+(?:\.\d+)?),\s+(-?\d+(?:\.\d+)?)\s+\]", r"[\1, \2]", text)
    text = re.sub(r"\[\s+(-?\d+),\s+(-?\d+),\s+(-?\d+),\s+(-?\d+)\s+\]", r"[\1, \2, \3, \4]", text)
    text = re.sub(r"\[\s+(\[-?\d+, -?\d+\](?:,\s+\[-?\d+, -?\d+\])*)\s+\]",
                  lambda m: "[" + re.sub(r",\s+", ", ", m.group(1)) + "]", text)
    return text + "\n"


if __name__ == "__main__":
    sample = sys.argv[1]
    doc = build(sample)
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(sample, f"{doc['page']['id']}.scraps.json")
    open(out, "w", encoding="utf-8").write(dump(doc))
    n = {k: sum(len(s.get(k, [])) for s in doc["scraps"]) for k in ("lines", "stations", "points", "areas", "cuts")}
    print(f"{out}: {len(doc['scraps'])} scraps,", ", ".join(f"{v} {k}" for k, v in n.items()))
