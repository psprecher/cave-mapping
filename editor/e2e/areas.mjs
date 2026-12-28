// Browser test for the area tools, with a mouse and on a phone.
// Run with `npm run e2e:areas`. SHOTS=<folder> also saves screenshots there.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..').replace(/\\/g, '/');
const shots = process.env.SHOTS;
const server = await createServer({ root: resolve(here, '..'), server: { port: 5194, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const url = `http://localhost:5194/?file=/@fs${repo}/samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json`;
const group = (page) => page.locator('.tool-group[data-name="Areas"]');
const shot = (page, name) => shots && page.screenshot({ path: join(shots, name) });
/** Serves the page without its floor detail, so that the areas drawn here are the only ones. `keep` picks the lines that stay. */
const withoutFloor = (page, keep = (l) => !['border', 'rock-border', 'flowstone'].includes(l.type), change = () => {}) =>
  page.route((u) => u.pathname.endsWith('/book37-page10.scraps.json'), async (route) => {
    const doc = await (await route.fetch()).json();
    for (const s of doc.scraps) {
      s.lines = s.lines?.filter(keep);
      delete s.areas;
      delete s.points;
    }
    change(doc);
    await route.fulfill({ json: doc });
  });

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.showSaveFilePicker = async ({ suggestedName }) => ({
      name: suggestedName,
      createWritable: async () => ({ write: async (t) => (window.__saved = t), close: async () => {} }),
    });
  });
  await withoutFloor(page);
  await page.goto(url);
  await page.waitForSelector('#overlay .line');
  await page.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await page.waitForTimeout(300);
  const box = await page.locator('#canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const areas = () => page.locator('#overlay .area').count();
  const lines = () => page.locator('#overlay .line').count();
  const l0 = await lines();
  const pick = async (type) => {
    await group(page).locator('.group-button').click();
    await group(page).locator(`[data-tool="area:${type}"]`).click();
  };
  const outline = async (pts) => { for (const [x, y] of pts) await page.mouse.click(x, y); };

  await group(page).locator('.group-button').click();
  await shot(page, 'areas-group.png');
  await page.keyboard.press('Escape');
  await pick('water');
  const pool = [[cx - 90, cy - 40], [cx - 10, cy - 60], [cx + 20, cy], [cx - 60, cy + 30]];
  await outline(pool);
  check((await page.locator('#draft path').count()) === 2, 'the outline shows while drawing');
  await page.keyboard.press('Enter');
  check((await areas()) === 1 && /plan-2-area1 · 4 points/.test(await page.locator('#lineId').textContent()), 'Enter closes the area and selects it');
  await pick('sand');
  await outline([[cx + 60, cy - 20], [cx + 140, cy - 30], [cx + 130, cy + 50], [cx + 60, cy - 20]]);
  check((await areas()) === 2, 'a click on the first point closes it too');
  await page.keyboard.press('Control+z');
  check((await areas()) === 1 && (await lines()) === l0 + 1, 'undo takes back the area and its outline');
  await page.keyboard.press('Control+y');
  await page.keyboard.press('v');
  await page.keyboard.press('Escape');

  // Select by clicking inside, change the type, move, delete.
  await page.mouse.click(cx - 40, cy - 15);
  check((await page.locator('#lineHeading').textContent()) === 'Selected area' && (await page.locator('#lineKind').inputValue()) === 'water', 'a click inside selects the area');
  check((await page.locator('#handles circle').count()) === 4, 'its points can be dragged');
  // Its top left corner is outside the passage: not filled there, but the edge of the selected area shows.
  const filled = (x, y) => page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('#overlay .area'), [x, y]);
  check((await filled(cx - 40, cy - 15)) && !(await filled(cx - 80, cy - 36)) && (await page.locator('#overlay .area .edge').count()) === 1, 'it is cut off at the wall');
  await page.locator('#lineKind').selectOption('clay');
  check((await page.locator('#overlay .area.selected').getAttribute('data-type')) === 'clay', 'the panel changes its type');
  await shot(page, 'areas-selected.png');
  const before = await page.locator('#overlay .area.selected').boundingBox();
  await page.mouse.move(cx - 40, cy - 15);
  await page.mouse.down();
  await page.mouse.move(cx - 40, cy + 45, { steps: 5 });
  await page.mouse.up();
  const after = await page.locator('#overlay .area.selected').boundingBox();
  check(Math.abs(after.y - before.y - 60) < 3 && Math.abs(after.x - before.x) < 3, 'a drag inside moves the area');
  const h = await page.locator('#handles circle').nth(2).boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + 40, h.y + 20, { steps: 5 });
  await page.mouse.up();
  check((await page.locator('#overlay .area.selected').boundingBox()).width > after.width + 10, 'a drag on a point changes its shape');
  await page.locator('#coords').click();
  await page.mouse.click(cx + 115, cy - 5);
  check((await page.locator('#lineKind').inputValue()) === 'sand', 'a click selects the other one');
  await page.keyboard.press('Delete');
  check((await areas()) === 1 && (await lines()) === l0 + 1, 'Delete removes the area and its outline');

  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.__saved);
  const saved = JSON.parse(await page.evaluate(() => window.__saved)).scraps.find((s) => s.id === 'plan-2');
  const border = saved.lines.find((l) => l.id === saved.areas?.[0].border[0]);
  check(saved.areas.length === 1 && saved.areas[0].type === 'clay' && border.type === 'border' && border.subtype === 'invisible' && border.closed, 'the saved file has it');
  check(!errors.length, `no page errors ${errors.join('; ')}`);
  await page.close();

  // An area between walls has no outline of its own: it can be selected, changed and deleted.
  const walls = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  // Walls only, so that the click below can't land on a ledge.
  await withoutFloor(walls, (l) => l.type === 'wall', (doc) => {
    const s = doc.scraps.find((x) => x.id === 'plan-2');
    const [x, y] = [Math.round((s.bbox[0] + s.bbox[2]) / 2), Math.round((s.bbox[1] + s.bbox[3]) / 2)];
    s.lines.push({ id: 'e1', type: 'wall', points: [[x - 60, y - 60], [x + 60, y - 60]] }, { id: 'e2', type: 'wall', points: [[x + 60, y + 60], [x - 60, y + 60]] });
    s.areas = [{ id: 'mid', type: 'water', border: ['e1', 'e2'] }];
  });
  await walls.goto(url);
  await walls.waitForSelector('#overlay .area', { state: 'attached' });
  await walls.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await walls.waitForTimeout(300);
  const b = await walls.locator('#overlay .area').boundingBox();
  const n = await walls.locator('#overlay .line').count();
  await walls.mouse.click(b.x + b.width * 0.35, b.y + b.height * 0.4);
  check(/^mid · between e1, e2/.test(await walls.locator('#lineId').textContent()), 'an area between walls can be selected');
  await walls.locator('#lineKind').selectOption('sand');
  check((await walls.locator('#overlay .area.selected').getAttribute('data-type')) === 'sand', 'and changed');
  await walls.locator('#deleteLine').click();
  check((await walls.locator('#overlay .area').count()) === 0 && (await walls.locator('#overlay .line').count()) === n, 'and deleted, without its walls');
  await walls.close();

  // A phone: tap around, Finish.
  const context = await browser.newContext(devices['Pixel 7']);
  const phone = await context.newPage();
  // Walls only here too: a tap takes a ledge near it first.
  await withoutFloor(phone, (l) => l.type === 'wall');
  await phone.goto(url);
  await phone.waitForSelector('#overlay .line');
  await phone.locator('#scrapList li', { hasText: 'plan-2' }).tap();
  await phone.waitForTimeout(300);
  await group(phone).locator('.group-button').tap();
  await shot(phone, 'phone-areas-group.png');
  await group(phone).locator('[data-tool="area:water"]').tap();
  const c = await phone.locator('#canvas').boundingBox();
  const [px, py] = [c.x + c.width / 2, c.y + c.height / 2];
  for (const [x, y] of [[-70, -50], [50, -60], [70, 20], [-40, 40]]) {
    await phone.touchscreen.tap(px + x, py + y);
    await phone.waitForTimeout(50);
  }
  await phone.locator('#actFinish').tap();
  check((await phone.locator('#overlay .area').count()) === 1, 'Finish closes the area on a phone');
  await phone.locator('[data-name="Select"] .group-button').tap();
  await phone.locator('[data-tool="select"]').tap();
  await phone.touchscreen.tap(px, py - 10);
  await phone.waitForTimeout(100);
  check((await phone.locator('#lineHeading').textContent()) === 'Selected area' && (await phone.locator('#overlay .area.selected').count()) === 1, 'a tap inside selects it');
  await shot(phone, 'phone-area.png');
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
