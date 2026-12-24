# Samples

| Folder | What is in it |
|---|---|
| [surveys/](surveys/) | Complete surveys, one folder each, and nothing else. The layout is the [archive format](../docs/ARCHIVE_FORMAT.md). These are the master copies: edit them in the [annotator](../editor/). |
| [exports/](exports/) | Files made from the surveys, such as Therion files and PDF maps, one folder per survey. Don't edit them: make them again. |
| [annotation/](annotation/) | How each scanned page was read, one folder per page: a description, the hand-read specs, the data in between and check images. |

- **Book 37, pages 10 and 11** is the survey [CI124_knee_print](surveys/CI124_knee_print/). See its [exports](exports/CI124_knee_print/), and how [page 10](annotation/book37-page10/README.md) (plans and shots) and [page 11](annotation/book37-page11/README.md) (profiles) were read.
- **Book 47, page 30** is not a survey yet, only a [scan and its description](annotation/book47-page30/README.md).

Check a survey, and make its exports again:

```
python tools/cavemap/archive.py check samples/surveys/CI124_knee_print
python tools/therion/export_therion.py samples/surveys/CI124_knee_print -o samples/exports/CI124_knee_print --run --png
```
