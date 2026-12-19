"""Find ledge symbols (a line with short ticks on its drop side) on a scanned cave sketch and save them as polylines.

Usage: python extract_ledges.py <scan.jpg> <x0> <y0> <x1> <y1> <out.json> [overlay.jpg]

Steps: flatten background + remove the notebook grid -> pencil stroke mask -> skeleton -> short end branches
(and short loose strokes just off a line) are tick candidates -> strip them to get the backbone lines -> keep
ticks standing across their line -> group ticks on the same line, within MAX_GAP of each other and pointing the
same way -> 3+ ticks = a ledge. Each ledge line is then ordered into a polyline whose ticks sit on its LEFT as
seen on the page (the cavemap / Therion floor-step convention).

Output: {"image", "box", "units", "ledges": [{"id", "points": [[x, y], ...], "ticks": n}]} in full-scan pixels.
This is a prototype: it misses some ledges and finds some false ones (see samples/book37-page10/README.md).
"""
import json, sys
import cv2, numpy as np
from scipy.signal import find_peaks
from skimage.morphology import skeletonize
from skan import Skeleton, summarize

def load(path, box):
    x0, y0, x1, y1 = box
    c = cv2.imread(path, 0)[y0:y1, x0:x1].astype(np.float32)
    return np.clip(c / cv2.GaussianBlur(c, (0, 0), 25) * 255, 0, 255).astype(np.uint8)

def grid_mask(n):
    H, W = n.shape
    d = (n < 225).astype(float)
    rows, _ = find_peaks(d.mean(1), height=0.5, distance=30)
    cols, _ = find_peaks(d.mean(0), height=0.3, distance=30)
    br = np.zeros((H, W), bool); bc = np.zeros((H, W), bool)
    for y in rows: br[max(0, y-7):y+8] = True
    for x in cols: bc[:, max(0, x-7):x+8] = True
    dark = (n < 228).astype(np.uint8)
    h = cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (80, 1)))
    v = cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, 80)))
    g = ((h > 0) & br) | ((v > 0) & bc)
    return cv2.dilate(g.astype(np.uint8), np.ones((5, 5), np.uint8))


TICK_MIN, TICK_MAX = 4, 32      # tick length in px (300 dpi)
MIN_TICKS, MAX_GAP = 3, 60      # ticks per ledge, and the median spacing between ticks


def strokes(n):
    g = grid_mask(n)
    s = (((n < 195) & (g == 0)) | (n < 140)).astype(np.uint8)
    s = cv2.morphologyEx(s, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    num, lab, st, _ = cv2.connectedComponentsWithStats(s, 8)
    keep = np.hypot(st[:, 2], st[:, 3]) >= 8; keep[0] = False  # drop sand dots and specks
    return keep[lab]


def branches(sk):
    S = Skeleton(sk); st = summarize(S, separator="_")
    return S, st


def find_ledges(n):
    sk = skeletonize(strokes(n))
    S, st = branches(sk)
    ticks = []  # (base yx, tip yx, path)
    short = (st.branch_distance >= TICK_MIN) & (st.branch_distance <= TICK_MAX)
    for i in st.index[(st.branch_type == 1) & short]:
        c = S.path_coordinates(i).astype(int)
        a, b = c[0], c[-1]
        da = sk[max(0, a[0]-1):a[0]+2, max(0, a[1]-1):a[1]+2].sum() - 1
        base, tip = (b, a) if da <= 1 else (a, b)
        ticks.append((base, tip, c))
    # pencil ticks often stop just short of their line: keep free short strokes for now, place them later
    loose = [S.path_coordinates(i).astype(int) for i in st.index[(st.branch_type == 0) & short]]
    back = sk.copy()
    for c in loose:
        back[c[:, 0], c[:, 1]] = False
    deg = cv2.filter2D(sk.astype(np.uint8), -1, np.ones((3, 3))) - 1
    for _, _, c in ticks:  # strip the tick but keep its junction pixel, so the line stays in one piece
        m = deg[c[:, 0], c[:, 1]] < 3
        back[c[m, 0], c[m, 1]] = False
    back = skeletonize(back)
    bl = cv2.connectedComponentsWithStats(back.astype(np.uint8), 8)
    blab, bsize = bl[1], bl[2][:, 4]
    bp = np.argwhere(back & (bsize[blab] >= 40))  # backbone pixels on lines long enough to be a ledge
    for c in loose:  # base = the end nearer a backbone, if within 7 px
        da, db = (np.hypot(*(bp - e).T).min() for e in (c[0], c[-1]))
        if min(da, db) <= 7 and abs(da - db) >= TICK_MIN * 0.6:
            ticks.append((c[0], c[-1], c) if da < db else (c[-1], c[0], c))
    # attach each tick to its line: nearest backbone pixel, local direction, keep ticks standing across it
    T = []
    for base, tip, c in ticks:
        d = np.hypot(*(bp - base).T)
        if d.min() > 7:
            continue
        q = bp[d.argmin()]
        local = bp[np.hypot(*(bp - q).T) <= 10].astype(float)
        tan = np.linalg.svd(local - local.mean(0))[2][0] if len(local) > 2 else np.array([1.0, 0])
        v = (tip - base).astype(float); v /= np.linalg.norm(v) + 1e-9
        if abs(tan @ v) < 0.6:
            T.append((q, v, blab[q[0], q[1]], c))
    # group ticks that sit on the same line, close together, pointing the same way (the drop side)
    parent = list(range(len(T)))
    def root(i):
        while parent[i] != i: parent[i] = parent[parent[i]]; i = parent[i]
        return i
    for i in range(len(T)):
        for j in range(i):
            if T[i][2] == T[j][2] and np.hypot(*(T[i][0] - T[j][0])) <= MAX_GAP and T[i][1] @ T[j][1] > 0.5:
                parent[root(i)] = root(j)
    groups = {}
    for i in range(len(T)):
        groups.setdefault(root(i), []).append(i)
    ledges = []
    for g in groups.values():
        if len(g) < MIN_TICKS:
            continue
        Q = np.array([T[i][0] for i in g]); lab = T[g[0]][2]
        cand = np.argwhere(blab == lab)
        dq = np.hypot(*(cand[:, None, :] - Q[None]).transpose(2, 0, 1)).min(1)
        line = cand[dq <= 18]  # the stretch of line the ticks hang from
        ledges.append((line, [T[i][3] for i in g]))
    return ledges




def order_line(pix):
    """Order a thin set of (y, x) pixels into one path: the longest shortest-path through the 8-connected pixels."""
    idx = {tuple(p): i for i, p in enumerate(pix)}
    nbr = [[idx[(p[0] + dy, p[1] + dx)] for dy in (-1, 0, 1) for dx in (-1, 0, 1)
            if (dy or dx) and (p[0] + dy, p[1] + dx) in idx] for p in pix]

    def bfs(s):
        prev = {s: None}; q = [s]
        for u in q:
            for v in nbr[u]:
                if v not in prev:
                    prev[v] = u; q.append(v)
        return q[-1], prev

    a, _ = bfs(0)
    b, prev = bfs(a)
    path = [b]
    while prev[path[-1]] is not None:
        path.append(prev[path[-1]])
    return pix[path]


def to_polyline(line, ticks, x0, y0, eps=1.5):
    """Ledge pixels + tick paths (crop y, x) -> page polyline [[x, y], ...] with the ticks on its left."""
    path = order_line(line)
    poly = cv2.approxPolyDP(path[:, ::-1].reshape(-1, 1, 2).astype(np.int32), eps, False).reshape(-1, 2)
    if len(poly) < 2:
        return None
    # ticks point from their base (end nearer the line) to their tip; left of direction d on the page is (d_y, -d_x)
    score = 0.0
    for c in ticks:
        da = np.hypot(*(path - c[0]).T).min(); db = np.hypot(*(path - c[-1]).T).min()
        base, tip = (c[0], c[-1]) if da < db else (c[-1], c[0])
        k = np.hypot(*(path - base).T).argmin()
        d = path[min(k + 3, len(path) - 1)] - path[max(k - 3, 0)]   # (dy, dx)
        left = np.array([-d[1], d[0]])                                # (y, x) of (d_x, d_y) rotated to page-left
        score += float(left @ (tip - base))
    if score < 0:
        poly = poly[::-1]
    return [[int(x) + x0, int(y) + y0] for x, y in poly]


if __name__ == "__main__":
    path, *box, out = sys.argv[1:7]
    overlay = sys.argv[7] if len(sys.argv) > 7 else None
    x0, y0, x1, y1 = box = list(map(int, box))
    n = load(path, box)
    found = find_ledges(n)
    ledges = []
    for line, tks in sorted(found, key=lambda t: (t[0][:, 0].min(), t[0][:, 1].min())):
        pts = to_polyline(line, tks, x0, y0)
        if pts:
            ledges.append({"id": f"ledge-{len(ledges) + 1}", "points": pts, "ticks": len(tks)})
    json.dump({"image": path.replace("\\", "/").split("/")[-1], "box": box, "units": "scan px, x right, y down",
               "ledges": ledges}, open(out, "w"), indent=1)
    print(len(ledges), "ledges ->", out)
    if overlay:
        img = cv2.imread(path)
        for l in ledges:
            p = np.array(l["points"], np.int32)
            cv2.polylines(img, [p], False, (0, 0, 220), 3)
            a, b = p[0].astype(float), p[1].astype(float); d = (b - a) / (np.linalg.norm(b - a) + 1e-9)
            m = ((a + b) / 2).astype(int); left = np.array([d[1], -d[0]])
            cv2.arrowedLine(img, tuple(int(v) for v in m), tuple(int(v) for v in m + 18 * left), (0, 140, 0), 2, tipLength=0.4)
            cv2.putText(img, l["id"].split("-")[1], tuple(int(v) for v in p[0] + [4, -4]), 0, 0.7, (200, 0, 0), 2)
        cv2.imwrite(overlay, img[y0:y1, x0:x1], [cv2.IMWRITE_JPEG_QUALITY, 85])
