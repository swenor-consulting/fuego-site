'use strict';

const get = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const icon = name => `<svg class="icon" aria-hidden="true"><use href="#${name}"/></svg>`;
const escapeHTML = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const countLabel = n => n === 1 ? '1 Spark' : n + ' Sparks';
const menu = get('.menu');
function setMenu(open) {
  menu.setAttribute('aria-expanded', open);
  get('header').classList.toggle('open', open);
}
menu.onclick = () => setMenu(menu.getAttribute('aria-expanded') !== 'true');
document.addEventListener('click', e => { if (!menu.contains(e.target)) setMenu(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && get('header').classList.contains('open')) {
    setMenu(false);
    menu.focus();
  }
});

// Embers rise from the flame's edges. Distances scale with the artwork.
function animateEmbers() {
  const layer = get('.embers');
  const control = get('#motion');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (!layer.animate || !CSS.supports('width', '1cqw')) return;
  const trails = [];
  const sources = [[25,65], [33,54], [40,71], [47,36], [52,24], [60,59], [68,47], [76,65]];
  for (let i = 0; i < 24; i++) {
    const [x, y] = sources[i % sources.length];
    const spark = document.createElement('span');
    spark.style.left = x + (Math.random() - .5) * 8 + '%';
    spark.style.top = y + (Math.random() - .5) * 12 + '%';
    layer.append(spark);
    const drift = (x < 50 ? -1 : 1) * (5 + Math.random() * 13);
    const lift = Math.min(y * .88, 24 + Math.random() * 28);
    const curve = (Math.random() - .5) * 12;
    const duration = 2800 + Math.random() * 3100;
    const frame = (dx, dy, angle, scale, opacity) => ({
      transform: `translate(${dx}cqw, ${dy}cqw) rotate(${angle}deg) scale(${scale})`, opacity
    });
    trails.push(spark.animate([
      frame(0, 0, 0, .4, 0),
      frame(drift * .2 + curve, -lift * .28, curve * 7, 1, .95),
      frame(drift * .55, -lift * .54, -curve * 3, .78, .68),
      frame(drift * .8 - curve, -lift * .8, drift * 3, .64, .42),
      frame(drift, -lift, 0, .2, 0)
    ], {duration, delay: -Math.random() * duration, iterations: Infinity}));
  }
  let paused = false;
  let visible = true;
  function update() {
    control.hidden = reduced.matches;
    control.title = paused ? 'Play embers' : 'Pause embers';
    control.setAttribute('aria-label', control.title);
    control.innerHTML = icon(paused ? 'play' : 'pause');
    for (const trail of trails) {
      if (paused || reduced.matches || !visible) trail.pause();
      else trail.play();
    }
  }
  control.onclick = () => { paused = !paused; update(); };
  reduced.addEventListener('change', update);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    update();
  }).observe(layer);
  update();
}
animateEmbers();

const resultKey = (pick, topo) => typeof pick.result === 'string' ? pick.result : pick.result[topo];
const networkName = (network, count) => count === 2 && network.pairLabel ? network.pairLabel : network.label;
const metricList = metrics => `<dl>${Object.entries(metrics).map(([key, value]) =>
  `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

function references(run) {
  const links = run.references.map(({label, url}) =>
    `<a href="${escapeHTML(url)}">${escapeHTML(label)} ${icon('out')}</a>`);
  links.push('<a href="benchmarks/v1.json">Test records</a>');
  return `<div class="sources"><h3>References</h3>${links.join('')}
    <small>Engine code and test records are public on GitHub.</small></div>`;
}

// The sample is local. Token boundaries are approximate and no model runs in the browser.
const rust = `use std::collections::VecDeque;
use std::time::{Duration, Instant};

struct Window {
    samples: VecDeque<(Instant, usize)>,
    horizon: Duration,
    tokens: usize,
}

impl Window {
    pub fn new(horizon: Duration) -> Self {
        Self {
            samples: VecDeque::new(),
            horizon,
            tokens: 0,
        }
    }

    pub fn record(&mut self, count: usize) {
        let now = Instant::now();
        self.samples.push_back((now, count));
        self.tokens += count;

        while let Some(&(time, n)) = self.samples.front() {
            if now.duration_since(time) <= self.horizon {
                break;
            }
            self.samples.pop_front();
            self.tokens -= n;
        }
    }

    pub fn rate(&self) -> f64 {
        let seconds = self.horizon.as_secs_f64();
        if seconds == 0.0 {
            return 0.0;
        }
        self.tokens as f64 / seconds
    }
}

#[test]
fn tracks_recent_tokens() {
    let mut window = Window::new(Duration::from_secs(2));
    window.record(60);
    window.record(30);
    assert_eq!(window.rate(), 45.0);
}`;
const tokens = rust.match(/\n| {2,}| ?\w{1,6}| ?::| ?->| ?./g);
function highlight(s) {
  return escapeHTML(s).replace(/\b(use|struct|let|impl|if|pub|fn|mut|as|while|break|return|self)\b/g, '<b>$1</b>')
    .replace(/\b([A-Z]\w*|usize|f64)\b/g, '<i>$1</i>');
}

function benchmarkLink(label, suite, url) {
  return `<a class="benchmark-link" href="${url}" target="_blank" rel="noopener noreferrer"
    aria-label="${label} (${suite} benchmark, opens in a new tab)">${label} ${icon('out')}</a>`;
}

const examples = {
  GSM8K: benchmarkLink('Math problems solved', 'GSM8K', 'https://huggingface.co/datasets/openai/gsm8k#dataset-summary'),
  HumanEval: benchmarkLink('Coding exercises passed', 'HumanEval', 'https://huggingface.co/datasets/openai/openai_humaneval#dataset-summary'),
  'MMLU-Pro': benchmarkLink('Knowledge questions answered', 'MMLU-Pro', 'https://huggingface.co/datasets/TIGER-Lab/MMLU-Pro'),
  IFEval: benchmarkLink('Instructions followed', 'IFEval', 'https://huggingface.co/datasets/google/IFEval'),
  GPQA: benchmarkLink('Science questions solved', 'GPQA', 'https://huggingface.co/datasets/fingertap/GPQA-Diamond'),
  LiveCodeBench: benchmarkLink('Coding challenges passed', 'LiveCodeBench', 'https://livecodebench.github.io/')
};

function statusBadge() {
  return `<span class="state">${icon('verified')}Ready</span>`;
}

function byline(model, run) {
  const variant = run?.qualityV1?.quantization || model.quantization;
  const link = run?.modelCard ? `<a class="benchmark-link" href="${run.modelCard}" target="_blank" rel="noopener noreferrer"
    aria-label="Model card for ${model.title} (opens in a new tab)">Model card ${icon('out')}</a>` : '';
  return `<span class="byline">By ${escapeHTML(model.maker)}${variant ? ' · ' + escapeHTML(variant) : ''}<span> · ${escapeHTML(model.family)} family</span>${link}</span>`;
}

const contextLabel = n => n % 1024 === 0 ? n / 1024 + 'K' : n.toLocaleString('en-US');
const replyLabel = ms => ms == null ? 'Not measurable' : (ms / 1000).toFixed(2) + ' s';
const waitLabel = ms => ms == null ? 'Not reached' : ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s';

function modelDetails(row) {
  const {model, pick, run, setup, capacity} = row;
  const words = (Math.round(capacity * .75 / 1000) * 1000).toLocaleString('en-US');
  const metrics = {[run.workload]: run.decode + ' tok/s', ...run.metrics, ...run.quality};
  const summary = run.testSummary;
  const checks = ['GSM8K', 'HumanEval'].filter(suite => summary.suites[suite]).map(suite => {
    const [passed, total] = summary.suites[suite];
    return `<div>${examples[suite]}<strong>${passed} of ${total}</strong></div>`;
  }).join('');
  return `<article class="model-answer ready">
    <div class="answer-meta">${statusBadge()}<strong>${setup}</strong>${byline(model, run)}</div>
    <h3>${escapeHTML(pick.rank)}</h3><p>${escapeHTML(pick.best)}</p>
    <p class="test-caption">${escapeHTML(run.testLabel)}${run.replyMs ? ' · ' + replyLabel(run.replyMs) + ' for a 256-token reply' : ''}</p>
    <div class="answer-facts">
      <div><span>FIRE Score</span>${testScore(row)}</div>
      ${run.speedScore != null ? `<div><span>Speed Score</span>${speedButton(row)}</div>` : ''}
      <div><span>Time to first text</span><strong>${waitLabel(run.firstTokenMs)}</strong></div>
      <div><span>Writing speed</span><strong>${run.decode} <small>tokens/sec</small></strong></div>
      <div><span>Context limit</span><strong>${contextLabel(capacity)} <small>tokens</small></strong><small>About ${words} English words</small></div>
    </div>
    ${firePillars(run)}
    <div class="answer-actions">
      <button class="primary" id="jump-install" aria-controls="install">Set up ${model.short}${icon('arrow')}</button>
      <button class="watch" aria-controls="streams" aria-expanded="false">${icon('play')}Watch sample</button>
    </div>
    <div id="streams" hidden>
      <div class="controls"><button class="pause" aria-label="Pause">${icon('pause')}</button>
        <button class="restart" aria-label="Replay">${icon('replay')}</button>
        <span>Sample playback at the measured writing speed</span></div>
      <div class="lane"><progress aria-label="${model.title} playback"></progress><pre aria-hidden="true"></pre></div>
    </div>
    ${checks ? `<div class="diagnostics"><h3>Math and coding checks</h3>${checks}</div>` : ''}
    <details id="technical"><summary>Technical details, benchmarks and sources</summary>
      <div class="test-data"><article>
        <code>${model.name} · ${model.engine}</code>
        <p>${pick.tradeoff} This recipe uses a ${capacity.toLocaleString('en-US')}-token context. Word counts are estimates for English.</p>
        ${metricList(metrics)}
        ${run.exact ? `<p class="parity">${icon('check')} Exact greedy parity on the tested prompts</p>` : ''}
        <p>${run.note}</p>${references(run)}
      </article></div>
    </details>
  </article>`;
}

function comparison(entries, setup) {
  const speedNote = entries.length > 1 ? 'Coding prompts can vary by setup. Sample times are estimates.' :
    'The sample time is an estimate based on a coding test. Actual replies vary by task.';
  const cells = (tag, render) => entries.map(entry =>
    `<${tag} class="${entry.run.status}"${tag === 'th' ? ' scope="col"' : ''}>${render(entry)}</${tag}>`
  ).join('');
  const row = (label, render, note = '', className = '') =>
    `<tr class="${className}"><th scope="row">${label}${note ? `<small>${note}</small>` : ''}</th>${cells('td', render)}</tr>`;
  const mixed = new Set(entries.map(entry => fireVersion(entry.run))).size > 1;
  const qualityRow = row('FIRE Score', testScore,
    mixed ? fireDifference : 'Answer quality out of 100. Select a score for details.');
  const checks = ['GSM8K', 'HumanEval'].filter(suite => entries.every(e => e.run.testSummary?.suites[suite]))
    .map(suite => row(examples[suite], ({run}) => {
      const counts = run.testSummary?.suites[suite];
      return `<strong class="number">${counts[0]} <small>of ${counts[1]}</small></strong>`;
    })).join('');
  const columns = cells('th', ({model, run}) => {
    return `${statusBadge()}
      <span class="status-note">Speed and quality tested</span>
      <span class="model-title">${model.title}</span>${byline(model, run)}`;
  });
  const details = entries.map(({model, run, pick, capacity}) => {
    const metrics = {[run.workload]: run.decode + ' tok/s', ...run.metrics, ...run.quality};
    return `<article>
      <h3>${model.title}</h3>
      ${byline(model)}<code>${model.name} · ${model.engine}</code>
      <p>${pick.tradeoff} The recipe sets a ${capacity.toLocaleString('en-US')}-token context.</p>
      ${metricList(metrics)}
      ${run.exact ? `<p class="parity">${icon('check')} Exact greedy parity on the tested prompts</p>` : ''}
      <p>${run.note}</p>${references(run)}
    </article>`;
  }).join('');
  return `<table class="comparison ${entries.length === 1 ? 'solo' : 'multiple'}">
    <caption class="sr">Models for ${setup}</caption>
    <thead><tr><th scope="col"><span class="setup-label">Your setup</span><span class="setup">${setup}</span></th>${columns}</tr></thead>
    <tbody>
      ${row('Best for', ({pick}) => `<strong class="purpose">${pick.rank}</strong><p>${pick.best}</p>`, '', 'use')}
      ${qualityRow}
      ${fireSkills.map(([suite, label]) => row(label, ({run}) => fireCount(run,suite), '', 'fire-skill-row')).join('')}
      ${entries.every(e => e.run.speedScore != null) ? row('Speed Score', speedButton, 'Uses the speed test selected on the chart.') : ''}
      ${row('Time for a reply', ({run}) => `<strong class="number">${replyLabel(run.replyMs)}</strong>`, 'Includes the wait and all 256 tokens.')}
      ${row('Time to first text', ({run}) =>
        `<strong class="number">${run.firstTokenMs.toLocaleString('en-US', {maximumFractionDigits: 1})} <small>ms</small></strong>`,
        'Wait for a reply to start with one user. 1,000 ms is one second.', 'latency')}
      ${row('Writing speed', ({run}) => `<strong class="number">${run.decode} <small>tokens/sec</small></strong>
        <span class="rate-note">About ${(tokens.length / Number(run.decode)).toFixed(1)} seconds for the sample</span>
        ${run.topology === 'unspecified' ? '<span class="rate-note">The test did not record the connection type.</span>' : ''}`,
        'How fast the model writes code once it starts. A token is a small piece of text.', 'timing')}
      ${row('How much fits in one chat', ({capacity}) => `<strong class="number">${(Math.round(capacity * .75 / 1000) * 1000).toLocaleString('en-US')} <small>words</small></strong>`,
        'Approximate limit for files, messages and replies in English.')}
      ${checks}
      ${row('Installation', ({pick, model}) => `<button class="primary" data-model="${pick.model}" aria-controls="install" aria-expanded="false">Set up ${model.short} ${icon('arrow')}</button>`, '', 'setup-actions')}
    </tbody>
  </table>
  <p class="comparison-note">${speedNote} <a href="#method">How we test</a></p>
  <details id="technical">
    <summary>Technical details, benchmarks and sources</summary>
    <div class="test-data">${details}</div>
  </details>`;
}

function bindPlayback(entries) {
  if (entries.length > 1) {
    const target = get('.timing th');
    target.insertAdjacentHTML('beforeend', `<button class="watch" aria-expanded="false" aria-controls="streams">${icon('play')}Watch sample</button>`);
    get('.timing').insertAdjacentHTML('afterend', `<tr id="streams" hidden>
      <th scope="row">Code sample<div class="controls">
        <button class="pause" aria-label="Pause">${icon('pause')}</button>
        <button class="restart" aria-label="Replay">${icon('replay')}</button></div></th>
      ${entries.map(({model}) => `<td><div class="lane"><progress aria-label="${model.title} playback"></progress><pre aria-hidden="true"></pre></div></td>`).join('')}
    </tr>`);
  } else {
    get('#jump-install').onclick = () => {
      get('#install-title').focus({preventScroll:true});
      get('#install').scrollIntoView();
    };
  }
  const streams = get('#streams');
  const watch = get('.watch');
  const pause = get('.pause');
  const lanes = all('.lane').map((element, i) => ({
    output: element.querySelector('pre'), bar: element.querySelector('progress'),
    speed: Number(entries[i].run.decode)
  }));
  let elapsed = 0, previous = 0, frame = 0, finished = false;
  function paint(now) {
    if (!streams.isConnected || streams.hidden) return;
    if (previous) elapsed += (now - previous) / 1000;
    previous = now;
    finished = true;
    for (const {output, bar, speed} of lanes) {
      const end = Math.min(tokens.length, Math.floor(elapsed * speed));
      if (end !== tokens.length) finished = false;
      if (end && end === bar.value) continue;
      bar.max = tokens.length;
      bar.value = end;
      output.innerHTML = highlight(tokens.slice(0, end).join(''));
      output.scrollTop = output.scrollHeight;
    }
    if (finished) stop();
    else frame = requestAnimationFrame(paint);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = previous = 0;
    pause.innerHTML = icon('play');
    pause.setAttribute('aria-label', finished ? 'Play again' : 'Resume');
  }
  function play(restart) {
    stop();
    if (restart || finished) elapsed = 0;
    pause.innerHTML = icon('pause');
    pause.setAttribute('aria-label', 'Pause');
    frame = requestAnimationFrame(paint);
  }
  watch.onclick = () => {
    streams.hidden = !streams.hidden;
    watch.setAttribute('aria-expanded', !streams.hidden);
    watch.innerHTML = streams.hidden ? icon('play') + 'Watch sample' : 'Hide sample';
    if (streams.hidden) stop();
    else play(true);
  };
  pause.onclick = () => frame ? stop() : play(false);
  get('.restart').onclick = () => play(true);
}

function recipes(data, tier, pick, topo, run, effort) {
  const r = data.install;
  const index = run.qualityV1;
  const m = data.models[pick.model];
  const args = run.maxSeq ? m.args.replace(/--max-seq \d+/, '--max-seq ' + run.maxSeq) : m.args;
  const count = tier.count, group = pick.group;
  const nodes = r.addresses.slice(0, count);
  const network = data.topologies[topo];
  const values = {
    ...m, args, effort, checkTokens: effort === 'none' ? 128 : 2048, revision: index?.engineRevision || data.engineReport || "HEAD", group, topo, countLabel: countLabel(count), ips: nodes.join(' '),
    first: count === 1 ? '127.0.0.1' : nodes[0],
    network: count === 1 ? 'Bind to loopback.' : networkName(network, count) + '. ' +
      network[group === 2 ? 'pair' : 'group']
  };
  const fill = line => line.replace(/(?<!\$)\{(\w+)\}/g, (_, key) => values[key]);
  values.prerequisites = fill(r.prerequisites);
  if (index) values.prerequisites += ` Use the tested ${index.quantization} weights at revision ${index.weightsRevision}.`;
  values.prerequisites += ` Include "reasoning_effort":"${effort}" in each chat request.`;
  const launch = r[pick.launch];
  values.commands = [...r.build, ...(group > 1 ? r.mapping : []), ...launch, ')'].map(fill).join('\n');
  values.verify = r.verify.map(fill).join('\n');
  return {
    note: values.prerequisites,
    verify: values.verify,
    prompt: r.agent.map(fill).filter(Boolean).join('\n\n'),
    cli: [values.prerequisites, values.network].filter(Boolean).map(t => '# ' + t).join('\n') +
      '\n\n' + values.commands
  };
}

function installPanel(data, tier, pick, topo, {run, effort}) {
  const model = data.models[pick.model];
  const recipe = recipes(data, tier, pick, topo, run, effort);
  const id = 'install';
  const tabs = ['Ask an AI assistant', 'Terminal commands'];
  const tab = (label, n) => `<button role="tab" id="${id}-tab-${n}" aria-controls="${id}-panel-${n}" aria-selected="${n === 0}" tabindex="${n ? -1 : 0}">${label}</button>`;
  const panel = (value, n) => `<pre id="${id}-panel-${n}" tabindex="0" role="tabpanel" aria-labelledby="${id}-tab-${n}" ${n ? 'hidden' : ''}><code>${escapeHTML(value)}</code></pre>`;
  const connection = tier.count === 1 ? 'Local' : networkName(data.topologies[topo], tier.count);
  const weights = run.references.filter(link => link.url.startsWith('https://huggingface.co/'));
  return `<div class="kicker">03 / Installation</div>
      <h2 id="install-title" tabindex="-1">Set up ${model.title}</h2>
      <p class="context">${countLabel(tier.count)} · ${connection} · Thinking ${effortLabels[effort]} · Ready</p>
      <p class="intro-help">You’ll need the model files; Fuego itself is public on GitHub. Copy the instructions into Claude Code, Codex or OpenCode on your Spark, or use the terminal commands.</p>
      <details><summary>Requirements and model files</summary>
      <p class="caption">${recipe.note}</p>
      <div class="weights">${weights.map((link, index) =>
        `<a href="${!index && run.qualityV1 ? link.url + '/tree/' + run.qualityV1.weightsRevision : link.url}">${index ? 'Draft weights' : 'Model weights'} ${icon('out')}</a>`).join('')}</div></details>
      <div class="recipe">
        <div class="tabs"><div role="tablist" aria-label="Installation method for ${model.name}">${tabs.map(tab).join('')}</div>
          <button class="copy">${icon('copy')}Copy</button></div>
        ${panel(recipe.prompt, 0)}${panel(recipe.cli, 1)}
      </div>
      <span role="status" class="notice"></span>
      <div id="verification" hidden>
        <h3>Verify the server</h3>
        <p class="caption">Leave Fuego running. In another terminal on rank 0, use the same server address you chose above. Look for status <code>ok</code>, generated code and a token rate.</p>
        <div class="recipe">
          <div class="tabs">Health and speed check<button class="copy">${icon('copy')}Copy</button></div>
          <pre tabindex="0"><code>${escapeHTML(recipe.verify)}</code></pre>
        </div>
        <span role="status" class="notice"></span>
      </div>
      <a class="text-link" href="#speeds">Back to models ${icon('arrow')}</a>`;
}

function activateTab(active) {
  for (const tab of active.parentElement.children) {
    tab.setAttribute('aria-selected', tab === active);
    tab.tabIndex = tab === active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = tab !== active;
  }
  get('#verification').hidden = active.id !== 'install-tab-1';
  active.focus();
}

async function copy(button) {
  const recipe = button.closest('.recipe');
  const panel = recipe.querySelector('pre:not([hidden])');
  const message = recipe.nextElementSibling;
  try {
    await navigator.clipboard.writeText(panel.textContent);
    button.innerHTML = icon('check') + 'Copied';
    message.textContent = 'Copied to clipboard.';
    message.classList.add('sr');
  } catch {
    panel.focus();
    const range = document.createRange();
    range.selectNodeContents(panel);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    message.classList.remove('sr');
    message.textContent = 'Recipe selected. Press Ctrl+C or Command+C to copy.';
  }
  setTimeout(() => {
    button.innerHTML = icon('copy') + 'Copy';
    message.textContent = '';
  }, 3000);
}

// Keep maker and family choices visible and independently keyboard accessible.
function modelFilters(container, rows, refresh) {
  const fields = [];
  for (const [key, label] of [['maker','makers'], ['family','families']]) {
    const options = [...new Set(rows.map(row => row.model[key]).filter(Boolean))].sort();
    if (options.length < 2) continue;
    const group = document.createElement('div');
    group.className = 'facet';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Filter by ' + key);
    const field = {key, value: ''};
    function select(value) {
      field.value = value;
      for (const button of group.children) button.setAttribute('aria-pressed', button.value === value);
    }
    for (const value of ['', ...options]) {
      const button = document.createElement('button');
      button.value = value;
      button.textContent = value || 'All ' + label;
      button.onclick = () => { select(value); refresh(); };
      group.append(button);
    }
    field.reset = () => select('');
    field.reset();
    fields.push(field);
    container.append(group);
  }
  return fields;
}

// For larger catalogs, keep the shortlist independent of filtering and pagination.
function modelBrowser(container, entries, onChoose) {
  const pageSize = 6;
  const selected = new Set();
  let page = 0;
  container.innerHTML = `<div class="filters">
      <input type="search" aria-label="Search models" placeholder="Search models or tasks">
    </div>
    <div class="list-bar"><p tabindex="-1" role="status"></p><button class="reset">Clear filters</button></div>
    <ul class="matches"></ul>
    <div class="pages"><button class="previous">Previous</button><span></span><button class="next">Next</button></div>
    <div class="shortlist" hidden><div></div><button class="primary"></button></div>`;
  const find = selector => container.querySelector(selector);
  const search = find('input');
  const facets = modelFilters(find('.filters'), entries, () => search.oninput());
  const summary = find('[role=status]');
  const list = find('.matches');
  const tray = find('.shortlist');
  function syncSelection() {
    for (const button of list.querySelectorAll('[data-choose]')) {
      const checked = selected.has(entries[button.dataset.choose]);
      button.setAttribute('aria-pressed', checked);
      button.disabled = !checked && selected.size === 2;
      button.innerHTML = checked ? icon('check') + 'Selected' : 'Compare';
    }
    tray.hidden = !selected.size;
    tray.firstElementChild.innerHTML = [...selected].map(({model}, index) =>
      `<button data-remove="${index}"><span class="sr">Remove </span>${model.title} <span aria-hidden="true">×</span></button>`).join('');
    tray.lastElementChild.textContent = selected.size === 2 ? 'Compare 2 models' : 'View results';
  }
  function refresh() {
    const words = search.value.toLowerCase().trim().split(/\s+/);
    const matches = entries.filter(({model, pick}) => {
      const text = [model.title, model.name, model.maker, model.family, pick.rank, pick.best, ...(model.tags || [])].join(' ').toLowerCase();
      return words.every(word => text.includes(word)) && facets.every(item => {
        const key = item.key;
        return !item.value || item.value === model[key];
      });
    });
    const start = page * pageSize;
    const pages = Math.ceil(matches.length / pageSize);
    summary.textContent = matches.length ? `${matches.length} ${matches.length === 1 ? 'model' : 'models'} for your setup` :
      'No matches. Try a different search or clear the filters.';
    find('.reset').hidden = !search.value && !facets.some(item => item.value);
    list.innerHTML = matches.slice(start, start + pageSize).map(entry => {
      const {model, pick, run} = entry;
      const index = entries.indexOf(entry);
      return `<li class="${run.status}">
        <div><h3>${model.title}</h3>${byline(model, run)}</div>
        <div><strong>${pick.rank}</strong><p>${pick.best}</p>${firePillars(run)}</div>
        <div class="match-metrics">${testScore(entry, entry.setup)}<small>${run.decode} tokens/sec</small></div>
        <div class="list-actions" role="group" aria-label="${model.title}">
          <button data-view="${index}">View results</button><button data-choose="${index}"></button>
        </div></li>`;
    }).join('');
    find('.pages').hidden = pages < 2;
    find('.pages span').textContent = `Page ${page + 1} of ${pages}`;
    find('.previous').disabled = !page;
    find('.next').disabled = page + 1 >= pages;
    syncSelection();
  }
  function navigate(next) {
    page = next;
    refresh();
    summary.focus({preventScroll:true});
    summary.scrollIntoView();
  }
  search.oninput = () => { page = 0; refresh(); };
  find('.reset').onclick = () => {
    search.value = '';
    facets.forEach(item => item.reset());
    search.oninput();
    search.focus();
  };
  find('.previous').onclick = () => navigate(page - 1);
  find('.next').onclick = () => navigate(page + 1);
  list.onclick = event => {
    const button = event.target.closest('button');
    if (!button || button.hasAttribute('data-score')) return;
    if (button.hasAttribute('data-view')) return onChoose([entries[button.dataset.view]]);
    const entry = entries[button.dataset.choose];
    if (selected.has(entry)) selected.delete(entry);
    else if (selected.size < 2) selected.add(entry);
    syncSelection();
  };
  tray.firstElementChild.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    selected.delete([...selected][button.dataset.remove]);
    syncSelection();
    (tray.hidden ? search : tray.firstElementChild.firstElementChild).focus();
  };
  tray.lastElementChild.onclick = () => onChoose([...selected]);
  refresh();
}

function testScore(row, setup = row.setup) {
  const {testSummary, qualityV1} = row.run;
  if (!testSummary) return '';
  const value = qualityV1 ? qualityV1.score.toFixed(1) + ' / 100' :
    testSummary.passed + ' of ' + testSummary.total;
  const label = qualityV1 ? 'FIRE Score' : 'Tests passed';
  return `<button class="score-button" data-score="${row.key}" aria-haspopup="dialog" aria-controls="speed-dialog"
    aria-label="${label}, ${value} for ${row.model.title} on ${setup}. View breakdown">
    ${value}${icon('arrow')}</button>`;
}

function speedButton(row) {
  return `<button class="score-button" data-speed="${row.key}" data-breakdown
    aria-haspopup="dialog" aria-controls="speed-dialog" aria-label="Speed Score ${row.run.speedScore.toFixed(1)} for ${escapeHTML(row.model.title)} on ${row.setup}. View breakdown">
    ${row.run.speedScore.toFixed(1)} / 100${icon('arrow')}</button>`;
}

const usd = amount => '$' + amount.toFixed(2);
const apiRates = price => `${usd(price.inputPerMillion)} in · ${usd(price.outputPerMillion)} out per 1M tokens`;

function cloudDate(run, markup = true) {
  const stamp = (label, date) => markup ? `<time datetime="${date}">${label} ${date}</time>` : `${label} ${date} `;
  const quality = run.qualityAt.slice(0, 10), speed = run.speedAt.slice(0, 10);
  return quality === speed ? stamp('Tested', quality) : stamp('FIRE', quality) + stamp('Speed', speed);
}

function orderBy(metric) {
  const value = ({run, capacity}) => metric === 'capacity' ? capacity : metric === 'quality' ? run.qualityV1?.score :
    metric === 'decode' ? Number(run.decode) : run[metric];
  return (a, b) => {
    const x = value(a), y = value(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return metric.endsWith('Ms') ? x - y : y - x;
  };
}

function chartReady({run, missing, cloud}) {
  const valid = n => Number.isFinite(n) && n >= 0 && n <= 100;
  if (missing || !run.testSummary || !valid(run.qualityV1?.score) || !valid(run.speedScore)) return false;
  const positive = n => Number.isFinite(n) && n > 0;
  if (![run.actualMs, run.effectiveTps, run.promptTokens, run.completionTokens].every(positive)) return false;
  if (run.delivery === 'buffered') return cloud && !('firstTokenMs' in run || 'decode' in run);
  return run.delivery === 'streamed' && positive(run.firstTokenMs) && positive(Number(run.decode)) &&
    run.actualMs > run.firstTokenMs;
}

const effortLabels = {none:'Off', low:'Low', medium:'Medium', high:'High', xhigh:'Extra high', max:'Max', adaptive:'Auto', enabled:'On'};
const comparisonModes = {best:'Best value', fastest:'Fastest', all:'All settings'};
const orderedEfforts = ['none','low','medium','high','xhigh','max'];

const modelGroup = row => row.cloud ? 'cloud:' + row.model.modelId : row.profile;

// Rank one common metric across the catalog, before rounding for display.
function markBestValue(rows, useSolve) {
  const candidates = new Map();
  for (const row of rows) {
    const base = row.cloud ? row.model : row.base;
    const trial = row.cloud ? base.timings['8192'] : base.inputSizes?.['8192']?.fresh;
    if (!trial) continue;
    const run = {...base, ...trial, speedScore:trial.soloScore};
    if (!row.cloud) run.delivery = 'streamed';
    if (!chartReady({cloud:row.cloud, run})) continue;
    const suites = Object.keys(run.qualityV1.categories);
    const correct = suites.reduce((total, name) => total + run.testSummary.suites[name][0], 0);
    const fire = 100 * correct / 240;
    const speed = useSolve ? base.solveTime.score : 100 * trial.effectiveTps / (trial.effectiveTps + 50);
    const id = modelGroup(row);
    if (!candidates.has(id)) candidates.set(id, []);
    candidates.get(id).push({row, speed, value:(fire + speed) / 2});
  }
  // Prefer Off, then the lowest fixed effort. Compare unranked modes by measured speed.
  for (const group of candidates.values()) {
    const best = Math.max(...group.map(item => item.value));
    const tied = group.filter(item => best - item.value <= 0.1 + 1e-12);
    const ranked = tied.filter(item => orderedEfforts.includes(item.row.effort));
    const lowest = ranked.sort((a,b) => orderedEfforts.indexOf(a.row.effort) - orderedEfforts.indexOf(b.row.effort))[0];
    const finalists = tied.filter(item => item === lowest || !orderedEfforts.includes(item.row.effort));
    const {row} = lowest?.row.effort === 'none' ? lowest :
      finalists.sort((a,b) => b.speed - a.speed || a.row.key.localeCompare(b.row.key))[0];
    row.bestValue = true;
    row.bestValueUsesSolve = useSolve;
    row.setup += ' · Fuego’s pick';
  }
}

function effortFamily(row) {
  const q = row.run.qualityV1;
  if (row.cloud) return JSON.stringify(['cloud', row.model.maker, row.model.modelId, row.model.version || null]);
  return JSON.stringify([row.profile, q?.engineRevision, q?.weightsRevision, q?.quantization]);
}

// Use the same linear projection for ticks, dots and connections. Keep at
// least 15 points of context so a small difference never fills the plot.
function scoreAxis(values) {
  const low = Math.min(...values), high = Math.max(...values);
  const pad = Math.max(2.5, (high - low) / 10);
  let min = Math.max(0, Math.floor((low - pad) / 5) * 5);
  let max = Math.min(100, Math.ceil((high + pad) / 5) * 5);
  if (max - min < 15) {
    min = Math.max(0, Math.min(85, Math.round(((low + high) / 2 - 7.5) / 5) * 5));
    max = min + 15;
  }
  const step = max - min <= 45 ? 5 : max - min <= 80 ? 10 : 20;
  min = Math.floor(min / step) * step;
  max = Math.ceil(max / step) * step;
  const ticks = Array.from({length:(max - min) / step + 1}, (_,i) => min + i * step);
  return {min, max, ticks, percent: value => 100 * (value - min) / (max - min)};
}

function scatter(rows, matchesSetup, team, comparing, solve, allSettings) {
  const speedAxis = scoreAxis(rows.map(row => row.run.speedScore));
  const fireAxis = scoreAxis(rows.map(row => row.run.qualityV1.score));
  const left = row => speedAxis.percent(row.run.speedScore);
  const top = row => 100 - fireAxis.percent(row.run.qualityV1.score);
  const zoomed = [speedAxis,fireAxis].some(axis => axis.min > 0 || axis.max < 100);
  const grid = (axis, coord) => axis.ticks.slice(1,-1).map(value => {
    const pos = axis.percent(value) + '%';
    return coord === 'x' ? `<line x1="${pos}" x2="${pos}" y2="100%"/>` :
      `<line y1="${pos}" y2="${pos}" x2="100%"/>`;
  }).join('');
  const tick = n => `<span>${n}</span>`;
  function connections() {
    if (!comparing || rows.length < 2) return '';
    const first = rows[0], index = first.run.qualityV1;
    if (first.cloud ? !first.model.version || first.model.version === first.model.modelId :
        !index.engineRevision || !index.weightsRevision || !index.quantization) return '';
    const points = new Map(rows.map(row => [row.effort, row]));
    const lines = orderedEfforts.slice(1).map((name, i) => {
      const a = points.get(orderedEfforts[i]), b = points.get(name);
      if (!a || !b || effortFamily(a) !== effortFamily(b) || fireVersion(a.run) !== fireVersion(b.run)) return '';
      return `<line x1="${left(a)}%" y1="${top(a)}%" x2="${left(b)}%" y2="${top(b)}%"/>`;
    }).join('');
    return `<svg class="effort-lines tone-${first.tone}" aria-hidden="true">${lines}</svg>`;
  }
  function mark(row) {
    const {run, model, key, setup, tone} = row;
    const x = run.speedScore, y = run.qualityV1.score;
    const detail = `FIRE Score ${y.toFixed(1)} · Speed ${x.toFixed(1)}`;
    const metadata = row.cloud ? [cloudDate(run, false) + 'UTC', run.delivery === 'buffered' ? 'Buffered' : 'Streamed',
      ...(Number.isFinite(run.replyCost) ? [`Est. ${usd(run.replyCost)} per 1,000 replies`, apiRates(run.apiPricing)] : [])] :
      [contextLabel(row.capacity) + ' context limit', '$0/token in local API fees'];
    const info = [];
    if (run.token8k) info.unshift(`8K · ${run.token8k.effectiveTps.toFixed(2)} tok/s · ${replyLabel(run.token8k.actualMs)} per reply`);
    if (run.solveTime) info.unshift(`Median ${replyLabel(run.solveTime.median_ms)} · 90th percentile ${replyLabel(run.solveTime.p90_ms)}`);
    const skills = fireSkills.map(([suite, name]) => name + ' ' + run.testSummary.suites[suite].join(' of '));
    const label = escapeHTML([model.title, setup, detail, ...skills, ...info, ...metadata].join(' · '));
    const showConnection = !row.cloud && rows.some(other => other.tier === row.tier &&
      other.pick?.model === row.pick.model && other.profile !== row.profile);
    const name = comparing ? effortLabels[row.effort] : row.cloud ?
      model.title.replace(/^Claude /, '') :
      (model.short || model.title) + ' · ' + (showConnection ? row.hardware : countLabel(row.tier.count));
    const caption = allSettings && rows.some(other => other !== row && modelGroup(other) === modelGroup(row))
      ? name + ' · ' + effortLabels[row.effort] : name;
    const showLabel = !allSettings || rows.length <= 16 || row.bestValue || matchesSetup(row);
    return `<button class="plot-mark tone-${tone} ${matchesSetup(row) ? 'on-setup' : ''}"
      data-left="${left(row)}" data-top="${top(row)}" data-result="${key}" data-x="${x}" data-y="${100-y}" aria-label="${label}. ${row.cloud ? 'Compare results' : 'Select this setup'}"
      ${row.cloud ? 'aria-haspopup="dialog" aria-controls="speed-dialog"' : 'aria-controls="recommendation"'}>
      <span class="plot-dot"></span>${showLabel ? `<span class="mark-label">${escapeHTML(caption)}</span>` : ''}
      <span class="mark-tip">${escapeHTML(model.title)} · ${escapeHTML(setup)}<br>${detail}${firePillars(run)}${info.join('<br>')}
        <span class="tip-meta">${metadata.join('<br>')}</span>
      </span>
    </button>`;
  }
  const legend = [...new Map(rows.filter(row => !row.cloud).map(row => [row.tier.count, row.tone]))].sort(([a],[b]) => a-b)
    .map(([count,tone]) => `<span class="tone-${tone}"><i></i>${countLabel(count)}</span>`).join('');
  const cloudKey = rows.some(row => row.cloud) ? '<span class="tone-cloud"><i></i>Cloud</span>' : '';
  const speed = solve ? 'Solve Speed Score' : team ? 'Team Speed Score' : 'Token Speed Score';
  return `<figure class="fire-graph" aria-label="FIRE Score ${fireAxis.min} to ${fireAxis.max} versus ${speed} ${speedAxis.min} to ${speedAxis.max}, both out of 100">
    <div class="graph-cap"><span><img alt="" width="17" height="20" src="assets/flame.svg"> FIRE Score ↑</span><div class="plot-key">${legend}${cloudKey}</div></div>
    <div class="graph-frame">
      <div class="plot-field">
        <div class="plot-y" aria-hidden="true">${fireAxis.ticks.slice().reverse().map(tick).join('')}</div>
        <svg class="plot-grid" aria-hidden="true">${grid(speedAxis,'x')}${grid(fireAxis,'y')}</svg>
        <svg class="leader-lines" aria-hidden="true"></svg>
        ${connections()}${rows.map(mark).join('')}
      </div>
      <div class="plot-x" aria-hidden="true">${speedAxis.ticks.map(tick).join('')}</div>
    </div>
    <figcaption>${speed} →${zoomed ? '<span>Zoomed axes · Scores out of 100</span>' : ''}</figcaption>
  </figure>`;
}

// Place names in the nearest free space. The dots always stay at the measured coordinates.
function arrangeLabels(chart) {
  const field = chart.querySelector('.plot-field');
  if (!field || !field.clientWidth) return;
  const width = field.clientWidth, height = field.clientHeight;
  const marks = [...field.querySelectorAll('.plot-mark')].map(mark => ({
    mark, x:width * mark.dataset.left / 100, y:height * mark.dataset.top / 100
  })).sort((a,b) => a.y - b.y);
  const occupied = marks.map(({x,y}) => ({x:x-12,y:y-12,w:24,h:24}));
  const lines = [];
  for (const {mark,x,y} of marks) {
    if (mark.matches(':hover,:focus-visible')) placeTip(mark);
    const label = mark.querySelector('.mark-label');
    if (!label) continue;
    label.hidden = false;
    const w = label.offsetWidth, h = label.offsetHeight;
    const choices = [];
    for (let offset = 0; offset <= 120; offset += 6) {
      for (const left of [x+14, x-w-14, x-w/2]) {
        const l = Math.min(width-w, Math.max(0,left));
        for (const top of [y-h/2+offset, y-h/2-offset]) {
          if (l < 0 || top < 0 || top+h > height) continue;
          if (occupied.some(r => l < r.x+r.w+2 && l+w+2 > r.x && top < r.y+r.h+2 && top+h+2 > r.y)) continue;
          const dx = Math.max(l-x, x-l-w, 0);
          choices.push({l,top,cost:Math.hypot(dx,offset) + Math.abs(l+w/2-x)*.12});
        }
      }
      if (choices.length && offset > 30) break;
    }
    label.hidden = !choices.length;
    if (label.hidden) continue;
    const {l,top} = choices.sort((a,b) => a.cost-b.cost)[0];
    label.style.left = (l-x+mark.offsetWidth/2) + 'px';
    label.style.top = (top-y+mark.offsetHeight/2) + 'px';
    occupied.push({x:l,y:top,w,h});
    const endX = Math.max(l,Math.min(l+w,x)), endY = Math.max(top,Math.min(top+h,y));
    if (Math.hypot(endX-x,endY-y) > 15)
      lines.push(`<line x1="${x}" y1="${y}" x2="${endX}" y2="${endY}"/>`);
  }
  field.querySelector('.leader-lines').innerHTML = lines.join('');
}

// Keep the tooltip inside the chart, even for edge points and narrow phones.
function placeTip(mark) {
  const tip = mark.querySelector('.mark-tip');
  if (!tip.offsetWidth) return;
  const bounds = mark.closest('.fire-graph').getBoundingClientRect();
  const point = mark.getBoundingClientRect();
  const left = Math.min(bounds.right - tip.offsetWidth - 8,
    Math.max(bounds.left + 8, point.left + (point.width - tip.offsetWidth) / 2));
  const above = point.top - tip.offsetHeight - 4;
  const top = above >= bounds.top + 8 ? above : Math.min(point.bottom + 4, bounds.bottom - tip.offsetHeight - 8);
  tip.style.left = (left - point.left) + 'px';
  tip.style.top = (top - point.top) + 'px';
}

function speedChart(data, choose, compare, changeInput, select) {
  const plot = get('#speed-plot');
  const chart = get('#fire-chart');
  new ResizeObserver(() => arrangeLabels(chart)).observe(chart);
  document.fonts.ready.then(() => arrangeLabels(chart));
  const search = get('#speed-search');
  const scope = get('#my-setup');

  const profiles = [];
  const entries = [...Object.entries(data.benchmarks), ...Object.entries(data.variants || {})];
  for (const tier of data.tiers) {
    for (const pick of tier.picks) {
      const model = data.models[pick.model];
      if (model.type !== 'language') continue;
      const keys = typeof pick.result === 'string' ? [pick.result] : Object.values(pick.result);
      for (const [key, run] of entries) {
        const profile = run.profile || key;
        if (!keys.includes(profile) || run.status !== 'ready') continue;
        const effort = run.reasoningEffort || (profile === key ? 'none' : null);
        if (!Object.hasOwn(effortLabels, effort)) continue;
        const connection = run.topology === 'switch' ? 'Switch' :
          run.topology === 'ring' ? tier.count === 2 ? 'Direct link' : 'Ring' : '';
        const hardware = [countLabel(tier.count), connection].filter(Boolean).join(' · ');
        const setup = hardware + ' · Thinking ' + effortLabels[effort];
        const capacity = run.maxSeq || Number(model.args.match(/--max-seq (\d+)/)[1]);
        profiles.push({key, profile, effort, hardware, tier, pick, capacity, model, setup, run, base:run, tone: data.tiers.indexOf(tier) % 5});
      }
    }
  }
  const cloudToggle = get('#show-cloud');
  const cloudRows = (data.cloud?.models || []).filter(run => Object.hasOwn(effortLabels, run.reasoningEffort)).map(run => ({
    cloud: true, key: 'cloud-' + run.slug, model: run, effort:run.reasoningEffort, tone:'cloud', run,
    capacity:run.contextLimit, hardware:'Cloud', setup:'Cloud · Thinking ' + effortLabels[run.reasoningEffort]
  }));
  const allRows = profiles.concat(cloudRows);
  // Switch the axis and thinking picks together, including non-default efforts.
  // Never let a filter, partial upload or selected hardware change the scoring basis.
  const solveReady = allRows.length > 0 && allRows.every(({run,cloud}) => {
    const time = run.solveTime;
    const tokens = cloud ? run.timings['8192'] : run.inputSizes?.['8192']?.fresh;
    return time?.requests === 240 && time.reported === 240 && Number.isFinite(time.score) &&
      time.score > 0 && time.score <= 100 && time.mean_ms > 0 &&
      Number.isFinite(time.median_ms) && time.median_ms > 0 &&
      Number.isFinite(time.p90_ms) && time.p90_ms >= time.median_ms && tokens?.soloScore != null;
  });
  const defaultView = solveReady ? 'solve' : 'solo';
  markBestValue(allRows, solveReady);
  get('#solve-method').hidden = !allRows.some(row => row.run.solveTime);
  get('#pick-metric').textContent = solveReady ? 'Solve Speed Score' : 'Token Speed Score at 8K';
  get('#fire-short').hidden = !profiles.some(row => fireVersion(row.run) === '1');
  get('#fire-update').hidden = !profiles.some(row => fireVersion(row.run) !== '1');
  get('#fire-cloud').hidden = !cloudRows.length;
  const sizes = get('#input-sizes'), views = get('#chart-view');
  const chips = get('#efforts'), focus = get('#level-focus');
  const supported = ['8192','1024','32768'];
  let effort = 'best', family = null, size, team, solve, tier, topology, chosen, sort = 'speedScore';
  const currentView = () => solve ? 'solve' : team ? 'team' : 'solo';
  views.querySelector('[value=solve]').parentElement.hidden = !solveReady;
  const levelMenu = get('#compare-levels');
  const matchesSetup = row => !row.cloud && row.tier === tier && resultKey(row.pick, topology) === row.profile;
  const options = get('#comparison-options');
  const adjust = get('#options-button');
  function advanced(open) {
    options.hidden = !open;
    adjust.setAttribute('aria-expanded', open);
    adjust.textContent = open ? 'Hide settings' : 'Adjust comparison';
  }
  adjust.onclick = () => advanced(options.hidden);
  function available() {
    return allRows.filter(row => chartReady(row) && (!row.cloud || (!team && cloudToggle.checked && !scope.checked)));
  }
  function filtered(pool) {
    if (family) return pool.filter(row => effortFamily(row) === family);
    if (effort === 'all') return pool;
    if (effort === 'fastest') {
      const fastest = new Map();
      for (const row of pool) {
        const id = modelGroup(row);
        const prior = fastest.get(id);
        if (!prior || row.run.speedScore > prior.run.speedScore ||
            (row.run.speedScore === prior.run.speedScore && row.run.qualityV1.score > prior.run.qualityV1.score))
          fastest.set(id,row);
      }
      return [...fastest.values()];
    }
    return effort === 'best' ? pool.filter(row => row.bestValue) : pool.filter(row => row.effort === effort);
  }
  function setInput(length, view) {
    const localSizes = teamMode => supported.filter(k => profiles.some(row =>
      row.base.inputSizes?.[k]?.fresh?.soloScore != null && (!teamMode || row.base.teamV2?.[k])));
    const sharedSizes = localSizes(true);
    team = view === 'team' && sharedSizes.length > 0;
    solve = solveReady && view === 'solve';
    if (solve) length = '8192';
    const lengths = team ? sharedSizes : localSizes(false);
    size = lengths.includes(length) ? length : lengths[0];
    for (const row of cloudRows) {
      const timing = row.model.timings[size];
      row.missing = team || !timing;
      row.run = {...row.model, ...timing, inputTarget:+size, token8k:row.model.timings['8192'],
        speedScore:solve ? row.model.solveTime.score : timing?.soloScore,
        replyCost:row.model.apiPricing?.perThousand?.[size]};
    }
    for (const row of profiles) {
      const base = row.base, timing = base.inputSizes?.[size]?.fresh;
      const group = base.teamV2?.[size];
      row.missing = !timing || (team && (!group || !base.shared?.[size]?.points?.length));
      const testLabel = `${contextLabel(+size)} starting prompt · First question · Median of three requests`;
      row.run = {...base, ...timing, testLabel, workload:testLabel, delivery:'streamed',
        token8k:base.inputSizes?.['8192']?.fresh,
        speedScore:solve ? base.solveTime.score : team ? group?.score : timing?.soloScore};
      if (!timing) continue;
      const followup = base.inputSizes[size].followup;
      const followupNote = followup?.measurable === false ? {
        'Follow-up': `Not measurable — fewer than two trials completed (${followup.cuts || 0} cut, ${followup.shorts || 0} short)`
      } : followup?.replyMs ? {
        'Follow-up reply time': replyLabel(followup.replyMs),
        'Follow-up first text': waitLabel(followup.firstTokenMs),
        'Follow-up writing speed': followup.decode + ' tok/s',
        'Follow-up reused tokens': followup.cachedTokens.toLocaleString('en-US')
      } : {};
      row.run.metrics = {
        'Input tokens': timing.promptTokens.toLocaleString('en-US'),
        'Reused tokens': timing.cachedTokens.toLocaleString('en-US'),
        ...followupNote,
        ...(base.stage3a ? {
          'Five-workload mean': 'Not measurable',
          'Short Rust test': base.decode != null ? base.decode + ' tok/s' :
            (base.stage3a.workloads.code_rust?.status === 'cut' ? 'Cut — token limit' : 'Short answer — fewer than 80 visible tokens')
        } : {'Short Rust test': base.decode + ' tok/s'}),
        ...base.metrics
      };
    }
    for (const option of sizes.querySelectorAll('input')) {
      option.parentElement.hidden = !lengths.includes(option.value);
      option.checked = option.value === size;
    }
    sizes.hidden = solve || lengths.length < 2;
    views.hidden = !solveReady && !sharedSizes.length;
    views.querySelector('[value=team]').parentElement.hidden = !sharedSizes.length;
    views.querySelector(`[value=${currentView()}]`).checked = true;
    cloudToggle.parentElement.hidden = team || scope.checked || !cloudRows.some(chartReady);
    const pool = available();
    if (family && filtered(pool).length < 2) family = null;
    if (!filtered(pool).length) effort = 'best';
    const levels = new Set(pool.map(row => row.effort));
    const focused = chips.contains(document.activeElement);
    chips.innerHTML = Object.entries({...comparisonModes, ...effortLabels})
      .filter(([key]) => Object.hasOwn(comparisonModes,key) || levels.has(key)).map(([key,label]) =>
        `<label><input type="radio" name="effort" value="${key}" ${key === effort ? 'checked' : ''}>${label}</label>`).join('');
    get('#thinking').hidden = !!family || !levels.size;
    focus.hidden = !family;
    if (family) {
      const row = filtered(pool)[0];
      focus.querySelector('span').textContent = row.model.title + ' · ' + row.hardware + ' · Thinking levels';
    } else if (focused) chips.querySelector(':checked')?.focus({preventScroll:true});
    search.parentElement.hidden = !!family || filtered(pool).length < 5;
    search.value = '';
    sort = 'speedScore';
  }
  setInput('8192',defaultView);
  function refresh(length = size, view = currentView()) {
    setInput(length, view);
    changeInput();
  }
  views.onchange = event => refresh(size,event.target.value);
  sizes.onchange = event => refresh(event.target.value);
  cloudToggle.onchange = scope.onchange = () => refresh();
  chips.onchange = event => { effort = event.target.value; refresh(); };
  function compareLevels(row) {
    family = effortFamily(row);
    effort = row.effort;
    refresh();
    focus.querySelector('button').focus({preventScroll:true});
    get('#speeds').scrollIntoView();
  }
  levelMenu.onchange = () => {
    const row = allRows.find(item => item.key === levelMenu.value);
    if (row) compareLevels(row);
  };
  search.oninput = draw;
  focus.querySelector('button').onclick = () => { family = null; effort = 'best'; refresh(); };
  const neighbors = get('#neighbors');
  get('#neighbors-close').onclick = () => neighbors.close();
  neighbors.onclick = event => { if (event.target === neighbors) neighbors.close(); };
  const dialog = get('#speed-dialog');
  get('#speed-close').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  get('#configurator').addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    const d = target.dataset;
    if (d.recommendProof) return showProof(chosen,size,team,d.recommendProof,null,solve);
    if ('recommendSetup' in d) {
      if (family || (effort !== 'best' && chosen.effort !== effort)) {
        effort = chosen.effort;
        family = null;
        setInput(size,currentView());
      }
      return choose(chosen);
    }
    let row = allRows.find(r => r.key === (d.result || d.score || d.speed || d.levels || d.setup));
    if (!row) return;
    if (d.levels) return compareLevels(row);
    if (d.setup) {
      if (family || effort === 'all' || effort === 'fastest') {
        effort = row.effort;
        family = null;
        setInput(size,currentView());
      }
      return choose(row);
    }
    if (target.matches('.plot-mark') && event.detail && !event.target.closest('.mark-label')) {
      const distance = point => {
        const rect = point.getBoundingClientRect();
        return Math.hypot(event.clientX - rect.left - rect.width/2, event.clientY - rect.top - rect.height/2);
      };
      const ranked = all('#fire-chart .plot-mark').sort((a,b) => distance(a)-distance(b));
      const nearby = ranked.filter(point => distance(point) < distance(ranked[0]) + 6);
      row = allRows.find(r => r.key === ranked[0].dataset.result);
      if (nearby.length > 1) {
        get('#neighbors-list').innerHTML = nearby.map(point => {
          const item = allRows.find(p => p.key === point.dataset.result);
          return `<button data-result="${item.key}"><strong>${escapeHTML(item.model.title)} · ${escapeHTML(item.setup)}</strong>
            <span>FIRE Score ${item.run.qualityV1.score} · Speed ${item.run.speedScore.toFixed(1)}${item.cloud ? " · " + cloudDate(item.run) : ""}</span>
            ${firePillars(item.run)}</button>`;
        }).join('');
        neighbors.showModal();
        return;
      }
    }
    if (neighbors.open) neighbors.close();
    if (!row.cloud && d.result) {
      if (family) effort = row.effort;
      return select(row);
    }
    showProof(row,size,team,d.score ? 'quality' : 'speed',chosen,solve);
  });

  function updateLevelMenu(pool) {
    const choices = new Map();
    for (const row of pool) {
      if (scope.checked && !matchesSetup(row)) continue;
      const id = effortFamily(row);
      if (!choices.has(id)) choices.set(id, []);
      choices.get(id).push(row);
    }
    const groups = [...choices.values()].filter(group => group.length > 1);
    levelMenu.replaceChildren(new Option('Compare levels', ''), ...groups.map(group => {
      const row = group.find(item => item.bestValue) || group[0];
      return new Option(row.model.title + (row.cloud ? '' : ' · ' + row.hardware), row.key);
    }));
    levelMenu.hidden = !groups.length;
  }
  function draw() {
    const query = search.value.toLowerCase().trim().split(/\s+/);
    const pool = available();
    updateLevelMenu(pool);
    const rows = filtered(pool).filter(row => (!scope.checked || matchesSetup(row)) &&
      query.every(word => [row.model.title,row.model.maker,row.model.family,row.pick?.best,row.setup,...(row.model.tags || [])]
        .join(' ').toLowerCase().includes(word)));
    const comparison = rows.filter(row => matchesSetup(row) && (effort !== 'all' || row.bestValue));
    const compareButton = get('#compare-models');
    compareButton.hidden = !!family || comparison.length < 2;
    compareButton.onclick = () => compare(comparison);
    const withCloud = rows.some(row => row.cloud);
    get('#input-note').textContent = [solve ? 'Solve Speed' : team ? 'Team Speed' : 'Token Speed',
      solve ? '240 FIRE questions' : contextLabel(+size) + ' input',
      family ? 'Comparing levels' : effort === 'best' ? 'Best value · Fuego’s pick for each model' :
      comparisonModes[effort] || 'Thinking ' + effortLabels[effort]].join(' · ');
    get('#speed-guide').textContent = family ? 'Choose a thinking level to see its results.' : solve ?
      'Higher means more correct answers. Farther right means shorter waits across typical and slower replies.' : team ?
      'Higher means better answers. Farther right means faster replies for more people sharing the same hardware.' :
      withCloud ? 'Top right means fast and accurate. Pick a dot for setup commands or a diamond to compare with the cloud.' :
      'Pick a dot for setup commands. Higher means better answers. Farther right means faster output.';
    get('#build-note').hidden = new Set(rows.filter(r => !r.cloud).map(r => r.run.qualityV1.engineRevision)).size < 2;
    get('#cloud-note').hidden = !withCloud;
    const mixed = new Set(rows.map(row => fireVersion(row.run))).size > 1;
    const limits = get('#quality-limits');
    limits.hidden = !mixed && !(withCloud && rows.some(row => !row.cloud));
    limits.textContent = mixed ? fireDifference : 'Local and cloud tests used different reply limits';
    get('#proof-table summary span').textContent = rows.length + (rows.length === 1 ? ' result' : ' results');
    get('#proof-table').hidden = !rows.length;
    if (!rows.length) {
      chart.innerHTML = '<div class="planned"><button type="button">No matches. Clear filters</button></div>';
      chart.querySelector('button').onclick = () => { scope.checked = false; family = null; effort = 'best'; refresh(); };
      plot.replaceChildren();
      return;
    }
    chart.innerHTML = scatter(rows, row => chosen === row, team, !!family, solve, effort === 'all' && !family);
    for (const point of chart.querySelectorAll('.plot-mark')) {
      point.onpointerenter = point.onfocus = () => placeTip(point);
      point.style.left = point.dataset.left + '%';
      point.style.top = point.dataset.top + '%';
      if (!point.classList.contains('tone-cloud')) point.setAttribute('aria-pressed',point.dataset.result === chosen?.key);
    }
    arrangeLabels(chart);
    const header = (metric,label) => `<th scope="col"><button data-sort="${metric}" aria-pressed="${sort===metric}">${label}${sort===metric ? ' ↓' : ''}</button></th>`;
    const durationLabel = solve ? 'Median' : team ? 'People' : 'Full reply';
    const rateLabel = solve ? '8K tok/s' : team ? 'Group tok/s' : 'Overall tok/s';
    const list = [...rows].sort(orderBy(sort)).map(row => {
      const {key,run,model} = row, group = run.teamV2?.[size];
      const levels = !family && pool.some(other => other.effort !== row.effort && effortFamily(other) === effortFamily(row));
      const rate = team ? group.goodput : run.effectiveTps;
      const fee = row.cloud ? Number.isFinite(run.replyCost) ? usd(run.replyCost) : '' : '$0.00';
      const score = (name,attr,value) => `<td data-label="${name}"><button data-${attr}="${key}" aria-haspopup="dialog"
        aria-label="${name} ${value.toFixed(1)} for ${escapeHTML(model.title)} · ${row.setup}">${value.toFixed(1)}${icon('arrow')}</button></td>`;
      return `<tr class="speed-row tone-${row.tone}${row===chosen ? ' on-setup' : ''}">
        <th scope="row"><button class="open-model" data-result="${key}"><span class="series-key"></span>${escapeHTML(model.title)}</button>
          <small>${row.setup}${row.cloud ? ' · ' + run.delivery : ''}</small>
          ${row.cloud ? cloudDate(run) : ''}
          ${levels ? `<button class="level-link" data-levels="${key}">Compare levels ${icon('arrow')}</button>` : ''}</th>
        ${score('FIRE','score',run.qualityV1.score)}
        <td class="skill-cell">${firePillars(run)}</td>
        ${score('Speed','speed',run.speedScore)}
        <td data-label="${durationLabel}">${solve ? `${replyLabel(run.solveTime.median_ms)}<small>p90 ${replyLabel(run.solveTime.p90_ms)}</small>` : team ? group.users : replyLabel(run.actualMs)}</td>
        <td data-label="${rateLabel}">${rate.toFixed(1)}</td>
        ${withCloud ? `<td data-label="API / 1K">${fee}</td>` : ''}
        <td>${row.cloud ? `<button data-speed="${key}">Compare</button>` : `<button data-setup="${key}">Set up</button>`}</td></tr>`;
    }).join('');
    plot.innerHTML = `<table aria-label="Tested model setups"><thead><tr><th scope="col">Model &amp; setting</th>
      ${header('quality','FIRE')}<th scope="col" class="skill-cell">Correct by skill</th>${header('speedScore','Speed')}
      <th scope="col">${durationLabel}</th><th scope="col">${rateLabel}</th>
      ${withCloud ? '<th scope="col">Est. API fee<br>per 1,000</th>' : ''}<th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>${list}</tbody></table>`;
    for (const button of plot.querySelectorAll('[data-sort]')) button.onclick = () => {
      sort = button.dataset.sort;
      draw();
      get(`[data-sort="${sort}"]`).focus({preventScroll:true});
    };
  }
  chart.hidden = false;
  return {
    get profiles() { return filtered(profiles.filter(chartReady)); },
    get chosen() { return chosen; },
    leaveComparison() {
      family = null;
      effort = 'best';
      setInput(size, currentView());
    },
    restore(params) {
      const level = params.get('effort');
      effort = Object.hasOwn(effortLabels,level) || Object.hasOwn(comparisonModes,level) ? level : 'best';
      cloudToggle.checked = params.get('cloud') !== '0';
      const group = allRows.find(row => row.key === params.get('levels'));
      family = group ? effortFamily(group) : null;
      // Existing links with a specific prompt length refer to the token test.
      setInput(params.get('input'), params.get('view') || (params.has('input') ? 'solo' : defaultView));
      advanced(!!family || currentView() !== defaultView || effort !== 'best' || size !== '8192' || !cloudToggle.checked);
    },
    addInput(params) {
      if (effort !== 'best') params.set('effort', effort);
      if (effort === 'all' && chosen && params.has('pick')) params.set('pick', chosen.key);
      if (!cloudToggle.checked) params.set('cloud','0');
      if (family) params.set('levels', filtered(available())[0].key);
      if (currentView() !== defaultView) params.set('view',currentView());
      if (!solve && (size !== '8192' || params.has('model') || params.has('compare'))) params.set('input',size);
    },
    update(next,link,key) {
      tier = next;
      topology = link;
      const local = profiles.filter(row => matchesSetup(row) && chartReady(row));
      const byModel = local.filter(row => row.bestValue);
      for (const row of filtered(local)) {
        const i = byModel.findIndex(other => other.profile === row.profile);
        if (i < 0) byModel.push(row);
        else if (row.effort === effort || effort === 'fastest') byModel[i] = row;
      }
      // Follow the editorial order of tier.picks in the catalog (recommended setup first).
      const order = tier.picks.map(p => p.model);
      byModel.sort((a,b) => order.indexOf(a.pick.model) - order.indexOf(b.pick.model));
      chosen = local.find(row => row.key === key) || byModel.find(row => row.pick.model === key) || byModel[0];
      const picker = get('#model-picks');
      picker.hidden = !chosen;
      picker.innerHTML = byModel.map(row => `<button type="button" data-pick="${row.key}" aria-pressed="${chosen?.profile===row.profile}">${escapeHTML(row.model.title)}${row.pick.model === 'muse' ? ' 30B' : ''}</button>`).join('');
      picker.onclick = event => {
        const button = event.target.closest('[data-pick]');
        if (!button) return;
        const row = byModel.find(r => r.key === button.dataset.pick);
        if (family || (row.effort !== effort && !Object.hasOwn(comparisonModes,effort))) this.leaveComparison();
        select(row);
      };
      recommend(data,tier,topology,chosen ? [chosen] : [],size,team,solve);
      draw();
    }
  };
}

function configure(data) {
  const install = get('#install');
  const models = get('#models');
  const comparisonBox = get('#comparison');
  const heading = get('#models-title');
  const network = get('#topologies');
  let preferred;
  const chart = speedChart(data, choose, compare, () => {
    render();
    syncLink();
  }, row => {
    tier = row.tier;
    topo = row.run.topology === 'ring' ? 'ring' : 'switch';
    render(row.key);
    syncLink();
    get('#recommendation').scrollIntoView({block:'nearest'});
  });
  const parameters = () => new URLSearchParams(location.hash.slice(1));
  const ready = new Set([...Object.entries(data.benchmarks), ...Object.entries(data.variants || {})]
    .filter(([, run]) => run.status === 'ready' && run.qualityV1).map(([key, run]) => run.profile || key));
  const connections = tier => Object.keys(data.topologies).filter(id =>
    tier.picks.some(pick => ready.has(resultKey(pick, id))));
  const tiers = data.tiers.filter(t => connections(t).length);
  if (!tiers.length) {
    get('#configurator').hidden = true;
    return;
  }
  const hashTier = () => tiers.find(t => parameters().get('sparks') === String(t.count));
  const firstScored = chart.profiles[0];
  let tier = firstScored?.tier || tiers[0], topo = firstScored?.run.topology === 'ring' ? 'ring' : 'switch';
  function syncLink(pick, compared = []) {
    const next = new URLSearchParams({sparks: tier.count});
    if (tier.count > 1 && tier.picks.length && (topo === 'ring' || pick)) next.set('topo', topo);
    if (pick) next.set('model', pick.model);
    else if (compared.length) next.set('compare', compared.map(entry => entry.pick.model).join(','));
    if (!pick && preferred) next.set('pick',preferred);
    chart.addInput(next);
    history.replaceState(null, '', '#' + next);
  }
  get('#tiers').innerHTML = data.tiers.filter(t => tiers.includes(t) || t.count === 8).map(t => `<label><input type="radio" name="sparks" value="${t.count}" ${tiers.includes(t) ? '' : 'disabled'}>
    ${icon('spark')}<strong>${countLabel(t.count)}</strong><span>${tiers.includes(t) ? t.memory || '' : 'Coming next'}</span></label>`).join('');

  function render(key) {
    models.hidden = install.hidden = true;
    comparisonBox.replaceChildren();
    install.replaceChildren();
    const pair = tier.count === 2;
    const links = connections(tier);
    if (!links.includes(topo)) topo = links[0];
    if (network.dataset.count !== String(tier.count)) {
      network.dataset.count = tier.count;
      network.innerHTML = Object.entries(data.topologies).filter(([id]) => links.includes(id)).map(([id, t]) => `<label>
        <input type="radio" name="topology" value="${id}">${icon('link')}${pair && t.pairTitle || t.title}</label>`).join('');
    }
    get(`input[name="sparks"][value="${tier.count}"]`).checked = true;
    get(`input[name="topology"][value="${topo}"]`).checked = true;
    const connection = data.topologies[topo];
    get('#network').hidden = tier.count === 1 || links.length < 2;
    get('#hardware').textContent = pair && connection.pairExplain || connection.explain;
    get('#selection').textContent = countLabel(tier.count) + (get('#network').hidden ? '' : ' · ' + (pair && connection.pairTitle || connection.title));
    chart.update(tier, topo, key || preferred);
    preferred = chart.chosen?.pick.model;
  }
  function focusDetails() {
    heading.focus({preventScroll:true});
    models.scrollIntoView();
  }
  function choose(row) {
    tier = row.tier;
    topo = row.run.topology === 'ring' ? 'ring' : 'switch';
    render(row.key);
    syncLink(row.pick);
    models.hidden = install.hidden = false;
    heading.textContent = row.model.title;
    comparisonBox.innerHTML = modelDetails(row);
    bindPlayback([row]);
    install.innerHTML = installPanel(data, tier, row.pick, topo, row);
    focusDetails();
  }
  function compare(entries) {
    if (entries.length === 2) {
      models.hidden = false;
      install.hidden = true;
      install.replaceChildren();
      heading.textContent = 'Compare models';
      comparisonBox.innerHTML = comparison(entries, entries[0].setup);
      bindPlayback(entries);
      syncLink(null, entries);
      focusDetails();
    } else {
      models.hidden = false;
      install.hidden = true;
      heading.textContent = 'Choose two models';
      comparisonBox.innerHTML = '<div id="browser"></div>';
      modelBrowser(get('#browser'), entries, chosen => chosen.length === 1 ? choose(chosen[0]) : compare(chosen));
      focusDetails();
    }
  }
  get('#tiers').onchange = event => {
    preferred = null;
    chart.leaveComparison();
    tier = tiers.find(t => t.count === Number(event.target.value));
    if (!connections(tier).includes(topo)) topo = connections(tier)[0];
    render();
    syncLink();
  };
  network.onchange = event => {
    chart.leaveComparison();
    topo = event.target.value;
    render();
    syncLink();
  };
  function restore() {
    if (hashTier()) {
      preferred = parameters().get('model') || parameters().get('pick');
      chart.restore(parameters());
      tier = hashTier();
      topo = parameters().get('topo') === 'ring' ? 'ring' : 'switch';
      render();
      const id = parameters().get('model');
      const ids = new Set((parameters().get('compare') || '').split(',').slice(0,2));
      const rows = chart.profiles.filter(row => row.tier === tier && resultKey(row.pick, topo) === row.profile);
      const selected = rows.find(row => row.pick.model === id && (!parameters().has('effort') || row.effort === parameters().get('effort')));
      if (selected && Object.hasOwn(effortLabels, parameters().get('effort') || 'none')) return choose(selected);
      const compared = rows.filter(row => !row.missing && ids.has(row.pick.model));
      if (compared.length === 2) return compare(compared);
      if (id || parameters().has('compare')) return get('#speeds').scrollIntoView();
      get('#config-title').focus({preventScroll:true});
      get('#configurator').scrollIntoView();
      return;
    }
    if (['#method', '#architecture', '#proof-table'].includes(location.hash)) {
      get(location.hash).open = true;
      get(location.hash).scrollIntoView();
    }
    if (['#models', '#benchmarks', '#playback'].includes(location.hash) && models.hidden) get('#speeds').scrollIntoView();
  }
  // A second visit to the same fragment does not fire hashchange.
  for (const link of all('a[href="#proof-table"], a[href="#method"], a[href="#architecture"]')) {
    link.addEventListener('click', () => { get(link.hash).open = true; });
  }
  window.addEventListener('hashchange', restore);
  models.onclick = event => {
    const button = event.target.closest('[data-model]');
    if (button) choose(chart.profiles.find(row => row.tier === tier && row.pick.model === button.dataset.model &&
      resultKey(row.pick, topo) === row.profile));
  };
  install.onclick = e => {
    const tab = e.target.closest('[role="tab"]');
    const button = e.target.closest('.copy');
    if (tab) activateTab(tab);
    if (button) copy(button);
  };
  install.onkeydown = e => {
    if (!e.target.matches('[role="tab"]')) return;
    const tabs = [...e.target.parentElement.children];
    const next = (tabs.indexOf(e.target) + 1) % tabs.length;
    const index = {ArrowRight: next, ArrowLeft: next, Home: 0, End: tabs.length - 1}[e.key];
    if (index !== undefined) {
      e.preventDefault();
      activateTab(tabs[index]);
    }
  };
  if (!hashTier()) render();
  restore();
  if (!hashTier() && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

fetch('data/catalog.json', {cache:'no-cache'}).then(response => {
  if (!response.ok) throw new Error('Catalog HTTP ' + response.status);
  return response.json();
}).then(data => {
  configure(data);
}).catch(error => {
  console.error(error);
  get('#error').hidden = false;
  all('.interactive').forEach(section => section.hidden = true);
});
