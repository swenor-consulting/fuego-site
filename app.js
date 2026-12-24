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

function stats({headlines, benchmarks, tiers, models}) {
  get('#runs').innerHTML = tiers.flatMap(t => t.picks.filter(p => p.group === t.count).map(p => {
    const b = benchmarks[p.result];
    return `<a href="#sparks=${t.count}">${models[p.model].name}<span>${countLabel(t.count)} · ${b.workload || 'Single stream'}</span>
      <strong>${b.decode} tok/s</strong>${icon('arrow')}</a>`;
  })).join('');
  get('#stats').innerHTML = headlines.map(({result, icon: glyph, label, detail}) => {
    const value = benchmarks[result];
    const number = value.decode ? `${value.decode}<small>tok/s</small>` : value;
    return `<article><div class="stat">${icon(glyph)}${number}</div><h2>${label}</h2><p>${detail}</p></article>`;
  }).join('');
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

function playback({playback: samples, benchmarks}) {
  const select = get('#sample');
  const toggle = get('#toggle');
  const lanes = all('.lane').map(el => ({
    label: el.querySelector('h3 span:last-child'), output: el.querySelector('pre'), bar: el.querySelector('progress')
  }));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let running = !reduced.matches, visible = false, complete = false;
  let elapsed = 0, previous = 0, frame;
  samples.forEach(({label}, i) => select.add(new Option(label, i)));

  function paint() {
    complete = true;
    for (const lane of lanes) {
      const end = Math.min(tokens.length, Math.floor(elapsed * lane.speed));
      if (end < tokens.length) complete = false;
      if (lane.bar.value === end && end > 0) continue;
      lane.bar.max = tokens.length;
      lane.bar.value = end;
      lane.output.innerHTML = highlight(tokens.slice(0, end).join(''));
      lane.output.scrollTop = lane.output.scrollHeight;
    }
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
    const sample = samples[select.value];
    const speeds = [benchmarks[sample.result].decode, benchmarks[sample.reference].baseline];
    get('#reference').textContent = sample.vs;
    get('#play-note').textContent = 'Simulated Rust output at measured decode rates, with approximate token boundaries. ' +
      (sample.result === 'muse2' ? 'The reference uses one Spark, Fuego uses two.' : 'Both runs use the same number of Sparks.');
    lanes.forEach((lane, i) => {
      lane.speed = parseFloat(speeds[i].replace('~', ''));
      lane.label.textContent = speeds[i] + ' tok/s';
    });
    get('#play-state').textContent = start ? 'Playing the selected comparison.' : 'Playback complete.';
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
  }, {threshold: 0.15}).observe(get('.race'));
  reset(running);
}

function recipes(data, tier, pick, topo) {
  const r = data.install;
  const m = data.models[pick.model];
  const count = tier.count, group = pick.group;
  const nodes = r.addresses.slice(0, count);
  const leaders = count === 1 ? ['127.0.0.1'] : nodes.filter((_, i) => i % group === 0);
  const network = data.topologies[topo];
  const values = {
    ...m, group, topo, countLabel: countLabel(count), ips: nodes.join(' '),
    first: leaders[0], leaders: leaders.join(' and '),
    layout: group === count ? 'a single instance on ' + countLabel(group) : 'two independent groups of ' + countLabel(group),
    network: count === 1 ? 'Bind to loopback.' : network.label + '. ' + network[group === 2 ? 'pair' : 'group']
  };
  const fill = line => line.replace(/(?<!\$)\{(\w+)\}/g, (_, key) => values[key]);
  values.prerequisites = fill(r.prerequisites);
  values.fleet = count > group ? fill(r.fleet) : '';
  const launch = group === 1 ? r.local : group === 2 ? r.peer : r.cluster;
  values.commands = [...r.build, ...(group > 1 ? r.mapping : []), ...launch, ')'].map(fill).join('\n');
  values.verify = r.verify.map(fill).join('\n');
  return {
    note: [values.prerequisites, values.network].join(' '),
    prompt: r.agent.map(fill).filter(Boolean).join('\n\n'),
    cli: [values.prerequisites, values.network, values.fleet].filter(Boolean).map(t => '# ' + t).join('\n') +
      '\n\n' + values.commands + '\n\n' + values.verify
  };
}

function modelCard(data, tier, pick, topo, i) {
  const model = data.models[pick.model];
  const rank = `<div class="rank">${pick.rank}</div>`;
  if (pick.status) return `<article class="model planned">${rank}<h3>${model.name}</h3><p>${pick.status}</p></article>`;
  const b = data.benchmarks[pick.result];
  const recipe = recipes(data, tier, pick, topo);
  const replica = tier.count > pick.group;
  const id = 'install-' + i;
  const title = replica ? `Per replica · ${countLabel(pick.group)}` : 'Verified speeds';
  const metrics = {[b.workload || 'Single stream']: b.decode + (pick.suffix || '') + ' tok/s', ...b.metrics};
  const baseline = b.gain ? `${b.gain} the ${b.baseline} tok/s baseline. ` : '';
  const tabs = ['Agent install prompt', 'Manual CLI recipe'];
  const tab = (label, n) => `<button role="tab" id="${id}-tab-${n}" aria-controls="${id}-panel-${n}" aria-selected="${n === 0}" tabindex="${n ? -1 : 0}">${label}</button>`;
  const panel = (value, n) => `<pre id="${id}-panel-${n}" tabindex="0" role="tabpanel" aria-labelledby="${id}-tab-${n}" ${n ? 'hidden' : ''}><code>${escapeHTML(value)}</code></pre>`;
  return `<article class="model">
    <div class="model-head">${rank}<h3>${model.name}</h3><span>${model.engine}</span></div>
    <div class="summary"><div><h4>Best for</h4><p>${pick.best}</p></div><div><h4>Tradeoffs</h4><p>${pick.tradeoff}</p></div></div>
    <div class="verified"><h4>${title}</h4>${b.exact ? `<span>${icon('check')}EXACT_MATCH_AR = true</span>` : ''}</div>
    <dl>${Object.entries(metrics).map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>
    <p class="caption">${baseline}${b.note}</p>
    <details ${i ? '' : 'open'}>
      <summary>Install recipe</summary>
      <p class="caption">Paste the prompt into Claude Code, Codex or OpenCode, or use the Bash recipe.</p>
      <p class="caption">${recipe.note}</p>
      <div class="recipe">
        <div class="tabs"><div role="tablist" aria-label="Installation method for ${model.name}">${tabs.map(tab).join('')}</div>
          <button class="copy">${icon('copy')}Copy</button></div>
        ${panel(recipe.prompt, 0)}${panel(recipe.cli, 1)}
      </div>
      <span role="status" class="notice"></span>
    </details>
  </article>`;
}

function activateTab(active) {
  for (const tab of active.parentElement.children) {
    tab.setAttribute('aria-selected', tab === active);
    tab.tabIndex = tab === active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = tab !== active;
  }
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

function configure(data) {
  const models = get('#models');
  const tiers = get('#tiers');
  const network = get('#topologies');
  const hashTier = () => data.tiers.find(t => location.hash === '#sparks=' + t.count);
  let tier = hashTier() || data.tiers[0], topo = 'switch';

  tiers.innerHTML = data.tiers.map(t => `<label><input type="radio" name="sparks" value="${t.count}">
    ${icon('spark')}<strong>${countLabel(t.count)}</strong><span>${t.memory}</span></label>`).join('');
  network.innerHTML = Object.entries(data.topologies).map(([key, t]) => `<label>
    <input type="radio" name="topology" value="${key}">${icon('link')}${t.label}</label>`).join('');

  function render() {
    get(`input[name="sparks"][value="${tier.count}"]`).checked = true;
    get(`input[name="topology"][value="${topo}"]`).checked = true;
    get('#network').hidden = tier.count === 1;
    get('#hardware').textContent = data.topologies[topo][tier.count === 2 ? 'pair' : 'group'];
    models.innerHTML = tier.picks.map((pick, i) => modelCard(data, tier, pick, topo, i)).join('');
    get('#selection').textContent = countLabel(tier.count) + ' selected. ' + data.models[tier.picks[0].model].name +
      ' recommended. Recipes updated' + (tier.count > 1 ? ' for ' + data.topologies[topo].label : '') + '.';
  }
  tiers.onchange = e => {
    tier = data.tiers.find(t => t.count === Number(e.target.value));
    history.replaceState(null, '', '#sparks=' + tier.count);
    render();
  };
  network.onchange = e => {
    topo = e.target.value;
    render();
  };
  function restore() {
    if (hashTier()) {
      tier = hashTier();
      render();
      get('#config-title').focus({preventScroll: true});
      get('#configurator').scrollIntoView();
    }
  }
  window.addEventListener('hashchange', restore);
  get('#runs').onclick = event => {
    const link = event.target.closest('a');
    if (link && link.hash === location.hash) restore();
  };
  models.onclick = e => {
    const tab = e.target.closest('[role="tab"]');
    const button = e.target.closest('.copy');
    if (tab) activateTab(tab);
    if (button) copy(button);
  };
  models.onkeydown = e => {
    if (!e.target.matches('[role="tab"]')) return;
    const tabs = [...e.target.parentElement.children];
    const next = (tabs.indexOf(e.target) + 1) % tabs.length;
    const index = {ArrowRight: next, ArrowLeft: next, Home: 0, End: tabs.length - 1}[e.key];
    if (index !== undefined) {
      e.preventDefault();
      activateTab(tabs[index]);
    }
  };
  render();
  if (hashTier()) get('#configurator').scrollIntoView();
  else if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

fetch('data/catalog.json').then(response => {
  if (!response.ok) throw new Error('Catalog HTTP ' + response.status);
  return response.json();
}).then(data => {
  stats(data);
  playback(data);
  configure(data);
}).catch(error => {
  console.error(error);
  get('#error').hidden = false;
  all('.interactive').forEach(section => section.hidden = true);
});
