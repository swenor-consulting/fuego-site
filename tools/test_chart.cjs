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
    qualityV1: {score: 60}, testSummary: {suites: {}}, references: []};
}
data.benchmarks = {muse1: fixture('local', 6850), muse4: fixture('switch', 4390)};
const setups = Object.values(data.benchmarks);

async function test() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({reducedMotion: 'reduce'});
    const errors = [];
    page.setDefaultTimeout(3000);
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
        const labels = await page.locator('.mark-label:visible').evaluateAll(nodes =>
          nodes.map(node => node.getBoundingClientRect().toJSON()));
        if (width >= 768) assert.equal(labels.length, 2);
        for (const [i, label] of labels.entries()) {
          for (const other of [...boxes, ...labels.slice(i + 1)]) {
            assert(label.right <= other.left || other.right <= label.left ||
              label.bottom <= other.top || other.bottom <= label.top, 'Label collision at ' + width);
          }
        }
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
    data.benchmarks = {};
    data.benchmarks.muse2 = fixture('switch', 7100);
    data.benchmarks['muse2-ring'] = fixture('ring', 7100);
    await load();
    await page.locator('.plot-mark[data-result="muse2-ring"]').press('Enter');
    assert.equal(await page.locator('#neighbors-list button').count(), 2);
    await page.locator('#neighbors-list [data-result="muse2-ring"]').click();
    assert.match(page.url(), /topo=ring/);
    const cli = await page.locator('#install-panel-0').innerText();
    assert.doesNotMatch(cli, /--topo/);
    assert.match(cli, /--port 29500/);
    assert.match(await page.locator('#install-panel-0').innerText(), /Direct 200G link/);
    await page.locator('.open-model[data-result=muse2]').click();
    assert.match(page.url(), /topo=switch/);
    assert.match(await page.locator('#install-panel-0').innerText(), /200G RoCEv2 Switch/);
    assert.deepEqual(errors, []);
    console.log('Verified marker positions and incomplete results with the production CSP.');
  } finally {
    await browser.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
