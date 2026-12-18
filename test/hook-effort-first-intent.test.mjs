import assert from 'node:assert/strict';
import test from 'node:test';
import { answering, CONFIG, drain, harness, JEV_KEY, press, start, step } from './harness.mjs';
import { jevResponse } from './helpers.mjs';

const command = (h, args) => h.event('command.run', { command: 'router', args });
const turn = (h, turnId) => h.event('turn.start', { turnId, text: 'Next' });
const config = JSON.stringify({
  routingEngine: 'auto',
  autoPolicy: 'effort-first',
  models: { haiku: { capability: { medium: 1 } } },
  policy: { reviewEveryRequests: 0 },
});

function fixture(previous) {
  const h = harness(JEV_KEY, previous?.preferences, previous?.state);
  h.files.set(CONFIG, config);
  answering(h, jevResponse('low', { low: 1 }));
  return h;
}

for (const choice of ['pin high', 'effort up']) {
  for (const failure of ['reject', 'throw']) {
    test(`a view that fails to clear (${failure}) on dispatch cannot reapply ${choice} after reload`, async () => {
      const h = fixture();
      await start(h);
      await drain(h.step(step));
      await h.event('turn.complete', { turnId: 't1' });
      await command(h, choice);
      await turn(h, 'chosen');
      const { set } = h.$.state;
      let rejected = false;
      h.$.state.set = async (ref, value, options) => {
        if (ref.key === 'view' && !value.pendingPin && !value.pendingEffort) {
          if (failure === 'throw' && !rejected) {
            rejected = true;
            throw new Error('synthetic');
          }
          return { isSet: false, version: 0 };
        }
        return set(ref, value, options);
      };
      await drain(h.step({ ...step, turnId: 'chosen' }));
      assert.equal(h.requests.length, 2);
      assert.equal(h.loop().decision.pinned, true);
      assert.equal(h.view().pendingPin ?? h.view().pendingEffort?.effort, 'high');
      const next = fixture(h);
      const calls = answering(next, jevResponse('low', { low: 1 }));
      await next.event('session.start', { cwd: '/fixture' });
      assert.ok(!next.view().pendingPin && !next.view().pendingEffort);
      await turn(next, 'ordinary');
      await drain(next.step({ ...step, turnId: 'ordinary' }));
      assert.equal(calls.length, 1);
      assert.equal(next.loop().decision.pinned, false);
      assert.equal(next.requests[0].model, step.model);
      assert.equal(next.requests[0].effort, step.effort);
      // A new identical command is not the old one, even after another reload.
      await command(next, choice);
      const again = fixture(next);
      await turn(again, 'new');
      await drain(again.step({ ...step, turnId: 'new' }));
      assert.equal(again.loop().decision.pinned, true);
      assert.equal(again.requests.length, 1);
      assert.ok(!again.view().pendingPin && !again.view().pendingEffort);
    });
  }
}

test('a newer identical pin queued while the previous one is reserved survives reload', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  let queued = false;
  h.$.state.set = async (ref, value, options) => {
    const saved = await set(ref, value, options);
    if (!queued && ref.id === 'main') {
      queued = true;
      await command(h, 'pin high');
    }
    return saved;
  };
  await drain(h.step(step));
  assert.equal(queued, true);
  assert.equal(h.loop().decision.pinned, true);
  assert.equal(h.view().pendingPin, 'high');
  const next = fixture(h);
  await turn(next, 'new');
  await drain(next.step({ ...step, turnId: 'new' }));
  assert.equal(next.loop().decision.pinned, true);
  assert.equal(next.view().pendingPin, null);
});

for (const action of ['replace', 'unpin', 'cancel effort', 'off']) {
  test(`a lost view mirror after ${action} cannot resurrect an older command on reload`, async () => {
    const h = fixture();
    await start(h);
    await drain(h.step(step));
    await h.event('turn.complete', { turnId: step.turnId });
    await command(h, action === 'cancel effort' ? 'effort up' : 'pin high');
    const { set } = h.$.state;
    h.$.state.set = async (ref, value, options) =>
      ref.key === 'view' ? { isSet: false, version: 0 } : set(ref, value, options);
    if (action === 'unpin') await press(h, 'pin', 'none');
    else if (action === 'off') {
      await command(h, 'off');
      await command(h, 'on');
    } else {
      const response = await command(h, action === 'replace' ? 'pin low' : 'effort cancel');
      if (action === 'replace') assert.match(response.text, /not.*queued/i);
    }
    assert.equal(h.view().pendingPin ?? h.view().pendingEffort?.effort, 'high');
    const next = fixture(h);
    await next.event('session.start', { cwd: '/fixture' });
    assert.ok(!next.view().pendingPin && !next.view().pendingEffort);
    await turn(next, 'ordinary');
    await drain(next.step({ ...step, turnId: 'ordinary' }));
    assert.equal(next.loop().decision.pinned, false);
  });
}

test('the authorized loop also retires an intent if both the receipt and the view update fail', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.id === 'intent' || (ref.key === 'view' && !value.pendingPin)
      ? { isSet: false, version: 0 }
      : set(ref, value, options);
  await drain(h.step(step));
  assert.equal(h.loop().decision.pinned, true);
  assert.equal(h.view().pendingPin, 'high');
  const next = fixture(h);
  await turn(next, 'next');
  await drain(next.step({ ...step, turnId: 'next' }));
  assert.equal(next.loop().decision.pinned, false);
  assert.equal(next.view().pendingPin, null);
});

for (const action of ['pin high', 'effort up']) {
  test(`an unavailable intent slot cannot acknowledge or queue ${action}`, async () => {
    const h = fixture();
    await start(h);
    await drain(h.step(step));
    const { set } = h.$.state;
    h.$.state.set = async (ref, value, options) => (ref.id === 'intent' ? { isSet: false } : set(ref, value, options));
    assert.match((await command(h, action)).text, /not.*queued/i);
    assert.ok(!h.view().pendingPin && !h.view().pendingEffort);
  });
}

test('a slower queue acknowledgement cannot replace a newer command', async () => {
  const h = fixture();
  await start(h);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) => {
    const saved = await set(ref, value, options);
    if (ref.id === 'intent' && value === true && saved.version === 1) {
      entered.resolve();
      await release.promise;
    }
    return saved;
  };
  const older = command(h, 'pin high');
  await entered.promise;
  await command(h, 'pin low');
  release.resolve();
  await older;
  assert.equal(h.view().pendingPin, 'low');
  await drain(h.step(step));
  assert.equal(h.loop().decision.requestedPin, 'low');
});

test('a failed decision log does not requeue a dispatched pin in the same module', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { log } = h.$.ui;
  h.$.ui.log = (message) => {
    if (message.startsWith('router decision ')) throw new Error('log unavailable');
    log(message);
  };
  await drain(h.step(step));
  assert.equal(h.requests.length, 1);
  assert.equal(h.loop().decision.pinned, true);
  assert.equal(h.view().pendingPin, null);
  h.$.ui.log = log;
  await turn(h, 'next');
  await drain(h.step({ ...step, turnId: 'next' }));
  assert.equal(h.loop().decision.pinned, false);
});

test('a failed command payload write cannot acknowledge a replacement', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) =>
    ref.key === 'view' ? { isSet: false, version: 0 } : set(ref, value, options);
  assert.match((await command(h, 'pin low')).text, /not.*queued/i);
});

for (const id of ['intent', 'main']) {
  test(`a transient ${id} read failure does not erase a queued pin`, async () => {
    const h = fixture();
    await start(h);
    await command(h, 'pin high');
    const next = fixture(h);
    const { get } = next.$.state;
    let failed = false;
    next.$.state.get = (ref) => {
      if (!failed && ref.id === id) {
        failed = true;
        return Promise.reject(new Error('temporary'));
      }
      return get(ref);
    };
    await next.event('session.start', { cwd: '/fixture' });
    assert.equal(failed, true);
    await turn(next, 'next');
    await drain(next.step({ ...step, turnId: 'next' }));
    assert.equal(next.loop().decision.pinned, true);
  });
}

test('a synchronous receipt retirement failure does not reapply a dispatched pin', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  h.$.state.set = (ref, value, options) => {
    if (ref.id === 'intent' && value === false) throw new Error('temporary');
    return set(ref, value, options);
  };
  await drain(h.step(step));
  await turn(h, 'next');
  await drain(h.step({ ...step, turnId: 'next' }));
  assert.equal(h.loop().decision.pinned, false);
});

test('a delayed queue acknowledgement cannot cross clear', async () => {
  const h = fixture();
  await start(h);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) => {
    const saved = await set(ref, value, options);
    if (ref.id === 'intent' && value === true) {
      entered.resolve();
      await release.promise;
    }
    return saved;
  };
  const queued = command(h, 'pin high');
  await entered.promise;
  await h.event('session.end', { reason: 'clear' });
  release.resolve();
  assert.match((await queued).text, /not.*queued/i);
  await turn(h, 'next');
  await drain(h.step({ ...step, turnId: 'next' }));
  assert.equal(h.loop().decision.pinned, false);
});

test('a late older view write cannot erase an acknowledged newer pin', async () => {
  const h = fixture();
  await start(h);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { set } = h.$.state;
  h.$.state.set = async (ref, value, options) => {
    if (ref.key === 'view' && value.pendingPin === 'high') {
      entered.resolve();
      await release.promise;
    }
    return set(ref, value, options);
  };
  const old = command(h, 'pin high');
  await entered.promise;
  assert.match((await command(h, 'pin low')).text, /low pinned/);
  release.resolve();
  assert.match((await old).text, /not.*queued/i);
  const next = fixture(h);
  await next.event('session.start', { cwd: '/fixture' });
  await turn(next, 'next');
  await drain(next.step({ ...step, turnId: 'next' }));
  assert.equal(next.loop().decision.requestedPin, 'low');
});

test('an unreadable receipt does not replay a dispatched pin after reload', async () => {
  const h = fixture();
  await start(h);
  await command(h, 'pin high');
  const { set } = h.$.state;
  h.$.state.set = (ref, value, options) => {
    if (ref.id === 'intent' && value === false) throw new Error('temporary');
    if (ref.key === 'view' && !value.pendingPin) return Promise.resolve({ isSet: false });
    return set(ref, value, options);
  };
  await drain(h.step(step));
  const next = fixture(h);
  const { get } = next.$.state;
  let failed = false;
  next.$.state.get = (ref) => {
    if (!failed && ref.id === 'intent') {
      failed = true;
      return Promise.reject(new Error('temporary'));
    }
    return get(ref);
  };
  await next.event('session.start', { cwd: '/fixture' });
  await turn(next, 'next');
  await drain(next.step({ ...step, turnId: 'next' }));
  assert.equal(next.loop().decision.pinned, false);
});

for (const id of ['intent', 'main']) {
  test(`a transient ${id} read failure preserves a queued effort change`, async () => {
    const h = fixture();
    await start(h);
    await drain(h.step(step));
    await h.event('turn.complete', { turnId: 't1' });
    await command(h, 'effort up');
    const next = fixture(h);
    const { get } = next.$.state;
    let failed = false;
    next.$.state.get = (ref) => {
      if (!failed && ref.id === id) {
        failed = true;
        return Promise.reject(new Error('temporary'));
      }
      return get(ref);
    };
    await next.event('session.start', { cwd: '/fixture' });
    await turn(next, 'next');
    await drain(next.step({ ...step, turnId: 'next' }));
    assert.equal(next.loop().decision.pinned, true);
    assert.equal(next.requests[0].effort, 'high');
  });
}

test('a command whose payload write is still pending cannot be applied', async () => {
  const h = fixture();
  await start(h);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const { set } = h.$.state;
  let waiting = true;
  h.$.state.set = async (ref, value, options) => {
    if (waiting && ref.key === 'view' && value.pendingPin === 'high') {
      waiting = false;
      entered.resolve();
      await release.promise;
      return { isSet: false };
    }
    return set(ref, value, options);
  };
  const queued = command(h, 'pin high');
  await entered.promise;
  await drain(h.step(step));
  release.resolve();
  assert.match((await queued).text, /not.*queued/i);
  assert.equal(h.loop().decision.pinned, false);
});
