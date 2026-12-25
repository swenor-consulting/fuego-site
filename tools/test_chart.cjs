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
data.benchmarks.muse4.shared = {8192: {bestUsers: 3, rejected: [], stop: 'decline', slots: 4,
  productiveV1: {bestUsers: 2, agents: 2.5, capacityUsers: 4, capacityScore: 26.43856,
    total: 75, meanFirstMs: 125, waitBudgetMs: 5000, writingTarget: 10},
  points: [
    {users: 1, total: 50, meanWeight: 1}, {users: 2, total: 75, meanWeight: 1},
    {users: 3, total: 90, meanWeight: .5}, {users: 4, total: 80, meanWeight: .625}
  ].map(p => ({...p, typicalMs: 1000, slowestMs: 1500, meanFirstMs: p.users <= 2 ? 125 : 100 * p.users,
    slowestFirstMs: p.users <= 2 ? 150 : 150 * p.users, meanDecode: 10 * p.meanWeight,
    requests: p.users * 3, usableTotal: p.total * p.meanWeight, effectiveAgents: p.users * p.meanWeight}))}};
delete data.cloud;
delete data.variants;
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
    const score = {score: 55.2, components: {soloWait: 90.909, loadedWait: 88.889,
      writing: 50, output: 42.857, capacity: 26.43856}};
    setups[1].speedV1 = {8192:score};
    await load();
    await page.locator('[name=view][value=reply]').check();
    assert.equal(await page.locator('select').count(), 0);
    for (const width of [1280, 820, 768, 390, 320]) {
      await page.setViewportSize({width, height: 950});
      for (const size of ['short', '1024', '8192', '32768']) {
        await page.locator('[name=length][value="' + size + '"]').check();
        if (size === '8192') {
          await page.locator('[data-speed="muse4"]').click();
          await page.locator('.load-track').click();
          assert.match(await page.locator('.load-test tbody tr').nth(2).innerText(), /30\.0/);
          assert.match(await page.locator('.load-test summary').innerText(), /75.0 tok.s .* 2 agents/);
          assert.match(await page.locator('.load-test dl').innerText(), /26\.4 \/ 100/);
          assert.match(await page.locator('.load-test dl').innerText(), /90.0 tok.s .* 3 agents/);
          assert.match(await page.locator('.load-test table').nth(1).innerText(), /62.5%/);
          assert.match(await page.locator('.load-test dl').innerText(), /2.5 of 4 agents/);
          assert.match(await page.locator('.load-test table').nth(2).innerText(), /450 ms/);
          assert(await page.locator('#speed-dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
          await page.keyboard.press('Escape');
          await page.locator('[data-speed="muse1"]').press('Enter');
          assert.equal(await page.locator('.load-track').count(), 0);
          await page.keyboard.press('Escape');
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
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
    const shared = setups[1].shared[8192];
    // Only the profile with complete solo and confirmed shared evidence belongs on this axis.
    setups[1].speedV1 = {1024: score};
    setups[1].shared[1024] = {...shared, productiveV1: {...shared.productiveV1, waitBudgetMs: 2000}};
    for (const width of [1280, 905, 768, 390, 320]) {
      await page.setViewportSize({width, height: 950});
      await load();
      assert(await page.locator('[name=view][value=score]').isChecked());
      assert(await page.locator('[name=length][value="1024"]').isChecked());
      assert.equal(await page.locator('.plot-mark').count(), 1);
      assert.equal(await page.locator('.plot-mark').getAttribute('data-x'), '55.2');
      assert.deepEqual(await page.locator('.plot-x span').allTextContents(), ['0','20','40','60','80','100']);
      assert.equal(await page.locator('.speed-row').first().locator('.open-model').getAttribute('data-result'), 'muse4');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('.speed-row [data-breakdown]').click();
      assert.equal(await page.locator('.speed-parts li').count(), 5);
      assert.match(await page.locator('#speed-data').innerText(), /55.2 \/ 100/);
      assert(await page.locator('#speed-dialog').evaluate(el => el.scrollWidth <= el.clientWidth));
      await page.keyboard.press('Escape');
      await page.locator('.speed-row button.wait-value').first().click();
      assert.equal(await page.locator('.speed-parts').count(), 0);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.speed-row').count(), 1);
      assert.doesNotMatch(await page.locator('#speeds').innerText(), /Pending|No score|Unconfirmed|Unmeasured|subscription/i);
      assert(await page.locator('[name=length][value="32768"]').isHidden());
      await page.locator('[name=view][value=reply]').check();
      await page.locator('[name=length][value="32768"]').check();
      assert(await page.locator('[name=view][value=score]').isDisabled());
      assert.equal(await page.locator('.plot-mark').count(), 2);
      await page.locator('[name=length][value="1024"]').check();
      await page.locator('[name=view][value=score]').check();
      assert(await page.locator('[name=view][value=score]').isChecked());
      await page.locator('[name=view][value=reply]').check();
      assert.equal(await page.locator('.plot-mark').count(), 2);
      assert.match(page.url(), /view=reply/);
      await page.reload();
      await page.waitForSelector('.plot-mark');
      assert(await page.locator('[name=view][value=reply]').isChecked());
      await page.locator('[name=view][value=score]').check();
      await page.locator('.plot-mark').press('Enter');
      assert.match(page.url(), /sparks=4.*model=muse.*input=1024/);
      assert(await page.locator('#install').isVisible());
      assert(await page.locator('#models [data-breakdown]').isVisible());
    }
    delete score.components.output;
    await load();
    assert.equal(await page.locator('[data-breakdown]').count(), 0);
    delete setups[1].shared[1024];
    score.components.output = 42.857;
    setups[1].speedV1 = {8192: score};
    shared.stop = 'safety_limit';
    Object.assign(shared.productiveV1, {bestUsers: 1, total: 50, capacityScore: null});
    for (const p of shared.points.slice(1)) p.usableTotal = 40;
    await load();
    await page.locator('[data-speed="muse4"]').click();
    assert.equal(await page.locator('.load-test').count(), 0);
    assert.doesNotMatch(await page.locator('#speed-data').innerText(), /safety limit|observed|unconfirmed/i);
    assert.equal(await page.locator('.load-track').count(), 0);
    assert.equal(await page.locator('[data-breakdown]').count(), 0);
    delete setups[1].speedV1;
    await page.keyboard.press('Escape');
    for (const field of ['qualityV1', 'replyMs', 'firstTokenMs', 'decode']) {
      const record = field === 'qualityV1' ? setups[0] : setups[0].inputSizes['8192'].fresh;
      const original = record[field];
      delete record[field];
      await load();
      assert.equal(await page.locator('.plot-mark[data-result=muse1]').count(), 0);
      assert.equal(await page.locator('.open-model[data-result=muse1]').count(), 0);
      assert.equal(await page.locator('.plot-mark[data-result=muse4]').count(), 1);
      record[field] = original;
    }
    assert(await page.locator('#show-cloud').isHidden());
    assert(await page.locator('#cloud-note').isHidden());
    assert.equal(await page.locator('.plot-mark.tone-cloud').count(), 0);
    const suites = ['MMLU-Pro', 'GPQA', 'LiveCodeBench', 'IFEval'];
    const cloud = {slug: "example", reasoningEffort: "none", title: 'Example cloud', maker: 'Example provider', modelId: 'example',
      qualityAt: '2026-12-23T12:00:00Z', speedAt: '2026-12-24T19:00:00Z', references: [],
      qualityV1: {score: 50, range: [30, 70], categories: Object.fromEntries(suites.map(k => [k, k]))},
      testSummary: {suites: Object.fromEntries(suites.map(k => [k, [30, 60]]))},
      timings: {8192: {firstTokenMs: 100, replyMs: 2000, promptTokens: 8192, decode: 134.21}}};
    cloud.reasoningUsage = {requests:240, nonzero:0, total_tokens:0};
    cloud.apiPricing = {source:'https://example.org/prices', checkedAt:'2026-12-25',
      inputPerMillion:0.10, outputPerMillion:0.50, perThousand:{8192:0.9472, 32768:3.4048},
      fireUsd:0.0764964, fireInput:90979, fireVisible:134797};
    cloud.timings[32768] = {...cloud.timings[8192], promptTokens:32783};
    data.cloud = {models: [cloud]};
    await load();
    const toggle = page.locator('#show-cloud');
    assert.equal(await toggle.isChecked(), false);
    assert.equal(await page.locator('.plot-mark.tone-cloud').count(), 0);
    for (const width of [1280, 768, 390, 320]) {
      await page.setViewportSize({width, height: 950});
      await toggle.check();
      const point = page.locator('.plot-mark.tone-cloud');
      assert.match(await point.getAttribute('aria-label'), /FIRE 2026-12-23 Speed 2026-12-24 UTC/);
      assert.equal(await page.locator('.speed-row.tone-cloud time').count(), 2);
      assert((await point.getAttribute('aria-label')).includes('$0.95 per 1,000 replies'));
      assert((await point.locator('.mark-tip').textContent()).includes('$0.10 in · $0.50 out per 1M tokens'));
      const fee = page.locator('.speed-row.tone-cloud .api-fee');
      assert((await fee.innerText()).includes('$0.95'));
      assert((await page.locator('.open-model[data-result=muse1]').innerText()).includes('$0/token in API fees'));
      await point.hover();
      const bounds = await point.locator('.mark-tip').boundingBox();
      assert(bounds.x >= 0 && bounds.x + bounds.width <= width);
      await point.press('Enter');
      assert.match(await page.locator('#cloud-timing').innerText(), /2026-12-24 at 19:00:00 UTC/);
      const fees = page.locator('#score-dialog .api-costs');
      assert.doesNotMatch(await page.locator('#score-dialog').innerText(), /subscription/i);
      assert.equal(await fees.locator('a').getAttribute('href'), cloud.apiPricing.source);
      for (const text of ['$0.0765 for the FIRE test', '90,979 input', '134,797 visible', '8,192 uncached',
        cloud.apiPricing.checkedAt]) assert((await fees.innerText()).includes(text));
      assert.match(await page.locator('#score-total').innerText(), /120 of 240/);
      assert(await page.locator('#score-dialog .text-link').isHidden());
      await page.keyboard.press('Escape');
      assert(await page.locator('#install').isHidden());
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('[name=length][value="32768"]').check();
      assert((await fee.innerText()).includes('$3.40'));
      await page.locator('[data-speed=cloud-example]').click();
      const info = await page.locator('#speed-dialog .api-costs').innerText();
      assert(info.includes('32,768 uncached') && info.includes('$3.40') && info.includes('$0.0765'));
      await page.keyboard.press('Escape');
      await page.locator('[name=length][value="1024"]').check();
      assert.equal(await point.count(), 0);
      assert.equal(await page.locator('.api-fee').count(), 0);
      assert.equal(await page.locator('.speed-row.tone-cloud').count(), 0);
      await page.locator('[name=length][value="8192"]').check();
      await toggle.uncheck();
      assert.equal(await point.count(), 0);
    }
    delete cloud.apiPricing;
    await load();
    await toggle.check();
    assert.equal(await page.locator('.api-fee').count(), 0);
    assert.doesNotMatch(await page.locator('.plot-mark.tone-cloud').getAttribute('aria-label'), /API fees/);
    data.cloud.models = Array.from({length: 10}, (_, i) => ({...cloud, slug: "example-" + i, modelId: 'example-' + i, title: 'Example ' + i}));
    await load();
    await toggle.check();
    assert.equal(await page.locator('.plot-mark.tone-cloud').count(), 10);
    await page.locator('.plot-mark.tone-cloud').first().press('Enter');
    assert.equal(await page.locator('#neighbors-list button').count(), 10);
    await page.locator('#neighbors-list button').first().click();
    assert(await page.locator('#score-dialog').isVisible());
    await page.keyboard.press('Escape');
    await toggle.uncheck();
    assert(await page.locator('#speeds .filters').isHidden());
    delete data.cloud;
    delete data.variants;
    // Each selection and copied verification request must use exactly its own effort.
    const meta = {engineRevision:'a'.repeat(40), weightsRevision:'b'.repeat(40), quantization:'NVFP4'};
    Object.assign(setups[1].qualityV1, meta);
    const variant = (level, time, score) => ({...fixture('switch', time), profile:'muse4',
      reasoningEffort:level, qualityV1:{...meta, score}, reasoningUsage:{requests:240, nonzero:0, total_tokens:0}});
    data.variants = {'muse4-low':variant('low',5700,67), 'muse4-high':variant('high',9100,75)};
    for (const width of [1280, 375, 320]) {
      await page.setViewportSize({width, height:900});
      await load();
      assert.deepEqual(await page.locator('#efforts input').evaluateAll(nodes => nodes.map(n => n.value)),
        ['none','low','high']);
      assert.equal(await page.locator('.plot-mark').count(), 2);
      await page.locator('[name=effort][value=low]').check();
      assert.equal(await page.locator('.plot-mark').count(), 1);
      assert.equal(await page.locator('.plot-mark').getAttribute('data-result'), 'muse4-low');
      await page.locator('.plot-mark').click();
      assert.match(page.url(), /effort=low/);
      assert.match(await page.locator('#install-panel-0').innerText(), /"reasoning_effort":"low"/);
      assert.match(await page.locator('#install-panel-0').innerText(), /a{40}/);
      await page.reload();
      await page.waitForSelector('#install-panel-0');
      assert(await page.locator('[name=effort][value=low]').isChecked());
      await page.locator('[data-levels=muse4-low]').click();
      assert.equal(await page.locator('.plot-mark').count(), 3);
      assert.equal(await page.locator('.effort-lines line').count(), 1, 'Missing Medium must leave a gap');
      assert.equal(await page.locator('[data-levels]').count(), 0);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.locator('.open-model[data-result=muse4-high] .speed-label').click();
      assert.match(await page.locator('#install-panel-0').innerText(), /"reasoning_effort":"high"/);
      await page.reload();
      await page.waitForSelector('#install-panel-0');
      assert.equal(await page.locator('.plot-mark').count(), 3);
      await page.locator('#level-focus button').click();
      assert(await page.locator('[name=effort][value=high]').isChecked());
      assert.equal(await page.locator('.plot-mark').count(), 1);
      assert(await page.locator('#install').isHidden());
    }
    data.variants['muse4-high'].qualityV1.engineRevision = 'f'.repeat(40);
    await load();
    await page.locator('[data-levels=muse4]').click();
    assert.equal(await page.locator('.plot-mark').count(), 2);
    delete data.variants;
    data.cloud = {models:[{...cloud, version:'fixed-1'}, {...cloud, version:'fixed-1',
      slug:'example-low', reasoningEffort:'low', timings:{8192:{...cloud.timings[8192], replyMs:4500}}}]};
    await load();
    await page.locator('#show-cloud').check();
    await page.locator('[data-levels=cloud-example]').click();
    assert.equal(await page.locator('.plot-mark.tone-cloud').count(), 2);
    assert.equal(await page.locator('.effort-lines line').count(), 1);
    await page.locator('.open-model[data-result=cloud-example-low] .speed-label').click();
    assert.match(await page.locator('#score-setup').textContent(), /Thinking Low/);
    assert(await page.locator('#install').isHidden());
    await page.keyboard.press('Escape');
    for (const row of data.cloud.models) delete row.version;
    await load();
    await page.locator('#show-cloud').check();
    await page.locator('[data-levels=cloud-example]').click();
    assert.equal(await page.locator('.effort-lines line').count(), 0);
    delete data.cloud;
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
