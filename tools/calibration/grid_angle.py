"""Find the angle of the notebook grid around a point on a scanned page.

Usage: python tools/calibration/grid_angle.py <scan> <x> <y> [radius]

Prints the grid's rotation in degrees, clockwise on the page: the bearing of the grid's "up" lines.
North arrows and scale bars are almost always drawn along the grid of the page they are on, so their
direction is snapped to this angle (or to it plus a multiple of 90 degrees). Each page of a spread can
sit at its own angle, so measure near the mark, not over the whole spread.

The method matches editor/src/grid.ts: for each trial angle, the dark pixels in the window are projected
across both line families, and the angle whose projections are sharpest wins.
"""
import sys

import numpy as np
from PIL import Image

MAX_DEG = 6.0
STEP_DEG = 0.1


def grid_angle(gray, min_ratio=1.15):
    """Grid rotation in degrees (clockwise) for a grayscale window, or None if it shows no clear grid."""
    g = np.asarray(gray, dtype=np.float32)
    # Grid lines are fainter than pencil but darker than the paper around them.
    dark = g < np.median(g) - 18
    ys, xs = np.nonzero(dark)
    if len(xs) < 50:
        return None
    xs = xs - xs.mean()
    ys = ys - ys.mean()
    scores = []
    angles = np.arange(-MAX_DEG, MAX_DEG + 1e-9, STEP_DEG)
    for deg in angles:
        t = np.radians(deg)
        u = xs * np.cos(t) + ys * np.sin(t)    # across the "vertical" lines
        v = -xs * np.sin(t) + ys * np.cos(t)   # across the "horizontal" lines
        s = 0.0
        for p in (u, v):
            h = np.bincount(np.round(p - p.min()).astype(int))
            s += float((h.astype(np.float64) ** 2).sum())
        scores.append(s)
    scores = np.array(scores)
    best = int(scores.argmax())
    if scores[best] < min_ratio * np.median(scores):
        return None
    return round(float(angles[best]), 1) + 0.0  # no -0.0


def grid_angle_at(path, x, y, radius=200):
    im = Image.open(path).convert("L")
    box = (max(0, x - radius), max(0, y - radius), min(im.width, x + radius), min(im.height, y + radius))
    return grid_angle(im.crop(box))


if __name__ == "__main__":
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    path, x, y = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    r = int(sys.argv[4]) if len(sys.argv) > 4 else 200
    a = grid_angle_at(path, x, y, r)
    print("no clear grid here" if a is None else f"{a}")
