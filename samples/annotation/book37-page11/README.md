# Sample: Book 37, page 11

![Book 37 page 11](../../surveys/CI124_knee_print/pages/book37-page11.jpg)

The extended profiles of the survey on [page 10](../book37-page10/), stations 123 to 143. This is the reference sample for profiles. The page has no shots, scale bar or north arrow of its own; the notebook page number is `37-19`, on the right page.

Three profile drawings are traced in [book37-page11-plan-sections.jpg](book37-page11-plan-sections.jpg):

1. The pitch up from the sump to 124, then up to CV58 (left to right).
2. CV58 to 141, right to left, across the gutter.
3. 141 to 143, right to left.

How it is annotated:

- **View.** All three are extended profiles. [profile_shots.py](../../../tools/stations/profile_shots.py) compares the stations with the shots on page 10: drawing 2 (17 stations) is off by 0.5 m as an extended profile, 7.3 m as a projected one and 9.5 m as a plan. Drawing 3 has only three stations in an almost straight line, so the shots alone don't settle it.
- **Up** follows the page grid, as measured beside each profile. The scan is slightly turned, and each page has its own tilt: 0.7° for drawing 1 (left page) and 0.2° for drawing 3 (right page). Drawing 2 crosses from one page to the other, so it gets the middle, 0.4°.
- **Scale** is page 10's, 37.6 px/m: it is the same notebook grid, and the shots fit within 4%.
- **Stations.** 24 marks, 22 stations (CV58 and 141 are drawn twice). Checked in [book37-page11-stations.jpg](book37-page11-stations.jpg): blue cross = where the shots put it, red ring = the mark used. All are within 0.8 m.
- **Text.** None: the only writing is the station labels and the page number ([text.spec.json](text.spec.json)).
- **Shot directions.** 124 to 123 is vertical, 124 to CV58 runs right, and everything after CV58 runs left. These are stored with the shots, in page 10's [survey.json](../book37-page10/survey.json).

Readings, confirmed by Peter (2026-12-21):

- The lowest station is labelled `CI 125`, a slip for 123. The shots show it: it is 4.8 m straight below 124, and the shot 124 to 123 is 4.85 m straight down.
- The empty outline by 138 and the hatched oval by 128 are rock, a common convention in profile sketches.
- The small oval on the floor by 134 is a stalagmite. What the thin circle under the ceiling by 138 means is unknown. Both are left unlabelled for now, inside the open passage.

Rebuild it with these commands. They write a working copy here, which git ignores; the finished file is in the [survey folder](../../surveys/CI124_knee_print/).

```
python tools/plan_sections/annotate_plan_sections.py samples/surveys/CI124_knee_print/pages/book37-page11.jpg samples/annotation/book37-page11/plan-sections.spec.json samples/annotation/book37-page11/book37-page11-plan-sections.jpg samples/annotation/book37-page11/plan-sections.json
python tools/cavemap/build_scraps.py samples/annotation/book37-page11
python tools/stations/profile_shots.py samples/surveys/CI124_knee_print/scraps/book37-page11.scraps.json --survey samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json
```

Source: PEP survey book 37, page 11 of the scanned PDF (300 dpi greyscale scan of a two-page spread).
