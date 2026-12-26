// Exercise the released data and synthetic edge cases without starting a server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const policy = read('_headers').match(/Content-Security-Policy: (.+)/)[1];
const data = JSON.parse(read('data/catalog.json'));
const tokenPicks = [
  'claude-fable-5-2-low', 'claude-haiku-5-5-medium', 'claude-opus-5-6-medium',
  'claude-sonnet-5-6-medium', 'gpt-6-luna-high', 'gpt-6.1-terra-low',
  'gpt-6.2-sol-medium', 'gpt-6.3-astra-medium'
];
const solvePicks = [
  'claude-fable-5-2-low', 'claude-haiku-5-5-none', 'claude-opus-5-6-medium',
  'claude-sonnet-5-6-low', 'gpt-6-luna-none', 'gpt-6.1-terra-low',
  'gpt-6.2-sol-low', 'gpt-6.3-astra-low'
];
const localRuns = {...data.benchmarks,...data.variants};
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
    async function checkRequest(effort) {
      await click('[data-copy-request]');
      const request = await page.evaluate(() => navigator.clipboard.readText());
      assert.match(request,/curl .*\/v1\/chat\/completions/);
      const payload = JSON.parse(request.match(/-d '([^']+)'/)[1]);
      assert.equal(payload.reasoning_effort,effort);
      assert.equal(payload.max_tokens,effort === 'none' ? 128 : 2048);
    }
    async function checkScoreLabels() {
      const labels = await page.evaluate(() => [
        document.body.textContent,
        ...Array.from(document.querySelectorAll('[aria-label]'), el => el.getAttribute('aria-label'))
      ].join(' '));
      assert.doesNotMatch(labels, /\b(?:FIRE|Team Speed|Quality)(?: Score)?\s*(?:·\s*)?v\d/i);
    }
    const pillars = [
      ['Knowledge','MMLU-Pro'], ['Reasoning','GPQA'], ['Coding','LiveCodeBench'], ['Instructions','IFEval']
    ];
    const count = (run,suite) => run.testSummary.suites[suite].join('/');
    async function checkPillars(selector,run) {
      const items = await at(selector + ' .fire-pillars .fire-pillar').evaluateAll(nodes =>
        nodes.map(node => {
          const bar = node.querySelector('progress');
          return {text:node.textContent.replace(/\s/g,''), count:[bar.value,bar.max]};
        }));
      assert.equal(items.length,4,selector);
      for (const [i,[label,suite]] of pillars.entries()) {
        assert.ok(items[i].text.includes(label),selector + ' ' + label);
        assert.deepEqual(items[i].count,run.testSummary.suites[suite],selector + ' bar for ' + suite);
        assert.equal(items[i].text.match(/\d+\/\d+/)?.[0], count(run,suite), selector + ' ' + suite);
      }
    }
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
    // Keep the launch snapshot as a check against rounding before the tie break.
    await load();
    const chartKeys = selector => at(selector).evaluateAll(points => points.map(p => p.dataset.result).sort());
    const view = () => at('[name=view]:checked').inputValue();
    const ready = [...Object.values(localRuns).filter(run => run.status === 'ready'), ...data.cloud.models];
    const solveReady = ready.every(run => run.solveTime?.reported === 240);
    const selected = await chartKeys('.plot-mark.tone-cloud');
    if (!solveReady && data.cloud.revision === 'cf839e9911b4fdba56e39796fde03a10a4399799')
      assert.deepEqual(selected, tokenPicks.map(slug => 'cloud-' + slug).sort());
    if (solveReady && data.cloud.revision === '8c14c41285c1558466fdf0a5c516d3205dde5da1')
      assert.deepEqual(selected, solvePicks.map(slug => 'cloud-' + slug).sort());
    const cloud = data.cloud.models.filter(m => selected.includes('cloud-' + m.slug));
    const local = (await chartKeys('.plot-mark:not(.tone-cloud)')).map(key => [key,localRuns[key]]);
    const cloudIds = data.cloud.models.filter(m => m.timings['8192']).map(m => m.modelId);
    const profile = ([key,run]) => run.profile || key;
    const localIds = Object.entries(localRuns).filter(([,run]) => run.status === 'ready').map(profile);
    assert.deepEqual(cloud.map(m => m.modelId).sort(), [...new Set(cloudIds)].sort());
    assert.deepEqual(local.map(profile).sort(), [...new Set(localIds)].sort());
    async function checkCloudPicks(size) {
      const expected = cloud.filter(m => m.timings[size]).map(m => 'cloud-' + m.slug).sort();
      assert.deepEqual(await chartKeys('.plot-mark.tone-cloud'),expected);
      for (const key of expected) {
        assert.match(await at(mark(key) + ' .mark-tip').textContent(),/Fuego’s pick/);
        assert.match(await at(mark(key)).getAttribute('aria-label'),/Fuego’s pick/);
      }
    }
    async function layout(width, checkNames = false) {
      await page.setViewportSize({width,height:900});
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const {issues, x, y} = await page.evaluate(() => {
        const all = selector => [...document.querySelectorAll(selector)];
        const rect = el => el.getBoundingClientRect();
        const field = document.querySelector('.plot-field');
        const bounds = rect(field);
        const issues = [];
        if (document.documentElement.scrollWidth > innerWidth) issues.push('page overflow');
        // Infer both scales from the printed ticks, independently of the chart code.
        function axis(name, start, size) {
          const ticks = all('.plot-' + name + ' span');
          const values = ticks.map(tick => Number(tick.innerText));
          const first = values[0], last = values.at(-1);
          if (ticks.length < 2 || !(name === 'x' ? last > first : first > last))
            issues.push('invalid ' + name + ' domain');
          const fraction = score => (score - first) / (last - first);
          const grid = all('.plot-grid line').map(rect).filter(r => name === 'x' ? r.width === 0 : r.height === 0);
          if (grid.length !== ticks.length - 2) issues.push(name + ' grid count');
          let previousEnd = -Infinity;
          for (const [i,tick] of ticks.entries()) {
            const value = values[i];
            const range = document.createRange();
            range.selectNodeContents(tick);
            const box = rect(range);
            const offset = name === 'x' ? box.x : box.y;
            const length = name === 'x' ? box.width : box.height;
            const center = offset + length/2;
            if (!(box.width && box.height && tick.innerText.trim() && value >= 0 && value <= 100) ||
                offset < previousEnd || box.left < 0 || box.right > innerWidth ||
                (i && fraction(value) <= fraction(values[i-1])) ||
                Math.abs(center - start - size * fraction(value)) > 2)
              issues.push(name + ' tick ' + tick.textContent + ' misplaced');
            if (i && i < ticks.length - 1 && !grid.some(r => Math.abs(r[name]-center) <= 2))
              issues.push(name + ' grid misses ' + value);
            previousEnd = offset + length;
          }
          return {fraction, bounds:[Math.min(first,last), Math.max(first,last)]};
        }
        const left = bounds.x + field.clientLeft, top = bounds.y + field.clientTop;
        const x = axis('x',left,field.clientWidth), y = axis('y',top,field.clientHeight);
        const zoomed = [x,y].some(axis => axis.bounds[0] > 0 || axis.bounds[1] < 100);
        if (/zoomed/i.test(document.querySelector('.fire-graph figcaption').innerText) !== zoomed)
          issues.push('incorrect zoom note');
        const marks = all('.plot-mark');
        const centers = marks.map(point => {
          const box = rect(point);
          const cx = box.x + box.width/2, cy = box.y + box.height/2;
          const horizontal = x.fraction(+point.dataset.x), vertical = y.fraction(100 - point.dataset.y);
          if (![horizontal,vertical].every(f => f >= -1e-9 && f <= 1+1e-9) ||
              !(Math.abs(horizontal * 100 - point.dataset.left) < 1e-6 &&
                Math.abs(vertical * 100 - point.dataset.top) < 1e-6) ||
              Math.abs(cx - left - field.clientWidth * horizontal) > 1 ||
              Math.abs(cy - top - field.clientHeight * vertical) > 1)
            issues.push(point.dataset.result + ' misplaced');
          return {cx,cy};
        });
        for (const line of all('.effort-lines line, .leader-lines line')) {
          const ends = line.closest('.effort-lines') ? [0,line.getTotalLength()] : [0];
          for (const distance of ends) {
            const point = line.getPointAtLength(distance).matrixTransform(line.getScreenCTM());
            if (!centers.some(({cx,cy}) => Math.hypot(point.x-cx,point.y-cy) < 1.5))
              issues.push('detached connector');
          }
        }
        const labels = all('.mark-label:not([hidden])').map(rect);
        const dots = all('.plot-dot').map(rect);
        for (const [i,l] of labels.entries()) {
          if ([...labels.slice(i+1),...dots].some(r => l.left < r.right && l.right > r.left && l.top < r.bottom && l.bottom > r.top))
            issues.push('label overlap');
        }
        for (const item of all('#recommendation .fire-pillar, #proof-table[open] .speed-row .fire-pillar')) {
          const box = rect(item);
          if (!box.width || !box.height || box.left < 0 || box.right > innerWidth || item.scrollWidth > item.clientWidth + 1)
            issues.push('hidden or clipped pillar ' + item.innerText);
        }
        if (marks.length !== all('.speed-row').length) issues.push('table mismatch');
        return {issues,x:x.bounds,y:y.bounds};
      });
      assert.deepEqual(issues,[],String(width));
      if (!checkNames) return {x,y};
      if (width === 320 || width === 1440) {
        const pick = at('.plot-mark.on-setup');
        await pick.locator('.mark-label').hover();
        const tip = pick.locator('.mark-tip .fire-pillars');
        assert.ok(await tip.isVisible(), 'missing hover breakdown at ' + width);
        const box = await tip.boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width, 'clipped hover breakdown at ' + width);
        await page.mouse.move(0,0);
      }
      for (const model of cloud.filter(m => m.maker === 'OpenAI')) {
        const label = at(mark('cloud-' + model.slug) + ' .mark-label');
        assert.ok(await label.isVisible(), model.title + ' hidden at ' + width);
        assert.equal(await label.innerText(), model.title);
      }
      return {x,y};
    }
    assert.equal(await at('select#compare-levels').count(),1);
    assert.equal(await view(),solveReady ? 'solve' : 'solo');
    if (solveReady) {
      assert.match(await at('#fire-chart figcaption').innerText(), /Solve Speed/i);
      assert.equal(await at('#pick-metric').textContent(), 'Solve Speed Score');
      for (const run of ready) {
        const {median_ms, p90_ms, score} = run.solveTime;
        const expected = 1000000 / (10000 + (median_ms + p90_ms) / 2);
        assert.ok(Math.abs(score - expected) < 1e-9, run.slug || run.model);
      }
      for (const [key,run] of [...local, ...cloud.map(m => ['cloud-' + m.slug,m])]) {
        assert.equal(+(await at(mark(key)).getAttribute('data-x')), run.solveTime.score, key);
      }
    }
    assert.equal(await at('[name=length]:checked').inputValue(),'8192');
    assert.equal(await at('[name=effort]:checked').inputValue(),'best');
    assert.match(await at('#efforts label:has(:checked)').textContent(),/Best value/);
    await checkCloudPicks(8192);
    assert.equal(await at('[name=sparks][value="8"]').isDisabled(),!data.tiers.find(t=>t.count===8).picks.length);
    assert.doesNotMatch(await at('body').innerText(),/pending|subscription|undefined|NaN/i);
    assert.match(await at('#title').textContent(), /All Sparks\. Only Sparks\./);
    assert.match(await at('.spark-focus').textContent(), /exclusively on NVIDIA DGX Spark/);
    assert.equal(await at('.principles h2').count(),3);
    await click('.principles a[href="#proof-table"]');
    await at('#proof-table[open]').waitFor();
    await click('#quality-limits');
    await at('#method[open]').waitFor();
    assert.equal(await at('#fire-short').isVisible(),Object.values(localRuns).some(run =>
      run.status === 'ready' && (!run.qualityV1.version || run.qualityV1.version === '1')));
    assert.equal(await at('.quality-method h3').first().innerText(),'FIRE Score');
    await checkScoreLabels();
    const initial = await layout(1440,true);
    for (const width of [1280,1100,820,768,390,320]) assert.deepEqual(await layout(width,true),initial);
    if (solveReady && data.engineReport === '3f2c12029add15c118ad313ec2154731498e63ad' &&
        data.cloud.revision === '8c14c41285c1558466fdf0a5c516d3205dde5da1')
      assert.deepEqual(initial,{x:[30,75],y:[60,95]});
    await layout(1440);
    for (const [key,run] of local) {
      await click(mark(key)+' .mark-label');
      assert.equal(await at('#model-picks [aria-pressed=true]').getAttribute('data-pick'),key);
      assert.equal(await at(mark(key)).getAttribute('aria-pressed'),'true');
      await checkPillars('#recommendation',run);
      await checkRequest(run.reasoningEffort || 'none');
      assert.ok((await at('#recommendation pre').innerText()).includes(run.qualityV1.engineRevision));
      const speed = solveReady ? run.solveTime.score : run.inputSizes['8192'].fresh.soloScore;
      assert.ok((await at('[data-recommend-proof=speed]').innerText()).includes(speed.toFixed(1)));
      await click('[data-recommend-proof=quality]');
      assert.equal(await at('#speed-dialog[open] .proof-quality h4').innerText(),'FIRE Score');
      const scores = await at('.proof-quality .proof-skill progress').evaluateAll(nodes =>
        nodes.map(bar => [bar.getAttribute('aria-label'),bar.value,bar.max]));
      assert.deepEqual(scores,pillars.map(([,suite]) => [suite,...run.testSummary.suites[suite]]));
      if (!run.qualityV1.version) assert.match(await at('.proof-quality').innerText(),/512 tokens per answer or 768 for coding/);
      await checkScoreLabels();
      assert.ok((await at('#speed-dialog').innerText()).includes(run.hashes.eval));
      assert.equal(await at('.proof-links a[href="benchmarks/v1.json"]').count(),1);
      await close();
    }
    const museFour = local.find(([key,run]) => (run.profile || key) === 'muse4')[0];
    await click(mark(museFour)+' .mark-label');
    await click('[data-recommend-copy]');
    const command = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(command.includes(await at('#recommendation pre').textContent()));
    for (const model of cloud) {
      const key = 'cloud-' + model.slug;
      await click(mark(key)+' .mark-label');
      const proof = await at('#speed-dialog[open]').innerText();
      assert.ok(proof.includes('4 Sparks') && proof.includes(model.title));
      assert.ok(proof.includes(model.measuredAt.slice(0,10)));
      assert.ok(proof.includes(model.hashes.speed));
      for (const [label,suite] of pillars) {
        const cells = await at('.proof-compare tbody tr').filter({hasText:label}).locator('td').allTextContents();
        assert.deepEqual(cells.map(cell => cell.replace(/\s/g,'')),
          [count(model,suite),count(localRuns[museFour],suite)],key + ' ' + label);
      }
      assert.equal(await at('.proof-links a[href="data/catalog.json"]').count(),1);
      if (model.timings['8192'].delivery === 'buffered') {
        assert.match(proof,/Buffered/);
        assert.doesNotMatch(proof,/First visible text|Writing speed|Estimated time for 256/);
      } else assert.match(proof,/First visible text/);
      await close();
      assert.equal(await at('[name=sparks]:checked').inputValue(),'4');
    }
    await click('#options-button');
    assert.equal(await at('#chart-view label:has([value=solve])').isVisible(),solveReady);
    // Every eligible effort retains its raw scores, even when a tight group shares labels.
    await check('effort','all');
    const allRows = [
      ...Object.entries(localRuns).filter(([,run]) => run.status === 'ready'),
      ...data.cloud.models.map(run => ['cloud-' + run.slug, run])
    ].filter(([,run]) => (run.timings?.['8192'] || run.inputSizes?.['8192']?.fresh)?.soloScore != null);
    assert.deepEqual(await chartKeys('.plot-mark'),allRows.map(([key]) => key).sort());
    const fastest = new Map();
    for (const [key,run] of allRows) {
      const group = run.modelId || run.profile || key;
      const speed = solveReady ? run.solveTime.score : (run.timings?.['8192'] || run.inputSizes['8192'].fresh).soloScore;
      assert.equal(+(await at(mark(key)).getAttribute('data-x')),speed,key);
      assert.equal(+(await at(mark(key)).getAttribute('data-y')),100-run.qualityV1.score,key);
      // Check each effort against its own suite counts, including Sol Low and Haiku Medium.
      await checkPillars(mark(key) + ' .mark-tip',run);
      const label = await at(mark(key)).getAttribute('aria-label');
      for (const [name,suite] of pillars)
        assert.ok(label.includes(name + ' ' + run.testSummary.suites[suite].join(' of ')),key + ' ' + name);
      await checkPillars(`.speed-row:has([data-score="${key}"])`,run);
      fastest.set(group,Math.max(fastest.get(group) ?? 0,speed));
    }
    const expanded = await layout(320);
    assert.deepEqual(await layout(1440),expanded);
    await check('effort','fastest');
    const winners = await chartKeys('.plot-mark');
    assert.equal(winners.length,fastest.size);
    for (const key of winners) {
      const [,run] = allRows.find(([id]) => id === key);
      const group = run.modelId || run.profile || key;
      assert.equal(+(await at(mark(key)).getAttribute('data-x')),fastest.get(group),key);
      fastest.delete(group);
    }
    await layout(390);
    await check('effort','best');
    assert.deepEqual(await layout(1440),initial);
    // Single-result and empty searches must not leave an invalid or stale scale.
    await at('#speed-search').fill('Haiku');
    assert.equal(await at('.plot-mark').count(),1);
    await layout(390);
    await at('#speed-search').fill('no-such-model');
    assert.equal(await at('.plot-field').count(),0);
    await at('#speed-search').fill('');
    assert.deepEqual(await layout(1440),initial);
    await click('#show-cloud');
    assert.equal(await at('.plot-mark.tone-cloud').count(),0);
    await layout(390);
    await click('#show-cloud');
    assert.deepEqual(await layout(1440),initial);
    // Inspect Off directly even if a different effort wins Best value.
    const exceptions = Object.entries(localRuns).filter(([,run]) => run.status === 'ready' &&
      (run.reasoningEffort || 'none') === 'none' && run.reasoningUsage?.nonzero);
    if (exceptions.length) {
      await check('effort','none');
      for (const [key,run] of exceptions) {
        await click(`.speed-row [data-score="${key}"]`);
        const proof = await at('.proof-quality').innerText();
        const usage = run.reasoningUsage;
        assert.match(proof,/Thinking was set to Off/);
        assert.ok(proof.includes(`${usage.total_tokens.toLocaleString('en-US')} thinking tokens in ${usage.nonzero} of ${usage.requests} answers`));
        assert.match(proof,/kept out of the visible answers/);
        assert.match(proof,/Solve time includes them/);
        await close();
      }
      await check('effort','best');
    }
    if (solveReady) await check('view','solo');
    await check('length',1024);
    await checkCloudPicks(1024);
    await layout(390);
    await check('length',32768);
    await checkCloudPicks(32768);
    await layout(1440);
    await check('view','team');
    assert.equal(await at('.tone-cloud.plot-mark').count(),0);
    const mixedTeam = size => new Set(local.filter(([,run]) => run.teamV2?.[size])
      .map(([,run]) => run.qualityV1.version === '1.2' ? '1.1' : run.qualityV1.version || '1')).size > 1;
    assert.equal(await at('#quality-limits').isVisible(),mixedTeam(await at('[name=length]:checked').inputValue()));
    for (const size of [1024,8192]) {
      await check('length',size);
      await layout(1440);
      assert.equal(await at('#quality-limits').isVisible(),mixedTeam(size));
      for (const [key,run] of local) {
        const group = run.teamV2?.[size];
        assert.equal(await at(mark(key)).count(),group ? 1 : 0);
        if (!group) continue;
        assert.equal(+(await at(mark(key)).getAttribute('data-x')),group.score);
        await click(`.speed-row [data-speed="${key}"]`);
        const team = await at('.proof-team').innerText();
        assert.match(team,/Per person/);
        await checkScoreLabels();
        if (run.shared[size].stop === 'safety_limit') assert.match(team,/safety limit/);
        await close();
      }
    }
    await page.reload();
    await at('.plot-mark').first().waitFor();
    assert.equal(await at('[name=view]:checked').inputValue(),'team');
    await check('view','solo');
    await check('effort','low');
    await layout(390);
    await layout(1440);
    assert.equal(await at('.plot-mark.tone-cloud').count(),data.cloud.models.filter(m=>m.reasoningEffort==='low').length);
    await check('effort','best');
    await checkCloudPicks(8192);
    const comparison = at('#compare-levels option').filter({hasText:/Haiku/}).first();
    await at('#compare-levels').selectOption(await comparison.getAttribute('value'));
    assert.ok(await at('#level-focus').isVisible());
    assert.equal(await at('.plot-mark').count(),data.cloud.models.filter(m => m.modelId === 'claude-haiku-5-5').length);
    await layout(390);
    await layout(1440);
    await click('#level-focus button');
    await checkCloudPicks(8192);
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
    await checkPillars('#comparison',localRuns[await at('.model-answer [data-score]').getAttribute('data-score')]);
    await click('#install-tab-1');
    assert.ok((await at('#install').innerText()).includes('git checkout'));
    await page.reload();
    await at('#install').waitFor();
    await load('#sparks=4&topo=switch&model=muse');
    await at('#install').waitFor();
    assert.equal(await at('[name=sparks]:checked').inputValue(),'4');

    // Exercise a second local model before the corresponding test campaign finishes.
    // Force token-based selection for the legacy scenarios even after the rollout.
    for (const run of ready) delete run.solveTime;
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
    assert.match(await at('#quality-limits').innerText(), /different grading rules/);
    await click('[data-recommend-proof=quality]');
    const quality = await at('.proof-quality').innerText();
    assert.equal(await at('.proof-quality h4').innerText(),'FIRE Score');
    await checkScoreLabels();
    assert.match(quality,/4,096 tokens/);
    assert.match(quality,/6 of 240/);
    assert.match(quality,/LiveCodeBench · 2 cut off/);
    await close();
    await page.reload();
    await at('#recommend-title').waitFor();
    assert.match(await at('#recommend-title').innerText(),/DeepSeek/);
    // Identical 8K results break the tie in favor of Off.
    assert.equal(await at(mark('muse4-high')).count(),0);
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
    // High wins at 8K Solo and loses at 1K and on Team. The recommendation stays fixed.
    const high = data.variants['muse4-high'];
    function setSpeed(size,rate) {
      const timing = high.inputSizes[size].fresh;
      timing.effectiveTps = rate;
      timing.soloScore = +(100 * rate / (50 + rate)).toFixed(1);
    }
    const baseRate = four.inputSizes['8192'].fresh.effectiveTps;
    const near = 100 * baseRate / (baseRate + 50) + 0.18;
    setSpeed('8192',50 * near / (100 - near));
    await load('#sparks=4&pick=muse');
    // A 0.09 advantage is inside the 0.1 tie window.
    assert.equal(await at('#model-picks [aria-pressed=true]').getAttribute('data-pick'),'muse4');
    setSpeed('8192',120);
    setSpeed('1024',5);
    high.teamV2['1024'].score = 1;
    await load('#sparks=4&pick=muse');
    async function checkHigh() {
      assert.equal(await at(mark('muse4-high')).count(),1);
      assert.equal(await at(mark('muse4')).count(),0);
      assert.equal(await at('#model-picks [aria-pressed=true]').getAttribute('data-pick'),'muse4-high');
      assert.match(await at('#recommendation').innerText(),/Thinking High/);
      assert.match(await at('#recommendation').innerText(),/Fuego’s pick/);
    }
    await checkHigh();
    await click('#options-button');
    await check('length',1024);
    await checkHigh();
    await check('view','team');
    await checkHigh();
    assert.equal(+(await at(mark('muse4-high')).getAttribute('data-x')),1);
    await check('view','solo');
    await check('effort','none');
    assert.equal(await at(mark('muse4-high')).count(),0);
    assert.equal(await at('#model-picks [aria-pressed=true]').getAttribute('data-pick'),'muse4');
    await click('[data-recommend-copy]');
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /"reasoning_effort":"none"/);
    await checkRequest('none');
    await check('effort','best');
    await checkHigh();
    await click('[data-recommend-copy]');
    const highCommand = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(highCommand, /"reasoning_effort":"high"/);
    assert.ok(highCommand.includes(await at('#recommendation pre').textContent()));
    await checkRequest('high');
    await click('[data-recommend-setup]');
    await click('#install-tab-1');
    assert.match(await at('#install').innerText(),/"reasoning_effort":"high"/);
    await page.reload();
    await at('#install').waitFor();
    await checkHigh();
    assert.match(await at('#install').innerText(),/"reasoning_effort":"high"/);
    for (const run of [...Object.values(data.benchmarks), ...Object.values(data.variants)]) {
      run.qualityV1.version = '1.4';
      run.truncatedCount = {gpqa:0,mmlu_pro:0,livecodebench:0,ifeval:0};
    }
    await load();
    await click('#quality-limits');
    assert.ok(await at('#fire-update').isVisible());
    assert.equal(await at('#fire-short').isVisible(),false);
    await checkScoreLabels();
    // In-memory measurements exercise both sides of the publication gate.
    data.cloud.models = data.cloud.models.filter(run => run !== unverified);
    // Keep the arithmetic mean distinct from the midpoint of p50 and p90.
    const timing = (effective, clock = 'http_submit_to_body', mean = effective * 0.8) => ({
      requests:240, reported:240, clock, total_ms:240*mean, mean_ms:mean,
      median_ms:effective*0.5, p90_ms:effective*1.5, score:1000000/(effective+10000),
      by_suite_mean_ms:{gpqa:mean*1.25,mmlu_pro:mean*0.75,ifeval:mean*0.5,livecodebench:mean*1.5}
    });
    for (const [i,run] of Object.values(data.benchmarks).entries()) run.solveTime = timing(12000+i*3000);
    for (const [i,run] of data.cloud.models.entries())
      run.solveTime = timing(5000+i*400, run.maker === 'OpenAI' ? 'codex_turn_to_exit' : 'claude_launch_to_exit');
    four.solveTime = timing(10000);
    const setup = '#sparks=4&pick=muse';
    // A missing local variant keeps every model on Token Speed, even models with timings.
    await load(setup);
    assert.equal(await view(),'solo');
    await checkHigh();
    await click('#options-button');
    assert.equal(await at('#chart-view label:has([value=solve])').isVisible(),false);
    high.solveTime = timing(20000);
    const haiku = data.cloud.models.find(run => run.slug === 'claude-haiku-5-5-none');
    delete haiku.solveTime;
    await load(setup);
    assert.equal(await view(),'solo');
    await checkHigh();
    // The last cloud timing changes both the headline axis and picks. Faster
    // 8K token rates for Muse High and higher FIRE for Haiku Medium now lose.
    haiku.solveTime = timing(2000,'claude_launch_to_exit');
    const winner = mark('cloud-' + haiku.slug);
    await load(setup);
    assert.equal(await view(),'solve');
    assert.equal(await at('.plot-mark').count(),local.length+cloud.length);
    assert.equal(await at(mark('muse4-high')).count(),0);
    assert.equal(+(await at(mark('muse4')).getAttribute('data-x')),50);
    assert.equal(+(await at(mark('muse4')).getAttribute('data-y')),100-four.qualityV1.score);
    assert.ok(Math.abs(+(await at(winner).getAttribute('data-x'))-100/1.2)<0.05);
    assert.match(await at('#fire-chart figcaption').innerText(),/Solve Speed/i);
    assert.match(await at('[data-recommend-proof=speed]').innerText(),/50[.]0/);
    const baseline = four.inputSizes['8192'].fresh;
    const card = await at('.recommend-timing').innerText();
    assert.match(await at('#solve-method').textContent(),/median/i);
    assert.match(await at('#solve-method').textContent(),/90th percentile|p90/i);
    for (const item of ['Median','90th percentile','5.00 s','15.00 s',baseline.effectiveTps.toFixed(2)+' tok/s',(baseline.actualMs/1000).toFixed(2)+' s'])
      assert.ok(card.includes(item), item);
    const tip = await at(mark('muse4')+' .mark-tip').textContent();
    assert.match(tip,/tok\/s/);
    assert.match(tip,/\b5[.]00 s/);
    assert.match(tip,/15[.]00 s/);
    await click('[data-recommend-proof=speed]');
    await checkPillars('#speed-data',four);
    const detail = await at('.proof-solve').innerText();
    for (const part of ['Median','90th percentile','Mean','5.00 s','15.00 s','8.00 s','10.00 s','6.00 s','4.00 s','12.00 s','240','50.0'])
      assert.ok(detail.includes(part),part);
    await close();
    await click('#options-button');
    assert.equal(await at('#input-sizes').isVisible(),false);
    await check('view','solo');
    await check('length',1024);
    assert.equal(+(await at(mark('muse4')).getAttribute('data-x')),four.inputSizes['1024'].fresh.soloScore);
    assert.equal(await at(winner).count(),1);
    await page.reload();
    await at('.plot-mark').first().waitFor();
    assert.equal(await view(),'solo');
    assert.equal(await at('[name=length]:checked').inputValue(),'1024');
    await check('view','team');
    assert.equal(+(await at(mark('muse4')).getAttribute('data-x')),four.teamV2['1024'].score);
    await check('view','solve');
    await click('[data-recommend-setup]');
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).has('input'),false);
    await page.reload();
    await at('#install').waitFor();
    assert.equal(await view(),'solve');
    assert.equal(+(await at(mark('muse4')).getAttribute('data-x')),50);
    await load(setup+'&input=32768');
    assert.equal(await view(),'solo');
    assert.equal(await at('[name=length]:checked').inputValue(),'32768');
    // Hold FIRE and the mean constant. Only the median and p90 change.
    // The 0.1 tie breaks differently even though both scores display 50.2.
    for (const [speed,pick] of [[50.2,'muse4'],[50.21,'muse4-high']]) {
      high.solveTime = timing(1000000/speed - 10000, 'http_submit_to_body', four.solveTime.mean_ms);
      await load(setup);
      assert.equal(await at('#model-picks [aria-pressed=true]').getAttribute('data-pick'),pick);
    }
    // Exact boundary scores exercise clamping. Filtering removes both outliers.
    for (const [key,value] of [['muse1',0],['muse2',100]]) {
      data.benchmarks[key].qualityV1.score = value;
      data.benchmarks[key].inputSizes['8192'].fresh.soloScore = value;
    }
    for (const run of data.cloud.models.filter(m => m.modelId === haiku.modelId))
      run.version = 'test-snapshot';
    await load();
    await click('#options-button');
    await check('view','solo');
    assert.deepEqual(await layout(320),{x:[0,100],y:[0,100]});
    await at('#compare-levels').selectOption(await comparison.getAttribute('value'));
    assert.ok(await at('.effort-lines line').count());
    const zoomed = await layout(1440);
    assert.ok(zoomed.x[1] - zoomed.x[0] < 100 && zoomed.y[1] - zoomed.y[0] < 100);
    assert.deepEqual(errors,[]);
    console.log('Chart, proof, recommendations and recipes passed under production CSP');
  } finally { await browser.close(); }
}
test().catch(e => { console.error(e); process.exitCode = 1; });
