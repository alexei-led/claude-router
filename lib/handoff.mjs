// A prompt that only points to a file ("read docs/plan.md and do it"): which files it names, and what the classifier's
// answer is worth when it did not see them. Pure: the hook reads the file.

export const EXCERPT_CHARS = 4000;
// The whole file is checked for secrets before its first characters go out, so a larger one is refused.
export const NAMED_FILE_MAX_BYTES = 131_072;
// The digest of a file longer than the excerpt: at most 20 headings of 80 characters under two lines of counts, so under
// 2,000 characters in all.
const DIGEST_HEADINGS = 20;
const HEADING_CHARS = 80;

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

// Each pattern is anchored at the start of one line, so a whole file is read in linear time.
const MARKDOWN = /\.(?:md|markdown|mdx)$/i;
// A fence may open on a list marker's line, or on a later line of the item. After backticks, another backtick makes the
// line inline code.
const ITEM = /^ *(?:[-*+]|\d{1,9}[.)])[ \t]+/;
const FENCE = /^( *(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}(?=[^`]*$)|~{3,})/;
const HEADING = /^ {0,3}#{1,6}[ \t]/;
const CHECKBOX = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?:\s|$)/;

// Tabs as the spaces up to the next multiple of four, as Markdown reads an indent.
function untab(line) {
  let grown = 0;
  return line.replace(/\t/g, (_tab, at) => {
    const width = 4 - ((at + grown) % 4);
    grown += width - 1;
    return ' '.repeat(width);
  });
}

// What the excerpt does not show of a whole file: its size, the open and done checkboxes, and a Markdown file's first
// headings. A Markdown code fence's lines are neither.
export function fileDigest(text, path) {
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  const markdown = MARKDOWN.test(path);
  const headings = [];
  let total = 0;
  let open = 0;
  let done = 0;
  let fence = '';
  let column = 0;
  // Where the text of each open list item starts, outermost first.
  const items = [];
  for (const raw of lines) {
    const line = untab(raw);
    if (fence) {
      const rest = line.trim();
      const indent = line.length - line.trimStart().length;
      // A line left of a list item's text ends the item, and its fence with it.
      if (!rest || indent >= column) {
        // Only a bare fence of the same character, at least as long, closes it.
        if (indent <= column + 3 && rest.startsWith(fence) && rest === fence.charAt(0).repeat(rest.length)) fence = '';
        continue;
      }
      fence = '';
    }
    const indent = line.length - line.trimStart().length;
    if (line.trim()) while (items.length && indent < items.at(-1)) items.pop();
    const inside = items.at(-1) ?? 0;
    // Four spaces past the item it belongs to make a line indented code, which opens no item and no fence.
    const near = indent <= inside + 3;
    const item = near && ITEM.exec(line);
    if (item) items.push(item[0].length);
    const [, lead = '', mark] = (markdown && near && FENCE.exec(line)) || [];
    if (mark) {
      fence = mark;
      column = lead.trim() ? lead.length : inside;
    } else if (markdown && HEADING.test(line)) {
      total += 1;
      if (headings.length < DIGEST_HEADINGS) headings.push(line.trim().slice(0, HEADING_CHARS));
    } else {
      const box = CHECKBOX.exec(line)?.[1];
      if (box === ' ') open += 1;
      else if (box) done += 1;
    }
  }
  return [
    `Whole file: ${lines.length} lines, ${text.length} characters. Checkboxes: ${open} open, ${done} done.`,
    ...(total ? [`Headings (first ${headings.length} of ${total}):`, ...headings] : []),
  ].join('\n');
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
