// Facts the policy needs, derived from one Messages request body plus what the router remembers
// about the conversation. Pure: body and memory in, plain object out.

import { redactCutEnd, redactCutStart, redactPrivateKeys, redactSecrets } from './redact.mjs';

export const CLIP_MARKER = ' […] ';
export const FAILURE_WINDOW = 40;
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
// What Claude Code writes into a user message around a local command and a "!" command.
const LOCAL_TAGS =
  'local-command-caveat|local-command-stdout|local-command-stderr|bash-input|bash-stdout|bash-stderr|forked-skill-launch';
const OUTPUT_OPEN = new RegExp(`\\s*<(${LOCAL_TAGS})>`, 'y');
// A local command names itself first. A skill or custom command starts with <command-message>, and stays.
const COMMAND_OPEN =
  /\s*<command-name>[^<]*<\/command-name>\s*<command-message>[^<]*<\/command-message>\s*<command-args>/y;
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`, 'g');

// Images can arrive inside a tool result, not just a user message.
export function hasImages(messages) {
  const contains = (content) =>
    blocks(content).some(
      (block) => block.type === 'image' || (block.type === 'tool_result' && contains(block.content)),
    );
  return messages.some((message) => contains(message.content));
}

export function extractFacts(body, memory, context) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  // Claude Code puts hook output and tool additions in `system` messages after the user message, and keeps them in
  // the history: the turn is the last user or assistant message.
  const lastIndex = messages.findLastIndex((m) => m?.role !== 'system');
  const last = messages[lastIndex];
  const lastBlocks = blocks(last?.content);
  // The current user message goes to Jev as the prompt; `turns` holds only the dialogue before it.
  const current = last?.role === 'user' ? lastIndex : -1;
  const turns = [];
  const errors = [];
  const edits = [];
  // The assistant message whose tool call a tool result answers: the last one before it.
  let caller = -1;
  messages.forEach((message, index) => {
    const content = blocks(message.content);
    if (message.role === 'user' && messages.length - 1 - index <= FAILURE_WINDOW) {
      for (const block of content)
        if (block.type === 'tool_result' && block.is_error) {
          // The host prefixes failed commands with their exit code, including timeouts and kills.
          // Refusals, hooks and edit preconditions have no exit code prefix.
          const firstText = blocks(block.content).find((part) => part.type === 'text' && typeof part.text === 'string');
          if (!firstText?.text.startsWith('Exit code ')) continue;
          const signature = signatureOf(block);
          if (!signature) continue;
          // Where the failing call sits in its message: an edit before it in the same step ran first.
          const pos = blocks(messages[caller]?.content).findIndex(
            (b) => b.type === 'tool_use' && b.id === block.tool_use_id,
          );
          errors.push({ index, caller, pos, signature, toolId: block.tool_use_id });
        }
    } else if (message.role === 'assistant') {
      caller = index;
      content.forEach((block, pos) => {
        if (editAttempt(block)) edits.push({ index, pos });
      });
    }
    const text = textOf(content, message.role === 'user' ? userText : stripReminders);
    if (index !== current && text && (message.role === 'user' || message.role === 'assistant'))
      turns.push({ role: message.role, text });
  });
  return {
    hasImages: hasImages(messages),
    turns: turns.slice(-context.recentTurns).map(({ role, text }) => ({ role, text: maskedClip(text, context) })),
    prompt: current === -1 ? '' : maskedClip(textOf(lastBlocks, userText), context),
    continuation: last?.role === 'user' && lastBlocks.some((b) => b.type === 'tool_result'),
    failure: repeatedFailure(errors, edits, messages.length - 1),
    // The effort Claude Code sent: a route without its own effort keeps it, and it is part of the cache key.
    effort: body.output_config?.effort ?? null,
    lastRoute: memory.lastRoute,
    lastRequest: memory.lastRequest,
    models: memory.models,
    requests: memory.requests,
  };
}

// A tool call that tries to change a file: an edit tool, or a Bash command that writes a file's content (`sed -i`, a
// redirect, a patch). Rerunning or reading is not an attempt at a fix.
const editAttempt = (block) =>
  block.type === 'tool_use' &&
  (FILE_EDIT_TOOLS.has(block.name) || (block.name === 'Bash' && writesFile(block.input?.command)));

// Two errors with the same signature and an edit attempt between them, all inside the recent window. The attempt runs
// after the call that produced the first error and before the call that produced the second. Claude Code runs a step's
// calls in order, so a call's place is its step, then its position in that step. The failing calls are the retries,
// not the fix.
function repeatedFailure(errors, edits, lastIndex) {
  const recent = errors.filter((e) => lastIndex - e.index <= FAILURE_WINDOW);
  const before = (a, b) => a.index < b.index || (a.index === b.index && a.pos < b.pos);
  for (let j = recent.length - 1; j > 0; j -= 1) {
    const second = recent[j];
    for (let i = j - 1; i >= 0; i -= 1) {
      const first = recent[i];
      if (first.signature !== second.signature) continue;
      const from = { index: first.caller, pos: first.pos };
      const to = { index: second.caller, pos: second.pos };
      if (edits.some((e) => before(from, e) && before(e, to)))
        return { signature: second.signature, index: second.index, toolId: second.toolId };
    }
  }
  return null;
}

// Bounded metadata, not retained transcript text. Appends keep the same prefix identity; replacement does not.
// Two non-cryptographic hashes detect lifecycle changes; this is not an adversarial integrity boundary.
export function historySignature(messages, count = messages.length) {
  if (!Number.isSafeInteger(count) || count < 0 || count > messages.length) return null;
  let fnv = 2166136261;
  let djb = 5381;
  for (let i = 0; i < count; i += 1) {
    const text = JSON.stringify(messages[i]);
    if (typeof text !== 'string') return null;
    for (let j = 0; j < text.length; j += 1) {
      const code = text.charCodeAt(j);
      fnv = Math.imul(fnv ^ code, 16777619);
      djb = Math.imul(djb, 33) ^ code;
    }
  }
  return `${count}:${fnv >>> 0}:${djb >>> 0}`;
}

// At most `max` characters: the head and the tail of a long text, where a request and its question usually are.
export function clip(text, max) {
  if (text.length <= max) return text;
  if (max <= CLIP_MARKER.length) return text.slice(0, max);
  const room = max - CLIP_MARKER.length;
  const head = Math.ceil(room / 2);
  return `${text.slice(0, head)}${CLIP_MARKER}${text.slice(text.length - (room - head))}`;
}

// Each side of a very long text that is masked, beyond `maxTextChars`: masking runs on every turn.
const MASK_WINDOW = 65_536;
// Dropped before a cut inside a line, where half a secret can be left unmasked.
const CUT_MARGIN = 4_096;

// `clip` for text that leaves the session. It masks first: a clip can cut off the start a secret is known by. Private
// keys are masked in the whole text, since a block can be longer than any window. The rest of a very long text is masked
// at its two ends only, cut at line breaks. A start with no break far enough in is cut inside the line, and only its
// first characters are kept, never its last word. An end with none is left out: a pattern may need its line's start.
export function maskedClip(text, { maxTextChars, redactSecrets: mask }) {
  if (mask === false) return clip(text, maxTextChars);
  const window = maxTextChars + MASK_WINDOW;
  const keyless = redactPrivateKeys(text);
  if (keyless.length <= 2 * window) return clip(redactSecrets(keyless), maxTextChars);
  const end = keyless.lastIndexOf('\n', window);
  const start = keyless.indexOf('\n', keyless.length - window - 1);
  const inLine = end < maxTextChars;
  const cut = keyless.slice(0, inLine ? window : end);
  let head = inLine ? redactCutEnd(cut) : redactSecrets(cut);
  if (inLine) {
    // The last word can be the start of a secret that no pattern knows by its start alone.
    let word = head.length;
    while (word > 0 && !/\s/.test(head.charAt(word - 1))) word -= 1;
    // Masks shorten the text, so count no margin into what stands before the first one: that is far from the cut.
    let plain = 0;
    while (plain < maxTextChars && plain < head.length && head[plain] === cut[plain]) plain += 1;
    head = head.slice(0, Math.min(maxTextChars, word, Math.max(plain, head.length - CUT_MARGIN)));
  }
  const tail = start < 0 ? '' : redactCutStart(keyless.slice(0, start + 1), keyless.slice(start + 1));
  return clip(`${head}${CLIP_MARKER}${tail}`, maxTextChars);
}

function signatureOf(block) {
  const text = textOf(blocks(block.content))
    .replace(ANSI_ESCAPE, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^([ \t]*at[ \t]+[^\n]+\.[a-z]+):\d+(?::\d+)?(\)?)[ \t]*$/gim, '$1:#$2')
    .replace(/^([ \t]*location:[ \t]*['"]?[^\n'"]+\.[a-z]+):\d+(?::\d+)?(['"]?)[ \t]*$/gim, '$1:#$2')
    .replace(/^([ \t]*(?:#[ \t]*)?duration_ms:?[ \t]+)\d+(?:\.\d+)?[ \t]*$/gm, '$1#')
    .replace(/^([ \t]*✕[ \t]+.+) \(\d+(?:\.\d+)? ms\)$/gm, '$1 (# ms)')
    .trim();
  if (!text) return '';
  // FNV-1a keeps the full diagnostic in a bounded key without Node APIs in the Mod sandbox.
  // Unknown runner noise is kept: changed output conservatively counts as a new failure.
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n);
  return hash.toString(16);
}

// The same normalized result window used to detect repeated failures.
export function recentFailedToolIds(messages) {
  return new Set(
    messages
      .slice(-FAILURE_WINDOW - 1)
      .flatMap((message) =>
        message.role === 'user'
          ? blocks(message.content).flatMap((block) =>
              block.type === 'tool_result' && block.is_error && typeof block.tool_use_id === 'string'
                ? [block.tool_use_id]
                : [],
            )
          : [],
      ),
  );
}

function blocks(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content : [];
}

const stripReminders = (text) => text.replace(REMINDER, '');

// What a person typed, of a user message's text: no reminders, local command or "!" command.
export const userText = (text) => dropLocalCommands(stripReminders(text));

// Only whole wrappers at the start of the text go, where Claude Code writes them: a tag named further in, or left
// unclosed, is the person's own text. A wrapper ends at its first closing tag, as Claude Code escapes "!" command
// output: a later one would take the typed text before it. A local command with arguments stays, as they were typed.
function dropLocalCommands(text) {
  let kept = '';
  let at = 0;
  for (;;) {
    OUTPUT_OPEN.lastIndex = at;
    const output = OUTPUT_OPEN.exec(text);
    COMMAND_OPEN.lastIndex = at;
    if (!output && !COMMAND_OPEN.test(text)) break;
    const tag = output?.[1] ?? 'command-args';
    const body = output ? OUTPUT_OPEN.lastIndex : COMMAND_OPEN.lastIndex;
    const close = text.indexOf(`</${tag}>`, body);
    if (close < 0) break;
    const end = close + tag.length + 3;
    if (!output && close > body) kept += text.slice(at, end);
    at = end;
  }
  return at ? (kept + text.slice(at)).trim() : text;
}

function textOf(content, strip = stripReminders) {
  return content
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => strip(b.text))
    .join('\n')
    .trim();
}

const FILE_EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// Match the exact occurrence by tool ID, not by output text. The tool call and result must be in the same recent
// history window as the failure that may trigger a move.
export function consultFailureEvidence(messages, failure, maxChars) {
  if (!failure?.toolId) return null;
  const calls = new Map();
  const results = new Map();
  for (let i = Math.max(0, messages.length - FAILURE_WINDOW - 2); i < messages.length; i++)
    for (const block of blocks(messages[i]?.content)) {
      if (block.type === 'tool_use') calls.set(block.id, block);
      if (block.type === 'tool_result') results.set(block.tool_use_id, block);
    }
  const call = calls.get(failure.toolId);
  const result = results.get(failure.toolId);
  const command = call?.input?.command;
  if (call?.name !== 'Bash' || call.input.run_in_background || typeof command !== 'string' || !result?.is_error)
    return null;
  // Mask complete text before taking either boundary; a tail may start after the secret's identifying prefix.
  const output = redactSecrets(textOf(blocks(result.content))).slice(-maxChars);
  const edits = [];
  for (const block of calls.values()) {
    if (block === call) break;
    if (editAttempt(block) && successfulFileResult(results.get(block.id))) edits.push(block);
  }
  return { command: clip(redactSecrets(command), maxChars), output, edits: edits.reverse() };
}

function successfulFileResult(result) {
  // Claude Code marks permission refusals and failed tool results with is_error (including on the floor).
  return Boolean(result && !result.is_error);
}

// Most recent completed Read/Edit/Write targets and user prompts, never assistant dialogue or media.
export function consultHistory(messages, { recentTurns, maxTextChars }) {
  const recent = [];
  const paths = new Set();
  const results = new Map();
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const content = blocks(message?.content);
    if (message?.role === 'assistant') {
      for (let j = content.length - 1; j >= 0; j--) {
        const tool = content[j];
        if (tool.type !== 'tool_use' || typeof tool.id !== 'string' || !tool.id) continue;
        const result = results.get(tool.id);
        results.delete(tool.id); // A result belongs to its nearest preceding call, not a reused ID in older history.
        if (!successfulFileResult(result) || !(tool.name === 'Read' || FILE_EDIT_TOOLS.has(tool.name))) continue;
        const path = editPath(tool);
        if (typeof path === 'string' && path.length <= maxTextChars) paths.add(path);
      }
    } else if (message?.role === 'user') {
      const returned = content.filter((block) => block.type === 'tool_result');
      for (const result of returned)
        if (typeof result.tool_use_id === 'string' && result.tool_use_id && !results.has(result.tool_use_id))
          results.set(result.tool_use_id, result);
      if (!returned.length && recent.length < recentTurns) {
        const text = textOf(content, userText);
        if (text) recent.push(clip(redactSecrets(text), maxTextChars));
      }
    }
  }
  return { recent, paths: [...paths] };
}

const DOC_PATH = /\.(?:md|mdx|rst|txt)$|(?:^|[\\/])docs[\\/]/i;
const READ_COMMANDS = new Set(['cat', 'ls', 'grep', 'rg', 'find', 'head', 'tail', 'cd']);
const READ_GIT = new Set(['status', 'log', 'diff', 'show']);
const SEPARATORS = /&&|\|\||[;|&\n]/;
// find can run or delete what it finds.
const WRITING_FIND = /\s-(?:exec|execdir|ok|okdir|delete)\b/;

// A command as the classifiers read it: quoted text blanked, so a `;` or `>` inside a pattern is not shell syntax, and
// redirects of a stream into another stream or into /dev/null dropped, as they write no file. Every classifier below
// reads this one form, so they agree on what a command is.
const bareCommand = (command) =>
  command.replace(/'[^']*'|"[^"]*"/g, '""').replace(/\d?>\s*&\d|\d?>\s*\/dev\/null/g, '');

// The index of the last user prompt, a user message that is not a tool result: where the latest turn starts. -1 when
// there is none.
export function promptIndex(messages) {
  return messages.findLastIndex(
    (m) => m?.role === 'user' && !blocks(m.content).some((block) => block?.type === 'tool_result'),
  );
}

// Boundary for observed-move evidence in normalized history. Without a current prompt, only a
// trustworthy review cursor establishes where new evidence starts.
export function observedActivityBoundary(prompt, reviewedAt) {
  const hasPrompt = Number.isSafeInteger(prompt) && prompt >= 0;
  const hasReview = Number.isSafeInteger(reviewedAt) && reviewedAt >= 0;
  if (!hasPrompt && !hasReview) return null;
  return hasReview ? Math.max(hasPrompt ? prompt : -1, reviewedAt - 1) : prompt;
}

// Only the current turn can supply the step estimate. Earlier assistant text may describe another task.
export function currentStepText(messages, fallback, context) {
  const from = promptIndex(messages);
  for (let i = messages.length - 1; i > from; i -= 1) {
    if (messages[i]?.role !== 'assistant') continue;
    const text = textOf(blocks(messages[i].content));
    if (text) return maskedClip(text, context);
  }
  return fallback;
}

// The bucket of a finished turn, from the tool calls the assistant made after the user message at `fromIndex`:
// code, docs, shell, ops, check, read or talk. First match wins; only names and paths are read, no text is kept.
// `shell` is a candidate, not proven code: a command that writes a file's content (a redirect, `tee`, `sed -i`, a
// patch), which may be code, docs or routine work. `check` is a turn whose only commands that are not reads are
// checks (`npm test`, `tsc`): a review or a verification. Routine file commands (`rm`, `mv`, `mkdir`) stay `ops`.
export function observedActivity(messages, fromIndex) {
  const calls = [];
  for (let i = fromIndex + 1; i < messages.length; i += 1)
    if (messages[i]?.role === 'assistant')
      for (const block of blocks(messages[i].content)) if (block.type === 'tool_use') calls.push(block);
  const edited = calls.filter((c) => FILE_EDIT_TOOLS.has(c.name));
  if (edited.length > 0) return edited.every((c) => DOC_PATH.test(editPath(c))) ? 'docs' : 'code';
  const commands = calls.filter((c) => c.name === 'Bash').map((c) => commandKind(c.input?.command));
  if (commands.includes('shell')) return 'shell';
  if (commands.includes('ops')) return 'ops';
  if (commands.includes('check')) return 'check';
  return calls.length > 0 ? 'read' : 'talk';
}

// The activity routing reads from a bucket: `shell` and `check` route as `ops`, the commands they are. The finer
// buckets serve the agreement counts only, so they change no route.
export const routingBucket = (bucket) => (bucket === 'shell' || bucket === 'check' ? 'ops' : bucket);

// One Bash command as `read`, `shell` (writes a file's content), `check` (a checker whose status is its own) or
// `ops` (anything else that runs).
function commandKind(command) {
  if (readsOnly(command)) return 'read';
  if (writesFile(command)) return 'shell';
  return verifies(command) && checksOnly(command) ? 'check' : 'ops';
}

// Some command of the pipeline or list runs a check, whatever its status reports: `npm test | tail`, `npm test; true`.
function runsAnyCheck(command) {
  if (typeof command !== 'string') return false;
  return bareCommand(command)
    .split(SEPARATORS)
    .some((part) => part.trim() !== '' && runsCheck(part.trim().split(/\s+/)));
}

// Every step of an `&&` list is a check or a read: `npm test && git commit` runs something besides the check.
function checksOnly(command) {
  const bare = bareCommand(command);
  return bare.split('&&').every((step) => runsCheck(step.trim().split(/\s+/)) || readsOnly(step));
}

// A command that writes a file's content: an output redirect to a file, `tee`, an in-place `sed` or `perl`, `patch`
// or `git apply`. Quoted text is blanked first, as readsOnly does, so a `>` inside a pattern is not a redirect.
const SHELL_WRITERS = [
  /(?:^|[^<>&\d])\d?>>?\s*[^\s&|>]/,
  /(?:^|[\s;&|(])tee\b/,
  /(?:^|[\s;&|(])sed\b[^;&|]*\s(?:-[a-zA-Z]*i|--in-place)\b/,
  /(?:^|[\s;&|(])perl\b[^;&|]*\s-[a-zA-Z]*i/,
  /(?:^|[\s;&|(])patch\b/,
  /(?:^|[\s;&|(])git\s+apply\b/,
];
function writesFile(command) {
  if (typeof command !== 'string') return false;
  const bare = bareCommand(command);
  return SHELL_WRITERS.some((pattern) => pattern.test(bare));
}

// Broader than writesFile: checkpoint freshness must reject recognized destructive file operations too, while
// observedActivity keeps its existing shell/code classification semantics.
function mutatesFiles(command) {
  if (writesFile(command)) return true;
  if (typeof command !== 'string') return false;
  const bare = bareCommand(command);
  return (
    WRITING_FIND.test(bare) ||
    /(?:^|[\s;&|(])(?:[^\s;&|()]*\/)?(?:rm|mv|cp|unlink|rmdir)\s/.test(bare) ||
    /(?:^|[\s;&|(])(?:[^\s;&|()]*\/)?git\s+(?:restore|checkout)\b/.test(bare)
  );
}

function editPath(call) {
  const path = call.input?.file_path ?? call.input?.notebook_path;
  return typeof path === 'string' ? path : '';
}

// Every command of a pipeline or list only reads. Command substitution runs inside double quotes, so it is looked for
// in the whole command; a literal one in single quotes counts too. Quoted text is then blanked, so a `;` or `>` inside
// a pattern is not taken for shell syntax. Anything unrecognised counts as running something.
function readsOnly(command) {
  if (typeof command !== 'string' || /`|\$\(/.test(command)) return false;
  const bare = bareCommand(command);
  if (/[<>]/.test(bare) || WRITING_FIND.test(bare)) return false;
  return bare.split(SEPARATORS).every((part) => {
    if (!part.trim()) return true;
    const [name, sub] = part.trim().split(/\s+/);
    return name === 'git' ? READ_GIT.has(sub) : READ_COMMANDS.has(name);
  });
}

// A command whose success shows that a check passed: a checker run, or a launcher whose subcommand names a check
// (`npm test`, `npm run lint`, `go test`, `make lint`, `uv run pytest`, `python -m pytest`, `node --test`), alone or in an
// `&&` list, so the command's status is the check's. A pipeline, `;`, `||` or background job can hide a failed check,
// so none of them counts. Neither do package names, paths and file names: `npm install -D vitest`, `git diff test/x.mjs`.
const CHECKERS = new Set(['pytest', 'jest', 'vitest', 'mocha', 'tsc', 'eslint', 'biome', 'ruff', 'mypy', 'pyright']);
const LAUNCHERS = new Set([
  'npm',
  'pnpm',
  'yarn',
  'bun',
  'npx',
  'bunx',
  'uv',
  'uvx',
  'poetry',
  'cargo',
  'go',
  'make',
  'just',
  'gradle',
  'gradlew',
  'mvn',
  'dotnet',
  'swift',
  'deno',
  'node',
  'python',
  'python3',
  'tox',
]);
const RUNS = new Set(['run', 'exec', 'x', 'dlx']);
const CHECK_WORD =
  /\b(?:test|tests|pytest|jest|vitest|mocha|tsc|typecheck|lint|eslint|biome|ruff|mypy|pyright|clippy|build|check|validate|verify)\b/;

function verifies(command) {
  if (typeof command !== 'string') return false;
  const bare = bareCommand(command);
  const steps = bare.split('&&');
  if (steps.some((step) => /\|\||[;|&\n]/.test(step))) return false;
  return steps.some((step) => runsCheck(step.trim().split(/\s+/)));
}

// A version or help request runs no check.
const INFO = /^(?:--version|-V|--help|-h|help|version)$/;

// An option before the subcommand may take a value (`npm --prefix test install`), so the subcommand must come first;
// `python -m` is the one option form read. Anything else unrecognised does not count.
function runsCheck(words) {
  while (words.length > 1 && /^\w+=/.test(words[0])) words.shift();
  const [first, ...rest] = words;
  const name = first.split('/').pop();
  if (rest.some((w) => INFO.test(w))) return false;
  if (CHECKERS.has(name)) return true;
  if (!LAUNCHERS.has(name)) return false;
  if (rest.some((w) => /^--test\b/.test(w))) return true;
  let args = (name === 'python' || name === 'python3') && rest[0] === '-m' ? rest.slice(1) : rest;
  if (RUNS.has(args[0])) args = args.slice(1);
  const sub = args[0] ?? '';
  return !sub.startsWith('-') && !sub.includes('/') && !/\.\w+$/.test(sub) && CHECK_WORD.test(sub);
}

// Whether the last verification command at or after message `fromIndex` passed: the progress checkpoint a move to a
// cheaper route on the same task waits for. False when none ran since, or the last one failed (an unresolved failure),
// or it went to the background, by request or after a timeout: its result reports the launch, not the check;
// subsequent or same-command mutations also make the check stale.
export function verifiedSince(messages, fromIndex) {
  /** @type {{ block: object, index: number } | null} */
  let last = null;
  for (let i = Math.max(0, fromIndex); i < messages.length; i += 1)
    if (messages[i]?.role === 'assistant')
      for (const block of blocks(messages[i].content))
        if (block.type === 'tool_use' && block.name === 'Bash' && verifies(block.input?.command))
          last = { block, index: i };
  return Boolean(last && succeeded(messages, last) && checkFresh(messages, last));
}

// What Claude Code's Bash tool returns for a command it moved to the background.
const BACKGROUNDED = /running in background|moved to the background/i;

const DELEGATING = new Set(['Agent', 'Task']);
const READ_ONLY_ACTIVITIES = new Set(['explore', 'plan', 'review']);

// Positive evidence that the work since message `fromIndex` reached a checkpoint, by the activity the running route
// serves: the checkpoint a move to a cheaper route on the same task waits for. A passed foreground check
// (verifiedSince) counts only while fresh; edits, delegation, or subsequent checks and writes invalidate it. Without one:
// - `ops`: the last command that ran something succeeded, and no edit or delegation happened.
// - `docs`: the last edit succeeded and touched only doc paths, with no other command writing or running.
// - `explore`, `plan`, `review`: a turn finished since (a newer prompt), nothing was changed or delegated, and the last
//   tool result was not an error.
// Any other activity, none, or work outside the activity's shape needs the passed check, and so does work where a check
// ran without passing last: failed, or in a form whose status is not the check's (`npm test && git push`,
// `npm test > log`, `npm test | tail`, `; `, `||`, the background). The absence of an edit alone is never evidence:
// each rule asks for a success it can see.
export function completedSince(messages, fromIndex, activity) {
  if (verifiedSince(messages, fromIndex)) return true;
  const calls = callsSince(messages, fromIndex);
  if (calls.some(({ block }) => DELEGATING.has(block.name))) return false;
  const lastResult = lastResultSince(messages, fromIndex);
  // A check that ran, in any form, and did not pass last (verifiedSince is false) blocks every shortcut.
  if (calls.some(({ block }) => block.name === 'Bash' && runsAnyCheck(block.input?.command))) return false;
  const edits = calls.filter(({ block }) => FILE_EDIT_TOOLS.has(block.name));
  const runs = calls.filter(
    ({ block }) => block.name === 'Bash' && ['ops', 'shell'].includes(commandKind(block.input?.command)),
  );
  if (activity === 'ops') {
    if (edits.length > 0 || runs.length === 0) return false;
    return succeeded(messages, runs.at(-1));
  }
  if (activity === 'docs') {
    if (runs.length > 0 || edits.length === 0) return false;
    if (!edits.every(({ block }) => DOC_PATH.test(editPath(block)))) return false;
    return succeeded(messages, edits.at(-1));
  }
  if (READ_ONLY_ACTIVITIES.has(activity)) {
    if (edits.length > 0 || runs.length > 0) return false;
    return promptIndex(messages) >= fromIndex && fromIndex >= 0 && lastResult?.is_error !== true;
  }
  return false;
}

// Whether the turn before this one left edits open: it changed files, delegated work that may have, or ran a check, and
// no check passed since. The next turn continues that work, so its move still waits for a checkpoint on a cold cache too.
export function editsOpen(messages) {
  const last = messages.findLastIndex((m) => m?.role === 'assistant');
  const from = Math.max(0, promptIndex(messages.slice(0, last + 1)));
  if (verifiedSince(messages, from)) return false;
  return callsSince(messages, from).some(
    ({ block }) =>
      FILE_EDIT_TOOLS.has(block.name) ||
      DELEGATING.has(block.name) ||
      (block.name === 'Bash' && (mutatesFiles(block.input?.command) || runsAnyCheck(block.input?.command))),
  );
}

// Text-free checkpoint evidence for a replay's own switch cursor, not the recorded router's dwell.
export function progressEvidence(messages) {
  const calls = callsSince(messages, 0);
  const last = (predicate) => calls.findLast(({ block }) => predicate(block));
  const check = last((block) => block.name === 'Bash' && verifies(block.input?.command));
  const edit = last((block) => FILE_EDIT_TOOLS.has(block.name));
  const run = last((block) => block.name === 'Bash' && ['ops', 'shell'].includes(commandKind(block.input?.command)));
  const outcome = (call) =>
    call
      ? {
          index: call.index,
          ok: succeeded(messages, call) && (call !== check || checkFresh(messages, call)),
        }
      : null;
  /** @type {{ index: number, error: boolean } | null} */
  let result = null;
  messages.forEach((message, index) => {
    if (message?.role === 'user')
      for (const block of blocks(message.content))
        if (block.type === 'tool_result') result = { index, error: block.is_error === true };
  });
  return {
    cursorDomain: 'normalized',
    cursor: messages.length,
    check: outcome(check),
    lastTool: calls.at(-1)?.index ?? -1,
    delegate: last((block) => DELEGATING.has(block.name))?.index ?? -1,
    anyCheck: last((block) => block.name === 'Bash' && runsAnyCheck(block.input?.command))?.index ?? -1,
    edit: outcome(edit),
    nonDocEdit: last((block) => FILE_EDIT_TOOLS.has(block.name) && !DOC_PATH.test(editPath(block)))?.index ?? -1,
    run: outcome(run),
    prompt: promptIndex(messages),
    result,
  };
}

// Work after a check starts invalidating its result immediately, including calls in the same assistant message.
// Message ordering inside a batch may be ambiguous, so treat any peer edit/delegation as later work.
function checkFresh(messages, check) {
  // A single Bash call may verify and then mutate; its result cannot certify the final filesystem state.
  if (mutatesFiles(check.block.input?.command)) return false;
  return !callsSince(messages, check.index).some(
    ({ block }) =>
      block !== check.block &&
      (FILE_EDIT_TOOLS.has(block.name) ||
        DELEGATING.has(block.name) ||
        (block.name === 'Bash' && (mutatesFiles(block.input?.command) || runsAnyCheck(block.input?.command)))),
  );
}

function callsSince(messages, fromIndex) {
  const calls = [];
  for (let i = Math.max(0, fromIndex); i < messages.length; i += 1)
    if (messages[i]?.role === 'assistant')
      for (const block of blocks(messages[i].content)) if (block.type === 'tool_use') calls.push({ block, index: i });
  return calls;
}

function lastResultSince(messages, fromIndex) {
  /** @type {{ is_error?: boolean } | null} */
  let last = null;
  for (let i = Math.max(0, fromIndex); i < messages.length; i += 1)
    if (messages[i]?.role === 'user')
      for (const block of blocks(messages[i].content)) if (block.type === 'tool_result') last = block;
  return last;
}

// Whether the call's result came back without an error, and not as a launch into the background.
function succeeded(messages, call) {
  if (call.block.input?.run_in_background === true) return false;
  for (let i = call.index + 1; i < messages.length; i += 1)
    for (const block of blocks(messages[i]?.content))
      if (block.type === 'tool_result' && block.tool_use_id === call.block.id)
        return !block.is_error && !BACKGROUNDED.test(textOf(blocks(block.content)));
  return false;
}
