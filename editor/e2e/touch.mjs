// Touch smoke test on an emulated phone: draw, join, edit and label with taps only, pinch, and check the layout.
// Run with `npm run e2e:touch`. Set PW_CHROMIUM as for smoke.mjs. SHOTS_DIR: optional folder for screenshots.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..').replace(/\\/g, '/');
const file = `http://localhost:5197/?file=/@fs${repo}/samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json`;
const shots = process.env.SHOTS_DIR;

const server = await createServer({ root: resolve(here, '..'), server: { port: 5197, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};
const phone = (name) => {
  const { defaultBrowserType, ...opts } = devices[name];
  return browser.newContext(opts);
};

/** Tools are in groups: open the tool's group, then tap the tool. */
const pickTool = async (page, tool) => {
  await page.locator('.tool-group', { has: page.locator(`[data-tool="${tool}"]`) }).locator('.group-button').tap();
  await page.locator(`[data-tool="${tool}"]`).tap();
};

try {
  // Layout: nothing off the page, every tool reachable, and room left for the drawing.
  for (const name of ['Pixel 7', 'iPhone SE', 'Pixel 7 landscape', 'iPad Mini']) {
    const ctx = await phone(name);
    const page = await ctx.newPage();
    await page.goto(file);
    await page.waitForSelector('#overlay .line', { state: 'attached' });
    const m = await page.evaluate(() => {
      const r = document.querySelector('.stage').getBoundingClientRect();
      const d = document.documentElement;
      return { fits: d.scrollWidth <= innerWidth && d.scrollHeight <= innerHeight, share: (r.width * r.height) / (innerWidth * innerHeight) };
    });
    check(m.fits && m.share > 0.35, `${name}: the page fits, drawing area ${Math.round(m.share * 100)}%`);
    await ctx.close();
  }

  const ctx = await phone('Pixel 7');
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(file);
  await page.waitForSelector('#overlay .line', { state: 'attached' });
  const lines = () => page.locator('#overlay .line').count();
  const lineId = () => page.locator('#lineId').textContent();
  const lines0 = await lines();

  // The sketch by itself: hidden from the menu, shown again with a button over the drawing.
  await page.locator('#menuToggle').tap();
  await page.locator('#toggleAnnotations').tap();
  check((await page.locator('#overlay .line:visible').count()) === 0 && (await page.locator('#toggleAnnotations').isHidden()), 'the menu hides the annotations and closes');
  if (shots) await page.screenshot({ path: `${shots}/annotations-hidden.png` });
  await page.locator('#actShow').tap();
  check((await page.locator('#overlay .line:visible').count()) > 0 && (await page.locator('#actShow').isHidden()), 'Show annotations brings them back');

  await page.locator('#scrapList li', { hasText: 'plan-2' }).tap();
  await page.locator('#panelToggle').tap();
  check(await page.locator('.panel').isHidden(), 'the panel can be hidden');
  await page.waitForTimeout(300);
  const box = await page.locator('#canvas').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const tap = (dx, dy) => page.touchscreen.tap(cx + dx, cy + dy);

  await pickTool(page, 'wall');
  for (const [dx, dy] of [[-150, 100], [-100, 80], [-50, 100], [0, 60]]) await tap(dx, dy);
  await page.locator('#actBack').tap();
  if (shots) await page.screenshot({ path: `${shots}/phone-drawing.png` });
  await page.locator('#actFinish').tap();
  check((await lines()) === lines0 + 1 && /· 3 points/.test(await lineId()), 'draws a wall with Undo point and Finish');

  // Join ends stands in for Shift: start the next wall near the end of the first.
  await page.locator('#actSnap').tap();
  await page.waitForTimeout(600);
  await tap(-42, 108);
  await tap(20, 130);
  await page.locator('#actFinish').tap();
  check((await lines()) === lines0 + 1 && /· 4 points/.test(await lineId()), 'Join ends continues the wall');

  // Edit it: add a point, then drag it.
  await pickTool(page, 'select');
  await page.locator('#actAdd').tap();
  await tap(-15, 118);
  check(/· 5 points/.test(await lineId()), 'Add point adds one to the selected line');
  await page.locator('#undo').tap();
  await page.locator('#undo').tap();
  await page.locator('#redo').tap();
  check(/· 4 points/.test(await lineId()), 'undo and redo by tapping');
  if (shots) await page.screenshot({ path: `${shots}/phone-selected.png` });

  // Raw touches, for drags and pinches.
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([dx, dy], id) => ({ x: cx + dx, y: cy + dy, id })) });
  const handle = async () => {
    const b = await page.locator('#handles circle:not(.grab)').nth(1).boundingBox();
    return [b.x + b.width / 2 - cx, b.y + b.height / 2 - cy];
  };
  const [hx, hy] = await handle();
  await touch('touchStart', [hx + 10, hy + 8]); // beside the point: a finger is not exact
  for (const k of [10, 20, 30]) await touch('touchMove', [hx + 10, hy + 8 - k]);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  const [, hy2] = await handle();
  check(hy2 < hy - 12, 'drags a point with a finger beside it');

  // Move line: a drag on the line, also on its points, moves all of it. Then split at a tapped point.
  const all = () => page.locator('#handles circle:not(.grab)').evaluateAll((els) => els.map((c) => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))]));
  const same = (a, b, dx, dy) => a.length === b.length && a.every(([x, y], i) => Math.abs(b[i][0] - x - dx) < 2 && Math.abs(b[i][1] - y - dy) < 2);
  const a0 = await all();
  await page.locator('#actMove').tap();
  if (shots) await page.screenshot({ path: `${shots}/phone-move.png` });
  await touch('touchStart', [hx, hy2]);
  for (const k of [15, 30, 40]) await touch('touchMove', [hx, hy2 + k]);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  check(same(a0, await all(), 0, 40), 'Move line drags the whole line');
  // A second finger turns it into a pinch and puts the line back.
  await page.locator('#undo').tap();
  await page.waitForTimeout(100);
  await touch('touchStart', [hx, hy2]);
  await touch('touchMove', [hx, hy2 + 30]);
  await touch('touchStart', [hx, hy2 + 30], [hx + 60, hy2 - 60]);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  check(same(a0, await all(), 0, 0), 'a second finger puts the line back');
  await page.locator('#actMove').tap();
  await page.waitForTimeout(700);
  const nl = await lines();
  await tap(hx, hy2);
  await page.locator('#actSplit').tap();
  check((await lines()) === nl + 1, 'Split here splits at the tapped point');
  await page.locator('#undo').tap();
  check((await lines()) === nl, 'and undo joins it again');
  await page.waitForTimeout(100);

  // Select area: one finger draws the box, a drag inside moves the group, undo puts it back.
  await pickTool(page, 'area');
  await touch('touchStart', [-180, 30]);
  await touch('touchMove', [0, 90]);
  await touch('touchMove', [170, 180]);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  const n = await page.locator('#overlay .item.selected').count();
  check(n > 1, `a finger selects an area (${n} items)`);
  if (shots) await page.screenshot({ path: `${shots}/phone-area.png` });
  const gb = () => page.locator('#handles .group-box').boundingBox();
  const g0 = await gb();
  const inside = [g0.x + g0.width / 2 - cx, g0.y + g0.height / 2 - cy];
  await touch('touchStart', inside);
  for (const k of [15, 30]) await touch('touchMove', [inside[0], inside[1] - k]);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  check(Math.abs((await gb()).y - g0.y + 30) < 2, 'and moves it');
  await page.locator('#undo').tap();
  check(Math.abs((await gb()).y - g0.y) < 2, 'undo puts the group back');
  await page.waitForTimeout(700);
  await tap(a0[3][0] - a0[1][0] + hx, a0[3][1] - a0[1][1] + hy2); // the end of the wall, clear of the other lines
  check(/· 4 points/.test(await lineId()), 'a tap inside the group selects one item');
  await page.waitForTimeout(100);

  // A pinch that starts on a point zooms, and leaves the point where it was.
  const zoom = async () => parseFloat(await page.locator('#zoomLevel').textContent());
  // The point in image pixels, whatever the zoom.
  const at = () =>
    page.evaluate(() => {
      const c = document.querySelectorAll('#handles circle:not(.grab)')[1];
      const s = document.querySelector('#scan').getAttribute('width');
      return [c.getAttribute('cx') / s, c.getAttribute('cy') / s];
    });
  const z0 = await zoom(), p0 = await at();
  await touch('touchStart', [hx, hy2]);
  await touch('touchMove', [hx + 15, hy2 + 15]);
  await page.waitForTimeout(50);
  const pulled = await at();
  await touch('touchStart', [hx + 15, hy2 + 15], [hx + 75, hy2 - 85]);
  for (const k of [20, 40, 60]) await touch('touchMove', [hx + 15, hy2 + 15], [hx + 75 + k, hy2 - 85 - k]);
  await touch('touchEnd');
  await page.waitForTimeout(100);
  const p1 = await at();
  const off = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  check((await zoom()) > z0 * 1.2, 'a pinch starting on a point zooms');
  check(off(pulled, p0) > 1e-3 && off(p1, p0) < 1e-4, 'and puts the point back');

  // Labels near the edge: the box stays on screen, and OK keeps what was typed.
  await page.waitForTimeout(700); // right after a pinch the browser itself ignores a tap
  await pickTool(page, 'station');
  await tap(box.width / 2 - 6, -100);
  await page.waitForTimeout(100);
  check(await page.evaluate(() => document.activeElement?.id === 'stationInput'), 'tapping a station opens its label box, ready to type');
  const input = await page.locator('#stationInput').boundingBox();
  check(input.x + input.width <= box.x + box.width, 'the label box stays inside the drawing area');
  await page.locator('#stationInput').fill('T1');
  const st0 = await page.locator('#overlay .station').count();
  await page.locator('#actFinish').tap();
  check((await page.locator('#overlay .station').count()) === st0 + 1, 'Finish adds the typed station');

  // A shot opens the panel, since its form is there.
  await pickTool(page, 'shot');
  await tap(-100, -60);
  await tap(60, -30);
  await page.waitForTimeout(100);
  check(await page.evaluate(() => document.activeElement?.id === 'shotLength'), 'and its first field is ready to type');
  check(await page.locator('#shotLength').isVisible(), 'boxing a shot opens the hidden panel at its form');
  if (shots) await page.screenshot({ path: `${shots}/phone-shot.png` });

  await page.locator('#menuToggle').tap();
  check(await page.locator('#open').isVisible(), 'the menu shows the open buttons');
  if (shots) await page.screenshot({ path: `${shots}/phone-menu.png` });

  // Over plain http there is no crypto.subtle: a new scan still opens.
  await page.addInitScript(() => Object.defineProperty(crypto, 'subtle', { value: undefined }));
  page.on('dialog', (d) => d.accept());
  await page.goto('http://localhost:5197/');
  await page.setInputFiles('#openInput', `${repo}/samples/surveys/CI124_knee_print/pages/book37-page10.jpg`);
  await page.waitForFunction(() => /book37-page10/.test(document.querySelector('#docName').textContent));
  check(true, 'opens a scan without crypto.subtle');

  // A hosted copy with storage: Save keeps the sketch, and it is there after a reload.
  const hosted = await ctx.newPage();
  hosted.on('pageerror', (e) => errors.push(e.message));
  hosted.on('dialog', (d) => d.accept());
  const stored = new Map();
  let down = false;
  await hosted.exposeFunction('dbGet', (k) => (down ? Promise.reject(new Error('down')) : stored.get(k) ?? null));
  await hosted.exposeFunction('dbSet', (k, v) => void stored.set(k, v));
  await hosted.addInitScript(() => {
    const doc = (k) => ({
      onSnapshot: (next, error) => {
        const snap = (d, fromCache) => next({ exists: !!d, data: () => d ?? undefined, metadata: { fromCache, hasPendingWrites: false } });
        snap(null, true); // an unconfirmed answer first, which must not count
        window.dbGet(k).then((d) => snap(d, false), error);
        return () => {};
      },
      set: (v) => window.dbSet(k, v),
    });
    window.claude = { use: async (name) => (name === 'db' ? { doc } : null) };
  });
  await hosted.route('http://localhost:5197/', async (route) => {
    const res = await route.fetch();
    const metas = `<meta name="cavemap-files" content="/@fs${repo}/editor/examples/local-demo.scraps.json"><meta name="cavemap-store" content="db">`;
    await route.fulfill({ response: res, body: (await res.text()).replace('<title>', metas + '<title>') });
  });
  const open = async () => {
    await hosted.goto('http://localhost:5197/');
    await hosted.waitForSelector('#overlay .line', { state: 'attached' });
    return hosted.locator('#overlay .line').count();
  };
  const n1 = await open();
  const draw = async (dy) => {
    await pickTool(hosted, 'wall');
    await hosted.touchscreen.tap(150, 200 + dy);
    await hosted.touchscreen.tap(200, 210 + dy);
    await hosted.locator('#actFinish').tap();
  };
  await draw(0);
  await hosted.locator('#save').tap();
  await hosted.waitForFunction(() => /^Saved/.test(document.querySelector('#warnings').textContent));
  check(stored.size === 1 && (await open()) === n1 + 1, 'a hosted copy saves, and opens the saved sketch after a reload');
  // Saved elsewhere meanwhile: asks before replacing it.
  const [key] = stored.keys();
  stored.set(key, { ...stored.get(key), savedAt: 'elsewhere' });
  await draw(40);
  await hosted.locator('#save').tap();
  await hosted.locator('#banner button', { hasText: 'Cancel' }).tap();
  check(stored.get(key).savedAt === 'elsewhere' && (await hosted.locator('#docName.dirty').count()) === 1, 'it asks before replacing a newer copy, and Cancel keeps both');
  down = true;
  await hosted.locator('#save').tap();
  await hosted.waitForFunction(() => /^Not saved/.test(document.querySelector('#warnings').textContent));
  check((await hosted.locator('#docName.dirty').count()) === 1, 'a failed save says so and keeps the changes');
  await open();
  check(await hosted.locator('#save').isHidden(), 'without an answer from the storage, Save is off');
  check(!errors.length, `no page errors ${errors.join(' ')}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
