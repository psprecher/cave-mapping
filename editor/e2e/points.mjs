// Browser test for the tool groups and the point tools, with a mouse and on a phone.
// Run with `npm run e2e:points`. SHOTS=<folder> also saves screenshots there.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..').replace(/\\/g, '/');
const shots = process.env.SHOTS;
const server = await createServer({ root: resolve(here, '..'), server: { port: 5195, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const url = `http://localhost:5195/?file=/@fs${repo}/samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json`;
const group = (page, name) => page.locator(`.tool-group[data-name="${name}"]`);
const shot = (page, name) => shots && page.screenshot({ path: join(shots, name) });
/** Every open flyout is inside the window. */
const onScreen = async (page, name) => {
  const b = await group(page, name).locator('.flyout').boundingBox();
  const { width, height } = page.viewportSize();
  return b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height;
};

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
  await page.goto(url);
  await page.waitForSelector('#overlay .line');
  await page.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await page.waitForTimeout(300);
  const box = await page.locator('#canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const points = () => page.locator('#overlay .point').count();
  const n0 = await points();

  // The tool bar fits without scrolling, and each group opens inside the window.
  check(await page.locator('#tools').evaluate((el) => el.scrollHeight <= el.clientHeight), 'the tool bar fits');
  const names = await page.locator('.tool-group').evaluateAll((els) => els.map((e) => e.dataset.name));
  let fits = true;
  for (const name of names) {
    await group(page, name).locator('.group-button').click();
    fits &&= await onScreen(page, name);
    await shot(page, `group-${name.replace(/\W+/g, '-').toLowerCase()}.png`);
  }
  check(fits, `every group opens on screen (${names.join(', ')})`);
  check((await page.locator('.flyout:visible').count()) === 1, 'one group is open at a time');

  // Opening a group picks the tool on its button: one click, then place.
  await page.keyboard.press('Escape');
  check((await page.locator('.flyout:visible').count()) === 0, 'Esc closes the group');
  await group(page, 'Floor').locator('.group-button').click();
  await group(page, 'Floor').locator('[data-tool="point:clay"]').click();
  check((await page.locator('.flyout:visible').count()) === 0, 'picking a tool closes the group');
  check((await group(page, 'Floor').locator('.group-button .name').textContent()) === 'Floor' && (await group(page, 'Floor').locator('.group-button').getAttribute('class')).includes('on'), 'the group is marked as in use');
  await page.mouse.click(cx - 60, cy - 40);
  await page.mouse.click(cx - 20, cy - 40);
  check((await points()) === n0 + 2, 'each click places a symbol');
  check(/plan-2-p\d+ · clay/.test(await page.locator('#pointId').textContent()), 'the new point is selected');
  await page.keyboard.press('Control+z');
  check((await points()) === n0 + 1, 'undo takes one back');
  await group(page, 'Survey').locator('.group-button').click();
  await group(page, 'Floor').locator('.group-button').click();
  await page.mouse.click(cx + 20, cy - 40);
  check((await points()) === n0 + 2 && /clay/.test(await page.locator('#pointId').textContent()), 'a group remembers its last tool, and a click on the page both closes it and draws');

  // A symbol that points somewhere: a second click turns it.
  await group(page, 'Slope, flow').locator('.group-button').click();
  await group(page, 'Slope, flow').locator('[data-tool="point:water-flow"]').click();
  await page.waitForTimeout(600);
  await page.mouse.click(cx, cy);
  await page.mouse.move(cx + 40, cy);
  check((await page.locator('#draft .point').getAttribute('transform')).includes('rotate(90)'), 'water flow follows the pointer');
  await page.mouse.click(cx + 40, cy);
  check((await page.locator('#pointAngle').inputValue()) === '90', 'the second click sets the direction');
  await page.locator('#pointSubtype').selectOption('intermittent');
  await page.locator('#pointSize').selectOption('l');

  // The turning handle, with the Select tool.
  await page.locator('#coords').click();
  await page.keyboard.press('v');
  const h = await page.locator('#handles circle').nth(1).boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 60, { steps: 5 });
  await shot(page, 'turning.png');
  await page.mouse.up();
  check((await page.locator('#pointAngle').inputValue()) === '180', 'dragging the handle turns it');

  // Change a symbol into another one.
  await page.mouse.click(cx + 20, cy - 40);
  check(/clay/.test(await page.locator('#pointId').textContent()), 'a click selects a symbol');
  await page.locator('#pointType').selectOption('sand');
  check(/ · sand/.test(await page.locator('#pointId').textContent()), 'the panel changes its type');

  // The other lines: each has a tool and a key, and draws what its button shows.
  const l0 = await page.locator('#overlay .line').count();
  const LINES = { g: 'slope', e: 'rock-edge', f: 'flowstone', k: 'cm:pencil', a: 'arrow', o: 'wall' };
  let y = cy + 100;
  let right = true;
  for (const [key, type] of Object.entries(LINES)) {
    await page.keyboard.press(key);
    await page.mouse.click(cx - 150, y);
    await page.mouse.click(cx - 80, y - 15);
    await page.mouse.click(cx - 10, y);
    await page.keyboard.press('Enter');
    right &&= (await page.locator('#overlay .line.selected').getAttribute('data-type')) === type;
    y += 35;
  }
  check(right && (await page.locator('#overlay .line').count()) === l0 + 6, 'each new line tool draws its line');
  await page.keyboard.press('v');
  await page.keyboard.press('Escape');
  await shot(page, 'lines.png');
  await page.mouse.click(cx - 80, cy + 100 - 15);
  check((await page.locator('#lineKind').inputValue()) === 'slope', 'a click selects a slope');
  await page.locator('#lineKind').selectOption('ledge');
  check((await page.locator('#overlay .line.selected').getAttribute('data-type')) === 'floor-step', 'the panel changes its type');
  await page.locator('#coords').click();

  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.__saved);
  const saved = JSON.parse(await page.evaluate(() => window.__saved)).scraps.find((s) => s.id === 'plan-2').points;
  const has = (want) => saved.some((p) => Object.entries(want).every(([k, v]) => p[k] === v));
  check(has({ type: 'clay' }) && has({ type: 'sand' }) && has({ type: 'water-flow', subtype: 'intermittent', orientation_deg: 180, size: 'l' }), 'the saved file has them');
  check(!errors.length, `no page errors ${errors.join('; ')}`);
  await page.close();

  // Imported lines can have a type with no tool, such as pit. The panel can still change it.
  const imported = await browser.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
  await imported.route((u) => u.pathname.endsWith('/book37-page10.scraps.json'), async (route) => {
    const doc = await (await route.fetch()).json();
    doc.scraps.find((s) => s.id === 'plan-2').lines.push({ id: 'plan-2-pit', type: 'pit', points: [[2020, 1220], [2120, 1220], [2120, 1280]] });
    await route.fulfill({ json: doc });
  });
  await imported.goto(url);
  await imported.waitForSelector('#overlay .line[data-type="pit"]', { state: 'attached' });
  await imported.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await imported.waitForTimeout(300);
  const at = await imported.locator('#overlay .line[data-type="pit"]').first().evaluate((g) => {
    const p = g.querySelector('path');
    const q = p.getPointAtLength(p.getTotalLength() / 4).matrixTransform(p.getScreenCTM());
    return [q.x, q.y];
  });
  await imported.mouse.click(...at);
  const kind = imported.locator('#lineKind');
  check((await kind.locator('option:checked').textContent()) === 'pit' && (await kind.isEnabled()), 'a line type with no tool shows its name and can be changed');
  await shot(imported, 'pit-type.png');
  await kind.selectOption('ledge');
  check((await imported.locator('#overlay .line.selected').getAttribute('data-type')) === 'floor-step', 'a pit becomes a ledge');
  await imported.keyboard.press('Control+z');
  check((await imported.locator('#overlay .line[data-type="pit"]').count()) > 0, 'undo makes it a pit again');
  await imported.close();

  // A phone, upright: the tool bar is along the bottom and groups open above it.
  const context = await browser.newContext(devices['Pixel 7']);
  const phone = await context.newPage();
  await phone.goto(url);
  await phone.waitForSelector('#overlay .line');
  await phone.locator('#scrapList li', { hasText: 'plan-2' }).tap();
  await phone.waitForTimeout(300);
  let ok = true;
  for (const name of names) {
    await group(phone, name).locator('.group-button').tap();
    ok &&= await onScreen(phone, name);
    if (name === 'Lines') await shot(phone, 'phone-lines.png');
    if (name === 'Features') await shot(phone, 'phone-features.png');
  }
  check(ok, 'every group opens on screen on a phone');
  const m0 = await phone.locator('#overlay .point').count();
  await group(phone, 'Slope, flow').locator('.group-button').tap();
  await group(phone, 'Slope, flow').locator('[data-tool="point:air-draught"]').tap();
  const c = await phone.locator('#canvas').boundingBox();
  await phone.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2);
  await phone.locator('#actFinish').tap();
  check((await phone.locator('#overlay .point').count()) === m0 + 1, 'Finish places it pointing up');
  await shot(phone, 'phone-placed.png');
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
