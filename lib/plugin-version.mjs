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

/**
 * Where an installed copy is recorded, from its folder `<plugins>/cache/<marketplace>/<name>/<version>`: the list of
 * installed plugins and the plugin's id in it. Null for a plugin loaded from anywhere else, such as a checkout.
 * @param {string} folder
 */
export function installRecord(folder) {
  const [, plugins, marketplace, name] = /^(.+)[\\/]cache[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/][^\\/]+$/.exec(folder) ?? [];
  return plugins ? { list: `${plugins}/installed_plugins.json`, id: `${name}@${marketplace}` } : null;
}

/**
 * The installed version this session would load after `/reload-plugins`, when it is newer than the one it runs; else
 * null. A copy installed for the session's project counts before the person's own.
 * @param {any} installed the parsed list of installed plugins
 * @param {{ id: string, version: string | null, project: string }} running
 */
export function newerInstalled(installed, { id, version, project }) {
  const copies = installed?.plugins?.[id];
  if (!Array.isArray(copies)) return null;
  const copy = copies.find((one) => one?.projectPath === project) ?? copies.find((one) => one && !one.projectPath);
  return newer(copy?.version, version) ? copy.version : null;
}
