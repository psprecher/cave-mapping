"""Tests for the TopoDroid importer, on a small made-up survey: python -m unittest discover tools/topodroid"""
import json, os, struct, subprocess, sys, tempfile, unittest, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [HERE, os.path.join(HERE, "..", "cavemap")]
import import_topodroid as td

try:
    import validate
except ImportError:  # jsonschema is not installed
    validate = None


def text(s):
    b = s.encode()
    return struct.pack(">H", len(b)) + b


def scene(x, y):
    return struct.pack(">2f", 100 + 20 * x, 120 - 20 * y)


def vertices(points):
    """Points in metres; a point given as (c1, c2, end) is a Bezier curve."""
    out = struct.pack(">i", len(points))
    for p in points:
        curve = isinstance(p[0], tuple)
        out += scene(*(p[2] if curve else p)) + bytes([curve])
        if curve: out += scene(*p[0]) + scene(*p[1])
    return out


def line(name, points, closed=0, reverse=0, outline=0, scrap=0, options=""):
    return (b"L" + text(name) + text("") + bytes([closed, reverse])
            + struct.pack(">iii", outline, 1, scrap) + text(options) + vertices(points))


def area(name, points):
    return b"A" + text(name) + text("") + text("a") + struct.pack(">i", 1) + b"\0" + struct.pack(">fii", 0, 1, 0) + vertices(points)


def point(name, x, y, orientation=0.0, size=0, words=""):
    return (b"P" + scene(x, y) + text(name) + text("") + struct.pack(">fiii", orientation, size, 1, 0) + text(words) + text(""))


def label(words, x, y):
    return b"T" + scene(x, y) + struct.pack(">fiii", 0, 0, 1, 0) + text(words) + text("")


def section_mark(name, x, y):
    return b"P" + scene(x, y) + text("section") + text("") + struct.pack(">fiii", 0, 0, 1, 0) + text("") + text(f"-scrap Test-Cave-{name}")


def station(name, x, y):
    return b"X" + scene(x, y) + text(name) + struct.pack(">iii", 1, 0, -1)


def tdr(plot_type, items, stations, version=602004):
    return (b"V" + struct.pack(">i", version) + b"S" + text("x") + struct.pack(">i", plot_type) + text("") * 3
            + b"I" + struct.pack(">4fi", 0, 0, 1, 1, 0) + b"N" + struct.pack(">i", 0) + b"".join(items)
            + b"F" + b"D" + struct.pack(">5f", 0, 0, 0, 0, 0) + text("1") + text("") * 3 + b"".join(stations) + b"E")


def shot(n, start, end, d, b, c, extend=1, flag=0, leg=0, status=0, comment=""):
    return (f'INSERT into shots values( 1, {n}, "{start}", "{end}", {d:.2f}, {b:.2f}, {c:.2f}, 0.00, 1.00, 1.00, 1.00, '
            f'{extend}, {flag}, {leg}, {status}, "{comment}", 0, 0, 0, 0.00, "" );\n')


SHOTS = (shot(1, "1", "2", 10, 359, 0) + shot(2, "", "", 10, 1, 0, 2, leg=1)
         + shot(3, "2", "3", 5, 90, 0, extend=-1, flag=2, comment="a \x1bbig\x1b step; (wet)")
         + shot(4, "1", "", 2, 270, 10, 2) + shot(5, "", "2", 3, 90, 20, 2)
         + shot(6, "3", "9", 4, 0, 0, status=1) + shot(7, "3", "4", 2, 0, -90, extend=0))
AT_PLAN = [station("1", 0, 0), station("2", 0, 10), station("3", 5, 10)]
AT_PROFILE = [station("1", 0, 0), station("2", 10, 0), station("3", 5, 0), station("4", 5, -2)]


class ImportTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def make(self, drawings, shots=SHOTS, declination=1080, extra="", datamode=0, views={}):
        """A zip with the given drawings, {plot name: (type, tdr bytes)}."""
        path = os.path.join(self.dir.name, "Test Cave.zip")
        sql = (f'INSERT into surveys values( 1, "Test-Cave", "2024.03.09", "Ann; Bob", {declination:.4f}, "wet day", "1", 0, {datamode}, 0 );\n')
        for k, (name, (kind, _)) in enumerate(drawings.items()):
            view, azimuth = views.get(name, (("1", ""), 0))
            sql += (f'INSERT into plots values( 1, {k}, "{name}", {kind}, 0, "{view[0]}", "{view[1]}", 0.00, 0.00, 1.00, '
                    f'{azimuth:.2f}, 0.00, "", "", 0, 0, -1.00 );\n')
        with zipfile.ZipFile(path, "w") as z:
            z.writestr("manifest", "6.2.4 602004\n49\nTest-Cave\n2024.03.10\n")
            z.writestr("survey.sql", sql + shots + extra)
            for name, (_, data) in drawings.items():
                if data is not None: z.writestr(f"Test-Cave-{name}.tdr", data)
        return path

    def convert(self, *args, **kw):
        docs, self.report = td.convert(self.make(*args, **kw))
        if validate:
            for name, doc in docs.items():
                p = os.path.join(self.dir.name, name)
                with open(p, "w", encoding="utf-8") as f:
                    f.write(td.dump(doc))
                self.assertEqual(validate.validate(p), [])
        self.survey = docs["Test_Cave.survey.json"]["surveys"][0]
        return docs

    def plan(self, items, stations=AT_PLAN, **kw):
        docs = self.convert({"Mainp": (1, tdr(1, items, stations))}, **kw)
        return docs["Test_Cave-Main.scraps.json"]["scraps"]

    def test_survey(self):
        docs = self.convert({}, extra='INSERT into stations values( 1, 0, "2", "on a block", 0, "2", "", 0 );\n')
        self.assertEqual(docs["Test_Cave.survey.json"]["source"]["exported"], "2024-03-10")
        s = self.survey
        self.assertEqual((s["id"], s["date"], s["notes"]), ("Test_Cave", "2024-03-09", "wet day"))
        self.assertEqual(s["team"], [{"name": "Ann"}, {"name": "Bob"}])
        self.assertIsNone(s["declination"]["value"])
        self.assertEqual(s["stations"], [{"name": "2", "comment": "on a block"}])

    def test_shots(self):
        self.convert({})
        shots = {s["id"]: s for s in self.survey["shots"]}
        self.assertEqual(list(shots), ["s1", "s3", "s4", "s5", "s7"])  # s2 is a reading of s1; s6 is deleted
        # Azimuths either side of north average to north, not south.
        self.assertAlmostEqual(shots["s1"]["azimuth"] % 360, 0)
        self.assertEqual([r["azimuth"] for r in shots["s1"]["readings"]], [359, 1])
        self.assertEqual((shots["s3"]["extend"], shots["s3"]["flags"]), ("left", ["duplicate"]))
        self.assertEqual(shots["s3"]["comment"], 'a "big" step; (wet)')
        self.assertEqual(shots["s4"], {"id": "s4", "from": "1", "length": 2, "azimuth": 270, "inclination": 10, "flags": ["splay"]})
        self.assertEqual((shots["s5"]["from"], shots["s5"]["azimuth"], shots["s5"]["inclination"]), ("2", 270, -20))
        self.assertEqual(shots["s7"]["extend"], "vertical")
        self.assertIn("1 shot(s) deleted or marked as a blunder: left out", self.report)

    def test_deleted_leg_with_its_readings(self):
        self.convert({}, shots=shot(1, "1", "2", 5, 0, 0) + shot(2, "2", "3", 9, 0, 0, status=1)
                     + shot(3, "", "", 9, 0, 0, leg=1, status=1) + shot(4, "", "", 9, 0, 0, leg=1))
        self.assertEqual([(s["id"], "readings" in s) for s in self.survey["shots"]], [("s1", False)])
        self.assertIn("2 shot(s) deleted or marked as a blunder: left out", self.report)

    def test_sketch_pairs(self):
        docs = self.convert({"Mainp": (1, tdr(1, [line("wall", [(0, 1), (2, 1)], outline=1)], AT_PLAN)),
                             "Mains": (2, tdr(2, [line("wall", [(0, 1), (2, 1)], outline=1)], AT_PROFILE)),
                             "Emptyp": (1, None), "xx1": (5, None), "Sidex": (8, None)})
        self.assertEqual(set(docs), {"Test_Cave.survey.json", "Test_Cave-Main.scraps.json"})
        doc = docs["Test_Cave-Main.scraps.json"]
        self.assertEqual(doc["survey_ref"], "Test_Cave")
        self.assertEqual([(s["id"], s["projection"]) for s in doc["scraps"]],
                         [("Main-plan", "plan"), ("Main-extended", "extended")])
        self.assertEqual(doc["scraps"][1]["stations"][3], {"id": "Main-extended-st-4", "name": "4", "at": [5, -2]})
        self.assertFalse([r for r in self.report if "from where the shots" in r])
        self.assertTrue([r for r in self.report if "Emptyp: nothing was drawn" in r])
        self.assertTrue([r for r in self.report if "xx1: nothing was drawn" in r])
        self.assertTrue([r for r in self.report if "Sidex: a projected profile is not imported" in r])

    def test_cross_sections(self):
        """Leg 1-2 runs 10 m north. xx0 looks north at 2, and xx1 looks back south from the same place."""
        wall = [line("wall", [(-1, 0), (0, 2), (1, 0)], outline=1)]
        lines = [line("section", [(-2, 5), (2, 5)], options="-direction both -id xx0"),
                 line("section", [(-2, 6), (2, 6)], options="-direction both -id xx1"),
                 line("section", [(-2, 7), (2, 7)], options="-direction both -id xx7")]
        docs = self.convert({
            "Mainp": (1, tdr(1, [*lines, section_mark("xx0", 4, 5), section_mark("xx7", 9, 9)], AT_PLAN)),
            "xx0": (5, tdr(5, wall + [b"J" + struct.pack(">iffii", 1, 0, 0, 1, 0)], [station("1", 0, 0), station("2", 0, 0)])),
            "xx1": (5, tdr(5, wall, [station("1", 3, 0), station("2", 0, 0)])),
            "xx2": (5, tdr(5, wall, []))}, views={"xx0": (("1", "2"), 0), "xx1": (("1", "2"), 180), "xx2": (("1", "2"), 0)})
        plan, north, south = docs["Test_Cave-Main.scraps.json"]["scraps"]
        self.assertEqual(plan["cuts"], [
            {"id": "cut-xx0", "from": [-2, 5], "to": [2, 5], "look": "left", "section": "xx0", "section_at": [4, 6]},
            {"id": "cut-xx1", "from": [-2, 6], "to": [2, 6], "look": "right", "section": "xx1"}])
        self.assertEqual([ln["type"] for ln in plan["lines"]], ["section"])  # xx7 has no drawing: kept as it was
        self.assertEqual([p["type"] for p in plan["points"]], ["section"])
        self.assertEqual((north["id"], north["projection"], north["bbox"]), ("xx0", "cross-section", [-1, 0, 1, 2]))
        self.assertEqual([st["name"] for st in north["stations"]], ["1", "2"])
        self.assertEqual(len(south["lines"]), 1)
        self.assertEqual([r for r in self.report if "xx" in r], [
            "xx1: station 1 is 3.00 m from where the shots put it", "cross section xx2: no sketch has its section line, left out"])

    def test_lines(self):
        scrap, = self.plan([
            line("wall", [(0, 1), (2, 1), (2, 1)], outline=1), line("wall:presumed", [(0, 0), (1, 0)], outline=1),
            line("wall", [(0, 0), (1, 0), (1, 1), (0, 0)], closed=1, outline=-1), line("user", [(0, 0), (1, 0)]),
            line("pit", [(0, 0), (1, 0)], reverse=1), line("u:Odd one", [(0, 0), (1, 0)], options="-clip off"),
            line("wall", [(0, 0), ((0, 1), (1, 1), (1, 0))], outline=1), line("wall", [(0, 0)], outline=1)])
        a, presumed, column, pencil, pit, odd, curve = scrap["lines"]
        self.assertEqual(a, {"id": "Main-plan-l1", "type": "wall", "points": [[0, 1], [2, 1]]})
        self.assertEqual((presumed["type"], presumed["subtype"]), ("wall", "presumed"))
        self.assertEqual((column["closed"], column["outline"], len(column["points"])), (True, "in", 3))
        self.assertEqual(pencil["type"], "cm:pencil")
        self.assertEqual(pit["points"], [[1, 0], [0, 0]])
        self.assertEqual((odd["type"], odd["x-topodroid-options"]), ("cm:odd-one", "-clip off"))
        self.assertEqual(curve["points"][4], [0.5, 0.75])
        self.assertIn("Main-plan: 1 line(s) with too few points left out", self.report)

    def test_ceiling_lines_keep_their_direction(self):
        a, b = (0, 0), (1, 0)
        for name, reverse, want in (("ceiling-step", 0, [a, b]), ("ceiling-step", 1, [b, a]), ("chimney", 0, [a, b])):
            scrap, = self.plan([line(name, [a, b], reverse=reverse)])
            self.assertEqual([(ln["type"], ln["points"]) for ln in scrap["lines"]], [("ceiling-step", [list(p) for p in want])])

    def test_chimney_kept_on_request(self):
        docs, _ = td.convert(self.make({"Mainp": (1, tdr(1, [line("chimney", [(0, 0), (1, 0)])], AT_PLAN))}), keep_chimney=True)
        self.assertEqual(docs["Test_Cave-Main.scraps.json"]["scraps"][0]["lines"][0]["type"], "chimney")

    def test_mud_becomes_clay(self):
        scrap, = self.plan([point("mud", 1, 2, 0, 0), point("clay", 3, 4, 0, 0)])
        self.assertEqual([p["type"] for p in scrap["points"]], ["clay", "clay"])

    def test_areas_and_points(self):
        scrap, = self.plan([area("water", [(0, 0), (1, 0), (1, 1)]), point("stalactite", 1, 2, 90, 1), label("Root", 3, 4)])
        self.assertEqual(scrap["areas"], [{"id": "Main-plan-a1", "type": "water", "border": ["Main-plan-l1"]}])
        self.assertEqual((scrap["lines"][0]["type"], scrap["lines"][0]["subtype"], scrap["lines"][0]["closed"]),
                         ("border", "invisible", True))
        self.assertEqual(scrap["points"], [
            {"id": "Main-plan-p1", "type": "stalactite", "at": [1, 2], "orientation_deg": 90, "size": "l"},
            {"id": "Main-plan-p2", "type": "label", "at": [3, 4], "text": "Root"}])

    def test_stations_checked_against_shots(self):
        self.plan([], [station("1", 0, 0), station("2", 1, 10), station("77", 1, 1)])
        self.assertIn("Main-plan: station 2 is 1.00 m from where the shots put it", self.report)
        self.assertIn("Main-plan: station 77 is not joined to 1 by the shots", self.report)

    def test_stations_from_shots(self):
        scrap, = self.plan([], [], declination=90)  # declination turns the plan
        self.assertEqual({s["name"]: s["at"] for s in scrap["stations"]}, {"1": [0, 0], "2": [9.998, 0], "3": [9.998, -5], "4": [9.998, -5]})

    def test_split_drawing(self):
        scraps = self.plan([line("wall", [(0, 0), (1, 1)]), line("wall", [(4, 9), (5, 11)], scrap=1)])
        self.assertEqual([[st["name"] for st in s["stations"]] for s in scraps], [["1"], ["3"]])
        self.assertEqual([s["id"] for s in scraps], ["Main-plan-1", "Main-plan-2"])

    def test_refusals(self):
        for args, message in ((({"Mainp": (1, tdr(1, [b"?"], []))},), "unknown record"),
                              (({"Mainp": (1, tdr(1, [], [])[:-30])},), "ends early"),
                              (({"Mainp": (1, tdr(1, [], [], version=300000))},), "version")):
            with self.assertRaisesRegex(td.ImportFailed, message):
                td.convert(self.make(*args))
        with self.assertRaisesRegex(td.ImportFailed, "diving"):
            td.convert(self.make({}, datamode=1))

    def run_tool(self, *args):
        return subprocess.run([sys.executable, td.__file__, *args], capture_output=True, text=True)

    def test_writes_a_survey_archive(self):
        path = self.make({"Mainp": (1, tdr(1, [line("wall", [(0, 1), (2, 1)], outline=1)], AT_PLAN))})
        out = os.path.join(self.dir.name, "out")
        first = self.run_tool(path, "-o", out)
        self.assertEqual(first.returncode, 0, first.stderr)
        folder = os.path.join(out, "Test_Cave")
        found = sorted(os.path.relpath(os.path.join(d, n), folder).replace(os.sep, "/") for d, _, names in os.walk(folder) for n in names)
        self.assertEqual(found, ["Test_Cave.survey.json", "scraps/Test_Cave-Main.scraps.json", "sources/" + os.path.basename(path)])
        if validate:
            import archive
            self.assertEqual(archive.check(folder).problems, [])
        self.assertIn("--force", self.run_tool(path, "-o", out).stderr)
        self.assertEqual(self.run_tool(path, "-o", out, "--force").returncode, 0)
        # Again from the copy in the archive itself.
        self.assertEqual(self.run_tool(os.path.join(folder, "sources", os.path.basename(path)), "-o", out, "--force").returncode, 0)

    def test_leaves_an_import_in_the_old_layout_alone(self):
        path = self.make({})
        folder = os.path.join(self.dir.name, "out", "Test_Cave")
        os.makedirs(folder)
        open(os.path.join(folder, "Test_Cave-Main.scraps.json"), "w").close()
        self.assertIn("archive.py create", self.run_tool(path, "-o", os.path.dirname(folder), "--force").stderr)
        self.assertEqual(os.listdir(folder), ["Test_Cave-Main.scraps.json"])


if __name__ == "__main__":
    unittest.main()
