# Cave Mapping: High-Level Architecture

Status: draft v0.1 (2026-11-29). This is the big-picture view. Detailed design and prototyping of each component will happen in separate follow-up efforts.

## 1. Goal

Semi-automatically turn scanned, hand-drawn cave survey sketches into clean digital cave maps. The software does the tedious work (finding lines and symbols, fitting sketches to the survey) and a person reviews and corrects the result.

Initial output: joined PDF maps of a cave. Later: 3D models viewable in a web browser or on a phone.

## 2. Background for newcomers

A cave survey is a chain of **stations** (fixed points in the cave). Between two stations the team measures a **shot**: distance, azimuth (compass bearing) and inclination (clinometer angle). The shots form the **line plot**, the skeleton of the map.

While measuring, a sketcher draws the passage around the stations by hand: walls, drops, floor details, formations, water and so on. A cave is usually surveyed over many trips, so one cave has many sketch pages, each covering a few stations. Sketches come in two views:

- **Plan**: looking down from above.
- **Profile** (extended or projected): looking from the side.

Survey notes also often contain **LRUD** (distance to the Left, Right, Up and Down walls at each station) and **splays** (extra shots from a station to the walls).

Making a final map means placing every sketch in the right spot along the line plot, stretching it slightly where the hand drawing and the measurements disagree, and joining everything into one drawing.

## 3. Pipeline overview

```
 scanned PDFs / images            survey data (handwritten in notes, or digital file)
          |                                        |
   [1] Ingest                               [3] Survey data
          |                                        |
   [2] Extract lines & features             compute station positions
          |                                        |
   [2b] Review & edit  <---------------------------+  (stations shown on sketch)
          |                                        |
          +---------------> [4] Compose map <------+
                                   |
                         [5] Render outputs
                         PDF now, 3D later
```

Each stage reads and writes plain files in the project folder, so any stage can be re-run, inspected or replaced on its own.

## 4. Stages

### 4.1 Ingest
- Input: scanned PDFs or images (one or many pages).
- Split into pages, normalize (deskew, crop, contrast, consistent resolution).
- Record metadata per page: cave, trip/date, which stations it covers, plan or profile, scale if known.
- Output: one cleaned raster image per sketch page plus a small metadata file.

### 4.2 Extract lines and features
- Separate pencil/ink from paper and grid lines, then vectorize strokes into lines.
- Classify lines and symbols into feature types (see the starter list in section 6).
- Detect station markers and their labels, since these anchor the sketch to the survey.
- Every automatic result carries a confidence score so the editor can highlight doubtful items.
- Output: a vector sketch (typed lines, symbols, station anchors) per page.

### 4.3 Review and edit (human in the loop)
- An editor shows the scan underneath the extracted vectors.
- The user can fix types, redraw or delete lines, add missing features and confirm station positions.
- Edits are stored separately from the automatic result, so re-running extraction with a better algorithm doesn't wipe out manual work.
- This is the most important user-facing component, because extraction will never be perfect.

### 4.4 Survey data
- Sources:
  - Manual entry from the handwritten notes (first version).
  - Import of digital files, e.g. CSV, TopoDroid or Therion/Survex exports, for better accuracy.
  - Later: OCR of the handwritten survey tables, reviewed in the editor.
- Compute station coordinates from the shots (survey reduction), including loop closure when the survey has loops.
- Output: stations with 3D coordinates, shots, LRUD and splays.

### 4.5 Compose map
- Place each sketch by matching its station anchors to the computed station positions.
- Warp the sketch (rotate, scale, then a gentle local stretch) so it fits the line plot. This is the same idea Therion uses for its "scraps".
- Join neighbouring sketches and resolve overlaps where passages meet.
- Output: one combined vector map per view (plan, profile).

### 4.6 Render outputs
- Now: a print-ready PDF with standard cave map symbols, scale bar, north arrow, title block and legend. SVG comes almost for free on the way.
- Later: a 3D model built from the line plot, LRUD/splays and the plan and profile outlines, exported in a web-friendly format (e.g. glTF) for browser and mobile viewing.

## 5. Core data model (conceptual)

| Entity | What it holds |
|---|---|
| Cave project | Name, units, declination, list of surveys and sketches |
| Survey (trip) | Date, team, instruments, shots |
| Station | Name/label, computed coordinates |
| Shot | From/to station, distance, azimuth, inclination, optional LRUD; splay if it has no "to" station |
| Sketch page | Source scan, view (plan/profile), metadata |
| Sketch element | Typed vector line or symbol, confidence, auto vs. edited |
| Station anchor | Where a station sits on a sketch page |

The file formats are specified in [DATA_FORMAT.md](DATA_FORMAT.md), and how the files of a survey or a cave are kept together in [ARCHIVE_FORMAT.md](ARCHIVE_FORMAT.md). The manual editor is planned in [ANNOTATOR.md](ANNOTATOR.md).

Guiding choices:
- Open, human-readable files, following a Therion or TopoDroid format (or something close) for annotations and survey data where practical, so the data outlives the tool.
- Survey data is the source of truth for geometry, and sketches supply the shape between stations.
- Keep the raw scan, the automatic result and the user's edits as three separate layers.

## 6. Feature list (starter, to be refined)

A worked example of the features on a real page is in [samples/annotation/book37-page10](../samples/annotation/book37-page10/README.md). The standard symbols are in the [SACS cave symbols list](https://sacs.caves.org/resources/symbols-full.pdf).

Survey notes page: header (cave/passage name, date, team by role), shot list (from/to station, inclination, distance, azimuth in varying column order; station names are letters plus a number, with the letters sometimes left out), free-text notes.

Sketch lines: passage walls, underlying/overlying passage walls, ledges and drops/pits, ceiling steps, water edges (streams, pools, sumps), cross-section cut lines, survey shots.

Areas and symbols: breakdown/boulders, sand, mud, gravel, flowstone, stalactites/stalagmites/columns, water flow direction, slope arrows, ceiling height and passage height numbers, entrances, station markers and labels, text notes.

Page furniture (detect or ignore): grid lines, north arrow, scale, title and date.

## 7. Inspiration from existing open-source tools

Both are worth a deeper look later. First impressions:

- **Therion**: a cave mapping tool driven by text files. It keeps survey data and sketch drawings ("scraps") separate, ties scraps to stations and morphs them to fit the survey, then produces PDF/SVG maps and 3D models. Its model is very close to stages 4.4 to 4.6. One option is to produce Therion input files and let Therion do reduction and rendering, at least at first.
- **TopoDroid**: an Android app for surveying in the cave with laser distance meters (e.g. DistoX), with station-linked sketching on the device. It is a good reference for the survey data model and a likely source of digital survey data, and it already exports to Therion and other formats.

Annotations (extracted and edited sketch data) will be stored in a Therion or TopoDroid format, or one close to them, so maps can move between tools. Source code: [Therion](https://github.com/therion/therion), [TopoDroid](https://github.com/marcocorvi/topodroid).

Open question for later: build on these tools (import/export, or Therion as a back end) or only borrow their ideas.

## 8. Component and technology direction (not decided)

- Processing pipeline (ingest, extraction, reduction, composition): Python is the natural fit (OpenCV, scikit-image, NumPy, and machine learning later if needed).
- Editor: a web app (TypeScript with SVG/canvas) so it runs anywhere and can later share code with the 3D web viewer.
- Rendering: SVG to PDF, or Therion as a back end (see section 7).
- Run everything locally on one machine first; no server is required for the first version.

## 9. Proposed repository layout

```
docs/          architecture, glossary, decisions, sample notes
samples/       sample surveys (as archives), their exports, and how each page was annotated
pipeline/      ingest, extract, survey, compose, render
editor/        review/edit web app
```

## 10. Suggested build order

1. Survey data entry plus reduction, rendering a simple line-plot PDF. This is small and gives the skeleton everything else hangs on.
2. Ingest and a manual editor: trace a scanned sketch by hand over the scan and anchor it to stations.
3. Compose plus PDF rendering from hand-traced sketches. At this point the tool is useful end to end.
4. Automatic extraction to pre-fill the editor, improved over time.
5. 3D output.

This order delivers a working map early and makes automatic extraction an accelerator, not a blocker.

## 11. Open questions

- Which sample sketches represent the typical range (pencil vs. ink, grid paper, scan quality, symbols used)?
- Which survey data formats need importing first?
- Are projected profiles needed? Profiles are taken to be extended for now (Peter, 2026-12-22); a projected one is left for manual review.
- Map symbols: start from the SACS list; do we also need UIS or other standards?
- Single user on a laptop, or shared across a team?
- Use Therion as a back end, or keep the toolchain self-contained?
