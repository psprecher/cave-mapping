"""Validate cavemap scraps files against the JSON Schema plus cross-reference rules.

Usage: python tools/cavemap/validate.py FILE [FILE ...]

The schema checks structure. This script also checks what a schema cannot:
ids are unique in the file, area borders name lines in the same scrap, cuts
name a cross-section scrap, and image frames and calibration name a page image.
Exits with status 1 if any file has problems.
"""
import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

SCHEMA = Path(__file__).resolve().parents[2] / "schema" / "cavemap-scraps-0.1.schema.json"


def cross_checks(doc):
    problems = []
    seen = {}

    def note_id(item, where):
        i = item.get("id")
        if i is None:
            return
        if i in seen:
            problems.append(f"{where}: id '{i}' already used at {seen[i]}")
        else:
            seen[i] = where

    page = doc.get("page") or {}
    image_ids = set()
    for k, img in enumerate(page.get("images", [])):
        note_id(img, f"page.images[{k}]")
        image_ids.add(img["id"])
    for k, cal in enumerate(page.get("calibration", [])):
        if cal["image"] not in image_ids:
            problems.append(f"page.calibration[{k}]: unknown image '{cal['image']}'")

    scraps = doc.get("scraps", [])
    projection = {s["id"]: s["projection"] for s in scraps}
    for si, scrap in enumerate(scraps):
        where = f"scraps[{si}]"
        note_id(scrap, where)
        frame = scrap["frame"]
        if frame["kind"] == "image" and frame["image"] not in image_ids:
            problems.append(f"{where}.frame: unknown image '{frame['image']}'")
        for key in ("stations", "lines", "areas", "points", "cuts"):
            for k, item in enumerate(scrap.get(key, [])):
                note_id(item, f"{where}.{key}[{k}]")
        line_ids = {ln["id"] for ln in scrap.get("lines", [])}
        for k, area in enumerate(scrap.get("areas", [])):
            for b in area["border"]:
                if b not in line_ids:
                    problems.append(f"{where}.areas[{k}]: border '{b}' is not a line in this scrap")
        for k, cut in enumerate(scrap.get("cuts", [])):
            target = projection.get(cut["section"])
            if target is None:
                problems.append(f"{where}.cuts[{k}]: unknown scrap '{cut['section']}'")
            elif target != "cross-section":
                problems.append(f"{where}.cuts[{k}]: scrap '{cut['section']}' is not a cross-section")
    for k, shot in enumerate((doc.get("survey") or {}).get("shots", [])):
        note_id(shot, f"survey.shots[{k}]")
        image = (shot.get("source") or {}).get("image")
        if image and image not in image_ids:
            problems.append(f"survey.shots[{k}].source: unknown image '{image}'")
    image = ((doc.get("survey_info") or {}).get("source") or {}).get("image")
    if image and image not in image_ids:
        problems.append(f"survey_info.source: unknown image '{image}'")
    return problems


def validate(path):
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    validator = Draft202012Validator(json.loads(SCHEMA.read_text(encoding="utf-8")))
    problems = [f"{'/'.join(map(str, e.absolute_path)) or '(root)'}: {e.message}"
                for e in sorted(validator.iter_errors(doc), key=lambda e: list(map(str, e.absolute_path)))]
    if not problems:
        problems = cross_checks(doc)
    return problems


def main(paths):
    failed = False
    for path in paths:
        problems = validate(path)
        if problems:
            failed = True
            print(f"{path}: {len(problems)} problem(s)")
            for p in problems:
                print(f"  {p}")
        else:
            print(f"{path}: ok")
    return 1 if failed else 0


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1:]))
