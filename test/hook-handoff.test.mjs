import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRequest } from '../lib/classifier-apis.mjs';
import { loadConfig } from '../lib/config.mjs';
import { DECISIONS_PREFIX, decisionRow } from '../lib/decisions.mjs';
import { fileDigest, namedFiles, withoutMicro } from '../lib/handoff.mjs';
import { answering, band, CONFIG, drain, harness, JEV_KEY, step, traceOf } from './harness.mjs';
import { jevResponse, user } from './helpers.mjs';

const ROOT = '/fixture/project';
const BRIEF = 'Rework the retry loop so a timeout is not counted twice.';
const ASK = 'Read docs/brief.md and do it.';
const ON = { context: { sendNamedFile: true } };
const micro = (enough = null) => {
  const answer = jevResponse('micro', { micro: 0.9, low: 0.1 });
  if (enough !== null) answer.answers.enough = { type: 'noul', noul: enough };
  return answer;
};

const bodyFile = ({ state: { namedFileContent, namedFileDigest } }) => ({ namedFileContent, namedFileDigest });

// One turn of a prompt with `files` in the project: the classifier's request and the turn's decision row.
async function turn({
  profile = ON,
  local = null,
  prompt = ASK,
  files = { 'docs/brief.md': BRIEF },
  origin = 'composer',
  answer = micro(),
  stat = {},
  broken = '',
  continuations = 0,
  setup = (_h) => {},
}) {
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ activityRouting: 'off', policy: { reviewEveryRequests: 0 }, ...profile }));
  if (local) h.files.set(`${ROOT}/.claude/router.local.json`, JSON.stringify(local));
  for (const [name, text] of Object.entries(files)) h.files.set(`${ROOT}/${name}`, text);
  const plain = h.$.fs.stat;
  h.$.fs.stat = async (path) => {
    const found = await plain(path);
    return found.kind === 'file'
      ? { ...found, size: Buffer.byteLength(h.files.get(path)), mtimeMs: 0, ...stat[path.slice(ROOT.length + 1)] }
      : found;
  };
  const read = [];
  const reading = h.$.fs.read;
  h.$.fs.read = async (path) => {
    read.push(path);
    if (broken && path === `${ROOT}/${broken}`) throw new Error('read failed: EACCES');
    return reading(path);
  };
  setup(h);
  const bodies = answering(h, answer);
  if (answer === 'blocked')
    h.http(async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      throw new Error('denied by network policy');
    });
  await h.event('session.start', { cwd: ROOT });
  await h.submit({ text: prompt, origin: { kind: origin }, wait: false }, () =>
    h.event('turn.start', { turnId: 't1', text: prompt }),
  );
  h.messages(async () => [user(prompt)]);
  await drain(h.step(step));
  for (let index = 1; index <= continuations; index += 1) await drain(h.step({ ...step, index }));
  await h.event('turn.complete', { turnId: 't1' });
  const { rows } = h.preferences.get(`${DECISIONS_PREFIX}s1`);
  const [row] = rows;
  return { h, bodies, row, rows, sent: bodies[0]?.state.namedFileContent?.text ?? null, read };
}

function changeOnSecondStat(h, name) {
  const stat = h.$.fs.stat;
  let seen = 0;
  h.$.fs.stat = async (path, options) => {
    const found = await stat(path, options);
    return path === `${ROOT}/${name}` ? { ...found, mtimeMs: seen++ > 1 ? 1 : 0 } : found;
  };
}

for (const [name, input, sent, brief] of [
  ['is off by default', { profile: {} }, null, undefined],
  [
    'cannot be turned on by a project file',
    { profile: {}, local: { context: { sendNamedFile: true } } },
    null,
    undefined,
  ],
  [
    'sends at most 4,000 characters of the file',
    { files: { 'docs/brief.md': 'x'.repeat(5000) } },
    'x'.repeat(4000),
    'sent',
  ],
  [
    'refuses a file with a secret past the excerpt',
    { files: { 'docs/brief.md': `${'x\n'.repeat(3000)}API_TOKEN=synthetic-value` } },
    null,
    'content',
  ],
  ['refuses a binary file', { files: { 'docs/brief.md': 'a\u0000b' } }, null, 'content'],
  [
    'refuses a credential path, and reads no later file instead',
    { prompt: 'Read config/secrets.yaml and docs/brief.md', files: { 'config/secrets.yaml': 'a: b' } },
    null,
    'path',
  ],
  ['refuses a path outside the project', { prompt: 'Read /fixture/team/notes.md' }, null, 'path'],
  [
    'refuses a symlink out of the project',
    { stat: { 'docs/brief.md': { realPath: '/fixture/elsewhere/brief.md' } } },
    null,
    'link',
  ],
  ['refuses a file too large to check', { stat: { 'docs/brief.md': { size: 200_000 } } }, null, 'too-large'],
  ['says so when the file is not there', { files: {} }, null, 'not-found'],
  ['goes on past a missing file', { prompt: 'Read docs/gone.md then docs/brief.md' }, BRIEF, 'sent'],
  [
    'goes no further than a file that cannot be read',
    {
      prompt: 'Read docs/brief.md then lib/a.mjs',
      files: { 'docs/brief.md': BRIEF, 'lib/a.mjs': 'x' },
      broken: 'docs/brief.md',
    },
    null,
    'unreadable',
  ],
  [
    'refuses a file changed while it was read',
    { setup: (h) => changeOnSecondStat(h, 'docs/brief.md') },
    null,
    'changed',
  ],
  [
    'takes a quoted name with a space as one file',
    { prompt: 'Read "docs/team plan.md"', files: { 'docs/team plan.md': BRIEF, 'plan.md': 'other' } },
    BRIEF,
    'sent',
  ],
  [
    'never reads the last part of a backticked name',
    { prompt: 'Read `docs/team plan.md`', files: { 'plan.md': 'other' } },
    null,
    'not-found',
  ],
  [
    'finds a name in the middle of a long prompt',
    { prompt: `${'word '.repeat(300)}Read docs/brief.md and do it. ${'word '.repeat(300)}` },
    BRIEF,
    'sent',
  ],
  [
    'never reads the tail of a path cut by the prompt limit',
    {
      prompt: 'Please read docs/plan.md',
      profile: { context: { sendNamedFile: true, maxTextChars: 19 } },
      files: { 'plan.md': 'other' },
    },
    null,
    'not-found',
  ],
  ['reads a mention with a line range', { prompt: 'Do @docs/brief.md#L5-10' }, BRIEF, 'sent'],
  ['is not recorded as sent when the network policy blocks it', { answer: 'blocked' }, BRIEF, 'not-asked'],
  ['reads nothing for a prompt no person typed', { origin: 'task-notification' }, null, undefined],
  ['reads nothing for a command', { prompt: '/review docs/brief.md' }, null, undefined],
  [
    'gives up on a slow read',
    {
      setup: (h) => {
        h.$.fs.read = async (path) => (path.endsWith('brief.md') ? new Promise(() => {}) : h.files.get(path));
        h.$.clock.sleep = (ms) => (ms === 500 ? Promise.resolve() : new Promise(() => {}));
      },
    },
    null,
    'timeout',
  ],
]) {
  test(`a named file's excerpt ${name}`, async () => {
    const result = await turn(input);
    assert.equal(result.sent, sent);
    assert.equal(result.row.brief, brief);
    assert.equal(result.row.briefChars, brief === 'sent' ? sent.length : undefined);
    // A typed prompt's document that the classifier did not see is never `micro`.
    // The row keeps the classifier's own answer.
    assert.equal(result.row.cls, input.answer ? null : 'micro');
    // With nothing to record, or a refused name, the project's files are not read at all.
    if (brief === undefined || brief === 'path')
      assert.deepEqual(
        result.read.filter((path) => path.startsWith(`${ROOT}/`) && !path.includes('/.claude/')),
        [],
      );
    if (input.local) assert.match(result.h.view().projectError, /router\.local\.json.*invalid or unsupported/);
    assert.doesNotMatch(JSON.stringify(result.row), /brief\.md|retry loop|xxx/);
  });
}

test('a command’s output in the prompt is neither sent nor read for a file name', async () => {
  // Clipped before the block is dropped, this prompt would lose the closing tag and keep the output.
  const output = `${'fixture-local-canary '.repeat(200)}docs/other.md`;
  const { bodies, sent } = await turn({
    prompt: `<bash-stdout>${output}</bash-stdout>\n${ASK} ${'word '.repeat(300)}`,
    files: { 'docs/brief.md': BRIEF, 'docs/other.md': 'Another file.' },
  });
  assert.equal(sent, BRIEF);
  assert.doesNotMatch(JSON.stringify(bodies), /fixture-local-canary/);
});

test('a turn that holds only a command’s output asks no classifier and keeps the route', async () => {
  // What a `!` command that Claude answers starts its turn with.
  const { bodies, row } = await turn({ prompt: '<bash-stdout>2 files</bash-stdout><bash-stderr></bash-stderr>' });
  assert.deepEqual(bodies, []);
  assert.equal(row.reason, 'no-advice');
});

for (const [name, input, tier] of [
  ['names no file', { prompt: 'Show the branch, e.g. main.' }, 'micro'],
  ['names code and configuration only', { profile: {}, prompt: 'Fix lib/a.mjs and package.json' }, 'micro'],
  ['is from Remote Control and names a document', { origin: 'bridge' }, 'low'],
  [
    'names the file it sent in two spellings',
    { prompt: 'Read docs/brief.md, tick brief.md and /fixture/project/docs/brief.md' },
    'micro',
  ],
  [
    'sends a code file and names a document besides',
    { prompt: 'Fix lib/a.mjs as docs/brief.md says', files: { 'lib/a.mjs': 'x', 'docs/brief.md': BRIEF } },
    'low',
  ],
]) {
  test(`a micro answer for a prompt that ${name} counts as ${tier}`, async () => {
    assert.equal((await turn(input)).row.tier, tier);
  });
}

test('a classified subagent spawn keeps `micro` for a document it names', async () => {
  const h = harness(JEV_KEY);
  answering(h, micro());
  await h.event('session.start', { cwd: ROOT });
  const { sent } = await h.spawn({
    tool_use_id: 'toolu_1',
    prompt: ASK,
    description: 'Follow the brief',
    subagentType: 'Plan',
    provider: { plugin: 'engine', root: '' },
    parentModel: 'claude-opus-5-6',
  });
  assert.equal(sent.model, 'claude-haiku-5-5');
});

test('a subagent spawn reads within its own deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const h = harness(JEV_KEY);
  h.files.set(CONFIG, JSON.stringify({ ...ON, classifiers: { jev: { timeoutMs: 8000 } } }));
  h.files.set(`${ROOT}/docs/brief.md`, BRIEF);
  const plain = h.$.fs.stat;
  h.$.fs.stat = async (path) => {
    const found = await plain(path);
    if (path !== `${ROOT}/docs/brief.md`) return found;
    t.mock.timers.tick(150);
    return { ...found, size: BRIEF.length, mtimeMs: 0 };
  };
  const slept = [];
  const sleep = h.$.clock.sleep;
  h.$.clock.sleep = (ms, options) => {
    slept.push(ms);
    return sleep(ms, options);
  };
  answering(h, micro());
  await h.event('session.start', { cwd: ROOT });
  await h.spawn({
    tool_use_id: 'toolu_1',
    prompt: ASK,
    subagentType: 'Plan',
    provider: { plugin: 'engine', root: '' },
    parentModel: 'claude-opus-5-6',
  });
  // Three looks at the file, and the request gets what they left of the spawn's 3 s.
  assert.deepEqual(slept, [500, 2550]);
});

test('the file read spends the classifier deadline', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const slept = [];
  await turn({
    setup: (h) => {
      const read = h.$.fs.read;
      h.$.fs.read = async (path) => {
        if (path.endsWith('brief.md')) t.mock.timers.tick(300);
        return read(path);
      };
      const sleep = h.$.clock.sleep;
      h.$.clock.sleep = (ms, options) => {
        slept.push(ms);
        return sleep(ms, options);
      };
    },
  });
  const { timeoutMs } = loadConfig().classifiers.jev;
  assert.deepEqual(slept, [500, timeoutMs - 300]);
});

test('a review counts micro as low for a document it did not read', async () => {
  const { rows, h } = await turn({ profile: { policy: { reviewEveryRequests: 1 } }, continuations: 3 });
  const review = rows.find((row) => row.kind === 'review');
  assert.deepEqual([review.cls, review.reason], ['micro', 'same-tier']);
  assert.ok(h.requests.every((request) => request.effort === 'high'));
});

test('the enough-context answer is recorded and never moves the route', async () => {
  const [no, yes] = [await turn({ answer: micro(0) }), await turn({ answer: micro(1) })];
  assert.equal(no.bodies[0].questions.enough.type, 'noul');
  assert.deepEqual([no.row.briefEnough, yes.row.briefEnough], [0, 1]);
  assert.equal(no.row.route, yes.row.route);
  assert.deepEqual(no.h.requests, yes.h.requests);
  const listing = await yes.h.event('command.run', { command: 'router', args: 'decisions' });
  assert.match(listing.text, /file sent \d+ chars, context enough 100%/);
});

test('a mid-turn review reads the excerpt the choice read', async () => {
  const { bodies } = await turn({
    profile: { ...ON, policy: { reviewEveryRequests: 1 } },
    files: { 'docs/brief.md': `${BRIEF}\n`.repeat(100) },
    continuations: 3,
  });
  assert.ok(bodies.length > 1);
  assert.deepEqual(bodies[1].state, { ...bodies[1].state, ...bodyFile(bodies[0]) });
  assert.ok(bodies[1].state.namedFileDigest);
});

// A plan longer than the excerpt, with its open tasks after it.
const PLAN = `# Plan\n${'Background.\n'.repeat(400)}## Tasks\n- [x] one\n- [ ] two\n1. [ ] three\n`;

test('a file longer than the excerpt goes with a digest of the whole file', async () => {
  const short = await turn({});
  assert.equal(short.bodies[0].state.namedFileDigest, undefined);
  const long = await turn({ files: { 'docs/brief.md': PLAN } });
  const [{ state, questions }] = long.bodies;
  assert.equal(
    state.namedFileDigest.text,
    `Whole file: 405 lines, ${PLAN.length} characters. Checkboxes: 2 open, 1 done.\nHeadings (first 2 of 2):\n# Plan\n## Tasks`,
  );
  assert.ok(questions.route.instructions.judge.at(-1).includes('namedFileDigest.text'));
  assert.equal(long.row.briefDigestChars, state.namedFileDigest.text.length);
  assert.doesNotMatch(JSON.stringify(long.row), /brief\.md|Tasks|Background/);
  const listing = await long.h.event('command.run', { command: 'router', args: 'decisions' });
  assert.match(listing.text, /file sent 4000 chars, digest \d+ chars/);
});

test('a digest skips code fences and stays under 2,000 characters', () => {
  const fenced = '````md\n```\n# not a heading\n- [ ] not a task\n````\n- [ ] a task\n';
  assert.match(fileDigest(fenced, 'a.md'), /^Whole file: 6 lines, \d+ characters\. Checkboxes: 1 open, 0 done\.$/);
  // Inline code opens no fence; a fence on a list marker's line ends at its closing fence or with its item.
  for (const before of [
    '```npm test```',
    '- ```sh\n  - [ ] quoted\n  ```',
    '10. ~~~\n    ~~~',
    '- ```sh\n  npm test',
    // A fence on a later line of a two-digit or nested item.
    '10. Example\n\n    ```md\n    - [ ] quoted\n    ```',
    '- a\n  - b\n\n    ~~~\n    - [ ] quoted\n    ~~~',
    '- a\n    - ```sh\n      - [ ] quoted\n      ```',
    // A tab reaches the next fourth column, so this code line is still inside the item's fence.
    '1. Build\n\n   ```make\n   build:\n\techo\n   ```',
  ])
    assert.match(fileDigest(`${before}\n- [ ] a task\n`, 'a.md'), /Checkboxes: 1 open/, before);
  const many = `${'#'.repeat(6)} ${'h'.repeat(200)}\n- [ ] x\n`.repeat(500);
  const digest = fileDigest(many, 'a.md');
  assert.match(digest, /first 20 of 500/);
  assert.ok(digest.length < 2000);
  assert.doesNotMatch(fileDigest('# a comment\n', 'run.py'), /Headings/);
});

for (const [name, profile, files, brief] of [
  ['sends the excerpt and digest of the file it names', ON, { 'docs/brief.md': PLAN }, 'sent'],
  ['sends nothing of a file with a secret', ON, { 'docs/brief.md': `${PLAN}API_TOKEN=synthetic-value\n` }, 'content'],
  ['sends nothing while the setting is off', {}, { 'docs/brief.md': PLAN }, null],
]) {
  test(`a classified subagent spawn ${name}`, async () => {
    const h = harness(JEV_KEY);
    h.files.set(CONFIG, JSON.stringify(profile));
    for (const [file, text] of Object.entries(files)) h.files.set(`${ROOT}/${file}`, text);
    const plain = h.$.fs.stat;
    h.$.fs.stat = async (path) => {
      const found = await plain(path);
      return found.kind === 'file' ? { ...found, size: Buffer.byteLength(h.files.get(path)), mtimeMs: 0 } : found;
    };
    const bodies = answering(h, micro());
    await h.event('session.start', { cwd: ROOT });
    await h.spawn({
      tool_use_id: 'toolu_1',
      prompt: ASK,
      description: 'Follow the brief',
      subagentType: 'Plan',
      provider: { plugin: 'engine', root: '' },
      parentModel: 'claude-opus-5-6',
    });
    const { namedFileContent, namedFileDigest } = bodies[0].state;
    assert.equal(namedFileContent?.text, brief === 'sent' ? PLAN.slice(0, 4000) : undefined);
    assert.equal(Boolean(namedFileDigest), brief === 'sent');
    const { line } = await band(h, { view: { agentId: 'a1' }, bodyColumns: 200 });
    assert.match(
      line,
      brief ? new RegExp(`file ${brief === 'sent' ? 'sent 4000 chars, digest' : 'not sent: content'}`) : /^(?!.*file)/,
    );
  });
}

test('only the classifiers that take another question in one request are asked it', () => {
  const asked = Object.fromEntries(
    ['jev', 'openai', 'ollama'].map((classifier) => {
      const config = { ...loadConfig(), classifier };
      return [
        classifier,
        JSON.stringify(buildRequest(config, ASK, [], { fileExcerpt: BRIEF, fileDigest: 'Whole file: 9 lines' })),
      ];
    }),
  );
  assert.match(asked.jev, /"enough":\{"type":"noul"/);
  assert.match(asked.openai, /"type":"predicate","name":"enough"/);
  assert.doesNotMatch(asked.ollama, /enough context/);
  assert.match(asked.ollama, /retry loop/);
  // Every one that gets the digest is told what it is.
  for (const body of Object.values(asked)) assert.match(body, /namedFileDigest\.text[^"]*counted from the whole file/);
});

test('a replay trace keeps the classifier answer beside the one that routed', async () => {
  const { h } = await turn({ profile: { routingEngine: 'shadow' } });
  const [{ advice }] = traceOf(h)
    .events.flatMap((event) => event.operations ?? [])
    .filter((operation) => operation.advice);
  assert.deepEqual([advice.choice, advice.own.choice], ['low', 'micro']);
});

test('an auto row shows only the shares the classifier gave, not the ones counted for an unread document', () => {
  const advice = withoutMicro({ choice: 'micro', probabilities: { micro: 0.9, low: 0.08, medium: 0.02, high: 0 } });
  const row = decisionRow({ at: 1, kind: 'start', engine: 'auto', advice, decision: { auto: { demand: 1 } } });
  assert.deepEqual([row.cls, row.auto.tiers], ['micro', [0.9, 0.08, 0.02, 0]]);
  const { micro, low } = advice.probabilities;
  assert.deepEqual([advice.choice, micro, low.toFixed(2)], ['low', 0, '0.98']);
});

test('a file is named by its extension, without the punctuation and line number around it', () => {
  assert.deepEqual(namedFiles('See `@./docs/plan.md`, lib/a.mjs:12:3 and .env; not https://x.dev/a.md, e.g. v1.2.'), [
    'docs/plan.md',
    'lib/a.mjs',
    '.env',
  ]);
  assert.deepEqual(namedFiles('read docs/plan.md:10:3-12:4'), ['docs/plan.md']);
});
