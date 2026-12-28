// Browser test: open separate surveys from a stand-in for GitHub (fakeGitHub.mjs), edit, save, and meet someone else's change.
// Run with `npm run e2e:github`. GITHUB_PNG=<folder> also saves screenshots.
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fakeGitHub } from './fakeGitHub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const sample = (p) => readFileSync(resolve(here, '../../samples/surveys/CI124_knee_print', p));
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const repo = 'cavers/survey-db';
const at = (id) => `surveys/${id}`;
const ids = ['CI124_knee_print', 'XX1_made_up', 'XX2_made_up'];
const files = { 'README.md': 'Surveys' };
for (const id of ids) {
  const rename = (b) => b.toString().replaceAll('CI124_knee_print', id);
  files[`${at(id)}/${id}.survey.json`] = rename(sample('CI124_knee_print.survey.json'));
  for (const p of ['book37-page10', 'book37-page11']) {
    files[`${at(id)}/scraps/${p}.scraps.json`] = rename(sample(`scraps/${p}.scraps.json`));
    files[`${at(id)}/pages/${p}.jpg`] = sample(`pages/${p}.jpg`);
  }
}
const gh = fakeGitHub(repo, files);
const sketch = `${at(ids[0])}/scraps/book37-page10.scraps.json`;
const survey = `${at(ids[0])}/${ids[0]}.survey.json`;

const server = await createServer({ root: resolve(here, '..'), server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const shots = process.env.GITHUB_PNG;
if (shots) mkdirSync(shots, { recursive: true });

try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type, Accept', 'access-control-allow-methods': 'GET, POST, PATCH' };
  await context.route('https://api.github.com/**', async (route) => {
    const q = route.request();
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const r = gh.handle(q.method(), q.url(), q.headers(), q.postData());
    await route.fulfill({ status: r.status, body: r.body, contentType: r.type, headers: cors });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const status = () => page.locator('#warnings').textContent();
  const shot = (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) });
  const drawWall = async (y) => {
    await page.keyboard.press('w');
    const box = await page.locator('#canvas').boundingBox();
    await page.mouse.click(box.x + 300, box.y + y);
    await page.mouse.click(box.x + 420, box.y + y + 10);
    await page.keyboard.press('Enter');
  };
  const openSketch = async () => {
    const folder = page.locator('.folder details', { hasText: 'Scraps' }).first();
    if (!(await folder.evaluate((d) => d.open))) await folder.locator('summary').click();
    await folder.locator('li.file', { hasText: 'book37-page10' }).click();
    await page.waitForSelector('#overlay .line');
  };

  await page.goto('http://localhost:5199/');
  await page.locator('#openGitHub').click();
  await page.locator('#ghRepo').fill(`https://github.com/${repo}`);
  await page.locator('#ghToken').fill('wrong');
  await shot('dialog');
  await page.locator('#ghOpen').click();
  await page.waitForFunction(() => document.querySelector('#ghError').textContent);
  check(/did not accept/.test(await page.locator('#ghError').textContent()), 'says when the key is refused');
  await page.locator('#ghToken').fill('key');
  await page.locator('#ghOpen').click();
  await page.waitForSelector('#overlay .plot');
  check((await page.locator('#folderHeading').textContent()) === 'Surveys (3)', 'lists the surveys and opens the first');
  check(page.url().endsWith(`?repo=${repo}`), 'puts the repository in the address, without the key');

  await page.locator('#folderFilter').fill('xx2');
  check((await page.locator('#folderList > li.file').allTextContents()).join() === 'XX2_made_upsurvey', 'finds a survey by name');
  await page.locator('#folderFilter').fill('');

  await openSketch();
  check(!!(await page.locator('#scan').getAttribute('href')) && !(await status()), 'opens a sketch with its scan, without warnings');
  await shot('cave');
  await drawWall(300);
  // Draw on while the save is under way.
  let hold;
  const held = new Promise((r) => (hold = r));
  await context.route('**/git/refs/heads/main', async (route) => {
    if (route.request().method() === 'PATCH') await held;
    await route.fallback();
  });
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => /^Saving to GitHub/.test(document.querySelector('#warnings').textContent));
  await drawWall(400);
  hold();
  await page.waitForFunction(() => /^Saved .* to GitHub/.test(document.querySelector('#warnings').textContent));
  const lines = () => JSON.parse(gh.read(sketch)).scraps.flatMap((s) => s.lines ?? []).length;
  const before = JSON.parse(files[sketch]).scraps.flatMap((s) => s.lines ?? []).length;
  check(lines() === before + 1 && gh.commits.length === 2, `Save makes one commit: ${gh.commits.at(-1).message}`);
  check(await page.locator('#docName.dirty').count(), 'a line drawn during the save still counts as unsaved');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('#docName.dirty'));
  check(lines() === before + 2, 'and the next save has it');

  gh.commit({ [survey]: files[survey].replace('"title": "', '"title": "New ') });
  await drawWall(500);
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !document.querySelector('#docName.dirty'));
  check(/"title": "New /.test(gh.read(survey)), "someone else's change to another file is kept");

  const theirs = files[sketch] + '\n';
  gh.commit({ [sketch]: theirs });
  await drawWall(600);
  await page.keyboard.press('Control+s');
  await page.waitForSelector('#banner button');
  check(/ana changed book37-page10\.scraps\.json/.test(await page.locator('#banner').textContent()), 'warns when someone else changed the same sketch, and says who');
  await shot('conflict');
  await page.locator('#banner button', { hasText: 'Cancel' }).click();
  check(gh.read(sketch) === theirs && (await page.locator('#docName.dirty').count()) === 1 && (await status()) === 'Not saved.', 'Cancel leaves their version, and mine unsaved');
  await page.keyboard.press('Control+s');
  await page.locator('#banner button', { hasText: 'Replace it' }).click();
  await page.waitForFunction(() => !document.querySelector('#docName.dirty'));
  check(lines() === before + 4, 'Replace it saves mine');

  await page.reload();
  await page.waitForSelector('#overlay .plot');
  check(true, 'a reload opens the repository again with the key of this tab');
  check(!errors.length, `no page errors ${errors.join('; ')}`);
} catch (err) {
  console.error(err);
  failed = true;
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
