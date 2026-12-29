"""Export cavemap files to a Therion project: a survey (.th), its scraps (.th2) and a thconfig.

Usage:
  python tools/therion/export_therion.py <file.scraps.json> [--with <other.scraps.json> ...] [-o <out dir>]
      [--scale 200] [--run] [--png]
  python tools/therion/export_therion.py <file.survey.json> [--with <file.scraps.json> ...] [same options]
  python tools/therion/export_therion.py <survey archive, folder or .zip> [same options]

The output folder (default: a "therion" folder next to the scraps file) gets:
- <page>.th: the survey, named by survey_info.id, with its title, date, team and a centreline from the
  file's survey block (the shots written on the page);
- <page>.th2: one Therion scrap per cavemap scrap;
- thconfig: a layout at 1:<scale> that exports <page>.pdf (the plan), and <page>-extended.pdf when there
  are extended profile scraps.
--with adds the sketches of another page of the same survey, whose shots are on the first page (a profile
page, say): each gets its own <other page>.th2, with the page id in front of its ids to keep them apart.
Given a survey file, the shots come from it, and the map holds every scraps file next to it whose survey_ref
names the survey, or only the ones given with --with. A survey archive (docs/ARCHIVE_FORMAT.md) is its survey
file and the scraps files in its scraps/ folder.
All of these are rewritten on every run, so change the scraps file or this script, never the output.

--show-centreline draws the survey legs on the maps. Without it only the stations show.
--combined (with --run) also makes <page>-combined.pdf, one sheet with the extended profile above the plan,
both at the map scale. Therion cannot put two projections on a map, so pdftex (which it needs anyway) joins them.

--run runs `therion` in the output folder (install it with `sudo apt install therion`) and fails if Therion
reports an error. --png also writes <page>.png from the PDF with pdftoppm (poppler-utils).

The mapping follows docs/DATA_FORMAT.md, "Conversion notes". Uses only the standard library.
"""
import argparse, collections, glob, json, math, os, re, shutil, subprocess, sys, tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cavemap"))
from archive import ArchiveError, is_archive, main_file, open_archive

ROLES = {  # cavemap role -> Therion team role
    "sketch": "pictures", "instruments": "instruments", "tape": "tape", "book": "notes",
    "compass": "compass", "clino": "clino", "station": "station", "assistant": "assistant",
}
SIZES = {"xs": "xs", "s": "s", "m": "m", "l": "l", "xl": "xl"}
TEXT_POINTS = ("label", "remark", "continuation", "station-name")  # the point types that take -text
VALUE_POINTS = ("height", "passage-height", "altitude", "dimensions", "date")  # the ones that take -value
HEADER_GAP = 8  # space between the map and its title block, in % of the map's height (Therion's own is 0)
SLOPE_M = 1  # how far the lines of a slope run downhill
PENCIL = "u:pencil"  # cm:pencil, freehand strokes: a line type of our own, drawn by the code below
# Therion draws dots (sand, for one) as lines with no length. pdf.js, which shows PDFs in Firefox and many web
# apps, leaves those out, so give them a length too small to see.
DOT_CODE = ["  code metapost", "    vardef cm_dot(expr p) =", "      if pair p: (p--(p+(.05bp,0))) else: p fi", "    enddef;",
            "    let cm_thdraw = thdraw;", "    def thdraw expr p = cm_thdraw cm_dot(p) enddef;", "  endcode"]
# Mud and clay areas are drawn with rows of short level dashes in brown, as on Derek Bristol's symbol sheet and in our
# editor (Therion draws ~ marks). The rows are laid out over the whole map, so they run on from one area to the next.
# A clay point, which stands for mud too, is three of the same dashes, one above two, as in our editor.
MUD_CODE = """\
  code metapost
    def cm_mud_pen = pencircle scaled (.03u) enddef;
    def cm_dash(expr at) = thdraw ((-.2u,0)--(.2u,0)) shifted at withcolor (.45,.33,.18); enddef;
    def a_clay_UIS(expr p) =
      T:=identity;
      pickup cm_mud_pen;
      begingroup
        save q, rows, row, skip; path q; picture rows; numeric row, skip[];
        skip0 := 0; skip1 := .55; skip2 := .2; skip3 := .8; skip4 := .4;
        q := bbox p;
        rows := image(
          for j = floor(ypart llcorner q/.5u) upto ceiling(ypart urcorner q/.5u):
            row := j mod 5;
            for i = floor(xpart llcorner q/1.6u) - 1 upto ceiling(xpart urcorner q/1.6u):
              cm_dash(((i + skip[row])*1.6u, j*.5u));
            endfor;
          endfor;
        );
        clip rows to p;
        drawoptions();
        draw rows;
      endgroup;
    enddef;
    initsymbol("a_clay_UIS");
    def p_clay_UIS(expr pos,theta,sc,al) =
      U:=(.56u,.3u);
      T:=identity aligned al rotated theta scaled sc shifted pos;
      pickup cm_mud_pen;
      cm_dash((0,.25u)); cm_dash((-.36u,-.25u)); cm_dash((.36u,-.25u));
    enddef;
    initsymbol("p_clay_UIS");
  endcode""".split("\n")
# A flowstone point is two scalloped rows, as in our editor. Therion's is short level dashes, too much like clay.
# Therion has this symbol, so it is only defined again: a second initsymbol is an error.
FLOWSTONE_CODE = """\
  code metapost
    def p_flowstone_UIS(expr pos,theta,sc,al) =
      U:=(.36u,.29u);
      T:=identity aligned al rotated theta scaled sc shifted pos;
      pickup PenC;
      for d = (-.05u,-.14u), (.05u,.14u):
        thdraw ((-.3u,0)..controls (-.25u,.14u) and (-.14u,.14u)..(-.1u,0)
          ..controls (-.05u,-.14u) and (.05u,-.14u)..(.1u,0)
          ..controls (.14u,.14u) and (.25u,.14u)..(.3u,0)) shifted d;
      endfor;
    enddef;
  endcode""".split("\n")
PENCIL_CODE = ["  code metapost", "    def l_u_pencil(expr P) =", "      T:=identity;", "      pickup PenD;",
               "      thdraw P;", "    enddef;", '    initsymbol("l_u_pencil");', "  endcode"]
MAPS = {"plan": "", "extended": "-extended"}  # projection -> what its PDF is called after the page id
BARE = "-extended-bare"  # the profile without its title block, for the combined sheet, which has the plan's
COMBINED_TEX = r"""\pdfoutput=1 \pdfcompresslevel=9 \nopagenumbers
\pdfhorigin=0pt \pdfvorigin=0pt \hoffset=0pt \voffset=0pt \parindent=0pt
\font\caption=cmss12 scaled 1200
\pdfximage{profile.pdf}\setbox1=\hbox{\pdfrefximage\pdflastximage}
\pdfximage{plan.pdf}\setbox2=\hbox{\pdfrefximage\pdflastximage}
\dimen0=\wd1 \ifdim\wd2>\dimen0 \dimen0=\wd2 \fi
\def\title#1{\hbox to\dimen0{\hskip 28pt\caption #1\hfil}\nointerlineskip}
\setbox0=\vbox{\offinterlineskip\vskip 24pt
\title{Extended profile}\hbox to\dimen0{\hfil\box1\hfil}\vskip-12pt % Therion leaves a margin around each map
% The plan has a white background, so it must start below its caption or a wide one covers it.
\title{Plan}\vskip4pt\hbox to\dimen0{\hfil\box2\hfil}}
\pdfpagewidth=\wd0 \pdfpageheight=\ht0 \advance\pdfpageheight by\dp0
\shipout\box0 \end
"""
LOCAL_UNITS_PER_M = 100  # .th2 coordinates of scraps without a scan are in cm
MIN_PIECE_M = 0.2  # open wall pieces shorter than this are left out; Therion bridges the gap in the outline


def keyword(s):
    """A Therion keyword: letters, digits and _ - / only."""
    k = re.sub(r"[^A-Za-z0-9_\-/]", "_", s)
    return k if re.match(r"[A-Za-z0-9_]", k) else "_" + k


def quote(s):
    """A Therion string: in double quotes, with " doubled and newlines as <br>. Therion has no < or > to print
    (they come out as a dot), so before a number they are written as words: "> 25 m" is "over 25 m"."""
    s = re.sub(r">\s*(?=\d)", "over ", re.sub(r"<\s*(?=\d)", "under ", s))
    return '"' + s.replace('"', '""').replace("\n", "<br>") + '"'


def therion_value(typ, text):
    """A point's text as Therion's -value, or None if Therion would not take it."""
    t = " ".join(text.split())
    if typ == "date":
        return t.replace("-", ".") if re.fullmatch(r"\d{4}(-\d\d(-\d\d)?)?", t) else None
    number, unit = r"\d+(?:\.\d+)?", r"(?: ?(m|cm|ft|in|yd))?"
    m = re.fullmatch({
        "height": rf"([+-]?{number}\??|[+-]\?){unit}",
        "passage-height": rf"([+-]?{number}|\+{number} -{number}){unit}",
        "altitude": rf"((?:fix )?-?{number}){unit}",
        "dimensions": rf"({number} {number}){unit}",
    }[typ], t)
    if not m: return None
    value = " ".join(filter(None, m.groups()))
    return f"[{value}]" if " " in value else value


def person_name(name):
    """Therion takes one or two words. Longer names need a / before the surname, taken to be the last word."""
    words = name.split()
    return name if "/" in name or len(words) < 3 else " ".join(words[:-1]) + "/" + words[-1]


def num(v):
    return f"{v:.2f}".rstrip("0").rstrip(".") if isinstance(v, float) else str(v)


def comment(text):
    return [f"# {line}" for line in str(text).splitlines() if line.strip()]


class Frame:
    """Converts scrap coordinates to Therion's: image pixels with y flipped, or local units turned into cm."""

    def __init__(self, doc, scrap):
        f = scrap["frame"]
        self.local = f["kind"] == "local"
        self.height = 0
        self.px_per_m = LOCAL_UNITS_PER_M
        self.factor = LOCAL_UNITS_PER_M * (0.3048 if f.get("unit") == "ft" else 1) if self.local else 1
        if not self.local:
            page = doc.get("page") or {}
            img = next((i for i in page.get("images", []) if i["id"] == f["image"]), None)
            if img is None:
                raise SystemExit(f"scrap {scrap['id']}: image {f['image']} is not in page.images")
            self.height = img["height"]
            cal = next((c for c in page.get("calibration", []) if c["image"] == f["image"]), {})
            self.px_per_m = cal.get("px_per_m")

    def xy(self, p):
        x, y = (p[0] * self.factor, p[1] * self.factor) if self.local else (p[0], self.height - p[1])
        return f"{num(float(x))} {num(float(y))}"

    def scale_option(self):
        if not self.px_per_m:
            return None
        return f"-scale [{num(float(self.px_per_m))} 1 m]"


def length(points, closed=False):
    pts = points + ([points[0]] if closed else [])
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def section_spot(cut, scrap, xs):
    """Where the cross section goes on the map, in the cut's scrap."""
    if cut.get("section_at"):
        return cut["section_at"]
    x0, y0, x1, y1 = xs["bbox"]
    if scrap["frame"] == xs["frame"] and scrap["frame"]["kind"] == "image":  # where it is drawn on the page
        return [(x0 + x1) / 2, (y0 + y1) / 2]
    # Past the end of the cut, with room for half the section.
    (ax, ay), (bx, by) = cut["from"], cut["to"]
    d = math.dist(cut["from"], cut["to"]) or 1
    away = 1 + math.hypot(x1 - x0, y1 - y0) / 2 / d
    return [ax + (bx - ax) * away, ay + (by - ay) * away]


def export_th2(doc, warnings, prefix=""):
    def key(i):
        return keyword(prefix + i)

    out = ["encoding utf-8", "# Made by tools/therion/export_therion.py from the cavemap scraps file. Do not edit.", ""]
    scraps = {s["id"]: s for s in doc["scraps"]}
    not_exported = collections.Counter()
    for scrap in doc["scraps"]:
        fr = Frame(doc, scrap)
        proj = {"cross-section": "none"}.get(scrap["projection"], scrap["projection"])
        opts = [f"-projection {proj}"]
        if scrap.get("title"): opts.append(f"-title {quote(scrap['title'])}")
        # A plan or profile on a scan is scaled by its stations. One without a scan is drawn to scale already.
        # Therion reads the length of a slope in the units that -scale gives, metres, or else in drawing units.
        slope_size = SLOPE_M * fr.px_per_m if fr.px_per_m else 40
        if proj == "none" or fr.local:
            s = fr.scale_option()
            if s is None:
                warnings.append(f"{scrap['id']}: no px_per_m in the calibration, so the cross section is unscaled")
            else:
                opts.append(s)
                slope_size = SLOPE_M
        out += comment((scrap.get("meta") or {}).get("note", ""))
        out.append(f"scrap {key(scrap['id'])} " + " ".join(opts))

        # On a cross section, stations only show where the cut leg passes: Therion has no use for them.
        for st in scrap.get("stations", []) if proj != "none" else []:
            out.append(f"  point {fr.xy(st['at'])} station -name {st['name']}")

        line_ids = {}
        has_walls = any(ln["type"] == "wall" for ln in scrap.get("lines", []))
        for line in scrap.get("lines", []):
            typ = line["type"]
            if typ == "cm:pencil":
                typ = PENCIL
            elif typ.startswith("cm:"):
                not_exported[f"{typ} line"] += 1
                continue
            is_open_wall = typ == "wall" and not line.get("closed")
            # The line's length is in the scrap's own units: pixels, metres or feet.
            min_length = MIN_PIECE_M * fr.px_per_m / fr.factor if fr.px_per_m else 0
            if is_open_wall and line.get("subtype") != "invisible" and length(line["points"]) < min_length:
                out.append(f"  # {line['id']} left out: shorter than {MIN_PIECE_M} m (Therion closes the gap)")
                continue
            lid = key(line["id"])
            line_ids[line["id"]] = lid
            opts = [typ, f"-id {lid}"]
            if line.get("subtype"): opts.append(f"-subtype {line['subtype']}")
            if line.get("closed"): opts.append("-close on")
            # Notes are often written outside the walls. Without walls, Therion crops the map to the stations and symbols.
            if typ in (PENCIL, "arrow") or not has_walls: opts.append("-clip off")
            if line.get("outline"): opts.append(f"-outline {line['outline']}")
            out += ["  " + c for c in comment((line.get("meta") or {}).get("note", ""))]
            out.append("  line " + " ".join(opts))
            out += [f"    {fr.xy(p)}" for p in line["points"]]
            # On a closed line Therion takes the last point as the first one again, and moves it there.
            if line.get("closed") and line["points"][0] != line["points"][-1]: out.append(f"    {fr.xy(line['points'][0])}")
            # Therion stops on a slope with no length. It can be set on any point.
            if typ == "slope": out.append(f"    l-size {num(slope_size)}")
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
            typ = "clay" if pt["type"] == "mud" else pt["type"]  # one symbol for both
            if typ.startswith("cm:"):
                not_exported[f"{typ} point"] += 1
                continue
            opts = [typ]
            if pt.get("subtype"): opts.append(f"-subtype {pt['subtype']}")
            if "orientation_deg" in pt: opts.append(f"-orientation {num(float(pt['orientation_deg']))}")
            if pt.get("size") in SIZES: opts.append(f"-scale {SIZES[pt['size']]}")
            if typ in VALUE_POINTS:
                value = therion_value(typ, pt.get("text", ""))
                if value is None:
                    warnings.append(f"{pt['id']}: Therion can't read the {typ} {pt.get('text', '')!r}, point left out")
                    continue
                opts.append(f"-value {value}")
            elif "text" in pt:
                if typ in TEXT_POINTS: opts.append(f"-text {quote(pt['text'])}")
                else: warnings.append(f"{pt['id']}: a Therion {typ} has no text, {pt['text']!r} left out")
            out.append(f"  point {fr.xy(pt['at'])} " + " ".join(opts))

        for cut in scrap.get("cuts", []):
            # Therion draws the view arrows to the left of the line direction.
            a, b = (cut["from"], cut["to"]) if cut.get("look", "left") == "left" else (cut["to"], cut["from"])
            out += ["  line section -direction both", f"    {fr.xy(a)}", f"    {fr.xy(b)}", "  endline"]
            xs = scraps.get(cut["section"])
            if xs is None:
                warnings.append(f"{cut['id']}: section {cut['section']} not found")
                continue
            if "bbox" not in xs:
                warnings.append(f"{cut['id']}: section {cut['section']} is empty")
                continue
            out.append(f"  point {fr.xy(section_spot(cut, scrap, xs))} section -scrap {key(xs['id'])}")
        out += ["endscrap", ""]
    warnings += [f"{n} {what}(s) not exported yet" + (f" ({prefix.rstrip('_')})" if prefix else "") for what, n in not_exported.items()]
    return "\n".join(out)


def th_date(d):
    return d.replace("-", ".")


def export_maps(maps, scrap_projections):
    """The survey's maps as Therion maps, with a break between levels. scrap_projections: scrap ref -> projection."""
    out = []
    for m in maps:
        for ref in (ref for level in m["levels"] for ref in level):
            if ref not in scrap_projections:
                raise SystemExit(f"map {m['id']}: scrap {ref} not found")
            if scrap_projections[ref] != m["projection"]:
                raise SystemExit(f"map {m['id']}: scrap {ref} is {scrap_projections[ref]}, not {m['projection']}")
        out.append(f"  map {keyword(m['id'])} -projection {m['projection']}" + (f" -title {quote(m['title'])}" if m.get("title") else ""))
        for i, level in enumerate(m["levels"]):  # from the top down
            if i: out.append("    break")
            out += [f"    {keyword(ref.replace('/', '_'))}" for ref in level]
        out.append("  endmap")
    return out


def export_th(doc, survey_id, th2_names, warnings, map_lines=()):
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
            out.append(f"    team {quote(person_name(person['name']))}" + "".join(" " + r for r in roles))
        declination = (survey.get("declination") or {}).get("value")
        if declination is None:
            out.append("    declination 0 degrees  # sketch north is magnetic north")
        else:
            out.append(f"    declination {num(declination)} degrees")
        out.append(f"    units length {'feet' if units.get('length') == 'ft' else 'meters'}")
        angles = [units.get(k, units.get("angle")) for k in ("azimuth", "inclination")]  # a survey file has one each
        for names, unit in ([("compass clino", angles[0])] if angles[0] == angles[1] else zip(("compass", "clino"), angles)):
            out.append(f"    units {names} {'grads' if unit == 'grad' else 'degrees'}")
        out += [f"    station {st['name']} {quote(st['comment'])}" for st in survey.get("stations", []) if st.get("comment")]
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
            on = (["splay"] if splay else []) + [f for f in ("duplicate", "surface", "approximate") if f in flags]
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
    out += [f"  input {name}" for name in th2_names] + [*map_lines, "endsurvey", ""]
    return "\n".join(out)


def export_thconfig(th_name, base, scale, projections, pencil=False, show_centreline=False, combined=False, maps=(), location=None):
    exports = [f"export map -projection {p} -layout cavemap -o {base}{suffix}.pdf"
               for p, suffix in MAPS.items() if p in projections]
    bare = []
    if combined:
        bare = ["layout cavemap-bare", "  copy cavemap", "  map-header 0 0 off", "endlayout", ""]
        exports.append(f"export map -projection extended -layout cavemap-bare -o {base}{BARE}.pdf")
    return "\n".join([
        "# Made by tools/therion/export_therion.py. Do not edit: change the script's options instead.",
        "encoding utf-8",
        f"source {th_name}",
        "",
        "layout cavemap",
        f"  scale 1 {scale}",
        "  color map-fg [85]  # grey passage fill",
        f"  map-header 100 -{HEADER_GAP} ne  # title block at the lower right, below the map",
        *([f"  map-comment {quote(location)}"] if location else []),
        # Therion's default draws ceiling-step ticks on the left. UIS has them on the right, as TopoDroid and our editor do.
        "  symbol-set UIS",
        *(["  symbol-hide line survey  # no survey legs"] if not show_centreline else []),
        *DOT_CODE,
        *MUD_CODE,
        *FLOWSTONE_CODE,
        *(PENCIL_CODE if pencil else []),
        "endlayout",
        "",
        *bare,
        *[f"select {m}" for m in maps],
        *exports,
        "",
    ])


def load(path):
    """A scraps file, and its name without the extensions."""
    with open(path, encoding="utf-8") as f:
        return json.load(f), os.path.basename(path).removesuffix(".json").removesuffix(".scraps")


def load_survey(path):
    """A survey file as a scraps file without scraps, and its name without the extensions."""
    with open(path, encoding="utf-8") as f:
        surveys = json.load(f)["surveys"]
    if len(surveys) != 1 or surveys[0].get("surveys"):
        raise SystemExit(f"{path}: only files with one survey can be exported yet")
    s = surveys[0]
    return {"survey_info": s, "survey": s, "scraps": []}, os.path.basename(path).removesuffix(".json").removesuffix(".survey")


def survey_of(doc):
    """The survey a scraps file belongs to: its survey_ref, or the survey info written on its page."""
    return doc.get("survey_ref") or (doc.get("survey_info") or {}).get("id")


def scraps_beside(path, survey_id):
    """The scraps files beside the survey file, or in scraps/ there (a survey archive), that belong to the survey."""
    folder = glob.escape(os.path.dirname(os.path.abspath(path)))
    names = sorted(n for sub in ("", "scraps") for n in glob.glob(os.path.join(folder, sub, "*.scraps.json")))
    return [n for n in names if survey_of(load(n)[0]) == survey_id]


def map_names(base, projections):
    return [base + suffix for p, suffix in MAPS.items() if p in projections]


def export(scraps_path, out_dir, scale=200, others=(), show_centreline=False, combined=False):
    """Write the Therion project. Returns the names of the maps it makes, and the warnings."""
    is_survey = scraps_path.endswith(".survey.json")
    doc, base = (load_survey if is_survey else load)(scraps_path)
    info = doc.get("survey_info") or {}
    survey_id = info.get("id")
    if not survey_id:
        raise SystemExit("survey_info.id is missing: give the survey its Therion name (see docs/DATA_FORMAT.md)")
    os.makedirs(out_dir, exist_ok=True)
    warnings = []
    if is_survey:
        others = others or scraps_beside(scraps_path, survey_id)
        if not others:
            raise SystemExit(f"{scraps_path}: no scraps file beside it has survey_ref {survey_id!r}")
        warnings += [f"the {key} of the survey are not exported yet" for key in ("fixed", "lrud", "equates", "joins") if doc["survey"].get(key)]
    files = {} if is_survey else {f"{base}.th2": export_th2(doc, warnings)}
    projections = {s["projection"] for s in doc["scraps"]}
    scrap_projections = {}
    for path in others:
        other, name = load(path)
        if survey_of(other) != survey_id:
            raise SystemExit(f"{path}: survey_ref is {survey_of(other)!r}, not {survey_id!r}")
        if f"{name}.th2" in files:
            raise SystemExit(f"{path}: a page named {name} is already in the map")
        files[f"{name}.th2"] = export_th2(other, warnings, prefix=f"{name}_")
        projections |= {s["projection"] for s in other["scraps"]}
        scrap_projections.update({f"{name}/{s['id']}": s["projection"] for s in other["scraps"]})
    if "elevation" in projections:
        warnings.append("projected profiles (elevation) are written to the .th2 but get no map yet")
    if combined and not projections.issuperset(MAPS):
        raise SystemExit("--combined needs both a plan and an extended profile")
    maps = (doc.get("survey") or {}).get("maps", [])
    files[f"{base}.th"] = export_th(doc, survey_id, list(files), warnings, export_maps(maps, scrap_projections))
    files["thconfig"] = export_thconfig(f"{base}.th", base, scale, projections,
                                         pencil=any(f"line {PENCIL} " in text for text in files.values()),
                                         show_centreline=show_centreline, combined=combined,
                                         maps=[f"{keyword(m['id'])}@{survey_id}" for m in maps],
                                         location=info.get("location"))
    for name, text in files.items():
        with open(os.path.join(out_dir, name), "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    return map_names(base, projections), warnings


def export_archive(path, out_dir=None, scale=200, others=(), **options):
    """export() for a survey archive, a folder or a zip. Also returns the output folder."""
    try:
        with open_archive(path) as folder:
            kind, survey_file = main_file(folder)
            if kind == "cave":
                raise SystemExit(f"{path}: caves cannot be exported yet, only the surveys in it")
            if not out_dir and os.path.isdir(path):
                out_dir = os.path.join(folder, "output", "therion")
            elif not out_dir:
                out_dir = os.path.join(os.path.dirname(os.path.abspath(path)), f"{folder.name}-therion")
            return (out_dir, *export(str(survey_file), out_dir, scale, others, **options))
    except ArchiveError as e:
        raise SystemExit(str(e))


def run_therion(out_dir):
    if not shutil.which("therion"):
        raise SystemExit("therion is not installed (sudo apt install therion)")
    r = subprocess.run(["therion", "thconfig"], cwd=out_dir, capture_output=True, text=True)
    with open(os.path.join(out_dir, "therion.log"), encoding="utf-8", errors="replace") as f:
        log = f.read()
    problems = sorted(set(re.findall(r"(?im)^.*(?:\bwarning\b|\berror --).*$", log)))
    if r.returncode != 0:
        raise SystemExit("therion failed:\n" + (r.stderr or r.stdout)[-2000:])
    return problems


def combine_maps(out_dir, base):
    """Put the profile (without its title block) above the plan on one sheet, and remove the bare profile."""
    if not shutil.which("pdftex"):
        raise SystemExit("pdftex is not installed (it comes with therion: sudo apt install therion)")
    name, bare = f"{base}-combined", os.path.join(out_dir, f"{base}{BARE}.pdf")
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(bare, os.path.join(tmp, "profile.pdf"))
        shutil.copy(os.path.join(out_dir, f"{base}.pdf"), os.path.join(tmp, "plan.pdf"))
        with open(os.path.join(tmp, "sheet.tex"), "w", encoding="utf-8") as f:
            f.write(COMBINED_TEX)
        r = subprocess.run(["pdftex", "-interaction=nonstopmode", "-halt-on-error", "sheet.tex"], cwd=tmp, capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit("pdftex failed:\n" + r.stdout[-2000:])
        shutil.copy(os.path.join(tmp, "sheet.pdf"), os.path.join(out_dir, f"{name}.pdf"))
    os.remove(bare)
    return name


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("scraps", help="survey archive (folder or zip), survey file (*.survey.json) or scraps file")
    ap.add_argument("-o", "--out", help="output folder (default: therion/ next to the file; for an archive, output/therion/ in the folder or <id>-therion/ beside the zip)")
    ap.add_argument("--with", dest="others", metavar="SCRAPS", nargs="+", default=[],
                    help="scraps files of other pages of this survey (their survey_ref names it)")
    ap.add_argument("--scale", type=int, default=200, help="map scale 1:N (default 200)")
    ap.add_argument("--show-centreline", action="store_true", help="draw the survey legs on the maps")
    ap.add_argument("--combined", action="store_true", help="with --run, also make one sheet with the extended profile and the plan")
    ap.add_argument("--run", action="store_true", help="run therion to make the PDF")
    ap.add_argument("--png", action="store_true", help="with --run, also make a PNG preview (pdftoppm)")
    a = ap.parse_args()
    if a.combined and not a.run:
        ap.error("--combined needs --run")
    options = {"show_centreline": a.show_centreline, "combined": a.combined}
    if is_archive(a.scraps):
        out, maps, warnings = export_archive(a.scraps, a.out, a.scale, a.others, **options)
    else:
        out = a.out or os.path.join(os.path.dirname(os.path.abspath(a.scraps)), "therion")
        maps, warnings = export(a.scraps, out, a.scale, a.others, **options)
    print(f"{out}: Therion files for {', '.join(maps)}")
    for w in warnings:
        print("export warning:", w)
    if a.run:
        problems = run_therion(out)
        if a.combined:
            maps.append(combine_maps(out, maps[0]))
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
