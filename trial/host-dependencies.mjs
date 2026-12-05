import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { resolveDshLaunch } from './lib.mjs';
import { satisfiesRange } from './version-range.mjs';

export function probePlugin(app) {
  const entry = pathToFileURL(join(resolve(app), 'lib/index.js')).href;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e',
    'try { await import(process.argv[1]); console.log("ok"); } catch (e) { console.error(e.code || e.name); process.exit(1); }', entry],
  { encoding: 'utf8', timeout: 30000, windowsHide: true });
  return { ok: result.status === 0, code: result.error?.code || result.stderr?.trim() || 'IMPORT_FAILED' };
}

/**
 * The DSH package directory that owns a host entry, or undefined when the entry is not inside one.
 *
 * The runtime version must come from the selected host's own tree. Resolving `@deepseek-ai/dsh-app-boot`
 * from the entry alone can escape to an unrelated ancestor `node_modules` - a test fixture under the
 * workspace would otherwise read the development SDK and call an old host compatible.
 * @param {string} hostEntry - module path the host was launched from.
 * @returns {string | undefined} absolute host package directory.
 */
function hostPackageRoot(hostEntry) {
  let directory = dirname(resolve(hostEntry));
  for (;;) {
    const manifest = join(directory, 'package.json');
    if (existsSync(manifest)) {
      try {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8'));
        if (typeof parsed.name === 'string' && (parsed.name === '@deepseek-ai/dsh' || parsed.name.startsWith('@deepseek-ai/dsh-'))) return directory;
      } catch { /* not the host identity, keep walking */ }
    }
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

/** The host runtime version published inside the host package, or undefined when it does not publish one. */
function runtimeVersionOf(hostRoot) {
  if (hostRoot === undefined) return undefined;
  for (const name of ['@deepseek-ai/dsh-app-boot', '@deepseek-ai/dsh']) {
    try {
      const manifest = realpathSync(createRequire(join(hostRoot, 'entry.js')).resolve(`${name}/package.json`));
      if (!manifest.startsWith(realpathSync(hostRoot))) continue;
      const parsed = JSON.parse(readFileSync(manifest, 'utf8'));
      if (typeof parsed.version === 'string') return parsed.version;
    } catch { /* try the next identity package */ }
  }
  return undefined;
}

/** Whether a peer name is one of the DSH packages whose version tracks the host runtime. */
function isDshPackage(name) {
  return name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-');
}

// ESM resolves from the real app path, not the profile junction or NODE_PATH.
// Link only the declared peers to the selected host: do not copy a second SDK graph.
export function bindHostDependencies(app, hostEntry = resolveDshLaunch().args[0]) {
  if (!hostEntry) throw new Error('DSH host not found; set DSH_BIN_DIR to its package directory');
  const hostRequire = createRequire(pathToFileURL(resolve(hostEntry)));
  const runtime = runtimeVersionOf(hostPackageRoot(hostEntry));
  const pkg = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
  const bindings = Object.entries(pkg.peerDependencies || {}).map(([name, spec]) => {
    const manifest = hostRequire.resolve(`${name}/package.json`);
    const installed = JSON.parse(readFileSync(manifest, 'utf8'));
    // A DSH package is required at the host runtime's version - the plugin declares a supported range,
    // not the one SDK build it happened to compile against. Any other peer is an ordinary dependency
    // whose declared version is checked against what the host actually provides.
    const candidate = isDshPackage(name) && runtime !== undefined ? runtime : installed.version;
    if (!satisfiesRange(candidate, spec)) throw new Error(`Host peer version mismatch: ${name}; expected ${spec}, got ${candidate}`);
    return { name, source: realpathSync(dirname(manifest)), link: join(app, 'node_modules', name) };
  });
  for (const { name, source, link } of bindings) {
    if (existsSync(link) && realpathSync(link) !== source) throw new Error(`Existing peer differs from selected host: ${name}; refusing to overwrite`);
  }
  for (const { source, link } of bindings) {
    if (existsSync(link)) continue;
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(source, link, process.platform === 'win32' ? 'junction' : 'dir');
  }
  const probe = probePlugin(app);
  if (!probe.ok) throw new Error(`Installed plugin import failed: ${probe.code}`);
  return bindings.map(({ name }) => name);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (!process.argv[2]) throw new Error('Usage: node trial/host-dependencies.mjs <instance/app>');
    console.log(JSON.stringify({ ok: true, peers: bindHostDependencies(resolve(process.argv[2])) }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
