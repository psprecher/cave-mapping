# Cave sketch annotator

A web app for tracing scanned cave sketches by hand and saving them as [scraps files](../docs/DATA_FORMAT.md). The plan is in [docs/ANNOTATOR.md](../docs/ANNOTATOR.md).

Status: build step 1, the **viewer**. It opens a scan or a scraps file, pans and zooms, and draws every item. Drawing and saving come next.

## Run it

Needs [Node.js](https://nodejs.org/) 20 or later. Chrome or Edge is recommended (needed for Open folder).

```
cd editor
npm install
npm run dev
```

Then open http://localhost:5173/.

- **Open image**: a JPEG or PNG scan. Starts a new, empty scraps file for it.
- **Open scraps file**: a `.scraps.json`. The browser can't see the folder of a single picked file, so it asks you to pick the scan too.
- **Open folder**: lists the scans and scraps files in a folder (three levels down) and finds each scan next to its scraps file.
- **Example** (dev server only): the Book 37 excerpt from `schema/examples/`. `?example` in the address loads it at start, and `?file=<url>` loads any scraps file by URL.

Drag to pan, scroll to zoom, `0` to fit. Click a scrap to focus it, or a cross-section cut to jump to its section. Hover an item to see its data.

`examples/symbols-demo.scraps.json` shows every symbol over Book 37 page 10, at made-up positions: open `http://localhost:5173/?file=/@fs/<repo path>/editor/examples/symbols-demo.scraps.json`, or open the repo folder with Open folder.

## Check

```
npm test          # unit tests (Vitest)
npm run typecheck
```
