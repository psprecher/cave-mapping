"""Zoomed crop of a scan with pixel rulers, for reading coordinates by eye.

Red ticks along the top mark x every 10 px (labelled every 50); blue ticks on
the left mark y. Read a point's scan coordinate straight off the rulers.

Usage: python crop_grid.py <scan.jpg> <x0> <y0> <x1> <y1> <zoom> <out.png>
"""
import sys
from PIL import Image, ImageDraw

def main(src, x0, y0, x1, y1, k, out):
    x0, y0, x1, y1, k = map(int, (x0, y0, x1, y1, k))
    im = Image.open(src).convert("RGB")
    c = im.crop((x0, y0, x1, y1)).resize(((x1 - x0) * k, (y1 - y0) * k))
    d = ImageDraw.Draw(c)
    for x in range((x0 // 10 + 1) * 10, x1, 10):
        d.line(((x - x0) * k, 0, (x - x0) * k, 6 if x % 50 else 16), fill=(255, 0, 0), width=2)
        if x % 50 == 0:
            d.text(((x - x0) * k + 2, 16), str(x), fill=(255, 0, 0))
    for y in range((y0 // 10 + 1) * 10, y1, 10):
        d.line((0, (y - y0) * k, 6 if y % 50 else 16, (y - y0) * k), fill=(0, 0, 255), width=2)
        if y % 50 == 0:
            d.text((18, (y - y0) * k - 5), str(y), fill=(0, 0, 255))
    c.save(out)

if __name__ == "__main__":
    if len(sys.argv) != 8:
        sys.exit(__doc__)
    main(*sys.argv[1:])
