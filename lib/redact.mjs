export const CLIP_MARKER = ' […] ';

const MASK = '[redacted]';
const marker = CLIP_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Prefer a matching END across the clip marker so a retained tail of the key is masked too.
const privateKey = new RegExp(
  String.raw`-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----(?:[\s\S]*?-----END \1-----|[\s\S]*?(?=${marker}|$))`,
  'g',
);

/** @param {string} name */
function secretName(name) {
  const suffix = /(?:key|token|secret|password|passwd|credentials)$/i.exec(name);
  if (!suffix) return false;
  const word = suffix[0];
  if (word.toLowerCase() !== 'key') return true;
  const prefix = name.slice(0, suffix.index);
  return (
    name === name.toUpperCase() ||
    /[_.-]$/.test(prefix) ||
    (prefix !== '' && word === 'Key') ||
    /(?:api|secret|private|access)$/i.test(prefix)
  );
}

/** @param {string} text */
export function redactSecrets(text) {
  return (
    text
      .replace(privateKey, MASK)
      // A quoted value can be only the first part of a computed header.
      .replace(/(\bAuthorization["']?[ \t]*:[ \t]*)[^\r\n]+/gi, `$1${MASK}`)
      .replace(
        /(^[ \t]*(?:[-*][ \t]+)?(?:(?:export|const|let|var|ENV)[ \t]+)?(["']?)([A-Za-z0-9_.-]+)\2[ \t]*[=:][ \t]*)[^\r\n]+/gm,
        (line, prefix, _quote, name) => (secretName(name) ? `${prefix}${MASK}` : line),
      )
      .replace(/(\bBearer[ \t]+)([\w~+/-]+(?:\.+[\w~+/-]+)*=*)/gi, (match, prefix, token) =>
        token.length >= 16 ? `${prefix}${MASK}` : match,
      )
      .replace(/(?<![\w-])sk-(?:ant-[\w-]{32,}|(?:proj|svcacct)-[\w-]{48,}|[A-Za-z0-9]{48})(?![\w-])/g, MASK)
      .replace(/\b(?:gh[oprsu]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{82})(?!\w)/g, MASK)
      .replace(/\bglpat-[\w-]{20,}(?![\w-])/g, MASK)
      .replace(/\bxox[abprs]-\d{10,}-[\w-]{10,}(?![\w-])/g, MASK)
      .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, MASK)
      .replace(/\bAIza[\w-]{35}(?![\w-])/g, MASK)
      .replace(/\b[rs]k_live_[A-Za-z0-9]{24,}(?!\w)/g, MASK)
      .replace(/\bnpm_[A-Za-z0-9]{36}(?!\w)/g, MASK)
      .replace(/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}(?![\w-])/g, MASK)
      // The password of a URL's user info, as in a database or git remote URL. Bounded, so a long run never backtracks.
      .replace(/(\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]{0,128}:)[^\s:/@]{1,256}(?=@)/gi, `$1${MASK}`)
  );
}
