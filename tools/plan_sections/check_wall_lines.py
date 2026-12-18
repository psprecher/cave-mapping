"""List the places where a detected wall line strays from the pencil.

Usage: python check_wall_lines.py <scan.jpg> <plan-sections.json> [max_px]

Every `wall` and `column` line in the JSON is walked pixel by pixel, and
points farther than `max_px` (default 3) from any pencil pixel are grouped
into spots. Each spot is printed with its section, line id, size, centre and
worst distance. A spot is usually a wall gap closed across a small bump, or
symbols (hatching, ledge ticks) packed against a wall so the line runs
through the middle of both. Fix it in the spec with an open line or an
exclude polygon, then run the annotate script again.
"""
import json
import sys
import cv2
import numpy as np
from annotate_plan_sections import pencil_mask, WEAK_TH


def main(scan, results, max_px=3):
    max_px = float(max_px)
    weak, _ = pencil_mask(cv2.imread(scan, cv2.IMREAD_GRAYSCALE), WEAK_TH)
    dist = cv2.distanceTransform((weak == 0).astype(np.uint8), cv2.DIST_L2, 3)
    for s in json.load(open(results))["sections"]:
        for w in s.get("walls", []):
            if w["type"] not in ("wall", "column"):
                continue
            p = np.array(w["pts"] + ([w["pts"][0]] if w["closed"] else []), float)
            q = np.vstack([a + (b - a) * t / n for a, b in zip(p[:-1], p[1:])
                           for n in [int(abs(b - a).max()) + 1] for t in range(n)]).astype(int)
            far = q[dist[q[:, 1], q[:, 0]] > max_px]
            spots = []
            for pt in far:
                if spots and np.hypot(*(pt - spots[-1][-1])) < 15:
                    spots[-1].append(pt)
                else:
                    spots.append([pt])
            for sp in spots:
                if len(sp) >= 4:
                    sp = np.array(sp)
                    worst = dist[sp[:, 1], sp[:, 0]].max()
                    print(f"section {s['id']} {w['id']}: {len(sp)} px around {sp.mean(0).astype(int).tolist()}, "
                          f"up to {worst:.1f} px from the pencil")


if __name__ == "__main__":
    main(*sys.argv[1:])
