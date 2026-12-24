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

function comparison(entries, setup) {
  const speedNote = entries.length > 1 ? 'Coding prompts can vary by setup. Sample times are estimates.' :
    'The sample time is an estimate based on a coding test. Actual replies vary by task.';
  const cells = (tag, render) => entries.map(entry =>
    `<${tag} class="${entry.run.status}"${tag === 'th' ? ' scope="col"' : ''}>${render(entry)}</${tag}>`
  ).join('');
  const row = (label, render, note = '', className = '') =>
    `<tr class="${className}"><th scope="row">${label}${note ? `<small>${note}</small>` : ''}</th>${cells('td', render)}</tr>`;
  const hasIndex = entries.some(({run}) => run.qualityV1);
  const qualityRow = row(hasIndex ? 'Answer quality' : 'Tests passed', entry =>
    hasIndex && !entry.run.qualityV1 ? '<span class="pending">No score yet</span>' : testScore(entry, setup),
    hasIndex ? 'Out of 100. Select a score for the four skills and their test results.' :
      'Select a result to see what we tested. An overall score needs all four quality tests.');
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
      ${row('Time to first text', ({run}) => run.firstTokenMs == null ?
        '<span class="pending">No timing yet</span>' :
        `<strong class="number">${run.firstTokenMs.toLocaleString('en-US', {maximumFractionDigits: 1})} <small>ms</small></strong>`,
        'Average wait for a reply to start with one user. 1,000 ms is one second.', 'latency')}
      ${row('Writing speed', ({run}) => `<strong class="number">${run.decode} <small>tokens/sec</small></strong>
        <span class="rate-note">About ${(tokens.length / Number(run.decode)).toFixed(1)} seconds for the sample</span>
        ${run.topology === 'unspecified' ? '<span class="rate-note">The test did not record the connection type.</span>' : ''}`,
        'How fast the model writes code once it starts. A token is a small piece of text.', 'timing')}
      ${row('How much fits in one chat', ({capacity}) => `<strong class="number">${(Math.round(capacity * .75 / 1000) * 1000).toLocaleString('en-US')} <small>words</small></strong>`,
        'Approximate limit for files, messages and replies in English.')}
      ${hasIndex ? '' : checks}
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
  const target = get('.timing th');
  target.insertAdjacentHTML('beforeend', `<button class="watch" aria-expanded="false" aria-controls="streams">${icon('play')}Watch sample</button>`);
  get('.timing').insertAdjacentHTML('afterend', `<tr id="streams" hidden>
    <th scope="row">Code sample<div class="controls">
      <button class="pause" aria-label="Pause">${icon('pause')}</button>
      <button class="restart" aria-label="Replay">${icon('replay')}</button></div></th>
    ${entries.map(({model}) => `<td><div class="lane"><progress aria-label="${model.title} playback"></progress><pre aria-hidden="true"></pre></div></td>`).join('')}
  </tr>`);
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

function recipes(data, tier, pick, topo) {
  const r = data.install;
  const index = data.benchmarks[resultKey(pick, topo)].qualityV1;
  const m = data.models[pick.model];
  const count = tier.count, group = pick.group;
  const nodes = r.addresses.slice(0, count);
  const network = data.topologies[topo];
  const values = {
    ...m, revision: index?.engineRevision || data.engineReport || "HEAD", group, topo, countLabel: countLabel(count), ips: nodes.join(' '),
    first: count === 1 ? '127.0.0.1' : nodes[0],
    network: count === 1 ? 'Bind to loopback.' : networkName(network, count) + '. ' +
      network[group === 2 ? 'pair' : 'group']
  };
  const fill = line => line.replace(/(?<!\$)\{(\w+)\}/g, (_, key) => values[key]);
  values.prerequisites = fill(r.prerequisites);
  if (index) values.prerequisites += ` Use the tested ${index.quantization} weights at revision ${index.weightsRevision}.`;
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

function installPanel(data, tier, pick, topo) {
  const model = data.models[pick.model];
  const recipe = recipes(data, tier, pick, topo);
  const run = data.benchmarks[resultKey(pick, topo)];
  const id = 'install';
  const tabs = ['Ask an AI assistant', 'Terminal commands'];
  const tab = (label, n) => `<button role="tab" id="${id}-tab-${n}" aria-controls="${id}-panel-${n}" aria-selected="${n === 0}" tabindex="${n ? -1 : 0}">${label}</button>`;
  const panel = (value, n) => `<pre id="${id}-panel-${n}" tabindex="0" role="tabpanel" aria-labelledby="${id}-tab-${n}" ${n ? 'hidden' : ''}><code>${escapeHTML(value)}</code></pre>`;
  const connection = tier.count === 1 ? 'Local' : networkName(data.topologies[topo], tier.count);
  const weights = run.references.filter(link => link.url.startsWith('https://huggingface.co/'));
  return `<div class="kicker">03 / Installation</div>
      <h2 id="install-title" tabindex="-1">Set up ${model.title}</h2>
      <p class="context">${countLabel(tier.count)} · ${connection} · Ready</p>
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
      <a class="text-link" href="#models">Back to models ${icon('arrow')}</a>`;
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

// For larger catalogs, keep the shortlist independent of filtering and pagination.
function modelBrowser(container, entries, onChoose) {
  const pageSize = 6;
  const selected = new Set();
  let page = 0;
  const facet = (key, label, plural) => {
    const values = [...new Set(entries.map(({model}) => model[key]).filter(Boolean))].sort();
    if (values.length < 2) return '';
    return `<select aria-label="Filter by ${label}" data-facet="${key}"><option value="">All ${plural}</option>
      ${values.map(value => `<option>${escapeHTML(value)}</option>`).join('')}</select>`;
  };
  container.innerHTML = `<div class="filters">
      <input type="search" aria-label="Search models" placeholder="Search models or tasks">
      ${facet('maker', 'maker', 'makers')}${facet('family', 'model family', 'families')}
    </div>
    <div class="list-bar"><p tabindex="-1" role="status"></p><button class="reset">Clear filters</button></div>
    <ul class="matches"></ul>
    <div class="pages"><button class="previous">Previous</button><span></span><button class="next">Next</button></div>
    <div class="shortlist" hidden><div></div><button class="primary"></button></div>`;
  const find = selector => container.querySelector(selector);
  const search = find('input');
  const facets = [...container.querySelectorAll('select')];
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
        const key = item.dataset.facet;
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
  facets.forEach(item => item.onchange = search.oninput);
  find('.reset').onclick = () => {
    search.value = '';
    facets.forEach(item => item.value = '');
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
  const label = qualityV1 ? 'Answer quality' : 'Tests passed';
  return `<button class="score-button" data-score="${row.key}" aria-haspopup="dialog" aria-controls="score-dialog"
    aria-label="${label}, ${value} for ${row.model.title} on ${setup}. View breakdown">
    ${value}${icon('arrow')}</button>`;
}

function showTests({model, setup, run}) {
  const dialog = get('#score-dialog');
  const {passed, total, suites} = run.testSummary;
  const index = run.qualityV1;
  get('#score-name').textContent = model.title;
  get('#score-setup').textContent = [setup, index?.quantization || model.quantization].filter(Boolean).join(' · ');
  get('#score-dialog .kicker').textContent = index ? 'Answer quality · v1' : 'Test results';
  get('#score-total').innerHTML = index ?
    `<strong>${index.score.toFixed(1)} / 100</strong>Estimated range ${index.range.join(' to ')}` :
    `<strong>${passed} of ${total}</strong> problems solved`;
  get('#score-tests').innerHTML = Object.keys(index?.categories || suites).map(name => {
    const [correct, count] = suites[name];
    const percent = 100 * correct / count;
    const suite = index && name === 'GPQA' ? 'GPQA Diamond' : name;
    const label = index ? index.categories[name] : '';
    return `<li><div>${examples[name] || name}<small>${[label, suite].filter(Boolean).join(' · ')}</small></div>
      <div>${correct} of ${count}<small>${percent.toFixed(1)}%</small></div>
      <progress aria-label="${suite} pass rate" value="${correct}" max="${count}"></progress></li>`;
  }).join('');
  get('#score-note').textContent = index ?
    'Each skill contributes 25%. The range reflects uncertainty from the questions tested. Small differences may be inconclusive.' :
    'These counts cover only the problems tested here. We publish an answer quality score once all four skills have been tested under the same rules.';
  get('#score-details').open = false;
  get('#score-details div').innerHTML = `<p>${escapeHTML(model.name)} · ${escapeHTML(model.engine)}</p>
    ${index ? `<p>Weights <code>${index.weightsRevision}</code></p><p>Fuego <code>${index.engineRevision}</code></p>
    <p>We average the four pass rates before rounding. The approximate 95% range averages Wilson bounds adjusted for four tests.</p>` : ''}
    ${references(run)}`;
  dialog.showModal();
  dialog.scrollTop = 0;
}

function orderBy(metric) {
  const value = ({run}) => metric === 'quality' ? run.qualityV1?.score :
    metric === 'firstTokenMs' ? run.firstTokenMs : Number(run.decode);
  return (a, b) => {
    const x = value(a), y = value(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return metric === 'firstTokenMs' ? x - y : y - x;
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

// Numbered points share the same order and buttons as the accessible list below.
function scatter(rows, step) {
  if (rows.length < 2) return '<p class="caption">This view needs two setups with complete quality scores.</p>';
  const axis = Array.from({length: 5}, (_, i) => `<span>${i * step}</span>`).join('');
  const points = rows.map(({key, run, model, setup, tone}, i) => {
    const {score, range} = run.qualityV1;
    const x = 100 * Number(run.decode) / (4 * step);
    return `<g data-score="${key}" class="tone-${tone}">
      <title>${escapeHTML(model.title)} · ${setup} · ${score}/100 · ${run.decode} tokens/sec</title>
      <line x1="${x}%" x2="${x}%" y1="${100-range[1]}%" y2="${100-range[0]}%"/>
      <circle cx="${x}%" cy="${100-score}%" r="13"/>
      <text x="${x}%" y="${100-score}%" dy=".35em">${i+1}</text></g>`;
  }).join('');
  return `<div class="quality-chart" aria-hidden="true">
    <div class="quality-axis">Answer quality / 100</div>
    <div class="quality-plane">
      <div class="quality-y">${[100,75,50,25,0].map(n => `<span>${n}</span>`).join('')}</div>
      <svg>${points}</svg><div class="quality-x">${axis}</div>
    </div>
    <div class="quality-axis">Writing speed (tokens/sec)</div>
  </div>`;
}

// Rank only released configurations with their own measurements.
function speedChart(data) {
  const plot = get('#speed-plot');
  const search = get('#speed-search');
  const connection = {switch: 'Switch', ring: 'Ring', unspecified: 'Link unknown'};
  const families = [...new Set(Object.values(data.models).map(m => m.family))];
  const profiles = Object.entries(data.models).flatMap(([id, model]) => {
    if (model.type !== 'language') return [];
    const rows = [];
    for (const tier of data.tiers) {
      const pick = tier.picks.find(p => p.model === id);
      if (!pick) continue;
      const keys = typeof pick.result === 'string' ? [pick.result] : Object.values(pick.result);
      for (const key of new Set(keys)) {
        const run = data.benchmarks[key];
        if (run?.status !== 'ready') continue;
        const topology = tier.count === 2 && run.topology === 'ring' ? 'Direct link' : connection[run.topology];
        const setup = countLabel(tier.count) + (topology ? ' · ' + topology : '');
        rows.push({key, model, count: tier.count, tone: families.indexOf(model.family) % 3, setup, run});
      }
    }
    return rows;
  });
  get('#speeds').hidden = !profiles.length;
  get('nav a[href="#speeds"]').hidden = !profiles.length;
  get('[name=metric][value=firstTokenMs]').parentElement.hidden = !profiles.some(({run}) => run.firstTokenMs != null);
  get('[name=metric][value=quality]').parentElement.hidden = profiles.filter(r => r.run.qualityV1).length < 2;
  get('.speed-toggle').hidden = all('.speed-toggle label:not([hidden])').length < 2;
  get('#scope-label').hidden = profiles.length < 2;
  let count, topology;
  search.hidden = new Set(profiles.map(row => row.model)).size < 5;
  const dialog = get('#score-dialog');
  get('#score-close').onclick = () => dialog.close();
  dialog.onclick = event => {
    if (event.target === dialog) dialog.close();
  };
  get('#configurator').addEventListener('click', event => {
    const button = event.target.closest('[data-score]');
    if (!button) return;
    const row = profiles.find(item => item.key === button.dataset.score);
    if (row) showTests(row);
  });

  function draw() {
    const metric = get('.speed-toggle input:checked').value;
    const writing = metric === 'decode';
    const quality = metric === 'quality';
    const units = writing ? 'tokens/sec' : 'ms';
    get('#speed-guide').textContent = profiles.length === 1 ? 'One setup is ready. More results will appear as testing finishes.' :
      quality ? 'Higher means better test results. Farther right means faster writing. Vertical lines show uncertainty. Select a result for details.' :
      writing ? 'Fastest writing first. Coding prompts can vary by setup.' :
      'Shortest wait first. Times are averages for one user.';
    // Keep the same zero-based scale across models, even when searching.
    const values = profiles.map(({run}) => Number(quality ? run.decode : run[metric]) || 0);
    const max = Math.max(1, ...values);
    const magnitude = 10 ** Math.floor(Math.log10(max / 4));
    const step = [1, 2, 2.5, 5, 7.5, 10].map(n => n * magnitude).find(n => n * 4 >= max);
    const ticks = Array.from({length: 5}, (_, i) => `<span>${(step * i).toLocaleString('en-US')}</span>`).join('');
    const query = search.value.trim().toLowerCase();
    const matches = profiles.filter(row => {
      const {model, run} = row;
      if (get('#my-setup').checked && (row.count !== count || (count > 1 && run.topology !== topology))) return false;
      return [model.title, model.maker, model.family, model.name].join(' ').toLowerCase().includes(query);
    });
    if (!matches.length) {
      plot.innerHTML = '<p class="caption">No matching results. Try another search or show all setups.</p>';
      return;
    }
    const hasMetric = ({run}) => quality ? !!run.qualityV1 : run[metric] != null;
    const measured = matches.filter(hasMetric).sort(orderBy(metric));
    const pending = matches.filter(row => !hasMetric(row));
    const hasIndex = matches.some(row => row.run.qualityV1);

    function label({model, setup, run}) {
      const variant = run.qualityV1?.quantization || model.quantization;
      return `<span class="speed-label">${escapeHTML(model.title)}<span>${setup}${variant ? ' · ' + escapeHTML(variant) : ''}</span></span>`;
    }
    if (quality) {
      plot.innerHTML = scatter(measured, step) + `<ol class="speed-results quality-list">${measured.map((row,i) =>
        `<li class="tone-${row.tone}"><span class="dot-number">${i+1}</span>${label(row)}
          <span>${row.run.decode} tokens/sec</span>${testScore(row)}</li>`).join('')}</ol>` +
        (pending.length ? '<p class="caption">Setups without a full score appear in the speed views.</p>' : '');
      return;
    }
    const bars = measured.map(row => {
      const value = Number(row.run[metric]);
      return `<li class="speed-row tone-${row.tone}">${label(row)}
        <svg class="speed-track" aria-hidden="true"><rect width="${100 * value / (step * 4)}%" height="100%" rx="3"/></svg>
        <strong>${value.toFixed(1)} <small>${units}</small></strong>${hasIndex && !row.run.qualityV1 ? '<span class="no-score">No score yet</span>' : testScore(row)}</li>`;
    }).join('');
    const chart = bars ? `<div class="speed-axis" aria-hidden="true"><div>${ticks}</div>
        <b>${writing ? 'Writing speed' : 'Wait time'}</b><b>${hasIndex ? 'Answer quality' : 'Tests passed'}</b></div>
      <ol class="speed-results" aria-label="${writing ? 'Fastest writing first' : 'Shortest wait first'}">${bars}</ol>` : '';
    const missing = pending.length ? `<details class="speed-missing">
      <summary>No timing yet (${pending.length})</summary>
      <ul>${pending.map(row => `<li>${label(row)}${testScore(row)}</li>`).join('')}</ul></details>` : '';
    plot.innerHTML = chart + missing;
  }
  get('.speed-toggle').onchange = draw;
  get('#my-setup').onchange = draw;
  search.oninput = draw;
  return (sparks, link) => { count = sparks; topology = link; draw(); };
}

function configure(data) {
  const syncChart = speedChart(data);
  showProgress(data);
  const install = get('#install');
  const models = get('#comparison');
  const browser = get('#browser');
  const back = get('#back-list');
  const heading = get('#models-title');
  const network = get('#topologies');
  const types = get('#families');
  const parameters = () => new URLSearchParams(location.hash.slice(1));
  const hashTier = () => data.tiers.find(t => parameters().get('sparks') === String(t.count));
  const released = (pick, link) => data.benchmarks[resultKey(pick, link)]?.status === 'ready';
  const initial = data.tiers.find(t => t.picks.some(p => released(p, 'switch') || released(p, 'ring')));
  let tier = initial || data.tiers[0], topo = 'switch', modelType = 'language';
  if (initial && !initial.picks.some(p => released(p, 'switch'))) topo = 'ring';
  function syncLink(pick, compare = []) {
    const next = new URLSearchParams({sparks: tier.count});
    if (tier.count > 1 && tier.picks.length && (topo === 'ring' || pick)) next.set('topo', topo);
    if (modelType !== 'language' && tier.picks.length) next.set('type', modelType);
    if (pick) next.set('model', pick.model);
    else if (compare.length) next.set('compare', compare.map(entry => entry.pick.model).join(','));
    history.replaceState(null, '', '#' + next);
  }

  get('#tiers').innerHTML = data.tiers.map(t => `<label><input type="radio" name="sparks" value="${t.count}">
    ${icon('spark')}<strong>${countLabel(t.count)}</strong><span>${t.status || t.memory}</span></label>`).join('');
  types.innerHTML = Object.entries(data.types).map(([key, item]) =>
    `<button data-family="${key}" aria-pressed="false">${item.label}${item.status ? `<small>${item.status}</small>` : ''}</button>`).join('');

  function render(preview = []) {
    syncChart(tier.count, topo);
    browser.hidden = back.hidden = true;
    back.onclick = null;
    browser.replaceChildren();
    models.hidden = false;
    install.hidden = true;
    install.replaceChildren();
    const pair = tier.count === 2;
    if (network.dataset.count !== String(tier.count)) {
      network.dataset.count = tier.count;
      network.innerHTML = Object.entries(data.topologies).map(([key, t]) => `<label>
        <input type="radio" name="topology" value="${key}">${icon('link')}${pair && t.pairTitle || t.title}</label>`).join('');
    }
    get(`input[name="sparks"][value="${tier.count}"]`).checked = true;
    get(`input[name="topology"][value="${topo}"]`).checked = true;
    const connection = data.topologies[topo];
    get('#network').hidden = tier.count === 1 || !tier.picks.length;
    get('#hardware').textContent = pair && connection.pairExplain || connection.explain;
    const setup = countLabel(tier.count) + (get('#network').hidden ? '' : ' · ' + (pair && connection.pairTitle || connection.title));
    types.hidden = !tier.picks.length;
    all('[data-family]').forEach(button => button.setAttribute('aria-pressed', button.dataset.family === modelType));
    const entries = tier.picks.flatMap(pick => {
      const model = data.models[pick.model];
      const run = data.benchmarks[resultKey(pick, topo)];
      if (!released(pick, topo) || model.type !== modelType) return [];
      const capacity = Number(model.args.match(/--max-seq (\d+)/)[1]);
      return [{key: resultKey(pick, topo), pick, model, run, capacity, setup}];
    });
    const sort = get('#model-sort');
    get('#sort-label').hidden = entries.length < 2;
    sort.querySelector('[value="quality"]').hidden = entries.filter(e => e.run.qualityV1).length < 2;
    sort.querySelector('[value="firstTokenMs"]').hidden = entries.filter(e => e.run.firstTokenMs != null).length < 2;
    if (sort.selectedOptions[0].hidden) sort.value = 'default';
    if (sort.value !== 'default') entries.sort(orderBy(sort.value));
    sort.onchange = () => { syncLink(); render(); };
    heading.textContent = !tier.picks.length ? countLabel(tier.count) : 'Models for your setup';
    if (!entries.length) {
      const pending = tier.picks.filter(p => data.models[p.model].type === modelType &&
        data.inProgress?.[resultKey(p, topo)]).map(p => data.models[p.model].title);
      const title = !tier.picks.length ? tier.status :
        data.types[modelType].status ? data.types[modelType].label + ' · ' + data.types[modelType].status :
        pending.length ? new Intl.ListFormat('en').format(pending) + ' · In development' :
        'No models are ready for this setup yet.';
      const note = pending.length ? 'We’ll post test results and setup instructions here once testing is complete.' :
        pair && topo === 'ring' && modelType === 'language' ? 'A direct cable and a network switch need separate tests.' : '';
      models.innerHTML = `<div class="planned"><p>${escapeHTML(title)}</p>${note ? `<p class="caption">${note}</p>` : ''}</div>`;
      get('#selection').textContent = setup + '. ' + title + ' ' + note;
      return;
    }
    const browse = entries.length > 2;
    const show = chosen => {
      heading.textContent = chosen.length > 1 ? 'Compare models' : 'Models for your setup';
      browser.hidden = true;
      back.hidden = !browse;
      models.hidden = false;
      models.innerHTML = comparison(chosen, setup);
      bindPlayback(chosen);
      get('#selection').textContent = setup + '. ' + chosen.map(e => e.model.title).join(', ') + '.';
    };
    if (!browse) return show(entries);
    function showList() {
      heading.textContent = 'Models for your setup';
      get('#selection').textContent = setup + '. ' + entries.length + ' models available.';
      browser.hidden = false;
      back.hidden = models.hidden = install.hidden = true;
      models.replaceChildren();
      install.replaceChildren();
    }
    function focusModels() {
      heading.focus({preventScroll:true});
      get('#models').scrollIntoView();
    }
    modelBrowser(browser, entries, chosen => {
      show(chosen);
      syncLink(null, chosen);
      focusModels();
    });
    back.onclick = () => {
      showList();
      syncLink();
      focusModels();
    };
    const requested = [...new Set(preview)].slice(0, 2).map(id => entries.find(e => e.pick.model === id)).filter(Boolean);
    if (requested.length) show(requested);
    else showList();
  }

  get('#tiers').onchange = e => {
    tier = data.tiers.find(t => t.count === Number(e.target.value));
    if (!tier.picks.length) modelType = 'language';
    syncLink();
    render();
  };
  network.onchange = e => {
    topo = e.target.value;
    syncLink();
    render();
  };
  types.onclick = e => {
    const button = e.target.closest('[data-family]');
    if (!button || button.dataset.family === modelType) return;
    modelType = button.dataset.family;
    syncLink();
    render();
  };
  function restore() {
    if (hashTier()) {
      tier = hashTier();
      topo = parameters().get('topo') === 'ring' ? 'ring' : 'switch';
      const requested = parameters().get('type');
      modelType = tier.picks.length && Object.hasOwn(data.types, requested) ? requested : 'language';
      const preview = parameters().get('model') || parameters().get('compare');
      render(preview ? preview.split(',') : []);
      const pick = tier.picks.find(p => p.model === parameters().get('model') &&
        data.models[p.model].type === modelType && released(p, topo));
      if (pick) return openRecipe(pick);
      if (preview && data.inProgress && tier.picks.some(p => p.model === preview &&
        data.inProgress[resultKey(p, topo)])) {
        get('#progress-title').focus({preventScroll:true});
        get('#progress').scrollIntoView();
        return;
      }
      if (preview) {
        heading.focus({preventScroll:true});
        get('#models').scrollIntoView();
        return;
      }
      get('#config-title').focus({preventScroll:true});
      get('#configurator').scrollIntoView();
      return;
    }
    if (['#method', '#architecture'].includes(location.hash)) {
      get(location.hash).open = true;
      get(location.hash).scrollIntoView();
    }
    if (['#benchmarks', '#playback'].includes(location.hash)) get('#models').scrollIntoView();
  }
  window.addEventListener('hashchange', restore);
  models.onclick = event => {
    const button = event.target.closest('[data-model]');
    if (button) openRecipe(tier.picks.find(p => p.model === button.dataset.model));
  };
  function openRecipe(pick) {
    if (!pick || !released(pick, topo)) return;
    syncLink(pick);
    all('[data-model]').forEach(button => button.setAttribute('aria-expanded', button.dataset.model === pick.model));
    install.innerHTML = installPanel(data, tier, pick, topo);
    install.hidden = false;
    get('#install-title').focus({preventScroll:true});
    install.scrollIntoView();
  }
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
