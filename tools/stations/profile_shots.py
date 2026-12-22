"""Tell plan from profile drawings with the survey shots, and mark each shot left, right or vertical.

Usage:
  python tools/stations/profile_shots.py <scraps.json> [--survey other.scraps.json] [--write survey.json]

The scraps file has the stations found on each drawing and the page scale. The shots come from its own
`survey` block, or from --survey when they are written on another page.

1. Check the view. For each plan or profile scrap the stations are compared with three line plots of the
   same shots, at the page scale:
   - plan: seen from above, turned to fit best;
   - extended: unrolled, each shot going left or right (as drawn) by its horizontal length, up at up_deg;
   - projected: seen from the side in one direction, the one that fits best, up at up_deg.
   The numbers are how far the stations are off, in metres (root mean square). The lowest is the view it is
   drawn in. A straight passage can fit two of them, so the result is "unclear" when the runner-up is
   within CLEAR times the best, or when there are fewer than MIN_STATIONS stations.
2. Mark the shots. In each extended profile, a shot between two stations found there is left, right or
   vertical by where its to-station is drawn from its from-station. --write puts that in the `extend` of
   each shot in a survey.json (the shots page's one, read by tools/cavemap/build_scraps.py). Shots that no
   profile shows keep what they have.

Exits with status 1 if a scrap's shots fit another view than the one it is annotated as, or a shot is
drawn different ways in two profiles; nothing is written then.
"""
import argparse, json, math, os, sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "cavemap"))
from project_stations import extended_plot, line_plot, load_survey, shot_directions, shot_parts, to_page_vec, usable, walk

CLEAR = 1.5
MIN_STATIONS = 4
VIEW_NAMES = {"elevation": "projected"}


def misfit(plot, found, ppm, up_deg=0.0, turn=False):
    """RMS distance in metres between the plot, laid on the page, and the stations found. The plot is
    shifted to fit best, and also turned if `turn`."""
    names = [n for n in found if n in plot]
    src = np.array([complex(*to_page_vec(*plot[n], ppm, up_deg)) for n in names])
    dst = np.array([complex(*found[n]) for n in names])
    a, b = src - src.mean(), dst - dst.mean()
    if turn:
        z = np.conj(a) @ b
        a = a * (z / abs(z) if abs(z) > 0 else 1)
    return float(np.sqrt(np.mean(np.abs(a - b) ** 2))) / ppm


def side_plot(survey, view_deg):
    """Projected profile: station -> (right, up) in metres, right being the bearing view_deg."""
    def step(s):
        h, z, az = shot_parts(survey, s)
        return h * math.cos(az - math.radians(view_deg)), z
    return walk(survey, step)


def views(survey, found, ppm, up_deg=0.0):
    """RMS misfit in metres of each view, best first."""
    ways = shot_directions(survey, found, ppm, up_deg)
    out = {
        "plan": misfit(line_plot(survey), found, ppm, turn=True),
        "extended": misfit(extended_plot(survey, ways), found, ppm, up_deg),
        "projected": min(misfit(side_plot(survey, d), found, ppm, up_deg) for d in range(0, 360, 2)),
    }
    return dict(sorted(out.items(), key=lambda kv: kv[1]))


def verdict(fits, n):
    """The view the stations show, or None when they don't settle it."""
    (best, a), (_, b) = list(fits.items())[:2]
    return best if n >= MIN_STATIONS and b > CLEAR * a else None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("scraps")
    ap.add_argument("--survey", help="scraps file with the shots, when they are written on another page")
    ap.add_argument("--write", help="survey.json to mark the shots' `extend` in")
    args = ap.parse_args()
    doc = json.load(open(args.scraps))
    survey = load_survey(doc, args.survey)
    cal = (doc.get("page", {}).get("calibration") or [{}])[0]
    ppm = cal.get("px_per_m") or sys.exit("The page has no scale (page.calibration px_per_m).")
    in_survey = {n for s in survey["shots"] if usable(s) for n in (s["from"], s["to"])}

    bad, ways = False, {}
    for scrap in doc["scraps"]:
        if scrap["projection"] == "cross-section":
            continue
        found = {s["name"]: s["at"] for s in scrap.get("stations", [])
                 if s["name"] in in_survey and s.get("meta", {}).get("confidence", 1) >= 0.5}
        drawn_as = VIEW_NAMES.get(scrap["projection"], scrap["projection"])
        if len(found) < 2:
            print(f"{scrap['id']}: fewer than two stations of this survey, can't check the view")
            continue
        up = scrap.get("up_deg", 0)
        fits = views(survey, found, ppm, up)
        seen = verdict(fits, len(found))
        print(f"{scrap['id']}: {len(found)} stations, off by " + ", ".join(f"{k} {v:.2f} m" for k, v in fits.items())
              + f" -> {seen or 'unclear'} (annotated as {drawn_as})")
        if seen and seen != drawn_as:
            print("  does not match: check the view" + (", and leave a projected profile for manual review" if seen == "projected" else ""))
            bad = True
        if drawn_as != "extended":
            continue
        for sid, way in shot_directions(survey, found, ppm, up).items():
            if ways.setdefault(sid, (way, scrap["id"]))[0] != way:
                print(f"  {sid} is {way} here but {ways[sid][0]} in {ways[sid][1]}")
                bad = True

    if ways:
        print("\nshots, as drawn in the profiles:")
        for s in survey["shots"]:
            way = ways.get(s["id"], (None, None))[0]
            print(f"  {s['id']:8s} {s['from']} to {s.get('to', '-')}: {way or 'not drawn'}")
    if bad:
        sys.exit(1)
    if args.write:
        from build_scraps import dump
        target = json.load(open(args.write))
        n = 0
        for i, s in enumerate(target["survey"]["shots"]):
            if s["id"] not in ways:
                continue
            s.pop("extend", None)
            out = {}
            for k, v in s.items():  # keep `extend` with the readings
                if k in ("flags", "comment", "source", "meta") and "extend" not in out:
                    out["extend"] = ways[s["id"]][0]
                out[k] = v
            out.setdefault("extend", ways[s["id"]][0])
            target["survey"]["shots"][i] = out
            n += 1
        with open(args.write, "w", encoding="utf-8") as f:
            f.write(dump(target))
        print(f"{args.write}: {n} shots marked")


if __name__ == "__main__":
    main()
