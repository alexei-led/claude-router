import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRequest } from '../lib/classifier-apis.mjs';
import { loadConfig } from '../lib/config.mjs';
import { DECISIONS_PREFIX } from '../lib/decisions.mjs';
import { namedFiles } from '../lib/handoff.mjs';
import { answering, CONFIG, drain, harness, JEV_KEY, step } from './harness.mjs';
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

// One turn of a prompt with `files` in the project: the classifier's request and the turn's decision row.
async function turn({
  profile = ON,
  local = null,
  prompt = ASK,
  files = { 'docs/brief.md': BRIEF },
  origin = 'composer',
  answer = micro(),
  stat = {},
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
    return reading(path);
  };
  setup(h);
  const bodies = answering(h, answer);
  await h.event('session.start', { cwd: ROOT });
  await h.submit({ text: prompt, origin: { kind: origin }, wait: false }, () =>
    h.event('turn.start', { turnId: 't1', text: prompt }),
  );
  h.messages(async () => [user(prompt)]);
  await drain(h.step(step));
  for (let index = 1; index <= continuations; index += 1) await drain(h.step({ ...step, index }));
  await h.event('turn.complete', { turnId: 't1' });
  const [row] = h.preferences.get(`${DECISIONS_PREFIX}s1`).rows;
  return { h, bodies, row, sent: bodies[0].state.namedFileContent?.text ?? null, read };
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
  ['reads nothing for a prompt no person typed', { origin: 'task-notification' }, null, undefined],
  ['reads nothing for a command', { prompt: '/review docs/brief.md' }, null, undefined],
  [
    'gives up on a slow read',
    {
      setup: (h) => {
        h.$.fs.read = (path) => (path === CONFIG ? Promise.resolve(h.files.get(path)) : new Promise(() => {}));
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
    assert.equal(result.row.briefChars, sent?.length);
    // A typed prompt's document that the classifier did not see is never `micro`.
    assert.equal(result.row.cls, sent || input.origin ? 'micro' : 'low');
    if (input.local) assert.match(result.h.view().projectError, /router\.local\.json.*invalid or unsupported/);
    if (brief !== 'sent') assert.ok(!result.read.some((path) => path.endsWith('secrets.yaml')));
    assert.doesNotMatch(JSON.stringify(result.row), /brief\.md|retry loop|xxx/);
  });
}

for (const [name, input, tier] of [
  ['names no file', { prompt: 'Show the branch, e.g. main.' }, 'micro'],
  ['names code and configuration only', { profile: {}, prompt: 'Fix lib/a.mjs and package.json' }, 'micro'],
  ['is from Remote Control and names a document', { origin: 'bridge' }, 'low'],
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
    subagentType: 'Explore',
    provider: { plugin: 'engine', root: '' },
    parentModel: 'claude-opus-5-6',
  });
  assert.equal(sent.model, 'claude-haiku-5-5');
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
  const { bodies } = await turn({ profile: { ...ON, policy: { reviewEveryRequests: 1 } }, continuations: 3 });
  assert.ok(bodies.length > 1);
  assert.equal(bodies[1].state.namedFileContent.text, BRIEF);
});

test('only the classifiers that take another question in one request are asked it', () => {
  const asked = Object.fromEntries(
    ['jev', 'openai', 'ollama'].map((classifier) => {
      const config = { ...loadConfig(), classifier };
      return [classifier, JSON.stringify(buildRequest(config, ASK, [], { fileExcerpt: BRIEF }))];
    }),
  );
  assert.match(asked.jev, /"enough":\{"type":"noul"/);
  assert.match(asked.openai, /"type":"predicate","name":"enough"/);
  assert.doesNotMatch(asked.ollama, /enough context/);
  assert.match(asked.ollama, /retry loop/);
});

test('a file is named by its extension, without the punctuation and line number around it', () => {
  assert.deepEqual(namedFiles('See `@./docs/plan.md`, lib/a.mjs:12:3 and .env; not https://x.dev/a.md, e.g. v1.2.'), [
    'docs/plan.md',
    'lib/a.mjs',
    '.env',
  ]);
});
