import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buttonAt, main, promptText, settled, working } from '../scripts/live.mjs';

const BORDER = '─'.repeat(20);

test('the prompt is read from the box, not from an earlier turn or the command menu', () => {
  const screen = `❯ first turn\n⏺ ok\n  ❯ /router   Open the pane\n${BORDER}\n❯ /router\n${BORDER}\n  -- INSERT --`;
  assert.equal(promptText(screen), '/router');
});

test('a prompt that wraps reads as one line', () => {
  assert.equal(promptText(`${BORDER}\n❯ reply with\n  the word ok\n${BORDER}`), 'reply with the word ok');
});

test('an empty box and a screen without a box both read as no prompt', () => {
  assert.equal(promptText(`${BORDER}\n❯ \n${BORDER}`), '');
  assert.equal(promptText('starting'), '');
});

test('a button is found at its own cell, counting characters and not bytes', () => {
  assert.deepEqual(buttonAt('x\n ▂▄│[ Now ] [ Routes ]', 'Routes'), { row: 2, col: 15 });
  assert.equal(buttonAt('[ Now ]', 'Usage'), undefined);
});

test('only the events that Router from this checkout handled are counted', () => {
  const log = [
    'hooks module router@inline, crew-net@crew-net turn.complete settled in 2ms',
    'hooks module crew-net@crew-net turn.complete settled in 2ms',
    'hooks module router@inline turn.start settled in 2ms',
  ].join('\n');
  assert.equal(settled(log, 'turn.complete'), 1);
});

test('a turn still works while its spinner counts, whatever its subagents finished', () => {
  assert.equal(working('⏺ Explore(find it)\n✢ Metamorphosing… (4s · ↓ 90 tokens)\n❯ '), true);
  assert.equal(working('✳ Philosophizing… (1m 12s · ↓ 91 tokens)\n❯ '), true);
  assert.equal(working('✻ Polishing… (running UserPromptSubmit hooks… 2/3 · 18s · ↓ 622 tokens)\n❯ '), true);
  assert.equal(working('⏺ Listed 3 files… (ctrl+o to expand)\n❯ '), false);
  assert.equal(working('⏺ Done\n✻ Cooked for 43s · done 10:47 AM\n❯ '), false);
});

test('an unknown step prints the usage and starts nothing', async () => {
  assert.equal(await main([]), 2);
  assert.equal(await main(['toString']), 2);
});

// Stands in for agtermctl: notes each call, and `session new` writes the log line that `start` waits for.
const FAKE_AGTERM = `#!/usr/bin/env node
const { appendFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n');
if (args[1] === 'text') console.log('❯ /router\\n───');
if (args[1] === 'new') {
  writeFileSync(process.env.HOME + '/.cache/router-live/debug.log', 'router@inline session.start settled');
  console.log('sid');
}
`;

test('every agtermctl call names the socket and the window the session was made in', { timeout: 30_000 }, () => {
  const home = mkdtempSync(join(tmpdir(), 'router-live-'));
  try {
    writeFileSync(join(home, 'agtermctl'), FAKE_AGTERM);
    chmodSync(join(home, 'agtermctl'), 0o755);
    const calls = join(home, 'calls');
    const env = { ...process.env, HOME: home, PATH: `${home}${delimiter}${process.env.PATH}`, CALLS: calls };
    const live = (window, ...args) =>
      execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/live.mjs', import.meta.url)), ...args], {
        env: { ...env, AGTERM_SOCKET: '/tmp/agterm.sock', AGTERM_WINDOW_ID: window },
        stdio: 'pipe',
      });
    live('made-here', 'start');
    live('another', 'say', '/router');
    const made = readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse);
    assert.ok(made.some((args) => args[1] === 'type'));
    for (const args of made)
      assert.deepEqual(args.slice(2, 6), ['--socket', '/tmp/agterm.sock', '--window', 'made-here'], args.join(' '));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
