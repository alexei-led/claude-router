import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRequest } from '../lib/classifier-apis.mjs';
import { loadConfig } from '../lib/config.mjs';
import { currentStepText, extractFacts, maskedClip } from '../lib/facts.mjs';
import { redactSecrets } from '../lib/redact.mjs';
import { emptyLoop, nativeFacts } from '../lib/route.mjs';
import { spawnPrompt } from '../lib/subagents.mjs';
import { eachRow } from './table.mjs';

test('each token format is redacted without consuming punctuation', async () =>
  eachRow(
    [
      ['an Anthropic token', `sk-ant-api03-${'x'.repeat(90)}`],
      ['an OpenAI token', `sk-proj-${'x'.repeat(48)}`],
      ['an OpenAI legacy token', `sk-${'x'.repeat(48)}`],
      ['a GitHub personal token', `ghp_${'x'.repeat(36)}`],
      ['a GitHub OAuth token', `gho_${'x'.repeat(36)}`],
      ['a GitHub fine-grained token', `github_pat_${'x'.repeat(82)}`],
      ['a GitLab token', `glpat-${'x'.repeat(20)}`],
      ['a Slack token', `xoxb-${'0'.repeat(10)}-${'0'.repeat(10)}-${'x'.repeat(24)}`],
      ['an AWS access key ID', `AKIA${'X'.repeat(16)}`],
      ['a Google API key', `AIza${'x'.repeat(35)}`],
      ['a GitHub app installation token', `ghs_${'x'.repeat(36)}`],
      ['a GitHub user-to-server token', `ghu_${'x'.repeat(36)}`],
      ['a GitHub refresh token', `ghr_${'x'.repeat(36)}`],
      ['a Stripe live secret key', `sk_live_${'x'.repeat(24)}`],
      ['a Stripe restricted key', `rk_live_${'x'.repeat(24)}`],
      ['an npm token', `npm_${'x'.repeat(36)}`],
      ['an AWS temporary access key ID', `ASIA${'X'.repeat(16)}`],
      ['a JSON web token', `eyJ${'x'.repeat(20)}.eyJ${'y'.repeat(20)}.${'z'.repeat(20)}`],
    ],
    ([name]) => `redacts ${name} without consuming punctuation`,
    async ([, token]) => {
      assert.equal(redactSecrets(`Check (${token}), then retry.`), 'Check ([redacted]), then retry.');
    },
  ));

test('a secret value is redacted and its name kept', async () =>
  eachRow(
    [
      [
        '{"client-certificate-data":"QQ==","header":"Bearer 0123456789abcdef"}',
        '{"client-certificate-data":[redacted],"header":"Bearer [redacted]"}',
      ],
      ['client-key-data: >-\n  LS0tsynthetic\nname: a', 'client-key-data: [redacted]\nname: a'],
      ['client-key-data:\ncurl -u me:fake-value host', 'client-key-data: [redacted] -u me:[redacted] host'],
      [
        'client-certificate-data:\n    client-key-data: LS0tsynthetic',
        'client-certificate-data:\n    client-key-data: [redacted]',
      ],
      ['Authorization: Basic fake-fixture\r\nAccept: text/plain', 'Authorization: [redacted]\r\nAccept: text/plain'],
      ['{"Authorization": "Basic dXNlcjpwYXNz"}', '{"Authorization": [redacted]'],
      ["{'Authorization': 'Token abc'}", "{'Authorization': [redacted]"],
      ["headers: { Authorization: 'Basic ' + btoa('user:fake-value') }", 'headers: { Authorization: [redacted]'],
      ['Authorization: "Bearer " + fakeToken', 'Authorization: [redacted]'],
      ['Try "Bearer fake-fixture-value==".', 'Try "Bearer [redacted]".'],
      ['Try Bearer fake-example-000.', 'Try Bearer [redacted].'],
      ['Try Bearer head..fake-fixture.payload.tag.', 'Try Bearer [redacted].'],
      ['- POSTGRES_PASSWORD=fake-value', '- POSTGRES_PASSWORD=[redacted]'],
      ["* 'clientSecret': 'abc'", "* 'clientSecret': [redacted]"],
      ['"api_key": "abc"', '"api_key": [redacted]'],
      ['const API_KEY = "abc"', 'const API_KEY = [redacted]'],
      ['let ACCESS_TOKEN = "abc"', 'let ACCESS_TOKEN = [redacted]'],
      ['var CLIENT_SECRET = "abc"', 'var CLIENT_SECRET = [redacted]'],
      ['ENV API_KEY=abc', 'ENV API_KEY=[redacted]'],
      ['apiKey: abc', 'apiKey: [redacted]'],
      [`run-eyJ${'x'.repeat(20)}.eyJ${'y'.repeat(20)}.${'z'.repeat(20)}`, 'run-[redacted]'],
      ['db.password=abc', 'db.password=[redacted]'],
      ['db-password=abc', 'db-password=[redacted]'],
      ['Password: reset emails fail', 'Password: [redacted]'],
      ['APIKEY=abc', 'APIKEY=[redacted]'],
      ['authtoken=abc', 'authtoken=[redacted]'],
      ['clientsecret: abc', 'clientsecret: [redacted]'],
      ['dbpassword=abc', 'dbpassword=[redacted]'],
      ['apikey: abc', 'apikey: [redacted]'],
      ['secretkey=abc', 'secretkey=[redacted]'],
      ['privatekey=abc', 'privatekey=[redacted]'],
      ['accesskey=abc', 'accesskey=[redacted]'],
      ['myapikey=abc', 'myapikey=[redacted]'],
      ['dbaccesskey: abc', 'dbaccesskey: [redacted]'],
      ['appsecretkey=abc', 'appsecretkey=[redacted]'],
      ['sshprivatekey=abc', 'sshprivatekey=[redacted]'],
      ['SSHKEY=abc', 'SSHKEY=[redacted]'],
      ['accountKey=abc', 'accountKey=[redacted]'],
      ['export EXAMPLE_KEY="not a real key"', 'export EXAMPLE_KEY=[redacted]'],
      ['  example_Token: nope', '  example_Token: [redacted]'],
      ['EXAMPLE_SECRET=nope', 'EXAMPLE_SECRET=[redacted]'],
      ['PASSWORD=nope', 'PASSWORD=[redacted]'],
      ['EXAMPLE_CREDENTIALS: nope', 'EXAMPLE_CREDENTIALS: [redacted]'],
      ['DB_PASSWD=nope', 'DB_PASSWD=[redacted]'],
      ['Connect to postgres://app:fake-pass@db:5432/app now', 'Connect to postgres://app:[redacted]@db:5432/app now'],
      ['git clone https://user:fake-token@example.test/r.git', 'git clone https://user:[redacted]@example.test/r.git'],
    ],
    ([, expected]) => `redacts the value in ${expected.replace('[redacted]', '…')}`,
    async ([input, expected]) => {
      assert.equal(redactSecrets(input), expected);
    },
  ));

const begin = '-----BEGIN OPENSSH PRIVATE KEY-----';
const end = '-----END OPENSSH PRIVATE KEY-----';

test('redacts a complete private key block and leaves the next line', () => {
  assert.equal(redactSecrets(`First\n${begin}\nnot a key\n${end}\nNext`), 'First\n[redacted]\nNext');
});

test('redacts a PGP private key block through its matching END label', () => {
  const label = 'PGP PRIVATE KEY';
  const begin = `-----BEGIN ${label} BLOCK-----`;
  const end = `-----END ${label} BLOCK-----`;
  assert.equal(redactSecrets(`${begin}\nnot a key\n-----END ${label}-----\n${end}\nNext`), '[redacted]\nNext');
});

test('every clipped text is masked before it is cut, unless masking is off', async () => {
  const key = [begin, ...Array(6).fill('KEYBODYfixture'), end].join('\n');
  const long = `First ${'a'.repeat(300)}\n${key}\nNext`;
  const context = { recentTurns: 6, maxTextChars: 240, redactSecrets: true };
  const config = { ...loadConfig(), context };
  const messages = [{ role: 'assistant', content: long }];
  await eachRow(
    [
      ['a subagent spawn', () => spawnPrompt(config, { prompt: long })],
      ['the current step', () => currentStepText(messages, '', context)],
      ['a dialogue turn', () => extractFacts({ messages }, {}, context).turns[0].text],
      [
        'a preview prompt',
        () => nativeFacts(config, emptyLoop(config, 'claude-opus-5-6'), { messages, prompt: long }).prompt,
      ],
    ],
    ([name]) => `masks ${name}`,
    ([, read]) => assert.doesNotMatch(read(), /KEYBODY/),
  );
  assert.match(maskedClip(long, { ...context, redactSecrets: false }), /KEYBODY/);
});

// Only the two ends of such a text are masked, so a cut there must not leave part of a secret behind.
test('a very long text keeps no part of a secret that a masking window cuts', () => {
  const context = { maxTextChars: 100_000, redactSecrets: true };
  const key = [begin, ...Array(30_000).fill('KEYBODYfixture'), end].join('\n');
  // The key is longer than both masking windows together.
  const sent = maskedClip(`First\n${key}\nNext`, context);
  assert.equal(sent, 'First\n[redacted]\nNext');
});

// A cut can take away what closes a secret: a quote, an element's end tag, or a private key's END line.
test('a secret that nothing closes within a very long text is never sent in part', async () => {
  const context = { maxTextChars: 1_200, redactSecrets: true };
  const solid = 'KEYBODYfixture'.repeat(10_000);
  const spaced = 'KEYBODYfixture '.repeat(10_000);
  const lines = 'KEYBODYfixture\n'.repeat(10_000);
  const token = `ghp_${'A1b2'.repeat(9)}`;
  // After the line break it fills the masked end, so its name is left out.
  const kubeKey = solid.slice(0, context.maxTextChars + 65_536 - 10);
  await eachRow(
    [
      ['a JSON password', `{"password":"${solid}"}`],
      ['a JSON passphrase with spaces', `Fix it {"password":"${spaced}"}`],
      ['an XML element with spaces', `Fix it <password>${spaced}</password>`],
      ['a JSON password that starts with a known token', `{"password":"${token} ${spaced}"}`],
      ['an XML element that starts with a known token', `<token>${token} ${spaced}</token>`],
      ['a JSON secret that holds a connection string', `{"db_secret":"Server=a;Password=\\"${spaced}\\";"}`],
      ['a kubeconfig key below its name', `${'log line\n'.repeat(12_000)}client-key-data: |\n  ${kubeKey}\n`],
      ['a long token no pattern knows yet', `Fix it eyJ${solid}`],
      ['a private key with no END line', `First\n${begin}\n${lines}`],
      ['such a key before another block', `First\n${begin}\n${lines}-----END CERTIFICATE-----\nNext`],
    ],
    ([name]) => name,
    ([, text]) => assert.doesNotMatch(maskedClip(text, context), /KEYBODY/),
  );
  // An ordinary long prompt still keeps its head and its tail.
  const prompt = maskedClip(`Fix the login.\n${'context line\n'.repeat(20_000)}Why does it fail?`, context);
  assert.match(prompt, /^Fix the login\.[\s\S]* \[…\] [\s\S]*Why does it fail\?$/);
  assert.equal(prompt.length, context.maxTextChars);
});

// A long line has no line break to cut at: its start must still be sent, and never the part at the cut.
test('a very long line keeps its start and nothing from the masking cut', () => {
  const context = { maxTextChars: 1_200, redactSecrets: true };
  const token = `ghp_${'A1b2'.repeat(9)}`;
  // The token straddles the end of the head window, where no pattern can know the half of it.
  const line = `Fix the login ${'word '.repeat(14_000)}`.slice(0, context.maxTextChars + 65_536 - 20);
  const rest = `${line}${token} ${'tail '.repeat(20_000)}`;
  for (const text of [rest, `Intro\n${rest.slice('Intro\n'.length)}`]) {
    const sent = maskedClip(text, context);
    assert.match(sent, /login|word/);
    assert.doesNotMatch(sent, /ghp_/);
    assert.equal(sent.length, context.maxTextChars);
  }
  // Prose after a bare `<token>` is masked to the cut, which takes nothing from the text before it.
  const named = maskedClip(`router: opus. What is <token> ${'word '.repeat(30_000)}`, context);
  assert.equal(named, 'router: opus. What is  […] ');
});

test('redacts an unterminated private key block to the end of the text', () => {
  assert.equal(redactSecrets(`First\n${begin}\nnot a key`), 'First\n[redacted]');
});

test('leaves ordinary words, hashes, UUIDs, base64 image names, and short prefix examples alone', () => {
  const text = [
    'Change the password before sharing.',
    'the bearer of bad news',
    'a Bearer token header',
    'Try Bearer fake-example-00.',
    'monkey: primate',
    'Turkey: country',
    'turkey: bird',
    'monkey=primate',
    'turkey=bird',
    'hotkey: Ctrl+X',
    'keyboard: unplugged',
    'Key: press Enter',
    'key: value',
    '{"note":"not retained as a NAME line"}',
    '452f429090abcdef12345678901234567890abcd',
    '123e4567-e89b-12d3-a456-426614174000',
    'aW1hZ2UtbmFtZS5wbmc=.png',
    'sk-short ghp_short gho_short github_pat_short glpat-short xoxb-short AKIAshort AIzashort',
    'ghs_short sk_live_short npm_short ASIAshort eyJshort.eyJshort.x',
    'postgres://localhost:5432/app https://example.test:8443/path user@example.test',
    'PWD=/home/me',
  ].join('\n');
  assert.equal(redactSecrets(text), text);
});

test('classifier requests still redact when an older config omits the setting', () => {
  const config = loadConfig();
  const { recentTurns, maxTextChars } = config.context;
  const body = buildRequest({ ...config, context: { recentTurns, maxTextChars } }, 'API_KEY=fake-value', []);
  assert.equal(body.state.currentRequest.text, 'API_KEY=[redacted]');
});
