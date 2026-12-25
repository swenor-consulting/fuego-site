'use strict';

function recommend(data, tier, topo, rows, size = '8192', team = false) {
  const panel = document.getElementById('recommendation');
  const group = team && rows[0]?.run.teamV2?.[size];
  panel.hidden = !rows.length || (team && !group);
  if (panel.hidden) return panel.replaceChildren();

  const {model, pick, run, effort, setup, hardware} = rows[0];
  const recipe = recipes(data, tier, pick, topo, run, effort);
  const speed = team ? run.speedScore ?? group.score : run.soloScore;
  const timing = team ? `
    <span>Responsive users <b>${group.users}</b></span>
    <span>Responsive total <b>${group.goodput.toFixed(2)} tok/s</b></span>` : `
    <span>First text in <b>${waitLabel(run.firstTokenMs)}</b></span>
    <span>${run.completionTokens.toLocaleString('en-US')}-token reply in <b>${replyLabel(run.actualMs)}</b></span>`;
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
        <div class="kicker"><img src="assets/flame.svg" width="15" height="18" alt="">${pick.model === 'muse' && run.isDefault ? 'Our pick' : 'Settings'} for ${escapeHTML(hardware || countLabel(tier.count))}</div>
        <h2 id="recommend-title">${escapeHTML(model.title)}${pick.model === 'muse' ? ' 30B' : ''}</h2>
        <p>${escapeHTML(pick.best)}</p>
      </div>
      <div class="recommend-results">
        <div class="recommend-scores">
          ${score('quality', 'Quality Score', run.qualityV1.score)}
          ${score('speed', 'Speed Score', speed)}
        </div>
        <p>${team ? 'Team' : 'Solo'} · ${contextLabel(+size)} input · Thinking ${escapeHTML(effortLabels[effort])}</p>
      </div>
    </div>
    <div class="recommend-run">
      <div class="recommend-timing">${timing}</div>
      <div class="recommend-actions">
        <button type="button" data-recommend-setup>Full setup ${icon('arrow')}</button>
        <button type="button" class="primary" data-recommend-copy>${icon('copy')} Copy commands</button>
      </div>
    </div>
    <pre tabindex="0" aria-label="Bash commands for ${countLabel(tier.count)}"><code>${escapeHTML(preview)}</code></pre>
    <p class="recommend-note">Requires Fuego access and model files. Set your ${paths}.${instruction}</p>
    <p class="recommend-status" role="status"></p>`;

  const button = panel.querySelector('[data-recommend-copy]');
  const code = panel.querySelector('pre');
  const status = panel.querySelector('[role="status"]');
  const label = button.innerHTML;
  let reset;
  button.onclick = async () => {
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(recipe.cli);
      button.innerHTML = icon('check') + ' Copied';
      status.classList.add('sr');
      status.textContent = 'Commands copied for ' + setup + '.';
      reset = setTimeout(() => {
        button.innerHTML = label;
        status.textContent = '';
      }, 2500);
    } catch {
      button.innerHTML = label;
      code.querySelector('code').textContent = recipe.cli;
      code.focus();
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.classList.remove('sr');
      status.textContent = 'Commands selected. Use your device’s Copy action.';
    }
  };
}
