"""Check, zip, unzip and create survey and cave archives (docs/ARCHIVE_FORMAT.md).

Usage:
  python tools/cavemap/archive.py check ARCHIVE [ARCHIVE ...]
  python tools/cavemap/archive.py pack FOLDER [-o FILE.zip] [--no-locations]
  python tools/cavemap/archive.py unpack FILE.zip [-o PARENT_FOLDER]
  python tools/cavemap/archive.py create PARENT_FOLDER [FILE.survey.json] FILE.scraps.json [...]
  python tools/cavemap/archive.py create-cave PARENT_FOLDER ID SURVEY_ARCHIVE [...] [--title TITLE] [--reuse-stations]

An archive is a folder, or a zip of one. `check` validates every file in it and the links between them.
`pack` checks first and refuses an archive with problems. With --no-locations it leaves out fixed
points, a survey's location, sources/ and output/; it cannot see a location written in notes or on a scan. `unpack` never overwrites a folder.
`create` makes a survey folder from loose files, copying them and their scans. Without a survey file it
makes one from the shots and survey info read off the pages.
`create-cave` copies survey archives into a new cave with strict station names, then lists the equates to add.

Other tools use open_archive() to work on a folder and a zip in the same way. Opening needs only the
standard library; checking needs requirements.txt.
"""
import argparse
import contextlib
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

KINDS = ("survey", "cave")
SKIP = {"__MACOSX", "__pycache__", "Thumbs.db", "desktop.ini"}


class ArchiveError(Exception):
    pass


def skipped(parts):
    return any(p.startswith(".") or p in SKIP for p in parts)


def main_file(folder):
    """The archive's kind ('survey' or 'cave') and its main file."""
    found = [(kind, p) for kind in KINDS for p in sorted(Path(folder).glob(f"*.{kind}.json"))]
    if len(found) != 1:
        names = ", ".join(p.name for _, p in found) or "none"
        raise ArchiveError(f"{folder}: needs exactly one .survey.json or .cave.json at the top, found {names}")
    return found[0]


def is_archive(path):
    return Path(path).is_dir() or Path(path).suffix.lower() == ".zip"


def extract(zip_path, parent):
    """Unzip into parent and return the archive's folder in it."""
    try:
        z = zipfile.ZipFile(zip_path)
    except zipfile.BadZipFile:
        raise ArchiveError(f"{zip_path}: not a zip file") from None
    with z:
        members = []
        for info in z.infolist():
            name = PurePosixPath(info.filename.replace("\\", "/"))
            if name.is_absolute() or ".." in name.parts or ":" in info.filename:
                raise ArchiveError(f"{zip_path}: unsafe path {info.filename!r}")
            if not info.is_dir() and not skipped(name.parts):
                members.append(info)
        tops = {i.filename.replace("\\", "/").split("/")[0] for i in members if "/" in i.filename.replace("\\", "/")}
        at_top = any("/" not in i.filename.replace("\\", "/") for i in members)
        if at_top or len(tops) != 1:
            raise ArchiveError(f"{zip_path}: must hold one folder, named after the survey or cave")
        folder = Path(parent) / tops.pop()
        if folder.exists():
            raise ArchiveError(f"{folder} already exists")
        z.extractall(parent, members)
    return folder


@contextlib.contextmanager
def open_archive(path):
    """The archive's folder: itself, or a temporary copy of what is in the zip. Changes to a copy are not kept."""
    path = Path(path)
    if path.is_dir():
        yield path.resolve()
        return
    with tempfile.TemporaryDirectory() as tmp:
        yield extract(path, tmp)


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def scraps_files(folder):
    return sorted((Path(folder) / "scraps").glob("*.scraps.json"))


def stem(path):
    return path.name.removesuffix(".scraps.json")


# ---- Checking ----

def station_names(survey):
    """Every station of a survey as it is named from inside that survey (nested ones as name@nested)."""
    names = {n for shot in survey["shots"] for n in (shot["from"], shot.get("to")) if n}
    for nested in survey.get("surveys", []):
        for n in station_names(nested):
            names.add(f"{n}.{nested['id']}" if "@" in n else f"{n}@{nested['id']}")
    return names


class Report:
    def __init__(self):
        self.problems, self.notes = [], []


def check_file(path, where, report):
    """Validate one file by itself. Returns its content, or None if it is not usable."""
    from validate import validate
    try:
        problems = validate(path)
    except (OSError, ValueError) as e:
        problems = [f"cannot be read: {e}"]
    report.problems += [f"{where}: {p}" for p in problems]
    return None if problems else load(path)


def check_images(doc, path, folder, where, report):
    for img in (doc.get("page") or {}).get("images", []):
        target = (path.parent / img["path"]).resolve()
        if "\\" in img["path"] or not target.is_relative_to(folder.resolve()):
            report.problems.append(f"{where}: image path {img['path']!r} leaves the archive")
        elif not target.is_file():
            report.problems.append(f"{where}: image {img['path']} is missing")
        elif img.get("sha256") and hashlib.sha256(target.read_bytes()).hexdigest() != img["sha256"]:
            report.problems.append(f"{where}: image {img['path']} does not match its sha256, so it was changed or replaced")


def check_page_shots(doc, survey, where, report):
    """Every shot read off a page must be in the survey file, which is the record."""
    page = doc.get("survey") or {}
    legs, splays = {}, set()
    for s in survey["shots"]:
        if s.get("to"):
            legs.setdefault(frozenset((s["from"], s["to"])), []).append(s)
        else:
            splays.add(s["from"])
    units = page.get("units") or {}
    same_units = (units.get("length", "m") == survey["units"]["length"]
                  and units.get("angle", "deg") == survey["units"]["azimuth"] == survey["units"]["inclination"])
    for s in page.get("shots", []):
        name = f"{s['from']} to {s['to']}" if s.get("to") else f"splay from {s['from']}"
        if not s.get("to"):
            if s["from"] not in splays:
                report.problems.append(f"{where}: page shot {name} is not in the survey file")
            continue
        found = legs.get(frozenset((s["from"], s["to"])))
        if not found:
            report.problems.append(f"{where}: page shot {name} is not in the survey file")
            continue
        same_way = [f for f in found if f["from"] == s["from"]]
        keys = ("length", "azimuth", "inclination")
        if same_units and same_way and not any(all(f.get(k) == s.get(k) for k in keys) for f in same_way):
            report.notes.append(f"{where}: page shot {name} reads differently from the survey file, which is used")


def check_links(doc, scraps, label, report):
    """Joins and maps name scraps that exist and are of one projection. scraps: reference -> projection."""
    def look_up(ref, where):
        if ref not in scraps:
            report.problems.append(f"{where}: unknown scrap '{ref}'")
        return scraps.get(ref)

    for k, join in enumerate(doc.get("joins", [])):
        kinds = {look_up(r, f"{label}: joins[{k}]") for r in join["scraps"]} - {None}
        if len(kinds) > 1:
            report.problems.append(f"{label}: joins[{k}]: the scraps have different projections")
    seen = set()
    for k, m in enumerate(doc.get("maps", [])):
        where = f"{label}: maps[{k}]"
        if m["id"] in seen:
            report.problems.append(f"{where}: id '{m['id']}' already used")
        seen.add(m["id"])
        for ref in (r for level in m["levels"] for r in level):
            kind = look_up(ref, where)
            if kind and kind != m["projection"]:
                report.problems.append(f"{where}: '{ref}' is {kind}, not {m['projection']}")


def check_main(folder, prefix, report):
    """Check the main file and the names. Returns kind, main file's label and content (None if unusable)."""
    kind, path = main_file(folder)
    where = prefix + path.name
    doc = check_file(path, where, report)
    if doc is None:
        return kind, where, None
    if kind == "survey":
        if len(doc["surveys"]) != 1:
            report.problems.append(f"{where}: must hold one survey, has {len(doc['surveys'])}")
            return kind, where, None
        doc = doc["surveys"][0]
    if not path.name == f"{doc['id']}.{kind}.json":
        report.problems.append(f"{where}: must be named {doc['id']}.{kind}.json, after its id")
    if folder.name != doc["id"]:
        report.problems.append(f"{prefix or folder.name}: the folder must be named {doc['id']}, after its {kind}'s id")
    return kind, where, doc


def check_scraps(folder, prefix, report):
    """Check each scraps file by itself. Yields its path, label and content."""
    for path in scraps_files(folder):
        where = f"{prefix}scraps/{path.name}"
        doc = check_file(path, where, report)
        if doc is not None:
            check_images(doc, path, folder, where, report)
            yield path, where, doc
    for path in sorted(folder.glob("*.scraps.json")):
        report.problems.append(f"{prefix}{path.name}: must be in the scraps/ folder")


def check_survey(folder, prefix, report):
    """Returns the survey (None if unusable) and its scraps, reference -> projection."""
    kind, label, survey = check_main(folder, prefix, report)
    if kind != "survey":
        report.problems.append(f"{label}: a cave cannot be inside another cave")
        return None, {}
    scraps = {}
    stations = station_names(survey) if survey else set()
    for path, where, doc in check_scraps(folder, prefix, report):
        scraps.update({f"{stem(path)}/{s['id']}": s["projection"] for s in doc["scraps"]})
        if survey is None:
            continue
        if doc.get("survey_ref") != survey["id"]:
            report.problems.append(f"{where}: survey_ref is {doc.get('survey_ref')!r}, not {survey['id']!r}")
        used = {st["name"] for s in doc["scraps"] for st in s.get("stations", []) if st.get("name")}
        for name in sorted(used - stations):
            if "@" in name:
                report.problems.append(f"{where}: station '{name}' is in another survey; use this survey's own name, and equate the two in the cave file")
            else:
                report.notes.append(f"{where}: no shot reaches station '{name}'")
        check_page_shots(doc, survey, where, report)
    if survey:
        for k, names in enumerate(survey.get("equates", [])):
            for n in names:
                if n not in stations:
                    report.problems.append(f"{label}: equates[{k}]: unknown station '{n}' (equates between surveys go in the cave file)")
        check_links(survey, scraps, label, report)
    return survey, scraps


class Groups:
    """Stations sorted into groups that belong together."""

    def __init__(self):
        self.parent = {}

    def find(self, a):
        self.parent.setdefault(a, a)
        while self.parent[a] != a:
            self.parent[a] = self.parent[self.parent[a]]
            a = self.parent[a]
        return a

    def join(self, names):
        for n in names:
            self.parent[self.find(names[0])] = self.find(n)


def full_name(name, path):
    """A station as the cave names it, from its name inside the survey at path."""
    name, _, nested = name.partition("@")
    return f"{name}@{nested}.{path}" if nested else f"{name}@{path}"


def with_nested(surveys, above=""):
    """Every survey and nested survey, with its path as in name@path."""
    for survey in surveys:
        path = f"{survey['id']}.{above}" if above else survey["id"]
        yield survey, path
        yield from with_nested(survey.get("surveys", []), path)


def equate_groups(surveys, equates):
    groups = Groups()
    for survey, path in with_nested(surveys):
        for names in survey.get("equates", []):
            groups.join([full_name(n, path) for n in names])
    for names in equates:
        groups.join(names)
    return groups


def loose_surveys(surveys, equates):
    """Surveys with stations that nothing places: not joined by shots or equates to the rest, or to a fixed point.

    Therion refuses such a cave. Without any fixed point, the largest connected part is taken as placed."""
    groups = equate_groups(surveys, equates)
    fixed = []
    for survey, path in with_nested(surveys):
        for shot in survey["shots"]:
            groups.join([full_name(n, path) for n in (shot["from"], shot.get("to")) if n])
        fixed += [full_name(f["station"], path) for f in survey.get("fixed", [])]
    parts = {}
    for station in list(groups.parent):
        parts.setdefault(groups.find(station), set()).add(station)
    placed = {groups.find(s) for s in fixed}
    if not placed and parts:
        placed = {max(parts, key=lambda p: len(parts[p]))}
    return sorted({s.rpartition("@")[2].rpartition(".")[2] for p, names in parts.items() if p not in placed for s in names})


def missing_equates(surveys, equates):
    """Stations with the same name in different surveys that no equates tie together: one list of full names per name."""
    groups = equate_groups(surveys, equates)
    by_name = {}
    for survey in surveys:
        for n in station_names(survey):
            full = full_name(n, survey["id"])
            by_name.setdefault(full.partition("@")[0], []).append(full)
    return [sorted(full) for _, full in sorted(by_name.items()) if len({groups.find(f) for f in full}) > 1]


def check_cave(folder, report):
    _, label, cave = check_main(folder, "", report)
    stations, scraps, surveys = {}, {}, []
    parent = folder / "surveys"
    for sub in sorted(p for p in parent.glob("*") if p.is_dir() and not skipped([p.name])):
        try:
            survey, own = check_survey(sub, f"surveys/{sub.name}/", report)
        except ArchiveError as e:
            report.problems.append(str(e).replace(str(folder) + os.sep, "").replace(os.sep, "/"))
            continue
        if survey:
            surveys.append(survey)
            stations[survey["id"]] = station_names(survey)
            scraps.update({f"{ref}@{survey['id']}": kind for ref, kind in own.items()})
    if not stations:
        report.problems.append(f"{label}: the cave has no usable survey in surveys/")

    def known(ref):
        name, _, where = ref.partition("@")
        *nested, survey = where.split(".")
        local = f"{name}@{'.'.join(nested)}" if nested else name
        return local in stations.get(survey, ())

    if scraps_files(folder) or list(folder.glob("*.scraps.json")):
        report.problems.append(f"{label}: a cave has no scraps of its own; put each scraps file in its survey's scraps/ folder")
    if cave:
        if cave.get("entrance") and not known(cave["entrance"]):
            report.problems.append(f"{label}: entrance: unknown station '{cave['entrance']}'")
        for k, names in enumerate(cave.get("equates", [])):
            for n in names:
                if not known(n):
                    report.problems.append(f"{label}: equates[{k}]: unknown station '{n}'")
        check_links(cave, scraps, label, report)
        if cave.get("strict_stations"):
            for names in missing_equates(surveys, cave.get("equates", [])):
                report.problems.append(f"{label}: strict_stations: the same name without an equate: {json.dumps(names)}")
        for name in loose_surveys(surveys, cave.get("equates", [])):
            report.notes.append(f"{label}: {name} has stations not connected to the rest of the cave by an equate, or to a fixed point")


def check_folder(folder):
    report = Report()
    if main_file(folder)[0] == "cave":
        check_cave(folder, report)
    else:
        check_survey(folder, "", report)
    return report


def check(path):
    """Check a folder or a zip. Returns a Report."""
    try:
        with open_archive(path) as folder:
            return check_folder(folder)
    except ArchiveError as e:
        report = Report()
        report.problems.append(str(e))
        return report


# ---- Packing, unpacking and creating ----

def without_fixed(path):
    """A survey file's text without its location and fixed points, in nested surveys too."""
    doc = load(path)

    def strip(survey):
        survey.pop("fixed", None)
        survey.pop("location", None)
        for nested in survey.get("surveys", []):
            strip(nested)
    for survey in doc["surveys"]:
        strip(survey)
    return json.dumps(doc, indent=2, ensure_ascii=False) + "\n"


def pack(folder, out=None, locations=True):
    """Zip a folder that has no problems. Returns the zip's path.

    Without locations, fixed points and everything in sources/ and output/ (which may hold them) stay out."""
    folder = Path(folder).resolve()
    if not folder.is_dir():
        raise ArchiveError(f"{folder}: not a folder")
    problems = check_folder(folder).problems
    if problems:
        raise ArchiveError(f"{folder}: not packed, {len(problems)} problem(s)\n  " + "\n  ".join(problems))
    kind, _ = main_file(folder)
    out = Path(out).resolve() if out else folder.parent / f"{folder.name}{'' if locations else '-no-locations'}.{kind}.zip"
    if out.is_relative_to(folder):
        raise ArchiveError("the zip can't be inside the folder it is made from")
    files = []
    for path in sorted(folder.rglob("*")):
        rel = path.relative_to(folder)
        if skipped(rel.parts) or (not locations and {"sources", "output"} & set(rel.parts)):
            continue
        if path.is_symlink():
            raise ArchiveError(f"{rel.as_posix()} is a link; an archive holds only its own files")
        if path.is_file():
            files.append((path, f"{folder.name}/{rel.as_posix()}"))
    part = out.with_name(out.name + ".part")
    try:
        with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED) as z:
            for path, name in files:
                if not locations and path.name.endswith(".survey.json"):
                    z.writestr(name, without_fixed(path))
                else:
                    z.write(path, name)
        os.replace(part, out)
    finally:
        part.unlink(missing_ok=True)
    return out


def dump(doc):
    """JSON with each coordinate pair on one line, so diffs stay readable. The annotator writes the same style."""
    text = json.dumps(doc, indent=2, ensure_ascii=False)
    text = re.sub(r"\[\s+(-?\d+(?:\.\d+)?),\s+(-?\d+(?:\.\d+)?)\s+\]", r"[\1, \2]", text)
    text = re.sub(r"\[\s+(-?\d+),\s+(-?\d+),\s+(-?\d+),\s+(-?\d+)\s+\]", r"[\1, \2, \3, \4]", text)
    text = re.sub(r"\[\s+(\[-?\d+, -?\d+\](?:,\s+\[-?\d+, -?\d+\])*)\s+\]",
                  lambda m: "[" + re.sub(r",\s+", ", ", m.group(1)) + "]", text)
    return text + "\n"


def write_json(path, doc):
    Path(path).write_text(dump(doc), encoding="utf-8", newline="\n")


def survey_from_pages(docs):
    """A survey file from the survey info and shots read off pages. docs: (name, scraps file content)."""
    infos = [d["survey_info"] for _, d in docs if (d.get("survey_info") or {}).get("id")]
    if not infos:
        raise ArchiveError("no page has survey info with an id, so the survey has no name; give a survey file instead")
    survey = {k: infos[0][k] for k in ("id", "title", "date", "team", "notes", "meta") if k in infos[0]}
    pages = [(n, d["survey"]) for n, d in docs if (d.get("survey") or {}).get("shots")]
    if not pages:
        raise ArchiveError("no page has shots; give a survey file instead")
    units = [p.get("units") or {"length": "m", "angle": "deg"} for _, p in pages]
    if any(u != units[0] for u in units):
        raise ArchiveError("the pages use different units; give a survey file instead")
    survey["units"] = {"length": units[0]["length"], "azimuth": units[0]["angle"], "inclination": units[0]["angle"]}
    survey["declination"] = {"value": None}
    used, shots = set(), []
    for name, page in pages:
        for k, shot in enumerate(page["shots"], 1):
            shot = {"id": f"shot-{k}", **{key: v for key, v in shot.items() if key != "source"}}
            if shot["id"] in used:
                shot["id"] = f"{name}_{shot['id']}"
            used.add(shot["id"])
            shots.append(shot)
    survey["shots"] = shots
    return {"format": "cavemap-survey", "version": "0.1", "surveys": [survey],
            "meta": {"tool": "tools/cavemap/archive.py", "note": "Shots and survey info copied from the scraps files, where they were read off the pages."}}


def create(parent, files):
    """Make a survey folder from loose files. Returns the folder."""
    files = [Path(f) for f in files]
    surveys = [f for f in files if f.name.endswith(".survey.json")]
    scraps = [f for f in files if f.name.endswith(".scraps.json")]
    if len(surveys) > 1 or len(surveys) + len(scraps) != len(files):
        raise ArchiveError("give scraps files (*.scraps.json) and at most one survey file (*.survey.json)")
    if len({f.name for f in scraps}) != len(scraps):
        raise ArchiveError("two scraps files have the same name")
    docs = [(stem(f), load(f)) for f in scraps]
    record = load(surveys[0]) if surveys else survey_from_pages(docs)
    if len(record["surveys"]) != 1:
        raise ArchiveError(f"{surveys[0]}: must hold one survey")
    survey_id = record["surveys"][0]["id"]
    folder = Path(parent) / survey_id
    if folder.exists():
        raise ArchiveError(f"{folder} already exists")
    Path(parent).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        made = Path(tmp) / survey_id
        (made / "scraps").mkdir(parents=True)
        write_json(made / f"{survey_id}.survey.json", record)
        copied = {}
        for path, (_, doc) in zip(scraps, docs):
            ref = doc.get("survey_ref") or (doc.get("survey_info") or {}).get("id")
            if not ref:
                raise ArchiveError(f"{path}: names no survey (survey_ref)")
            head = {k: doc.pop(k) for k in ("format", "version") if k in doc}
            doc = {**head, **doc, "survey_ref": ref} if "survey_ref" in doc else {**head, "survey_ref": ref, **doc}
            for img in (doc.get("page") or {}).get("images", []):
                source = (path.parent / img["path"]).resolve()
                if not source.is_file():
                    raise ArchiveError(f"{path}: image {img['path']} is missing")
                if copied.setdefault(source.name.lower(), source) != source:
                    raise ArchiveError(f"two different scans are named {source.name}")
                (made / "pages").mkdir(exist_ok=True)
                shutil.copyfile(source, made / "pages" / source.name)
                img["path"] = f"../pages/{source.name}"
            write_json(made / "scraps" / path.name, doc)
        problems = check_folder(made).problems
        if problems:
            raise ArchiveError("not created, the files have problems:\n  " + "\n  ".join(problems))
        made.rename(folder)
    return folder


def create_cave(parent, cave_id, archives, title=None, strict=True):
    """Make a cave folder with copies of survey archives (folders or zips). Returns the folder.

    Its equates are left for a person to add: the same name does not prove that it is the same station."""
    if not re.fullmatch("[A-Za-z][A-Za-z0-9_]*", cave_id):
        raise ArchiveError(f"{cave_id!r} can't be an id: use letters, digits and _, starting with a letter")
    folder = Path(parent) / cave_id
    if folder.exists():
        raise ArchiveError(f"{folder} already exists")
    Path(parent).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        made = Path(tmp) / cave_id
        (made / "surveys").mkdir(parents=True)
        for path in archives:
            with open_archive(path) as survey:
                problems = check_folder(survey).problems
                if problems:
                    raise ArchiveError(f"{path}: not used, {len(problems)} problem(s)\n  " + "\n  ".join(problems))
                if main_file(survey)[0] != "survey":
                    raise ArchiveError(f"{path}: not a survey archive")
                target = made / "surveys" / survey.name
                if target.exists():
                    raise ArchiveError(f"two surveys are named {survey.name}")
                shutil.copytree(survey, target, ignore=lambda _, names: [n for n in names if skipped([n])])
        main = made / f"{cave_id}.cave.json"
        write_json(main, {"format": "cavemap-cave", "version": "0.1", "id": cave_id, "title": title or cave_id,
                          "strict_stations": strict, "equates": []})
        report = Report()
        if check_file(main, main.name, report) is None:
            raise ArchiveError("\n".join(report.problems))
        made.rename(folder)
    return folder


def print_report(path, report):
    for note in report.notes:
        print(f"{path}: note: {note}")
    if report.problems:
        print(f"{path}: {len(report.problems)} problem(s)")
        for p in report.problems:
            print(f"  {p}")
    else:
        print(f"{path}: ok")
    return bool(report.problems)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="command", required=True)
    p = sub.add_parser("check", help="validate archives")
    p.add_argument("archives", nargs="+")
    p = sub.add_parser("pack", help="zip a folder")
    p.add_argument("folder")
    p.add_argument("-o", "--out", help="zip to write (default: <id>.survey.zip or <id>.cave.zip beside the folder)")
    p.add_argument("--no-locations", action="store_true",
                   help="leave out fixed points, a survey's location, sources/ and output/ (not locations in notes or on scans)")
    p = sub.add_parser("unpack", help="unzip an archive")
    p.add_argument("zip")
    p.add_argument("-o", "--out", help="folder to put the archive's folder in (default: beside the zip)")
    p = sub.add_parser("create", help="make a survey folder from loose files")
    p.add_argument("parent")
    p.add_argument("files", nargs="+")
    p = sub.add_parser("create-cave", help="make a cave folder from survey archives")
    p.add_argument("parent")
    p.add_argument("id")
    p.add_argument("surveys", nargs="+")
    p.add_argument("--title", help="default: the id")
    p.add_argument("--reuse-stations", action="store_true", help="surveys may use the same station names for different stations")
    a = ap.parse_args(argv)
    try:
        if a.command == "check":
            return 1 if any([print_report(p, check(p)) for p in a.archives]) else 0
        if a.command == "pack":
            print(pack(a.folder, a.out, not a.no_locations))
        elif a.command == "unpack":
            print(extract(a.zip, a.out or Path(a.zip).resolve().parent))
        elif a.command == "create-cave":
            folder = create_cave(a.parent, a.id, a.surveys, a.title, not a.reuse_stations)
            print_report(folder, check(folder))
        else:
            print(create(a.parent, a.files))
    except (ArchiveError, OSError) as e:
        sys.exit(str(e))
    return 0


if __name__ == "__main__":
    sys.exit(main())
