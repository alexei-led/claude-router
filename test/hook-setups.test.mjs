import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, press, projectPatch, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const command = async (h, args) => (await h.event('command.run', { command: 'router', args })).text;
const SETUPS = {
  cheap: { mode: 'cost', routes: { high: { model: 'sonnet', effort: 'xhigh' } } },
  plain: { routes: { high: { effort: 'low' } } },
  tabled: { routingEngine: 'table' },
};
const savedRecord = (h) => [...h.preferences].find(([key]) => key.startsWith('setups:v1:'));

async function started(preferences, setups = SETUPS, state) {
  const h = harness(JEV_KEY, preferences, state);
  h.files.set(CONFIG, JSON.stringify({ setups }));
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
      '  profile  as the file says',
      '● cheap    mode cost, high runs Sonnet 5.6 · xhigh',
      '  plain    high runs Opus 5.6 · low',
      '  tabled   engine table',
      'Choose one: /router use <name>',
    ].join('\n'),
  );

  const resumed = await started(h.preferences, SETUPS, h.state);
  assert.equal(resumed.view().setup, 'cheap');
  assert.equal(await pinnedHigh(resumed, 't4'), 'claude-sonnet-5-6@xhigh');
  // Another session of the same folder starts on the profile, as this one does after /clear.
  resumed.clear('s2');
  await resumed.event('session.end', { reason: 'clear', sessionId: 's1' });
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
  assert.equal(await command(other, 'forget mine'), 'Removed mine. Back to the profile, from the next turn.');
  assert.equal(other.view().setup, null);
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

test('a switch waits for a project write in progress and both take effect', async () => {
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
  assert.equal(h.view().setup, null);
  ack.resolve();
  await Promise.all([saving, switching]);
  assert.equal(h.view().setup, 'plain');
  assert.deepEqual(h.view().routingMode, { mode: 'quality', source: 'project preference' });
  assert.deepEqual(projectPatch(h), { mode: 'quality' });
});

test('with no setup, use says how to make one and the header has no row', async () => {
  const h = harness(JEV_KEY);
  await start(h);
  assert.equal(await command(h, 'use'), 'No setups yet. Add `setups` to router.json or run /router save <name>.');
  await command(h, '');
  assert.doesNotMatch(JSON.stringify(await h.render()), /setup-profile/);
});
