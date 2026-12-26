import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ACTIVITIES, loadConfig } from '../lib/config.mjs';
import { canonicalModel } from '../lib/providers.mjs';
import { matchesTask, probeCases, run, TASKS, usageUsd } from '../scripts/probe-provider-routes.mjs';

const result = (name) =>
  JSON.parse(readFileSync(new URL(`../experiments/mod-router/results/${name}.json`, import.meta.url), 'utf8'));

// The captured calls used the previous MiniMax model, prices and `max` routes. Keep the original evidence intact.
function recordedConfig(provider) {
  if (provider !== 'minimax') return loadConfig({ provider });
  return loadConfig({
    provider,
    userFile: {
      models: { flash: { id: 'MiniMax-M3.1-Flash[1m]', input: 0.15, output: 0.6, cacheRead: 0.015 } },
      routes: { high: { model: 'flash', effort: 'max' } },
      activities: Object.fromEntries(
        ['code', 'debug', 'plan', 'review'].map((a) => [a, { medium: { model: 'flash', effort: 'max' } }]),
      ),
    },
  });
}

test('live microcheck artifacts retain exact answers, costs and all recorded mode cells', () => {
  for (const provider of ['minimax', 'mimo', 'kimi']) {
    const config = recordedConfig(provider);
    const report = result(`provider-routes-${provider}`);
    assert.equal(report.provider, provider);
    assert.equal(report.stopped, undefined);
    assert.equal(report.rows.length, probeCases(config).length);
    for (const row of report.rows) {
      const expected = probeCases(config).find(
        (c) => c.activity === row.activity && c.model === row.model && c.effort === row.effort,
      );
      // MiniMax's recorded cells also carry the old quality step into max.
      if (provider !== 'minimax') assert.deepEqual(row.cells, expected.cells);
      assert.equal(row.status, 200);
      assert.equal(row.requested, canonicalModel(config.models[row.model].id));
      assert.equal(row.served, row.requested);
      assert.equal(row.passed, matchesTask(row.text, TASKS.find((t) => t.activity === row.activity).expected));
      assert.equal(row.estimatedUsd, usageUsd(config.models[row.model], row.usage));
    }
    assert.ok(report.accountedUsd <= report.budgetUsd);
  }
});

test('native live artifacts prove recorded models and effort through successful Read continuations', () => {
  for (const provider of ['minimax', 'mimo', 'kimi']) {
    const config = recordedConfig(provider);
    const report = result(`provider-native-${provider}`);
    assert.equal(report.passed, true);
    assert.equal(report.exitCode, 0);
    assert.equal(report.turns.length, 4);
    for (const index of [1, 3]) {
      assert.ok(report.turns[index].reads > 0);
      assert.equal(report.turns[index].text.trim(), 'NATIVE_PROVIDER_TOOL_OK');
    }
    for (const row of report.requests) {
      const route = row.turn === 1 ? config.routes.high : config.routes.micro;
      assert.equal(row.model, canonicalModel(config.models[route.model].id));
      assert.equal(row.served, row.model);
      assert.equal(row.status, 200);
      if (route.effort !== null) assert.equal(row.effort, route.effort);
    }
    assert.ok(report.requests.some((r) => r.afterTool));
    assert.ok(report.accountedUsd <= report.budgetUsd);
  }
});

test('the experiment spend record includes superseded calls within the authorized aggregate', () => {
  const spend = result('provider-experiment-spend');
  const retained = spend.artifacts.reduce((total, file) => {
    const report = result(file.replace(/\.json$/, ''));
    return total + (report.accountedUsd ?? report.estimatedUsd);
  }, 0);
  const superseded = Object.values(spend.supersededNativePass).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(retained + superseded - spend.totalEstimatedUsd) < 1e-12);
  assert.ok(spend.totalEstimatedUsd < spend.authorizedUsd);
});

test('a paid probe refuses invalid provider or budget before accessing credentials', async () => {
  for (const [provider, budget] of [
    ['unknown', 1],
    ['kimi', 0],
    ['mimo', NaN],
    ['minimax', 6],
  ])
    await assert.rejects(run(provider, budget), /Expected/);
});

test('provider microchecks cover every activity and reject malformed or wrong JSON', () => {
  assert.deepEqual(TASKS.map((t) => t.activity).sort(), [...ACTIVITIES].sort());
  for (const { expected } of TASKS) {
    const text = JSON.stringify(expected);
    assert.ok(matchesTask(text, expected));
    assert.ok(matchesTask(`\`\`\`json\n${text}\n\`\`\``, expected));
    assert.equal(matchesTask('{}', expected), false);
    assert.equal(matchesTask('not JSON', expected), false);
  }
});

test('probe pricing keeps unknown usage unknown and includes cache writes and reads', () => {
  const spec = { input: 1, output: 4, cacheRead: 0.1 };
  assert.equal(
    usageUsd(spec, {
      input_tokens: 100,
      output_tokens: 10,
      cache_creation_input_tokens: 20,
      cache_read_input_tokens: 1000,
    }),
    0.00026,
  );
  assert.equal(usageUsd(spec, { input_tokens: 100, output_tokens: 10 }), 0.00014);
  for (const usage of [null, {}, { input_tokens: 2 }, { input_tokens: -1, output_tokens: 1 }])
    assert.equal(usageUsd(spec, usage), null);
});
