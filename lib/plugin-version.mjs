// The Router version a session runs, and a newer one that is installed but not loaded yet.

const numbers = (version) =>
  /^(\d+)\.(\d+)\.(\d+)$/
    .exec(version ?? '')
    ?.slice(1)
    .map(Number) ?? null;

// Whether release `a` is newer than release `b`; false when either is not a plain x.y.z.
function newer(a, b) {
  const [left, right] = [numbers(a), numbers(b)];
  if (!left || !right) return false;
  const at = left.findIndex((part, i) => part !== right[i]);
  return at >= 0 && Number(left[at]) > Number(right[at]);
}

// The plugin's id as `installed_plugins.json` keys it, from an installed copy's folder
// (`plugins/cache/<marketplace>/<name>/<version>`); null for a plugin loaded from anywhere else, such as a checkout.
function installedId(root) {
  const [version, name, marketplace, cache, plugins] = String(root ?? '')
    .split(/[\\/]/)
    .reverse();
  return version && name && marketplace && cache === 'cache' && plugins === 'plugins' ? `${name}@${marketplace}` : null;
}

/**
 * The installed version this session would load after `/reload-plugins`, when it is newer than the one it runs; else
 * null. A copy installed for the session's project counts before the person's own.
 * @param {any} installed the parsed `installed_plugins.json`
 * @param {{ root: string, version: string | null, cwd: string }} running
 */
export function newerInstalled(installed, { root, version, cwd }) {
  const id = installedId(root);
  const copies = id ? installed?.plugins?.[id] : null;
  if (!Array.isArray(copies)) return null;
  const here = (path) => cwd === path || cwd.startsWith(`${path}/`) || cwd.startsWith(`${path}\\`);
  const copy =
    copies.find(({ projectPath }) => projectPath && here(projectPath)) ?? copies.find((one) => !one.projectPath);
  return newer(copy?.version, version) ? copy.version : null;
}
