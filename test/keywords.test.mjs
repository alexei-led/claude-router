import assert from 'node:assert/strict';
import test from 'node:test';
import { keywordSent } from '../lib/auto-route.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { REASONS, shortReason } from '../lib/display.mjs';
import { KEYWORDS, keywordEffort, keywordRaises, keywordTier, promptKeyword } from '../lib/keywords.mjs';
import { eachRow } from './table.mjs';

test('a keyword counts only when it opens the prompt', async () =>
  eachRow(
    [
      ['maxthink fix the race', 'maxthink'],
      ['MaxThink fix the race', 'maxthink'],
      ['  \n nothink: rename it', 'nothink'],
      ['highthink, then commit', 'highthink'],
      ['lowthink', 'lowthink'],
      ['morethink? sure', 'morethink'],
      ['lessthink.', 'lessthink'],
      ['please maxthink this', null],
      ['maxthinking about it', null],
      ['maxthink-ish', null],
      ['maxthink_ok', null],
      ['ultrathink fix it', null],
      ['think harder about it', null],
      ['', null],
      [null, null],
    ],
    ([prompt, expected]) => `the prompt ${JSON.stringify(prompt)} opens with keyword ${expected}`,
    async ([prompt, expected]) => {
      assert.equal(promptKeyword(prompt), expected);
    },
  ));

test('each keyword moves the tier as named', async () =>
  eachRow(
    [
      ['maxthink', 'micro', 'high'],
      ['maxthink', 'high', 'high'],
      ['nothink', 'high', 'micro'],
      ['highthink', 'low', 'medium'],
      ['highthink', 'high', 'high'],
      ['lowthink', 'medium', 'low'],
      ['lowthink', 'micro', 'micro'],
      ['morethink', 'medium', 'medium'],
      ['lessthink', 'low', 'low'],
    ],
    ([keyword, from, to]) => `${keyword} moves tier ${from} to ${to}`,
    async ([keyword, from, to]) => {
      assert.equal(keywordTier(keyword, from), to);
    },
  ));

test('the effort keywords step one level and stop at the ends', async () =>
  eachRow(
    [
      ['morethink', 'high', 'xhigh'],
      ['morethink', 'max', 'max'],
      ['lessthink', 'medium', 'low'],
      ['lessthink', 'low', 'low'],
      ['maxthink', 'high', 'high'],
      ['morethink', null, null],
      ['morethink', 2, 2],
    ],
    ([keyword, effort, expected]) => `${keyword} sends effort ${effort} on Opus as ${expected}`,
    async ([keyword, effort, expected]) => {
      assert.equal(keywordEffort(DEFAULTS, keyword, 'opus', effort), expected);
    },
  ));

test('morethink skips an effort level the model does not list', () => {
  const config = {
    ...DEFAULTS,
    models: { ...DEFAULTS.models, opus: { ...DEFAULTS.models.opus, efforts: ['low', 'max'] } },
  };
  assert.equal(keywordEffort(config, 'morethink', 'opus', 'low'), 'max');
});

test('the up keywords raise and the down keywords lower', () => {
  assert.deepEqual(Object.keys(KEYWORDS).filter(keywordRaises), ['morethink', 'highthink', 'maxthink']);
});

test('the band and /router name an up or down keyword turn', async () =>
  eachRow(
    [
      ['maxthink', '↑ maxthink'],
      ['morethink', '↑ morethink'],
      ['nothink', '↓ nothink'],
      ['lessthink', '↓ lessthink'],
    ],
    ([keyword, band]) => `the band says ${band} for a ${keyword} turn, and /router says why`,
    async ([keyword, band]) => {
      assert.equal(shortReason(keyword, null), band);
      assert.match(REASONS[keyword], new RegExp(`^${keyword} in the prompt: .+ for this turn$`));
    },
  ));

const candidate = (effort, eligible) => ({ route: { model: 'opus', effort }, eligible });
test('with Auto, a moved route is sent only when the cash cap allows it', async () =>
  eachRow(
    [
      ['an eligible moved route is sent', [candidate('medium', true), candidate('high', true)], 'high'],
      [
        'a moved route the cash cap rejected keeps the selected one',
        [candidate('medium', true), candidate('high', false)],
        'medium',
      ],
    ],
    ([name]) => `with Auto, ${name}`,
    async ([, candidates, expected]) => {
      assert.equal(
        keywordSent(DEFAULTS, 'morethink', { model: 'opus', effort: 'medium' }, candidates).effort,
        expected,
      );
    },
  ));
