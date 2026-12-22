"""Export a cavemap scraps file to a Therion project: a survey (.th), its scraps (.th2) and a thconfig.

Usage:
  python tools/therion/export_therion.py <file.scraps.json> [--with <other.scraps.json> ...] [-o <out dir>]
      [--scale 200] [--run] [--png]

The output folder (default: a "therion" folder next to the scraps file) gets:
- <page>.th: the survey, named by survey_info.id, with its title, date, team and a centreline from the
  file's survey block (the shots written on the page);
- <page>.th2: one Therion scrap per cavemap scrap;
- thconfig: a layout at 1:<scale> that exports <page>.pdf (the plan), and <page>-extended.pdf when there
  are extended profile scraps.
--with adds the sketches of another page of the same survey, whose shots are on the first page (a profile
page, say): each gets its own <other page>.th2, with the page id in front of its ids to keep them apart.
All of these are rewritten on every run, so change the scraps file or this script, never the output.

--run runs `therion` in the output folder (install it with `sudo apt install therion`) and fails if Therion
reports an error. --png also writes <page>.png from the PDF with pdftoppm (poppler-utils).

The mapping follows docs/DATA_FORMAT.md, "Conversion notes". Uses only the standard library.
"""
import argparse, json, math, os, re, shutil, subprocess, sys

ROLES = {  # cavemap role -> Therion team role
    "sketch": "pictures", "instruments": "instruments", "tape": "tape", "book": "notes",
    "compass": "compass", "clino": "clino", "station": "station", "assistant": "assistant",
}
SIZES = {"xs": "xs", "s": "s", "m": "m", "l": "l", "xl": "xl"}
MAPS = {"plan": "", "extended": "-extended"}  # projection -> what its PDF is called after the page id
MIN_PIECE_M = 0.2  # open wall pieces shorter than this are left out; Therion bridges the gap in the outline


def keyword(s):
    """A Therion keyword: letters, digits and _ - / only."""
    k = re.sub(r"[^A-Za-z0-9_\-/]", "_", s)
    return k if re.match(r"[A-Za-z0-9_]", k) else "_" + k


def quote(s):
    """A Therion string: in double quotes, with " doubled and newlines as <br>."""
    return '"' + s.replace('"', '""').replace("\n", "<br>") + '"'


def num(v):
    return f"{v:.2f}".rstrip("0").rstrip(".") if isinstance(v, float) else str(v)


def comment(text):
    return [f"# {line}" for line in str(text).splitlines() if line.strip()]


class Frame:
    """Converts scrap coordinates to Therion's: image pixels with y flipped, or local metres as they are."""

    def __init__(self, doc, scrap):
        f = scrap["frame"]
        self.local = f["kind"] == "local"
        self.height = 0
        self.px_per_m = 1.0
        if not self.local:
            page = doc.get("page") or {}
            img = next((i for i in page.get("images", []) if i["id"] == f["image"]), None)
            if img is None:
                raise SystemExit(f"scrap {scrap['id']}: image {f['image']} is not in page.images")
            self.height = img["height"]
            cal = next((c for c in page.get("calibration", []) if c["image"] == f["image"]), {})
            self.px_per_m = cal.get("px_per_m")

    def xy(self, p):
        x, y = (p[0], p[1]) if self.local else (p[0], self.height - p[1])
        return f"{num(float(x))} {num(float(y))}"

    def scale_option(self):
        if self.local:
            return "-scale [1 1 m]"
        if not self.px_per_m:
            return None
        return f"-scale [{num(float(self.px_per_m))} 1 m]"


def length(points, closed=False):
    pts = points + ([points[0]] if closed else [])
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def export_th2(doc, warnings, prefix=""):
    def key(i):
        return keyword(prefix + i)

    out = ["encoding utf-8", "# Made by tools/therion/export_therion.py from the cavemap scraps file. Do not edit.", ""]
    scraps = {s["id"]: s for s in doc["scraps"]}
    for scrap in doc["scraps"]:
        fr = Frame(doc, scrap)
        proj = {"cross-section": "none"}.get(scrap["projection"], scrap["projection"])
        opts = [f"-projection {proj}"]
        if scrap.get("title"): opts.append(f"-title {quote(scrap['title'])}")
        if proj == "none":
            s = fr.scale_option()
            if s is None:
                warnings.append(f"{scrap['id']}: no px_per_m in the calibration, so the cross section is unscaled")
            else:
                opts.append(s)
        out += comment((scrap.get("meta") or {}).get("note", ""))
        out.append(f"scrap {key(scrap['id'])} " + " ".join(opts))

        for st in scrap.get("stations", []):
            out.append(f"  point {fr.xy(st['at'])} station -name {st['name']}")

        line_ids = {}
        for line in scrap.get("lines", []):
            typ = line["type"]
            if typ.startswith("cm:"):
                warnings.append(f"{line['id']}: {typ} is not exported yet")
                continue
            is_open_wall = typ == "wall" and not line.get("closed")
            min_px = MIN_PIECE_M * fr.px_per_m if fr.px_per_m else 0
            if is_open_wall and line.get("subtype") != "invisible" and length(line["points"]) < min_px:
                out.append(f"  # {line['id']} left out: shorter than {MIN_PIECE_M} m (Therion closes the gap)")
                continue
            lid = key(line["id"])
            line_ids[line["id"]] = lid
            opts = [typ, f"-id {lid}"]
            if line.get("subtype"): opts.append(f"-subtype {line['subtype']}")
            if line.get("closed"): opts.append("-close on")
            if line.get("outline"): opts.append(f"-outline {line['outline']}")
            out += ["  " + c for c in comment((line.get("meta") or {}).get("note", ""))]
            out.append("  line " + " ".join(opts))
            out += [f"    {fr.xy(p)}" for p in line["points"]]
            out.append("  endline")

        for area in scrap.get("areas", []):
            missing = [b for b in area["border"] if b not in line_ids]
            if missing:
                warnings.append(f"{area['id']}: border lines not exported ({', '.join(missing)}), area left out")
                continue
            out.append(f"  area {area['type']}" + (f" -subtype {area['subtype']}" if area.get("subtype") else ""))
            out += [f"    {line_ids[b]}" for b in area["border"]]
            out.append("  endarea")

        for pt in scrap.get("points", []):
            typ = pt["type"]
            if typ.startswith("cm:"):
                warnings.append(f"{pt['id']}: {typ} is not exported yet")
                continue
            opts = [typ]
            if pt.get("subtype"): opts.append(f"-subtype {pt['subtype']}")
            if "orientation_deg" in pt: opts.append(f"-orientation {num(float(pt['orientation_deg']))}")
            if pt.get("size") in SIZES: opts.append(f"-scale {SIZES[pt['size']]}")
            if "text" in pt:
                opt = "-value" if typ in ("height", "passage-height") else "-text"
                opts.append(f"{opt} {quote(pt['text'])}")
            out.append(f"  point {fr.xy(pt['at'])} " + " ".join(opts))

        for cut in scrap.get("cuts", []):
            # Therion draws the view arrows to the left of the line direction.
            a, b = (cut["from"], cut["to"]) if cut.get("look", "left") == "left" else (cut["to"], cut["from"])
            out += ["  line section -direction both", f"    {fr.xy(a)}", f"    {fr.xy(b)}", "  endline"]
            xs = scraps.get(cut["section"])
            if xs is None:
                warnings.append(f"{cut['id']}: section {cut['section']} not found")
                continue
            bx = xs["bbox"]
            mid = [(bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2]  # where the section is drawn on the page
            out.append(f"  point {fr.xy(mid)} section -scrap {key(xs['id'])}")
        out += ["endscrap", ""]
    return "\n".join(out)


def th_date(d):
    return d.replace("-", ".")


def export_th(doc, survey_id, th2_names, warnings):
    info = doc.get("survey_info") or {}
    title = info.get("title") or survey_id
    out = ["encoding utf-8", "# Made by tools/therion/export_therion.py from the cavemap scraps file. Do not edit.", ""]
    out += comment(info.get("notes", ""))
    out.append(f"survey {survey_id} -title {quote(title)}")
    survey = doc.get("survey") or {}
    shots = survey.get("shots", [])
    if shots:
        units = survey.get("units", {})
        out.append("  centreline")
        if info.get("date"): out.append(f"    date {th_date(info['date'])}")
        for person in info.get("team", []):
            roles = [ROLES[r] for r in person.get("roles", []) if r in ROLES]
            out.append(f"    team {quote(person['name'])}" + "".join(" " + r for r in roles))
        out.append("    declination 0 degrees  # sketch north is magnetic north")
        out.append(f"    units length {'feet' if units.get('length') == 'ft' else 'meters'}")
        out.append(f"    units compass clino {'grads' if units.get('angle') == 'grad' else 'degrees'}")
        out.append("    data normal from to length compass clino")
        extend = None
        for s in shots:
            flags = s.get("flags") or []
            splay = "splay" in flags or not s.get("to")
            inc, az, dist = s.get("inclination"), s.get("azimuth"), s.get("length")
            if inc is not None and abs(inc) == 90 and az is None:
                az, inc = "-", ("up" if inc > 0 else "down")
            if dist is None or az is None or inc is None:
                missing = [k for k, v in (("length", dist), ("azimuth", az), ("inclination", inc)) if v is None]
                out.append(f"    # {s['id']} {s['from']} {s.get('to', '-')} left out: no {', '.join(missing)}")
                continue
            on = (["splay"] if splay else []) + (["approximate"] if "approximate" in flags else [])
            if s.get("extend") and s["extend"] != extend:  # holds until the next one, as in Therion
                extend = s["extend"]
                out.append(f"    extend {extend}")
            if on: out.append(f"    flags {' '.join(on)}")
            to = s["to"] if s.get("to") else "."
            row = f"    {s['from']} {to} {num(dist)} {num(az) if az != '-' else az} {num(inc) if not isinstance(inc, str) else inc}"
            out.append(row + (f"  # {s['comment']}" if s.get("comment") else ""))
            out += [f"    flags not {f}" for f in on]
        out.append("  endcentreline")
    else:
        warnings.append("no survey shots in the scraps file: the scraps cannot be placed")
    out += [f"  input {name}" for name in th2_names] + ["endsurvey", ""]
    return "\n".join(out)


def export_thconfig(th_name, base, scale, projections):
    exports = [f"export map -projection {p} -layout cavemap -o {base}{suffix}.pdf"
               for p, suffix in MAPS.items() if p in projections]
    return "\n".join([
        "# Made by tools/therion/export_therion.py. Do not edit: change the script's options instead.",
        "encoding utf-8",
        f"source {th_name}",
        "",
        "layout cavemap",
        f"  scale 1 {scale}",
        "  color map-fg [85]  # grey passage fill",
        "endlayout",
        "",
        *exports,
        "",
    ])


def load(path):
    """A scraps file, and its name without the extensions."""
    with open(path, encoding="utf-8") as f:
        return json.load(f), os.path.basename(path).removesuffix(".json").removesuffix(".scraps")


def map_names(base, projections):
    return [base + suffix for p, suffix in MAPS.items() if p in projections]


def export(scraps_path, out_dir, scale=200, others=()):
    """Write the Therion project. Returns the names of the maps it makes, and the warnings."""
    doc, base = load(scraps_path)
    info = doc.get("survey_info") or {}
    survey_id = info.get("id")
    if not survey_id:
        raise SystemExit("survey_info.id is missing: give the survey its Therion name (see docs/DATA_FORMAT.md)")
    os.makedirs(out_dir, exist_ok=True)
    warnings = []
    files = {f"{base}.th2": export_th2(doc, warnings)}
    projections = {s["projection"] for s in doc["scraps"]}
    for path in others:
        other, name = load(path)
        if other.get("survey_ref") != survey_id:
            raise SystemExit(f"{path}: survey_ref is {other.get('survey_ref')!r}, not {survey_id!r}")
        if f"{name}.th2" in files:
            raise SystemExit(f"{path}: a page named {name} is already in the map")
        files[f"{name}.th2"] = export_th2(other, warnings, prefix=f"{name}_")
        projections |= {s["projection"] for s in other["scraps"]}
    if "elevation" in projections:
        warnings.append("projected profiles (elevation) are written to the .th2 but get no map yet")
    files[f"{base}.th"] = export_th(doc, survey_id, list(files), warnings)
    files["thconfig"] = export_thconfig(f"{base}.th", base, scale, projections)
    for name, text in files.items():
        with open(os.path.join(out_dir, name), "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    return map_names(base, projections), warnings


def run_therion(out_dir):
    if not shutil.which("therion"):
        raise SystemExit("therion is not installed (sudo apt install therion)")
    r = subprocess.run(["therion", "thconfig"], cwd=out_dir, capture_output=True, text=True)
    with open(os.path.join(out_dir, "therion.log"), encoding="utf-8", errors="replace") as f:
        log = f.read()
    problems = sorted(set(re.findall(r"(?im)^.*\b(?:warning|error)\b.*$", log)))
    if r.returncode != 0:
        raise SystemExit("therion failed:\n" + (r.stderr or r.stdout)[-2000:])
    return problems


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("scraps")
    ap.add_argument("-o", "--out", help="output folder (default: therion/ next to the scraps file)")
    ap.add_argument("--with", dest="others", metavar="SCRAPS", nargs="+", default=[],
                    help="scraps files of other pages of this survey (their survey_ref names it)")
    ap.add_argument("--scale", type=int, default=200, help="map scale 1:N (default 200)")
    ap.add_argument("--run", action="store_true", help="run therion to make the PDF")
    ap.add_argument("--png", action="store_true", help="with --run, also make a PNG preview (pdftoppm)")
    a = ap.parse_args()
    out = a.out or os.path.join(os.path.dirname(os.path.abspath(a.scraps)), "therion")
    maps, warnings = export(a.scraps, out, a.scale, a.others)
    print(f"{out}: Therion files for {', '.join(maps)}")
    for w in warnings:
        print("export warning:", w)
    if a.run:
        problems = run_therion(out)
        for name in maps:
            print(f"{out}/{name}.pdf")
        for p in problems:
            print("therion:", p.strip())
        if a.png:
            if not shutil.which("pdftoppm"):
                raise SystemExit("pdftoppm is not installed (sudo apt install poppler-utils)")
            for name in maps:
                subprocess.run(["pdftoppm", "-r", "100", "-png", "-singlefile", f"{name}.pdf", name], cwd=out, check=True)
                print(f"{out}/{name}.png")


if __name__ == "__main__":
    main()
