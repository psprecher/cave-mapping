// Browser smoke test: open the Book 37 scraps file, draw a wall and a closed wall, edit, undo, save.
// Run with `npm run e2e`. Set PW_CHROMIUM to a Chromium binary if Playwright's own isn't installed.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..').replace(/\\/g, '/');
const out = process.argv[2]; // optional: where to write the saved file

const server = await createServer({ root: resolve(here, '..'), server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Stand-in for the save dialog: keep what would be written.
  await page.addInitScript(() => {
    window.showSaveFilePicker = async ({ suggestedName }) => ({
      name: suggestedName,
      createWritable: async () => ({ write: async (t) => (window.__saved = t), close: async () => {} }),
    });
  });
  await page.goto(`http://localhost:5199/?file=/@fs${repo}/samples/book37-page10/book37-page10.scraps.json`);
  await page.waitForSelector('#overlay .line');
  const lines0 = await page.locator('#overlay .line').count();
  check(lines0 > 20, `opens Book 37 with ${lines0} lines drawn`);

  // Focus plan-2 and draw a wall: three clicks and Enter.
  await page.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press('w');
  const box = await page.locator('#canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  for (const [dx, dy] of [[-150, -60], [-50, -90], [60, -70]]) await page.mouse.click(cx + dx, cy + dy);
  await page.keyboard.press('Enter');
  check((await page.locator('#overlay .line').count()) === lines0 + 1, 'draws a wall');
  const newId = await page.locator('#lineId').textContent();
  check(/plan-2-w\d+ · 3 points/.test(newId), `selects the new wall (${newId})`);

  // A column: a wall closed by clicking its first point again.
  for (const [dx, dy] of [[100, 60], [140, 60], [140, 100], [100, 100], [100, 60]]) await page.mouse.click(cx + dx, cy + dy);
  check((await page.locator('#overlay .line').count()) === lines0 + 2, 'clicking the first point closes a wall (a column)');

  // A double-click finishes an open wall, without an extra point.
  await page.waitForTimeout(600);
  await page.mouse.click(cx - 200, cy + 150);
  await page.waitForTimeout(600);
  await page.mouse.dblclick(cx - 120, cy + 170);
  check((await page.locator('#overlay .line').count()) === lines0 + 3, 'a double-click finishes a wall');
  check(/· 2 points/.test(await page.locator('#lineId').textContent()), 'the double-click adds just one point');
  await page.keyboard.press('Control+z');

  // Edit the wall: select it, drag its middle point.
  await page.keyboard.press('v');
  await page.mouse.click(cx - 100, cy - 75);
  const handles = page.locator('#handles circle');
  check((await handles.count()) === 3, 'selecting the wall shows its 3 points');
  const h = await handles.nth(1).boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + 30, h.y - 30, { steps: 5 });
  await page.mouse.up();
  const moved = await handles.nth(1).boundingBox();
  check(Math.abs(moved.x - h.x - 30 + h.width / 2) < 3, 'drags a point');

  // Undo the drag, then redo it.
  await page.keyboard.press('Control+z');
  check(Math.abs((await handles.nth(1).boundingBox()).x - h.x) < 1, 'undo puts the point back');
  await page.keyboard.press('Control+y');

  // Pan: a drag on empty paper moves the view and adds nothing.
  await page.keyboard.press('w');
  await page.mouse.move(cx + 300, cy + 200);
  await page.mouse.down();
  await page.mouse.move(cx + 250, cy + 150, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  check(!(await page.locator('#draft circle').count()), 'dragging pans instead of adding points');
  await page.keyboard.press('v');

  // Shift-snap joining. Draw wall A, then wall B starting on A's end with Shift: one line.
  await page.keyboard.press('w');
  await page.mouse.click(cx - 300, cy + 200);
  await page.mouse.click(cx - 260, cy + 230);
  await page.keyboard.press('Enter');
  const before = await page.locator('#overlay .line').count();
  await page.waitForTimeout(600);
  await page.keyboard.down('Shift');
  await page.mouse.move(cx - 255, cy + 234);
  check((await page.locator('#snap circle.join').count()) === 1, 'Shift shows a join ring at a line end');
  await page.mouse.click(cx - 255, cy + 234); // 6 px off: snaps to A's end
  await page.keyboard.up('Shift');
  await page.mouse.click(cx - 210, cy + 260);
  await page.keyboard.press('Enter');
  check((await page.locator('#overlay .line').count()) === before, 'a line started on a line end with Shift joins it');
  check(/· 3 points/.test(await page.locator('#lineId').textContent()), 'the joined line has 3 points');

  // Self-join while drawing: Shift+click near the start closes the line.
  await page.waitForTimeout(600);
  for (const [dx, dy] of [[-300, -200], [-250, -200], [-250, -150]]) await page.mouse.click(cx + dx, cy + dy);
  await page.keyboard.down('Shift');
  await page.mouse.click(cx - 296, cy - 196);
  await page.keyboard.up('Shift');
  check(/· 3 points/.test(await page.locator('#lineId').textContent()) && (await page.locator('#lineClosed').isChecked()), 'Shift+click on the start closes the line');

  // Shift-drag a line end onto another line's end: joined on release.
  await page.waitForTimeout(600);
  await page.mouse.click(cx + 200, cy + 200);
  await page.mouse.click(cx + 240, cy + 200);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(600);
  await page.mouse.click(cx + 300, cy + 200);
  await page.mouse.click(cx + 340, cy + 200);
  await page.keyboard.press('Enter');
  const before2 = await page.locator('#overlay .line').count();
  await page.keyboard.press('v');
  const endHandle = await page.locator('#handles circle').first().boundingBox(); // start of the second wall
  await page.mouse.move(endHandle.x + endHandle.width / 2, endHandle.y + endHandle.height / 2);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(cx + 245, cy + 203, { steps: 6 });
  check((await page.locator('#snap .join-line').count()) === 1, 'Shift-drag highlights the line it will join');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  check((await page.locator('#overlay .line').count()) === before2 - 1, 'releasing joins the two lines');
  check(/· 3 points/.test(await page.locator('#lineId').textContent()), 'the joined line has both lines\' points, meeting at one');

  // Save.
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.__saved);
  const saved = JSON.parse(await page.evaluate(() => window.__saved));
  const plan2 = saved.scraps.find((s) => s.id === 'plan-2');
  const added = plan2.lines.filter((l) => l.meta?.tool?.startsWith('editor/'));
  check(added.length >= 2 && added.some((l) => l.closed) && added.some((l) => !l.closed), 'saved file has the open and the closed wall, marked manual');
  check(/Saved/.test(await page.locator('#warnings').textContent()), 'reports the save');
  check(!errors.length, `no page errors ${errors.join(' ')}`);
  if (out) writeFileSync(out, await page.evaluate(() => window.__saved));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
