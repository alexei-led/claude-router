// A prompt that only points to a file ("read docs/plan.md and do it"): which files it names, and what the classifier's
// answer is worth when it did not see them. Pure: the hook reads the file.

export const EXCERPT_CHARS = 4000;
// The whole file is checked for secrets before its first characters go out, so a larger one is refused.
export const NAMED_FILE_MAX_BYTES = 131_072;

const FILE_NAME =
  /(?:\.(?:md|mdx|txt|rst|adoc|org|json|ya?ml|toml|ini|cfg|conf|env|pem|key|csv|log|xml|html|css|mjs|cjs|jsx?|tsx?|py|go|rs|java|kt|rb|php|c|h|cc|cpp|hpp|cs|swift|sh|sql|tf|lua|vue|svelte)|(?:^|\/)\.env[^/]*)$/i;

// The words of a prompt that name a file, by their extension. A name with a space in it is not seen as one.
export function namedFiles(prompt) {
  const names = String(prompt ?? '')
    .split(/[\s"'`«»“”‘’()<>[\]{},;|]+/)
    .map((word) =>
      word
        .replace(/^[@*]+|[.:!?*]+$/g, '')
        .replace(/(?::\d+)+$/, '')
        .replace(/^(?:\.\/)+/, ''),
    )
    .filter((word) => !word.includes('://') && FILE_NAME.test(word));
  return [...new Set(names)];
}

// Only one file's excerpt goes out, so a second named file is never seen.
export function unreadFile(prompt, excerpt) {
  const named = namedFiles(prompt).length;
  return named > 1 || (named === 1 && !excerpt);
}

// An unread brief is not known to be trivial: `micro` and its probability count as `low`.
export function withoutMicro(advice) {
  const p = advice.probabilities;
  if (advice.choice !== 'micro' && !p?.micro) return advice;
  return {
    ...advice,
    choice: advice.choice === 'micro' ? 'low' : advice.choice,
    ...(p ? { probabilities: { ...p, micro: 0, low: (p.low ?? 0) + (p.micro ?? 0) } } : {}),
  };
}
