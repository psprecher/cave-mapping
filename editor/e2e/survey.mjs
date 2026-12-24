// Browser test: open a survey file, look at its line plots, edit its survey info, undo and save.
// Run with `npm run e2e:survey`.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..').replace(/\\/g, '/');
const path = `${repo}/editor/examples/loop-demo.survey.json`;
const original = readFileSync(path, 'utf8');
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

const server = await createServer({ root: resolve(here, '..'), server: { port: 5196, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.showSaveFilePicker = async ({ suggestedName }) => ({
      name: suggestedName,
      createWritable: async () => ({ write: async (t) => (window.__saved = t), close: async () => {} }),
    });
  });
  const saved = () => page.evaluate(() => window.__saved);
  const save = async () => {
    await page.evaluate(() => (window.__saved = undefined));
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => window.__saved);
    return saved();
  };
  const dirty = () => page.locator('#docName.dirty').count();
  await page.goto(`http://localhost:5196/?file=/@fs${path}`);
  await page.waitForSelector('#overlay .plot');

  // The plots.
  const legs = (plot) => page.locator(`[data-plot=${plot}] .plot-leg`).count();
  check((await legs('plan')) === 5 && (await legs('profile')) === 4, 'draws the plan and the profile, which leaves out the ignored leg');
  check((await page.locator('[data-plot=plan] .plot-splay').count()) === 2, 'draws the splays');
  check(/42\.0 m/.test(await page.locator('#plotStats').textContent()) && /worst misses by \d/.test(await page.locator('#plotStats').textContent()), 'sums up the length and the loop');
  check(!(await page.locator('#tools').isVisible()) && !(await page.locator('#scrapsSection').isVisible()), 'hides the drawing tools');
  await page.locator('#plotSplays').uncheck();
  check((await page.locator('.plot-splay').count()) === 0, 'Splays off hides them');
  await page.locator('#plotSplays').check();

  // Selecting a shot or station marks it in both plots.
  const middle = async (sel) => {
    const b = await page.locator(sel).boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  await page.mouse.click(...(await middle('[data-plot=plan] [data-shot=s2] path:not(.hit)')));
  check((await page.locator('.plot-leg.selected').count()) === 2 && /A2 → A3/.test(await page.locator('#plotItem').textContent()), 'a click selects a shot in both plots');
  await page.mouse.click(...(await middle('[data-plot=profile] [data-station=A1] circle')));
  check(/entrance/.test(await page.locator('#plotItem').textContent()) && /Bolt/.test(await page.locator('#plotItem').textContent()), 'and a station, with its flags and comment');
  await page.keyboard.press('Escape');
  check(!(await page.locator('#plotItemSection').isVisible()), 'Esc clears the selection');
  await page.keyboard.press('w');
  check(!(await page.locator('#hint').isVisible()), 'tool keys do nothing');

  // One plot at a time.
  await page.locator('#plotViews [data-view=profile]').click();
  check((await page.locator('.plot').count()) === 1 && (await page.locator('[data-plot=profile]').count()) === 1, 'shows just the profile');
  await page.locator('#plotViews [data-view=both]').click();

  // Unchanged, it is saved as it was.
  check((await save()) === original, 'an unchanged file is saved byte for byte');

  // Edit every field, going from one to the next with Tab.
  await page.locator('#svTitle').fill('North passage');
  await page.locator('#svTitle').press('Tab');
  check((await page.evaluate(() => document.activeElement.id)) === 'svId', 'Tab goes to the next field');
  for (const [id, value] of [['svDate', '5/29/95'], ['svTeam', 'SK: B. Luke\nJ. Horton (tape, bk)'], ['svNotes', 'High water.'], ['svDeclination', '-3,5']]) {
    await page.locator(`#${id}`).fill(value);
    await page.locator(`#${id}`).press('Tab');
  }
  check((await page.locator('#svDate').inputValue()) === '1995-05-29' && (await page.locator('#svDeclination').inputValue()) === '-3.5', 'shows the date and declination as understood');
  check((await page.locator('.direction-arrow text').textContent()) === 'N', 'with a declination, the plan is drawn to true north');
  const width = await page.locator('#plotStats').textContent();
  await page.locator('#svLength').selectOption('ft');
  check(/42\.0 ft/.test(await page.locator('#plotStats').textContent()) && width !== (await page.locator('#plotStats').textContent()), 'changing the unit does not convert the numbers');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => /North passage/.test(window.__saved ?? ''));
  const sv = JSON.parse(await saved()).surveys[0];
  check(sv.title === 'North passage' && sv.date === '1995-05-29' && sv.notes === 'High water.' && sv.declination.value === -3.5 && sv.units.length === 'ft', 'saves the fields');
  check(JSON.stringify(sv.team) === JSON.stringify([{ name: 'B. Luke', roles: ['sketch'] }, { name: 'J. Horton', roles: ['tape', 'book'] }]), 'and the team');
  check(JSON.stringify(sv.shots) === JSON.stringify(JSON.parse(original).surveys[0].shots) && !(await dirty()), 'and leaves the shots alone');

  // A bad value is not taken.
  await page.locator('#svDate').fill('last May');
  await page.locator('#svDate').press('Enter');
  check((await page.locator('#svDate').inputValue()) === '1995-05-29' && /as written/.test(await page.locator('#warnings').textContent()) && !(await dirty()), 'refuses a date it cannot read');

  // Undo.
  await page.locator('#undo').click();
  check((await page.locator('#svLength').inputValue()) === 'm' && (await dirty()) === 1, 'undo brings back the unit');
  await page.locator('#redo').click();
  check((await page.locator('#svLength').inputValue()) === 'ft' && !(await dirty()), 'redo is back at the saved file');

  // A sketch takes its place, and the other way around, from the same button.
  const pick = (p) => page.evaluate(({ name, text }) => {
    window.showOpenFilePicker = async () => [{ kind: 'file', name, getFile: async () => new File([text], name) }];
  }, { name: p.split('/').pop(), text: readFileSync(p, 'utf8') });
  await pick(`${repo}/editor/examples/local-demo.scraps.json`);
  await page.locator('#openScraps').click();
  await page.waitForSelector('#overlay .line');
  check((await page.locator('#tools').isVisible()) && !(await page.locator('#svSection').isVisible()) && !(await page.locator('.plot').count()), 'opening a sketch brings the tools back');
  await page.keyboard.press('w');
  await pick(path);
  await page.locator('#openScraps').click();
  await page.waitForSelector('#overlay .plot');
  check(!(await page.locator('#overlay .line').count()) && !(await page.locator('#stage.drawing').count()) && !(await page.locator('#infoSection').isVisible()), 'and opening a survey puts the sketch away');

  // A phone: the drawing keeps its place above the panel.
  await page.setViewportSize({ width: 390, height: 844 });
  const [stage, panel] = [await page.locator('#stage').boundingBox(), await page.locator('.panel').boundingBox()];
  check(stage.width === 390 && stage.height > 400 && panel.y >= stage.y + stage.height && panel.width === 390, 'fits a phone');
  if (process.env.SURVEY_PHONE_PNG) {
    await page.locator('#zoomFit').click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: process.env.SURVEY_PHONE_PNG });
  }
  check(!errors.length, `no page errors ${errors.join(' ')}`);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
