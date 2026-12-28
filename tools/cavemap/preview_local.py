"""Draw the scan-less scraps (frame "local") of a scraps file as an SVG, to check an import by eye.

Usage: python tools/cavemap/preview_local.py FILE.scraps.json [--survey FILE.survey.json] [-o OUT.svg]

One panel per scrap, all at the same scale. With --survey the legs are drawn between the stations, and on
plans the splays too: their ends should fall on or near the walls. Uses only the standard library.
"""
import argparse, json, math
from html import escape

PX_PER_M = 40
MARGIN = 1.5  # metres around each scrap
STYLES = {  # line type: colour, width in px
    "wall": ("#c62828", 2.6), "cm:pencil": ("#616161", 1.0), "pit": ("#1565c0", 1.8), "floor-step": ("#1565c0", 1.8),
    "chimney": ("#6a1b9a", 1.6), "ceiling-step": ("#6a1b9a", 1.6), "border": ("#ef6c00", 1.6),
}
OTHER = ("#00838f", 1.6)
TICKED = {"pit": 0.12, "floor-step": 0.12, "chimney": -0.12, "ceiling-step": -0.12}  # size; below 0 on the right


def ticks(points, size, every=0.35):
    """Short marks on the left of the line, or on the right if size is negative, in a y-up frame."""
    out, left = [], every / 2
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        d = math.dist((x0, y0), (x1, y1))
        at = left
        while d and at <= d:
            x, y = x0 + (x1 - x0) * at / d, y0 + (y1 - y0) * at / d
            out.append(((x, y), (x - (y1 - y0) / d * size, y + (x1 - x0) / d * size)))
            at += every
        left = at - d
    return out


def draw_scrap(scrap, shots, declination):
    """The scrap's SVG elements with its top left corner at 0, 0, and its size in px."""
    at = {s["name"]: s["at"] for s in scrap.get("stations", [])}
    segments = []  # from, to, colour, width
    for s in shots:
        a = at.get(s["from"])
        if a is None: continue
        if s.get("to") in at:
            segments.append((a, at[s["to"]], "#2e7d32", 1.2))
        elif "to" not in s and scrap["projection"] == "plan" and "azimuth" in s:
            h = s["length"] * math.cos(math.radians(s["inclination"]))
            t = math.radians(s["azimuth"] + declination)
            segments.append((a, (a[0] + h * math.sin(t), a[1] + h * math.cos(t)), "#a5d6a7", 0.8))
    pts = ([p for ln in scrap.get("lines", []) for p in ln["points"]] + list(at.values())
           + [p["at"] for p in scrap.get("points", [])]
           + [p for c in scrap.get("cuts", []) for p in (c["from"], c["to"])] + [s[1] for s in segments])
    x0, y1 = min(p[0] for p in pts) - MARGIN, max(p[1] for p in pts) + MARGIN
    width = (max(p[0] for p in pts) + MARGIN - x0) * PX_PER_M
    height = (y1 - min(p[1] for p in pts) + MARGIN) * PX_PER_M

    def xy(p): return f"{(p[0] - x0) * PX_PER_M:.1f},{(y1 - p[1]) * PX_PER_M:.1f}"

    def path(points, colour, w, extra=""):
        return f'<polyline points="{" ".join(map(xy, points))}" fill="none" stroke="{colour}" stroke-width="{w}"{extra}/>'

    out = [path(s[:2], s[2], s[3]) for s in segments]
    for ln in scrap.get("lines", []):
        colour, w = STYLES.get(ln["type"], OTHER)
        points = ln["points"] + ([ln["points"][0]] if ln.get("closed") else [])
        dash = ' stroke-dasharray="6 4"' if ln.get("subtype") in ("presumed", "invisible") else ""
        out.append(path(points, colour, w, dash))
        if ln["type"] in TICKED: out += [path(t, colour, 1.2) for t in ticks(points, TICKED[ln["type"]])]
    for c in scrap.get("cuts", []):
        (x0_, y0_), (x1_, y1_) = c["from"], c["to"]
        d = (math.dist(c["from"], c["to"]) or 1) * (1 if c["look"] == "left" else -1)
        side = (-(y1_ - y0_) / d * 0.4, (x1_ - x0_) / d * 0.4)
        out.append(path([(x + side[0], y + side[1]) if k in (0, 3) else (x, y)
                         for k, (x, y) in enumerate((c["from"], c["from"], c["to"], c["to"]))], "#00838f", 1.6))

    def text(p, s, colour, size, dx=0):
        x, y = xy(p).split(",")
        return f'<text x="{float(x) + dx}" y="{y}" fill="{colour}" font-size="{size}">{escape(s)}</text>'
    for p in scrap.get("points", []):
        out.append(text(p["at"], p.get("text") or p["type"], "#4e342e", 11))
    for c in scrap.get("cuts", []):
        out.append(text(c["to"], c["section"], "#00838f", 12, dx=6))
    for name, p in at.items():
        x, y = xy(p).split(",")
        out += [f'<circle cx="{x}" cy="{y}" r="3.5" fill="#2e7d32"/>', text(p, name, "#1b5e20", 14, dx=6)]
    title = f"{scrap['id']} ({scrap['projection']}, {'north' if scrap['projection'] == 'plan' else 'up'} is up)"
    out.append(f'<text x="8" y="22" font-size="16" font-weight="bold">{escape(title)}</text>')
    bar = 2 * PX_PER_M
    out.append(f'<path d="M10 40 v6 h{bar} v-6" fill="none" stroke="#000"/><text x="{bar + 18}" y="48" font-size="12">2 m</text>')
    return out, max(width, 420), height + 30


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("scraps")
    ap.add_argument("--survey", help="survey file, to draw the legs and splays")
    ap.add_argument("-o", "--out", help="output SVG (default: next to the scraps file)")
    a = ap.parse_args()
    with open(a.scraps, encoding="utf-8") as f:
        doc = json.load(f)
    shots, declination = [], 0
    if a.survey:
        with open(a.survey, encoding="utf-8") as f:
            surveys = json.load(f)["surveys"]
        survey = next((s for s in surveys if s["id"] == doc.get("survey_ref")), None)
        if survey is None:
            raise SystemExit(f"{a.survey} has no survey {doc.get('survey_ref')!r}")
        shots, declination = survey["shots"], (survey.get("declination") or {}).get("value") or 0
    body, width, y = [], 0, 0
    for scrap in doc["scraps"]:
        if scrap["frame"]["kind"] != "local": continue
        items, w, h = draw_scrap(scrap, shots, declination)
        body += [f'<g transform="translate(0,{y:.0f})">', *items, "</g>"]
        width, y = max(width, w), y + h
    if not body:
        raise SystemExit("no scraps with a local frame in this file")
    out = a.out or a.scraps.removesuffix(".json").removesuffix(".scraps") + ".preview.svg"
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" width="{width:.0f}" height="{y:.0f}" font-family="sans-serif">\n'
                f'<rect width="100%" height="100%" fill="#fff"/>\n' + "\n".join(body) + "\n</svg>\n")
    print(out)


if __name__ == "__main__":
    main()
