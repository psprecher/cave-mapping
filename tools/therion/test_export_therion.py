"""Tests for export_therion.py. Run: python -m unittest discover tools/therion

The last test runs Therion on the Book 37 sample when `therion` is installed, and is skipped otherwise.
"""
import json, os, shutil, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(__file__))
import export_therion as ex

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BOOK37 = os.path.join(REPO, "samples", "book37-page10", "book37-page10.scraps.json")

DOC = {
    "format": "cavemap-scraps", "version": "0.1",
    "page": {"id": "p", "images": [{"id": "scan", "path": "p.jpg", "width": 1000, "height": 800}],
             "calibration": [{"image": "scan", "px_per_m": 40}]},
    "survey_info": {"id": "AB_test", "title": 'Cave: "Big" Room', "date": "1995-05",
                    "team": [{"name": "A. Person", "roles": ["sketch", "book"]}]},
    "survey": {"units": {"length": "m", "angle": "deg"}, "shots": [
        {"id": "s1", "from": "AB1", "to": "AB2", "length": 5, "azimuth": 90, "inclination": 0},
        {"id": "s2", "from": "AB2", "to": "AB3", "length": 2.5, "inclination": -90},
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
        self.th = ex.export_th(DOC, "AB_test", "p.th2", self.warnings)

    def test_y_is_flipped(self):
        self.assertIn("point 100 700 station -name AB1", self.th2)

    def test_wall_options(self):
        self.assertIn("line wall -id c1 -close on -outline in", self.th2)
        self.assertIn("line wall -id w3 -subtype invisible", self.th2)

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

    def test_cm_types_warned(self):
        self.assertTrue(any("cm:pencil" in w for w in self.warnings))

    def test_survey(self):
        self.assertIn('survey AB_test -title "Cave: ""Big"" Room"', self.th)
        self.assertIn("date 1995.05", self.th)
        self.assertIn('team "A. Person" pictures notes', self.th)
        self.assertIn("AB1 AB2 5 90 0", self.th)
        self.assertIn("AB2 AB3 2.5 - down", self.th)
        self.assertIn("flags splay approximate\n    AB2 . 3 10 0\n    flags not splay\n    flags not approximate", self.th)
        self.assertIn("# s4 AB3 AB4 left out: no azimuth, inclination", self.th)

    def test_missing_survey_id(self):
        doc = json.loads(json.dumps(DOC))
        del doc["survey_info"]["id"]
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "x.scraps.json")
            with open(path, "w") as f:
                json.dump(doc, f)
            with self.assertRaises(SystemExit):
                ex.export(path, os.path.join(d, "out"))


@unittest.skipUnless(shutil.which("therion"), "therion is not installed")
class TherionRunTest(unittest.TestCase):
    def test_book37_compiles_cleanly(self):
        with tempfile.TemporaryDirectory() as d:
            base, _ = ex.export(BOOK37, d)
            problems = ex.run_therion(d)
            self.assertEqual(problems, [])
            self.assertTrue(os.path.getsize(os.path.join(d, f"{base}.pdf")) > 10000)


if __name__ == "__main__":
    unittest.main()
