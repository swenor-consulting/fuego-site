// Optional browser regression test. Uses local files and never publishes test scores.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const policy = fs.readFileSync(path.join(root, '_headers'), 'utf8')
  .match(/Content-Security-Policy: (.+)/)[1];
const data = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json')));
// Deliberately independent of the latest hardware availability and benchmark scores.
function fixture(topology, replyMs) {
  const timing = {replyMs, firstTokenMs: 100, decode: '50', promptTokens: 128, cachedTokens: 0};
  const inputSizes = Object.fromEntries([1024, 8192, 32768].map(promptTokens =>
    [promptTokens, {fresh: {...timing, promptTokens}}]));
  return {...timing, inputSizes, topology, status: 'ready', workload: 'Test fixture',
    qualityV1: {score: 60}, testSummary: {suites: {}}};
}
data.benchmarks = {muse1: fixture('local', 10000), muse4: fixture('switch', 5000)};
const setups = Object.values(data.benchmarks);

async function test() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({reducedMotion: 'reduce'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
      if (file === 'data/catalog.json') return route.fulfill({json: data});
      const headers = file === 'index.html' ? {'Content-Security-Policy': policy} : {};
      return route.fulfill({path: path.join(root, file), headers});
    });
    const load = async () => {
      await page.goto('https://enfuego.dev/');
      await page.waitForSelector('.speed-row');
      await page.evaluate(() => document.fonts.ready);
    };
    await load();
    assert.equal(await page.locator('select').count(), 0);
    for (const width of [1280, 820, 768, 390, 320]) {
      await page.setViewportSize({width, height: 950});
      for (const size of ['short', '1024', '8192', '32768']) {
        await page.locator('[name=length][value="' + size + '"]').check();
        const marks = page.locator('.plot-mark[data-result=muse1], .plot-mark[data-result=muse4]');
        const boxes = await marks.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
        assert.equal(boxes.length, 2);
        assert.equal(boxes[0].y, boxes[1].y);
        assert(boxes[0].x >= boxes[1].right, 'Markers overlap at ' + width + 'px, input ' + size);
        for (const mark of await marks.all()) await mark.click({trial: true});
      }
    }
    for (const field of ['qualityV1', 'replyMs', 'firstTokenMs', 'decode']) {
      const record = field === 'qualityV1' ? setups[0] : setups[0].inputSizes['8192'].fresh;
      const original = record[field];
      delete record[field];
      await load();
      assert.equal(await page.locator('.plot-mark[data-result=muse1]').count(), 0);
      assert.equal(await page.locator('.plot-mark[data-result=muse4]').count(), 1);
      record[field] = original;
    }
    assert.deepEqual(errors, []);
    console.log('Verified marker positions and incomplete results with the production CSP.');
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
