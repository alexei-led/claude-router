// The graphical pane shell: title row, tab row, one notices slot, the body, and the save bar last. The terminal
// frame is pinned by ui-golden.test.mjs; here the terminal only has to show the same warnings in the same slot.
import assert from 'node:assert/strict';
import test from 'node:test';
import { renderBand } from '../lib/band.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { renderPanel } from '../lib/panel.mjs';
import { routeDraftOf } from '../lib/ui/model/draft.mjs';
import { toneColor } from '../lib/ui/tokens.mjs';
import { CLAUDE, ROUTED } from './band-states.mjs';
import { byKey, controls, ELEMENTS, find, goldenText, kids, quiet, recorder, texts } from './harness.mjs';
import { KEYS_SET, TABS } from './ui-states.mjs';
import { NOW } from './usage-fixtures.mjs';

const surface = 'desktop';
const view = (props = {}) => ({ mode: 'auto', phase: 'routed', credentials: KEYS_SET, tab: 'now', ...props });
const { actions, calls } = recorder();
const draw = (props, surface = 'desktop', usage = null) =>
  renderPanel(ELEMENTS, DEFAULTS, view(props), usage, actions, { columns: 100, surface });
const WARNED = {
  projectError: 'router.json: unknown model',
  actualModel: 'claude-sonnet-5-6',
  selectedModel: 'claude-haiku-5-5',
  credentials: {},
};
const SAVED = routeDraftOf(DEFAULTS, {});
const DRAFT = { ...SAVED, routes: { ...SAVED.routes, micro: { ...SAVED.routes.high } } };

const textOf = (node) =>
  typeof node?.props?.children === 'string' ? node.props.children : kids(node).map(textOf).join('');
// The shell's own children, in order, under the root.
const shell = (tree) => kids(tree);

test(`${surface}: tabs are hotkeyed 1-5 with labels that carry no digit, and press like ?`, () => {
  const tree = draw({ tab: 'routes', routeDraft: DRAFT }, surface);
  assert.deepEqual(
    TABS.map((id) => byKey(tree, `tab-${id}`).props).map((t) => [t.hotkey, t.label, t.variant]),
    [
      ['1', 'Now', 'secondary'],
      ['2', 'Routes ●', 'primary'],
      ['3', 'Policy', 'secondary'],
      ['4', 'Classifier', 'secondary'],
      ['5', 'Usage', 'secondary'],
    ],
  );
  calls.length = 0;
  byKey(tree, 'tab-policy').props.onPress();
  byKey(tree, 'help').props.onPress();
  assert.deepEqual(calls, [['tab', 'policy'], ['help']]);
});

test(`${surface}: the title row has Router, the classifier status and On | Off on the old keys`, () => {
  const tree = draw({ adviceMs: 347 }, surface);
  const head = shell(tree)[0];
  const words = texts(head);
  assert.ok(words.includes('Router'));
  assert.ok(words.some((t) => /^Jev ready · 347 ms$/.test(t)));
  const pair = controls(head).filter((c) => c.key === 'auto' || c.key === 'manual');
  assert.deepEqual(
    pair.map((c) => [c.key, c.label, c.hotkey, c.variant]),
    [
      ['auto', 'On', 'o', 'primary'],
      ['manual', 'Off', 'f', 'secondary'],
    ],
  );
  calls.length = 0;
  pair[1].onPress();
  assert.deepEqual(calls, [['mode', 'manual']]);
  const off = controls(shell(draw({ mode: 'manual' }, surface))[0]);
  assert.equal(off.find((c) => c.key === 'manual').variant, 'primary');
  assert.equal(off.find((c) => c.key === 'auto').variant, 'secondary');
});

test(`${surface}: one notices slot sits directly under the tabs and holds every warning`, () => {
  for (const tab of TABS) {
    const tree = draw({ ...WARNED, tab }, surface);
    const [, tabRow, slot] = shell(tree);
    assert.ok(byKey(tabRow, `tab-${tab}`), `${tab} tab row`);
    assert.equal(slot.props.key, 'notices', tab);
    const lines = kids(slot).map(textOf);
    assert.equal(lines.length, 3, tab);
    assert.match(lines[0], /Ignored: router\.json: unknown model/);
    assert.match(lines[1], /served by .* native fallback/);
    assert.match(lines[2], /keeping the model/);
    // On Classifier the active card holds Set up and k; on every other tab the notice does.
    if (tab === 'classifier') assert.equal(byKey(slot, 'key'), undefined, `${tab} Set up`);
    else {
      assert.ok(byKey(slot, 'key'), `${tab} Set up`);
      assert.equal(byKey(slot, 'key').props.hotkey, 'k');
    }
    // Nothing else on the page repeats a warning.
    const rest = texts({ type: 'Box', props: { children: shell(tree).filter((n) => n !== slot) } }).join('\n');
    assert.doesNotMatch(rest, /Ignored:|native fallback|keeping the model/, tab);
  }
});

test(`${surface}: a view with no readings draws no NaN, undefined or stray ? on any tab`, () => {
  const nan = {
    adviceMs: Number.NaN,
    inputTokens: Number.NaN,
    configPath: undefined,
    health: undefined,
    activityStats: null,
    credentials: {},
  };
  for (const tab of TABS)
    for (const more of [{}, { phase: 'unavailable', error: 'bad router.json' }, { routeCell: 'code.medium' }]) {
      const tree = draw({ tab, ...nan, ...more }, surface);
      assert.doesNotMatch(texts(tree).join('\n'), /NaN|undefined/, tab);
      const labels = controls(tree).map((c) => c.label ?? '');
      assert.doesNotMatch(labels.filter((label) => label !== '?').join(' '), /NaN|undefined|\?/, tab);
      if (more.phase) assert.equal(byKey(tree, 'auto'), undefined, 'no on/off while unavailable');
    }
});

test('the terminal shows the same warnings once, directly under the tab row, on every tab', () => {
  for (const tab of TABS) {
    const lines = texts(renderPanel(ELEMENTS, DEFAULTS, view({ ...WARNED, tab }), null, actions, { columns: 80 }));
    const at = (pattern) => lines.findIndex((t) => pattern.test(t));
    assert.equal(lines.filter((t) => /Ignored:/.test(t)).length, 1, tab);
    assert.equal(lines.filter((t) => /native fallback/.test(t)).length, 1, tab);
    assert.equal(lines.filter((t) => /keeping the model/.test(t)).length, 1, tab);
    assert.equal(at(/Ignored:/) + 1, at(/native fallback/), tab);
    assert.equal(at(/native fallback/) + 1, at(/keeping the model/), tab);
  }
  const tree = renderPanel(ELEMENTS, DEFAULTS, view({ ...WARNED, tab: 'usage' }), null, actions, { columns: 80 });
  assert.equal(byKey(tree, 'key').props.hotkey, 'k');
});

test('view.error is said once: a warning in the graphical notices slot, the header line on the terminal', () => {
  const slot = shell(draw({ error: 'router.json unreadable' }, surface))[2];
  assert.equal(slot.props.key, 'notices');
  const [line] = find(slot, (n) => n.type === 'Text');
  assert.match(line.props.children, /router\.json unreadable/);
  assert.equal(line.props.color, toneColor('warning', 'graphical'));
  // The unavailable pane says its reason once, not twice.
  const down = draw({ phase: 'unavailable', error: 'bad router.json' }, surface);
  assert.equal(texts(shell(down)[2]).filter((t) => /bad router\.json/.test(t)).length, 1);
  const tree = renderPanel(ELEMENTS, DEFAULTS, view({ error: 'router.json unreadable' }), null, actions, {
    columns: 80,
  });
  assert.equal(texts(tree).filter((t) => /router\.json unreadable/.test(t)).length, 1);
});

// The save bar, the help and the profile line are cards and tones on a graphical surface, never the terminal's lines.
const RAW = ['red', 'green', 'yellow', 'cyan', 'white', 'gray'];
const PROVIDER = { ...DEFAULTS, provider: 'deepseek' };
test(`${surface}: the save bar is last on every tab, lists the changes on Routes and Policy, and saves`, () => {
  for (const tab of TABS) {
    const bar = shell(draw({ tab, routeDraft: DRAFT }, surface)).at(-1);
    assert.equal(bar.props.key, 'save-bar', tab);
    const words = texts(bar);
    assert.ok(words.includes('Unsaved changes'), tab);
    // Elsewhere the card says where the changes are listed instead of listing them.
    const listed = tab === 'routes' || tab === 'policy';
    assert.equal(words.includes('Micro route'), listed, tab);
    assert.equal(
      words.some((word) => /^\d+ changes?, listed on Routes and Policy$/.test(word)),
      !listed,
      tab,
    );
    for (const word of words) assert.doesNotMatch(word, /^[-+] |router\.json changes|^●|routes\.micro|^ $/, word);
    const buttons = controls(bar).filter((c) => /-routing$/.test(c.key));
    assert.deepEqual(
      buttons.map((c) => [c.key, c.variant, c.hotkey]),
      [
        ['discard-routing', 'secondary', tab === 'now' ? undefined : 'd'],
        ['save-routing', 'primary', 's'],
      ],
      tab,
    );
    calls.length = 0;
    for (const button of buttons.reverse()) button.onPress();
    assert.deepEqual(calls, [['saveRouting'], ['discardRouting']], tab);
  }
  assert.notEqual(shell(draw({}, surface)).at(-1).props.key, 'save-bar');
});

test(`${surface}: the last notice, or else the last change, sits beside Undo on u`, () => {
  for (const [props, words] of [
    [{ notice: 'Saved: 1 routing change', lastWrite: { label: 'routes' } }, 'Saved: 1 routing change'],
    [{ lastWrite: { label: 'classifier jev' } }, 'Last change: classifier jev'],
  ]) {
    const bar = byKey(draw(props, surface), 'save-bar');
    assert.ok(texts(bar).includes(words), words);
    assert.equal(byKey(bar, 'undo').props.hotkey, 'u');
  }
});

test(`${surface}: help is an About the router card of sentences, the tiers as meters, and the profile line says which`, () => {
  const tree = draw({ help: true }, surface);
  const words = texts(tree);
  assert.ok(words.includes('About the router'));
  assert.ok(!words.includes('ABOUT THESE NUMBERS'));
  assert.ok(
    words.some((t) => /^No routing: your model on the main thread, .* Answer quality is not measured\.$/.test(t)),
  );
  const card = find(tree, (n) => n.props.borderStyle && texts(n).includes('About the router'))[0];
  for (const word of texts(card)) assert.doesNotMatch(word, /▂|▄|▆|█/, word);
  assert.equal(find(card, (n) => n.type === 'Svg').length, 4);
  const provider = renderPanel(ELEMENTS, PROVIDER, view({ configPath: '/x/router.json' }), null, actions, {
    columns: 100,
    surface,
  });
  assert.ok(texts(provider).includes('Profile: DeepSeek · /x/router.json'));
});

test(`${surface}: no text on any tab is drawn in a raw terminal colour, dim or bold`, () => {
  const paused = { health: { failures: 3, pausedUntil: Date.now() + 60e3 } };
  for (const tab of TABS)
    for (const props of [
      { routeDraft: DRAFT, help: true, notice: 'Not saved: x', lastWrite: { label: 'y' } },
      { ...WARNED, ...paused, mode: 'manual', phase: 'manual' },
      {
        routeCell: 'code.medium',
        routeDraft: DRAFT,
        tuning: { horizon: 10 },
        routingMode: { mode: 'cost', source: 'session' },
      },
    ]) {
      const tree = draw({ tab, ...props }, surface);
      for (const node of find(byKey(tree, 'body'), (n) => n.type === 'Text')) {
        assert.equal(node.props.dimColor, undefined, `${tab}: ${textOf(node)}`);
        assert.equal(node.props.bold, undefined, `${tab}: ${textOf(node)}`);
      }
      for (const node of find(tree, (n) => n.type === 'Text'))
        assert.ok(!RAW.includes(node.props.color), `${tab}: ${node.props.color} on ${textOf(node)}`);
    }
});

// Missing credentials are said once, in the notice with Set up; the title points to it instead of repeating it.
test(`${surface}: missing classifier credentials are announced once`, () => {
  for (const tab of ['now', 'classifier']) {
    const tree = draw({ tab, error: 'missing-key', credentials: { jev: 'missing-key' } }, surface);
    const said = texts(tree).filter((t) => /no API key/.test(t));
    assert.equal(said.length, 1, `${tab}: ${said.join(' | ')}`);
    assert.match(said[0], /keeping the model/);
    const head = shell(tree)[0];
    assert.ok(texts(head).includes('Jev needs attention'), texts(head).join(' | '));
    const [dot] = find(head, (n) => n.type === 'Text' && n.props.children === '●');
    assert.equal(dot.props.color, toneColor('warning', 'graphical'));
  }
  // Another error is a notice too: the title points to it.
  const timed = draw({ error: 'timeout' }, surface);
  assert.equal(texts(timed).filter((t) => /timed out/.test(t)).length, 1);
  assert.ok(texts(shell(timed)[0]).includes('Jev needs attention'));
  // With routing off no notice says it, so the title keeps the whole state.
  const off = draw({ mode: 'manual', error: 'missing-key', credentials: { jev: 'missing-key' } }, surface);
  assert.ok(
    texts(shell(off)[0]).some((t) => /^Jev: no API key/.test(t)),
    texts(shell(off)[0]).join(' | '),
  );
});

test('unavailable routing does not offer a project clear that cannot run', () => {
  for (const surface of ['terminal', 'desktop']) {
    const tree = draw(
      {
        tab: 'policy',
        phase: 'unavailable',
        projectRoot: '/project',
        canClearProject: true,
        confirmProjectClear: true,
      },
      surface,
    );
    assert.equal(byKey(tree, 'ask-clear-project-routing'), undefined);
    assert.equal(byKey(tree, 'clear-project-routing'), undefined);
  }
});

// A table whose Svg throws: only the graphical trees draw one.
const BROKEN = {
  ...ELEMENTS,
  Svg: () => {
    throw new Error('no Svg here');
  },
};
const THROWN = { ...ROUTED, credentials: { jev: null }, tab: 'now' };

// A graphical renderer that throws must not blank the band or the pane.
test('a graphical band or pane that throws draws the terminal tree and reports the error', () => {
  const surface = 'desktop';
  const seen = [];
  const onFallback = (error) => seen.push(error.message);
  const band = (elements, at) =>
    renderBand(elements, DEFAULTS, THROWN, CLAUDE, { columns: 100, now: NOW, surface: at, onFallback }, quiet);
  assert.equal(goldenText(band(BROKEN, surface)), goldenText(band(ELEMENTS, 'terminal')), 'band');
  const pane = (elements, at) =>
    renderPanel(elements, DEFAULTS, THROWN, CLAUDE, quiet, { columns: 100, now: NOW, surface: at, onFallback });
  assert.equal(goldenText(pane(BROKEN, surface)), goldenText(pane(ELEMENTS, 'terminal')), 'pane');
  assert.deepEqual(seen, ['no Svg here', 'no Svg here']);
  // A table that draws is unaffected.
  assert.notEqual(goldenText(pane(ELEMENTS, surface)), goldenText(pane(ELEMENTS, 'terminal')));
});

test('with no onFallback a graphical throw propagates, and the terminal never falls back', () => {
  assert.throws(
    () => renderBand(BROKEN, DEFAULTS, THROWN, CLAUDE, { columns: 100, now: NOW, surface: 'desktop' }, quiet),
    /no Svg here/,
  );
  const brokenBox = {
    ...ELEMENTS,
    Box: () => {
      throw new Error('x');
    },
  };
  assert.throws(() =>
    renderPanel(brokenBox, DEFAULTS, THROWN, CLAUDE, quiet, { surface: 'terminal', onFallback() {} }),
  );
});
