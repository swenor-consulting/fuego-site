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
    <small>Engine files require GitHub repository access. Test records are public.</small></div>`;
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

function fireResult(row) {
  return row.run.qualityV1 ? testScore(row) :
    `<a class="fire-pending" href="#fire" aria-label="FIRE Score pending for ${row.model.title}. Learn how it works.">Pending ${icon('out')}</a>`;
}

const contextLabel = n => n % 1024 === 0 ? n / 1024 + 'K' : n.toLocaleString('en-US');
const replyLabel = ms => (ms / 1000).toFixed(2) + ' s';
const waitLabel = ms => ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s';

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
      <div><span>FIRE Score</span>${fireResult(row)}</div>
      ${run.speedScore != null ? `<div><span>Speed Score</span>${speedButton(row)}</div>` : ''}
      <div><span>Time to first text</span><strong>${run.firstTokenMs == null ? 'Unmeasured' : waitLabel(run.firstTokenMs)}</strong></div>
      <div><span>Writing speed</span><strong>${run.decode} <small>tokens/sec</small></strong></div>
      <div><span>Context limit</span><strong>${contextLabel(capacity)} <small>tokens</small></strong><small>About ${words} English words</small></div>
    </div>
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
  const qualityRow = row('Quality', fireResult, 'Answer quality out of 100. Select a score for details.');
  const checks = ['GSM8K', 'HumanEval'].filter(suite => entries.some(e => e.run.testSummary?.suites[suite]))
    .map(suite => row(examples[suite], ({run}) => {
      const counts = run.testSummary?.suites[suite];
      return counts ? `<strong class="number">${counts[0]} <small>of ${counts[1]}</small></strong>` :
        '<span class="pending">No result yet</span>';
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
      ${entries.some(e => e.run.speedScore != null) ? row('Speed Score', e => e.run.speedScore != null ?
        speedButton(e) : 'No score', 'Includes solo and shared performance at this input size.') : ''}
      ${row('Time for a reply', ({run}) => run.replyMs ? `<strong class="number">${replyLabel(run.replyMs)}</strong>` : 'Unmeasured', 'Includes the wait and all 256 tokens.')}
      ${row('Time to first text', ({run}) => run.firstTokenMs == null ?
        '<span class="pending">No timing yet</span>' :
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
  const count = tier.count, group = pick.group;
  const nodes = r.addresses.slice(0, count);
  const network = data.topologies[topo];
  const values = {
    ...m, effort, checkTokens: effort === 'none' ? 128 : 2048, revision: index?.engineRevision || data.engineReport || "HEAD", group, topo, countLabel: countLabel(count), ips: nodes.join(' '),
    first: count === 1 ? '127.0.0.1' : nodes[0],
    network: count === 1 ? 'Bind to loopback.' : networkName(network, count) + '. ' +
      network[group === 2 ? 'pair' : 'group']
  };
  const fill = line => line.replace(/(?<!\$)\{(\w+)\}/g, (_, key) => values[key]);
  values.prerequisites = fill(r.prerequisites);
  if (index) values.prerequisites += ` Use the tested ${index.quantization} weights at revision ${index.weightsRevision}.`;
  values.prerequisites += ` Set reasoning_effort to "${effort}" in each chat request.`;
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
  return `<div class="kicker">04 / Installation</div>
      <h2 id="install-title" tabindex="-1">Set up ${model.title}</h2>
      <p class="context">${countLabel(tier.count)} · ${connection} · Thinking ${effortLabels[effort]} · Ready</p>
      <p class="intro-help">You’ll need access to the Fuego repository and the model files. Copy the instructions into Claude Code, Codex or OpenCode on your Spark, or use the terminal commands.</p>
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
        <div><strong>${pick.rank}</strong><p>${pick.best}</p></div>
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
  if (!testSummary) return '<span class="no-score">No results yet</span>';
  const value = qualityV1 ? qualityV1.score.toFixed(1) + ' / 100' :
    testSummary.passed + ' of ' + testSummary.total;
  const label = qualityV1 ? 'FIRE Score' : 'Tests passed';
  return `<button class="score-button" data-score="${row.key}" aria-haspopup="dialog" aria-controls="score-dialog"
    aria-label="${label}, ${value} for ${row.model.title} on ${setup}. View breakdown">
    ${value}${icon('arrow')}</button>`;
}

const speedWeights = {soloWait: 15, loadedWait: 10, writing: 30, output: 35, capacity: 10};

function verifiedSpeed(run, size) {
  const result = run.speedV1?.[size];
  const shared = run.shared?.[size];
  const valid = n => Number.isFinite(n) && n >= 0 && n <= 100;
  if (!valid(result?.score) || !run.inputSizes?.[size]?.fresh?.replyMs ||
      !['decline','capacity_exceeded'].includes(shared?.stop) ||
      !valid(shared.productiveV1?.capacityScore) ||
      !Object.keys(speedWeights).every(k => valid(result.components?.[k]))) return null;
  return result;
}

function speedButton(row) {
  return `<button class="score-button" data-speed="${row.key}" data-breakdown
    aria-haspopup="dialog" aria-controls="speed-dialog" aria-label="Speed Score ${row.run.speedScore} for ${escapeHTML(row.model.title)} on ${row.setup}. View breakdown">
    ${row.run.speedScore.toFixed(1)} / 100${icon('arrow')}</button>`;
}

function showSpeed(row, size, breakdown) {
  const {model, setup, run, cloud} = row;
  const dialog = get('#speed-dialog');
  get('#speed-name').textContent = model.title;
  get('#speed-context').textContent = setup + ' · ' + (size === 'short' ? 'Short prompt' : contextLabel(+size) + ' input');
  const again = run.inputSizes?.[size]?.followup;
  const shared = run.shared?.[size];
  const fact = (name, value) => `<div><dt>${name}</dt><dd>${value}</dd></div>`;
  // Skip older cached results until the matching fixed-budget catalog loads.
  const usable = shared?.productiveV1?.waitBudgetMs ? shared.productiveV1 : null;
  const raw = shared?.points.find(p => p.users === shared.bestUsers);
  const best = shared?.points.find(p => p.users === usable?.bestUsers);
  const agents = n => n === 1 ? '1 agent' : n + ' agents';
  const effective = n => +n.toFixed(2);
  const speed = n => n.toFixed(1) + ' tok/s';
  const index = verifiedSpeed(run, size);
  const part = (key, name, evidence) => {
    const weight = speedWeights[key], score = index.components[key];
    return `<li><div>${name}<small>${evidence}</small></div><b>${(weight * score / 100).toFixed(1)} / ${weight}</b>
      <progress aria-label="${name}" max="100" value="${score}"></progress></li>`;
  };
  const showScore = breakdown && index;
  get('#speed-dialog .kicker').textContent = showScore ? 'Speed Score · v1' : 'Reply time';
  const summary = showScore ? `<p class="speed-total"><strong>${index.score.toFixed(1)} / 100</strong> Speed Score</p>
    <ul class="speed-parts">
      ${part('soloWait', 'First text for one person', waitLabel(run.firstTokenMs))}
      ${part('writing', 'Writing for one person', speed(+run.decode))}
      ${part('output', 'Adjusted group output', speed(usable.total) + ' · ' + agents(best.users))}
      ${part('loadedWait', 'Average wait in that group', waitLabel(usable.meanFirstMs))}
      ${part('capacity', 'Effective capacity', effective(usable.agents) + ' of ' + agents(usable.capacityUsers))}
    </ul>
    <p class="caption">Each row shows points earned out of its weight. We add them before rounding. Half credit means a one-second wait, 50 tok/s writing alone or 100 tok/s of adjusted group output.</p>` : '';
  get('#speed-data').innerHTML = `${summary}<p class="speed-total"><strong>${replyLabel(run.replyMs)}</strong> for a 256-token reply</p>
    <dl class="time-facts">
      ${fact('Wait for the first text', waitLabel(run.firstTokenMs))}
      ${fact('Writing speed', speed(+run.decode))}
      ${again?.replyMs ? fact('Next reply in this chat', replyLabel(again.replyMs)) : ''}
    </dl>
    <p class="caption">${cloud ? 'Includes the subscription app and network. ' + cloudDate(run) :
      again?.replyMs ? 'For the next reply, the model can reuse the conversation it already read. Each time is the median of three requests.' :
      'Measured from sending a coding question until the reply finished.'}</p>
    ${shared?.stop === 'safety_limit' ? `<p class="caption"><strong>Observed only.</strong> We stopped at the safety limit of ${agents(shared.points.at(-1).users)} before confirming the peak. This input has no Speed Score.</p>` : ''}
    ${usable ? `<details class="load-test"><summary>
      <span>Best output adjusted for responsiveness</span>
      <strong>${speed(usable.total)} · ${agents(best.users)}</strong>
      ${best.users > 1 ? '<span class="load-track" aria-hidden="true"><i></i></span>' : ''}
      <span>See speed and wait per person</span></summary>
      <dl class="time-facts">
        ${fact('Average wait at this speed', waitLabel(usable.meanFirstMs))}
        ${fact('Highest measured total', speed(raw.total) + ' · ' + agents(raw.users))}
        ${fact('Best effective capacity', effective(usable.agents) + ' of ' + agents(usable.capacityUsers))}
        ${usable.capacityScore != null ? fact('Agent capacity score', +usable.capacityScore.toFixed(1) + ' / 100') : ''}
      </dl>
      <p class="caption">For this prompt size, a reply earns full credit when it starts within ${usable.waitBudgetMs / 1000} seconds and writes at least ${usable.writingTarget} tokens per second. Longer waits and slower writing reduce credit gradually.</p>
      <table><caption>Tokens per second</caption><thead><tr><th>Agents</th><th>Total</th><th>Per person</th><th>Adjusted</th></tr></thead><tbody>
      ${shared.points.map(p => `<tr class="${p === best ? 'peak' : ''}"><th scope="row">${p.users}${p === best ? '<span class="sr">, best adjusted total</span>' : ''}</th><td>${p.total.toFixed(1)}</td><td>${(p.total / p.users).toFixed(1)}</td><td>${p.usableTotal.toFixed(1)}</td></tr>`).join('')}
      </tbody></table><p class="caption">Total output includes the wait until everyone finishes. We divide it by the number of agents for the average per person. Adjusted output is the total multiplied by the average credit per reply.</p>
      <table><caption>How responsive were the agents?</caption><thead><tr><th>Agents</th><th>Writing<br>tok/s</th><th>Credit</th><th>Effective<br>agents</th></tr></thead><tbody>
      ${shared.points.map(p => `<tr><th scope="row">${p.users}</th><td>${+p.meanDecode.toFixed(2)}</td><td>${+(p.meanWeight * 100).toFixed(1)}%</td><td>${effective(p.effectiveAgents)}</td></tr>`).join('')}
      </tbody></table><p class="caption">Writing speed starts after the first token. We average each reply’s credit across three rounds. Four agents earning 75% credit on average count as three effective agents.</p>
      <table><caption>Wait for first text</caption><thead><tr><th>Agents</th><th>Average</th><th>Slowest</th></tr></thead><tbody>
      ${shared.points.map(p => `<tr><th scope="row">${p.users}</th><td>${waitLabel(p.meanFirstMs)}</td><td>${waitLabel(p.slowestFirstMs)}</td></tr>`).join('')}
      </tbody></table>
      <table><caption>Time to finish one reply</caption><thead><tr><th>Agents</th><th>Typical</th><th>Slowest</th></tr></thead><tbody>
      ${shared.points.map(p => `<tr><th scope="row">${p.users}</th><td>${replyLabel(p.typicalMs)}</td><td>${replyLabel(p.slowestMs)}</td></tr>`).join('')}
      </tbody></table><p class="caption">Typical is the middle result across three rounds. Times include waiting for a free slot.${shared.points.some(p => p.users > shared.slots) ? ' This setup can process ' + shared.slots + ' requests at once. Extra requests wait in line.' : ''}</p>
      ${shared.rejected.length ? `<p class="caption">The server could not finish every request at these user counts: ${shared.rejected.join(', ')}.</p>` : ''}
    </details>` : ''}`;
  const track = dialog.querySelector('.load-track');
  if (track) {
    const first = shared.points[0].usableTotal;
    track.style.setProperty('--start', Math.min(100, first / usable.total * 100) + '%');
    track.title = 'Adjusted output for one agent is ' + speed(first) + '. Best adjusted total is ' + speed(usable.total) + '.';
  }
  dialog.showModal();
  dialog.scrollTop = 0;
}

function cloudDate(run, markup = true) {
  const stamp = (label, date) => markup ? `<time datetime="${date}">${label} ${date}</time>` : `${label} ${date} `;
  const quality = run.qualityAt.slice(0, 10), speed = run.speedAt.slice(0, 10);
  return quality === speed ? stamp('Tested', quality) : stamp('FIRE', quality) + stamp('Speed', speed);
}

function showTests({model, setup, run, cloud}) {
  const dialog = get('#score-dialog');
  const {passed, total, suites} = run.testSummary;
  const index = run.qualityV1;
  const skills = Object.keys(index?.categories || suites);
  const solved = skills.reduce((sum, name) => sum + suites[name][0], 0);
  const questions = skills.reduce((sum, name) => sum + suites[name][1], 0);
  get('#score-name').textContent = model.title;
  get('#score-setup').textContent = [setup, index?.quantization || model.quantization].filter(Boolean).join(' · ');
  get('#score-dialog .kicker').textContent = index ? 'FIRE Score · v1' : 'Test results';
  get('#score-total').innerHTML = index ?
    `<strong>${index.score.toFixed(1)} / 100</strong>${solved} of ${questions} correct` :
    `<strong>${passed} of ${total}</strong> problems solved`;
  get('#score-tests').innerHTML = skills.map(name => {
    const [correct, count] = suites[name];
    const percent = 100 * correct / count;
    const suite = index && name === 'GPQA' ? 'GPQA Diamond' : name;
    const label = index ? index.categories[name] : '';
    return `<li><div>${examples[name] || name}<small>${[label, suite].filter(Boolean).join(' · ')}</small></div>
      <div>${correct} of ${count}<small>${percent.toFixed(1)}%</small></div>
      <progress aria-label="${suite} pass rate" value="${correct}" max="${count}"></progress></li>`;
  }).join('');
  get('#score-note').textContent = index ?
    `Each skill counts equally. One question changes the score by about ${(100 / questions).toFixed(1)} points. Small differences can be inconclusive.` :
    'These counts cover only the problems tested here. We publish a FIRE Score once all four skills have been tested under the same rules.';
  if (run.reasoningUsage) {
    const usage = run.reasoningUsage;
    get('#score-note').textContent += ` The model used extra thinking tokens on ${usage.nonzero} of ${usage.requests} questions, averaging ${(usage.total_tokens / usage.requests).toFixed(1)} per question.`;
  }
  const timing = get('#cloud-timing');
  timing.hidden = !cloud;
  get('#score-dialog .text-link').hidden = !!cloud;
  if (cloud) {
    const stamp = (name, time) => `<time datetime="${time}">${name} tested ${time.slice(0, 10)} at ${time.slice(11, 19)} UTC</time>`;
    timing.innerHTML = `<strong>${replyLabel(run.replyMs)} for a 256-token reply</strong>
      <p>First text in ${waitLabel(run.firstTokenMs)} · ${run.decode} tok/s</p>
      ${stamp('Speed', run.speedAt)}${stamp('Quality', run.qualityAt)}`;
    get('#score-setup').textContent = model.maker + ' · ' + setup;
  }
  get('#score-details').open = false;
  if (!cloud) get('#score-details div').innerHTML = `<p>${escapeHTML(model.name)} · ${escapeHTML(model.engine)}</p>
    ${index ? `<p>Weights <code>${index.weightsRevision}</code></p><p>Fuego <code>${index.engineRevision}</code></p>
    <p>We average the four pass rates before rounding. The approximate 95% range (${index.range.join(' to ')}) averages Wilson bounds adjusted for four tests.</p>` : ''}
    ${references(run)}`;
  else {
    get('#score-details div').innerHTML = `<p>Requested model <code>${escapeHTML(run.modelId)}</code></p>
      <p>Reported version <code>${escapeHTML(run.version || 'Unavailable')}</code></p>
      <p>Three new requests. Median input length was ${run.promptTokens.toLocaleString('en-US')} tokens. We show the median time. Times include the subscription app and network. Tools and web search were off.</p>
      <p>These measurements describe the service on the test dates. Providers can change a model without changing its name.</p>
      <div class="sources">${run.references.map(ref => `<a href="${ref.url}">${ref.label} ${icon('out')}</a>`).join('')}</div>`;
  }
  dialog.showModal();
  dialog.scrollTop = 0;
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

function showProgress(data) {
  const groups = new Map();
  for (const {model, sparks, topology} of Object.values(data.inProgress || {})) {
    if (!groups.has(model)) groups.set(model, new Map());
    const setups = groups.get(model);
    if (!setups.has(sparks)) setups.set(sparks, []);
    if (topology !== 'local') {
      setups.get(sparks).push(topology === 'switch' ? 'with a switch' :
        sparks === 2 ? 'with a direct link' : 'in a ring');
    }
  }
  const alternatives = new Intl.ListFormat('en', {type: 'disjunction'});
  function describe(setups) {
    return new Intl.ListFormat('en').format([...setups].map(([count, links]) =>
      [countLabel(count), alternatives.format(links)].filter(Boolean).join(' ')));
  }
  get('#progress').hidden = groups.size === 0;
  get('a[href="#progress"]').hidden = groups.size === 0;
  get('#progress ul').innerHTML = [...groups].map(([id, setups]) =>
    `<li>${icon('adjust')}<strong>${escapeHTML(data.models[id].title)}</strong>
      <span>${escapeHTML(data.models[id].work || 'Testing')} on ${escapeHTML(describe(setups))}</span></li>`).join('');
}

// Only complete comparisons belong on either chart scale.
function chartReady({run, capacity, missing, cloud}) {
  const score = run.qualityV1?.score;
  return !missing && Number.isFinite(score) && score >= 0 && score <= 100 &&
    [run.replyMs, run.firstTokenMs, Number(run.decode), cloud ? run.promptTokens : capacity].every(n => Number.isFinite(n) && n > 0) &&
    run.replyMs > run.firstTokenMs;
}

const effortLabels = {none:'Off', low:'Low', medium:'Medium', high:'High', xhigh:'Extra high', max:'Max', adaptive:'Auto', enabled:'On'};
const orderedEfforts = ['none','low','medium','high','xhigh','max'];

function effortFamily(row) {
  const q = row.run.qualityV1;
  if (row.cloud) return JSON.stringify(['cloud', row.model.maker, row.model.modelId, row.model.version || null]);
  return JSON.stringify([row.profile, q?.engineRevision, q?.weightsRevision, q?.quantization]);
}

function scatter(rows, maximum, selected, matchesSetup, scored, comparing) {
  const ticks = Array.from({length: 6}, (_, i) => scored ? i * 20 : (5-i) * maximum / 5);
  const tick = (n, unit = '') => `<span>${+n.toPrecision(5)}${unit}</span>`;
  // Shorter elapsed times appear farther right.
  const percent = ({run}) => scored ? run.speedScore : 100 * (1 - run.replyMs / 1000 / maximum);
  function connections() {
    if (!comparing || rows.length < 2) return '';
    const first = rows[0], index = first.run.qualityV1;
    if (first.cloud ? !first.model.version || first.model.version === first.model.modelId :
        !index.engineRevision || !index.weightsRevision || !index.quantization) return '';
    const points = new Map(rows.map(row => [row.effort, row]));
    const lines = orderedEfforts.slice(1).map((name, i) => {
      const a = points.get(orderedEfforts[i]), b = points.get(name);
      if (!a || !b || effortFamily(a) !== effortFamily(b)) return '';
      return `<line x1="${percent(a)}%" y1="${100 - a.run.qualityV1.score}%" x2="${percent(b)}%" y2="${100 - b.run.qualityV1.score}%"/>`;
    }).join('');
    return `<svg class="effort-lines tone-${first.tone}" aria-hidden="true">${lines}</svg>`;
  }
  function mark(row) {
    const {run, model, key, setup, tone} = row;
    const index = run.qualityV1;
    const detail = `FIRE ${index.score.toFixed(1)}`;
    const limit = row.cloud ? cloudDate(run, false) + 'UTC' :
      contextLabel(row.capacity) + ' context limit';
    const value = scored ? 'Speed ' + run.speedScore.toFixed(1) : replyLabel(run.replyMs);
    const label = escapeHTML(`${model.title} · ${setup} · ${value} · ${detail} · ${limit}`);
    const x = percent(row);
    const name = comparing ? effortLabels[row.effort] + (row.cloud ? cloudDate(run) : '') : row.cloud ? escapeHTML(model.title) + cloudDate(run) : rows.some(other => other.tier === row.tier && other.run.topology !== run.topology) ?
      escapeHTML(setup) : countLabel(row.tier.count);
    const title = escapeHTML(model.short || model.title);
    return `<button class="plot-mark tone-${tone} ${matchesSetup(row) ? 'on-setup' : ''} ${x > 53 ? 'to-left' : ''} ${index?.score > 75 ? 'below' : ''}"
      data-result="${key}" data-x="${x}" data-y="${100-index.score}" aria-label="${label}. View model details"
      ${row.cloud ? 'aria-haspopup="dialog" aria-controls="score-dialog"' : `aria-expanded="${selected === key}" aria-controls="models install"`}>
      <span class="plot-dot"></span>
      <span class="mark-label">${row.cloud || comparing ? '' : `<span class="mark-title">${title} · </span>`}${name}<b>${scored ? detail + ' · ' : ''}${value}</b></span>
      <span class="mark-tip">${escapeHTML(model.title)} · ${escapeHTML(setup)}<br>${detail} · ${value}<br>${limit}</span>
    </button>`;
  }
  const legend = [...new Map(rows.filter(row => !row.cloud).map(row => [row.tier.count, row.tone]))].sort(([a],[b]) => a-b)
    .map(([count,tone]) => `<span class="tone-${tone}"><i></i>${countLabel(count)}</span>`).join('');
  const cloudKey = rows.some(row => row.cloud) ? '<span class="tone-cloud"><i></i>Cloud</span>' : '';
  return `<figure class="fire-graph ${comparing ? 'by-effort' : rows.length > 4 ? 'dense' : ''}" aria-label="FIRE Score versus ${scored ? 'Speed Score' : 'reply time'}">
    <div class="graph-cap"><span><img alt="" width="17" height="20" src="assets/flame.svg"> FIRE Score ↑</span><div class="plot-key">${legend}${cloudKey}</div></div>
    <div class="graph-frame">
      <div class="plot-field">
        <div class="plot-y" aria-hidden="true">${[100,80,60,40,20,0].map(n => tick(n)).join('')}</div>
        ${connections()}${rows.map(mark).join('')}
      </div>
      <div class="plot-x" aria-hidden="true">${ticks.map(n => tick(n, scored ? '' : 's')).join('')}</div>
    </div>
    <figcaption>${scored ? 'Speed Score' : 'Reply time <span>· Faster replies</span>'} →</figcaption>
  </figure>`;
}

// Keep labels clear of all measured points, even when scores are almost identical.
function arrangeLabels(chart) {
  const field = chart.querySelector('.fire-graph:not(.dense) .plot-field');
  if (!field) return;
  const bounds = field.getBoundingClientRect();
  const marks = [...field.querySelectorAll('.plot-mark')];
  const occupied = marks.map(mark => mark.getBoundingClientRect());
  for (const mark of marks) {
    const label = mark.querySelector('.mark-label');
    label.hidden = false;
    const {width, height} = label.getBoundingClientRect();
    if (!width) continue;
    const {left, right, top, bottom} = mark.getBoundingClientRect();
    if (field.closest('.by-effort')) {
      const x = Math.min(bounds.right - width, Math.max(bounds.left, (left + right - width) / 2));
      const y = [top - height - 2, bottom + 2].find(y => y >= bounds.top && y + height <= bounds.bottom &&
        occupied.every(r => x + width <= r.left || x >= r.right || y + height <= r.top || y >= r.bottom));
      label.hidden = y === undefined || width > bounds.width;
      if (!label.hidden) {
        label.style.left = (x - left) + 'px';
        label.style.top = (y - top) + 'px';
        occupied.push({left:x - 4, right:x + width + 4, top:y - 3, bottom:y + height + 3});
      }
      continue;
    }
    const y = (top + bottom - height) / 2;
    const choices = [right + 4, left - 4 - width];
    if (mark.classList.contains('to-left')) choices.reverse();
    const x = choices.find(x => x >= bounds.left && x + width <= bounds.right &&
      occupied.every(r => x + width <= r.left || x >= r.right || y + height <= r.top || y >= r.bottom));
    label.hidden = x === undefined;
    if (label.hidden) continue;
    label.classList.toggle('label-left', x < left);
    occupied.push({left:x - 6, right:x + width + 6, top:y - 6, bottom:y + height + 6});
  }
}

// Rank only released configurations with their own measurements.
function speedChart(data, choose, compare, changeInput) {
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
        const capacity = Number(model.args.match(/--max-seq (\d+)/)[1]);
        profiles.push({key, profile, effort, hardware, tier, pick, capacity, model, setup, run, base:run, tone: data.tiers.indexOf(tier) % 5});
      }
    }
  }
  const cloudToggle = get('#show-cloud');
  const cloudRows = (data.cloud?.models || []).filter(run => Object.hasOwn(effortLabels, run.reasoningEffort)).map(run => ({
    cloud: true, key: 'cloud-' + run.slug, model: run, effort:run.reasoningEffort, tone:'cloud', run,
    hardware:'Cloud reference', setup:'Cloud reference · Thinking ' + effortLabels[run.reasoningEffort]
  }));
  const allRows = profiles.concat(cloudRows);
  const chips = get('#efforts'), focus = get('#level-focus');
  let effort = 'none', family = null;
  const relevant = row => family ? effortFamily(row) === family : row.effort === effort;
  const availableRows = () => cloudToggle.checked ? allRows : profiles;
  function renderEfforts() {
    const levels = new Set(availableRows().filter(row => !row.cloud || chartReady(row)).map(row => row.effort));
    levels.add(effort);
    const focused = chips.contains(document.activeElement);
    chips.innerHTML = Object.entries(effortLabels).filter(([key]) => levels.has(key)).map(([key, label]) =>
      `<label><input type="radio" name="effort" value="${key}" ${key === effort ? 'checked' : ''}>${label}</label>`).join('');
    get('#thinking').hidden = !!family;
    scope.parentElement.hidden = !!family;
    focus.hidden = !family;
    if (family) {
      const first = allRows.find(relevant);
      focus.querySelector('span').textContent = first.model.title + ' · ' + first.hardware + ' · Thinking levels';
    } else if (focused) chips.querySelector(':checked').focus({preventScroll:true});
  }
  const sizes = get('#input-sizes');
  const views = get('#chart-view');
  const scoreOption = views.querySelector('[value="score"]');
  const defaultSize = ['1024', '8192', '32768'].find(length => profiles.some(row => verifiedSpeed(row.run, length))) ||
    (profiles.some(row => row.run.inputSizes?.['8192']?.fresh.replyMs) ? '8192' : 'short');
  let size, sort, scored, preference = 'score';
  const primary = () => scored ? 'speedScore' : 'replyMs';
  function setInput(length, view = preference) {
    preference = view === 'reply' ? 'reply' : 'score';
    size = ['short','1024','8192','32768'].includes(length) ? length : defaultSize;
    sizes.querySelector(`[value="${size}"]`).checked = true;
    for (const row of cloudRows) {
      const timing = row.model.timings[size];
      row.missing = !timing;
      row.run = {...row.model, ...timing};
    }
    for (const row of profiles) {
      const base = row.base;
      const timing = base.inputSizes?.[size]?.fresh;
      const followup = base.inputSizes?.[size]?.followup;
      const testLabel = timing ?
        `${contextLabel(Number(size))} starting prompt · First question · Median of three requests` :
        [base.workload, base.promptTokens && base.promptTokens + ' input tokens'].filter(Boolean).join(' · ');
      row.missing = size === 'short' || timing ? '' :
        row.capacity < Number(size) + 256 ? 'Too long' : 'Pending';
      row.run = {...base, ...timing, testLabel, speedScore: verifiedSpeed(base, size)?.score};
      if (row.missing) row.run.testLabel = 'Showing the short test instead · ' + testLabel;
      if (timing) {
        // A long-input result must never inherit missing timings from the short test.
        for (const field of ['replyMs', 'firstTokenMs', 'decode']) row.run[field] = timing[field] ?? null;
        row.run.workload = testLabel;
        row.run.metrics = {
          'Input tokens': timing.promptTokens.toLocaleString('en-US'),
          'Reused tokens': timing.cachedTokens.toLocaleString('en-US'),
          ...(followup?.replyMs ? {
            'Follow-up reply time': replyLabel(followup.replyMs),
            'Follow-up first text': waitLabel(followup.firstTokenMs),
            'Follow-up writing speed': followup.decode + ' tok/s',
            'Follow-up reused tokens': followup.cachedTokens.toLocaleString('en-US')
          } : {}),
          'Short Rust test': base.decode + ' tok/s', ...base.metrics
        };
      }
      if (!row.missing && !row.run.replyMs) row.missing = 'No time';
    }
    const candidates = availableRows().filter(row => relevant(row) && chartReady(row));
    scoreOption.disabled = candidates.filter(row => row.run.speedScore != null).length < (family ? 2 : 1);
    renderEfforts();
    scored = preference === 'score' && !scoreOption.disabled;
    views.querySelector(scored ? '[value="score"]' : '[value="reply"]').checked = true;
    sort = primary();
  }
  setInput(defaultSize);
  views.onchange = event => {
    setInput(size, event.target.value);
    updateFilters();
    draw();
    const params = new URLSearchParams(location.hash.slice(1));
    if (!params.has('sparks')) {
      changeInput();
      return;
    }
    if (scored) params.delete('view');
    else params.set('view', 'reply');
    history.replaceState(null, '', '#' + params);
  };
  sizes.onchange = () => {
    setInput(sizes.querySelector(':checked').value);
    updateFilters();
    changeInput();
  };
  const filters = get('#speeds .filters');
  let facets = [];
  function updateFilters() {
    const options = family ? [] : availableRows().filter(row => relevant(row) && (!row.cloud || (!scored && chartReady(row))));
    filters.querySelectorAll('.facet').forEach(group => group.remove());
    filters.hidden = new Set(options.map(p => p.model)).size < 5;
    facets = modelFilters(filters, options, draw);
    search.value = '';
  }
  updateFilters();
  function changeEffort(level, group = null) {
    effort = level;
    family = group;
    setInput(size);
    updateFilters();
    changeInput();
  }
  chips.onchange = event => changeEffort(event.target.value);
  focus.querySelector('button').onclick = () => {
    changeEffort(effort);
    chips.querySelector(':checked').focus({preventScroll:true});
  };
  const neighbors = get('#neighbors');
  get('#neighbors-close').onclick = () => neighbors.close();
  neighbors.onclick = event => { if (event.target === neighbors) neighbors.close(); };
  const speedDialog = get('#speed-dialog');
  get('#speed-close').onclick = () => speedDialog.close();
  speedDialog.onclick = e => { if (e.target === speedDialog) speedDialog.close(); };
  const dialog = get('#score-dialog');
  get('#score-close').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  get('#configurator').addEventListener('click', event => {
    const compareLevels = event.target.closest('[data-levels]');
    if (compareLevels) {
      const row = allRows.find(item => item.key === compareLevels.dataset.levels);
      changeEffort(row.effort, effortFamily(row));
      focus.querySelector('button').focus({preventScroll:true});
      get('#speeds').scrollIntoView();
      return;
    }
    const rate = event.target.closest('[data-speed]');
    if (rate) return showSpeed(allRows.find(p => p.key === rate.dataset.speed), size, rate.hasAttribute('data-breakdown'));
    const target = event.target.closest('[data-score],[data-result]');
    if (!target) return;
    const row = allRows.find(p => p.key === (target.dataset.score || target.dataset.result));
    if (!row) return;
    // Offer a choice if more than one real point falls within a single tap target.
    if (target.matches('.plot-mark')) {
      const box = target.getBoundingClientRect();
      const nearby = all('#fire-chart .plot-mark').filter(point => {
        const other = point.getBoundingClientRect();
        return Math.hypot(other.x - box.x, other.y - box.y) < box.width;
      });
      if (nearby.length > 1) {
        get('#neighbors-list').innerHTML = nearby.map(point => {
          const item = allRows.find(p => p.key === point.dataset.result);
          return `<button data-result="${item.key}"><strong>${escapeHTML(item.model.title)} · ${escapeHTML(item.setup)}</strong>
            <span>FIRE ${item.run.qualityV1.score} · ${scored ? 'Speed ' + item.run.speedScore.toFixed(1) : replyLabel(item.run.replyMs)}${item.cloud ? " · " + cloudDate(item.run) : ""}</span></button>`;
        }).join('');
        neighbors.showModal();
        return;
      }
    }
    if (neighbors.open) neighbors.close();
    if (row.cloud || target.hasAttribute('data-score')) showTests(row);
    else { effort = row.effort; choose(row); }
  });
  let tier, topology, selected;
  const matchesSetup = row => row.tier === tier && (tier.count === 1 || row.run.topology === topology);
  const label = ({model, setup, run, cloud, effort}) => {
    const name = family ? 'Thinking ' + effortLabels[effort] : escapeHTML(model.title);
    if (cloud) return `<span class="speed-label">${name}<span>${escapeHTML(model.maker)} · ${family ? escapeHTML(model.title) : escapeHTML(setup)}</span>${cloudDate(run)}</span>`;
    const variant = run.qualityV1?.quantization || model.quantization;
    const observed = run.shared?.[size]?.stop === 'safety_limit';
    return `<span class="speed-label">${name}<span>${family ? escapeHTML(model.title) : escapeHTML([model.maker, variant, setup].filter(Boolean).join(' · '))}</span>
      ${observed ? '<span class="observed">Safety limit reached · Peak unconfirmed</span>' : ''}</span>`;
  };
  const modelButton = (row, content) => row.cloud ?
    `<button class="open-model" data-result="${row.key}" aria-controls="score-dialog" aria-haspopup="dialog">
      ${content}<span class="sr">View cloud test results</span>${icon('arrow')}</button>` :
    `<button class="open-model" data-result="${row.key}"
    aria-controls="models install" aria-expanded="${selected === row.key}">${content}
    <span class="sr">View details and install</span>${icon('arrow')}</button>`;
  function draw() {
    const query = search.value.toLowerCase().trim().split(/\s+/);
    const local = profiles.filter(relevant);
    const available = local.filter(matchesSetup);
    const inputs = new Set(local.map(row => row.run.promptTokens));
    const sample = size === 'short' ? (inputs.size === 1 && local[0]?.run.promptTokens ?
      `Short coding prompt (${local[0].run.promptTokens} tokens).` : 'Short coding prompt.') :
      `About ${(Math.round(Number(size) * .75 / 100) * 100).toLocaleString('en-US')} English words of input.`;
    const visibleCloud = cloudToggle.checked && !scored ? cloudRows.filter(row => relevant(row) && chartReady(row)) : [];
    get('#scope-name').textContent = visibleCloud.length ? 'Limit Sparks to my setup' : 'My setup only';
    const note = get('#cloud-note');
    note.hidden = !cloudToggle.checked;
    note.textContent = scored ?
      'Cloud tests measure one reply at a time. Choose Reply time to see verified cloud results where available.' : visibleCloud.length ?
      'Blue diamonds show cloud models. Times include the subscription app and network. Select a diamond for the test dates and scores.' :
      'No cloud results verified for this input size yet. Each model needs all 240 questions and three timed replies.';
    const matches = (scope.checked && !family ? available : local).concat(visibleCloud).filter(({model, pick}) => {
      const text = [model.title, model.name, model.maker, model.family, model.quantization, pick?.rank, pick?.best, ...(model.tags || [])].join(' ').toLowerCase();
      return query.every(word => text.includes(word)) && facets.every(f => !f.value || f.value === model[f.key]);
    });
    const complete = matches.filter(row => chartReady(row) && (!scored || row.run.speedScore != null)).sort(orderBy(primary()));
    const guidance = scored ? 'FIRE measures answer quality. Speed covers solo and group use.' :
      'Reply time includes reading the prompt and writing 256 tokens. Select a time for details.';
    const coverage = scored && complete.length < matches.length ?
      ' Switch to Reply time for setups without a confirmed group test.' :
      scoreOption.disabled ? ' Speed Score needs a confirmed group test at this input size.' : '';
    get('#input-note').textContent = sample + ' ' + guidance + coverage;
    get('#build-note').hidden = new Set(matches.filter(row => !row.cloud && chartReady(row)).map(row => row.run.qualityV1.engineRevision)).size < 2;
    chart.hidden = !complete.length;
    chart.replaceChildren();
    get('#speeds-title').innerHTML = chart.hidden ? '<span>Models</span> and setup' :
      '<span>FIRE Score</span> vs. ' + (scored ? 'Speed Score' : 'reply time');
    const compareButton = get('#compare-models');
    const comparable = matches.filter(row => !row.missing && matchesSetup(row)).sort(orderBy('quality'));
    compareButton.hidden = !!family || comparable.length < 2;
    compareButton.onclick = () => compare(comparable);
    const guide = get('#speed-guide');
    const support = tier.status ? countLabel(tier.count) + ' · ' + tier.status + '.' :
      'No verified recipe for this setup yet.';
    guide.textContent = family ?
      'Each point is a separate test. Compare how long you wait and how often the model gets the answer right.' :
      visibleCloud.length && !matches.some(row => !row.cloud) ?
      'Cloud models are shown for comparison. Select one to see its test results.' : visibleCloud.length && available.length ?
      'Select a Spark setup to install a model or a cloud model to see its test results.' : available.length ?
      'Select a model to install it or a score to see the breakdown.' :
      support + ' Showing other tested setups.';
    if (!matches.length && !local.length && !visibleCloud.length) {
      guide.textContent = 'No verified results at this thinking level and input size.';
      plot.innerHTML = '<div class="planned"><span>Choose another thinking level or input size.</span></div>';
      return;
    }
    if (!matches.length) {
      const pending = tier.picks.filter(p => data.inProgress?.[resultKey(p, topology)]).map(p => data.models[p.model].title);
      const filtered = !scope.checked || available.length > 0;
      const title = filtered ? 'No matching models' : tier.status ? countLabel(tier.count) + ' · ' + tier.status :
        pending.length ? new Intl.ListFormat('en').format(pending) + ' · In development' :
        'No verified recipe for this connection yet';
      guide.textContent = filtered ? 'Try a different model, maker or task.' :
        'We publish a setup after it passes our speed, quality and output checks.';
      plot.innerHTML = `<div class="planned"><span>${escapeHTML(title)}</span>
        <button type="button">${filtered ? 'Clear filters' : 'See all tested setups'}${icon('arrow')}</button></div>`;
      get('.planned button').onclick = () => {
        if (filtered) resetFilters();
        else scope.checked = false;
        draw();
        get('#speeds-title').focus({preventScroll:true});
      };
      return;
    }
    if (sort === 'quality' && !matches.some(row => row.run.qualityV1)) sort = primary();
    const measured = matches.filter(row => !row.missing).sort(orderBy(sort));
    const rows = measured.concat(matches.filter(row => row.missing));
    if (sort === 'capacity' || sort === 'quality') rows.sort(orderBy(sort));
    const header = (metric, name) => {
      const active = sort === metric;
      return `<button data-sort="${metric}" aria-pressed="${active}">${name}${active ? (metric.endsWith('Ms') ? ' ↑' : ' ↓') : ''}</button>`;
    };
    const max = Math.max(1, ...local.concat(visibleCloud).filter(chartReady).map(({run}) =>
      run.replyMs / 1000));
    const scale = 10 ** Math.floor(Math.log10(max / 5));
    const step = [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10, 15].map(n => n * scale).find(n => n * 5 >= max * 1.1);
    if (complete.length) {
      chart.innerHTML = scatter(complete, step * 5, selected, matchesSetup, scored, !!family);
      // The site CSP blocks style attributes in markup. Set individual properties via CSSOM.
      for (const point of chart.querySelectorAll('.plot-mark')) {
        point.style.left = point.dataset.x + '%';
        point.style.top = point.dataset.y + '%';
      }
      arrangeLabels(chart);
    }
    const list = rows.map(row => {
      const first = row.run.firstTokenMs;
      const inspect = chartReady(row);
      const title = escapeHTML(row.model.title) + ' on ' + row.setup;
      const canCompare = !family && inspect && availableRows().some(other => other.effort !== row.effort &&
        chartReady(other) && effortFamily(other) === effortFamily(row));
      const compareLink = canCompare ? `<button class="level-link" data-levels="${row.key}" aria-label="Compare thinking levels for ${title}">Compare levels ${icon('arrow')}</button>` : '';
      const reply = inspect ? `<button class="${scored ? 'wait-value' : 'rate-value'}" data-name="Reply time" data-speed="${row.key}"
        aria-label="Reply time ${replyLabel(row.run.replyMs)} for ${title}. View timings"
        aria-haspopup="dialog" aria-controls="speed-dialog">${replyLabel(row.run.replyMs)}${scored ? '' : icon('arrow')}</button>` : '';
      const hasScore = scored && inspect && row.run.speedScore != null;
      const speed = hasScore ? `<button class="rate-value" data-name="Speed Score" data-speed="${row.key}" data-breakdown
        aria-label="Speed Score ${row.run.speedScore.toFixed(1)} of 100 for ${title}. View breakdown"
        aria-haspopup="dialog" aria-controls="speed-dialog">${row.run.speedScore.toFixed(1)} / 100${icon('arrow')}</button>` : '';
      const empty = row.missing || 'Unmeasured';
      const details = `<span class="series-key"></span>${label(row)}
        ${(scored ? hasScore : inspect) ? '<span class="rate-spacer" aria-hidden="true"></span>' :
          `<span class="rate-value unscored" data-name="${scored ? 'Speed Score' : 'Reply time'}">${scored ? 'No score' : empty}</span>`}
        ${scored && inspect ? '<span class="wait-spacer" aria-hidden="true"></span>' :
          `<span class="wait-value" data-name="${scored ? 'Reply time' : 'First text'}">${!scored && first != null && (!row.missing || row.missing === 'No time') ? waitLabel(first) : empty}</span>`}
        <span class="limit-value">${row.cloud ? 'Not tested' : contextLabel(row.capacity) + ' <small>tokens</small>'}</span>`;
      return `<li class="speed-row tone-${row.tone}${matchesSetup(row) ? ' on-setup' : ''}">${modelButton(row, details)}${speed}${reply}${fireResult(row)}${compareLink}</li>`;
    }).join('');
    const untested = rows.some(row => row.missing === 'Pending');
    const noTime = rows.some(row => row.missing === 'No time');
    const explanation = noTime ? 'We need complete 256-token replies to compare total time.' : untested ? 'We haven’t verified timings at this length yet.' :
      'This input leaves too little room for a reply.';
    plot.innerHTML = (measured.length ? '' :
      `<div class="no-timing"><strong>${size === 'short' ? 'Short' : contextLabel(Number(size))} input · ${noTime ? 'No timing' : untested ? 'Tests pending' : 'Too long'}</strong>
        <p>${explanation} You can still view model details and installation instructions.</p></div>`) +
      `<div class="speed-axis"><b>Model &amp; setup</b>${scored ? header('speedScore', 'Speed Score') : ''}${header('replyMs', 'Reply time')}${scored ? '' : header('firstTokenMs','First text')}${header('capacity','Context limit')}
         ${rows.some(row => row.run.qualityV1) ? header('quality','FIRE Score') : '<b>FIRE Score</b>'}</div>
        <ol class="speed-results" aria-label="Tested model setups">${list}</ol>`;
    for (const button of plot.querySelectorAll('[data-sort]')) {
      button.onclick = () => {
        sort = button.dataset.sort;
        draw();
        get(`[data-sort="${sort}"]`).focus({preventScroll:true});
      };
    }
  }
  function resetFilters() {
    search.value = '';
    facets.forEach(f => f.reset());
  }
  cloudToggle.onchange = () => {
    if (cloudToggle.checked && cloudRows.some(chartReady)) preference = 'reply';
    changeEffort(effort);
  };
  scope.onchange = draw;
  search.oninput = draw;
  return {
    get profiles() { return profiles.filter(row => row.effort === effort && relevant(row)); },
    leaveComparison() {
      if (!family) return;
      family = null;
      setInput(size);
      updateFilters();
    },
    restore(params) {
      const level = params.get('effort') || 'none';
      effort = Object.hasOwn(effortLabels, level) ? level : 'none';
      cloudToggle.checked = params.get('cloud') === '1';
      const group = availableRows().find(row => row.key === params.get('levels') && row.effort === effort);
      family = group ? effortFamily(group) : null;
      setInput(params.get('input'), params.get('view'));
      updateFilters();
    },
    addInput(params) {
      if (effort !== 'none') params.set('effort', effort);
      if (cloudToggle.checked) params.set('cloud', '1');
      if (family) params.set('levels', allRows.find(row => relevant(row) && row.effort === effort).key);
      if (preference === 'reply') params.set('view', preference);
      if (size !== defaultSize || params.has('model') || params.has('compare')) params.set('input', size);
    },
    update(next, link, key, reset) {
      tier = next;
      topology = link;
      selected = key;
      if (reset) {
        sort = primary();
        resetFilters();
      }
      draw();
    }
  };
}

function configure(data) {
  showProgress(data);
  const install = get('#install');
  const models = get('#models');
  const comparisonBox = get('#comparison');
  const heading = get('#models-title');
  const network = get('#topologies');
  const chart = speedChart(data, choose, compare, () => {
    syncLink();
    render();
  });
  const parameters = () => new URLSearchParams(location.hash.slice(1));
  const hashTier = () => data.tiers.find(t => parameters().get('sparks') === String(t.count));
  let tier = data.tiers[0], topo = 'switch';
  function syncLink(pick, compared = []) {
    const next = new URLSearchParams({sparks: tier.count});
    if (tier.count > 1 && tier.picks.length && (topo === 'ring' || pick)) next.set('topo', topo);
    if (pick) next.set('model', pick.model);
    else if (compared.length) next.set('compare', compared.map(entry => entry.pick.model).join(','));
    chart.addInput(next);
    history.replaceState(null, '', '#' + next);
  }
  get('#tiers').innerHTML = data.tiers.map(t => `<label><input type="radio" name="sparks" value="${t.count}">
    ${icon('spark')}<strong>${countLabel(t.count)}</strong><span>${t.status || t.memory}</span></label>`).join('');

  function render(key) {
    models.hidden = install.hidden = true;
    comparisonBox.replaceChildren();
    install.replaceChildren();
    const pair = tier.count === 2;
    if (network.dataset.count !== String(tier.count)) {
      network.dataset.count = tier.count;
      network.innerHTML = Object.entries(data.topologies).map(([id, t]) => `<label>
        <input type="radio" name="topology" value="${id}">${icon('link')}${pair && t.pairTitle || t.title}</label>`).join('');
    }
    get(`input[name="sparks"][value="${tier.count}"]`).checked = true;
    get(`input[name="topology"][value="${topo}"]`).checked = true;
    const connection = data.topologies[topo];
    get('#network').hidden = tier.count === 1 || !tier.picks.length;
    get('#hardware').textContent = pair && connection.pairExplain || connection.explain;
    get('#selection').textContent = countLabel(tier.count) + (get('#network').hidden ? '' : ' · ' + (pair && connection.pairTitle || connection.title));
    chart.update(tier, topo, key, !key);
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
    chart.leaveComparison();
    tier = data.tiers.find(t => t.count === Number(event.target.value));
    syncLink();
    render();
  };
  network.onchange = event => {
    chart.leaveComparison();
    topo = event.target.value;
    syncLink();
    render();
  };
  function restore() {
    if (hashTier()) {
      chart.restore(parameters());
      tier = hashTier();
      topo = parameters().get('topo') === 'ring' ? 'ring' : 'switch';
      render();
      const id = parameters().get('model');
      const ids = new Set((parameters().get('compare') || '').split(',').slice(0,2));
      const rows = chart.profiles.filter(row => row.tier === tier && resultKey(row.pick, topo) === row.profile);
      const selected = rows.find(row => row.pick.model === id);
      if (selected && Object.hasOwn(effortLabels, parameters().get('effort') || 'none')) return choose(selected);
      const compared = rows.filter(row => !row.missing && ids.has(row.pick.model));
      if (compared.length === 2) return compare(compared);
      if (id || parameters().has('compare')) return get('#speeds').scrollIntoView();
      get('#config-title').focus({preventScroll:true});
      get('#configurator').scrollIntoView();
      return;
    }
    if (['#method', '#architecture'].includes(location.hash)) {
      get(location.hash).open = true;
      get(location.hash).scrollIntoView();
    }
    if (['#models', '#benchmarks', '#playback'].includes(location.hash) && models.hidden) get('#speeds').scrollIntoView();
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
