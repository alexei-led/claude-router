import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answering,
  band,
  CONFIG,
  controls,
  drain,
  harness,
  JEV_KEY,
  press,
  projectPatch,
  screen,
  start,
  step,
  texts,
} from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const command = async (h, args) => (await h.event('command.run', { command: 'router', args })).text;
const SETUPS = {
  cheap: { mode: 'cost', routes: { high: { model: 'sonnet', effort: 'xhigh' } } },
  plain: { routes: { high: { effort: 'low' } } },
  tabled: { routingEngine: 'table' },
};
const savedRecord = (h) => [...h.preferences].find(([key]) => key.startsWith('setups:v1:'));

async function started(preferences, setups = SETUPS, state, profile = {}) {
  const h = harness(JEV_KEY, preferences, state);
  h.files.set(CONFIG, JSON.stringify({ ...profile, setups }));
  answering(h, jevResponse('high', { high: 0.99, medium: 0.01 }));
  await start(h);
  return h;
}

// What a pinned high turn sends: the configured route of what runs.
async function pinnedHigh(h, turnId) {
  await command(h, 'pin high');
  await h.event('turn.start', { turnId, text: 'Plan the migration.' });
  await drain(h.step({ ...step, turnId, model: 'claude-opus-5-6' }));
  const { model, effort } = h.requests.at(-1);
  return `${model}@${effort}`;
}

test('a setup runs from the next turn, under the session mode and a pin, and a resume keeps it', async () => {
  const h = await started();
  await command(h, 'mode quality');
  assert.equal(await pinnedHigh(h, 't2'), 'claude-opus-5-6@xhigh');
  assert.equal(
    await command(h, 'use cheap'),
    'Setup cheap for this session: mode cost, high runs Sonnet 5.6 · xhigh. Applies from the next turn. Back: /router use profile',
  );
  assert.deepEqual(h.view().routingMode, { mode: 'cost', source: 'setup', setup: 'cheap' });
  assert.equal(await pinnedHigh(h, 't3'), 'claude-sonnet-5-6@xhigh');
  assert.equal(await command(h, 'mode quality'), 'Routing mode: quality (session), from the next turn.');
  assert.equal(h.view().setup, 'cheap');
  assert.equal(await command(h, 'mode default'), 'Routing mode: cost (cheap), from the next turn.');
  h.surfaces([]);
  assert.match(await command(h, ''), /Setup: cheap\nMode: cost \(cheap\)/);
  assert.equal(
    await command(h, 'use'),
    [
      'Setups (● in use):',
      '  profile  as the file says',
      '● cheap    mode cost, high runs Sonnet 5.6 · xhigh',
      '  plain    high runs Opus 5.6 · low',
      '  tabled   engine table',
      'Choose one: /router use <name>',
    ].join('\n'),
  );

  const resumed = await started(h.preferences, SETUPS, h.state, { mode: 'quality' });
  assert.equal(resumed.view().setup, 'cheap');
  assert.equal(await pinnedHigh(resumed, 't4'), 'claude-sonnet-5-6@xhigh');
  // Another session of the same folder starts on the profile, as this one does after /clear.
  resumed.clear('s2');
  await resumed.event('session.end', { reason: 'clear', sessionId: 's1' });
  // Before any turn, the next session shows the profile's mode, not the ended session's setup or `/router mode`.
  assert.match((await band(resumed)).line, / quality /);
  assert.equal(await pinnedHigh(resumed, 't5'), 'claude-opus-5-6@xhigh');
  assert.equal(resumed.view().setup, null);
  assert.match(await command(resumed, 'use nope'), /^Unknown setup nope\. Setups: profile, cheap, plain, tabled\.$/);
});

test('save keeps what the session changed for other sessions, and forget removes only a saved setup', async () => {
  const h = await started();
  assert.match(await command(h, 'save mine'), /^Nothing to save/);
  assert.match(await command(h, 'save cheap'), /^Not saved: cheap is defined in \/fixture\/team\/router\.json/);
  assert.match(await command(h, 'save Profile'), /^Not saved: a setup name is/);
  await command(h, 'activities off');
  await press(h, 'tab-classifier');
  await press(h, 'classifier-ollama');
  await command(h, 'mode cost');
  const overrides = structuredClone(projectPatch(h));
  assert.equal(
    await command(h, 'save mine'),
    'Saved mine: 2 settings (activity routing, mode). For every project of this profile. Use it: /router use mine Consultant and classifier picks were left out.',
  );
  assert.deepEqual(savedRecord(h)[1].setups, { mine: { activityRouting: 'off', mode: 'cost' } });
  assert.deepEqual(projectPatch(h), overrides);

  const other = harness(JEV_KEY, h.preferences);
  other.clear('s2');
  await start(other);
  assert.match(await command(other, 'use mine'), /^Setup mine for this session: mode cost, activity routing off\./);
  assert.match(await command(other, 'forget cheap'), /^Unknown setup cheap/);
  // Two names are no name: nothing is removed or saved.
  assert.match(await command(other, 'forget mine cheap'), /^Unknown setup mine cheap/);
  assert.match(await command(other, 'save mine cheap'), /^Not saved: a setup name is/);
  // Saved again elsewhere, what the list says is what this session runs from the next turn.
  await command(h, 'mode quality');
  await command(h, 'save mine');
  assert.match(await command(other, 'use'), /● mine +mode quality/);
  assert.deepEqual(other.view().routingMode, { mode: 'quality', source: 'setup', setup: 'mine' });
  // A failed read of the store changes nothing that runs, and says so.
  const get = other.$.store.get;
  other.$.store.get = async (key) => {
    if (key.startsWith('setups:v1:')) throw new Error('store');
    return get(key);
  };
  assert.match(await command(other, 'use'), /● mine +mode quality[\s\S]*Ignored: saved setups could not be read/);
  assert.match(await command(other, 'use nope'), /^Not switched: saved setups could not be read/);
  assert.match(await command(other, 'forget mine'), /^Not removed: saved setups could not be read/);
  assert.equal(other.view().setup, 'mine');
  other.$.store.get = get;
  await command(other, 'use mine');
  assert.equal(await command(other, 'forget mine'), 'Removed mine. Back to the profile, from the next turn.');
  assert.deepEqual([other.view().setup, other.view().notice], [null, null]);
  assert.equal(savedRecord(h), undefined);
  assert.match(await command(h, 'forget cheap'), /^Not removed: cheap is defined in \/fixture\/team\/router\.json/);
});

test('a setup gone or unfit after a reload falls back with one toast, and a broken record never blocks', async () => {
  const h = await started();
  await command(h, 'use cheap');
  h.files.set(CONFIG, '{}');
  await start(h);
  await start(h);
  assert.deepEqual(h.toasts, ['Setup cheap is not defined any more. Using the profile.']);
  assert.deepEqual([h.view().setup, h.view().phase], [null, 'ready']);
  assert.equal(h.preferences.has('setup-use:s1'), false);

  const fresh = await started();
  await command(fresh, 'save kept');
  await command(fresh, 'engine shadow');
  await command(fresh, 'save kept');
  const [key, record] = savedRecord(fresh);
  fresh.preferences.set(key, { ...record, setups: { kept: { classifier: 'jev' } } });
  await start(fresh);
  assert.equal(fresh.view().phase, 'ready');
  assert.match(await command(fresh, 'use'), /Ignored: saved setups are unreadable/);
  assert.match(await command(fresh, 'save kept'), /unreadable record of saved setups was replaced/);

  const unfit = await started(new Map(), { cheap: { routes: { high: { model: 'spare' } } } });
  assert.equal(unfit.view().phase, 'unavailable');
});

test('a setup that does not fit this project is refused and the current one stays', async () => {
  const h = await started();
  await command(h, 'use plain');
  const [key] = [...h.preferences].find(([name]) => name === 'setup-use:s1');
  await command(h, 'mode cost');
  await command(h, 'save wide');
  const [saved, record] = savedRecord(h);
  h.preferences.set(saved, { ...record, setups: { wide: { routes: { high: { model: 'gone' } } } } });
  assert.match(await command(h, 'use wide'), /^Not switched: setup wide does not fit this project: .*plain stays/);
  assert.equal(h.preferences.get(key), 'plain');
  assert.equal(h.view().setup, 'plain');
});

test('while a setup is in use the pane edits nothing, keeps the unsaved draft and says what a write would hide', async () => {
  const h = await started();
  await command(h, '');
  await press(h, 'tab-routes');
  await press(h, 'cell-tier-low');
  await press(h, 'route-low-model', 'sonnet');
  const draft = structuredClone(h.view().routeDraft);
  await press(h, 'setup-tabled');
  assert.equal(h.view().setup, 'tabled');
  assert.deepEqual(h.view().routeDraft, draft);
  await press(h, 'tab-routes');
  assert.match(await command(h, 'engine auto'), /^Not saved: tabled is in use and sets this/);
  assert.equal(projectPatch(h), undefined);
  // A change the setup does not cover is written as before.
  await command(h, 'activities off');
  assert.deepEqual(projectPatch(h), { activityRouting: 'off' });
  await press(h, 'setup-profile');
  assert.deepEqual(h.view().routeDraft?.routes, draft.routes);
  await press(h, 'save-routing');
  assert.equal(projectPatch(h).routes.low.model, 'sonnet');

  // A resume in this process ends the session and starts none: the next command still reads its setup.
  await command(h, 'use tabled');
  await h.event('session.end', { reason: 'resume', sessionId: 's1' });
  assert.match(await command(h, 'engine auto'), /^Not saved: tabled is in use/);
  await h.event('session.end', { reason: 'resume', sessionId: 's1' });
  await command(h, '');
  assert.equal(h.view().setup, 'tabled');
  // The resumed session's `/router mode`, and a setup that another process saved for it since.
  await command(h, 'use profile');
  await command(h, 'mode quality');
  await h.event('session.end', { reason: 'resume', sessionId: 's1' });
  await command(h, '');
  assert.deepEqual(h.view().routingMode, { mode: 'quality', source: 'session' });
  const other = await started(h.preferences);
  await command(other, 'save late');
  await command(other, 'use late');
  await h.event('session.end', { reason: 'resume', sessionId: 's1' });
  await command(h, '');
  // The other process also dropped this session's `/router mode` with its switch.
  assert.deepEqual([h.view().setup, h.view().routingMode.source], ['late', 'setup']);
});

test('a saved setup that picks Auto runs the same Auto in a session without a project', async () => {
  const h = await started();
  await command(h, 'engine auto');
  await command(h, 'save smart');
  for (const root of ['/fixture/project', '/fixture']) {
    const other = harness(JEV_KEY, h.preferences);
    other.$.session.root = async () => root;
    answering(other, jevResponse('low', { low: 1 }));
    await start(other);
    await command(other, 'use smart');
    await other.event('turn.start', { turnId: 't2', text: 'One edit.' });
    await drain(other.step({ ...step, turnId: 't2' }));
    assert.equal(other.loop().decision.auto?.policy, 'episode', root);
  }
});

test('the header row wraps in a narrow pane, and the pane, band and footer name the setup in use', async () => {
  const h = await started(new Map(), { cheap: { mode: 'cost' }, 'a-much-longer-setup-name': {}, deep: {} });
  await command(h, '');
  const pane = (bodyColumns, surface) =>
    h.render({ title: 'Router', isFocused: true, bodyColumns, placement: 'dock' }, surface);
  for (const columns of [63, 40]) {
    const rows = screen(await pane(columns)).filter((line) => /^(setup| {7}\[)/.test(line));
    assert.ok(rows.length > 1 && rows.every((line) => line.length <= columns), rows.join('\n'));
  }
  await press(h, 'setup-cheap');
  for (const surface of [undefined, 'desktop']) {
    for (const tab of ['routes', 'policy']) {
      await press(h, `tab-${tab}`);
      const tree = await pane(100, surface);
      const keys = controls(tree).map((control) => control.key);
      assert.ok(keys.includes('setup-profile') && keys.includes('setup-cheap'), `${surface} ${tab}`);
      assert.ok(
        texts(tree).some((line) => line.includes('cheap is in use. Choose profile to edit this project’s routes')),
        `${surface} ${tab}`,
      );
      assert.deepEqual(
        keys.filter((key) => /^(activity-mode|routing-mode|baseline|reset-|consultant)/.test(key)),
        [],
        `${surface} ${tab}`,
      );
    }
  }
  await press(h, 'tab-now');
  assert.match(screen(await pane(100)).join('\n'), /mode +cost +from cheap/);
  assert.match((await band(h)).line, / cheap /);
  const footer = async () => (await h.component('SessionMode', { modes: [] })).props.modes;
  assert.deepEqual(await footer(), ['setup cheap']);
  await command(h, 'mode quality');
  assert.match((await band(h)).line, / cheap {2}quality/);
  assert.deepEqual(await footer(), ['setup cheap, quality mode (session)']);
});

test('a switch waits for a project write, in the order given and only in its own session', async () => {
  const h = await started();
  await command(h, '');
  await press(h, 'tab-policy');
  const entered = Promise.withResolvers();
  const ack = Promise.withResolvers();
  const set = h.$.store.set;
  h.$.store.set = async (key, value) => {
    if (key.startsWith('project-routing:v1:')) {
      entered.resolve();
      await ack.promise;
    }
    return set(key, value);
  };
  const saving = press(h, 'routing-mode', 'quality');
  await entered.promise;
  const switching = command(h, 'use plain');
  const moding = command(h, 'mode cost');
  assert.equal(h.view().setup, null);
  ack.resolve();
  await Promise.all([saving, switching, moding]);
  assert.equal(h.view().setup, 'plain');
  // The mode given after the switch stays.
  assert.deepEqual(h.view().routingMode, { mode: 'cost', source: 'session' });
  assert.deepEqual(projectPatch(h), { mode: 'quality' });

  // A write the store does not confirm asks for a Reload, which a switch of setup does not answer.
  h.$.store.set = async (key, value) => {
    if (key.startsWith('project-routing:v1:')) throw new Error('store');
    return set(key, value);
  };
  await command(h, 'activities off');
  await command(h, 'use cheap');
  assert.equal(h.view().projectReloadNeeded, true);

  // /clear while a switch waits: the next session keeps its own setup and mode.
  const held = Promise.withResolvers();
  h.$.store.set = async (key, value) => {
    if (key.startsWith('project-routing:v1:')) await held.promise;
    return set(key, value);
  };
  const write = command(h, 'activities off');
  await h.settle();
  const late = command(h, 'use plain');
  await new Promise(setImmediate);
  h.$.session.id = async () => 's2';
  held.resolve();
  await write;
  assert.match(await late, /^Not applied: the session changed/);
  assert.equal(h.preferences.has('setup-use:s2'), false);
});

test('with no setup, use says how to make one and the header has no row', async () => {
  const h = harness(JEV_KEY);
  await start(h);
  assert.equal(await command(h, 'use'), 'No setups yet. Add `setups` to router.json or run /router save <name>.');
  await command(h, '');
  assert.doesNotMatch(JSON.stringify(await h.render()), /setup-profile/);
});
