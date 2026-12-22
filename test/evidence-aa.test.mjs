import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { aaCapability, aaOverlay, capabilityFromIndex, parseAaName } from '../lib/evidence-aa.mjs';

const anchors = {
  intelligence: [
    [20, 1],
    [40, 2],
    [60, 3],
  ],
  engineering: [
    [30, 1],
    [50, 2],
    [70, 3],
  ],
};
const calibrationRows = [
  'Claude Haiku 5.5 (High)',
  'Claude Opus 5.5 (Medium, Default Fallback)',
  'Claude Opus 5.5 (Xhigh, Default Fallback)',
].map((name, index) => ({
  name,
  model_creator: { name: 'Anthropic' },
  evaluations: {
    artificial_analysis_intelligence_index: anchors.intelligence[index][0],
    artificial_analysis_engineering_index: anchors.engineering[index][0],
  },
}));

test('calibration uses the 5.6 anchor rows when AA lists both generations', () => {
  const row = (name, intelligence, engineering) => ({
    name,
    model_creator: { name: 'Anthropic' },
    evaluations: {
      artificial_analysis_intelligence_index: intelligence,
      artificial_analysis_engineering_index: engineering,
    },
  });
  const rows = [
    ...calibrationRows,
    row('Claude Opus 5.6 (Medium, Default Fallback)', 50, 60),
    row('Claude Opus 5.6 (Xhigh, Default Fallback)', 60, 70),
    row('Claude Opus 5.6 (High, Default Fallback)', 55, 65),
    row('Claude Sonnet 5.6 (High, Default Fallback)', 55, 65),
  ];
  const sonnet = aaOverlay(rows, { checked: '2026-12-22' }).entries['claude-sonnet-5-6'];
  // 55 is halfway between the 5.6 anchors for 2 (Opus medium, 50) and 3 (Opus xhigh, 60); the 5.5 anchors (40, 60) would give 3.
  assert.equal(sonnet.capability.high.default, 2.5);
});

test('a display name gives its base model and the effort it states', () => {
  const cases = [
    ['Claude Opus 5.6 (Max, Default Fallback)', 'claude-opus-5-6', 'max'],
    ['Claude Haiku 5.5 (High)', 'claude-haiku-5-5', 'high'],
    ['GLM-5.3 (Low)', 'glm-5-3', 'low'],
    ['DeepSeek V4.1 Flash 1017 (High)', 'deepseek-v4-1-flash-1017', 'high'],
    ['GLM-5.3-Flash', 'glm-5-3-flash', null],
    ['Kimi K3.1 Pro', 'kimi-k3-1-pro', null],
    ['MiMo-V2.6-Pro', 'mimo-v2-6-pro', null],
  ];
  for (const [name, base, effort] of cases) assert.deepEqual(parseAaName(name), { base, effort, assumption: null });
});

test('a non-reasoning row is not a capability row, and an empty name is not a model', () => {
  assert.equal(parseAaName('DeepSeek V4.1 Flash 1017 (Non-reasoning)'), null);
  assert.equal(parseAaName('Claude 3.5 Haiku (Non-reasoning)'), null);
  assert.equal(parseAaName(''), null);
  assert.equal(parseAaName(null), null);
});

test('an index becomes a half-step capability through the policy anchors', () => {
  const cases = [
    [20, 1],
    [40, 2],
    [60, 3],
    [64.6, 3],
    [10, 0.5],
    [30, 1.5],
    [0, 0],
  ];
  for (const [index, capability] of cases) assert.equal(capabilityFromIndex(anchors.intelligence, index), capability);
  assert.equal(capabilityFromIndex([[1, 1]], Number.NaN), null);
  assert.equal(capabilityFromIndex([[1, 1]], null), null);
});

test('each activity reads its index: engineering for code work, intelligence elsewhere', () => {
  const capability = aaCapability(
    {
      artificial_analysis_intelligence_index: 40,
      artificial_analysis_engineering_index: 30,
      artificial_analysis_strategy_and_ops_index: 90,
    },
    anchors,
  );
  assert.deepEqual(capability, {
    default: 2,
    code: 1,
    debug: 1,
    ops: 1,
    explore: 2,
    plan: 2,
    review: 2,
    docs: 2,
  });
  assert.equal(aaCapability({}, anchors), null);
  assert.equal(aaCapability({ artificial_analysis_intelligence_index: null }, anchors), null);
});

test('an unsuffixed row seeds both its effort and the default column', () => {
  const evaluations = {
    artificial_analysis_intelligence_index: 40,
    artificial_analysis_engineering_index: 30,
  };
  const { entries } = aaOverlay([...calibrationRows, { name: 'GLM-5.3-Flash', evaluations }], {
    checked: '2026-11-22',
  });
  const entry = entries['glm-5.3-flash'];
  assert.deepEqual(entry.capability.max, aaCapability(evaluations, anchors));
  assert.deepEqual(entry.capability.default, entry.capability.max);
  assert.equal(entry.confidence.max, 'low');
  assert.ok(entry.notes.some((note) => note.includes('no effort suffix')));
});

test('new GLM and MiniMax rows bind to their own versions and measured efforts', () => {
  const evaluations = { artificial_analysis_intelligence_index: 40 };
  const { entries } = aaOverlay(
    [...calibrationRows, { name: 'GLM-5.4 (High)', evaluations }, { name: 'MiniMax M4 (Max)', evaluations }],
    { checked: '2026-12-13' },
  );
  assert.equal(entries['glm-5.4'].capability.high.default, 2);
  assert.ok(entries['minimax-m4'].aliases.includes('MiniMax-M4'));
  assert.equal(entries['minimax-m4'].capability.max.default, 2);
  assert.equal(entries['glm-5.3'], undefined);
  assert.equal(entries['minimax-m3.1-flash'], undefined);
});

test('a row that names its effort seeds only that effort', () => {
  const evaluations = {
    artificial_analysis_intelligence_index: 40,
    artificial_analysis_engineering_index: 30,
  };
  const { entries } = aaOverlay([...calibrationRows, { name: 'GLM-5.3-Flash (High)', evaluations }], {
    checked: '2026-11-22',
  });
  assert.deepEqual(entries['glm-5.3-flash'].capability.high, aaCapability(evaluations, anchors));
  assert.equal(entries['glm-5.3-flash'].capability.default, undefined);
  assert.equal(entries['glm-5.3-flash'].confidence.high, 'medium');
});

test('Codex evidence uses exact OpenAI identities and explicitly measured efforts', () => {
  const evaluations = { artificial_analysis_intelligence_index: 40 };
  const openai = (name) => ({ name, evaluations, model_creator: { name: 'OpenAI' } });
  const { entries } = aaOverlay(
    [
      ...calibrationRows,
      openai('GPT-6 Luna (Low)'),
      openai('GPT-6 Luna (High)'),
      openai('GPT-6 Luna'),
      openai('GPT-6 Luna (Preview, Max)'),
      openai('GPT-6 Luna (Non-reasoning)'),
      openai('GPT-5.6 Luna (Max)'),
      { ...openai('GPT-6 Luna (Medium)'), model_creator: { name: 'Other' } },
      openai('GPT-6.2 Sol (High)'),
      openai('GPT-6.2 Astra (High)'),
      openai('GPT-6.3 Astra (Medium)'),
      openai('GPT-6.3 Astra (Preview, High)'),
      openai('GPT-6.3 Astra'),
      openai('GPT-6.1 Terra (High)'),
    ],
    { checked: '2026-12-13' },
  );
  assert.deepEqual(
    Object.keys(entries)
      .filter((id) => id.startsWith('gpt-'))
      .sort(),
    ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  );
  assert.deepEqual(Object.keys(entries['gpt-6.3-astra'].capability), ['medium']);
  assert.deepEqual(entries['gpt-6-luna'].aliases, ['gpt-6-luna', 'openai/gpt-6-luna']);
  assert.deepEqual(Object.keys(entries['gpt-6-luna'].capability), ['low', 'high']);
  assert.equal(entries['gpt-6-luna'].capability.high.default, 2);
});

test('a refresh rates only indices with complete, ascending local calibration', () => {
  const measurements = { artificial_analysis_intelligence_index: 40, artificial_analysis_engineering_index: 30 };
  const candidate = { name: 'GPT-6 Luna (High)', model_creator: { name: 'OpenAI' }, evaluations: measurements };
  const { entries } = aaOverlay(
    [
      ...calibrationRows.map((row) => ({
        ...row,
        evaluations: { ...row.evaluations, artificial_analysis_engineering_index: 50 },
      })),
      candidate,
    ],
    { checked: '2026-11-29' },
  );
  assert.equal(entries['gpt-6-luna'].capability.high.default, 2);
  assert.equal(entries['gpt-6-luna'].capability.high.code, undefined);
  assert.deepEqual(aaOverlay([candidate], { checked: '2026-11-29' }).entries['gpt-6-luna'].capability, {});
});

test('a preview or another creator does not stand in for an Anthropic policy anchor', () => {
  const medium = calibrationRows[1];
  const preview = {
    ...medium,
    name: 'Claude Opus 5.6 (Medium, Preview)',
    evaluations: { artificial_analysis_intelligence_index: 99 },
    pricing: { price_1m_output_tokens: 99 },
  };
  const wrongCreator = {
    ...medium,
    model_creator: { name: 'Other' },
    evaluations: { artificial_analysis_intelligence_index: 1 },
  };
  const full = aaOverlay(calibrationRows, {});
  assert.deepEqual(aaOverlay([...calibrationRows, preview, wrongCreator], {}).entries, full.entries);
  assert.equal(
    aaOverlay([calibrationRows[0], preview, wrongCreator, calibrationRows[2]], {}).entries['claude-opus-5-6']
      ?.capability.medium,
    undefined,
  );
});

test('a Codex row retains cost data when its index cannot be rated', () => {
  const luna = {
    name: 'GPT-6 Luna (High)',
    model_creator: { name: 'OpenAI' },
    evaluations: { artificial_analysis_intelligence_index: 40 },
    artificial_analysis_intelligence_index_cost: { cost_per_task: { total_cost: 4 } },
    pricing: { price_1m_output_tokens: 2 },
  };
  const rows = calibrationRows.map((row) => ({
    ...row,
    evaluations: { artificial_analysis_engineering_index: row.evaluations.artificial_analysis_engineering_index },
  }));
  const entry = aaOverlay([...rows, luna], {}).entries['gpt-6-luna'];
  assert.deepEqual(entry.capability, {});
  assert.equal(entry.scores.high.costPerTaskUsd, 4);
  assert.equal(entry.scores.high.pricing.output, 2);
});

test('an uncalibrated AA refresh leaves the existing overlay byte-for-byte unchanged', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'router-aa-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.config', 'claude-router');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'evidence.local.mjs');
  const existing = 'export const EVIDENCE_LOCAL = {"entries":{"existing":{"capability":{"high":{"default":2}}}}};\n';
  writeFileSync(path, existing);
  const payload = {
    pagination: { total_pages: 1 },
    data: [{ name: 'GPT-6 Luna (High)', model_creator: { name: 'OpenAI' }, pricing: { price_1m_output_tokens: 2 } }],
  };
  const mock = `globalThis.fetch = async () => Response.json(${JSON.stringify(payload)});`;
  const cli = fileURLToPath(new URL('../scripts/aa-evidence.mjs', import.meta.url));
  const result = spawnSync(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, cli, '--force'],
    {
      env: { ...process.env, HOME: home, USERPROFILE: home, AA_API_KEY: 'test-fixture', NODE_OPTIONS: '' },
      encoding: 'utf8',
      timeout: 15000,
    },
  );
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /no usable policy calibration/);
  assert.equal(readFileSync(path, 'utf8'), existing);
});

for (const [name, raw, aggregate] of [
  ['malformed raw', '{', null],
  ['raw without rows', '{"rows":null}', null],
  ['invalid row', '{"rows":[{}]}', null],
  ['saved aggregate without raw', null, '{"entries":{"custom":{"capability":{}}}}'],
]) {
  test(`an AA refresh preserves the previous overlay with ${name}`, (t) => {
    const home = mkdtempSync(join(tmpdir(), 'router-aa-test-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const dir = join(home, '.config', 'claude-router');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'evidence.local.mjs');
    const existing = 'previous overlay\n';
    writeFileSync(path, existing);
    if (raw !== null) writeFileSync(join(dir, 'evidence.probe.raw.json'), raw);
    if (aggregate !== null) writeFileSync(join(dir, 'evidence.probe.json'), aggregate);
    const payload = { pagination: { total_pages: 1 }, data: calibrationRows };
    const mock = `globalThis.fetch = async () => Response.json(${JSON.stringify(payload)});`;
    const cli = fileURLToPath(new URL('../scripts/aa-evidence.mjs', import.meta.url));
    const result = spawnSync(
      process.execPath,
      ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, cli, '--force'],
      {
        env: { ...process.env, HOME: home, USERPROFILE: home, AA_API_KEY: 'test-fixture', NODE_OPTIONS: '' },
        encoding: 'utf8',
        timeout: 15000,
      },
    );
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /probe/i);
    assert.equal(readFileSync(path, 'utf8'), existing);
  });
}

test('a successful AA refresh consumes and aggregates the raw probe rows', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'router-aa-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.config', 'claude-router');
  mkdirSync(dir, { recursive: true });
  const rows = ['glm-5.3', 'zai-org/GLM-5.3', 'zhipuai/glm-5.3'].map((model) => ({
    model,
    effort: null,
    activity: 'code',
    tier: 'low',
    passed: true,
  }));
  writeFileSync(join(dir, 'evidence.probe.raw.json'), JSON.stringify({ checked: '2026-11-29', rows }));
  const payload = { pagination: { total_pages: 1 }, data: calibrationRows };
  const mock = `globalThis.fetch = async () => Response.json(${JSON.stringify(payload)});`;
  const cli = fileURLToPath(new URL('../scripts/aa-evidence.mjs', import.meta.url));
  const result = spawnSync(
    process.execPath,
    ['--import', `data:text/javascript,${encodeURIComponent(mock)}`, cli, '--force'],
    {
      env: { ...process.env, HOME: home, USERPROFILE: home, AA_API_KEY: 'test-fixture', NODE_OPTIONS: '' },
      encoding: 'utf8',
      timeout: 15000,
    },
  );
  assert.equal(result.status, 0, result.stderr);
  const text = readFileSync(join(dir, 'evidence.local.mjs'), 'utf8');
  const overlay = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  assert.equal(overlay.entries['glm-5.3'].probe.default.activities.code.attempts, 3);
  assert.equal(overlay.entries['glm-5.3'].capability.default.code, 1);
});

test('an explicit max row retains its capability and scores beside a pricing-only default row', () => {
  const max = {
    name: 'GLM-5.3 (Max)',
    evaluations: { artificial_analysis_intelligence_index: 40 },
    artificial_analysis_intelligence_index_cost: { cost_per_task: { total_cost: 6 } },
    pricing: { price_1m_output_tokens: 3 },
  };
  const fallback = { name: 'GLM-5.3', pricing: { price_1m_output_tokens: 9 } };
  for (const rows of [
    [max, fallback],
    [fallback, max],
  ]) {
    const entry = aaOverlay([...calibrationRows, ...rows], { checked: '2026-11-29' }).entries['glm-5.3'];
    assert.equal(entry.capability.max.default, 2);
    assert.equal(entry.scores.max.costPerTaskUsd, 6);
    assert.equal(entry.scores.max.pricing.output, 3);
  }
});

test('an unsuffixed measured rating fills default in either row order', () => {
  const rated = (name, value) => ({ name, evaluations: { artificial_analysis_intelligence_index: value } });
  const max = rated('GLM-5.3 (Max)', 60);
  const fallback = rated('GLM-5.3', 20);
  for (const rows of [
    [max, fallback],
    [fallback, max],
  ]) {
    const entry = aaOverlay([...calibrationRows, ...rows], { checked: '2026-11-29' }).entries['glm-5.3'];
    assert.equal(entry.capability.max.default, 3);
    assert.equal(entry.capability.default.default, 1);
  }
});

test('AA and probe entries share bundled aliases before a probe is recorded', async () => {
  const { applyEvidenceOverlay } = await import('../lib/evidence-apply.mjs');
  const { aggregateProbe, mergeProbe } = await import('../lib/evidence-probe.mjs');
  const overlay = aaOverlay(
    [
      ...calibrationRows,
      {
        name: 'GLM-5.3 (Max)',
        evaluations: { artificial_analysis_intelligence_index: 40 },
      },
    ],
    { checked: '2026-11-29' },
  );
  const config = { models: { glm: { id: 'zhipuai/glm-5.3', efforts: ['max'] } } };
  const before = applyEvidenceOverlay(config, overlay).models.glm.capability;
  mergeProbe(
    overlay.entries,
    aggregateProbe([{ model: 'glm-5.3', effort: 'low', activity: 'code', tier: 'low', passed: true }]),
  );
  assert.deepEqual(before, { max: { default: 2, explore: 2, plan: 2, review: 2, docs: 2 } });
  assert.deepEqual(applyEvidenceOverlay(config, overlay).models.glm.capability, before);
});

test('probe import rejects malformed rows without overwriting saved results', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'router-probe-test-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, '.config', 'claude-router');
  mkdirSync(dir, { recursive: true });
  const input = join(home, 'input.json');
  const raw = join(dir, 'evidence.probe.raw.json');
  const aggregate = join(dir, 'evidence.probe.json');
  writeFileSync(input, JSON.stringify({ rows: [{}] }));
  writeFileSync(raw, 'original raw');
  writeFileSync(aggregate, 'original aggregate');
  const cli = fileURLToPath(new URL('../scripts/evidence-probe.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, '--aggregate', input], {
    env: { ...process.env, HOME: home, USERPROFILE: home, NODE_OPTIONS: '' },
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /probe row/i);
  assert.equal(readFileSync(raw, 'utf8'), 'original raw');
  assert.equal(readFileSync(aggregate, 'utf8'), 'original aggregate');
});

test('the December DeepSeek release has its own lookup and cannot inherit the October row', () => {
  const rows = ['DeepSeek V4.1 Flash 1017 (High)', 'DeepSeek V4.1 Flash 1214 (High)'].map((name, i) => ({
    name,
    model_creator: { name: 'DeepSeek' },
    evaluations: { artificial_analysis_intelligence_index: 20 + 20 * i },
  }));
  const { entries } = aaOverlay([...calibrationRows, ...rows], { checked: '2026-12-18' });
  const newer = entries['deepseek-v4.1-flash-1214'];
  assert.ok(newer.aliases.includes('deepseek-ai/DeepSeek-V4.1-Flash-1214'));
  assert.ok(!newer.aliases.includes('deepseek-flash'));
  assert.notDeepEqual(newer.capability, entries['deepseek-v4.1-flash-1017'].capability);
});
