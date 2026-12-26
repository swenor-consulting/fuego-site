'use strict';

function recommend(data, tier, topo, rows, size = '8192', team = false, solve = false) {
  const panel = document.getElementById('recommendation');
  const group = team && rows[0]?.run.teamV2?.[size];
  panel.hidden = !rows.length || (team && !group);
  if (panel.hidden) return panel.replaceChildren();

  const {model, pick, run, effort, setup, hardware, bestValue} = rows[0];
  const recipe = recipes(data, tier, pick, topo, run, effort);
  const {solveTime, token8k} = run;
  const speed = solve ? solveTime.score : team ? group.score : run.soloScore;
  const view = solve ? 'Solve Speed' : (team ? 'Team Speed' : 'Token Speed') + ' · ' + contextLabel(+size) + ' input';
  const timing = solve ? `
    <span>Median solve time <b>${replyLabel(solveTime.median_ms)}</b></span>
    <span>90th percentile <b>${replyLabel(solveTime.p90_ms)}</b></span>` : team ? `
    <span>Responsive users <b>${group.users}</b></span>
    <span>Responsive total <b>${group.goodput.toFixed(2)} tok/s</b></span>` : `
    <span>First text in <b>${waitLabel(run.firstTokenMs)}</b></span>
    <span>${run.completionTokens.toLocaleString('en-US')}-token reply in <b>${replyLabel(run.actualMs)}</b></span>`;
  const baseline = solveTime && token8k ? `8K · ${token8k.effectiveTps.toFixed(2)} tok/s · ${replyLabel(token8k.actualMs)} per reply` : '';
  const context = [!solve && solveTime && `FIRE · Median ${replyLabel(solveTime.median_ms)} · p90 ${replyLabel(solveTime.p90_ms)}`, baseline].filter(Boolean);
  // Start the preview at the build instructions. Copy the entire recipe, including prerequisites.
  const preview = recipe.cli.replace(/^(?:#[^\n]*\n|\n)+/, '');
  const score = (key, label, value) => `
    <button type="button" data-recommend-proof="${key}" aria-haspopup="dialog" aria-controls="speed-dialog">
      <span>${label} ${icon('out')}</span><strong>${value.toFixed(1)} <small>/ 100</small></strong>
      <span class="sr">View test details</span>
    </button>`;
  const multi = tier.count > 1;
  const paths = pick.launch === 'peer' ? 'model paths, IPs, RoCE devices and GID indices' :
    multi ? 'model paths and IPs' : 'model paths';
  const instruction = multi ? ' Run on each Spark, rank 0 first.' : '';
  panel.setAttribute('aria-labelledby', 'recommend-title');
  panel.innerHTML = `
    <div class="recommend-overview">
      <div class="recommend-intro">
        <div class="kicker"><img src="assets/flame.svg" width="15" height="18" alt="">Settings for ${escapeHTML(hardware || countLabel(tier.count))}</div>
        <h2 id="recommend-title">${escapeHTML(model.title)}${pick.model === 'muse' ? ' 30B' : ''}</h2>
        <p>${escapeHTML(pick.best)}</p>
      </div>
      <div class="recommend-results">
        <div class="recommend-scores">
          ${score('quality', 'FIRE Score', run.qualityV1.score)}
          ${score('speed', 'Speed Score', speed)}
        </div>
        ${firePillars(run)}
        <p>${view} · Thinking ${escapeHTML(effortLabels[effort])}${bestValue ? ' · Fuego’s pick' : ''}</p>
      </div>
    </div>
    <div class="recommend-run">
      <div class="recommend-timing">${timing}
        ${context.length ? `<span class="recommend-baseline">${context.join(' · ')}</span>` : ''}
      </div>
      <div class="recommend-actions">
        <button type="button" data-recommend-setup>Full setup ${icon('arrow')}</button>
        <button type="button" class="primary" data-recommend-copy>${icon('copy')} Copy commands</button>
      </div>
    </div>
    <pre tabindex="0" aria-label="Bash commands for ${countLabel(tier.count)}"><code>${escapeHTML(preview)}</code></pre>
    <p class="recommend-note">Thinking applies per request. <button type="button" data-copy-request>Copy test request</button></p>
    <p class="recommend-note">Requires Fuego access and model files. Set your ${paths}.${instruction}</p>
    <p class="recommend-status" role="status"></p>`;

  const request = panel.querySelector('[data-copy-request]');
  const button = panel.querySelector('[data-recommend-copy]');
  const code = panel.querySelector('pre');
  const status = panel.querySelector('[role="status"]');
  function copyAction(control, value, name) {
    const label = control.innerHTML;
    let reset;
    control.onclick = async () => {
      clearTimeout(reset);
      try {
        await navigator.clipboard.writeText(value);
        control.innerHTML = icon('check') + ' Copied';
        status.classList.add('sr');
        status.textContent = name + ' copied for ' + setup + '.';
        reset = setTimeout(() => {
          control.innerHTML = label;
          status.textContent = '';
        }, 2500);
      } catch {
        control.innerHTML = label;
        code.querySelector('code').textContent = value;
        code.focus();
        const range = document.createRange();
        range.selectNodeContents(code);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        status.classList.remove('sr');
        status.textContent = name + ' selected. Use your device’s Copy action.';
      }
    };
  }
  copyAction(request, recipe.verify, 'Test request');
  copyAction(button, recipe.cli, 'Commands');
}
