"""Tests for profile_shots.py. Run: python -m unittest discover tools/stations"""
import json, os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import profile_shots as ps
from project_stations import extended_plot, line_plot, shot_directions, to_page_vec

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SURVEY = {"units": {"length": "m", "angle": "deg"}, "shots": [
    {"id": "s1", "from": "A1", "to": "A2", "length": 5, "inclination": -90},
    {"id": "s2", "from": "A1", "to": "A3", "length": 6, "azimuth": 20, "inclination": 30},
    {"id": "s3", "from": "A3", "to": "A4", "length": 4, "azimuth": 140, "inclination": 10},
    {"id": "s4", "from": "A4", "to": "A5", "length": 7, "azimuth": 250, "inclination": -20},
    {"id": "s5", "from": "A5", "length": 3, "azimuth": 0, "inclination": 0, "flags": ["splay"]},
]}
WAYS = {"s1": "vertical", "s2": "right", "s3": "left", "s4": "left"}


def draw(plot, up_deg):
    """The plot as stations on a page, at 40 px/m."""
    return {n: [500 + v[0], 500 + v[1]] for n, v in ((n, to_page_vec(*p, 40, up_deg)) for n, p in plot.items())}


class ProfileShotsTest(unittest.TestCase):
    def test_directions_with_up_turned(self):
        for up in (0, 90, 200):
            found = draw(extended_plot(SURVEY, WAYS), up)
            self.assertEqual(shot_directions(SURVEY, found, 40, up), WAYS)

    def test_tells_the_views_apart(self):
        plots = {"extended": extended_plot(SURVEY, WAYS), "plan": line_plot(SURVEY), "projected": ps.side_plot(SURVEY, 64)}
        for view, plot in plots.items():
            fits = ps.views(SURVEY, draw(plot, 0), 40, 0)
            self.assertEqual(ps.verdict(fits, 5), view)
            self.assertLess(fits[view], 0.01)

    def test_few_stations_settle_nothing(self):
        self.assertIsNone(ps.verdict({"plan": 0.0, "extended": 2.0, "projected": 3.0}, 3))

    def test_book37(self):
        def load(page):
            with open(os.path.join(REPO, "samples", "surveys", "CI124_knee_print", "scraps", f"{page}.scraps.json")) as f:
                return json.load(f)
        survey = load("book37-page10")["survey"]
        for page, view, count in (("book37-page10", "plan", 3), ("book37-page11", "extended", 2)):
            doc = load(page)
            seen = []
            for scrap in doc["scraps"]:
                if scrap["projection"] != "cross-section":
                    found = {s["name"]: s["at"] for s in scrap["stations"]}
                    seen.append(ps.verdict(ps.views(survey, found, 37.6, 0), len(found)))
            self.assertEqual([v for v in seen if v], [view] * count)


if __name__ == "__main__":
    unittest.main()
