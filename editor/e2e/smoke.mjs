// Browser smoke test: open the Book 37 scraps file, draw walls, a cross-section cut and stations, edit, undo, save.
// Run with `npm run e2e`. Set PW_CHROMIUM to a Chromium binary if Playwright's own isn't installed.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..').replace(/\\/g, '/');
const out = process.argv[2]; // optional: where to write the saved file
const shotsPng = process.env.SHOTS_PNG; // optional: screenshot of the survey shots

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
  await page.goto(`http://localhost:5199/?file=/@fs${repo}/samples/surveys/CI124_knee_print/scraps/book37-page10.scraps.json`);
  await page.waitForSelector('#overlay .line');
  const lines0 = await page.locator('#overlay .line').count();
  check(lines0 > 20, `opens Book 37 with ${lines0} lines drawn`);

  // A hosting page in dark mode sets a dark scheme on the root: text stays dark on our light controls.
  await page.evaluate(() => (document.documentElement.style.colorScheme = 'dark'));
  const light = await page.evaluate(() => [...document.querySelectorAll('button:not(#actFinish), input, select, textarea')].filter((el) => /^rgba?\(255, 255, 255/.test(getComputedStyle(el).color)).length);
  check(light === 0, `no white text on buttons and fields in dark mode (${light})`);
  await page.evaluate(() => (document.documentElement.style.colorScheme = ''));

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

  // H hides everything drawn over the scan, also halfway through a line, and keeps that line.
  await page.mouse.click(cx - 150, cy + 200);
  await page.mouse.click(cx - 100, cy + 200);
  const drawn = () => page.evaluate(() => ['overlay', 'draft', 'handles'].map((id) => getComputedStyle(document.getElementById(id).firstElementChild ?? document.getElementById(id)).visibility).join());
  await page.keyboard.press('h');
  check((await drawn()) === 'hidden,hidden,hidden' && (await page.locator('#scan').isVisible()), 'H hides the annotations, not the scan');
  await page.mouse.click(cx - 50, cy + 200);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  check((await page.locator('#overlay .line').count()) === lines0 + 1, 'nothing is drawn or deleted while they are hidden');
  await page.keyboard.press('h');
  check((await drawn()) === 'visible,visible,visible' && (await page.locator('#draft circle').count()) === 2, 'H shows them again, with the unfinished line');
  await page.keyboard.press('Escape');
  await page.locator('#toggleAnnotations').click();
  check((await drawn()).startsWith('hidden') && (await page.locator('#toggleAnnotations').textContent()) === 'Show annotations', 'the button hides them too');
  await page.keyboard.press('Control+z');
  check((await drawn()).startsWith('visible') && (await page.locator('#overlay .line').count()) === lines0, 'undo shows them again');
  await page.keyboard.press('Control+y');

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

  // Drag the line itself: all of it moves, the view does not.
  const centers = async () => (await page.locator('#handles circle').evaluateAll((els) => els.map((c) => c.getBoundingClientRect()).map((r) => [r.x + r.width / 2, r.y + r.height / 2])));
  const view = () => page.locator('#view').getAttribute('transform');
  const drag = async ([x, y], dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(50);
  };
  const shifted = (a, b, dx, dy) => a.length === b.length && a.every(([x, y], i) => Math.abs(b[i][0] - x - dx) < 2 && Math.abs(b[i][1] - y - dy) < 2);
  const middle = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const c0 = await centers(), v0 = await view();
  await drag(middle(c0), 40, 25);
  const c1 = await centers();
  check(shifted(c0, c1, 40, 25) && (await view()) === v0, 'dragging the selected line moves all of it, not the view');
  await page.keyboard.down('Control');
  await drag(c1[1], -40, -25);
  check(shifted(c1, await centers(), -40, -25), 'Ctrl+drag on a point moves the whole line');
  await page.mouse.click(...c0[1]);
  await page.keyboard.up('Control');
  check((await handles.count()) === 3, 'Ctrl+click on a point keeps the line selected');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  check(shifted(c0, await centers(), 0, 0), 'each move is one undo step');

  // Split it at its middle point with /, then undo.
  const beforeSplit = await page.locator('#overlay .line').count();
  await page.mouse.click(...c0[0]);
  check(await page.locator('#splitLine').isDisabled(), 'an end point can not be split at');
  await page.mouse.click(...c0[1]);
  check(/splits the line here/.test(await page.locator('#hint').textContent()), 'selecting a point says how to split');
  if (process.env.SPLIT_PNG) await page.screenshot({ path: process.env.SPLIT_PNG + '-1.png' });
  await page.keyboard.press('/');
  check((await page.locator('#overlay .line').count()) === beforeSplit + 1 && (await handles.count()) === 2, '/ splits the line at the point');
  if (process.env.SPLIT_PNG) {
    await drag(middle(await centers()), -30, -50);
    await page.screenshot({ path: process.env.SPLIT_PNG + '-2.png' });
    await page.keyboard.press('Control+z');
  }
  await page.keyboard.press('Control+z');
  check((await page.locator('#overlay .line').count()) === beforeSplit && (await handles.count()) === 3, 'undo puts it back together');

  // A line that is not selected stays put: the drag pans.
  await page.keyboard.press('Escape');
  await drag(middle(c0), 30, 0);
  check((await view()) !== v0, 'dragging a line that is not selected pans');
  await drag([cx + 300, cy + 200], -30, 0);

  // Select an area: a box around the wall and a second one, moved and deleted together.
  await page.keyboard.press('w');
  await page.waitForTimeout(600);
  await page.mouse.click(cx - 140, cy - 130);
  await page.mouse.click(cx - 100, cy - 140);
  await page.keyboard.press('Enter');
  await page.keyboard.press('q');
  const v1 = await view();
  const selected = () => page.locator('#overlay .item.selected').count();
  await page.mouse.move(cx - 165, cy - 160);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy - 40, { steps: 5 });
  check((await page.locator('#draft .select-box').count()) === 1, 'the Area tool draws a box');
  await page.mouse.up();
  const groupN = await selected();
  check(groupN >= 2 && (await view()) === v1 && (await page.locator('#groupSection').isVisible()), `and selects what is inside (${await page.locator('#groupCount').textContent()})`);
  if (process.env.AREA_PNG) await page.screenshot({ path: process.env.AREA_PNG });
  const gb = async () => { const b = await page.locator('#handles .group-box').boundingBox(); return [b.x, b.y]; };
  const g0 = await gb();
  const paths = () => page.locator('#overlay .item.selected').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => [r.x, r.y]));
  const q0 = await paths();
  await drag([g0[0] + 5, g0[1] + 5], 30, 40);
  check(shifted([g0], [await gb()], 30, 40) && shifted(q0, await paths(), 30, 40) && (await view()) === v1, 'dragging inside the group box moves all of them');
  await page.keyboard.press('Control+z');
  check(shifted(q0, await paths(), 0, 0) && (await selected()) === groupN, 'one undo puts them all back');
  await page.keyboard.down('Shift');
  await page.mouse.click(cx - 120, cy - 135);
  check((await selected()) === groupN - 1, 'Shift+click takes one out');
  await page.mouse.click(cx - 120, cy - 135);
  await page.keyboard.up('Shift');
  check((await selected()) === groupN, 'and adds it again');
  const nAll = await page.locator('#overlay .item').count();
  await page.keyboard.press('Delete');
  check((await page.locator('#overlay .item').count()) === nAll - groupN, 'Delete removes the group');
  await page.keyboard.press('Control+z'); // the delete
  await page.keyboard.press('Control+z'); // the second wall
  await page.keyboard.press('Escape');
  await page.keyboard.down('Shift');
  await drag([cx - 165, cy - 160], 245, 120);
  await page.keyboard.up('Shift');
  check((await selected()) === groupN - 1, 'Shift+drag with Select draws a box too');
  await page.keyboard.press('Escape');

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

  // A cross-section cut: two clicks across the passage, a third on the side it looks towards.
  await page.keyboard.press('Escape');
  await page.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await page.waitForTimeout(300);
  const cuts0 = await page.locator('#overlay .cut').count();
  await page.keyboard.press('x');
  await page.waitForTimeout(600);
  await page.mouse.click(cx + 150, cy - 150);
  await page.mouse.click(cx + 250, cy - 150);
  await page.mouse.move(cx + 200, cy - 200, { steps: 3 });
  check((await page.locator('#draft .cut').count()) === 1, 'the cut follows the pointer to show which way it looks');
  await page.mouse.click(cx + 200, cy - 200);
  check((await page.locator('#overlay .cut').count()) === cuts0 + 1, 'adds a cut');
  check((await page.locator('#scrapList li.active').textContent()).includes('xs-9'), 'makes and activates its cross section xs-9');
  check((await page.locator('#overlay .cut.linked[data-id="cut-9"]').count()) === 1, 'the cut of the active section is highlighted');
  check((await page.locator('#scrapCuts button').textContent()) === 'cut-9 in plan-2', 'the section panel names its cut');
  check(await page.locator('#tools button[data-tool="wall"]').evaluate((b) => b.classList.contains('on')), 'switches to the Wall tool for the outline');
  await page.waitForTimeout(600);
  for (const [dx, dy] of [[300, -260], [360, -260], [360, -220], [300, -220], [300, -260]]) await page.mouse.click(cx + dx, cy + dy);
  check(/xs-9-w1 · 4 points/.test(await page.locator('#lineId').textContent()), 'draws the outline in xs-9');

  // Select the cut, flip it, and jump to its section with a double-click.
  await page.keyboard.press('v');
  await page.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await page.waitForTimeout(600);
  // The screen position of the middle of the cut line.
  const cutMiddle = () =>
    page.evaluate(() => {
      const el = document.querySelector('#overlay .cut[data-id="cut-9"] path.hit');
      const [x0, y0, x1, y1] = el.getAttribute('d').match(/-?[\d.]+/g).map(Number);
      const m = new DOMPoint((x0 + x1) / 2, (y0 + y1) / 2).matrixTransform(el.getScreenCTM());
      return [m.x, m.y];
    });
  const [mx, my] = await cutMiddle();
  await page.mouse.click(mx, my);
  check(!(await page.locator('#cutSection').isHidden()) && (await page.locator('#cutTarget').inputValue()) === 'xs-9', 'clicking a cut selects it and shows its section');
  check((await page.locator('#handles circle').count()) === 2, 'a selected cut shows handles on its two ends');
  const end = await page.locator('#handles circle').nth(1).boundingBox();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2 + 25, end.y + end.height / 2 + 20, { steps: 5 });
  await page.mouse.up();
  const end2 = await page.locator('#handles circle').nth(1).boundingBox();
  check(Math.abs(end2.x - end.x - 25) < 3 && Math.abs(end2.y - end.y - 20) < 3, 'drags a cut end');
  await page.keyboard.press('r');
  check(/looks right/.test(await page.locator('#cutId').textContent()), 'R flips the side the cut looks towards');
  await page.waitForTimeout(600);
  const [mx2, my2] = await cutMiddle();
  await page.mouse.click(mx2, my2);
  await page.mouse.click(mx2, my2);
  check((await page.locator('#scrapList li.active').textContent()).includes('xs-9'), 'double-clicking a selected cut goes to its section');

  // Stations: click the mark, then the number, then type the label.
  await page.keyboard.press('Escape');
  await page.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await page.waitForTimeout(400);
  check((await page.locator('#overlay .station.uncertain').count()) === 0 && (await page.locator('#uncertainNext').isHidden()), 'nothing is flagged uncertain');
  await page.locator('#scrapList li', { hasText: 'plan-2' }).click();
  await page.waitForTimeout(400);
  const st0 = await page.locator('#overlay .station').count();
  check(st0 === 24, `the Book 37 file has its 24 stations (${st0})`);
  await page.keyboard.press('s');
  await page.waitForTimeout(600);
  await page.mouse.click(cx - 300, cy + 100);
  check(await page.locator('#stationInput').isVisible(), 'one click on the mark opens the label box');
  await page.keyboard.type('CI131');
  await page.keyboard.press('Enter');
  check((await page.locator('#overlay .station').count()) === st0 + 1, 'adds a station');
  await page.waitForTimeout(600);
  await page.mouse.click(cx - 200, cy + 100);
  check((await page.locator('#stationInput').inputValue()) === 'CI132', 'suggests the next station');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('132');
  await page.keyboard.press('Enter');
  check((await page.locator('#overlay .station').count()) === st0 + 2, 'adds a second station');
  await page.keyboard.press('v');
  await page.waitForTimeout(600);
  await page.mouse.click(cx - 200, cy + 100);
  check((await page.locator('#stationName').inputValue()) === 'CI132', 'a bare number takes the letters of the last station');
  check((await page.locator('#handles circle.unset').count()) === 1, 'a station without a label position shows a dashed label handle');
  // Drag the label handle onto the number.
  const lh = await page.locator('#handles circle.unset').boundingBox();
  await page.mouse.move(lh.x + lh.width / 2, lh.y + lh.height / 2);
  await page.mouse.down();
  await page.mouse.move(cx - 170, cy + 70, { steps: 4 });
  await page.mouse.up();
  check((await page.locator('#handles circle.unset').count()) === 0 && (await page.locator('#stationPlaceLabel').textContent()) === 'Move label', 'dragging the label handle sets the label position');
  const mark = await page.locator('#handles circle').first().boundingBox();
  await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await page.mouse.down();
  await page.mouse.move(mark.x + mark.width / 2 + 20, mark.y + mark.height / 2, { steps: 4 });
  await page.mouse.up();
  check(Math.abs((await page.locator('#handles circle').first().boundingBox()).x - mark.x - 20) < 3, 'drags a station mark');
  // Place label: the next click sets it, for the first station.
  await page.waitForTimeout(600);
  await page.mouse.click(cx - 300, cy + 100);
  await page.locator('#stationPlaceLabel').click();
  await page.mouse.click(cx - 330, cy + 70);
  check((await page.locator('#handles circle.unset').count()) === 0, 'Place label then a click sets the label position');

  // Text labels: click the middle of the writing, type it.
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await page.waitForTimeout(600);
  const points0 = await page.locator('#overlay .point').count();
  await page.mouse.click(cx + 100, cy + 200);
  check(await page.locator('#textInput').isVisible(), 'the Text tool opens a box at the click');
  await page.keyboard.type('Too low');
  await page.keyboard.press('Enter');
  check((await page.locator('#overlay .point').count()) === points0 + 1, 'adds a text label');
  await page.keyboard.press('v');
  await page.waitForTimeout(600);
  await page.mouse.click(cx + 100, cy + 200);
  check((await page.locator('#pointText').inputValue()) === 'Too low', 'clicking a label selects it');
  await page.locator('#pointAngle').fill('90');
  await page.locator('#pointAngle').press('Enter');
  await page.locator('#pointSize').selectOption('l');
  check((await page.locator('#overlay .point.selected').getAttribute('transform')).includes('rotate(90)'), 'turns the label');

  // Scale bar and north arrow: two clicks each, from image coordinates.
  await page.evaluate(() => document.activeElement?.blur()); // leave the panel field
  await page.keyboard.press('Escape');
  await page.keyboard.press('0'); // fit the page, so the scale bar at the top is in view
  await page.waitForTimeout(300);
  const toScreen = (x, y) =>
    page.evaluate(([x, y]) => {
      const scan = document.getElementById('scan');
      const s = Number(scan.getAttribute('width')) / 2880;
      const m = new DOMPoint(x * s, y * s).matrixTransform(document.getElementById('view').getScreenCTM());
      return [m.x, m.y];
    }, [x, y]);
  await page.keyboard.press('m');
  await page.waitForTimeout(600);
  await page.mouse.click(...(await toScreen(1577, 212)));
  await page.mouse.click(...(await toScreen(1765, 212)));
  check(await page.locator('#lengthInput').isVisible(), 'the Scale tool asks for the bar length');
  await page.keyboard.type('5 m');
  await page.keyboard.press('Enter');
  const ppm = Number(/([\d.]+) px\/m/.exec(await page.locator('#calScale').textContent())?.[1]);
  check(Math.abs(ppm - 37.6) < 1, `measures the scale (${ppm} px/m, 37.6 expected)`);
  check((await page.locator('#overlay .calibration.scale').count()) === 1, 'draws the scale bar');
  await page.keyboard.press('n');
  await page.waitForTimeout(600);
  await page.mouse.click(...(await toScreen(2700, 500)));
  await page.mouse.click(...(await toScreen(2712, 300))); // a little off: snaps to the page grid
  const north = Number(await page.locator('#calNorth').inputValue());
  check(north === 0, `north snaps to the page grid (${north}°)`);

  // Survey shots: box the row, type it in the panel; Tab to the next field, Enter when done.
  await page.keyboard.press('d');
  await page.waitForTimeout(600);
  await page.mouse.click(...(await toScreen(85, 612)));
  await page.mouse.click(...(await toScreen(930, 676)));
  const shots0 = await page.locator('#shotList li').count();
  check(shots0 === 23, `the Book 37 file has its 22 shots, plus the new one (${shots0})`);
  check((await page.locator('#shotFrom').inputValue()) === 'CI143' && (await page.evaluate(() => document.activeElement?.id)) === 'shotLength', 'a new shot starts where the last one ended, at the distance');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  for (const v of ['CI124', '125', '8,10', '134', '+23']) {
    await page.keyboard.type(v);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Enter');
  await page.mouse.click(...(await toScreen(85, 680)));
  await page.mouse.click(...(await toScreen(930, 752)));
  check((await page.locator('#shotFrom').inputValue()) === 'CI125', 'the next shot follows the one just typed');
  await page.keyboard.press('Shift+Tab'); // back to To: this row goes to CV58, not CI126
  await page.keyboard.type('CV58');
  for (const v of ['5,52', '44', '+47']) {
    await page.keyboard.press('Tab');
    await page.keyboard.type(v);
  }
  await page.keyboard.press('Enter');
  check((await page.locator('#overlay .shot').count()) === 24, 'draws the new shot boxes');
  const rows = (await page.locator('#shotList li').allTextContents()).slice(22);
  check(rows[0] === 'CI124 → CI125  8.1 m  134°  +23°' && rows[1] === 'CI125 → CV58  5.52 m  44°  +47°', `lists the shots (${rows.join(' | ')})`);
  await page.keyboard.press('v');
  await page.mouse.click(...(await toScreen(500, 603)));
  check((await page.locator('#shotId').textContent()) === 'shot-3', 'clicking a box selects its shot');
  if (shotsPng) {
    await page.locator('#shotList li').first().click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: shotsPng });
  }

  // Page number, with the box for a number on the second page.
  check((await page.locator('#pageNumber').inputValue()) === '37-17' && (await page.locator('#pageSecond').isChecked()), 'shows the page number on the second page');
  await page.locator('#pageSecond').uncheck();
  await page.locator('#pageNumber').fill('37-16');
  await page.locator('#pageNumber').press('Tab');

  // Survey info: one per file, filled in from the panel, boxed with two clicks.
  check((await page.locator('#infoTitle').inputValue()) === 'Calenturas: Knee Print Passage', 'shows the survey info');
  check((await page.locator('#overlay .info').count()) === 1, 'draws the survey info box');
  await page.locator('#infoDate').fill('5/30/95');
  await page.locator('#infoDate').press('Tab');
  check((await page.locator('#infoDate').inputValue()) === '1995-05-30', 'reads a month-first date');
  await page.locator('#infoTeam').fill('SK: B. Luke\nInst: C. Sawas\nCh: J. Horton\nBk: A. Person');
  await page.locator('#infoNotes').click();
  check((await page.locator('#infoTeam').inputValue()).endsWith('A. Person: book'), 'reads the team with abbreviated roles');
  await page.locator('#infoBox').click();
  await page.mouse.click(...(await toScreen(300, 170)));
  await page.mouse.click(...(await toScreen(1400, 380)));
  check((await page.evaluate(() => document.activeElement?.id)) === 'infoTitle', 'boxing the survey info goes to its fields');
  check((await page.locator('#handles circle').count()) === 2, 'the survey info box is selected with corner handles');
  if (process.env.INFO_PNG) {
    await page.evaluate(() => document.activeElement?.blur());
    await page.screenshot({ path: process.env.INFO_PNG });
  }

  // Which way a shot runs in the profile.
  await page.locator('#shotList li').first().click();
  check((await page.locator('#shotExtend').inputValue()) === 'vertical', 'shows which way a shot runs in the profile');
  await page.locator('#shotExtend').selectOption('left');
  check((await page.locator('#shotList li').first().textContent()).endsWith('←'), 'sets it from the panel');

  // Save.
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.__saved);
  const saved = JSON.parse(await page.evaluate(() => window.__saved));
  const plan2 = saved.scraps.find((s) => s.id === 'plan-2');
  const added = plan2.lines.filter((l) => l.meta?.tool?.startsWith('editor/'));
  check(added.length >= 2 && added.some((l) => l.closed) && added.some((l) => !l.closed), 'saved file has the open and the closed wall, marked manual');
  const cut9 = plan2.cuts?.find((c) => c.id === 'cut-9');
  const xs9 = saved.scraps.find((s) => s.id === 'xs-9');
  check(cut9?.section === 'xs-9' && cut9.look === 'right' && xs9?.projection === 'cross-section' && xs9.lines?.[0]?.closed, 'saved file has the cut and its linked section with the outline');
  const sts = (plan2.stations ?? []).slice(-2);
  check(sts.length === 2 && sts[0].name === 'CI131' && sts[0].label_at?.length === 2 && sts[1].name === 'CI132' && sts[1].label_text === '132' && sts[1].label_at?.length === 2, 'saved file has both stations with their label positions');
  const lab = plan2.points?.find((p) => p.type === 'label' && p.text === 'Too low');
  check(lab?.orientation_deg === 90 && lab.size === 'l', 'saved file has the label with its angle and size');
  const cal = saved.page.calibration?.find((c) => c.image === 'scan');
  check(cal?.px_per_m > 36 && cal.scale_bar?.length === 5 && cal.north_arrow && typeof cal.north_deg === 'number', 'saved file has the scale and north');
  const shots = (saved.survey?.shots ?? []).slice(22);
  check(shots.length === 2 && shots[0].from === 'CI124' && shots[0].length === 8.1 && shots[1].to === 'CV58' && shots[1].source?.bbox?.length === 4, 'saved file has the shots with their boxes');
  check(saved.page.number === '37-16' && saved.page.number_on_second_page === undefined, 'saved file has the page number on the first page');
  const info = saved.survey_info;
  check(info?.date === '1995-05-30' && info.team?.length === 4 && info.team[3].roles?.[0] === 'book' && info.source?.bbox?.[0] === 300, 'saved file has the survey info');
  check(/Saved/.test(await page.locator('#warnings').textContent()), 'reports the save');

  // A profile page: Book 37 page 11, with the up direction set by hand.
  page.on('dialog', (d) => d.accept());
  await page.goto(`http://localhost:5199/?file=/@fs${repo}/samples/surveys/CI124_knee_print/scraps/book37-page11.scraps.json`);
  await page.waitForSelector('#overlay .line');
  check((await page.locator('#overlay .direction-arrow').count()) === 3, 'draws an up arrow on each profile');
  await page.locator('#scrapList li', { hasText: 'extended-1' }).click();
  await page.waitForTimeout(300);
  if (process.env.PROFILE_PNG) {
    await page.keyboard.press('0');
    await page.screenshot({ path: process.env.PROFILE_PNG });
  }
  check((await page.locator('#scrapDir').inputValue()) === '0.7', 'the scrap panel shows up');
  await page.keyboard.press('u');
  await page.mouse.click(cx, cy);
  await page.keyboard.down('Alt');
  await page.mouse.click(cx + 100, cy);
  await page.keyboard.up('Alt');
  check((await page.locator('#scrapDir').inputValue()) === '90', 'the Up tool sets the up direction');
  await page.locator('#scrapProjection').selectOption('plan');
  check((await page.locator('#scrapDirName').textContent()) === 'North' && (await page.locator('#scrapDir').inputValue()) === '', 'a plan has north instead of up, not set yet');
  await page.keyboard.press('u');
  await page.mouse.click(cx, cy);
  await page.mouse.click(cx + 5, cy - 100);
  const planNorth = await page.locator('#scrapDir').inputValue();
  check(Number(planNorth) > 0 && Number(planNorth) < 1.5, `the Up tool sets a plan's north along the grid (${planNorth})`);
  await page.locator('#scrapProjection').selectOption('cross-section');
  check(!(await page.locator('#scrapDirRow').isVisible()), 'a cross section has neither');

  // Scraps without a scan: drawn on sheets, edited, and saved in metres.
  await page.goto(`http://localhost:5199/?file=/@fs${repo}/editor/examples/local-demo.scraps.json`);
  await page.waitForSelector('#overlay .sheet');
  check((await page.locator('#overlay .sheet').count()) === 2 && (await page.locator('#overlay .line').count()) === 4, 'draws scraps without a scan, each on a sheet');
  await page.locator('#scrapList li', { hasText: 'demo-plan' }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press('w');
  await page.mouse.click(cx, cy);
  await page.mouse.click(cx + 60, cy);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => /"demo-plan-w1"/.test(window.__saved ?? ''));
  const local = JSON.parse(await page.evaluate(() => window.__saved));
  const demo = JSON.parse(readFileSync(resolve(here, '../examples/local-demo.scraps.json'), 'utf8'));
  const newWall = local.scraps[0].lines.pop();
  check(newWall.points.every(([x, y]) => x > 0 && x < 6 && y > -1 && y < 3), `the new wall is saved in metres (${JSON.stringify(newWall.points)})`);
  check(JSON.stringify(local.scraps[0].lines) === JSON.stringify(demo.scraps[0].lines) && JSON.stringify(local.scraps[1]) === JSON.stringify(demo.scraps[1]), 'everything else is saved unchanged');
  check(!errors.length, `no page errors ${errors.join(' ')}`);
  if (out) writeFileSync(out, await page.evaluate(() => window.__saved));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
