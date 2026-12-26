export const CLIP_MARKER = ' […] ';

const MASK = '[redacted]';
const marker = CLIP_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Prefer a matching END across the clip marker so a retained tail of the key is masked too.
const privateKey = new RegExp(
  String.raw`-----BEGIN ((?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?)-----(?:[\s\S]*?-----END \1-----|[\s\S]*?(?=${marker}|$))`,
  'g',
);

// Short forms that need more than a suffix: `bypass`, `compass` and a shell's `PWD` are not secrets.
const SHORT_SECRET =
  /(?:[_.-](?:pass|pwd)|[a-z](?:Pass|Pwd)|passphrase|_AUTH|^_auth|(?:api|access|secret|private)[_-]?(?:keys|key[_-]?base))$/;
const SHORT_SECRET_UPPER = /(?:[_.-](?:PASS|PWD)|PASSPHRASE|(?:API|ACCESS|SECRET|PRIVATE)[_-]?(?:KEYS|KEY[_-]?BASE))$/;

/** @param {string} name */
function secretName(name) {
  if (SHORT_SECRET.test(name) || SHORT_SECRET_UPPER.test(name)) return true;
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
        /(^[ \t]*(?:[-*][ \t]+)?(?:(?:export|const|let|var|ENV|set)[ \t]+|\$env:)?(["']?)([A-Za-z0-9_.-]+)\2[ \t]*[=:][ \t]*)[^\r\n]+/gm,
        (line, prefix, _quote, name) => (secretName(name) ? `${prefix}${MASK}` : line),
      )
      // A bare `pass` or `pwd` names a secret only with a one-word value: `pwd: prints the directory` is prose.
      .replace(/(^[ \t]*(?:[-*][ \t]+)?(["']?)(?:pass|pwd)\2[ \t]*[=:][ \t]*)[^\s]+(?=[ \t]*$)/gm, `$1${MASK}`)
      // An `.npmrc` line, a JSON member, a connection string, a netrc entry, a command's flag and an XML element.
      .replace(/(:_(?:authToken|auth|password)[ \t]*=[ \t]*)[^\r\n]+/g, `$1${MASK}`)
      .replace(
        /("[\w.-]*(?:password|passwd|pwd|secret|token|api[_-]?key)"[ \t]*:[ \t]*)"(?!\[redacted\]")(?:[^"\\\r\n]|\\.)+"/gi,
        `$1${MASK}`,
      )
      .replace(
        /(client-(?:key|certificate)-data["']?[ \t]*:)(\s*)(?:[|>][+-]?\s+)?(?!\[redacted\])["']?[^\s"',}]+["']?/g,
        (_all, key, gap) => `${key}${gap ? ' ' : ''}${MASK}`,
      )
      .replace(/(;[ \t]*(?:password|pwd|accountkey|sharedaccesskey)[ \t]*=[ \t]*)[^;"'\r\n]+/gi, `$1${MASK}`)
      .replace(/(\bmachine[ \t]+\S+[ \t]+login[ \t]+\S+[ \t]+password[ \t]+)\S+/g, `$1${MASK}`)
      .replace(/(\bcurl\b[^\r\n]{0,300}?[ \t](?:-u|--user)[ \t]+["']?[^\s:"']+:)[^\s"']+/g, `$1${MASK}`)
      .replace(/(--(?:password|passwd|token|secret|api-key)=)[^\s]+/g, `$1${MASK}`)
      .replace(/(<(password|secret|token|apikey)>)[^<\r\n]+(?=<\/\2>)/gi, `$1${MASK}`)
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
      // A JSON web token. A run is tried once, from its start and at its first `eyJ`, so `-eyJ` over and over stays linear.
      .replace(/(?<![\w-])((?:(?!\beyJ)[\w-])*)\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}(?![\w-])/g, `$1${MASK}`)
      // The password of a URL's user info, as in a database or git remote URL. Bounded, so a long run never backtracks.
      .replace(/(\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]{0,128}:)[^\s:/@]{1,256}(?=@)/gi, `$1${MASK}`)
  );
}
