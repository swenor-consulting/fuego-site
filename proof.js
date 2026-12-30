'use strict';

// The timing-only revision uses the same reply limits and grading as its predecessor.
const fireVersion = run => run.qualityV1?.version === '1.2' ? '1.1' : run.qualityV1?.version ?? '1';
const fireDifference = 'These tests used different grading rules. Reply limits may also differ.';

// Use the same order in every view, independent of the order in the run file.
const fireSkills = [
  ['MMLU-Pro', 'Knowledge'], ['GPQA', 'Reasoning'],
  ['LiveCodeBench', 'Coding'], ['IFEval', 'Instructions']
];

function fireCount(run, suite) {
  const [passed, total] = run.testSummary.suites[suite];
  return `<span class="fire-count">${passed}/${total}</span>
    <progress aria-hidden="true" value="${passed}" max="${total}"></progress>`;
}

function firePillars(run) {
  if (!run.qualityV1) return '';
  return `<span class="fire-pillars">${fireSkills.map(([suite, label]) =>
    `<span class="fire-pillar"><span>${label}</span> ${fireCount(run,suite)}</span>`).join('')}</span>`;
}

// Compare only measurements at the selected input size, keeping each setup's own effort.
function showProof(row, size, team, focus = 'speed', selectedLocal = null, solve = false) {
  const {run, model, setup, cloud} = row;
  const {solveTime, token8k} = run;
  const tokenSize = contextLabel(+size);
  const tokenLabel = 'Token Speed';
  const capacity = row.capacity ?? run.contextLimit;
  const group = run.teamV2?.[size];
  const dialog = document.querySelector('#speed-dialog');
  const number = n => n.toLocaleString('en-US');
  const rate = n => Number(n).toFixed(2) + ' tok/s';
  const usd = n => '$' + n.toFixed(2);
  const estimate = run.apiPricing?.perThousand?.[size] ?? run.replyCost;
  const link = (url, label) => `<a href="${escapeHTML(url).replaceAll('"', '&quot;')}">${escapeHTML(label)}</a>`;
  const facts = items => `<dl class="proof-facts">${items.filter(Boolean).map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
  const score = (name, value) => `<div><span>${name}</span><strong>${value == null ? 'Not measurable' : value.toFixed(1)}</strong>${value == null ? '' : ' / 100'}</div>`;
  const table = (caption, headings, rows) => `<table>
    <caption>${caption}</caption>
    <thead><tr>${headings.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([label, ...values]) => `<tr><th scope="row">${label}</th>${values.map(value => `<td>${value}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>`;

  function compareLocal() {
    if (!cloud || team || !selectedLocal || selectedLocal.cloud || selectedLocal.missing) return '';
    const local = selectedLocal.run;
    const fresh = local.inputSizes ? local.inputSizes[size]?.fresh : local;
    if (!fresh || ![fresh.soloScore, fresh.effectiveTps, local.qualityV1?.score].every(Number.isFinite) ||
        (fresh.promptTokens != null && Math.abs(fresh.promptTokens - Number(size)) > 32)) return '';
    const heading = item => `<b>${escapeHTML(item.model.title)}</b><small>${escapeHTML(item.setup)}</small>`;
    const timed = solveTime && local.solveTime;
    const rows = [
      ['FIRE Score', run.qualityV1.score.toFixed(1), local.qualityV1.score.toFixed(1)],
      ...fireSkills.map(([suite, label]) => [label, fireCount(run,suite), fireCount(local,suite)]),
      ...(timed ? [
        ['Solve Speed', solveTime.score.toFixed(1), local.solveTime.score.toFixed(1)],
        ['Median', replyLabel(solveTime.median_ms), replyLabel(local.solveTime.median_ms)],
        ['90th percentile', replyLabel(solveTime.p90_ms), replyLabel(local.solveTime.p90_ms)]
      ] : []),
      [tokenLabel, run.soloScore.toFixed(1), fresh.soloScore.toFixed(1)],
      [timed ? tokenSize + ' tok/s' : 'Overall tok/s', run.effectiveTps.toFixed(2), fresh.effectiveTps.toFixed(2)]
    ];
    if (timed) rows.push([tokenSize + ' reply', replyLabel(run.actualMs), replyLabel(fresh.actualMs)]);
    if (Number.isFinite(estimate)) rows.push(['Est. API fees', usd(estimate), '$0.00']);
    return `<div class="proof-compare">
      ${table('Compared with your Spark setup', [timed ? 'Measure' : tokenSize + ' input', heading(row), heading(selectedLocal)], rows)}
      ${fireVersion(run) !== fireVersion(local) ? `<p><b>${fireDifference}</b> Small score differences may reflect how answers were tested.</p>` : ''}
      ${Number.isFinite(estimate) ? '<p>Fees cover 1,000 uncached replies of 256 visible tokens each. Extra thinking tokens, hardware and electricity are separate.</p>' : ''}
    </div>`;
  }

  function qualityProof() {
    const {suites} = run.testSummary;
    const usage = run.reasoningUsage;
    const unexpected = !cloud && row.effort === 'none' && usage?.nonzero > 0;
    const correct = fireSkills.reduce((sum, [name]) => sum + suites[name][0], 0);
    const ids = {'MMLU-Pro':'mmlu_pro', GPQA:'gpqa', IFEval:'ifeval', LiveCodeBench:'livecodebench'};
    const cutoffs = run.truncatedCount;
    const limit = row.effort === 'none' ? '4,096 tokens per answer' : '16,384 tokens per answer, including thinking';
    const limits = cloud ? 'The cloud client used its own reply limits.' :
      fireVersion(run) === '1' ? 'The limit was 512 tokens per answer or 768 for coding.' : `The limit was ${limit}.`;
    return `<section class="proof-quality"><h4>FIRE Score</h4>
      <p><b>${correct} of 240 correct.</b> Each skill counts for 25% of the score. One question changes the score by about 0.4 points.</p>
      <p>${limits}${cutoffs ? ` <b>Answers cut off at the limit · ${Object.values(cutoffs).reduce((a,b) => a+b,0)} of 240</b>` : ''}</p>
      ${fireSkills.map(([name, skill]) => {
        const [passed, total] = suites[name];
        return `<div class="proof-skill"><span>${escapeHTML(skill)} <small>${escapeHTML(name === 'GPQA' ? 'GPQA Diamond' : name)}${cutoffs ? ` · ${cutoffs[ids[name]]} cut off` : ''}</small></span>
          <b>${passed} / ${total}</b><progress aria-label="${escapeHTML(name)}" value="${passed}" max="${total}"></progress></div>`;
      }).join('')}
      ${unexpected ? `<p><b>Thinking was set to Off.</b> Muse generated ${number(usage.total_tokens)} thinking tokens in ${usage.nonzero} of ${usage.requests} answers. They were kept out of the visible answers. Solve time includes them.</p>` :
        usage ? `<p>${number(usage.total_tokens)} thinking tokens across the test. ${usage.nonzero} of ${usage.requests} answers used thinking tokens.</p>` : ''}
    </section>`;
  }

  function solveProof() {
    if (!solveTime) return '';
    const {mean_ms, median_ms, p90_ms, total_ms, by_suite_mean_ms, clock} = solveTime;
    const boundary = {
      claude_launch_to_exit:'The timer includes app startup and shutdown.',
      codex_turn_to_exit:'The timer starts when we submit the prompt and includes app shutdown. It excludes startup.',
      http_submit_to_body:'The timer runs from submitting the request to receiving the full response.'
    }[clock] ?? '';
    const suites = {mmlu_pro:'MMLU-Pro', gpqa:'GPQA Diamond', livecodebench:'LiveCodeBench', ifeval:'IFEval'};
    return `<section class="proof-solve"><h4>Solve Speed</h4>
      <p>Half of the 240 FIRE answers finished within <b>${replyLabel(median_ms)}</b> and 90% within <b>${replyLabel(p90_ms)}</b>. We include wrong answers and cutoffs. ${boundary}</p>
      ${solve && token8k ? `<p>Separate 8K token test · <b>${rate(token8k.effectiveTps)}</b> overall · <b>${replyLabel(token8k.actualMs)}</b> per reply</p>` : ''}
      ${facts([
        ['Median', replyLabel(median_ms)],
        ['90th percentile', replyLabel(p90_ms)],
        ['Mean', replyLabel(mean_ms)],
        ['Total of 240 replies', replyLabel(total_ms)]
      ])}
      ${table('Average solve time by test', ['Test', 'Problems', 'Time per problem'],
        Object.entries(suites).map(([id, name]) => [name, 60, replyLabel(by_suite_mean_ms[id])]))}
      <p>The median captures a typical wait. The 90th percentile catches recurring delays without letting a few extreme waits dominate. We average the two times before rounding, giving <b>${replyLabel((median_ms + p90_ms) / 2)}</b> for scoring.</p>
      <p class="proof-formula">Solve Speed = 1,000 / (10 + (median + p90) / 2) = ${solveTime.score.toFixed(1)}</p>
    </section>`;
  }

  function soloProof() {
    const streamed = run.delivery !== 'buffered';
    const variable = run.trials?.some(t => t.completionTokens !== 256 && t.status !== 'cut' && t.status !== 'short');
    const responsive = group?.users === 1 ? '1 person' : group?.users + ' people';
    const hasIssues = Boolean(run.cuts || run.shorts || run.measurable === false);
    const unmeasurable = run.measurable === false || run.effectiveTps == null;
    const statusText = s => s === 'cut' ? 'Cut — token limit' : s === 'short' ? 'Short answer — fewer than 80 visible tokens' : 'Complete';
    const issueSummary = hasIssues ? ` (${run.cuts || 0} ${run.cuts === 1 ? 'cut' : 'cuts'}, ${run.shorts || 0} ${run.shorts === 1 ? 'short' : 'shorts'})` : '';
    const hasSeeds = run.trials?.some(t => t.seed != null);
    const hasStatus = run.trials?.some(t => t.status === 'cut' || t.status === 'short');
    const tokenHeadings = [...(hasSeeds ? ['Seed'] : ['Reply']), ...(hasStatus ? ['Status'] : []), 'Input', 'Visible', 'Thinking'];
    const timeHeadings = [...(hasSeeds ? ['Seed'] : ['Reply']), ...(hasStatus ? ['Status'] : []), ...(streamed ? ['First text', 'Writing', 'Finish'] : ['Finish'])];
    const stage3aBlock = run.stage3a ? `<div class="proof-stage3a">
      <p><b>Five-workload mean: Not measurable</b> (${run.stage3a.cuts} ${run.stage3a.cuts === 1 ? 'cut' : 'cuts'}, ${run.stage3a.shorts} ${run.stage3a.shorts === 1 ? 'short' : 'shorts'}).</p>
      ${table('Stage 3a workloads', ['Workload', 'Status', 'Writing'],
        Object.values(run.stage3a.workloads).map(w => [
          escapeHTML(w.label),
          statusText(w.status),
          w.decode == null ? 'Not reached' : rate(w.decode)
        ]))}
    </div>` : '';
    return `<section class="proof-solo"><h4>${tokenLabel} · ${tokenSize} · ${streamed ? 'Streamed' : 'Buffered'}</h4>
      ${unmeasurable
        ? `<p><b>Not measurable — fewer than two trials completed.</b>${issueSummary}</p>`
        : `<p><b>${rate(run.effectiveTps)} overall.</b> We divide visible tokens by the full time from sending the prompt to receiving the last token, including any thinking. ${hasIssues ? 'With one cut or short answer, the worse of the two complete trials counts' + issueSummary + '.' : 'We show the median of three trials for each measurement.'}</p>`}
      ${facts([
        !unmeasurable && ['Time to finish', replyLabel(run.actualMs)],
        !unmeasurable && ['Visible reply', number(run.completionTokens) + ' tokens'],
        !unmeasurable && streamed && ['First visible text', waitLabel(run.firstTokenMs)],
        !unmeasurable && streamed && ['Writing speed', run.decode == null ? 'Not reached' : rate(run.decode)],
        ['Input tokens', number(run.promptTokens)],
        !unmeasurable && Number.isFinite(run.reasoningTokens) && ['Thinking tokens', number(run.reasoningTokens)],
        hasIssues && ['Cuts / short answers', `${run.cuts || 0} cuts · ${run.shorts || 0} shorts`],
        capacity && ['Context limit', number(capacity) + ' tokens']
      ])}
      ${!streamed ? '<p>The reply arrived all at once. Only the full time was measurable.</p>' :
        !unmeasurable && variable && run.replyMs != null ? `<p><b>Estimated time for 256 tokens · ${replyLabel(run.replyMs)}</b><br>For each trial we add the wait for the first token to the time to write 255 more. We show the median estimate. The score uses actual reply lengths.</p>` : ''}
      ${run.trials ? table('Token counts by reply', tokenHeadings,
        run.trials.map((t, i) => [
          hasSeeds ? t.seed : i + 1,
          ...(hasStatus ? [statusText(t.status)] : []),
          number(t.promptTokens), number(t.completionTokens),
          Number.isFinite(t.reasoningTokens) ? number(t.reasoningTokens) : '—'
        ])) : ''}
      ${run.trials ? table('Measured times', timeHeadings,
        run.trials.map((t, i) => [
          hasSeeds ? t.seed : i + 1,
          ...(hasStatus ? [statusText(t.status)] : []),
          ...(streamed ? [waitLabel(t.firstTokenMs), t.decode == null ? 'Not reached' : rate(t.decode), replyLabel(t.actualMs)] :
            [replyLabel(t.actualMs)])
        ])) : ''}
      ${stage3aBlock}
      ${team || unmeasurable ? '' : `<p>${tokenLabel} = 100 × overall rate / (overall rate + 50). A rate of 50 tokens per second earns 50 points.</p>`}
      ${!team && group ? `<p>${group.users ? `<b>Largest responsive group tested · ${responsive}.</b> Total output was ${rate(group.goodput)}.` :
        '<b>No group met both Team targets.</b>'} Each reply had to start within ${waitLabel(group.waitBudgetMs)} and write at least 10 tokens per second.</p>` : ''}
    </section>`;
  }

  function teamProof() {
    const {points, slots, rejected, stop} = run.shared[size];
    const {users, goodput, waitBudgetMs} = group;
    const best = points.find(p => p.users === users);
    const mark = p => p === best ? `<strong>${p.users}</strong>` : p.users;
    return `<section class="proof-team"><h4>Team Speed Score</h4>
      <p>${best ? `<b>${users} ${users === 1 ? 'person' : 'people'} at ${rate(goodput)} total.</b> This was the largest responsive group we tested.` :
        '<b>No group met both targets.</b>'} Every reply across three rounds had to start within ${waitLabel(waitBudgetMs)} and write at least 10 tokens per second.</p>
      ${best ? facts([
        ['Per person', rate(goodput / users)],
        ['Average wait', waitLabel(best.meanFirstMs)],
        ['Slowest start', waitLabel(best.slowestFirstMs)],
        ['Slowest finish', replyLabel(best.slowestMs)]
      ]) : ''}
      <p>This setup has ${slots} slots. The score excludes larger groups because they cannot all run at once.${stop === 'safety_limit' ? ' Testing stopped at the safety limit. The score describes the groups tested, without claiming a maximum.' : ''}</p>
      ${table('Output · tokens per second', ['People', 'On target', 'Total', 'Per person'],
        points.map(p => [mark(p), `${p.responsive}/${p.requests}`, p.total.toFixed(2), (p.total / p.users).toFixed(2)]))}
      <p>On target counts replies that met both targets. Total is the middle rate across three rounds. Per person divides that total by the group size.</p>
      ${table('Wait for first text and writing speed', ['People', 'Mean wait', 'Slowest', 'Mean rate'],
        points.map(p => [mark(p), waitLabel(p.meanFirstMs), waitLabel(p.slowestFirstMs), rate(p.meanDecode)]))}
      ${table('Time to finish', ['People', 'Median', 'Slowest'],
        points.map(p => [mark(p), replyLabel(p.typicalMs), replyLabel(p.slowestMs)]))}
      ${rejected?.length ? `<p>The server declined groups of ${rejected.join(', ')}.</p>` : ''}
      <p>Team Speed awards up to 60 points for the total rate and 40 for the group size. We use the largest responsive group for both.</p>
      <p class="proof-formula">60 × rate / (rate + 100) + 40 × people / (people + 4)</p>
    </section>`;
  }

  function costProof() {
    if (!cloud) return `<section><h4>Local cost</h4><p><b>$0/token in API fees.</b> Hardware and electricity are separate.</p></section>`;
    const price = run.apiPricing;
    if (!price || !Number.isFinite(estimate)) return '';
    return `<section class="api-costs"><h4>Estimated API fees</h4>
      <p><b>${usd(estimate)} per 1,000 replies.</b> Each uses ${number(+size)} uncached input tokens and 256 visible output tokens. Extra thinking tokens are excluded.</p>
      <p>${usd(price.inputPerMillion)} per million input tokens and ${usd(price.outputPerMillion)} per million output tokens.
        ${link(price.source, 'Published rates')} checked ${escapeHTML(price.checkedAt)}.</p>
      ${Number.isFinite(price.fireUsd) ? `<p><b>$${price.fireUsd.toFixed(4)} for the FIRE test.</b> Across 240 questions we measured ${number(price.fireInput)} input, ${number(price.fireVisible)} visible output and ${number(run.reasoningUsage.total_tokens)} thinking tokens.</p>` : ''}
    </section>`;
  }

  function records() {
    const names = {eval: 'Quality', protocol: 'Protocol', speed: 'Speed', shared: 'Team'};
    const hashes = Object.entries(run.hashes || {}).map(([key, value]) => [names[key], value]);
    const sources = run.references.map(({url, label}) => link(url, label));
    if (!cloud) sources.unshift(link('benchmarks/v1.json', 'Spark trials'));
    sources.unshift(link('data/catalog.json', 'Public test results'));
    if (run.contextSource) sources.push(link(run.contextSource, 'Context limit'));
    const revisions = [['Model', run.modelId], ['Version', run.version !== run.modelId && run.version],
      ['Engine', run.qualityV1.engineRevision], ['Weights', run.qualityV1.weightsRevision]];
    const codes = items => items.filter(([, value]) => value).map(([name, value]) =>
      `<div class="proof-code">${name}<code>${escapeHTML(value)}</code></div>`).join('');
    return `<section><h4>Test records</h4>
      ${sources.length ? `<div class="proof-links">${sources.join('')}</div>` : ''}
      <p>Original run files and test scripts require access to the Fuego repository.</p>
      ${codes(revisions)}${hashes.length ? `<h5>File hashes · SHA-256</h5>${codes(hashes)}` : ''}
    </section>`;
  }

  const qualityAt = (run.qualityAt || run.measuredAt)?.slice(0, 10);
  const speedAt = (run.speedAt || run.measuredAt)?.slice(0, 10);
  const sharedAt = group && run.sharedAt?.slice(0, 10);
  const dates = sharedAt && sharedAt !== speedAt ? 'Quality ' + qualityAt + ' · Token test ' + speedAt + ' · Team ' + sharedAt :
    qualityAt === speedAt ? qualityAt && 'Tested ' + qualityAt : 'Quality ' + qualityAt + ' · Speed ' + speedAt;
  dialog.classList.add('proof-dialog');
  dialog.querySelector('.kicker').textContent = 'Test details';
  dialog.querySelector('#speed-close').setAttribute('aria-label', 'Close test details');
  dialog.querySelector('#speed-name').textContent = model.title;
  dialog.querySelector('#speed-context').textContent = [setup, solve ? '240 FIRE questions' : tokenSize + ' input', dates && dates + ' UTC'].filter(Boolean).join(' · ');
  const speed = solve ? solveProof() + soloProof() : (team ? teamProof() : '') + soloProof() + solveProof();
  const summary = solveTime && !solve ? `<p>240 FIRE questions · Median <b>${replyLabel(solveTime.median_ms)}</b> · 90th percentile <b>${replyLabel(solveTime.p90_ms)}</b>. ${token8k ? `8K token test · ${rate(token8k.effectiveTps)} · ${replyLabel(token8k.actualMs)} per reply.` : ''}</p>` : '';
  const pickMetric = row.bestValueUsesSolve ? 'Solve Speed' : 'Token Speed Score at 8K';
  const quality = qualityProof();
  const breakdown = compareLocal() || (focus === 'quality' ? '' : firePillars(run));
  dialog.querySelector('#speed-data').innerHTML = `<div class="proof-scores">
    ${score('FIRE Score', run.qualityV1.score)}${score(solve ? 'Solve Speed' : team ? 'Team Speed' : tokenLabel, solve ? solveTime.score : team ? group.score : run.soloScore)}
  </div>${breakdown}${summary}${row.bestValue ? `<p>Fuego’s pick gives equal weight to the FIRE Score and ${pickMetric}.</p>` : ''}${focus === 'quality' ? quality + speed : speed + quality}${costProof()}${records()}
    <button type="button" class="proof-close">Back to comparison</button>`;
  dialog.querySelector('.proof-close').onclick = () => dialog.close();
  dialog.showModal();
  dialog.scrollTop = 0;
}
