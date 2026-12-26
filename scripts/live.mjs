// Drives a real Claude Code session in agterm that runs Router from this checkout (.agents/skills/live-check).
//   npm run live -- start [claude args]   opens a background session on a copy of the plugin, on Haiku
//   npm run live -- say "<text>"          types a prompt or a command, sends it, waits for the turn, prints the screen
//   npm run live -- click "<label>"       clicks the button `[ label ]`
//   npm run live -- screen                prints the screen
//   npm run live -- stop                  ends the session and deletes the plugin copy
// One session at a time. The copy keeps the engine's tsconfig.json write out of the repository.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// A fixed place, so Claude Code asks for trust in the project folder once, not in every test.
const HOME = join(homedir(), '.cache', 'router-live');
const PLUGIN = join(HOME, 'plugin');
const PROJECT = join(HOME, 'project');
const LOG = join(HOME, 'debug.log');
const SESSION = join(HOME, 'session');
const LAUNCH = join(HOME, 'launch.sh');
const SHIPPED = ['.claude-plugin', 'hooks', 'lib', 'types', 'package.json'];
const START_MS = 60_000;
const TURN_MS = 180_000;

/** The text in the prompt box: after the last `❯`, up to the box's border. Wrapped lines are joined. */
export function promptText(screen) {
  const lines = screen.split('\n');
  const at = lines.findLastIndex((line) => line.startsWith('❯'));
  if (at < 0) return '';
  const end = lines.findIndex((line, i) => i > at && line.startsWith('─'));
  return squash(lines.slice(at, end < 0 ? at + 1 : end).join(' ')).replace(/^❯ ?/, '');
}

const squash = (text) => text.replace(/\s+/g, ' ').trim();

/** The 1-based cell in the middle of the first `[ label ]`, or undefined. */
export function buttonAt(screen, label) {
  const lines = screen.split('\n');
  const row = lines.findIndex((line) => line.includes(`[ ${label} ]`));
  if (row < 0) return undefined;
  const before = lines[row].slice(0, lines[row].indexOf(`[ ${label} ]`));
  return { row: row + 1, col: [...before].length + 3 };
}

/** How many times Router finished handling `event`, from the text of a Claude Code debug log. */
export const settled = (log, event) =>
  log.split('\n').filter((line) => line.includes('router@inline') && line.includes(` ${event} settled`)).length;

/** Whether the screen shows a spinner with its time: `✢ Metamorphosing… (4s · ↓ 90 tokens)`, or hooks before the time. */
export const working = (screen) => /… \([^)\n]*\b\d+s\b/.test(screen);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// `agtermctl` never reads AGTERM_SOCKET, and without `--window` it looks in the frontmost window, which the person may
// have changed since `start`. Both go before the arguments, so never after a `--`.
function agterm(window, noun, verb, ...args) {
  const socket = process.env.AGTERM_SOCKET;
  const named = [...(socket ? ['--socket', socket] : []), ...(window ? ['--window', window] : [])];
  return execFileSync('agtermctl', [noun, verb, ...named, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}
const activeWindow = () =>
  JSON.parse(agterm(undefined, 'window', 'list', '--json')).result.windows.find((window) => window.active)?.id;
// The session id and the window it was made in, one per line.
function session() {
  if (!existsSync(SESSION)) throw new Error('no live session; run: npm run live -- start');
  const [id, window] = readFileSync(SESSION, 'utf8').split('\n');
  return { id, window };
}
function onSession(verb, ...args) {
  const { id, window } = session();
  return agterm(window, 'session', verb, '--target', id, ...args);
}
const screen = () => onSession('text');
const type = (text) => onSession('type', '--', text);
const log = () => (existsSync(LOG) ? readFileSync(LOG, 'utf8') : '');
const show = () => console.log(screen().replace(/\n\s*(?=\n)/g, ''));

async function until(done, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (done()) return;
  throw new Error(`${what} did not happen in ${ms / 1000} s. Screen:\n${screen()}`);
}

function running() {
  try {
    screen();
    return true;
  } catch {
    return false;
  }
}

async function start(args) {
  if (running())
    throw new Error(`session ${session().id} is still open, maybe from another checkout: stop it only if it is yours`);
  rmSync(PLUGIN, { recursive: true, force: true });
  rmSync(LOG, { force: true });
  mkdirSync(PROJECT, { recursive: true });
  const files = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard', '--', ...SHIPPED], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  for (const file of files.split('\0').filter((name) => name !== '' && existsSync(join(ROOT, name)))) {
    mkdirSync(join(PLUGIN, dirname(file)), { recursive: true });
    cpSync(join(ROOT, file), join(PLUGIN, file));
  }
  const settings = JSON.stringify({ enabledPlugins: { 'router@alexei-led-claude-router': false } });
  const command = ['claude', '--plugin-dir', PLUGIN, '--settings', settings, '--debug-file', LOG, '--model', 'haiku'];
  const quoted = [...command, ...args].map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(' ');
  writeFileSync(LAUNCH, `#!/bin/sh\ncd '${PROJECT}' && exec ${quoted}\n`);
  chmodSync(LAUNCH, 0o755);
  const window = process.env.AGTERM_WINDOW_ID || activeWindow();
  const id = agterm(
    window,
    'session',
    'new',
    '--no-select',
    '--name',
    'router-live',
    '--cwd',
    PROJECT,
    '--command',
    LAUNCH,
  );
  writeFileSync(SESSION, [id, window].join('\n'));
  let asked = false;
  await until(
    () => {
      if (!asked && /trust this folder/i.test(screen())) {
        asked = true;
        console.log('live: a person must accept folder trust in the agterm session "router-live".');
      }
      return settled(log(), 'session.start') > 0 && screen().includes('❯');
    },
    START_MS,
    'the session start',
  );
  console.log(`live: session ${id}, debug log ${LOG}`);
  show();
}

async function say(text) {
  if (!text) throw new Error('say needs the text to send.');
  const turns = settled(log(), 'turn.complete');
  type(text);
  // Enter goes out only when the box holds exactly this text: leftover input was once sent as a real turn.
  try {
    await until(() => promptText(screen()) === squash(text), 5000, 'the typed prompt');
  } catch (error) {
    throw new Error(`${error.message}\nNothing was sent. Clear the prompt, or stop and start again.`);
  }
  type('\r');
  if (text.startsWith('/')) await sleep(1500);
  // A subagent's end is logged as the turn's is, and only the spinner tells that the turn goes on.
  else await until(() => settled(log(), 'turn.complete') > turns && !working(screen()), TURN_MS, 'the end of the turn');
  show();
}

async function click(label) {
  const cell = buttonAt(screen(), label);
  if (!cell) throw new Error(`no button "[ ${label} ]" on the screen.`);
  type(`\x1b[<0;${cell.col};${cell.row}M\x1b[<0;${cell.col};${cell.row}m`);
  await sleep(1000);
  show();
}

function stop() {
  if (running()) onSession('close');
  // The log stays for reading; the next start replaces it. Claude Code's store for --plugin-dir copies of Router is
  // shared with other checkouts, so it stays too.
  for (const path of [PLUGIN, SESSION, LAUNCH]) rmSync(path, { recursive: true, force: true });
  console.log(`live: stopped. The debug log stays at ${LOG}`);
}

export async function main([step, ...args]) {
  const steps = { start: () => start(args), say: () => say(args[0]), click: () => click(args[0]), screen: show, stop };
  if (!Object.hasOwn(steps, step ?? '')) {
    console.error('usage: npm run live -- start [claude args] | say "<text>" | click "<label>" | screen | stop');
    return 2;
  }
  try {
    await steps[step]();
    return 0;
  } catch (error) {
    console.error(`live: ${error.message}`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
