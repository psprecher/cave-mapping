"""Build a scraps file from the plan-section and cross-section JSON of one sample page.

Usage: python tools/cavemap/build_scraps.py <sample dir> [out.scraps.json]

Reads <sample dir>/plan-sections.json (tools/plan_sections) and <sample dir>/cross-sections.json
(tools/cross_sections, optional: a page may have none), which must both name the same scan (`image`, a path
relative to <sample dir>):
- one scrap per plan section (plan-1) (with its north_deg) or extended profile (extended-2, with its up_deg), with its wall lines. The hand-placed closures across open passage ends and
  pencil gaps become walls with subtype invisible, and every piece of a column's chain gets outline "in", so
  each scrap outline closes (see docs/DATA_FORMAT.md, Lines);
- one cross-section scrap per cross section, its outline(s) as closed walls, and its cut, placed in the
  plan or profile scrap nearest to it.
Drawings listed under "manual_review" in plan-sections.json become a note on the page.
If <sample dir>/page.json exists (the notebook page number, read by hand), its "number" and
"number_on_second_page" go on the page, and its "survey_ref" (the survey the stations belong to, when the shots
are on another page) goes on the file. If <sample dir>/calibration.json exists (scale bar and north arrow, read by hand), its entries become
page.calibration. If <sample dir>/stations.spec.json exists (stations read by hand, see
tools/stations), each station goes into its scrap. If <sample dir>/ledges.json exists (tools/ledges), each floor
and ceiling ledge becomes a line of its scrap, numbered as on the ledge image. If <sample dir>/floor.json exists
(tools/floor), its areas, points and lines go into their scraps, numbered as on the floor image. If
<sample dir>/text.spec.json exists (the writing beside the drawings, read by hand), each text becomes a label point
of its scrap, and each question mark a continuation point (a lead). If <sample dir>/survey.json exists (the shots and survey info written on the page, read
by hand), its "survey" block becomes the file's survey block and its "survey_info" the file's survey_info.

The default output is <sample dir>/<page id>.scraps.json, where the page id is the scan's file name without
its extension. It is a working file: tools/cavemap/archive.py create makes the survey folder from it, and that
folder is the master copy afterwards. Run tools/cavemap/validate.py on it afterwards. Re-running replaces the whole file.
"""
import hashlib, json, os, sys

import cv2
import numpy as np

from archive import dump

WALL_TYPES = {  # plan_sections wall piece type -> (cavemap type, subtype, origin)
    "wall": ("wall", None, "auto"),
    "column": ("wall", None, "auto"),
    "dashed_wall": ("wall", "presumed", "manual"),
    "breakdown_wall": ("wall", "blocks", "manual"),
    "join": ("wall", None, "manual"),
    "closure": ("wall", "invisible", "manual"),
}

LEDGE_PREFIX = {"floor-step": "l", "ceiling-step": "c"}  # as in the annotator
FLOOR_PREFIX = {"rock-border": "b", "flowstone": "f"}


def column_pieces(walls):
    """Ids of the wall pieces that make up columns: every piece in a chain (pieces joined end to end) that
    holds a column piece. Those get outline 'in', so Therion cuts them out of the passage fill."""
    parent = {w["id"]: w["id"] for w in walls}

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    by_end = {}
    for w in walls:
        for p in (w["pts"][0], w["pts"][-1]):
            by_end.setdefault(tuple(p), []).append(w["id"])
    for ids in by_end.values():
        for other in ids[1:]:
            parent[find(other)] = find(ids[0])
    roots = {find(w["id"]) for w in walls if w["type"] == "column"}
    return {w["id"] for w in walls if find(w["id"]) in roots}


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


def cut_scrap(scraps, a, b):
    """The scrap a cut from a to b belongs to: the one whose walls it crosses most (the boxes of two drawings can
    overlap), or else the nearest one."""
    side = lambda p, q, r: (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    def crossed(s):
        return sum(side(a, b, p) * side(a, b, q) < 0 and side(p, q, a) * side(p, q, b) < 0
                   for l in s["lines"] if l["type"] == "wall"
                   for p, q in zip(l["points"], l["points"][1:] + (l["points"][:1] if l.get("closed") else [])))
    most = max(map(crossed, scraps))
    mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    return nearest_scrap([s for s in scraps if crossed(s) == most], mid)


def meta(origin, tool=None, review=None, note=None, confidence=None):
    m = {"origin": origin}
    if tool: m["tool"] = tool
    if confidence is not None: m["confidence"] = confidence
    if review: m["review"] = review
    if note: m["note"] = note
    return m


def build(sample_dir, out_dir=None):
    """The scraps file for one page. Image paths in it are relative to out_dir (default: sample_dir)."""
    inp = {"plan_sections": json.load(open(os.path.join(sample_dir, "plan-sections.json")))}
    image = inp["plan_sections"]["image"]
    xs_path = os.path.join(sample_dir, "cross-sections.json")
    inp["cross_sections"] = json.load(open(xs_path)) if os.path.exists(xs_path) else {"image": image, "sections": []}
    if inp["cross_sections"]["image"] != image:
        sys.exit("plan-sections.json and cross-sections.json are for different scans")
    img_path = os.path.join(sample_dir, image)
    data = open(img_path, "rb").read()
    h, w = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE).shape
    frame = {"kind": "image", "image": "scan"}
    page = {"id": os.path.splitext(os.path.basename(image))[0]}
    survey_ref = None
    page_path = os.path.join(sample_dir, "page.json")
    if os.path.exists(page_path):  # notebook page number, read by hand
        info = json.load(open(page_path))
        page.update({k: info[k] for k in ("number", "number_on_second_page") if k in info})
        survey_ref = info.get("survey_ref")
    page |= {"images": [{"id": "scan", "path": os.path.relpath(img_path, out_dir or sample_dir).replace(os.sep, "/"), "sha256": hashlib.sha256(data).hexdigest(), "width": w, "height": h}]}
    cal_path = os.path.join(sample_dir, "calibration.json")
    if os.path.exists(cal_path):  # scale bar and north arrow, read by hand
        page["calibration"] = json.load(open(cal_path))["calibration"]
    review = inp["plan_sections"].get("manual_review")
    if review:
        page["meta"] = {"review": "unreviewed", "note": "Manual review, not annotated: "
                        + " ".join(f"{m['note']} (at {m['box']})" for m in review)}

    survey_path = os.path.join(sample_dir, "survey.json")
    survey_in = json.load(open(survey_path)) if os.path.exists(survey_path) else {}
    survey = survey_in.get("survey")
    survey_info = survey_in.get("survey_info")

    # plan and profile scraps
    plans = []
    for s in inp["plan_sections"]["sections"]:
        view = s.get("view", "plan")
        sid = f"{view}-{s['id']}"
        lines = []
        columns = column_pieces(s["walls"])
        for wpiece in s["walls"]:
            typ, sub, origin = WALL_TYPES[wpiece["type"]]
            line = {"id": f"{sid}-{wpiece['id'].split('-', 1)[1]}", "type": typ}
            if sub: line["subtype"] = sub
            line["closed"] = bool(wpiece["closed"])
            if wpiece["id"] in columns: line["outline"] = "in"
            line["points"] = thin(wpiece["pts"], closed=wpiece["closed"])
            note = {"column": "Column outline.", "dashed_wall": "Dashed wall on the sketch, traced by hand.",
                    "breakdown_wall": "Row of small blocks on the sketch, traced by hand along the passage side.",
                    "join": "Joined by hand across a gap in the pencil, such as at the page gutter.",
                    "closure": "Closes an open passage end or a pencil gap, so the scrap outline is closed. Not drawn."}.get(wpiece["type"])
            line["meta"] = meta(origin, "tools/plan_sections", "confirmed" if origin == "auto" else None, note)
            lines.append(line)
        plans.append({"id": sid, "title": s["name"], "projection": view, "frame": frame,
                      **{k: s[k] for k in ("north_deg", "up_deg") if k in s}, "bbox": s["box"], "lines": lines, "cuts": []})

    # floor and ceiling ledges, already turned so that their ticks are on the usual side
    ledge_path = os.path.join(sample_dir, "ledges.json")
    if os.path.exists(ledge_path):
        ledges = json.load(open(ledge_path))
        if ledges["image"] != image:
            sys.exit("plan-sections.json and ledges.json are for different scans")
        by_id = {p["id"]: p for p in plans}
        for g in ledges["ledges"]:
            note = f"Uncertain: {g['note']}" if g["uncertain"] else g["note"]
            by_id[g["scrap"]]["lines"].append({
                "id": f"{g['scrap']}-{LEDGE_PREFIX[g['type']]}{g['id']}", "type": g["type"], "closed": g["closed"],
                "points": g["points"],
                "meta": meta("manual", "tools/ledges", "unreviewed", note, confidence=0.3 if g["uncertain"] else None)})

    # floor detail: areas (each with an outline of its own that is not drawn), single symbols, blocks and flowstone
    floor_path = os.path.join(sample_dir, "floor.json")
    if os.path.exists(floor_path):
        floor = json.load(open(floor_path, encoding="utf-8"))
        if floor["image"] != image:
            sys.exit("plan-sections.json and floor.json are for different scans")
        by_id = {p["id"]: p for p in plans}

        def floor_meta(g):
            return meta("manual", "tools/floor", "confirmed" if g.get("confirmed") else "unreviewed", f"Uncertain: {g['note']}" if g["uncertain"] else g["note"],
                        confidence=0.3 if g["uncertain"] else None)

        for g in floor["lines"]:
            by_id[g["scrap"]]["lines"].append({
                "id": f"{g['scrap']}-{FLOOR_PREFIX[g['type']]}{g['id']}", "type": g["type"], "closed": g["closed"],
                "points": g["points"], "meta": floor_meta(g)})
        for g in floor["areas"]:
            scrap, border = by_id[g["scrap"]], f"{g['scrap']}-border{g['id']}"
            scrap["lines"].append({"id": border, "type": "border", "subtype": "invisible", "closed": True,
                                   "points": g["points"], "meta": meta("manual", "tools/floor", "unreviewed")})
            scrap.setdefault("areas", []).append({
                "id": f"{g['scrap']}-area{g['id']}", "type": g["type"], "border": [border], "meta": floor_meta(g)})
        for g in floor["points"]:
            by_id[g["scrap"]].setdefault("points", []).append({
                "id": f"{g['scrap']}-p{g['id']}", "type": g["type"], "at": g["at"], "meta": floor_meta(g)})

    # text beside the drawings, read by hand into text.spec.json
    text_path = os.path.join(sample_dir, "text.spec.json")
    if os.path.exists(text_path):
        by_id = {p["id"]: p for p in plans}
        for t in json.load(open(text_path, encoding="utf-8"))["labels"]:
            typ = t.get("type", "label")
            if typ == "label" and not t.get("text"):
                sys.exit(f"text.spec.json: label {t['id']} of {t['scrap']} has no text")
            note = f"Uncertain: {t.get('note', '')}" if t.get("uncertain") else t.get("note")
            by_id[t["scrap"]].setdefault("points", []).append({
                "id": f"{t['scrap']}-t{t['id']}", "type": typ, "at": t["at"], **{k: t[k] for k in ("text", "orientation_deg") if k in t},
                "meta": meta("manual", review="unreviewed", note=note, confidence=0.3 if t.get("uncertain") else None)})

    # stations, read by hand into stations.spec.json
    st_path = os.path.join(sample_dir, "stations.spec.json")
    if os.path.exists(st_path):
        by_id = {p["id"]: p for p in plans}
        for st in json.load(open(st_path))["stations"]:
            scrap = by_id[st["scrap"]]
            stations = scrap.setdefault("stations", [])
            item = {"id": f"{scrap['id']}-st{len(stations) + 1}", "name": st["name"], "at": st["at"]}
            if "label_at" in st: item["label_at"] = st["label_at"]
            if "label_text" in st: item["label_text"] = st["label_text"]
            if st.get("uncertain"):
                item["meta"] = meta("manual", "tools/stations", "unreviewed", "Uncertain: " + st.get("note", ""), confidence=0.3)
            else:
                item["meta"] = meta("manual", "tools/stations", note=st.get("note"))
            stations.append(item)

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
        cut_scrap(plans, c["from"], c["to"])["cuts"].append({
            "id": f"cut-{s['id']}", "from": c["from"], "to": c["to"], "look": c["tick_side"], "section": sid,
            "tick": c["tick"], "meta": meta("manual", "tools/cross_sections", "confirmed")})

    return {
        "format": "cavemap-scraps", "version": "0.1", **({"survey_ref": survey_ref} if survey_ref else {}), "page": page, "scraps": plans + sections, "survey": survey,
        **({"survey_info": survey_info} if survey_info else {}),
        "meta": {"tool": "tools/cavemap/build_scraps.py",
                 "note": "Built from plan-sections.json (walls)" + (" and cross-sections.json (outlines and cuts). " if sections else ". ")
                         + ("Stations from stations.spec.json. " if os.path.exists(st_path) else "Stations are not added yet. ")
                         + ("Ledges from ledges.json. " if os.path.exists(ledge_path) else "Ledges are not added yet. ")
                         + ("Floor detail from floor.json. " if os.path.exists(floor_path) else "Floor symbols are not added yet. ")
                         + ("Text from text.spec.json." if os.path.exists(text_path) else "Text is not added yet.")
                         + ("" if "calibration" in page else " Calibration is not added yet.")
                         + (" Survey shots and info from survey.json." if survey else "")},
    }


if __name__ == "__main__":
    sample = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else None
    doc = build(sample, os.path.dirname(os.path.abspath(out)) if out else None)
    out = out or os.path.join(sample, f"{doc['page']['id']}.scraps.json")
    open(out, "w", encoding="utf-8").write(dump(doc))
    n = {k: sum(len(s.get(k, [])) for s in doc["scraps"]) for k in ("lines", "areas", "points", "cuts")}
    shots = len((doc["survey"] or {}).get("shots", []))
    print(f"{out}: {len(doc['scraps'])} scraps,", ", ".join(f"{v} {k}" for k, v in n.items()) + f", {shots} shots")
