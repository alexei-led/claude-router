// Set up and Edit on a graphical surface, which cannot open `/plugin configure`'s dialog: the pane shows how to add the
// credentials from a terminal instead. The terminal still opens the dialog.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { DEFAULTS, loadConfig } from '../lib/config.mjs';
import { pluginIdOf } from '../lib/display.mjs';
import { keyHelpOf } from '../lib/ui/model/frame.mjs';
import { controls, drain, duplicates, find, harness, start, step, texts } from './harness.mjs';
import { eachRow } from './table.mjs';

const ID = 'router@router-preview';
const SEPARATOR = '--next-command--';

const CACHE = '/Users/me/.claude/plugins/cache';
const FOLDER = { name: 'router', root: '/work/claude-router' };

test('the plugin id is name@marketplace for an installed plugin, else its name', async () =>
  eachRow(
    [
      ['a preview marketplace', { name: 'router', root: `${CACHE}/router-preview/router/1.24.0` }, ID],
      [
        'a release marketplace',
        { name: 'router', root: `${CACHE}/alexei-led-claude-router/router/1.24.0` },
        'router@alexei-led-claude-router',
      ],
      ['a folder install', FOLDER, 'router'],
      ['no root', { name: 'router', root: undefined }, 'router'],
    ],
    ([name]) => `the plugin id of ${name} is name@marketplace for an installed plugin, else its name`,
    async ([, plugin, expected]) => {
      assert.equal(pluginIdOf(plugin), expected);
    },
  ));

test("a folder install takes its id from the settings' enabledPlugins", async () =>
  eachRow(
    [
      ['one key naming it', FOLDER, { [ID]: true, 'other@x': true }, ID],
      // `--plugin-dir` loads are `@inline`, which the CLI cannot configure.
      ['an inline key beside one', FOLDER, { 'router@inline': true, [ID]: true }, ID],
      ['a disabled earlier install', FOLDER, { 'router@alexei-led-claude-router': false, [ID]: true }, ID],
      ['non-boolean values around a truthy one', FOLDER, { 'router@a': null, 'router@b': ['x'] }, 'router@b'],
      ['no enabled candidate', FOLDER, { 'router@a': false, 'router@b': false }, 'router'],
      ['two enabled candidates', FOLDER, { 'router@a': true, 'router@b': true }, 'router'],
      ['empty settings', FOLDER, {}, 'router'],
      ['no settings', FOLDER, null, 'router'],
      // Anything but word characters, dots, @ and - falls back to the name: nothing to quote in the command.
      ['a key with shell syntax', FOLDER, { "router@x'; rm -rf ~": true }, 'router'],
      [
        'a marketplace folder with a space',
        { name: 'router', root: '/h/.claude/plugins/cache/a b/router/1' },
        undefined,
        'router',
      ],
    ],
    ([name]) => `a folder install takes its id from settings’ enabledPlugins: ${name}`,
    async ([, plugin, enabled, expected]) => {
      assert.equal(pluginIdOf(plugin, enabled), expected);
    },
  ));

test('the key help adds a line on the full name only when the id has no marketplace', () => {
  assert.equal(keyHelpOf(DEFAULTS, 'jev', ID).note, null);
  assert.equal(
    keyHelpOf(DEFAULTS, 'jev', 'router').note,
    'If the command says the plugin is not found, use the full name shown by /plugin (name@marketplace).',
  );
});

test('an edit says Change instead of Add', () => {
  assert.equal(keyHelpOf(DEFAULTS, 'jev', ID, { edit: true }).title, 'Change the Jev key');
  assert.equal(keyHelpOf(DEFAULTS, 'openai', ID, { edit: true }).title, 'Change the OpenAI key');
  assert.equal(keyHelpOf(DEFAULTS, 'clef', ID, { edit: true }).title, 'Change the Cloudflare token and account ID');
});

test('the key help names each option the classifier reads, hides the secret and saves through --values-stdin', () => {
  const jev = keyHelpOf(DEFAULTS, 'jev', ID);
  assert.equal(jev.title, 'Add the Jev key');
  assert.equal(
    jev.command,
    `read -rs "K?Jev key: " && printf '{"typesafe_api_key":"%s"}' "$K" | claude plugin configure ${ID} --values-stdin; echo; unset K`,
  );
  const openai = keyHelpOf(DEFAULTS, 'openai', ID);
  assert.equal(openai.title, 'Add the OpenAI key');
  assert.match(openai.command, /^read -rs "K\?OpenAI key: " && printf '\{"openai_api_key":"%s"\}' "\$K" \| /);
  const clef = keyHelpOf(DEFAULTS, 'clef-flash', ID);
  assert.equal(clef.title, 'Add the Cloudflare token and account ID');
  assert.equal(
    clef.command,
    `read -rs "K?Cloudflare token: " && echo && read -r "A?Cloudflare account ID: " && printf '{"cloudflare_api_token":"%s","cloudflare_account_id":"%s"}' "$K" "$A" | claude plugin configure ${ID} --values-stdin; echo; unset K A`,
  );
  const joey = keyHelpOf(DEFAULTS, 'valar-joey', ID);
  const elephant = keyHelpOf(DEFAULTS, 'valar-elephant', ID);
  assert.equal(joey.title, 'Add the Valar Joey key');
  assert.equal(elephant.title, 'Add the Valar Elephant key');
  assert.equal(joey.command, elephant.command);
  assert.equal(
    joey.command,
    `read -rs "K?Valar API key: " && printf '{"valar_api_key":"%s"}' "$K" | claude plugin configure ${ID} --values-stdin; echo; unset K`,
  );
  for (const help of [jev, openai, clef, joey, elephant]) {
    assert.equal(help.alternative, `Or run claude in a terminal and type /plugin configure ${ID}`);
    assert.equal(help.reload, 'Then run /reload-plugins and press Done.');
    assert.doesNotMatch(JSON.stringify(help), /undefined|NaN/);
  }
  assert.equal(keyHelpOf(DEFAULTS, 'ollama', ID), null);
  assert.equal(keyHelpOf(DEFAULTS, 'nope', ID), null);
});

test('key help hides input for an endpoint placeholder without a bearer key', async () =>
  eachRow(
    [
      ['typesafe_api_key', 'Jev key'],
      ['cloudflare_api_token', 'Cloudflare token'],
      ['openai_api_key', 'OpenAI key'],
      ['valar_api_key', 'Valar API key'],
    ],
    ([option]) => `key help hides input for a ${option} endpoint placeholder without a bearer key`,
    async ([option, prompt]) => {
      const config = loadConfig({
        userFile: {
          classifiers: {
            custom: {
              label: 'Custom',
              model: 'decision',
              timeoutMs: 3000,
              endpoint: `https://example.test/{${option}}`,
              keyOption: null,
            },
          },
        },
      });
      assert.ok(keyHelpOf(config, 'custom', ID).command.startsWith(`read -rs "K?${prompt}: "`));
    },
  ));

test('key help hides an account ID when the classifier uses it as a bearer', () => {
  const config = loadConfig({ userFile: { classifiers: { jev: { keyOption: 'cloudflare_account_id' } } } });
  assert.ok(keyHelpOf(config, 'jev', ID).command.startsWith('read -rs "K?Cloudflare account ID: "'));
});

const pane = (h, surface) => h.render(undefined, surface);
const keyed = (tree, key) => find(tree, (node) => node.props.key === key);

test('a graphical Set up opens the key help and runs no command; the terminal’s runs /plugin configure', async () => {
  for (const surface of ['desktop', 'vscode', 'mobile']) {
    const h = harness();
    await start(h);
    const [setUp] = keyed(await pane(h, surface), 'key');
    assert.equal(setUp.props.hotkey, 'k', surface);
    await setUp.props.onPress({ surface });
    assert.equal(h.commandCalls(), 0, surface);
    assert.deepEqual(h.view().keyHelp, { id: 'jev', edit: false }, surface);
    const tree = await pane(h, surface);
    assert.deepEqual(duplicates(tree), { keys: [], hotkeys: [] }, surface);
    const [code] = find(tree, (node) => node.type === 'Code');
    assert.equal(code.props.language, 'bash', surface);
    assert.match(code.props.source, /"typesafe_api_key":"%s"/, surface);
    assert.match(code.props.source, /claude plugin configure router --values-stdin/, surface);
    assert.ok(texts(tree).includes('Add the Jev key'), surface);
    // The card takes the credentials notice's place: the missing key is said once.
    assert.ok(!texts(tree).some((line) => /no API key, keeping the model/.test(line)), surface);
    // The card replaces the notice and its Set up; nothing else takes k.
    assert.ok(find(tree, (node) => node.props.hotkey === 'k').length <= 1, surface);
  }
  const h = harness();
  await start(h);
  await keyed(await pane(h), 'key')[0].props.onPress({ surface: 'terminal' });
  assert.equal(h.commandCalls(), 1);
  assert.equal(h.view().keyHelp ?? null, null);
});

test('a graphical row’s Set up opens the help for its own classifier', async () => {
  const h = harness();
  await start(h);
  await keyed(await pane(h, 'desktop'), 'tab-classifier')[0].props.onPress({ surface: 'desktop' });
  await keyed(await pane(h, 'desktop'), 'key-openai')[0].props.onPress({ surface: 'desktop' });
  assert.deepEqual(h.view().keyHelp, { id: 'openai', edit: false });
  assert.equal(h.commandCalls(), 0);
  const tree = await pane(h, 'desktop');
  assert.match(find(tree, (node) => node.type === 'Code')[0].props.source, /"openai_api_key":"%s"/);
  assert.deepEqual(duplicates(tree), { keys: [], hotkeys: [] });
});

test('Copy command copies the command on the press’s surface and says so; Done closes the help', async () => {
  const h = harness();
  await start(h);
  await keyed(await pane(h, 'desktop'), 'key')[0].props.onPress({ surface: 'desktop' });
  const tree = await pane(h, 'desktop');
  const source = find(tree, (node) => node.type === 'Code')[0].props.source;
  await keyed(tree, 'key-help-copy')[0].props.onPress({ surface: 'desktop' });
  assert.deepEqual(h.copied.at(-1), { text: source, surface: 'desktop' });
  assert.ok(texts(await pane(h, 'desktop')).some((line) => /Copied/.test(line)));
  await keyed(await pane(h, 'desktop'), 'key-help-done')[0].props.onPress({ surface: 'desktop' });
  assert.equal(h.view().keyHelp, null);
  assert.equal(keyed(await pane(h, 'desktop'), 'key-help-copy').length, 0);
});

test('the key help closes by itself once the credential is there', async () => {
  const options = {};
  const h = harness(options);
  await start(h);
  await keyed(await pane(h, 'desktop'), 'key')[0].props.onPress({ surface: 'desktop' });
  assert.equal(keyed(await pane(h, 'desktop'), 'key-help-copy').length, 1);
  // The key saved from a terminal is read the next time the pane reloads its config, here on a classifier switch.
  options.typesafe_api_key = 'synthetic-key';
  await keyed(await pane(h, 'desktop'), 'tab-classifier')[0].props.onPress({ surface: 'desktop' });
  await keyed(await pane(h, 'desktop'), 'classifier-ollama')[0].props.onPress({ surface: 'desktop' });
  assert.equal(h.view().credentials.jev, null);
  assert.equal(keyed(await pane(h, 'desktop'), 'key-help-copy').length, 0);
});

test('the band’s Set up on a graphical surface opens the pane on the key help', async () => {
  const h = harness();
  await start(h);
  await drain(h.step(step));
  const band = await h.component(
    'AbovePrompt',
    { hasSurvey: false, isWorking: false, maxRows: 4, bodyColumns: 120, view: {} },
    { surface: 'desktop' },
  );
  await controls(band)
    .find((node) => node.key === 'band-key')
    .onPress({ surface: 'desktop' });
  assert.equal(h.commandCalls(), 0);
  assert.deepEqual(h.view().keyHelp, { id: 'jev', edit: false });
});

test('Edit credentials with the key present opens the change card, which stays until Done', async () => {
  const h = harness({ typesafe_api_key: 'synthetic-key' });
  h.settings({ enabledPlugins: { 'router@router-preview': true } });
  await start(h);
  await keyed(await pane(h, 'desktop'), 'tab-classifier')[0].props.onPress({ surface: 'desktop' });
  const [edit] = keyed(await pane(h, 'desktop'), 'key');
  assert.equal(edit.props.hotkey, 'k');
  await edit.props.onPress({ surface: 'desktop' });
  assert.equal(h.commandCalls(), 0);
  assert.deepEqual(h.view().keyHelp, { id: 'jev', edit: true });
  for (let i = 0; i < 2; i += 1) {
    const tree = await pane(h, 'desktop');
    assert.ok(texts(tree).includes('Change the Jev key'));
    // The id comes from settings when the install path names no marketplace.
    assert.match(find(tree, (node) => node.type === 'Code')[0].props.source, /configure router@router-preview /);
    assert.ok(!texts(tree).some((line) => /use the full name/.test(line)));
    assert.deepEqual(duplicates(tree), { keys: [], hotkeys: [] });
  }
  await keyed(await pane(h, 'desktop'), 'key-help-copy')[0].props.onPress({ surface: 'desktop' });
  assert.match(h.copied.at(-1).text, /configure router@router-preview --values-stdin/);
  await keyed(await pane(h, 'desktop'), 'key-help-done')[0].props.onPress({ surface: 'desktop' });
  assert.equal(h.view().keyHelp, null);
  assert.equal(keyed(await pane(h, 'desktop'), 'key-help-copy').length, 0);
});

test('with no marketplace anywhere the card keeps the bare name and says how to find the full one', async () => {
  const h = harness();
  await start(h);
  await keyed(await pane(h, 'desktop'), 'key')[0].props.onPress({ surface: 'desktop' });
  const tree = await pane(h, 'desktop');
  assert.match(find(tree, (node) => node.type === 'Code')[0].props.source, /configure router --values-stdin/);
  assert.ok(
    texts(tree).includes(
      'If the command says the plugin is not found, use the full name shown by /plugin (name@marketplace).',
    ),
  );
});

// The title's status says the classifier needs attention only while a notice states its error.
const titleOf = (tree) => {
  const status = find(
    tree,
    (node) => node.type === 'Text' && /needs attention| ready/.test(String(node.props.children)),
  );
  return status.map((node) => node.props.children);
};

test('an open Edit card leaves the title ready; an open Set up card says the classifier needs attention', async () => {
  const present = harness({ typesafe_api_key: 'synthetic-key' });
  await start(present);
  await keyed(await pane(present, 'desktop'), 'tab-classifier')[0].props.onPress({ surface: 'desktop' });
  await keyed(await pane(present, 'desktop'), 'key')[0].props.onPress({ surface: 'desktop' });
  const editing = await pane(present, 'desktop');
  assert.equal(keyed(editing, 'key-help-copy').length, 1);
  assert.ok(!titleOf(editing).some((text) => /needs attention/.test(text)), titleOf(editing).join(' | '));
  assert.ok(
    titleOf(editing).some((text) => /^Jev ready/.test(text)),
    titleOf(editing).join(' | '),
  );
  const missing = harness();
  await start(missing);
  // Routing on: the missing-key notice, which the card replaces, applies only then.
  await missing.event('command.run', { command: 'router', args: 'on' });
  assert.equal(missing.view().mode, 'auto');
  await keyed(await pane(missing, 'desktop'), 'key')[0].props.onPress({ surface: 'desktop' });
  const setUp = await pane(missing, 'desktop');
  assert.equal(keyed(setUp, 'key-help-copy').length, 1);
  assert.ok(titleOf(setUp).includes('Jev needs attention'), titleOf(setUp).join(' | '));
});

test('the key help command passes an unusual plugin id to claude as one word', (t) => {
  const zsh = spawnSync('zsh', ['-c', 'true']);
  if (zsh.error) return t.skip('zsh is not installed');
  const ids = [ID, 'my router', "it's; touch pwned", '$(id)'];
  const script = ids.map((id) => `print -r -- ${SEPARATOR}; ${keyHelpOf(DEFAULTS, 'jev', id).command}`).join('\n');
  const run = spawnSync('zsh', ['-fc', `claude() { print -rl -- "$@"; cat >/dev/null; }\n${script}`], {
    input: 'secret\n'.repeat(ids.length),
    encoding: 'utf8',
  });
  const runs = run.stdout.split(`${SEPARATOR}\n`).slice(1);
  assert.equal(runs.length, ids.length);
  ids.forEach((id, i) => {
    assert.deepEqual(runs[i].trim().split('\n').slice(0, 3), ['plugin', 'configure', id], id);
  });
});
