// A prompt that only points to a file ("read docs/plan.md and do it"): which files it names, and what the classifier's
// answer is worth when it did not see them. Pure: the hook reads the file.

export const EXCERPT_CHARS = 4000;
// The whole file is checked for secrets before its first characters go out, so a larger one is refused.
export const NAMED_FILE_MAX_BYTES = 131_072;

// A document can be the brief itself; a code or configuration file a prompt names is usually its target.
const DOCUMENT = /\.(?:md|markdown|txt|rst|adoc|org)$/i;
const OTHER_FILE =
  /(?:\.(?:mdx|json|ya?ml|tfvars|ppk|p8|ovpn|toml|ini|cfg|conf|env|pem|key|csv|log|xml|html|css|mjs|cjs|jsx?|tsx?|py|go|rs|java|kt|rb|php|c|h|cc|cpp|hpp|cs|swift|sh|sql|tf|lua|vue|svelte)|(?:^|\/)\.env[^/]*)$/i;

// A quoted or backticked span, or a word. An apostrophe inside a word is no quote.
const SPAN =
  /"([^"\n]*)"|`([^`\n]*)`|“([^“”\n]*)”|«([^«»\n]*)»|(?<![\p{L}\p{N}])'([^'\n]*)'(?![\p{L}\p{N}])|[^\s"'`«»“”‘’()<>[\]{},;|]+/gu;

// The name a word stands for: without a mention's `@`, a line or range reference and the punctuation around it. Each
// pattern is linear: it runs for every main turn, on a pasted log too.
const bare = (word) =>
  word
    .replace(/^[@*]+|(?<![.:!?*])[.:!?*]+$/g, '')
    .replace(/#[\w-]*$/, '')
    .replace(/(?::\d+(?:-\d+)?){1,3}$/, '')
    .replace(/^(?:\.\/)+/, '');
const isFile = (name) => !name.includes('://') && (DOCUMENT.test(name) || OTHER_FILE.test(name));

// The files a prompt names, by their extension. A quoted span that holds a space and ends as a file does is one name,
// never its last word; any other span is read word by word.
export function namedFiles(prompt) {
  const names = [];
  const read = (text) => {
    for (const [span, ...quoted] of text.matchAll(SPAN)) {
      const inner = quoted.find((part) => part !== undefined)?.trim();
      const name = bare(inner ?? span);
      if (isFile(name) && (inner === undefined || /\s/.test(name))) names.push(name);
      else if (inner !== undefined) read(inner);
    }
  };
  read(String(prompt ?? ''));
  return [...new Set(names)];
}

// The same file in another spelling: its base name or a shorter tail, or its absolute path.
const sameFile = (name, path) =>
  name === path || path.endsWith(`/${name}`) || (name.startsWith('/') && name.endsWith(`/${path}`));

// Whether `names`, a prompt's files, hold a document other than the one at `seen`, whose excerpt went out.
export const unreadDocument = (names, seen) =>
  names.some((name) => DOCUMENT.test(name) && !(seen && sameFile(name, seen)));

// An unread brief is not known to be trivial: `micro` and its probability count as `low`. `own` keeps the answer the
// classifier gave, for the records and the readouts.
export function withoutMicro(advice) {
  const p = advice.probabilities;
  if (advice.choice !== 'micro' && !p?.micro) return advice;
  return {
    ...advice,
    choice: advice.choice === 'micro' ? 'low' : advice.choice,
    ...(p ? { probabilities: { ...p, micro: 0, low: (p.low ?? 0) + (p.micro ?? 0) } } : {}),
    own: { choice: advice.choice, probabilities: p },
  };
}

export const classifierReading = (advice) => advice?.own ?? advice;
