// A card's words are decided in the models: the graphical renderers hold no wording and no capitalising, tier names
// and routing modes are labels with a capital, and no card names a hotkey or a router.json key.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

process.env.TZ = 'UTC';

const { DEFAULTS } = await import('../lib/config.mjs');
const { renderPanel } = await import('../lib/panel.mjs');
const { routeDraftOf } = await import('../lib/ui/model/draft.mjs');
const { CLAUDE, ROUTED } = await import('./band-states.mjs');
const { ELEMENTS, quiet, texts } = await import('./harness.mjs');
const { NOW, SESSION, STORE } = await import('./usage-fixtures.mjs');

const surface = 'desktop';
const VIEW = { ...ROUTED, credentials: { jev: null }, usageSession: SESSION, usageStore: STORE };
const draw = (props, surface) =>
  renderPanel(ELEMENTS, DEFAULTS, { ...VIEW, ...props }, CLAUDE, quiet, { columns: 100, now: NOW, surface });
const GRAPHICAL = new URL('../lib/ui/graphical/', import.meta.url);
const TERMINAL = new URL('../lib/ui/terminal/', import.meta.url);

test(`${surface}: Next turn's pin line names no hotkey`, () => {
  const off = texts(draw({ tab: 'now', mode: 'manual', phase: 'manual' }, surface));
  assert.ok(off.includes('Pinning needs routing on'), off.join(' | '));
  assert.ok(!off.some((t) => /\(o\)/.test(t)));
  const down = texts(draw({ tab: 'now', phase: 'unavailable', error: 'bad router.json' }, surface));
  assert.ok(down.includes('Pinning needs routing'));
});

test(`${surface}: a routing mode and a default tier read as labels`, () => {
  const now = texts(draw({ tab: 'now', routingMode: { mode: 'cost', source: 'session' } }, surface)).join('\n');
  assert.match(now, /Cost mode from session/);
  assert.doesNotMatch(now, /cost mode/);
  const draft = { ...routeDraftOf(DEFAULTS, {}), baselineTier: 'micro' };
  const policy = texts(draw({ tab: 'policy', routeDraft: draft }, surface));
  assert.ok(
    policy.includes(`Default ${DEFAULTS.baselineTier[0].toUpperCase()}${DEFAULTS.baselineTier.slice(1)}`),
    policy.join(' | '),
  );
});

// The renderers draw a model; they never read the config or the raw view. The band takes both only to hand them to the
// band model, so there it is the property reads that are barred. A hotkey is the model's too: the key-conflict test
// reads the models, so a letter a renderer picks would escape it.
test('the renderers read neither the config nor the view, and name no hotkey letter of their own', () => {
  for (const dir of [GRAPHICAL, TERMINAL])
    for (const file of readdirSync(dir)) {
      const code = readFileSync(new URL(file, dir), 'utf8').replace(/^\s*\/\/.*$/gm, '');
      const name = `${dir.pathname.split('/').at(-2)}/${file}`;
      assert.doesNotMatch(code, /hotkey: '/, name);
      const reads = file === 'band.mjs' ? /\b(config|view)\.\w/ : /\b(config|view)\b/;
      assert.doesNotMatch(code.replace(/^import .*$/gm, ''), reads, name);
    }
});
