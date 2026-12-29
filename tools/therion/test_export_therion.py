"""Tests for export_therion.py. Run: python -m unittest discover tools/therion

The last test runs Therion on the Book 37 sample when `therion` is installed, and is skipped otherwise.
"""
import json, os, re, shutil, subprocess, sys, tempfile, unittest, zlib

sys.path.insert(0, os.path.dirname(__file__))
import export_therion as ex
import archive

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BOOK37_PROFILE = os.path.join(REPO, "samples", "surveys", "CI124_knee_print", "scraps", "book37-page11.scraps.json")
BOOK37 = os.path.join(REPO, "samples", "surveys", "CI124_knee_print", "scraps", "book37-page10.scraps.json")

DOC = {
    "format": "cavemap-scraps", "version": "0.1",
    "page": {"id": "p", "images": [{"id": "scan", "path": "p.jpg", "width": 1000, "height": 800}],
             "calibration": [{"image": "scan", "px_per_m": 40}]},
    "survey_info": {"id": "AB_test", "title": 'Cave: "Big" Room', "date": "1995-05",
                    "team": [{"name": "A. Person", "roles": ["sketch", "book"]}]},
    "survey": {"units": {"length": "m", "angle": "deg"}, "shots": [
        {"id": "s1", "from": "AB1", "to": "AB2", "length": 5, "azimuth": 90, "inclination": 0, "extend": "right"},
        {"id": "s2", "from": "AB2", "to": "AB3", "length": 2.5, "inclination": -90, "extend": "vertical"},
        {"id": "s3", "from": "AB2", "length": 3, "azimuth": 10, "inclination": 0, "flags": ["splay", "approximate"]},
        {"id": "s4", "from": "AB3", "to": "AB4", "length": 1},
    ]},
    "scraps": [
        {"id": "plan-1", "projection": "plan", "frame": {"kind": "image", "image": "scan"}, "bbox": [0, 0, 500, 500],
         "stations": [{"id": "st1", "name": "AB1", "at": [100, 100]}, {"id": "st2", "name": "AB2", "at": [300, 100]}],
         "lines": [
             {"id": "w1", "type": "wall", "points": [[100, 50], [300, 50]]},
             {"id": "w2", "type": "wall", "points": [[300, 50], [303, 52]]},
             {"id": "w3", "type": "wall", "subtype": "invisible", "points": [[303, 52], [304, 53]]},
             {"id": "c1", "type": "wall", "closed": True, "outline": "in", "points": [[200, 90], [210, 90], [205, 99]]},
             {"id": "p1", "type": "cm:pencil", "points": [[0, 0], [10, 10]]},
         ],
         "points": [{"id": "l1", "type": "label", "at": [10, 20], "text": "Goes\nup"}],
         "cuts": [{"id": "cut-1", "from": [200, 40], "to": [200, 160], "look": "right", "section": "xs-1"}]},
        {"id": "xs-1", "projection": "cross-section", "frame": {"kind": "image", "image": "scan"},
         "bbox": [400, 600, 500, 700], "lines": [{"id": "x1", "type": "wall", "closed": True, "points": [[400, 600], [500, 600], [450, 700]]}]},
    ],
}


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.warnings = []
        self.th2 = ex.export_th2(DOC, self.warnings)
        self.th = ex.export_th(DOC, "AB_test", ["p.th2"], self.warnings)

    def test_greater_than_is_written_out(self):
        self.assertEqual(ex.quote("Goes > 25 m"), '"Goes over 25 m"')
        self.assertEqual(ex.quote("<2 m"), '"under 2 m"')

    def test_y_is_flipped(self):
        self.assertIn("point 100 700 station -name AB1", self.th2)

    def test_wall_options(self):
        self.assertIn("line wall -id c1 -close on -outline in", self.th2)
        self.assertIn("line wall -id w3 -subtype invisible", self.th2)

    def test_closed_line_ends_on_its_first_point(self):
        """Or Therion drops its last corner."""
        th2 = self.th2.splitlines()
        i = next(k for k, ln in enumerate(th2) if "line wall -id c1 -close on" in ln)
        pts = th2[i + 1:th2.index("  endline", i)]
        self.assertEqual(pts[0], pts[-1])
        self.assertEqual(len(pts), len(next(ln for ln in DOC["scraps"][0]["lines"] if ln["id"] == "c1")["points"]) + 1)

    def test_short_wall_piece_left_out(self):
        self.assertIn("# w2 left out", self.th2)
        self.assertNotIn("-id w2", self.th2)

    def test_cut_look_right_is_reversed(self):
        # look right: exported from `to` to `from`, since Therion's arrows point left of the line direction
        self.assertIn("line section -direction both\n    200 640\n    200 760\n  endline", self.th2)
        self.assertIn("point 450 150 section -scrap xs-1", self.th2)

    def test_cross_section_scale(self):
        self.assertIn("scrap xs-1 -projection none -scale [40 1 m]", self.th2)

    def test_label_text_quoted(self):
        self.assertIn('point 10 780 label -text "Goes<br>up"', self.th2)

    def points_doc(self, points):
        doc = json.loads(json.dumps(DOC))
        doc["scraps"][0]["points"] = [{"id": f"q{k}", "at": [100 + k, 100], **p} for k, p in enumerate(points)]
        return doc

    def test_point_values(self):
        warnings = []
        th2 = ex.export_th2(self.points_doc([
            {"type": "height", "text": "+5"}, {"type": "height", "text": "40? ft"}, {"type": "passage-height", "text": "+2 -1"},
            {"type": "altitude", "text": "fix 1300m"}, {"type": "date", "text": "1995-05-29"}, {"type": "continuation", "text": "goes"},
            {"type": "height", "text": "tall"}, {"type": "mud", "text": "wet"},
        ]), warnings)
        for text in ("height -value +5", "height -value [40? ft]", "passage-height -value [+2 -1]", "altitude -value [fix 1300 m]",
                     "date -value 1995.05.29", 'continuation -text "goes"', "clay\n"):
            self.assertIn(text, th2)
        self.assertNotIn("tall", th2)
        self.assertEqual([w.split(":")[0] for w in warnings], ["q6", "q7"])

    @unittest.skipUnless(shutil.which("therion"), "therion is not installed")
    def test_every_point_type_compiles(self):
        with open(os.path.join(REPO, "schema", "cavemap-scraps-0.1.schema.json"), encoding="utf-8") as f:
            types = json.load(f)["$defs"]["point"]["properties"]["type"]["anyOf"][0]["enum"]
        # Not in the editor: these have a tool or a list of their own, or no symbol. borehole is newer than Therion 6.2.
        skip = {"borehole", "dimensions", "extra", "map-connection", "section", "station", "station-name"}
        texts = {"label": "a", "remark": "a", "height": "+5", "passage-height": "+2 -1", "altitude": "12 m", "date": "1995-05-29"}
        subtypes = [("water-flow", "intermittent"), ("water-flow", "paleo"), ("air-draught", "winter"), ("air-draught", "summer")]
        points = [{"type": t, "orientation_deg": 45, "size": "l", **({"text": texts[t]} if t in texts else {})} for t in types if t not in skip]
        points += [{"type": t, "subtype": s} for t, s in subtypes]
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "p.scraps.json")
            with open(src, "w", encoding="utf-8") as f:
                json.dump(self.points_doc(points), f)
            subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(ex.__file__)), "export_therion.py"), src, "--run"],
                           check=True, capture_output=True, text=True)
            self.assertTrue(os.path.exists(os.path.join(tmp, "therion", "p.pdf")))

    def test_editor_lines_compile(self):
        lines = [{"id": f"n{i}", "type": t, "closed": t == "rock-border", "points": [[150, y], [200, y + 9], [260, y]], **({"subtype": s} if s else {})}
                 for i, (t, s, y) in enumerate([("floor-step", None, 55), ("ceiling-step", None, 60), ("slope", None, 65), ("rock-border", None, 70),
                                                ("rock-edge", None, 75), ("flowstone", None, 80), ("cm:pencil", None, 85), ("arrow", None, 90),
                                                ("wall", "presumed", 95), ("wall", "blocks", 100)])]
        doc = self.points_doc([])
        doc["scraps"][0]["lines"] = doc["scraps"][0].get("lines", []) + lines
        th2 = ex.export_th2(doc, [])
        self.assertIn("    l-size 40\n  endline", th2)  # 1 m at 40 px per metre
        self.assertIn("line arrow -id n7 -clip off", th2)
        if not shutil.which("therion"):
            self.skipTest("therion is not installed")
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "p.scraps.json")
            with open(src, "w", encoding="utf-8") as f:
                json.dump(doc, f)
            subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(ex.__file__)), "export_therion.py"), src, "--run"],
                           check=True, capture_output=True, text=True)
            self.assertTrue(os.path.exists(os.path.join(tmp, "therion", "p.pdf")))

    def test_uis_symbols_so_ceiling_step_ticks_are_on_the_right(self):
        self.assertIn("  symbol-set UIS\n", ex.export_thconfig("a.th", "a", 100, ["plan"]))

    def test_slope_length_is_in_metres_when_the_scrap_has_a_scale(self):
        doc = self.points_doc([])
        slope = {"id": "sl", "type": "slope", "points": [[0, 0], [2, 0]]}
        doc["scraps"][0].update(frame={"kind": "local", "unit": "m"}, stations=[], lines=[slope])
        th2 = ex.export_th2(doc, [])
        self.assertIn("-scale [100 1 m]", th2)
        self.assertIn("    l-size 1\n  endline", th2)

    def test_lines_are_not_clipped_without_walls(self):
        doc = self.points_doc([])
        dome = {"id": "d", "type": "ceiling-step", "closed": True, "points": [[0, 0], [9, 0], [9, 9]]}
        for lines, clipped in (([dome], False), ([dome, {"id": "w", "type": "wall", "points": [[0, 0], [99, 0]]}], True)):
            doc["scraps"][0]["lines"] = lines
            self.assertEqual("line ceiling-step -id d -close on\n" in ex.export_th2(doc, []), clipped)
            self.assertEqual("line ceiling-step -id d -close on -clip off\n" in ex.export_th2(doc, []), not clipped)

    def test_editor_areas_compile(self):
        doc = self.points_doc([])
        scrap = doc["scraps"][0]
        scrap["areas"] = []
        for i, t in enumerate(("water", "sand", "clay", "pebbles", "debris", "bedrock")):
            x = 110 + 30 * i
            scrap.setdefault("lines", []).append({"id": f"b{i}", "type": "border", "subtype": "invisible", "closed": True,
                                                  "points": [[x, 60], [x + 25, 60], [x + 25, 90], [x, 90]]})
            scrap["areas"].append({"id": f"a{i}", "type": t, "border": [f"b{i}"]})
        self.assertIn("  area water\n    b0\n  endarea", ex.export_th2(doc, []))
        if not shutil.which("therion"):
            self.skipTest("therion is not installed")
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "p.scraps.json")
            with open(src, "w", encoding="utf-8") as f:
                json.dump(doc, f)
            subprocess.run([sys.executable, ex.__file__, src, "--run"], check=True, capture_output=True, text=True)
            self.assertTrue(os.path.exists(os.path.join(tmp, "therion", "p.pdf")))

    def test_cm_types(self):
        self.assertIn("line u:pencil -id p1 -clip off", self.th2)
        doc = {"scraps": [dict(DOC["scraps"][0], cuts=[], lines=[{"id": i, "type": "cm:odd", "points": [[0, 0], [9, 9]]} for i in "ab"])],
               "page": DOC["page"]}
        warnings = []
        ex.export_th2(doc, warnings)
        self.assertEqual(warnings, ["2 cm:odd line(s) not exported yet"])

    def test_survey(self):
        self.assertIn('survey AB_test -title "Cave: ""Big"" Room"', self.th)
        self.assertIn("date 1995.05", self.th)
        self.assertIn('team "A. Person" pictures notes', self.th)
        self.assertIn("AB1 AB2 5 90 0", self.th)
        self.assertIn("AB2 AB3 2.5 - down", self.th)
        self.assertIn("flags splay approximate\n    AB2 . 3 10 0\n    flags not splay\n    flags not approximate", self.th)
        self.assertIn("# s4 AB3 AB4 left out: no azimuth, inclination", self.th)

    def test_extend(self):
        self.assertIn("extend right\n    AB1 AB2 5 90 0\n    extend vertical\n    AB2 AB3 2.5 - down", self.th)

    def test_other_page(self):
        with tempfile.TemporaryDirectory() as d:
            other = json.loads(json.dumps(DOC))
            other["survey_ref"] = "AB_test"
            other["scraps"] = [dict(other["scraps"][0], id="extended-1", projection="extended", cuts=[])]
            for name, doc in (("p", DOC), ("q", other)):
                with open(os.path.join(d, f"{name}.scraps.json"), "w") as f:
                    json.dump(doc, f)
            args = os.path.join(d, "p.scraps.json"), os.path.join(d, "out"), 200, [os.path.join(d, "q.scraps.json")]
            maps, _ = ex.export(*args)
            self.assertEqual(maps, ["p", "p-extended"])

            def read(name):
                with open(os.path.join(d, "out", name)) as f:
                    return f.read()
            self.assertIn("scrap q_extended-1 -projection extended", read("q.th2"))
            self.assertIn("-id q_w1", read("q.th2"))
            self.assertIn("  input p.th2\n  input q.th2\n", read("p.th"))
            self.assertIn("export map -projection extended -layout cavemap -o p-extended.pdf", read("thconfig"))
            other["survey_ref"] = "elsewhere"
            with open(os.path.join(d, "q.scraps.json"), "w") as f:
                json.dump(other, f)
            with self.assertRaises(SystemExit):
                ex.export(*args)

    def survey_folder(self, d):
        """A survey file with two sketches in metres, and a file of another survey."""
        survey = {"id": "Imp", "title": "Imported", "team": [{"name": "Ann B. Person"}], "declination": {"value": 2.5},
                  "units": {"length": "m", "azimuth": "deg", "inclination": "grad"},
                  "stations": [{"name": "2", "comment": "on a block"}],
                  "shots": [{"id": "s1", "from": "1", "to": "2", "length": 10, "azimuth": 0, "inclination": 0},
                            {"id": "s2", "from": "2", "to": "1", "length": 10, "azimuth": 180, "inclination": 0, "flags": ["duplicate"]}]}
        local = {"kind": "local", "unit": "m"}
        plan = {"id": "plan", "projection": "plan", "frame": local,
                "stations": [{"id": "a1", "name": "1", "at": [0, 0]}, {"id": "a2", "name": "2", "at": [0, 10]}],
                "lines": [{"id": "l1", "type": "wall", "points": [[-1, 0], [-1, 10], [1, 10], [1, 0]]},
                          {"id": "l2", "type": "wall", "points": [[1, 0], [1, 0.1]]},
                          {"id": "l3", "type": "cm:pencil", "points": [[0, 1], [0.5, 1.5]]}],
                "cuts": [{"id": "c1", "from": [-1, 5], "to": [1, 5], "look": "left", "section": "xs", "section_at": [3, 5]},
                         {"id": "c2", "from": [-1, 6], "to": [1, 6], "look": "left", "section": "xs"}]}
        xs = {"id": "xs", "projection": "cross-section", "frame": local, "bbox": [-1, 0, 1, 1],
              "stations": [{"id": "x1", "name": "1", "at": [0, 0]}],
              "lines": [{"id": "x2", "type": "wall", "closed": True, "points": [[-1, 0], [1, 0], [1, 1], [-1, 1]]}]}
        files = {"Imp.survey.json": {"format": "cavemap-survey", "surveys": [survey]},
                 "Imp-a.scraps.json": {"survey_ref": "Imp", "scraps": [plan, xs]},
                 "Imp-b.scraps.json": {"survey_ref": "Imp", "scraps": [dict(plan, cuts=[])]},
                 "Other.scraps.json": {"survey_ref": "Other", "scraps": [plan]}}
        for name, doc in files.items():
            with open(os.path.join(d, name), "w") as f:
                json.dump(doc, f)
        return os.path.join(d, "Imp.survey.json"), os.path.join(d, "out")

    def test_survey_file(self):
        with tempfile.TemporaryDirectory() as d:
            maps, warnings = ex.export(*self.survey_folder(d))
            self.assertEqual((maps, warnings), (["Imp"], []))
            self.assertEqual(sorted(os.listdir(os.path.join(d, "out"))), ["Imp-a.th2", "Imp-b.th2", "Imp.th", "thconfig"])

            def read(name):
                with open(os.path.join(d, "out", name)) as f:
                    return f.read()
            th, th2 = read("Imp.th"), read("Imp-a.th2")
            for text in ('team "Ann B./Person"', "declination 2.5 degrees", "units compass degrees\n    units clino grads",
                         'station 2 "on a block"', "flags duplicate\n    2 1 10 180 0\n    flags not duplicate"):
                self.assertIn(text, th)
            self.assertIn("scrap Imp-a_plan -projection plan -scale [100 1 m]", th2)
            self.assertIn("point 0 1000 station -name 2", th2)
            self.assertEqual(th2.count("station -name"), 2)  # none on the cross section
            self.assertIn("-id Imp-a_l1", th2)
            self.assertIn("# l2 left out", th2)
            self.assertIn("point 300 500 section -scrap Imp-a_xs", th2)
            self.assertIn("point 211.8 600 section -scrap Imp-a_xs", th2)  # past the end of the cut
            self.assertIn("l_u_pencil", read("thconfig"))

    def test_missing_survey_id(self):
        doc = json.loads(json.dumps(DOC))
        del doc["survey_info"]["id"]
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "x.scraps.json")
            with open(path, "w") as f:
                json.dump(doc, f)
            with self.assertRaises(SystemExit):
                ex.export(path, os.path.join(d, "out"))


class ArchiveTest(unittest.TestCase):
    def test_folder_and_zip_give_the_same_files(self):
        with tempfile.TemporaryDirectory() as d:
            folder = archive.create(d, [BOOK37, BOOK37_PROFILE])
            packed = archive.pack(folder)
            results = []
            for path in (folder, packed):
                out, maps, _ = ex.export_archive(str(path))
                self.assertEqual(maps, ["CI124_knee_print", "CI124_knee_print-extended"])
                files = {}
                for n in sorted(os.listdir(out)):
                    with open(os.path.join(out, n), encoding="utf-8") as f:
                        files[n] = f.read()
                results.append(files)
            self.assertEqual(sorted(results[0]), ["CI124_knee_print.th", "book37-page10.th2", "book37-page11.th2", "thconfig"])
            self.assertEqual(results[0], results[1])
            self.assertIn("CI124 CI125 8.1 134 23", results[0]["CI124_knee_print.th"])


@unittest.skipUnless(shutil.which("therion"), "therion is not installed")
class TherionRunTest(unittest.TestCase):
    def test_survey_file_compiles(self):
        with tempfile.TemporaryDirectory() as d:
            survey, out = ExportTest.survey_folder(None, d)
            ex.export(survey, out)
            self.assertEqual(ex.run_therion(out), [])
            self.assertTrue(os.path.getsize(os.path.join(out, "Imp.pdf")) > 5000)

    def test_book37_compiles_cleanly(self):
        with tempfile.TemporaryDirectory() as d:
            maps, _ = ex.export(BOOK37, d, others=[BOOK37_PROFILE])
            self.assertEqual(maps, ["book37-page10", "book37-page10-extended"])
            problems = ex.run_therion(d)
            self.assertEqual(problems, [])
            for name in maps:
                self.assertTrue(os.path.getsize(os.path.join(d, f"{name}.pdf")) > 10000)


class OptionsTest(unittest.TestCase):
    def test_title_block_is_below_the_map(self):
        self.assertIn("  map-header 100 -8 ne", ex.export_thconfig("p.th", "p", 200, {"plan"}))

    def test_maps(self):
        maps = [{"id": "profile", "projection": "extended", "levels": [["p1/upper"], ["p1/lower", "p2/lower"]]}]
        found = {"p1/upper": "extended", "p1/lower": "extended", "p2/lower": "extended"}
        self.assertEqual(ex.export_maps(maps, found), [
            "  map profile -projection extended", "    p1_upper", "    break", "    p1_lower", "    p2_lower", "  endmap"])
        with self.assertRaises(SystemExit):
            ex.export_maps(maps, {**found, "p2/lower": "plan"})
        del found["p2/lower"]
        with self.assertRaises(SystemExit):
            ex.export_maps(maps, found)
        self.assertIn("select profile@S", ex.export_thconfig("p.th", "p", 200, {"extended"}, maps=["profile@S"]))

    def test_location(self):
        self.assertIn('  map-comment "Example County, TX"', ex.export_thconfig("p.th", "p", 200, {"plan"}, location="Example County, TX"))
        self.assertNotIn("map-comment", ex.export_thconfig("p.th", "p", 200, {"plan"}))

    def test_survey_legs_only_on_request(self):
        self.assertIn("  symbol-hide line survey", ex.export_thconfig("p.th", "p", 200, {"plan"}))
        self.assertNotIn("symbol-hide", ex.export_thconfig("p.th", "p", 200, {"plan"}, show_centreline=True))

    @unittest.skipUnless(shutil.which("therion"), "therion is not installed")
    def test_dots_have_a_length(self):
        doc = ExportTest().points_doc([{"type": "sand"}])
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "p.scraps.json")
            with open(src, "w", encoding="utf-8") as f:
                json.dump(doc, f)
            subprocess.run([sys.executable, ex.__file__, src, "--run"], check=True, capture_output=True, text=True)
            with open(os.path.join(tmp, "therion", "p.pdf"), "rb") as f:
                pdf = f.read()
        content = b""
        for m in re.finditer(rb"stream\r?\n(.*?)endstream", pdf, re.S):
            try: content += zlib.decompress(m.group(1))
            except zlib.error: pass
        dots = re.findall(rb"([\d.-]+) ([\d.-]+) m\s+([\d.-]+) ([\d.-]+) l\s+S", content)
        lengths = [round(float(x2) - float(x1), 2) for x1, y1, x2, y2 in dots if y1 == y2]
        self.assertGreaterEqual(lengths.count(0.05), 3)  # a sand point is three dots; other symbols have some too

    @unittest.skipUnless(shutil.which("therion"), "therion is not installed")
    def test_mud_is_drawn_with_brown_dashes(self):
        doc = ExportTest().points_doc([{"type": "mud"}])
        s = doc["scraps"][0]
        x, y = s["points"][0]["at"]
        s.setdefault("lines", []).append({"id": "b1", "type": "border", "subtype": "invisible", "closed": True,
                                          "points": [[x - 40, y - 40], [x + 40, y - 40], [x + 40, y + 40], [x - 40, y + 40]]})
        s["areas"] = [{"id": "a1", "type": "clay", "border": ["b1"]}]
        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "p.scraps.json")
            with open(src, "w", encoding="utf-8") as f:
                json.dump(doc, f)
            subprocess.run([sys.executable, ex.__file__, src, "--run"], check=True, capture_output=True, text=True)
            with open(os.path.join(tmp, "therion", "therion.log"), encoding="utf-8", errors="replace") as f:
                self.assertNotIn("undefined symbol", f.read())
            with open(os.path.join(tmp, "therion", "p.pdf"), "rb") as f:
                pdf = f.read()
        content = b""
        for m in re.finditer(rb"stream\r?\n(.*?)endstream", pdf, re.S):
            try: content += zlib.decompress(m.group(1))
            except zlib.error: pass
        self.assertGreater(len(re.findall(rb"0?\.45\d* 0?\.33\d* 0?\.18\d* RG", content)), 1)  # the point and the area

    @unittest.skipUnless(shutil.which("therion"), "therion is not installed")
    def test_combined_sheet(self):
        archive = os.path.join(os.path.dirname(os.path.abspath(ex.__file__)), "..", "..", "samples", "surveys", "CI124_knee_print")
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run([sys.executable, ex.__file__, archive, "-o", tmp, "--run", "--combined"],
                           check=True, capture_output=True, text=True)
            pdfs = sorted(f for f in os.listdir(tmp) if f.endswith(".pdf"))
            self.assertEqual(pdfs, [f"CI124_knee_print{s}.pdf" for s in ("-combined", "-extended", "")])


if __name__ == "__main__":
    unittest.main()
