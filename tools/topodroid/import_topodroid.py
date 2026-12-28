"""Import a TopoDroid survey zip as a cavemap survey archive (docs/ARCHIVE_FORMAT.md).

Usage:
  python tools/topodroid/import_topodroid.py <export.zip> [-o <parent dir>] [--force]

Writes a folder named after the survey, next to the zip or in the folder given with -o:
- <survey>.survey.json: title, date, team, declination, stations and shots (legs and splays);
- scraps/<survey>-<sketch>.scraps.json: one per TopoDroid sketch, with its plan, its extended profile and the cross
  sections cut across them, each a scrap in metres (frame "local"). Their station names belong to the survey named by survey_ref;
- sources/<export.zip>: a copy of the zip.

Existing files are left alone unless --force is given, because a scraps file may have been edited since.
Everything the importer leaves out or is unsure of is printed. Uses only the standard library.

The zip is TopoDroid's own export ("zip" in its survey window): `manifest`, `survey.sql` (a dump of the
survey's database rows) and one binary `.tdr` file per drawing. README.md describes how they are mapped.
"""
import argparse, collections, hashlib, json, math, os, re, shutil, struct, sys, zipfile

TOOL = "tools/topodroid/import_topodroid.py"
SCHEMA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "schema", "cavemap-scraps-0.1.schema.json")
MAX_UNPACKED = 200_000_000  # bytes read from one zip

# TopoDroid's scene: 20 units per metre, y down, with the sketch's start station at (100, 120).
SCENE_SCALE, SCENE_X, SCENE_Y = 20.0, 100.0, 120.0

PLAN, EXTENDED = 1, 2  # plot types
PROFILE_SECTION, PLAN_SECTION = 3, 5  # cross sections cut by a section line on a profile or a plan
OTHER_PLOTS = {0: "a cross section at a station", 4: "a photo", 7: "a cross section at a station",
               8: "a projected profile"}
PROJECTIONS = {PLAN: "plan", EXTENDED: "extended"}
EXTENDS = {-1: "left", 0: "vertical", 1: "right", 2: "ignore", 3: "hide"}
SURFACE, DUPLICATE, COMMENTED, NO_PLAN, NO_PROFILE, APPROXIMATE = 1, 2, 4, 8, 16, 512  # shot flags
LEG_EXTRA, LEG_BACK = 1, 3  # shot leg types: another reading of the leg above, a backsight leg
SIZES = {-2: "xs", -1: "s", 0: "m", 1: "l", 2: "xl"}
DECLINATION_UNSET = 720  # TopoDroid writes 1080 for "not set"
STATION_TOLERANCE_M = 0.1  # drawing's stations further than this from the shots are reported
BEZIER_STEPS = 8


class ImportFailed(Exception):
    pass


# --- survey.sql ---------------------------------------------------------------------------------------

def read_rows(sql):
    """The dump's rows by table name. TopoDroid stores a double quote inside a string as the ESC character."""
    rows = collections.defaultdict(list)
    for m in re.finditer(r'INSERT into (\w+) values\(((?:"[^"]*"|[^"])*?)\);', sql):
        values = [quoted.replace("\x1b", '"') if bare == "" else bare
                  for quoted, bare in re.findall(r'\s*(?:"([^"]*)"|([^",\s]+))\s*(?:,|$)', m[2])]
        rows[m[1]].append(values)
    return rows


def to_vector(length, azimuth, inclination):
    h = length * math.cos(math.radians(inclination))
    return (h * math.sin(math.radians(azimuth)), h * math.cos(math.radians(azimuth)),
            length * math.sin(math.radians(inclination)))


def average(readings):
    """The mean of a leg's readings, taken as vectors like TopoDroid does."""
    x, y, z = (sum(c) / len(readings) for c in zip(*(to_vector(*r) for r in readings)))
    h = math.hypot(x, y)
    return math.hypot(h, z), math.degrees(math.atan2(x, y)) % 360, math.degrees(math.atan2(z, h))


def reading(length, azimuth, inclination):
    return {"length": round(length, 3), "azimuth": round(azimuth, 2) % 360, "inclination": round(inclination, 2)}


def convert_shots(rows, report):
    shots, readings_of = [], {}
    leg = None  # the leg that rows without stations belong to
    skipped = collections.Counter()
    for r in rows:
        sid, start, end = r[1], r[2], r[3]
        values = tuple(float(v) for v in r[4:7])
        extend, flag, leg_type, status = (int(v) for v in r[11:15])
        if status != 0:
            skipped["deleted or marked as a blunder"] += 1
            if start or end: leg = None
            continue
        if not start and not end:
            if leg is not None and leg_type == LEG_EXTRA:
                readings_of[leg["id"]].append(values)
            else:
                skipped["with no stations, such as repeat readings of a left-out leg"] += 1
            continue
        leg = None
        if flag & COMMENTED:
            skipped["commented out"] += 1
            continue
        flags = []
        shot = {"id": f"s{sid}"}
        if start and end:
            shot.update({"from": start, "to": end})
            leg = shot
            if extend in EXTENDS:
                shot["extend"] = EXTENDS[extend]
            else:
                report.append(f"shot {start}-{end}: extend code {extend} is not supported, left out")
            if len(r) > 19 and abs(float(r[19])) > 0.01:
                report.append(f"shot {start}-{end}: its fractional extend ({r[19]}) has no place in the format, left out")
            if leg_type == LEG_BACK:
                flags.append("duplicate")
                report.append(f"shot {start}-{end}: a backsight leg, kept as a duplicate shot")
        else:
            if not start:  # a splay measured towards its station
                values = (values[0], (values[1] + 180) % 360, -values[2])
            shot["from"] = start or end
            flags.append("splay")
        for bit, name in ((SURFACE, "surface"), (DUPLICATE, "duplicate"), (APPROXIMATE, "approximate")):
            if flag & bit and name not in flags:
                flags.append(name)
        if flag & (NO_PLAN | NO_PROFILE) and leg:
            report.append(f"shot {start}-{end}: hidden in the plan or profile in TopoDroid, which is not kept")
        if flags: shot["flags"] = flags
        if r[15].strip(): shot["comment"] = r[15].strip()
        shots.append(shot)
        readings_of[shot["id"]] = [values]
    for shot in shots:
        all_readings = readings_of[shot["id"]]
        shot.update(reading(*(average(all_readings) if len(all_readings) > 1 else all_readings[0])))
        if len(all_readings) > 1:
            shot["readings"] = [reading(*v) for v in all_readings]
    order = ("id", "from", "to", "length", "azimuth", "inclination", "extend", "flags", "comment", "readings")
    report += [f"{n} shot(s) {why}: left out" for why, n in skipped.items()]
    return [{k: s[k] for k in order if k in s} for s in shots]


def keyword(name):
    """A Therion survey name: letters, digits and _, starting with a letter."""
    k = re.sub(r"[^A-Za-z0-9_]+", "_", name).strip("_") or "survey"
    return k if k[0].isalpha() else "s_" + k


def convert_survey(rows, report):
    if len(rows["surveys"]) != 1:
        raise ImportFailed(f"survey.sql holds {len(rows['surveys'])} surveys, expected 1")
    s = rows["surveys"][0]
    if len(s) > 8 and s[8] != "0":
        raise ImportFailed("this is a diving-mode survey (depths instead of inclinations), which is not supported")
    declination = float(s[4])
    survey = {"id": keyword(s[1]), "title": s[1].replace("_", " "), "date": s[2].replace(".", "-")}
    team = [{"name": n.strip()} for n in re.split(r"[;,+&]|\sand\s", s[3]) if n.strip()]
    if team: survey["team"] = team
    if s[5].strip(): survey["notes"] = s[5].strip()
    survey["units"] = {"length": "m", "azimuth": "deg", "inclination": "deg"}
    survey["declination"] = {"value": None if abs(declination) >= DECLINATION_UNSET else declination}
    if survey["declination"]["value"] is None:
        report.append("declination is not set, so north is magnetic north")
    # surveyId, 0, name, comment, ...
    stations = [{"name": r[2], "comment": r[3].strip()} for r in rows["stations"] if r[3].strip()]
    if stations: survey["stations"] = stations
    survey["shots"] = convert_shots(rows["shots"], report)
    # surveyId, id, station, longitude, latitude, ellipsoid height, geoid height, comment, status, ...
    fixed = []
    for r in rows["fixeds"]:
        if r[8] != "0": continue
        f = {"station": r[2], "longitude": float(r[3]), "latitude": float(r[4]),
             "ellipsoid_height": float(r[5]), "altitude": float(r[6])}
        if r[7].strip(): f["comment"] = r[7].strip()
        fixed.append(f)
    if fixed: survey["fixed"] = fixed
    for table in ("photos", "audios", "sensors"):
        if rows[table]:
            report.append(f"{len(rows[table])} {table} record(s): not imported")
    return survey


def station_positions(shots, start, projection, declination):
    """Station positions in metres from `start`, on the plan (east, north) or extended profile (along, up)."""
    signs = {"left": -1, "right": 1, "vertical": 0}
    legs = [s for s in shots if "to" in s]
    at = {start: (0.0, 0.0)}
    grew = True
    while grew:
        grew = False
        for s in legs:
            known = [n for n in (s["from"], s["to"]) if n in at]
            if len(known) != 1: continue
            x, y, z = to_vector(s["length"], s["azimuth"] + declination, s["inclination"])
            if projection == "extended":
                if s.get("extend") not in signs: continue
                x, y = signs[s["extend"]] * math.hypot(x, y), z
            sign = 1 if known[0] == s["from"] else -1
            px, py = at[known[0]]
            at[s["to"] if sign == 1 else s["from"]] = (px + sign * x, py + sign * y)
            grew = True
    return at


def section_positions(shots, origin, azimuth):
    """Station positions in metres from `origin` on an upright cross section viewed towards `azimuth`."""
    east_north = station_positions(shots, origin, "plan", 0)
    heights = station_positions([{**s, "extend": "vertical"} for s in shots], origin, "extended", 0)
    a = math.radians(azimuth)
    return {n: (x * math.cos(a) - y * math.sin(a), heights[n][1]) for n, (x, y) in east_north.items()}


# --- .tdr drawings ------------------------------------------------------------------------------------

class Reader:
    """Big-endian values, as written by Java's DataOutputStream."""

    def __init__(self, data):
        self.data, self.pos = data, 0

    def _read(self, fmt):
        try:
            v = struct.unpack_from(">" + fmt, self.data, self.pos)[0]
        except struct.error:
            raise ImportFailed(f"the drawing ends early, at byte {self.pos}")
        self.pos += struct.calcsize(fmt)
        return v

    def byte(self): return self._read("B")
    def int(self): return self._read("i")
    def float(self): return self._read("f")
    def floats(self, n): return [self.float() for _ in range(n)]

    def text(self):
        n = self._read("H")
        raw = self.data[self.pos:self.pos + n]
        self.pos += n
        return raw.decode("utf-8", "replace").replace("\0", "")


def read_points(r):
    """A line's points, with Bezier curves turned into short straight pieces."""
    pts = []
    for _ in range(r.int()):
        p = r.floats(2)
        if r.byte() == 1:
            c1, c2 = r.floats(2), r.floats(2)
            if pts:
                a = pts[-1]
                for k in range(1, BEZIER_STEPS):
                    t = k / BEZIER_STEPS
                    w = ((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3)
                    pts.append([sum(wi * q[i] for wi, q in zip(w, (a, c1, c2, p))) for i in (0, 1)])
        pts.append(p)
    return pts


def read_tdr(data):
    """A drawing as {"type", "items"}; every item has a "kind" and the "scrap" index it belongs to.

    Follows the loadDataStream methods in TopoDroid's source: each record is a letter and its fields, and
    newer versions add fields.
    """
    r = Reader(data)
    version, plot_type, items = 0, None, []

    def layer_and_scrap():
        if version >= 401090: r.int()  # canvas layer
        return r.int() if version >= 401160 else 0

    while True:
        at = r.pos
        tag = chr(r.byte())
        if tag == "V":
            version = r.int()
            if version <= 401160:
                raise ImportFailed(f"made by TopoDroid version code {version}; a version after 4.1.160 is needed")
        elif tag == "S":
            r.text()
            plot_type = r.int()
            if plot_type == 8: r.int()  # projected profile: its direction
            for _ in range(3): r.text()  # symbol palettes
        elif tag == "I":
            r.floats(4)
            if r.int() == 1: r.floats(4)  # north line
        elif tag == "N":
            r.int()
        elif tag == "P":
            it = {"kind": "point", "at": r.floats(2), "type": r.text()}
            r.text()  # symbol group
            it.update(orientation=r.float(), size=r.int())
            it.update(scrap=layer_and_scrap(), text=r.text(), options=r.text())
            items.append(it)
        elif tag == "T":
            it = {"kind": "point", "type": "label", "at": r.floats(2), "orientation": r.float(), "size": r.int()}
            it.update(scrap=layer_and_scrap(), text=r.text(), options=r.text())
            items.append(it)
        elif tag == "L":
            it = {"kind": "line", "type": r.text()}
            r.text()
            it.update(closed=r.byte() == 1, reversed=r.byte() == 1, outline=r.int())
            if version >= 602055: r.int()  # slope tick length
            it["scrap"] = layer_and_scrap()
            if version >= 604088: r.int()  # scale
            it.update(options=r.text(), points=read_points(r))
            items.append(it)
        elif tag == "A":
            it = {"kind": "area", "type": r.text()}
            r.text(), r.text(), r.int()  # group, and the prefix and number of its border id
            it["visible"] = r.byte() == 1
            r.float()  # orientation of the fill pattern
            it["scrap"] = layer_and_scrap()
            if version >= 604096: r.int()
            it["options"] = r.text() if version >= 604098 else ""
            it["points"] = read_points(r)
            items.append(it)
        elif tag == "U":  # station placed by hand
            it = {"kind": "station", "at": r.floats(2)}
            r.int()
            it.update(scrap=layer_and_scrap(), name=r.text())
            items.append(it)
        elif tag == "X":  # station placed by TopoDroid; scrap None: it belongs to the whole drawing
            it = {"kind": "station", "at": r.floats(2), "name": r.text(), "scrap": None}
            layer_and_scrap()
            if r.int() != -1: r.floats(2)  # direction of the cross section here
            items.append(it)
        elif tag == "J":
            r.int(), r.floats(2)
            items.append({"kind": "special mark", "scrap": layer_and_scrap()})
        elif tag == "Y":
            r.floats(3), r.int()
            it = {"kind": "photo", "scrap": layer_and_scrap()}
            r.text(), r.text(), r.int()
            if version >= 602067:
                r.text()
                if r.int() == 1: r.floats(3)
            items.append(it)
        elif tag == "Z":
            r.floats(3), r.int()
            it = {"kind": "audio note", "scrap": layer_and_scrap()}
            r.text(), r.text(), r.int()
            items.append(it)
        elif tag == "D":  # view settings
            r.floats(5)
            for _ in range(4): r.text()
        elif tag == "F":  # end of the drawn items; stations follow
            pass
        elif tag == "E":
            return {"type": plot_type, "items": items}
        else:
            raise ImportFailed(f"unknown record {tag!r} at byte {at}")


# --- drawings to scraps -------------------------------------------------------------------------------

def therion_types():
    with open(SCHEMA, encoding="utf-8") as f:
        defs = json.load(f)["$defs"]
    return {kind: set(defs[kind]["properties"]["type"]["anyOf"][0]["enum"]) for kind in ("line", "area", "point")}


def symbol(kind, name, known, report):
    """cavemap type and subtype of a TopoDroid symbol name, such as "wall:presumed"."""
    name = re.sub(r"^u:", "", name)
    if name == "user":  # a stroke drawn without choosing a symbol
        return ("cm:pencil" if kind == "line" else "cm:user"), None
    base, _, subtype = name.partition(":")
    if base in known[kind]:
        return base, subtype or None
    custom = "cm:" + (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "user")
    if not custom[3].isalpha(): custom = "cm:x-" + custom[3:]
    note = f"{kind} symbol {name!r} is not a Therion type, imported as {custom}"
    if note not in report: report.append(note)
    return custom, None


def to_metres(p):
    # + 0.0 turns -0.0 into 0.0
    return [round((p[0] - SCENE_X) / SCENE_SCALE, 3) + 0.0, round((SCENE_Y - p[1]) / SCENE_SCALE, 3) + 0.0]


def bounds(lines):
    xs, ys = zip(*(p for ln in lines for p in ln["points"]))
    return [min(xs), min(ys), max(xs), max(ys)]


def option(options, name):
    """The value of a Therion option, such as "xx0" for "id" in "-direction both -id xx0"."""
    m = re.search(rf"(?:^|\s)-{name}\s+(\S+)", options)
    return m[1] if m else None


def make_cut(line, section, items):
    """The cut for a section line. The view is stored as an azimuth, which is square to the line."""
    a, b = to_metres(line["points"][0]), to_metres(line["points"][-1])
    look = "left"  # the side TopoDroid draws the arrows on
    if section["type"] == PLAN_SECTION:
        t = math.radians(section["azimuth"])
        if (b[0] - a[0]) * math.cos(t) - (b[1] - a[1]) * math.sin(t) < 0: look = "right"
    cut = {"id": f"cut-{section['id']}", "from": a, "to": b, "look": look, "section": section["id"]}
    # The sketch shows the section with its own origin on this mark. The format wants the middle of it.
    mark = next((it for it in items if is_section_mark(it, [section["name"]])), None)
    lines = [it for it in section["drawing"]["items"] if it["kind"] in ("line", "area") and it["points"]]
    lines = [it for it in lines if it["type"].startswith("wall")] or lines
    if mark and lines:
        x, y = to_metres(mark["at"])
        x0, y0, x1, y1 = bounds([{"points": [to_metres(p) for p in it["points"]]} for it in lines])
        cut["section_at"] = [round(x + (x0 + x1) / 2, 3), round(y + (y0 + y1) / 2, 3)]
    return cut


def is_section_mark(it, names):
    """Whether a drawn item is the point that goes with one of the cross sections."""
    return (it["kind"] == "point" and it["type"] == "section"
            and (option(it["options"], "scrap") or "").endswith(tuple("-" + n for n in names)))


def build_scrap(scrap_id, title, projection, items, sections, known, report):
    """One scrap. Its section lines become cuts, and the sections they cut are marked as "cut"."""
    scrap = {"id": scrap_id, "title": title, "projection": projection, "frame": {"kind": "local", "unit": "m"},
             "stations": [], "lines": [], "areas": [], "points": []}
    cuts, cut_lines, cut_names = [], [], []
    for it in items:
        if it["kind"] != "line" or it["type"] != "section" or len(it["points"]) < 2: continue
        section = sections.get(option(it["options"], "id"))
        if section and not section["cut"]:
            section["cut"] = True
            cuts.append(make_cut(it, section, items))
            cut_lines.append(it)
            cut_names.append(section["name"])
    if cuts: scrap["cuts"] = cuts
    items = [it for it in items if not any(it is ln for ln in cut_lines) and not is_section_mark(it, cut_names)]
    lost = collections.Counter()

    def finish(out, it, kind):
        out["type"], subtype = symbol(kind, it["type"], known, report)
        options = it["options"].strip()
        m = re.search(r"-subtype\s+(\S+)", options)
        if m:
            subtype = subtype or m[1]
            options = (options[:m.start()] + options[m.end():]).strip()
        if subtype: out["subtype"] = subtype
        if options: out["x-topodroid-options"] = options
        return out

    for it in items:
        kind = it["kind"]
        if kind == "station":
            sid = re.sub(r"[^A-Za-z0-9_.:-]", "_", it["name"])
            scrap["stations"].append({"id": f"{scrap_id}-st-{sid}", "name": it["name"], "at": to_metres(it["at"])})
        elif kind in ("line", "area"):
            pts = [to_metres(p) for p in it["points"]]
            pts = [p for k, p in enumerate(pts) if k == 0 or p != pts[k - 1]]
            closed = kind == "area" or it["closed"]
            if closed and len(pts) > 1 and pts[0] == pts[-1]: pts.pop()
            if len(pts) < (3 if kind == "area" else 2):
                lost[f"{kind}(s) with too few points"] += 1
                continue
            line = {"id": f"{scrap_id}-l{len(scrap['lines']) + 1}"}
            if kind == "area":
                line["type"] = "border"
                if not it["visible"]: line["subtype"] = "invisible"
                scrap["areas"].append(finish({"id": f"{scrap_id}-a{len(scrap['areas']) + 1}"}, it, "area")
                                      | {"border": [line["id"]]})
            else:
                finish(line, it, "line")
                # Each type has its ticks on the same side as in TopoDroid, and "reversed" swaps them there.
                if it["reversed"]: pts.reverse()
                outline = {1: "out", 0: "none", -1: "in"}.get(it["outline"])
                if outline and outline != ("out" if line["type"] == "wall" else "none"): line["outline"] = outline
            if closed: line["closed"] = True
            line["points"] = pts
            scrap["lines"].append(line)
        elif kind == "point":
            pt = finish({"id": f"{scrap_id}-p{len(scrap['points']) + 1}"}, it, "point")
            pt["at"] = to_metres(it["at"])
            if it["orientation"]: pt["orientation_deg"] = round(it["orientation"], 1)
            if it["size"] in SIZES and it["size"] != 0: pt["size"] = SIZES[it["size"]]
            if it["text"]: pt["text"] = it["text"]
            scrap["points"].append(pt)
        else:
            lost[f"{kind}(s)"] += 1
    walls = [ln for ln in scrap["lines"] if ln["type"] == "wall"]
    if scrap["lines"]: scrap["bbox"] = bounds(walls or scrap["lines"])
    report += [f"{scrap_id}: {n} {what} left out" for what, n in lost.items()]
    return scrap


def convert_drawing(drawing, scrap_id, title, projection, start, survey, sections, known, report):
    """The scraps of one drawing: usually one, or one per TopoDroid scrap when it was split."""
    items = drawing["items"]
    declination = survey["declination"]["value"] or 0
    expected = station_positions(survey["shots"], start, projection, declination)
    stations = [it for it in items if it["kind"] == "station"]
    if not stations:  # TopoDroid can be set not to store them
        report.append(f"{scrap_id}: the drawing has no stations, so they were placed from the shots")
        stations = [{"kind": "station", "name": n, "scrap": None,
                     "at": [SCENE_X + x * SCENE_SCALE, SCENE_Y - y * SCENE_SCALE]} for n, (x, y) in expected.items()]
    for st in stations:
        if st["name"] not in expected:
            report.append(f"{scrap_id}: station {st['name']} is not joined to {start} by the shots")
        else:
            off = math.dist(to_metres(st["at"]), expected[st["name"]])
            if off > STATION_TOLERANCE_M:
                report.append(f"{scrap_id}: station {st['name']} is {off:.2f} m from where the shots put it")

    drawn = [it for it in items if it["kind"] != "station"]
    indexes = sorted({it["scrap"] for it in drawn}) or [0]
    scraps = []
    for i in indexes:
        sid = scrap_id if len(indexes) == 1 else f"{scrap_id}-{i + 1}"
        mine = [it for it in drawn if it["scrap"] == i]
        near = stations
        if len(indexes) > 1:  # stations are stored per drawing: keep the ones on or beside this scrap
            pts = [p for it in mine for p in it.get("points", [it["at"]] if "at" in it else [])]
            near = [st for st in stations if st["scrap"] == i or (st["scrap"] is None and pts and all(
                min(p[a] for p in pts) - SCENE_SCALE <= st["at"][a] <= max(p[a] for p in pts) + SCENE_SCALE
                for a in (0, 1)))]
        scraps.append(build_scrap(sid, title, projection, near + mine, sections, known, report))
    return scraps


def convert_section(section, survey, known, report):
    """The scrap of a cross section. Its stations are the ends of the cut leg, seen along the view."""
    # The special mark is where the leg crosses the section, which the stations already give.
    items = [it for it in section["drawing"]["items"] if it["kind"] != "special mark"]
    at = {it["name"]: to_metres(it["at"]) for it in items if it["kind"] == "station"}
    origin, start = section["to"], section["from"]
    if section["type"] == PLAN_SECTION and origin and start in at:
        expected = section_positions(survey["shots"], origin, section["azimuth"]).get(start)
        if expected and math.dist(at[start], expected) > STATION_TOLERANCE_M:
            note = f"{section['id']}: station {start} is {math.dist(at[start], expected):.2f} m from where the shots put it"
            ends = {frozenset((s["from"], s["to"])) for s in survey["shots"] if "to" in s}
            positions = section_positions(survey["shots"], origin, section["azimuth"])
            fits = [n for n, p in positions.items() if frozenset((n, origin)) in ends and math.dist(at[start], p) < 0.03]
            if len(fits) == 1:
                note += f"; it fits station {fits[0]}, so the leg was probably renamed after the section was drawn"
            report.append(note)
    title = f"leg {start}-{origin}" if origin else section["name"]
    return build_scrap(section["id"], title, "cross-section", items, {}, known, report)


# --- the zip ------------------------------------------------------------------------------------------

def read_zip(path):
    """The zip's files by name, without folders."""
    try:
        with zipfile.ZipFile(path) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED:
                raise ImportFailed("the zip is too large")
            wanted = [i for i in z.infolist() if os.path.basename(i.filename) in ("manifest", "survey.sql")
                      or i.filename.endswith(".tdr")]
            files = {os.path.basename(i.filename): z.read(i) for i in wanted}
    except zipfile.BadZipFile:
        raise ImportFailed("not a zip file")
    for name in ("manifest", "survey.sql"):
        if name not in files:
            raise ImportFailed(f"no {name} in the zip: is it a TopoDroid survey export?")
    return files


def convert(path, keep_chimney=False):
    """Read a TopoDroid zip. Returns ({file name: document}, report)."""
    files, report = read_zip(path), []
    # The manifest's lines are the app version, the database version, the survey name and the export date.
    manifest = files["manifest"].decode("utf-8", "replace").splitlines()
    with open(path, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    source = {"kind": "topodroid", "file": os.path.basename(path), "sha256": digest}
    if manifest and manifest[0].strip(): source["version"] = manifest[0].split()[0]
    if len(manifest) > 3: source["exported"] = manifest[3].strip().replace(".", "-")

    rows = read_rows(files["survey.sql"].decode("utf-8", "replace"))
    survey = convert_survey(rows, report)
    survey_name = rows["surveys"][0][1]
    docs = {f"{survey['id']}.survey.json":
            {"format": "cavemap-survey", "version": "0.1", "source": source, "surveys": [survey]}}

    def drawing_of(name):
        """The plot's drawing, or None when nothing was drawn."""
        file_name = f"{survey_name}-{name}.tdr"
        if file_name not in files:
            report.append(f"drawing {name}: nothing was drawn, left out")
            return None
        try:
            drawing = read_tdr(files[file_name])
        except ImportFailed as e:
            raise ImportFailed(f"{file_name}: {e}")
        for it in drawing["items"]:
            # TopoDroid draws both the same way, and its chimney line is the usual one for the edge of a dome.
            if it["kind"] == "line" and it["type"] == "chimney" and not keep_chimney: it["type"] = "ceiling-step"
            if it["kind"] == "point" and it["type"] == "mud": it["type"] = "clay"  # one type for both
        return drawing

    known = therion_types()
    # surveyId, id, name, type, status, start station, view station, 4 view settings and azimuth in 10, ...
    sections = {}
    for r in rows["plots"]:
        if int(r[3]) not in (PLAN_SECTION, PROFILE_SECTION) or r[4] != "0": continue
        drawing = drawing_of(r[2])
        if drawing:
            sections[r[2]] = {"id": re.sub(r"[^A-Za-z0-9_.-]+", "_", r[2]), "name": r[2], "type": int(r[3]), "from": r[5],
                              "to": r[6], "azimuth": float(r[10]), "drawing": drawing, "cut": False}
    sketches = collections.OrderedDict()
    used = set()
    for r in rows["plots"]:
        name, plot_type, status, start = r[2], int(r[3]), r[4], r[5]
        used.add(f"{survey_name}-{name}.tdr")
        if status != "0": continue  # deleted
        if plot_type not in PROJECTIONS:
            if plot_type not in (PLAN_SECTION, PROFILE_SECTION):
                report.append(f"drawing {name}: {OTHER_PLOTS.get(plot_type, 'this kind of drawing')} is not imported yet (type {plot_type})")
            continue
        drawing = drawing_of(name)
        if not drawing: continue
        # A TopoDroid sketch is a pair of drawings: <name>p, the plan, and <name>s, the profile.
        suffix = "p" if plot_type == PLAN else "s"
        sketch = name[:-1] if name.endswith(suffix) and len(name) > 1 else name
        projection = PROJECTIONS[plot_type]
        base = re.sub(r"[^A-Za-z0-9_.-]+", "_", sketch)
        sketches.setdefault(base, []).extend(convert_drawing(
            drawing, f"{base}-{projection}", sketch.replace("_", " "), projection, start, survey, sections, known, report))
    by_id = {s["id"]: s for s in sections.values()}
    for scraps in sketches.values():  # a cross section goes in the same file as its cut
        cuts = [c for s in scraps for c in s.get("cuts", [])]
        scraps += [convert_section(by_id[c["section"]], survey, known, report) for c in cuts]
    report += [f"cross section {n}: no sketch has its section line, left out" for n, s in sections.items() if not s["cut"]]
    report += [f"{n}: not listed in survey.sql, left out" for n in files if n.endswith(".tdr") and n not in used]
    for base, scraps in sketches.items():
        docs[f"{survey['id']}-{base}.scraps.json"] = {
            "format": "cavemap-scraps", "version": "0.1", "source": source, "survey_ref": survey["id"],
            "scraps": scraps, "meta": {"origin": "imported", "tool": TOOL, "review": "unreviewed"}}
    return docs, report


def dump(value, indent=0):
    """JSON with objects and lists that fit on one line kept there, so that files stay readable."""
    flat = json.dumps(value, ensure_ascii=False)
    if len(flat) + indent <= 110 or not isinstance(value, (dict, list)):
        return flat
    pad = " " * (indent + 1)
    if isinstance(value, dict):
        rows = [f"{json.dumps(k, ensure_ascii=False)}: {dump(v, indent + 1)}" for k, v in value.items()]
        return "{\n" + ",\n".join(pad + s for s in rows) + "\n" + " " * indent + "}"
    if all(isinstance(v, list) for v in value):  # a line's points: fill the lines
        return json.dumps(value)
    return "[\n" + ",\n".join(pad + dump(v, indent + 1) for v in value) + "\n" + " " * indent + "]"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("zip")
    ap.add_argument("-o", "--out", help="folder to put the survey's folder in (default: next to the zip)")
    ap.add_argument("--force", action="store_true", help="overwrite files from an earlier import, with any edits")
    ap.add_argument("--keep-chimney", action="store_true", help="keep chimney lines as chimney instead of making them ceiling-step")
    a = ap.parse_args()
    try:
        docs, report = convert(a.zip, a.keep_chimney)
    except (ImportFailed, OSError) as e:
        sys.exit(f"{a.zip}: {e}")
    survey_file = next(iter(docs))
    out = os.path.join(a.out or os.path.dirname(os.path.abspath(a.zip)), survey_file.removesuffix(".survey.json"))
    if os.path.isdir(out) and any(n.endswith(".scraps.json") for n in os.listdir(out)):
        sys.exit(f"{out} has an import from before survey archives, with its scraps files beside the survey file. Use -o for "
                 "another folder, or turn those files into an archive with tools/cavemap/archive.py create.")
    docs = {n if n == survey_file else f"scraps/{n}": doc for n, doc in docs.items()}
    existing = [n for n in docs if os.path.exists(os.path.join(out, n))]
    if existing and not a.force:
        sys.exit(f"{out} already has {', '.join(existing)}. Use --force to overwrite, or -o for another folder.")
    os.makedirs(os.path.join(out, "scraps"), exist_ok=True)
    os.makedirs(os.path.join(out, "sources"), exist_ok=True)
    source = os.path.join(out, "sources", os.path.basename(a.zip))
    if not (os.path.exists(source) and os.path.samefile(a.zip, source)):
        shutil.copyfile(a.zip, source)
    for name, doc in docs.items():
        with open(os.path.join(out, name), "w", encoding="utf-8", newline="\n") as f:
            f.write(dump(doc) + "\n")
        if "surveys" in doc:
            shots = doc["surveys"][0]["shots"]
            legs = sum("to" in s for s in shots)
            print(f"{os.path.join(out, name)}: {legs} legs, {len(shots) - legs} splays")
        else:
            print(f"{os.path.join(out, name)}: " + "; ".join(
                f"{s['id']} ({len(s['lines'])} lines, {len(s['areas'])} areas, {len(s['points'])} points, "
                f"{len(s['stations'])} stations)" for s in doc["scraps"]))
    for line in report:
        print("note:", line)


if __name__ == "__main__":
    main()
