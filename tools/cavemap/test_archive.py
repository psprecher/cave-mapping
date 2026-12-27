"""python -m unittest discover tools/cavemap"""
import json
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

import archive
from archive import ArchiveError

SCRAPS = Path(__file__).resolve().parents[2] / "samples" / "surveys" / "CI124_knee_print" / "scraps"
PAGES = [SCRAPS / f"{p}.scraps.json" for p in ("book37-page10", "book37-page11")]


def small_survey(survey_id, scrap_id, shots):
    """A one-scrap survey without a scan: the survey file and the scraps file."""
    names = sorted({n for s in shots for n in s[:2]})
    survey = {"format": "cavemap-survey", "version": "0.1", "surveys": [{
        "id": survey_id, "units": {"length": "m", "azimuth": "deg", "inclination": "deg"},
        "shots": [{"id": f"s{k}", "from": a, "to": b, "length": 5, "azimuth": 90, "inclination": 0} for k, (a, b) in enumerate(shots)]}]}
    scraps = {"format": "cavemap-scraps", "version": "0.1", "survey_ref": survey_id, "scraps": [{
        "id": scrap_id, "projection": "plan", "frame": {"kind": "local", "unit": "m"},
        "stations": [{"id": f"st-{k}", "name": n, "at": [k, 0]} for k, n in enumerate(names)]}]}
    return survey, scraps


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name).resolve()

    def edit(self, path, change):
        doc = archive.load(path)
        change(doc)
        archive.write_json(path, doc)

    def problems(self, path):
        return archive.check(path).problems

    def book37(self):
        return archive.create(self.tmp, PAGES)

    def cave(self):
        """A cave with surveys A and B, which share a station: 2 in A is 1 in B."""
        cave = self.tmp / "Cave"
        for survey_id, shots in (("A", [("1", "2")]), ("B", [("1", "2"), ("2", "3")])):
            for name, doc in zip(("x.survey.json", "p.scraps.json"), small_survey(survey_id, "plan-1", shots)):
                archive.write_json(self.tmp / name, doc)
            archive.create(cave / "surveys", [self.tmp / "x.survey.json", self.tmp / "p.scraps.json"])
        archive.write_json(cave / "Cave.cave.json", {
            "format": "cavemap-cave", "version": "0.1", "id": "Cave", "title": "Cave", "entrance": "1@A",
            "equates": [["2@A", "1@B"]], "joins": [{"scraps": ["p/plan-1@A", "p/plan-1@B"]}],
            "maps": [{"id": "all", "projection": "plan", "levels": [["p/plan-1@A"], ["p/plan-1@B"]]}]})
        return cave

    def test_create_from_pages(self):
        folder = self.book37()
        report = archive.check(folder)
        self.assertEqual((report.problems, report.notes), ([], []))
        survey = archive.load(folder / "CI124_knee_print.survey.json")["surveys"][0]
        page = archive.load(PAGES[0])["survey"]["shots"]
        self.assertEqual([{k: v for k, v in s.items() if k != "source"} for s in page], survey["shots"])
        self.assertEqual(survey["team"][0]["name"], "B. Luke")
        self.assertTrue((folder / "pages" / "book37-page11.jpg").is_file())
        with self.assertRaisesRegex(ArchiveError, "already exists"):
            self.book37()

    def test_zip_round_trip(self):
        folder = self.book37()
        (folder / ".git").mkdir()
        (folder / ".git" / "x").write_text("x")
        packed = archive.pack(folder)
        self.assertEqual(packed.name, "CI124_knee_print.survey.zip")
        self.assertEqual(self.problems(packed), [])
        back = archive.extract(packed, self.tmp / "back")
        shutil.rmtree(folder / ".git")

        def files(root):
            return {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}
        self.assertEqual(files(back), files(folder))
        with self.assertRaisesRegex(ArchiveError, "already exists"):
            archive.extract(packed, self.tmp / "back")

    def test_page_shots_must_be_in_the_survey_file(self):
        folder = self.book37()
        main = folder / "CI124_knee_print.survey.json"
        self.edit(main, lambda d: d["surveys"][0]["shots"][2].update(length=9))
        report = archive.check(folder)
        self.assertEqual(report.problems, [])
        self.assertIn("CI124 to CI125 reads differently", report.notes[0])
        self.edit(main, lambda d: d["surveys"][0]["shots"].pop())
        self.assertTrue(any("CI142 to CI143 is not in the survey file" in p for p in self.problems(folder)))
        with self.assertRaisesRegex(ArchiveError, "not packed"):
            archive.pack(folder)

    def test_images(self):
        folder = self.book37()
        scan = folder / "pages" / "book37-page10.jpg"
        scan.write_bytes(scan.read_bytes() + b"x")
        (folder / "pages" / "book37-page11.jpg").unlink()
        self.assertEqual([p.split(": ", 1)[1] for p in self.problems(folder)], [
            "image ../pages/book37-page10.jpg does not match its sha256, so it was changed or replaced",
            "image ../pages/book37-page11.jpg is missing"])
        self.edit(folder / "scraps" / "book37-page11.scraps.json",
                  lambda d: d["page"]["images"][0].update(path="../../x.jpg"))
        self.assertTrue(any("leaves the archive" in p for p in self.problems(folder)))

    def test_names(self):
        folder = self.book37()
        moved = folder.rename(self.tmp / "other")
        self.assertIn("the folder must be named CI124_knee_print", self.problems(moved)[0])
        (moved / "x.cave.json").write_text("{}")
        self.assertIn("exactly one", self.problems(moved)[0])

    def test_cave(self):
        cave = self.cave()
        self.assertEqual(self.problems(cave), [])
        self.assertEqual(archive.pack(cave).name, "Cave.cave.zip")

        def broken(d):
            d.update(entrance="9@A", equates=[["2@A", "1@C"]])
            d["joins"][0]["scraps"][0] = "q/plan-1@A"
            d["maps"][0]["projection"] = "extended"
        self.edit(cave / "Cave.cave.json", broken)
        text = "\n".join(self.problems(cave))
        for part in ("entrance: unknown station '9@A'", "unknown station '1@C'", "unknown scrap 'q/plan-1@A'", "is plan, not extended"):
            self.assertIn(part, text)

    def test_unconnected_surveys(self):
        cave = self.cave()
        main = cave / "Cave.cave.json"
        self.assertEqual(archive.check(cave).notes, [])
        self.edit(main, lambda d: d.pop("equates"))
        report = archive.check(cave)
        self.assertEqual(report.problems, [])
        self.assertEqual(len(report.notes), 1)
        self.assertIn("A has stations not connected", report.notes[0])
        for survey_id in "AB":
            self.edit(cave / "surveys" / survey_id / f"{survey_id}.survey.json",
                      lambda d: d["surveys"][0].update(fixed=[{"station": "1", "longitude": 1, "latitude": 1}]))
        self.assertEqual(archive.check(cave).notes, [])

    def test_strict_stations(self):
        cave = self.cave()
        main = cave / "Cave.cave.json"
        self.assertEqual(self.problems(cave), [])  # off when absent
        self.edit(main, lambda d: d.update(strict_stations=True))
        self.assertEqual([p.partition("equate: ")[2] for p in self.problems(cave)], ['["1@A", "1@B"]', '["2@A", "2@B"]'])
        self.edit(main, lambda d: d.update(equates=[["1@A", "1@B"], ["2@A", "3@B"], ["3@B", "2@B"]]))
        self.assertEqual(self.problems(cave), [])  # 2 is equated by way of 3@B
        self.edit(main, lambda d: d.update(strict_stations=False, equates=[["2@A", "1@B"]]))
        self.assertEqual(self.problems(cave), [])

    def test_strict_stations_in_nested_surveys(self):
        def survey(survey_id, **more):
            return {"id": survey_id, "shots": [{"from": "1", "to": "2"}], **more}
        nested = survey("A", surveys=[survey("up")])
        self.assertEqual(archive.missing_equates([nested], []), [["1@A", "1@up.A"], ["2@A", "2@up.A"]])
        nested["equates"] = [["1", "1@up"], ["2", "2@up"]]
        self.assertEqual(archive.missing_equates([nested], []), [])

    def test_create_cave(self):
        surveys = self.cave() / "surveys"
        packed = archive.pack(surveys / "B")
        shutil.move(packed, self.tmp / packed.name)
        new = archive.create_cave(self.tmp, "New", [surveys / "A", self.tmp / packed.name], "New Cave")
        self.assertTrue(archive.load(new / "New.cave.json")["strict_stations"])
        self.assertEqual(len(self.problems(new)), 2)
        loose = archive.create_cave(self.tmp, "Loose", [surveys / "A", surveys / "B"], strict=False)
        self.assertEqual(self.problems(loose), [])
        for bad_id, archives in (("New", [surveys / "A"]), ("Twice", [surveys / "A"] * 2), ("bad id", [surveys / "A"])):
            with self.assertRaises(ArchiveError):
                archive.create_cave(self.tmp, bad_id, archives)
        self.assertFalse((self.tmp / "Twice").exists() or (self.tmp / "bad id").exists())

    def test_cave_has_no_scraps_of_its_own(self):
        cave = self.cave()
        shutil.copytree(cave / "surveys" / "A" / "scraps", cave / "scraps")
        self.assertIn("a cave has no scraps of its own", self.problems(cave)[0])

    def test_survey_cannot_name_another(self):
        cave = self.cave()
        self.edit(cave / "surveys" / "A" / "scraps" / "p.scraps.json",
                  lambda d: d["scraps"][0]["stations"][0].update(name="1@B"))
        self.assertIn("is in another survey", self.problems(cave)[0])

    def test_pack_without_locations(self):
        cave = self.cave()
        survey = cave / "surveys" / "A" / "A.survey.json"
        self.edit(survey, lambda d: d["surveys"][0].update(
            location="Near 12.345678", fixed=[{"station": "1", "longitude": 12.345678, "latitude": 1}]))
        for name in ("sources", "output"):
            (survey.parent / name).mkdir()
            (survey.parent / name / "x.txt").write_text("12.345678")
        packed = archive.pack(cave, locations=False)
        self.assertEqual(packed.name, "Cave-no-locations.cave.zip")
        self.assertEqual(self.problems(packed), [])
        with zipfile.ZipFile(packed) as z:
            self.assertIn("Cave/surveys/A/A.survey.json", z.namelist())
            self.assertFalse([n for n in z.namelist() if b"12.345678" in z.read(n)])
        with zipfile.ZipFile(archive.pack(cave)) as z:
            self.assertEqual(len([n for n in z.namelist() if b"12.345678" in z.read(n)]), 3)

    def test_unsafe_zips(self):
        for name, message in (("../x.txt", "unsafe"), ("/x/y.txt", "unsafe"), ("C:/y.txt", "unsafe"), ("a.survey.json", "one folder")):
            path = self.tmp / "bad.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr(name, "x")
            self.assertIn(message, self.problems(path)[0])
        path.write_text("not a zip")
        self.assertIn("not a zip", self.problems(path)[0])


if __name__ == "__main__":
    unittest.main()
