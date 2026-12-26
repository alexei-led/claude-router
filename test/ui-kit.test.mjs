// What the renderers draw with: tone colours, the terminal's session strip and its word wrapping and clipping.
import assert from 'node:assert/strict';
import test from 'node:test';
import { kit } from '../lib/ui/terminal/kit.mjs';
import { clip, dimLines, pack } from '../lib/ui/terminal/wrap.mjs';
import {
  GRAPHICAL_MODEL,
  GRAPHICAL_PENDING,
  GRAPHICAL_TONE,
  svgColor,
  TIER_COLOR,
  toneColor,
} from '../lib/ui/tokens.mjs';
import { ELEMENTS, texts } from './harness.mjs';

// WCAG 2.x relative luminance and contrast ratio.
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('every graphical hex, in text, meters and Svg, reads at 3:1 on a white and a dark ground', () => {
  const tiers = Object.keys(TIER_COLOR).map((tier) => `tier:${tier}`);
  const families = Object.keys(GRAPHICAL_MODEL).map((family) => `model:${family}`);
  const tones = ['primary', 'muted', 'accent', 'success', 'warning', 'danger', 'activity'];
  const colors = Object.fromEntries([
    ...[...tones, ...tiers, ...families].map((tone) => [`svg ${tone}`, svgColor(/** @type {any} */ (tone))]),
    ...[...tiers, ...families].map((tone) => [tone, toneColor(/** @type {any} */ (tone), 'desktop')]),
    ['activity', GRAPHICAL_TONE.activity],
    ['pending', GRAPHICAL_PENDING],
  ]);
  const faint = Object.entries(colors).filter(
    ([, color]) => !/^#[0-9a-f]{6}$/i.test(color) || contrast(color, '#ffffff') < 3 || contrast(color, '#1f1f1f') < 3,
  );
  assert.deepEqual(faint, []);
  for (const tone of Object.keys(GRAPHICAL_TONE))
    assert.ok(toneColor(tone, 'desktop') && toneColor(tone, 'terminal'), tone);
});

test('an Svg draws a tone it has no hex for, a tier or a model family included, in the accent', () => {
  const accent = svgColor('accent');
  for (const tone of ['danger', 'tier:none', 'model:gemini'])
    assert.equal(svgColor(/** @type {any} */ (tone)), accent, tone);
});

// The session strip as the terminal's two rows.
const ui = kit(ELEMENTS);
const stripText = (strip, opts) => texts({ type: 'Box', props: { children: ui.stripRows(strip, opts) } });

test('stripRows merges cells to fit the columns and says how many replies each holds', () => {
  const cells = Array.from({ length: 40 }, () => ({ low: 1 }));
  const words = stripText({ per: 1, cells }, { columns: 30, now: 0 });
  assert.ok(words.some((t) => /^ {2}\d+ replies per cell$/.test(t)));
  assert.deepEqual(ui.stripRows(null, { columns: 80, now: 0 }), []);
});

test('stripRows says since when the strip restarted after the session began', () => {
  const from = new Date(2026, 9, 13, 12, 5).getTime();
  const strip = { per: 1, cells: [{ low: 1 }], from };
  const clock = new Date(from).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const opts = { columns: 80, now: from + 1000 };
  assert.ok(stripText(strip, { ...opts, since: from - 60000 }).includes(`  since ${clock}`));
  for (const since of [from, undefined]) assert.ok(!stripText(strip, { ...opts, since }).some((t) => /since/.test(t)));
});

test('pack fills a line to its width, keeps a wider word whole and joins with each piece’s joiner', () => {
  const words = (text) => text.split(' ').map((word) => /** @type {[string, string]} */ ([word, ' ']));
  for (const [pieces, width, indent, expected] of [
    [words('aa bb cc'), 8, '', ['aa bb cc']],
    [words('aa bb cc'), 7, '', ['aa bb', 'cc']],
    [words('aa bb cc'), 4, '', ['aa', 'bb', 'cc']],
    [words('aa bb cc'), 6, '  ', ['  aa', '  bb', '  cc']],
    [words('aa bb cc'), 7, '  ', ['  aa bb', '  cc']],
    [words('ab abcdefghij cd'), 6, '', ['ab', 'abcdefghij', 'cd']],
    [words('abcdefghij'), 4, '  ', ['  abcdefghij']],
    [
      [
        ['a', '-'],
        ['b', ' '],
        ['c', ''],
      ],
      9,
      '',
      ['a-b c'],
    ],
    [[], 10, '  ', []],
    [[['', '']], 10, '  ', []],
  ])
    assert.deepEqual(pack(pieces, width, indent), expected, `${pieces} / ${width} / "${indent}"`);
});

test('dimLines wraps and dims to the columns, keeping the indent, and leaves one line without a width', () => {
  const dim = { dim: (text) => `dim:${text}` };
  for (const [text, columns, expected] of [
    ['aa bb cc', 5, ['dim:aa bb', 'dim:cc']],
    ['  aa bb cc', 7, ['dim:  aa bb', 'dim:  cc']],
    ['abcdefghij kl', 4, ['dim:abcdefghij', 'dim:kl']],
    ['', 10, []],
    ['  aa bb cc', null, ['dim:  aa bb cc']],
    ['  aa bb cc', Number.NaN, ['dim:  aa bb cc']],
    ['  aa bb cc', Number.POSITIVE_INFINITY, ['dim:  aa bb cc']],
  ])
    assert.deepEqual(dimLines(dim, text, columns), expected, `"${text}" / ${columns}`);
});

test('clip cuts to the width with an ellipsis and leaves what fits', () => {
  for (const [text, width, expected] of [
    ['abc', 3, 'abc'],
    ['abcd', 3, 'ab…'],
    ['', 3, ''],
    ['abcd', 1, '…'],
    ['abcd', 0, '…'],
  ])
    assert.equal(clip(text, width), expected, `"${text}" / ${width}`);
});
