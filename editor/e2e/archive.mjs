// Browser test: open a survey archive as a zip and as a folder, add a shot, save, and check the result with archive.py.
// Run with `npm run e2e:archive`. Needs Python with tools/cavemap/requirements.txt.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { strFromU8, unzipSync } from 'fflate';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const archivePy = (...args) => execFileSync(python, [join(repo, 'tools/cavemap/archive.py'), ...args], { encoding: 'utf8' });
const tmp = mkdtempSync(join(tmpdir(), 'cavemap-'));
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
/** A sample page's scraps file, wherever it is under samples/. */
const samples = readdirSync(join(repo, 'samples'), { recursive: true });
const sample = (p) => join(repo, 'samples', samples.find((f) => basename(f) === `${p}.scraps.json`));
// The survey's id is the name of the folder it makes.
const id = basename(archivePy('create', tmp, sample('book37-page10'), sample('book37-page11')).trim());
archivePy('pack', join(tmp, id));
const zipPath = join(tmp, `${id}.survey.zip`);
const original = unzipSync(readFileSync(zipPath));

const server = await createServer({ root: resolve(here, '..'), server: { port: 5198, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});

/** Box a row and type a shot into the panel. */
async function addShot(page, from, to) {
  await page.keyboard.press('d');
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + 200, box.y + 500);
  await page.mouse.click(box.x + 330, box.y + 530);
  for (const [id, value] of [['shotFrom', from], ['shotTo', to], ['shotLength', '4.2'], ['shotAzimuth', '88'], ['shotInclination', '-3']]) {
    await page.locator(`#${id}`).fill(value);
    await page.locator(`#${id}`).press('Tab');
  }
}
/** Open a sketch or scan from the list, opening its folder first if it is closed. */
async function openListed(page, folder, name) {
  const details = page.locator('.folder details', { hasText: name }).filter({ has: page.locator('summary', { hasText: folder }) });
  if (!(await details.evaluate((d) => d.open))) await details.locator('summary').click();
  await details.locator('li.file', { hasText: name }).first().click();
}
const waitSaved = (page) => page.waitForFunction(() => /^(Saved|Downloaded)/.test(document.querySelector('#warnings').textContent));
const status = (page) => page.locator('#warnings').textContent();

function checkSaved(files, prefix, from, to) {
  const survey = JSON.parse(files[`${prefix}${id}.survey.json`]).surveys[0];
  const last = survey.shots.at(-1);
  check(last.from === from && last.to === to && last.length === 4.2 && !last.source, `the new shot is in the survey file (${last.id})`);
  const page10 = JSON.parse(files[`${prefix}scraps/book37-page10.scraps.json`]);
  check(page10.survey.shots.at(-1).to === to && !!page10.survey.shots.at(-1).source, 'and on the page');
}

try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // A zip in a browser without file access: Save downloads the whole zip.
  await page.addInitScript(() => {
    if (sessionStorage.pickers) return;
    delete window.showOpenFilePicker;
    delete window.showSaveFilePicker;
  });
  await page.goto('http://localhost:5198/');
  await page.locator('#openInput').setInputFiles(zipPath);
  await page.waitForSelector('#overlay .plot');
  check((await page.locator('#folderHeading').textContent()) === `Survey: ${id}` && (await page.locator('#docName').textContent()) === `${id}.survey.json`, 'opens a zip on its survey');
  check((await page.locator('.folder summary').allTextContents()).join() === 'Scraps 2,Scans 2' && !(await page.locator('.folder li').first().isVisible()), 'lists its scraps and scans in closed folders');
  await openListed(page, 'Scraps', 'book37-page10');
  await page.waitForSelector('#overlay .line');
  check((await page.locator('#docName').textContent()) === 'book37-page10.scraps.json' && (await page.locator('li.file.active').textContent()) === 'book37-page10', 'opens a sketch from its folder, which stays open');
  check(!!(await page.locator('#scan').getAttribute('href')) && !(await status(page)), 'finds the scan in pages/, without warnings');
  if (process.env.ARCHIVE_PNG) await page.screenshot({ path: process.env.ARCHIVE_PNG });
  await addShot(page, 'CI143', 'CI144');
  let downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  let file = await downloading;
  check(file.suggestedFilename() === `${id}.survey.zip`, 'Save downloads the zip');
  await waitSaved(page);
  check(/1 shot added to the survey file/.test(await status(page)), `reports it (${await status(page)})`);
  await file.saveAs(zipPath);
  let saved = unzipSync(readFileSync(zipPath));
  checkSaved(Object.fromEntries(Object.entries(saved).filter(([p]) => p.endsWith('.json')).map(([p, d]) => [p, strFromU8(d)])), `${id}/`, 'CI143', 'CI144');
  check(Object.keys(saved).length === Object.keys(original).length
    && Object.keys(original).filter((p) => /page11|\.jpg$/.test(p)).every((p) => Buffer.compare(Buffer.from(original[p]), Buffer.from(saved[p])) === 0), 'the other files are unchanged');
  check(/: ok/.test(archivePy('check', zipPath)), 'archive.py finds no problems in the zip');

  // The next sketch of the same zip still has the earlier change around it.
  await openListed(page, 'Scraps', 'book37-page11');
  await page.waitForFunction(() => /page11/.test(document.querySelector('#docName').textContent));
  downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  file = await downloading;
  await file.saveAs(zipPath);
  saved = unzipSync(readFileSync(zipPath));
  check(/CI144/.test(strFromU8(saved[`${id}/${id}.survey.json`])), 'a second save keeps the first one');

  // The survey file opens as line plots, and its survey info is saved back into the zip.
  await page.locator('li.file', { hasText: id }).click();
  await page.waitForSelector('#overlay .plot');
  check((await page.locator('li.file.active').count()) === 1 && (await page.locator('#svId').getAttribute('readonly')) !== null, 'opens the survey file, with its id fixed');
  await page.locator('#svDeclination').fill('4.5');
  downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  file = await downloading;
  await file.saveAs(zipPath);
  const changed = JSON.parse(strFromU8(unzipSync(readFileSync(zipPath))[`${id}/${id}.survey.json`])).surveys[0];
  check(changed.declination.value === 4.5 && changed.shots.some((s) => s.to === 'CI144'), 'saves the declination in it, next to the shots saved before');
  check(/: ok/.test(archivePy('check', zipPath)), 'archive.py finds no problems in the zip');

  // A cave: its surveys' sketches are listed by survey, and a shot goes to the right survey file.
  archivePy('create-cave', tmp, 'Calenturas', zipPath);
  archivePy('pack', join(tmp, 'Calenturas'));
  await page.goto('http://localhost:5198/');
  await page.locator('#openInput').setInputFiles(join(tmp, 'Calenturas.cave.zip'));
  await page.waitForSelector('#overlay .plot');
  check((await page.locator('#folderHeading').textContent()) === 'Cave: Calenturas' && (await page.locator('li.file.active .grow').textContent()) === id, 'opens a cave on its first survey');
  await openListed(page, 'Scraps', 'book37-page10');
  await page.waitForSelector('#overlay .line');
  await addShot(page, 'CI143', 'CI160');
  downloading = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  file = await downloading;
  await file.saveAs(join(tmp, 'Calenturas.cave.zip'));
  check(/CI160/.test(strFromU8(unzipSync(readFileSync(join(tmp, 'Calenturas.cave.zip')))[`Calenturas/surveys/${id}/${id}.survey.json`])), "saves the shot in its survey's file");
  check(/: ok/.test(archivePy('check', join(tmp, 'Calenturas.cave.zip'))), 'archive.py finds no problems in the cave');

  // The same as a folder and as a zip saved in place, with the browser's own private file system for the pickers.
  await page.evaluate(() => (sessionStorage.pickers = '1'));
  await page.goto('http://localhost:5198/');
  const files = Object.entries(original).map(([path, data]) => [path, Buffer.from(data).toString('base64')]);
  await page.evaluate(async ({ files, zip, id }) => {
    const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const root = await navigator.storage.getDirectory();
    const put = async (path, b64) => {
      const parts = path.split('/');
      let dir = root;
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
      const w = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
      await w.write(bytes(b64));
      await w.close();
    };
    for (const [path, b64] of files) await put(path, b64);
    await put('x.survey.zip', zip);
    window.showDirectoryPicker = () => root.getDirectoryHandle(id);
  }, { files, id, zip: readFileSync(zipPath).toString('base64') });
  const readBack = async (path) => Buffer.from(await page.evaluate((p) => window.readBack(p), path), 'base64');

  // A folder is opened with its own button, dropped on the page, or from a sketch in it.
  const pickNext = (path) => page.evaluate(async (path) => {
    const parts = path.split('/');
    let dir = await navigator.storage.getDirectory();
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    const handle = await dir.getFileHandle(parts.at(-1));
    window.showOpenFilePicker = async () => [handle];
  }, path);
  const drop = (path) => page.evaluate(async (path) => {
    const root = await navigator.storage.getDirectory();
    const handle = path ? await root.getDirectoryHandle(path) : null;
    const data = new DataTransfer();
    data.items.add(new File([path ? '' : '%PDF-1.7'], path ?? 'Book37.pdf'));
    if (handle) data.items[0].constructor.prototype.getAsFileSystemHandle = async () => handle;
    else delete data.items[0].constructor.prototype.getAsFileSystemHandle;
    document.querySelector('#stage').dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, path);
  const banner = (name) => page.locator('#banner button', { hasText: name });

  await pickNext(`${id}/pages/book37-page11.jpg`);
  await page.locator('#open').click();
  await page.waitForFunction(() => document.querySelector('#docName').textContent === 'book37-page11.scraps.json');
  check(!!(await page.locator('#scan').getAttribute('href')), 'Open starts a new sketch from a scan');
  await drop(null);
  await page.waitForFunction(() => /is a PDF/.test(document.querySelector('#warnings').textContent));
  check(true, 'says that a PDF has to be converted');

  await pickNext(`${id}/${id}.survey.json`);
  await page.locator('#open').click();
  await page.waitForSelector('#overlay .plot');
  check(!(await page.locator('#folderSection').isVisible()) && !(await page.locator('#banner').isVisible()), 'Open file opens a survey file on its own');
  await page.locator('#openFolder').click();
  await page.waitForSelector('#folderSection:visible');
  check((await page.locator('#folderHeading').textContent()) === `Survey: ${id}`, 'Open folder opens it as a survey');

  await page.reload();
  await page.evaluate((id) => (window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(id)), id);
  await drop(id);
  await page.waitForSelector('#overlay .plot');
  check((await page.locator('#folderHeading').textContent()) === `Survey: ${id}`, 'opens a dropped folder');

  await page.reload();
  await page.evaluate((id) => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(id);
    window.readBack = async (path) => {
      const parts = path.split('/');
      let dir = await navigator.storage.getDirectory();
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
      const buf = new Uint8Array(await (await (await dir.getFileHandle(parts.at(-1))).getFile()).arrayBuffer());
      let s = '';
      for (const b of buf) s += String.fromCharCode(b);
      return btoa(s);
    };
  }, id);
  await pickNext(`${id}/scraps/book37-page10.scraps.json`);
  await page.locator('#open').click();
  await banner('Pick scan').waitFor();
  if (process.env.OPEN_PNG) await page.screenshot({ path: process.env.OPEN_PNG });
  await banner('Open its folder').click();
  await page.waitForSelector('#overlay .line');
  check((await page.locator('li.file.active').textContent()) === 'book37-page10' && !!(await page.locator('#scan').getAttribute('href')), 'opens a picked sketch from its folder, with its scan');
  await addShot(page, 'CI143', 'CI150');
  await page.keyboard.press('Control+s');
  await waitSaved(page);
  const names = [`${id}.survey.json`, 'scraps/book37-page10.scraps.json'];
  checkSaved(Object.fromEntries(await Promise.all(names.map(async (n) => [n, (await readBack(`${id}/${n}`)).toString('utf8')]))), '', 'CI143', 'CI150');

  // A new sketch from a scan goes in scraps/.
  await openListed(page, 'Scans', 'page11.jpg');
  await page.waitForFunction(() => /page11-2/.test(document.querySelector('#docName').textContent));
  await page.keyboard.press('Control+s');
  await waitSaved(page);
  const fresh = JSON.parse((await readBack(`${id}/scraps/book37-page11-2.scraps.json`)).toString('utf8'));
  check(fresh.survey_ref === id && fresh.page.images[0].path === '../pages/book37-page11.jpg', 'a new sketch goes in scraps/ and names its survey');
  check((await page.locator('li.file.active').textContent()).includes('page11-2'), 'and is listed');

  await pickNext('x.survey.zip');
  await page.locator('#open').click();
  await page.waitForFunction(() => document.querySelector('#folderHeading').title === 'x.survey.zip' && document.querySelector('#overlay .plot'));
  await openListed(page, 'Scraps', 'book37-page10');
  await page.waitForSelector('#overlay .line');
  await addShot(page, 'CI144', 'CI145');
  await page.keyboard.press('Control+s');
  await waitSaved(page);
  check(/^Saved/.test(await status(page)), 'saves a zip in place');
  writeFileSync(zipPath, await readBack('x.survey.zip'));
  check(/CI145/.test(strFromU8(unzipSync(readFileSync(zipPath))[`${id}/${id}.survey.json`])), 'with the new shot in it');
  check(/: ok/.test(archivePy('check', zipPath)), 'archive.py finds no problems in it');
  check(!errors.length, `no page errors ${errors.join(' ')}`);
} finally {
  await browser.close();
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
