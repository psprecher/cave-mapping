"""Predict where survey stations sit on a sketch from the shots, and look for their dots.

Usage:
  python tools/stations/project_stations.py <scraps.json> <stations.spec.json> [--survey other.scraps.json]
      [--radius M] [--out report.json] [--sheet sheet.jpg]

The scraps file gives the survey shots (its `survey` block) and the page scale and north
(`page.calibration`). When the shots are written on another page, --survey names that page's scraps
file. The spec lists the stations already found on the sketch, by scrap:

  {"stations": [{"scrap": "plan-1", "name": "CI125", "at": [2295, 536], ...}, ...],
   "scraps": {"plan-1": ["CI123", ..., "CI130"], ...}}

`scraps` says which stations each drawing covers (find them from the station labels and the
shots). For each scrap the script:

1. Builds the line plot: horizontal projection of every shot, in metres (east, north), from the
   first station. For an extended profile it is the unrolled plot instead: each shot goes left or
   right by its horizontal length, and up or down by its height. Left or right is read from the stations
   found, else from the shot's `extend`, else it carries on like the shot before. Shots with no `to` (splays) are skipped. Distances in ft are turned into m.
2. Fits the plot onto the stations found in that scrap (a similarity: shift, turn, scale), by
   least squares. With one station found it only shifts, using the page scale and north.
3. Prints each found station's residual (how far it is from where the fit puts it). A big
   residual is a misread dot or label, or a station that belongs to another drawing.
4. Predicts the stations not found yet, and lists dot candidates near each prediction: small,
   round, dark blobs within --radius metres (default 1.5).

Sketches are drawn by eye, so the fit is only a guide: always confirm a dot on a zoomed crop
(tools/cross_sections/crop_grid.py). A station with no dot near its prediction is placed at the
prediction and marked uncertain.
"""
import argparse, json, math, os, sys

import cv2
import numpy as np

FT = 0.3048
VERTICAL = 0.25  # a shot drawn less than this share of its horizontal length across counts as vertical


def usable(s):
    """A shot between two stations that a person has not rejected."""
    return bool(s.get("to")) and "splay" not in s.get("flags", []) and s.get("meta", {}).get("review") != "rejected"


def shot_parts(survey, s):
    """A shot's horizontal length and height in metres, and its azimuth in radians."""
    units = survey.get("units", {})
    k = FT if units.get("length") == "ft" else 1.0
    a = math.radians(0.9 if units.get("angle") == "grad" else 1.0)
    inc = s.get("inclination", 0) * a
    return s["length"] * k * math.cos(inc), s["length"] * k * math.sin(inc), s.get("azimuth", 0) * a


def walk(survey, step):
    """Station -> (x, y), adding up step(shot) from the first shot's from-station, over the shot tree."""
    edges = {}
    for s in survey["shots"]:
        if not usable(s):
            continue
        d = step(s)
        edges.setdefault(s["from"], []).append((s["to"], d))
        edges.setdefault(s["to"], []).append((s["from"], (-d[0], -d[1])))
    first = survey["shots"][0]["from"]
    pos = {first: (0.0, 0.0)}
    todo = [first]
    while todo:
        a = todo.pop()
        for b, (dx, dy) in edges.get(a, []):
            if b not in pos:
                pos[b] = (pos[a][0] + dx, pos[a][1] + dy)
                todo.append(b)
    return pos


def line_plot(survey):
    """The plan line plot: station -> (east, north) in metres."""
    def step(s):
        h, _, az = shot_parts(survey, s)
        return h * math.sin(az), h * math.cos(az)
    return walk(survey, step)


def shot_directions(survey, found, ppm, up_deg):
    """Shot id -> "left", "right" or "vertical": how each shot between two `found` stations is drawn in a
    profile, seen with up at `up_deg`. Vertical when it is drawn less than VERTICAL of its horizontal
    length to either side, or has next to none (a plumb shot)."""
    t = math.radians(up_deg)
    out = {}
    for s in survey["shots"]:
        if not usable(s) or s["from"] not in found or s["to"] not in found:
            continue
        a, b = found[s["from"]], found[s["to"]]
        across = ((b[0] - a[0]) * math.cos(t) + (b[1] - a[1]) * math.sin(t)) / ppm  # metres to the right
        h = shot_parts(survey, s)[0]
        out[s["id"]] = "vertical" if h < 0.05 * s["length"] or abs(across) < VERTICAL * h else "right" if across > 0 else "left"
    return out


def extended_plot(survey, directions):
    """The extended profile's line plot: station -> (to the right, up) in metres. `directions` is by shot
    id; a shot without one uses its own `extend`, else goes on the way of the shot before it."""
    sign = {"left": -1, "right": 1, "vertical": 0}
    way, last = {}, "right"
    for s in survey["shots"]:
        d = directions.get(s.get("id")) or s.get("extend")
        if d is None:
            d = "vertical" if abs(shot_parts(survey, s)[0]) < 1e-6 else last
        if d != "vertical":
            last = d
        way[id(s)] = sign[d]

    def step(s):
        h, z, _ = shot_parts(survey, s)
        return h * way[id(s)], z
    return walk(survey, step)


def to_page_vec(e, n, ppm, north_deg):
    """Metres east/north -> page px offset, with north at north_deg clockwise from page up.
    In a profile: metres right/up, with up at that angle."""
    t = math.radians(north_deg)
    # north points to (sin t, -cos t) on the page, east to (cos t, sin t)
    return (ppm * (e * math.cos(t) + n * math.sin(t)), ppm * (e * math.sin(t) - n * math.cos(t)))


def fit(src, dst):
    """Least-squares similarity mapping src points (page-oriented px) onto dst. Returns f(p)."""
    src, dst = np.array(src, float), np.array(dst, float)
    if len(src) == 1:
        off = dst[0] - src[0]
        return lambda p: tuple(np.array(p) + off), 1.0, 0.0
    ms, md = src.mean(0), dst.mean(0)
    a, b = src - ms, dst - md
    # complex-number form of the 2D similarity: b = z * a
    za = a[:, 0] + 1j * a[:, 1]
    zb = b[:, 0] + 1j * b[:, 1]
    z = (np.conj(za) @ zb) / (np.conj(za) @ za)
    def f(p):
        q = complex(p[0] - ms[0], p[1] - ms[1]) * z
        return (q.real + md[0], q.imag + md[1])
    return f, abs(z), math.degrees(math.atan2(z.imag, z.real))


def dot_candidates(gray, at, radius_px, limit=5):
    """Small, round, dark blobs near `at`, best first: (x, y, distance px, area px, darkness)."""
    x0, y0 = max(0, int(at[0] - radius_px)), max(0, int(at[1] - radius_px))
    x1, y1 = min(gray.shape[1], int(at[0] + radius_px)), min(gray.shape[0], int(at[1] + radius_px))
    crop = gray[y0:y1, x0:x1]
    if crop.size == 0:
        return []
    # A dot is a filled blob: darker than its surroundings and much thicker than a pencil line.
    dark = (crop < 120).astype(np.uint8)
    opened = cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
    n, lab, stats, cent = cv2.connectedComponentsWithStats(opened)
    out = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if not (8 <= area <= 250) or max(w, h) > 3 * min(w, h) or max(w, h) > 24:
            continue
        cx, cy = cent[i][0] + x0, cent[i][1] + y0
        d = math.hypot(cx - at[0], cy - at[1])
        if d > radius_px:
            continue
        darkness = 255 - float(crop[lab == i].mean())
        out.append((round(cx), round(cy), round(d), int(area), round(darkness)))
    out.sort(key=lambda c: c[2])
    return out[:limit]


def load_survey(doc, other=None):
    """The file's own shots, or those of the scraps file `other`."""
    if other:
        doc = json.load(open(other))
    return doc.get("survey") or sys.exit("No survey shots here: name the scraps file that has them with --survey.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("scraps")
    ap.add_argument("spec")
    ap.add_argument("--radius", type=float, default=1.5, help="search radius for dots, metres")
    ap.add_argument("--out", help="write the predictions and candidates as JSON")
    ap.add_argument("--sheet", help="write a contact sheet: a zoomed crop around every station, with the "
                    "prediction (blue cross), the found dot (red ring) and dot candidates (orange)")
    ap.add_argument("--survey", help="scraps file with the shots, when they are written on another page")
    args = ap.parse_args()

    doc = json.load(open(args.scraps))
    spec = json.load(open(args.spec))
    survey = load_survey(doc, args.survey)
    cal = (doc.get("page", {}).get("calibration") or [{}])[0]
    ppm, north = cal.get("px_per_m"), cal.get("north_deg") or 0
    if not ppm:
        sys.exit("The page has no scale (page.calibration px_per_m).")
    img_path = os.path.join(os.path.dirname(args.scraps), doc["page"]["images"][0]["path"])
    gray = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)

    scraps = {s["id"]: s for s in doc["scraps"]}
    plan_plot = line_plot(survey)
    report = {}
    for scrap, names in spec["scraps"].items():
        found = {s["name"]: s["at"] for s in spec["stations"] if s["scrap"] == scrap and not s.get("uncertain")}
        if scraps.get(scrap, {}).get("projection") == "extended":
            turn0 = scraps[scrap].get("up_deg", 0)
            plot = extended_plot(survey, shot_directions(survey, found, ppm, turn0))
        else:
            plot, turn0 = plan_plot, scraps.get(scrap, {}).get("north_deg", north)  # its own north, or the page's
        page_plot = {k: to_page_vec(e, n, ppm, turn0) for k, (e, n) in plot.items()}
        anchors = [n for n in names if n in found and n in page_plot]
        if not anchors:
            print(f"{scrap}: no stations found yet, nothing to fit")
            continue
        f, scale, turn = fit([page_plot[n] for n in anchors], [found[n] for n in anchors])
        print(f"\n{scrap}: fitted on {len(anchors)} stations, scale x{scale:.2f}, turned {turn:+.1f} deg")
        rows = {}
        for n in names:
            if n not in page_plot:
                print(f"  {n:7s} not in the survey")
                continue
            p = f(page_plot[n])
            row = {"predicted": [round(p[0]), round(p[1])]}
            if n in found:
                r = math.hypot(p[0] - found[n][0], p[1] - found[n][1])
                row |= {"found": found[n], "residual_px": round(r), "residual_m": round(r / ppm, 2)}
                print(f"  {n:7s} found {found[n]}, fit puts it at {row['predicted']}: off by {r / ppm:.2f} m")
            else:
                c = dot_candidates(gray, p, args.radius * ppm)
                row["dot_candidates"] = [{"at": [x, y], "dist_px": d, "area": a, "darkness": k} for x, y, d, a, k in c]
                print(f"  {n:7s} predicted at {row['predicted']}; dots: " + (", ".join(f"({x},{y}) {d}px" for x, y, d, a, k in c) or "none"))
            rows[n] = row
        report[scrap] = {"scale": round(scale, 3), "turn_deg": round(turn, 1), "stations": rows}
    if args.out:
        open(args.out, "w").write(json.dumps(report, indent=2) + "\n")
    if args.sheet:
        contact_sheet(gray, report, ppm, args.sheet)


def contact_sheet(gray, report, ppm, out, half=110, zoom=2, cols=5):
    """One tile per station: the scan around its prediction, with rulers every 50 px."""
    tiles = []
    for scrap, r in report.items():
        for name, row in r["stations"].items():
            cx, cy = row["predicted"]
            x0, y0 = cx - half, cy - half
            crop = np.full((2 * half, 2 * half), 255, np.uint8)
            sx0, sy0 = max(0, x0), max(0, y0)
            sx1, sy1 = min(gray.shape[1], cx + half), min(gray.shape[0], cy + half)
            crop[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = gray[sy0:sy1, sx0:sx1]
            t = cv2.cvtColor(cv2.resize(crop, None, fx=zoom, fy=zoom, interpolation=cv2.INTER_CUBIC), cv2.COLOR_GRAY2BGR)
            P = lambda p: (int((p[0] - x0) * zoom), int((p[1] - y0) * zoom))
            for v in range((x0 // 50 + 1) * 50, x0 + 2 * half, 50):
                cv2.line(t, ((v - x0) * zoom, 0), ((v - x0) * zoom, 10), (0, 0, 255), 2)
                cv2.putText(t, str(v), ((v - x0) * zoom + 3, 22), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 255), 1)
            for v in range((y0 // 50 + 1) * 50, y0 + 2 * half, 50):
                cv2.line(t, (0, (v - y0) * zoom), (10, (v - y0) * zoom), (255, 0, 0), 2)
                cv2.putText(t, str(v), (12, (v - y0) * zoom + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 0, 0), 1)
            c = P(row["predicted"])
            cv2.drawMarker(t, c, (255, 80, 0), cv2.MARKER_CROSS, 22, 2)
            cv2.circle(t, c, int(0.5 * ppm * zoom), (255, 80, 0), 1)  # half a metre
            for d in row.get("dot_candidates", []):
                cv2.circle(t, P(d["at"]), 10, (0, 140, 255), 2)
            if "found" in row:
                cv2.circle(t, P(row["found"]), 12, (0, 0, 220), 2)
            cv2.rectangle(t, (0, t.shape[0] - 28), (t.shape[1], t.shape[0]), (255, 255, 255), -1)
            cv2.putText(t, f"{scrap} {name}", (6, t.shape[0] - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 0, 0), 2)
            tiles.append(t)
    if not tiles:
        return
    h, w = tiles[0].shape[:2]
    rows = (len(tiles) + cols - 1) // cols
    sheet = np.full((rows * (h + 6), cols * (w + 6), 3), 200, np.uint8)
    for i, t in enumerate(tiles):
        r, c = divmod(i, cols)
        sheet[r * (h + 6):r * (h + 6) + h, c * (w + 6):c * (w + 6) + w] = t
    cv2.imwrite(out, sheet)


if __name__ == "__main__":
    main()
