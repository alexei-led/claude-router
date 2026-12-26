import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig, resolveRoute } from '../lib/config.mjs';
import { resolveRoutingMode } from '../lib/modes.mjs';
import { SELECTED_AUTO } from '../lib/project-routing.mjs';
import {
  allSetups,
  checkSetups,
  describeSetup,
  readSavedSetups,
  sessionSetup,
  setupHides,
  setupRecord,
  withSetup,
} from '../lib/setups.mjs';
import { draftPatch } from '../lib/ui/model/draft.mjs';
import { eachRow } from './table.mjs';

const load = (setups) => {
  const config = loadConfig({ userFile: { setups } });
  checkSetups(config);
  return config;
};

test('a setup that is no valid routing patch makes the profile file invalid and names itself, never a value', async () => {
  await eachRow(
    [
      { setups: { Cheap: {} }, says: /setups\.Cheap is not a setup name/ },
      { setups: { profile: {} }, says: /setups\.profile is not a setup name/ },
      { setups: { a: 'cost' }, says: /setups\.a must be an object/ },
      { setups: { a: { models: {} } }, says: /setups\.a\.models is not a setting a setup may hold/ },
      { setups: { a: { classifier: 'jev' } }, says: /setups\.a\.classifier is not a setting/ },
      { setups: { a: { consultant: {} } }, says: /setups\.a\.consultant is not a setting/ },
      { setups: { a: { setups: {} } }, says: /setups\.a\.setups is not a setting/ },
      { setups: { a: { mode: 'canary-value' } }, says: /setups\.a: mode must be one of/ },
      { setups: { a: { routes: { high: { model: 'canary-value' } } } }, says: /setups\.a: routes\.high\.model/ },
      { setups: { a: { routes: { high: { effort: 'preset-top' } } } }, says: /setups\.a: routes\.high\.effort/ },
      { setups: { a: { classifiers: { jev: { timeoutMs: 60_000 } } } }, says: /setups\.a: sets classifiers\.jev/ },
    ],
    ({ setups }) => JSON.stringify(setups),
    ({ setups, says }) =>
      assert.throws(
        () => load(setups),
        (error) => says.test(error.message) && !error.message.includes('canary'),
      ),
  );
  assert.deepEqual(Object.keys(load({ deep: { mode: 'quality' }, 'x-2': {} }).setups), ['deep', 'x-2']);
});

const profile = load({ cheap: { mode: 'cost', routes: { high: { model: 'sonnet', effort: 'xhigh' } } } });
const projectOf = (patch) => ({
  base: profile,
  adaptive: { ...profile, autoPolicy: 'episode' },
  preference: {
    record: patch ? { patch } : null,
    config: patch
      ? { ...profile, ...patch, routingEngine: patch.routingEngine === SELECTED_AUTO ? 'auto' : profile.routingEngine }
      : profile,
  },
});

test('a setup goes over the project layers; a saved one of a file name, a gone or an unfit one changes nothing', () => {
  const setups = allSetups(profile.setups, {
    cheap: { mode: 'quality' },
    picked: { routingEngine: SELECTED_AUTO },
    stale: { routes: { high: { model: 'removed' } } },
  });
  assert.deepEqual(Object.keys(setups), ['cheap', 'picked', 'stale']);
  const run = (name, patch) => withSetup(projectOf(patch), setups, name);
  const cheap = run('cheap', { mode: 'balanced', baselineTier: 'medium' }).config;
  assert.deepEqual([cheap.mode, cheap.baselineTier, resolveRoute(cheap, 'high').model], ['cost', 'medium', 'sonnet']);
  const picked = run('picked').config;
  assert.deepEqual([picked.routingEngine, picked.autoPolicy], ['auto', 'episode']);
  assert.equal(run('gone').problem, 'is not defined any more');
  assert.match(run('stale').problem, /does not fit this project: routes\.high\.model/);
  assert.equal(run('stale').config, profile);
});

test('a setup mode sits under the session mode and over the project', () => {
  const layers = { setup: 'cost', preference: 'quality', local: 'quality', profile: 'balanced' };
  assert.deepEqual(resolveRoutingMode(layers), { mode: 'cost', source: 'setup' });
  assert.deepEqual(resolveRoutingMode({ ...layers, session: 'balanced' }), { mode: 'balanced', source: 'session' });
});

test('only an edit of a setting the setup holds is hidden by it', async () => {
  const patch = { routingEngine: 'auto', routes: { high: { effort: 'low' } }, activities: { code: { low: null } } };
  await eachRow(
    [
      { path: ['routingEngine'], hidden: true },
      { path: ['routes', 'high', 'effort'], hidden: true },
      { path: ['routes', 'high', 'model'], hidden: false },
      { path: ['routes', 'low', 'effort'], hidden: false },
      { path: ['activities', 'code', 'low', 'model'], hidden: true },
      { path: ['activityRouting'], hidden: false },
    ],
    ({ path }) => path.join('.'),
    ({ path, hidden }) => assert.equal(setupHides(patch, [{ path }]), hidden),
  );
  assert.equal(setupHides({}, [{ path: ['mode'] }]), false);
});

test('save keeps the overrides, unsaved edits, setup and session mode, later over earlier', () => {
  const view = {
    setup: 'cheap',
    routeDraft: {
      base: { routes: profile.routes, baselineTier: 'low' },
      routes: { ...profile.routes, low: { model: 'sonnet', effort: 'low' } },
      baselineTier: 'low',
    },
    tuning: { downgradeVotes: 3 },
  };
  const overrides = { mode: 'quality', classifier: 'clef', routes: { low: { effort: 'max' } } };
  const changed = draftPatch(overrides, view, profile);
  const { patch, leftOut } = sessionSetup({
    changed,
    setup: profile.setups.cheap,
    mode: 'balanced',
    config: profile,
  });
  assert.deepEqual(patch, {
    mode: 'balanced',
    routes: { low: { model: 'sonnet', effort: 'low' }, high: { model: 'sonnet', effort: 'xhigh' } },
    policy: { downgradeVotes: 3 },
  });
  assert.equal(leftOut, true);
  // A setup that sets one field of a "use the tier's model" cell saves the whole cell, for other projects too.
  for (const [routes, model] of [
    [{}, 'haiku'],
    [{ low: { model: 'opus', effort: 'medium' } }, 'opus'],
  ]) {
    const cell = sessionSetup({
      changed: { routes, activities: { code: { low: null } } },
      setup: { activities: { code: { low: { effort: 'low' } } } },
      config: profile,
    });
    assert.deepEqual(cell.patch.activities.code.low, { model, effort: 'low' });
  }
  assert.equal(
    describeSetup(patch, withSetup(projectOf(), allSetups({}, { a: patch }), 'a').config),
    'mode balanced, low runs Sonnet 5.6 · low, high runs Sonnet 5.6 · xhigh, policy.downgradeVotes',
  );
});

test('a stored record of saved setups is used only when whole and of this profile', async () => {
  const identity = 'a'.repeat(64);
  const good = setupRecord(identity, { a: { mode: 'cost' } });
  await eachRow(
    [
      { value: undefined, names: [], replaceable: true },
      { value: good, names: ['a'], replaceable: true },
      { value: { ...good, identity: 'b'.repeat(64) }, names: [], error: /unverified/, replaceable: false },
      { value: 'junk', names: [], error: /unverified/, replaceable: false },
      { value: { ...good, version: 2 }, names: [], error: /unreadable/, replaceable: true },
      { value: { ...good, setups: { a: { classifier: 'jev' } } }, names: [], error: /unreadable/, replaceable: true },
      { value: { ...good, setups: { profile: {} } }, names: [], error: /unreadable/, replaceable: true },
    ],
    ({ value }) => JSON.stringify(value),
    ({ value, names, error, replaceable }) => {
      const read = readSavedSetups(value, identity);
      assert.deepEqual([Object.keys(read.setups), read.replaceable], [names, replaceable]);
      if (error) assert.match(read.error ?? '', error);
      else assert.equal(read.error, null);
    },
  );
});
