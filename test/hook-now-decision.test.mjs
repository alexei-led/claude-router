import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answering,
  byKey,
  CONFIG,
  controls,
  drain,
  harness,
  JEV_KEY,
  press,
  start,
  step,
  substituted,
  texts,
  unique,
} from './harness.mjs';
import { jevResponse } from './helpers.mjs';
import { eachRow } from './table.mjs';

const rating = (n) => ({ low: n, medium: n, high: n, xhigh: n, max: n });

async function setup(routingEngine) {
  const h = harness(JEV_KEY);
  h.files.set(
    CONFIG,
    JSON.stringify({
      routingEngine,
      policy: { cashCapUsd: 2, reviewEveryRequests: 0 },
      models: {
        haiku: { billing: 'plan', capability: rating(1) },
        sonnet: { billing: 'plan', input: 1, capability: rating(2.5) },
        opus: { billing: 'credits', input: 1, capability: rating(2.5) },
        fable: { billing: 'credits', input: 3000, capability: rating(3) },
      },
    }),
  );
  h.settings({ availableModels: ['sonnet', 'opus', 'fable'] });
  answering(h, jevResponse('high', { high: 1 }));
  await start(h);
  return h;
}
const words = (tree) => texts(tree).join(' ').replace(/\s+/g, ' ');
test('every surface separates the Auto target from the move and discloses rejections on demand', () =>
  eachRow(
    ['terminal', 'desktop', 'vscode', 'mobile'],
    (surface) => `${surface} separates the Auto target from the move and discloses actual rejections on demand`,
    async (surface) => {
      const h = await setup('auto');
      await drain(h.step(step));
      const draw = async () => unique(await h.render({ bodyColumns: 60 }, surface));
      const pane = await draw();
      assert.match(words(pane), /Auto target.*sonnet@low/i);
      assert.match(words(pane), /plan-equivalent/);
      assert.match(words(pane), /Demand 3.*capability 2.5/i);
      assert.match(words(pane), /Dwell.*checkpoint/i);
      assert.match(words(pane), /forced/i);
      assert.doesNotMatch(words(pane), /fable@/);
      const detail = byKey(pane, 'route-details').props;
      assert.equal(detail.hotkey, 'd');
      await detail.onPress();
      assert.match(words(await draw()), /fable@.*cash-cap/);
      await press(h, 'route-details');
      assert.doesNotMatch(words(await draw()), /fable@/);
      assert.equal(h.requests.length, 1);
      assert.equal(h.loop().decision.auto.route, 'sonnet@low');
      assert.doesNotMatch(JSON.stringify(h.loop()), /"candidates":/);
    },
  ));
test('Shadow names Table and its hypothetical Auto alternative without showing an Auto route on an effort turn', async () => {
  const h = await setup('shadow');
  await drain(h.step(step));
  const pane = words(await h.render());
  assert.match(pane, /Table.*Shadow.*sonnet@low/i);
  assert.match(pane, /would serve/i);
  await press(h, 'route-details');
  await h.event('turn.complete', { turnId: 't1' });
  await press(h, 'effort-down');
  await h.event('turn.start', { turnId: 't2', text: 'Continue.' });
  await drain(h.step({ ...step, turnId: 't2' }));
  assert.equal(h.loop().decision.reason, 'effort-down');
  assert.equal(byKey(await h.render(), 'route-details'), undefined);
  assert.doesNotMatch(words(await h.render()), /would serve|fable@/i);
});
test('D in Now never discards an unsaved route, even when there is no candidate list', async () => {
  const h = await setup('auto');
  await press(h, 'tab-routes');
  await press(h, 'cell-tier-medium');
  await press(h, 'route-medium-model', 'sonnet');
  await press(h, 'tab-now');
  const d = async () => controls(unique(await h.render())).filter((node) => node.hotkey === 'd');
  assert.ok(byKey(await h.render(), 'discard-routing'));
  assert.deepEqual(await d(), []);
  await drain(h.step(step));
  assert.deepEqual(
    (await d()).map((node) => node.key),
    ['route-details'],
  );
  await (await d())[0].onPress();
  assert.ok(byKey(await h.render(), 'save-routing'));
});
test('effort controls use the served response, show refusal, cancel and apply once', () =>
  eachRow(
    ['terminal', 'desktop'],
    (surface) => `${surface} effort controls use the served response, show refusal, cancel and apply once`,
    async (surface) => {
      const h = await setup('table');
      const draw = () => h.render({ bodyColumns: 40 }, surface);
      const click = async (key) => byKey(await draw(), key).props.onPress();
      await click('effort-down');
      assert.match(words(await draw()), /no matched served response/i);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: 't1' });
      await click('effort-down');
      assert.equal(h.view().pendingEffort.effort, 'high');
      assert.match(words(await draw()), /Opus 5.6.*high.*cache/i);
      await click('effort-cancel');
      assert.equal(h.view().pendingEffort, null);
      await click('effort-down');
      await h.event('turn.start', { turnId: 't2', text: 'Continue.' });
      await drain(h.step({ ...step, turnId: 't2' }));
      assert.equal(h.requests[1].model, h.requests[0].model);
      assert.equal(h.requests[1].effort, 'high');
      assert.match(words(await draw()), /effort for this turn/i);
      assert.equal(byKey(await draw(), 'effort-cancel'), undefined);
      assert.doesNotMatch(words(await draw()), /Next turn: Opus/);
      await press(h, 'manual');
      assert.equal(byKey(await draw(), 'effort-up'), undefined);
    },
  ));

test('an unplanned response is told apart from the requested route', () =>
  eachRow(
    ['terminal', 'desktop'],
    (surface) =>
      `${surface} distinguishes the requested route from an unplanned response without attributing its effort`,
    async (surface) => {
      const h = await setup('table');
      await drain(h.step(step, substituted));
      assert.equal(h.requests[0].model, 'claude-opus-5-6');
      const pane = words(await h.render({ bodyColumns: 60 }, surface));
      assert.match(pane, /served by Sonnet 5.6.*requested route.*Opus 5.6.*xhigh/i);
      const band = words(
        await h.component('AbovePrompt', {}, { surface, viewport: { columns: 120 }, next: async () => null }),
      );
      assert.match(band, /Sonnet 5.6.*fallback/i);
      assert.doesNotMatch(band, /Sonnet 5.6.*xhigh/i);
    },
  ));

test('compaction drops the previous checkpoint assessment and its open candidate list', async () => {
  const h = await setup('auto');
  await drain(h.step(step));
  await press(h, 'route-details');
  assert.match(words(await h.render()), /checkpoint gate/);
  await h.event('session.compact', { trigger: 'manual' });
  assert.doesNotMatch(words(await h.render()), /checkpoint gate|fable@/);
  assert.equal(byKey(await h.render(), 'route-details'), undefined);
});
