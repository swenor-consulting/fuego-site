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

function measurements(data) {
  const select = get('#profile');
  const samples = [];
  for (const tier of data.tiers) {
    for (const pick of tier.picks) {
      const variants = typeof pick.result === 'string' ? [[null, pick.result]] : Object.entries(pick.result);
      for (const [topo, key] of variants) {
        if (!data.benchmarks[key]) continue;
        const label = data.models[pick.model].name + ' / ' + countLabel(tier.count)
          + (topo ? ' / ' + (topo === 'ring' ? 'Ring' : 'Switch') : '');
        select.add(new Option(label, key));
        const link = '#sparks=' + tier.count + (topo ? '&topo=' + topo : '') + '&model=' + pick.model;
        samples.push({label, key, link});
      }
    }
  }

  function show(key) {
    const run = data.benchmarks[key];
    select.value = key;
    let link = samples.find(item => item.key === key).link;
    if (key === 'muse2' && get('input[name="topology"]:checked')?.value === 'ring') link += '&topo=ring';
    const quality = Object.keys(run.quality).length ? metricList(run.quality) :
      '<p class="caption">No quality scores reported for this configuration yet.</p>';
    get('#runs').innerHTML = `<div class="report">
      <article><h3>Speed</h3>${metricList({[run.workload]: run.decode + ' tok/s', ...run.metrics})}</article>
      <article><h3>Quality</h3>${quality}
        ${run.exact ? `<p class="parity">${icon('check')} Exact greedy parity</p>` : ''}
      </article></div>
      <p class="caption">${run.note}</p>${references(run)}
      <a class="text-link" href="${link}">Get this recipe ${icon('arrow')}</a>`;
  }
  select.onchange = () => show(select.value);
  show(select.value);
  return {samples, show};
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

function playback({benchmarks}, samples) {
  const select = get('#sample');
  const toggle = get('#toggle');
  const output = get('.lane pre');
  const bar = get('.lane progress');
  let speed;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let running = !reduced.matches, visible = false, complete = false;
  let elapsed = 0, previous = 0, frame;
  samples.forEach(({label, key}) => select.add(new Option(label, key)));
  bar.max = tokens.length;
  function paint() {
    const end = Math.min(tokens.length, Math.floor(elapsed * speed));
    complete = end === tokens.length;
    if (bar.value === end && end > 0) return;
    bar.value = end;
    output.innerHTML = highlight(tokens.slice(0, end).join(''));
    output.scrollTop = output.scrollHeight;
  }
  function tick(now) {
    if (previous) elapsed += (now - previous) / 1000;
    previous = now;
    paint();
    if (complete) {
      running = false;
      get('#play-state').textContent = 'Playback complete.';
      sync();
    } else frame = requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    previous = 0;
    toggle.innerHTML = icon(running ? 'pause' : 'play');
    toggle.title = running ? 'Pause' : complete ? 'Play again' : 'Play';
    toggle.setAttribute('aria-label', toggle.title);
    if (running && visible && !document.hidden) frame = requestAnimationFrame(tick);
  }
  function reset(start) {
    const run = benchmarks[select.value];
    speed = Number(run.decode);
    get('.lane h3 span').textContent = run.decode + ' tok/s';
    get('#play-note').textContent = 'Simulated Rust output at the measured ' + run.workload +
      ' decode rate. Token boundaries are approximate.';
    get('#play-state').textContent = start ? 'Playing sample.' : 'Playback complete.';
    running = start;
    elapsed = start ? 0 : Infinity;
    paint();
    sync();
  }
  toggle.onclick = () => {
    if (complete) return reset(true);
    running = !running;
    get('#play-state').textContent = running ? 'Playing.' : 'Paused.';
    sync();
  };
  get('#restart').onclick = () => reset(true);
  select.onchange = () => reset(!reduced.matches);
  reduced.onchange = () => reset(!reduced.matches);
  document.addEventListener('visibilitychange', sync);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }, {threshold: 0.15}).observe(get('.stream'));
  reset(running);
  return key => {
    if (select.value === key) return;
    select.value = key;
    reset(!reduced.matches);
  };
}

function recipes(data, tier, pick, topo) {
  const r = data.install;
  const m = data.models[pick.model];
  const count = tier.count, group = pick.group;
  const nodes = r.addresses.slice(0, count);
  const network = data.topologies[topo];
  const values = {
    ...m, revision: data.engineReport || "HEAD", group, topo, countLabel: countLabel(count), ips: nodes.join(' '),
    first: count === 1 ? '127.0.0.1' : nodes[0],
    network: count === 1 ? 'Bind to loopback.' : networkName(network, count) + '. ' +
      network[group === 2 ? 'pair' : 'group']
  };
  const fill = line => line.replace(/(?<!\$)\{(\w+)\}/g, (_, key) => values[key]);
  values.prerequisites = fill(r.prerequisites);
  const launch = group === 1 ? r.local : group === 2 ? r.peer : pick.model === 'muse' ? r.muse4 : r.cluster;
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

function modelCard(data, pick, topo) {
  const model = data.models[pick.model];
  const run = data.benchmarks[resultKey(pick, topo)];
  return `<article class="model">
    <div class="rank">${pick.rank}<span class="${run.status}">${run.status}</span></div><h3>${model.name}</h3>
    <p>${pick.best}</p><p class="caption">${pick.tradeoff}</p>
    <div class="pick-actions">
      <button class="primary" data-model="${pick.model}" aria-controls="install" aria-expanded="false">Get recipe ${icon('arrow')}</button>
      <a href="#benchmarks" data-report="${pick.model}">Speed and quality ${icon('arrow')}</a>
    </div>
    <div class="rate">${run.workload} · ${run.decode} tok/s</div>
    ${Object.keys(run.quality).length ? `<div class="scores">${Object.entries(run.quality).map(([name, score]) =>
      `<span>${name} ${score}</span>`).join('')}</div>` : ''}
  </article>`;
}

function installPanel(data, tier, pick, topo) {
  const model = data.models[pick.model];
  const recipe = recipes(data, tier, pick, topo);
  const run = data.benchmarks[resultKey(pick, topo)];
  const id = 'install';
  const tabs = ['Agent install prompt', 'Manual CLI recipe'];
  const tab = (label, n) => `<button role="tab" id="${id}-tab-${n}" aria-controls="${id}-panel-${n}" aria-selected="${n === 0}" tabindex="${n ? -1 : 0}">${label}</button>`;
  const panel = (value, n) => `<pre id="${id}-panel-${n}" tabindex="0" role="tabpanel" aria-labelledby="${id}-tab-${n}" ${n ? 'hidden' : ''}><code>${escapeHTML(value)}</code></pre>`;
  const connection = tier.count === 1 ? 'Local' : networkName(data.topologies[topo], tier.count);
  const weights = run.references.filter(link => link.url.startsWith('https://huggingface.co/'));
  return `<div class="kicker">03 / Installation</div>
      <h2 id="install-title" tabindex="-1">Copy your recipe</h2>
      <p class="context">${model.name} · ${model.engine} · ${countLabel(tier.count)} · ${connection}</p>
      <p class="caption">${run.status === 'ready' ? 'Ready.' : 'Tuning. This recipe is still under evaluation.'} Paste the prompt into Claude Code, Codex or OpenCode, or use the Bash recipe.</p>
      <p class="caption">${recipe.note}</p>
      <div class="weights">${weights.map((link, index) =>
        `<a href="${link.url}">${index ? 'Draft weights' : 'Model weights'} ${icon('out')}</a>`).join('')}</div>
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
      ${references(run)}`;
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

function configure(data, selectResult) {
  const install = get('#install');
  const models = get('#models');
  const tiers = get('#tiers');
  const network = get('#topologies');
  const parameters = () => new URLSearchParams(location.hash.slice(1));
  const hashTier = () => data.tiers.find(t => parameters().get('sparks') === String(t.count));
  let tier = data.tiers[0], topo = 'switch';
  function syncLink(pick) {
    const next = new URLSearchParams({sparks: tier.count});
    if (tier.count > 1 && tier.picks.length && (topo === 'ring' || pick)) next.set('topo', topo);
    if (pick) next.set('model', pick.model);
    history.replaceState(null, '', '#' + next);
  }

  tiers.innerHTML = data.tiers.map(t => `<label><input type="radio" name="sparks" value="${t.count}">
    ${icon('spark')}<strong>${countLabel(t.count)}</strong><span>${t.status || t.memory}</span></label>`).join('');
  function render() {
    install.hidden = true;
    install.replaceChildren();
    if (network.dataset.count !== String(tier.count)) {
      network.dataset.count = tier.count;
      network.innerHTML = Object.entries(data.topologies).map(([key, t]) => `<label>
      <input type="radio" name="topology" value="${key}">${icon('link')}${networkName(t, tier.count)}</label>`).join('');
    }
    get(`input[name="sparks"][value="${tier.count}"]`).checked = true;
    get(`input[name="topology"][value="${topo}"]`).checked = true;
    get('#network').hidden = tier.count === 1 || !tier.picks.length;
    if (!tier.picks.length) {
      get('#hardware').textContent = '';
      models.innerHTML = `<article class="model planned"><h3>${countLabel(tier.count)} · ${tier.status}</h3></article>`;
      get('#selection').textContent = countLabel(tier.count) + '. ' + tier.status + '.';
      return;
    }
    get('#hardware').textContent = data.topologies[topo][tier.count === 2 ? 'pair' : 'group'];
    const available = tier.picks.filter(pick => data.benchmarks[resultKey(pick, topo)]);
    if (!available.length) {
      models.innerHTML = '<h3>Coming soon</h3>';
      get('#selection').textContent = 'No tested model for this configuration yet.';
      return;
    }
    models.innerHTML = `<div class="kicker">02 / Models</div><h2>Choose your model</h2>
      <div class="options">${available.map(pick => modelCard(data, pick, topo)).join('')}</div>`;
    get('#selection').textContent = countLabel(tier.count) + ' selected. Available models: ' +
      available.map(pick => data.models[pick.model].name).join(', ') + '.';
    selectResult(resultKey(available[0], topo));
  }
  tiers.onchange = e => {
    tier = data.tiers.find(t => t.count === Number(e.target.value));
    syncLink();
    render();
  };
  network.onchange = e => {
    topo = e.target.value;
    syncLink();
    render();
  };
  function restore() {
    if (hashTier()) {
      tier = hashTier();
      topo = parameters().get('topo') === 'ring' ? 'ring' : 'switch';
      render();
      const pick = tier.picks.find(p => p.model === parameters().get('model') && data.benchmarks[resultKey(p, topo)]);
      if (pick) return openRecipe(pick);
      get('#config-title').focus({preventScroll: true});
      get('#configurator').scrollIntoView();
    }
  }
  window.addEventListener('hashchange', restore);
  models.onclick = event => {
    const target = event.target.closest('[data-model],[data-report]');
    if (!target) return;
    const pick = tier.picks.find(p => p.model === (target.dataset.model || target.dataset.report));
    if (target.dataset.report) return selectResult(resultKey(pick, topo));
    openRecipe(pick);
  };
  function openRecipe(pick) {
    syncLink(pick);
    selectResult(resultKey(pick, topo));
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
  if (hashTier()) restore();
  else {
    render();
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }
}

fetch('data/catalog.json', {cache:'no-cache'}).then(response => {
  if (!response.ok) throw new Error('Catalog HTTP ' + response.status);
  return response.json();
}).then(data => {
  const report = measurements(data);
  const sample = playback(data, report.samples);
  configure(data, key => {
    report.show(key);
    sample(key);
  });
}).catch(error => {
  console.error(error);
  get('#error').hidden = false;
  all('.interactive').forEach(section => section.hidden = true);
});
