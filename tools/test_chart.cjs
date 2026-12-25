// Exercise the released data and synthetic edge cases without starting a server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const policy = read('_headers').match(/Content-Security-Policy: (.+)/)[1];
const data = JSON.parse(read('data/catalog.json'));
const defaults = data.cloud.models.filter(m => m.isDefault && m.timings['8192']);
const local = Object.entries(data.benchmarks).filter(([,run]) => run.status === 'ready' && run.isDefault);
const mark = key => `.plot-mark[data-result="${key}"]`;

async function test() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({reducedMotion:'reduce', permissions:['clipboard-read','clipboard-write']});
    const errors = [];
    const at = selector => page.locator(selector);
    const click = selector => at(selector).click();
    const check = (name, value) => at(`[name="${name}"][value="${value}"]`).check();
    const close = () => page.keyboard.press('Escape');
    page.setDefaultTimeout(3500);
    page.on('pageerror', e => { errors.push(e.message); console.error(e); });
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/*', route => {
      const file = new URL(route.request().url()).pathname.slice(1) || 'index.html';
      if (file === 'data/catalog.json') return route.fulfill({json:data});
      const headers = file === 'index.html' ? {'Content-Security-Policy':policy} : {};
      return route.fulfill({path:path.join(root,file),headers});
    });
    async function load(hash = '') {
      await page.goto('https://enfuego.dev/index.html?test=' + Math.random() + hash);
      await at('.plot-mark').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
    }
    async function layout(width) {
      await page.setViewportSize({width,height:900});
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const problems = await page.evaluate(() => {
        const all = selector => [...document.querySelectorAll(selector)];
        const rect = el => el.getBoundingClientRect();
        const field = document.querySelector('.plot-field');
        const bounds = rect(field);
        const issues = [];
        if (document.documentElement.scrollWidth > innerWidth) issues.push('page overflow');
        const marks = all('.plot-mark');
        for (const point of marks) {
          const box = rect(point);
          if (Math.abs(box.x + box.width/2 - bounds.x - field.clientLeft - field.clientWidth * point.dataset.x/100) > 1 ||
              Math.abs(box.y + box.height/2 - bounds.y - field.clientTop - field.clientHeight * point.dataset.y/100) > 1)
            issues.push(point.dataset.result + ' misplaced');
        }
        const labels = all('.mark-label:not([hidden])').map(rect);
        const dots = all('.plot-dot').map(rect);
        for (const [i,l] of labels.entries()) {
          if ([...labels.slice(i+1),...dots].some(r => l.left < r.right && l.right > r.left && l.top < r.bottom && l.bottom > r.top))
            issues.push('label overlap');
        }
        if (marks.length !== all('.speed-row').length) issues.push('table mismatch');
        return issues;
      });
      assert.deepEqual(problems,[],String(width));
      for (const model of defaults.filter(m => m.maker === 'OpenAI')) {
        const label = at(mark('cloud-' + model.slug) + ' .mark-label');
        assert.ok(await label.isVisible(), model.title + ' hidden at ' + width);
        assert.equal(await label.innerText(), model.title);
      }
    }
    await load();
    assert.equal(await at('select').count(),0);
    assert.equal(await at('[name=view]:checked').inputValue(),'solo');
    assert.equal(await at('[name=length]:checked').inputValue(),'8192');
    assert.equal(await at('[name=effort]:checked').inputValue(),'default');
    assert.equal(await at('.plot-mark.tone-cloud').count(),defaults.length);
    assert.equal(await at('[name=sparks][value="8"]').isDisabled(),!data.tiers.find(t=>t.count===8).picks.length);
    assert.doesNotMatch(await at('body').innerText(),/pending|subscription|undefined|NaN/i);
    assert.match(await at('#title').textContent(), /All Sparks\. Only Sparks\./);
    assert.match(await at('.spark-focus').textContent(), /exclusively on NVIDIA DGX Spark/);
    assert.equal(await at('.principles h2').count(),3);
    await click('.principles a[href="#proof-table"]');
    await at('#proof-table[open]').waitFor();
    await click('#quality-limits');
    await at('#method[open]').waitFor();
    assert.match(await at('#method').innerText(),/512 tokens per answer or 768 for coding/);
    for (const width of [1280,1100,820,768,390,320]) await layout(width);
    await layout(1440);
    for (const [key,run] of local) {
      await click(mark(key)+' .mark-label');
      assert.equal(await at('#model-picks [aria-pressed=true]').getAttribute('data-pick'),key);
      assert.equal(await at(mark(key)).getAttribute('aria-pressed'),'true');
      assert.ok((await at('#recommendation pre').innerText()).includes(run.qualityV1.engineRevision));
      assert.ok((await at('[data-recommend-proof=speed]').innerText()).includes(run.inputSizes['8192'].fresh.soloScore.toFixed(1)));
      await click('[data-recommend-proof=quality]');
      assert.ok(await at('#speed-dialog[open] .proof-quality').count());
      assert.ok((await at('#speed-dialog').innerText()).includes(run.hashes.eval));
      assert.equal(await at('.proof-links a[href="benchmarks/v1.json"]').count(),1);
      await close();
    }
    await click(mark('muse4'));
    await click('[data-recommend-copy]');
    const command = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(command.includes(await at('#recommendation pre').textContent()));
    for (const model of defaults) {
      const key = 'cloud-' + model.slug;
      await click(mark(key)+' .mark-label');
      const proof = await at('#speed-dialog[open]').innerText();
      assert.ok(proof.includes('4 Sparks') && proof.includes(model.title));
      assert.ok(proof.includes(model.measuredAt.slice(0,10)));
      assert.ok(proof.includes(model.hashes.speed));
      assert.equal(await at('.proof-links a[href="data/catalog.json"]').count(),1);
      if (model.timings['8192'].delivery === 'buffered') {
        assert.match(proof,/Buffered/);
        assert.doesNotMatch(proof,/First visible text|Writing speed|Estimated time for 256/);
      } else assert.match(proof,/First visible text/);
      await close();
      assert.equal(await at('[name=sparks]:checked').inputValue(),'4');
    }
    await click('#options-button');
    await check('length',1024);
    assert.equal(await at('.plot-mark.tone-cloud').count(),defaults.filter(m=>m.timings['1024']).length);
    await check('length',32768);
    await check('view','team');
    assert.equal(await at('.tone-cloud.plot-mark').count(),0);
    const mixedTeam = size => new Set(local.filter(([,run]) => run.teamV2?.[size])
      .map(([,run]) => run.qualityV1.version || '1')).size > 1;
    assert.equal(await at('#quality-limits').isVisible(),mixedTeam(await at('[name=length]:checked').inputValue()));
    for (const size of [1024,8192]) {
      await check('length',size);
      assert.equal(await at('#quality-limits').isVisible(),mixedTeam(size));
      for (const [key,run] of local) {
        const group = run.teamV2?.[size];
        assert.equal(await at(mark(key)).count(),group ? 1 : 0);
        if (!group) continue;
        assert.equal(+(await at(mark(key)).getAttribute('data-x')),group.score);
        await click(`.speed-row [data-speed="${key}"]`);
        const team = await at('.proof-team').innerText();
        assert.match(team,/Per person/);
        if (run.shared[size].stop === 'safety_limit') assert.match(team,/safety limit/);
        await close();
      }
    }
    await page.reload();
    await at('.plot-mark').first().waitFor();
    assert.equal(await at('[name=view]:checked').inputValue(),'team');
    await check('view','solo');
    await check('effort','low');
    assert.equal(await at('.plot-mark.tone-cloud').count(),data.cloud.models.filter(m=>m.reasoningEffort==='low').length);
    await check('effort','default');
    if (!await at('#proof-table').evaluate(el=>el.open)) await click('#proof-table summary');
    await at('[data-levels]').first().click();
    assert.ok(await at('#level-focus').isVisible());
    assert.ok(await at('.plot-mark').count()>1);
    await page.reload();
    await at('#level-focus').waitFor();
    await click('#level-focus button');
    await click('#my-setup');
    assert.equal(await at('.plot-mark.tone-cloud').count(),0);
    await click('[data-recommend-setup]');
    await at('#install').waitFor();
    await click('#install-tab-1');
    assert.ok((await at('#install').innerText()).includes('git checkout'));
    await page.reload();
    await at('#install').waitFor();
    await load('#sparks=4&topo=switch&model=muse');
    await at('#install').waitFor();
    assert.equal(await at('[name=sparks]:checked').inputValue(),'4');

    // Exercise a second local model before the corresponding test campaign finishes.
    const four = data.benchmarks.muse4;
    data.benchmarks['deep4-switch'] = {...structuredClone(four),model:'deep'};
    data.variants = { 'muse4-high': {...structuredClone(four),profile:'muse4',reasoningEffort:'high',isDefault:false} };
    for (const run of [data.benchmarks['deep4-switch'], data.variants['muse4-high']]) {
      run.qualityV1.version = '1.1';
      run.truncatedCount = {gpqa:0,mmlu_pro:1,livecodebench:2,ifeval:3};
    }
    const unverified = structuredClone(data.cloud.models[0]);
    unverified.slug = 'incomplete';
    unverified.modelId = 'incomplete';
    unverified.isDefault = true;
    delete unverified.timings['8192'].effectiveTps;
    data.cloud.models.push(unverified);
    await load();
    assert.equal(await at(mark('cloud-incomplete')).count(),0);
    await check('sparks',4);
    await click('[data-pick="deep4-switch"]');
    assert.match(await at('#recommend-title').innerText(),/DeepSeek/);
    assert.match(await at('#recommendation pre').innerText(),/deepseek/);
    assert.match(await at('#quality-limits').innerText(), /different reply limits and grading rules/);
    await click('[data-recommend-proof=quality]');
    const quality = await at('.proof-quality').innerText();
    assert.match(quality,/FIRE v1\.1/);
    assert.match(quality,/4,096 tokens/);
    assert.match(quality,/6 of 240/);
    assert.match(quality,/LiveCodeBench · 2 cut off/);
    await close();
    await page.reload();
    await at('#recommend-title').waitFor();
    assert.match(await at('#recommend-title').innerText(),/DeepSeek/);
    await click(mark('muse4'));
    await at('#neighbors[open]').waitFor();
    await click('#neighbors [data-result="muse4"]');
    await click('#options-button');
    await check('effort','high');
    await click(mark('muse4-high'));
    await click('[data-recommend-proof=quality]');
    assert.match(await at('.proof-quality').innerText(),/16,384 tokens per answer, including thinking/);
    await close();
    await click('[data-recommend-setup]');
    await click('#install-tab-1');
    assert.match(await at('#install').innerText(),/reasoning_effort.*high/);
    assert.deepEqual(errors,[]);
    console.log('Chart, proof, recommendations and recipes passed under production CSP');
  } finally { await browser.close(); }
}
test().catch(e => { console.error(e); process.exitCode = 1; });
